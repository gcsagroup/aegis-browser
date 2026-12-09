// 按 Profile、站点和账号隔离加密副本。每次写云端使用 CAS，写本机前检查读取时的原像。
import { fingerprint, seal, unseal } from "./account_crypto.js";
import { combineBookmarks, importLegacyBookmarks } from "./account_bookmarks.js";
import {
  equalValue as same,
  mergeRows,
  mergeTree,
  mergeVisits,
  sameVisits,
} from "./account_merge.js";
import { readBase, saveBase } from "./account_base.js";
import { existingIDs, partitionLocal } from "./account_local.js";
const lists = new Set(["addresses", "reading_list", "apps", "extensions", "settings"]);
function bindingFor(user, kind) {
  return JSON.stringify(["aegis-link-v1", user.origin, user.id, kind]);
}
// 兼容旧版信封，仅提取 visits。缺失或损坏时不能当作空历史执行删除。
function visits(snapshot) {
  const rows = snapshot?.visits;
  if (!rows || typeof rows !== "object" || Array.isArray(rows))
    throw new Error("invalid");
  return rows;
}
// scope 固定本次账号关联及用户明确允许导入的类别。锁内先保存私有条目边界，
// 避免网络失败后将新条目再次归为旧资料，或把换号前的基线当成本机删除。
export async function synchronize(
  call,
  user,
  kind,
  master,
  choose,
  requestLegacy,
  scope,
  store = { read: readBase, save: saveBase },
) {
  const binding = bindingFor(user, kind);
  return navigator.locks.request(binding, async () => {
    const input = { account: user.id, collection: kind };
    const original = await call("profile", input);
    const historic = kind === "history_tabs";
    const entries = historic ? visits(original) : original;
    const matches = historic ? sameVisits : same;
    let base = await store.read(binding, master);
    if (base?.epoch !== scope.epoch) {
      if (scope.importLocal) throw new Error("account");
      const migrating = scope.migrating && base?.value !== undefined && !base.epoch;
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
        base = { ...base, epoch: scope.epoch, ids: base.ids ?? [] };
      } else if (user.firstLink && !base) {
        // 首次关联的已启用类别共用开关授权。已有加密基线和换号前的私有条目仍保持隔离。
        base = { epoch: scope.epoch, ids: [] };
      } else if (historic) {
        // 换号或重新登录时只认当前账号已同步的访问。其他旧记录留在本机，
        // 此后新访问继续自动同步，不把登出期间缺少的记录解释成云端删除。
        const known = base?.value ? visits(base.value) : {};
        const ids = Object.keys(entries).filter((key) => !Object.hasOwn(known, key));
        base = { epoch: scope.epoch, ids };
      } else {
        const ids = await existingIDs(kind, original, () =>
          call("profile", { ...input, defaults: true }),
        );
        base = { epoch: scope.epoch, ids };
      }
      await store.save(binding, master, base);
    }
    const importing = scope.importLocal && base.ids.length > 0;
    const ids = importing ? [] : base.ids;
    const part = partitionLocal(kind, entries, ids);
    const raw = await call("read", input);
    // 换号前整类保留的偏好不能静默上传。云端尚无副本时也没有冲突要提示。
    if (part.value === undefined && raw.version === 0) return;
    const remote =
      raw.version === 0
        ? undefined
        : await unseal(raw.envelope, master, binding, requestLegacy);
    const cloud = remote?.value;
    if (part.value === undefined) {
      if (!same(entries, cloud)) throw new Error("localConflict");
      // 两端已经相同即可接续同一账号的基线，无需写入任一端或弹出确认。
      await store.save(binding, master, { version: raw.version, value: cloud, epoch: scope.epoch, ids: [] });
      return;
    }
    const left = part.value;
    const revisionKey = "revision:" + binding;
    const revision = scope.migrating
      ? JSON.parse(localStorage.getItem(revisionKey) || "null")
      : null;
    const prior = base.value;
    const right = historic && remote ? visits(cloud) : cloud;
    const ancestor = historic && prior ? visits(prior) : prior;
    let merged = left;
    let explicit = false;
    if (!remote && kind === "bookmark_tree") {
      const legacy = await call("read", { ...input, collection: "bookmarks" });
      if (legacy.version !== 0) {
        const old = await unseal(
          legacy.envelope,
          master,
          bindingFor(user, "bookmarks"),
          requestLegacy,
        );
        merged = importLegacyBookmarks(left, old.value);
      }
    } else if (historic && remote) {
      merged = mergeVisits(left, right, ancestor);
    } else if (remote && !same(left, right)) {
      // 新设备的出厂设置不应覆盖账号已有偏好，也无需用户解决默认值冲突。
      if (
        prior === undefined &&
        !importing &&
        ["settings", "preferences", "themes"].includes(kind) &&
        !(
          await existingIDs(kind, left, () =>
            call("profile", { ...input, defaults: true }),
          )
        ).length
      )
        merged = right;
      else if (kind === "bookmark_tree" && prior === undefined)
        merged = combineBookmarks(left, cloud);
      else if (kind === "bookmark_tree" || lists.has(kind)) {
        const merge = (prefer) =>
          kind === "bookmark_tree"
            ? mergeTree(left, right, ancestor, prefer)
            : mergeRows(left, right, ancestor, prefer);
        try {
          merged = merge();
        } catch (error) {
          if (!["choice", "structure"].includes(error.message)) throw error;
          const prefer = (await choose(kind)) === "upload" ? "local" : "cloud";
          explicit = true;
          try {
            merged = merge(prefer);
          } catch (error) {
            if (error.message !== "structure") throw error;
            merged = prefer === "local" ? left : right;
          }
        }
      } else if (prior !== undefined && same(prior, left)) merged = right;
      else if (prior === undefined && revision?.digest === (await fingerprint(left)))
        merged = right;
      else if (!(base?.version === raw.version || revision?.version === raw.version)) {
        merged = (await choose(kind)) === "upload" ? left : right;
        explicit = true;
      }
    }
    // 只写访问记录，去掉旧版设备与标签页字段，不按设备时钟裁剪历史。
    const value = historic ? { visits: merged } : merged;
    // 先验证可无损还原本机条目，再提交云端。私有标识冲突时两侧均不写入。
    const restored = part.restore(merged);
    let version = raw.version;
    if (!remote || remote.legacy || !same(value, cloud)) {
      const saved = await call("write", {
        ...input,
        change: {
          expected_version: version,
          envelope: await seal(value, master, binding),
        },
      });
      version = saved.version;
    }
    // Chromium 同一网址的多次访问共用标题。只在访问集合改变时回写原生库。
    if (!matches(left, merged)) {
      if (explicit) await store.save("backup:" + binding, master, { value: original });
      await call("profile", { ...input, before: original, value: restored });
    }
    if (importing || base.version !== version || !same(prior, value))
      await store.save(binding, master, { version, value, epoch: scope.epoch, ids });
    if (revision) localStorage.removeItem(revisionKey);
    return "same";
  });
}
