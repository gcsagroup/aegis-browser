// 按 Profile、站点和账号隔离加密副本。每次写云端使用 CAS，写本机前检查读取时的原像。
import { fingerprint, seal, unseal } from "./account_crypto.js";
import { combineBookmarks, importLegacyBookmarks } from "./account_bookmarks.js";
import { equalValue as same, mergeRows, mergeTree } from "./account_merge.js";
import { readBase, saveBase } from "./account_base.js";
import { existingIDs, partitionLocal } from "./account_local.js";
const lists = new Set(["addresses", "reading_list", "apps", "extensions", "settings"]);
const deviceKey = "aegis.sync.device";
function deviceID() {
  let id = localStorage.getItem(deviceKey);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(deviceKey, id);
  }
  return id;
}
function bindingFor(user, kind) {
  return JSON.stringify(["aegis-link-v1", user.origin, user.id, kind]);
}
/** 仅按当前窗口的账号取密钥及云端标签；其他设备的标签由用户自行点开。 */
export async function otherTabs(call, user, master, requestLegacy) {
  const kind = "history_tabs";
  const remote = await call("read", { account: user.id, collection: kind });
  if (remote.version === "0") return [];
  const { value } = await unseal(
    remote.envelope,
    master,
    bindingFor(user, kind),
    requestLegacy,
  );
  const cutoff = Date.now() - 14 * 86400000;
  return Object.entries(value.devices)
    .filter(([id, device]) => id !== deviceID() && device.updated >= cutoff)
    .flatMap(([, device]) => device.tabs)
    .filter((tab) => {
      try {
        const url = new URL(tab.url);
        return (
          ["https:", "http:"].includes(url.protocol) && !url.username && !url.password
        );
      } catch {
        return false;
      }
    });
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
    let base = await store.read(binding, master);
    if (base?.epoch !== scope.epoch) {
      if (scope.importLocal) throw new Error("account");
      const migrating = scope.migrating && base?.version && !base.epoch;
      // 重新登录同一账号时，只有与该账号加密基线完全一致的已同步部分可直接接续。
      // 登出期间发生的本机变更不能自动当作上传或删除意图。
      const unchanged =
        base?.version &&
        base.ids &&
        same(partitionLocal(kind, original, base.ids).value, base.value);
      if (migrating || unchanged) {
        base = { ...base, epoch: scope.epoch, ids: base.ids ?? [] };
      } else if (kind === "bookmark_tree" && user.firstLink && !base) {
        // 首次开启书签且从未建立基线时，整棵本机树参与首次合并。
        // 不清空旧版已有的私有标识，也不把其他类别或换号前的资料自动上传。
        base = { epoch: scope.epoch, ids: [] };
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
    const part = partitionLocal(kind, original, ids);
    if (!importing) scope.report(part.count);
    // 可拆分的集合继续同步新条目，既有单值偏好则等待用户确认。
    if (!part.value) return;
    const local = part.value;
    const raw = await call("read", input);
    const remote =
      raw.version === "0"
        ? undefined
        : await unseal(raw.envelope, master, binding, requestLegacy);
    const cloud = remote?.value;
    const revisionKey = "revision:" + binding;
    const revision = scope.migrating
      ? JSON.parse(localStorage.getItem(revisionKey) || "null")
      : null;
    const prior = base.value;
    const historic = kind === "history_tabs";
    const left = historic ? local.visits : local;
    const right = historic ? cloud?.visits : cloud;
    const ancestor = historic ? prior?.visits : prior;
    let merged = left;
    let explicit = false;
    if (!remote && kind === "bookmark_tree") {
      const legacy = await call("read", { ...input, collection: "bookmarks" });
      if (legacy.version !== "0") {
        const old = await unseal(
          legacy.envelope,
          master,
          bindingFor(user, "bookmarks"),
          requestLegacy,
        );
        merged = importLegacyBookmarks(local, old.value);
      }
    } else if (remote && !same(left, right)) {
      // 新设备的出厂设置不应覆盖账号已有偏好，也无需用户解决默认值冲突。
      if (
        prior === undefined &&
        !importing &&
        ["settings", "preferences", "themes"].includes(kind) &&
        !(
          await existingIDs(kind, local, () =>
            call("profile", { ...input, defaults: true }),
          )
        ).length
      )
        merged = right;
      else if (kind === "bookmark_tree" && prior === undefined)
        merged = combineBookmarks(local, cloud);
      else if (kind === "bookmark_tree" || historic || lists.has(kind)) {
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
    let value = merged;
    if (historic) {
      const devices = { ...cloud?.devices };
      const id = deviceID(),
        now = Date.now();
      for (const [key, item] of Object.entries(devices))
        if (item.updated < now - 14 * 86400000) delete devices[key];
      if (
        !same(devices[id]?.tabs, local.tabs) ||
        now - (devices[id]?.updated ?? 0) > 86400000
      )
        devices[id] = { updated: now, tabs: local.tabs };
      const cutoff = (BigInt(now - 90 * 86400000) + 11644473600000n) * 1000n;
      merged = Object.fromEntries(
        Object.entries(merged).filter(([key]) => BigInt(key.split(" ", 1)[0]) >= cutoff),
      );
      value = { visits: merged, devices };
    }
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
    if (!same(left, merged)) {
      if (explicit) await store.save("backup:" + binding, master, { value: original });
      await call("profile", { ...input, before: original, value: restored });
    }
    if (importing || base.version !== version || !same(prior, value))
      await store.save(binding, master, { version, value, epoch: scope.epoch, ids });
    if (importing) scope.report(0);
    if (revision) localStorage.removeItem(revisionKey);
    return "same";
  });
}
