// 按 Profile、站点和账号隔离加密副本。每次写云端使用 CAS，写本机前检查读取时的原像。
import { fingerprint, importAccountKey, seal, unseal } from "./account_crypto.js";
import { syncSettings } from "./account_settings.js";
import { syncKinds } from "./account_catalog.js";
import { collectionCall } from "./account_version.js";
import { combineBookmarks, importLegacyBookmarks } from "./account_bookmarks.js";
import {
  equalValue as same,
  reconcileRows,
  mergeTree,
  mergeVisits,
  sameVisits,
} from "./account_merge.js";
import { readBase, saveBase } from "./account_base.js";
import { existingIDs, partitionLocal } from "./account_local.js";
const lists = new Set(["addresses", "reading_list", "apps", "extensions", "preferences"]);
function bindingFor(user, kind, origin = user.origin) {
  return JSON.stringify(["aegis-link-v1", origin, user.id, kind]);
}

// 只在原生指定的本机开发中继升级时迁移旧来源。必须使用同一账号、集合与
// 当前会话的账号密钥验证原文。失败时保留远端，绝不把不可读记录当成空集合。
async function openCollection(user, kind, envelope, master, requestLegacy) {
  try {
    return await unseal(envelope, master, bindingFor(user, kind), requestLegacy);
  } catch (error) {
    if (error.message !== "invalid") throw error;
    // 本机基线和云端数据可能来自不同版本。每个集合只认原生列出的历史站点，
    // 已认证但内容损坏、需要旧口令等错误不能触发迁移。
    for (const origin of user.previousSyncOrigins ?? []) {
      try {
        const saved = await unseal(envelope, master, bindingFor(user, kind, origin));
        return { ...saved, legacy: true, previousOrigin: true };
      } catch (previousError) {
        if (previousError.message !== "invalid") throw previousError;
      }
    }
    throw error;
  }
}
// 兼容旧版信封，仅提取 visits。缺失或损坏时不能当作空历史执行删除。
function visits(snapshot) {
  return record(snapshot?.visits);
}
/** 只由原生后台文档发起。各类别独立重试，账号变化或会话失效则终止本轮。
 * 并发写入只允许重读后再合并一次，持续冲突、密文损坏和模型未就绪留到下一轮。 */
export async function syncEnabledCollections(call, user, store) {
  const selected = syncKinds(user);
  if (!selected.length) return;
  const master = await importAccountKey((await call("key", { account: user.id })).key);
  for (const kind of selected) {
    const active = () => syncKinds(user).includes(kind);
    // 账号切换或关闭开关时，连已经发出的请求回执也不能沿用到下一步。
    const guarded = async (action, input) => {
      if (!active()) throw new Error("cancelled");
      const result = await collectionCall(call, action, input);
      if (!active()) throw new Error("cancelled");
      return result;
    };
    for (let attempt = 0; attempt < 2 && active(); ++attempt) {
      try {
        await synchronize(guarded, user, kind, master, store);
        break;
      } catch (error) {
        const code = error?.message ?? error;
        if (code === "signin" || code === "account") throw error;
        if (code === "conflict" && attempt === 0) continue;
        // 仅供本机调试区分类别，不记录原始错误、账号、具体条目或密文。
        if (code !== "cancelled") console.warn("Aegis Link sync deferred", kind);
        break;
      }
    }
  }
}

// 同步前确认快照类型。畸形快照不能被当作空集合或隐式删除。
function record(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid");
  return value;
}

/** 在账号和类别锁内合并一次，跨账号的私有记录始终留在本机。
 * 旧口令信封只允许已有迁移凭据的兼容调用方读取，后台没有交互入口。 */
export async function synchronize(
  call,
  user,
  kind,
  master,
  store = { read: readBase, save: saveBase },
  requestLegacy,
) {
  if (!user.epoch) throw new Error("account");
  const binding = bindingFor(user, kind);
  const localBinding = bindingFor(user, kind, user.profileOrigin);
  return navigator.locks.request(binding, async () => {
    const input = { account: user.id, collection: kind };
    const original = record(await call("profile", input));
    const historic = kind === "history_tabs";
    const entries = historic ? visits(original) : original;
    const matches = historic ? sameVisits : same;
    let base = await store.read(localBinding, master);
    if (kind !== "settings" && base?.epoch !== user.epoch) {
      const migrating = user.migrating && base?.value !== undefined && !base.epoch;
      // 重新登录同一账号时，只有与该账号加密基线完全一致的已同步部分可直接接续。
      // 登出期间发生的本机变更不能自动当作上传或删除意图。
      const unchanged =
        base?.value !== undefined &&
        base.ids &&
        matches(
          partitionLocal(kind, entries, base.ids).value,
          historic ? visits(base.value) : base.value,
        );
      if (migrating || unchanged) {
        base = { ...base, epoch: user.epoch, ids: base.ids ?? [] };
      } else if (user.firstLink && !base) {
        // 首次关联的已启用类别共用开关授权。已有加密基线和换号前的私有条目仍保持隔离。
        base = { epoch: user.epoch, ids: [] };
      } else if (historic) {
        // 换号或重新登录时只认当前账号已同步的访问。其他旧记录留在本机，
        // 此后新访问继续自动同步，不把登出期间缺少的记录解释成云端删除。
        const known = base?.value ? visits(base.value) : {};
        const ids = Object.keys(entries).filter((key) => !Object.hasOwn(known, key));
        base = { epoch: user.epoch, ids };
      } else {
        const ids = await existingIDs(kind, original, () =>
          call("profile", { ...input, defaults: true }),
        );
        base = { epoch: user.epoch, ids };
      }
      await store.save(localBinding, master, base);
    }
    const raw = await call("read", input);
    const remote =
      raw.version === 0
        ? undefined
        : await openCollection(user, kind, raw.envelope, master, requestLegacy);
    const cloud = remote && record(remote.value);
    // 写回只能基于本次读取的版本。发生竞争时由上层重读，不复用旧的合并结果。
    async function writeCloud(value) {
      const envelope = await seal(value, master, binding);
      // 设置可能在加密期间被用户修改或受策略接管。旧快照不能再写入账号。
      if (kind === "settings" && !same(original, await call("profile", input)))
        throw new Error("conflict");
      const saved = await call("write", {
        ...input, change: { expected_version: raw.version, envelope },
      });
      return saved.version;
    }
    if (kind === "settings") {
      return syncSettings({
        session: user, local: original, saved: base, cloud, version: raw.version,
        migrate: remote?.legacy, write: writeCloud,
        profile: patch => call("profile", { ...input, ...patch }),
        save: value => store.save(localBinding, master, value),
      });
    }
    const ids = base.ids;
    if (!Array.isArray(ids)) throw new Error("invalid");
    const part = partitionLocal(kind, entries, ids);
    if (part.value === undefined) {
      if (!remote) return;
      // 换号保留的本机偏好不能上传。只转换已认证的原云端副本，避免手机一直无法读取。
      const version = remote.previousOrigin ? await writeCloud(cloud) : raw.version;
      if (!same(entries, cloud)) return;
      // 相同值可以接续此账号的基线，仍不修改本机偏好。
      await store.save(localBinding, master, { version, value: cloud, epoch: user.epoch, ids: [] });
      return;
    }
    const left = part.value;
    const revisionKey = "revision:" + localBinding;
    const revision = user.migrating
      ? JSON.parse(localStorage.getItem(revisionKey) || "null")
      : null;
    const prior = base.value === undefined ? undefined : record(base.value);
    const right = historic && remote ? visits(cloud) : cloud;
    const ancestor = historic && prior ? visits(prior) : prior;
    let merged = left;
    let rows;
    if (!remote && kind === "bookmark_tree") {
      const legacy = await call("read", { ...input, collection: "bookmarks" });
      if (legacy.version !== 0) {
        const old = await openCollection(user, "bookmarks", legacy.envelope, master, requestLegacy);
        merged = importLegacyBookmarks(left, old.value);
      }
    } else if (historic && remote) {
      merged = mergeVisits(left, right, ancestor);
    } else if (remote && !same(left, right)) {
      // 新设备的出厂设置不应覆盖账号已有偏好，也无需用户解决默认值冲突。
      if (
        prior === undefined &&
        ["preferences", "themes"].includes(kind) &&
        !(
          await existingIDs(kind, left, () =>
            call("profile", { ...input, defaults: true }),
          )
        ).length
      )
        merged = right;
      else if (kind === "bookmark_tree" && prior === undefined)
        merged = combineBookmarks(left, cloud);
      else if (kind === "bookmark_tree")
        merged = mergeTree(left, right, ancestor);
      else if (lists.has(kind))
        rows = reconcileRows(left, right, ancestor, ids);
      else if (prior !== undefined && same(prior, left)) merged = right;
      else if (prior === undefined && revision?.digest === (await fingerprint(left)))
        merged = right;
      else if (base.version !== raw.version && revision?.version !== raw.version) {
        // 主题是整体，双方都改过时保留两份，禁止静默覆盖。
        return;
      }
    }
    // 只写访问记录，去掉旧版设备与标签页字段，不按设备时钟裁剪历史。
    const value = historic ? { visits: merged } : rows?.cloud ?? merged;
    const nextLocal = rows?.local ?? merged;
    const nextBase = rows?.base ?? value;
    // 先验证可无损还原本机条目，再提交云端。私有标识冲突时两侧均不写入。
    const restored = part.restore(nextLocal);
    const version = !remote || remote.legacy || !same(value, cloud)
      ? await writeCloud(value)
      : raw.version;
    // Chromium 同一网址的多次访问共用标题。只在访问集合改变时回写原生库。
    if (!matches(left, nextLocal))
      await call("profile", { ...input, before: original, value: restored });
    if (base.version !== version || !same(prior, nextBase))
      await store.save(localBinding, master, { version, value: nextBase, epoch: user.epoch, ids });
    if (revision) localStorage.removeItem(revisionKey);
  });
}
