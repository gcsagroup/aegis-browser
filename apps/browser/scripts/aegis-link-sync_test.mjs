// 验证原生账号页的加密协议和原生资源随锁定的 Chromium 补丁交付。
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  fingerprint,
  importAccountKey,
  seal,
  unseal,
} from "../overlay/chrome/browser/resources/aegis/account_crypto.js";
import { collectionCall, parseStoredBase, versionToken } from "../overlay/chrome/browser/resources/aegis/account_version.js";
import { syncEnabledCollections, synchronize } from "../overlay/chrome/browser/resources/aegis/account_sync.js";
import { signoutExtensionIDs, submitSignout, unlinkLocally } from "../overlay/chrome/browser/resources/aegis/account_signout.js";
import { combineBookmarks } from "../overlay/chrome/browser/resources/aegis/account_bookmarks.js";
import { equalValue, mergeRows, mergeTree, reconcileRows } from "../overlay/chrome/browser/resources/aegis/account_merge.js";
import {
  bindAccount,
  unbindAccount,
  syncKinds,
  toggleKind,
  readSelection,
} from "../overlay/chrome/browser/resources/aegis/account_catalog.js";
import {
  existingIDs,
  partitionLocal,
} from "../overlay/chrome/browser/resources/aegis/account_local.js";

// 每个测试使用独立的本机选择，模拟同一个 Profile 内的换号、退出和旧版迁移。
function mockStorage(t, databases = [], expectedLock) {
  if (!navigator.locks) {
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request(name, action) {
        if (expectedLock) assert.equal(name, expectedLock);
        return action();
      } },
    });
    t.after(() => { delete navigator.locks; });
  }
  const memory = new Map();
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: { databases: async () => databases },
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      get length() {
        return memory.size;
      },
      getItem: (k) => memory.get(k) ?? null,
      setItem: (k, v) => memory.set(k, v),
      removeItem: (k) => memory.delete(k),
    },
  });
  t.after(() => {
    delete globalThis.localStorage;
    delete globalThis.indexedDB;
  });
}

// 退出清单只能来自本次登录的、已同步的账号扩展。本机保留项以及旧关联都不可选。
test("退出清理排除本机扩展、旧基线和无效 ID", () => {
  const synced = "a".repeat(32), local = "b".repeat(32);
  const base = { version: 3, epoch: "current", ids: [local], value: { [synced]: {}, [local]: {}, invalid: {} } };
  assert.deepEqual(signoutExtensionIDs(base, "current"), [synced]);
  assert.deepEqual(signoutExtensionIDs(base, "new"), []);
  assert.deepEqual(signoutExtensionIDs({ ...base, epoch: undefined }, undefined), []);
  assert.deepEqual(signoutExtensionIDs({ ...base, ids: null }, "current"), []);
});

// 失败保留身份，换号使旧确认失效。只有明确选择并成功注销才将清理意图交给原生端。
test("退出确认绑定账号，网络失败可重试，按用户选择提交扩展清理", async (t) => {
  mockStorage(t);
  const owner = { origin: "https://portal.example", id: "one" };
  const first = await bindAccount(owner);
  let session = owner, offline = true;
  const requests = [];
  async function call(action, input) {
    if (action === "session") return session;
    assert.equal(action, "logout");
    requests.push(input);
    if (offline) throw new Error("network");
    return true;
  }
  await assert.rejects(submitSignout(call, first, false), /network/);
  assert.equal((await bindAccount(owner)).epoch, first.epoch);
  session = { ...owner, id: "two" };
  await assert.rejects(submitSignout(call, first, true), /account/);
  assert.deepEqual(requests, [{ account: "one", removeExtensions: false }]);
  const second = await bindAccount(session);
  offline = false;
  assert.equal(await submitSignout(call, second, true), true);
  assert.deepEqual(requests.at(-1), { account: "two", removeExtensions: true });
  assert.deepEqual(syncKinds(second), []);
});

test("本机解绑须经原生确认，失败时保留关联，换号后旧确认无效", async (t) => {
  mockStorage(t, [], "aegis-session");
  const owner = { origin: "https://portal.example", id: "one" };
  const first = await bindAccount(owner);
  await assert.rejects(unlinkLocally(async () => false, first.epoch), /account/);
  assert.equal((await bindAccount(owner)).epoch, first.epoch);
  const next = await bindAccount({ ...owner, id: "two" });
  await assert.rejects(unlinkLocally(() => assert.fail(), first.epoch), /account/);
  await unlinkLocally(async (action, args) => {
    assert.equal(action, "unlinkLocal");
    assert.deepEqual(args, { epoch: next.epoch });
    return true;
  }, next.epoch);
  assert.equal(localStorage.getItem("sync-profile-active"), null);
});

// 密码开关只反映浏览器进程的授权。默认全选、伪造本机列表或切换普通开关都不能把它纳入资料同步。
test("密码选择独立于账号资料集合，不继承旧的全选状态", async (t) => {
  mockStorage(t);
  const owner = { id: "one", origin: "https://portal.example" };
  const account = await bindAccount({ ...owner, passwordSync: false });
  assert.equal(account.passwordSync, false);
  assert.deepEqual(readSelection('["passwordSync","passwords","apps"]'), ["apps"]);
  const defaults = syncKinds(account);
  assert.ok(!defaults.includes("passwordSync") && !defaults.includes("passwords"));
  toggleKind(account, "passwordSync", true);
  const enabled = await bindAccount({ ...owner, passwordSync: true });
  assert.equal(enabled.passwordSync, true);
  assert.deepEqual(syncKinds(enabled), defaults);
  assert.equal((await bindAccount(owner)).passwordSync, undefined);
});

test("首次默认同步八类，历史关闭后保留选择，损坏配置不能扩大同步范围", async (t) => {
  mockStorage(t);
  const owner = { id: "one", origin: "https://portal.example" };
  const first = await bindAccount(owner);
  assert.equal(first.firstLink, true);
  assert.equal(readSelection(null).length, 8);
  assert.ok(syncKinds(first).includes("history_tabs"));
  toggleKind(first, "history_tabs", false);
  toggleKind(first, "apps", false);
  const resumed = await bindAccount(owner);
  assert.equal(resumed.firstLink, true);
  assert.ok(!syncKinds(resumed).includes("history_tabs"));
  assert.equal((await bindAccount({ ...owner, id: "two" })).firstLink, false);
  assert.deepEqual(syncKinds(first), []);
  assert.throws(() => toggleKind(first, "apps", true), /account/);
  const again = await bindAccount(owner);
  assert.equal(again.firstLink, false);
  assert.notEqual(first.epoch, again.epoch);
  assert.ok(!syncKinds(again).includes("history_tabs"));
  assert.ok(!syncKinds(again).includes("apps"));
  unbindAccount();
  assert.deepEqual(syncKinds(again), []);
  assert.deepEqual(readSelection('["bookmark_tree","unknown"]'), ["bookmark_tree"]);
  for (const broken of ["[]", "{", "null", "{}"])
    assert.deepEqual(readSelection(broken), []);
  localStorage.setItem(
    "sync-profile-types:" + JSON.stringify([owner.origin, owner.id]),
    '["history_tabs"]',
  );
  localStorage.setItem("sync-profile-owner:" + owner.origin, owner.id);
  const migrated = await bindAccount(owner);
  assert.equal(migrated.firstLink, false);
  assert.equal(migrated.migrating, true);
  assert.deepEqual(syncKinds(migrated), ["history_tabs"]);
  localStorage.setItem("sync-profile-active", "{");
  assert.deepEqual(syncKinds(migrated), []);
  const recovered = await bindAccount(owner);
  assert.equal(recovered.firstLink, false);
  assert.notEqual(recovered.epoch, migrated.epoch);
  assert.deepEqual(syncKinds(recovered), ["history_tabs"]);
});

// 12 月初的云端资料可能早于本机最后一次登录，迁移不能假设两者来自同一版开发门户。
const previousSyncOrigins = [
  "http://192.168.1.10:5276", "http://localhost:5276", "http://localhost:5176",
];
for (const previousSyncOrigin of previousSyncOrigins) {
  test(`本机开发中继迁移五个集合，保留开关和本机基线（${previousSyncOrigin}）`, async (t) => {
    await checkDevelopmentMigration(t, previousSyncOrigin);
  });
}

async function checkDevelopmentMigration(t, previousSyncOrigin) {
  // 旧标识只参与已认证数据的本地迁移，关闭项不能因登录地址改变而恢复。
  mockStorage(t);
  const origin = "https://192.168.1.10:5276";
  const id = "development";
  const original = await bindAccount({origin: previousSyncOrigins[0], id});
  toggleKind(original, "apps", false);
  const current = await bindAccount({origin, id, previousSyncOrigins});
  assert.equal(current.epoch, original.epoch);
  assert.equal(syncKinds(current).includes("apps"), false);
  const master = await newKey();
  const collections = {
    bookmark_tree: {bar: [], other: [], mobile: []},
    history_tabs: {visits: {}}, reading_list: {}, addresses: {},
    settings: {enable_do_not_track: true},
  };
  for (const [kind, value] of Object.entries(collections)) {
    const binding = site => JSON.stringify(["aegis-link-v1", site, id, kind]);
    const old = binding(original.origin);
    let envelope = await seal(value, master, binding(previousSyncOrigin)), version = 7;
    const store = {
      read(key) {
        assert.equal(key, old);
        return {epoch: current.epoch, ids: [], value, version};
      },
      save(key) { assert.equal(key, old); },
    };
    // 每个集合有独立信封与版本，模拟接口只捕获本轮夹具。
    const call = async (action, input) => {
      if (action === "profile") {
        assert.equal(input.value, undefined);
        return value;
      }
      if (action === "read") return {envelope, version};
      assert.equal(action, "write");
      assert.equal(input.change.expected_version, version);
      envelope = input.change.envelope;
      return {version: ++version};
    };
    // 未明确配置迁移时，另一来源的信封即使账号相同也必须拒绝。
    await assert.rejects(synchronize(call, {...current, previousSyncOrigins: undefined}, kind, master, store), /invalid/);
    assert.equal(version, 7);
    await synchronize(call, current, kind, master, store);
    assert.deepEqual((await unseal(envelope, master, binding(origin))).value, value);
    await synchronize(call, current, kind, master, store);
    assert.equal(version, 8);
    envelope = await seal(value, master, JSON.stringify(["aegis-link-v1", previousSyncOrigin, "other", kind]));
    await assert.rejects(synchronize(call, current, kind, master, store), /invalid/);
    assert.equal(version, 8);
  }
}

test("开发版先沿用旧 5176 选择，已有局域网选择时不回退", async (t) => {
  // 旧账号单独关闭的历史记录不能因端口更换被打开。
  mockStorage(t);
  const id = "development";
  const origin = "https://192.168.1.10:5276";
  const original = await bindAccount({ origin: previousSyncOrigins[2], id });
  toggleKind(original, "history_tabs", false);
  const upgraded = await bindAccount({ origin, id, previousSyncOrigins });
  assert.equal(upgraded.epoch, original.epoch);
  assert.equal(syncKinds(upgraded).includes("history_tabs"), false);
  const current = await bindAccount({ origin, id });
  toggleKind(current, "addresses", false);
  const again = await bindAccount({ origin, id, previousSyncOrigins });
  assert.equal(again.epoch, current.epoch);
  assert.equal(syncKinds(again).includes("addresses"), false);
});

// 旧账号的私有值与当前账号不同，迁移只允许改写当前云端副本的来源，不能上传旧账号偏好。
test("局域网升级保留私有设置，并让安卓能读取原云端设置", async (t) => {
  mockStorage(t);
  const user = await bindAccount({
    origin: "https://192.168.1.10:5276",
    previousSyncOrigins,
    id: "development",
  });
  const master = await newKey();
  const cloud = { enable_do_not_track: true };
  const binding = (site) => JSON.stringify(["aegis-link-v1", site, user.id, "settings"]);
  const envelope = await seal(cloud, master, binding(previousSyncOrigins[2]));
  let change;
  async function call(action, input) {
    if (action === "profile") {
      assert.equal(input.value, undefined);
      return { enable_do_not_track: false };
    }
    if (action === "read") return { envelope, version: 4 };
    assert.equal(action, "write");
    change = input.change;
    return { version: 5 };
  }
  await synchronize(call, user, "settings", master, {
    read: () => ({ epoch: user.epoch, ids: ["settings"] }),
    save: () => assert.fail("私有设置仍须隔离"),
  });
  assert.equal(change.expected_version, 4);
  assert.deepEqual((await unseal(change.envelope, master, binding(user.origin))).value, cloud);
});

// 清理了开关但仍留有加密基线时，本机书签的归属无法确认。
test("仅剩数据库时不授予首次自动合并权限", async (t) => {
  mockStorage(t, [{ name: "aegis-sync-base" }]);
  const user = await bindAccount({ origin: "https://portal.example", id: "two" });
  assert.equal(user.firstLink, false);
});

// 云端新条目可下载，原有资料及本机目录下新增的条目不泄露。冲突时不允许覆盖或连带删除。
test("本机书签保留顺序和子树，重叠 UUID 或丢失父级时拒绝写回", async () => {
  const privateFolder = { id: "folder", children: [{ id: "old", title: "private" }] };
  const tree = { bar: [privateFolder], other: [], mobile: [] };
  const ids = await existingIDs("bookmark_tree", tree);
  privateFolder.children.push({ id: "nested" });
  tree.bar.push({ id: "new" });
  const view = partitionLocal("bookmark_tree", tree, ids);
  assert.deepEqual(view.value.bar, [{ id: "new" }]);
  assert.deepEqual(view.restore(view.value), tree);
  assert.throws(
    () => view.restore({ ...view.value, other: [{ id: "old" }] }),
    /localConflict/,
  );
  const moved = partitionLocal(
    "bookmark_tree",
    { ...tree, bar: [{ id: "parent", children: [privateFolder] }] },
    ids,
  );
  assert.throws(() => moved.restore({ ...view.value, bar: [] }), /localConflict/);
});

// 账号条目标识与对象原型重名时仍是普通资料；本机保留项不能被云端重名条目覆盖。
test("合并和本机保留都只处理快照的自有条目", () => {
  const local = Object.fromEntries([["__proto__", "本机"], ["constructor", "另一项"]]);
  const merged = mergeRows(local, { toString: "云端" }, {});
  assert.equal(Object.getPrototypeOf(merged), null);
  assert.ok(equalValue(merged, { ...local, toString: "云端" }));
  const part = partitionLocal("addresses", local, ["__proto__"]);
  assert.deepEqual(part.value, { constructor: "另一项" });
  assert.deepEqual(part.restore(part.value), local);
  assert.throws(() => part.restore(local), /localConflict/);

  // 云端保留项和双方分别改动的特殊键只能回到各自一侧，旧共同基线必须保留。
  const cloud = Object.fromEntries([["__proto__", "保留"], ["constructor", "异机"]]);
  const state = reconcileRows(part.value, cloud, { constructor: "基线" }, ["__proto__"]);
  assert.deepEqual(state.local, part.value);
  assert.deepEqual(state.cloud, cloud);
  assert.ok(equalValue(state.base, { constructor: "基线" }));
});

test("换号后只自动同步新地址，网络失败和重新登录都不泄露旧地址", async (t) => {
  mockStorage(t);
  const user = await bindAccount({ origin: "https://portal.example", id: "one" });
  user.firstLink = false;  // 模拟此前关联过其他账号的个人资料。
  const master = await newKey();
  const kind = "addresses";
  const binding = JSON.stringify(["aegis-link-v1", user.origin, user.id, kind]);
  let base,
    fail = false;
  const store = {
    read: async () => base,
    save: async (_key, _master, value) => {
      base = structuredClone(value);
    },
  };
  let local = { old: "private" },
    cloud = { remote: "saved" };
  const call = async (action, input) => {
    if (action === "profile") {
      if ("value" in input) local = input.value;
      return local;
    }
    if (action === "read")
      return { version: 1, envelope: await seal(cloud, master, binding) };
    if (fail) throw Error("network");
    cloud = (await unseal(input.change.envelope, master, binding, never)).value;
    return { version: 2 };
  };
  const run = (epoch = "first") =>
    synchronize(call, { ...user, epoch }, kind, master, store);
  await run();
  assert.deepEqual(base.ids, ["old"]);
  assert.deepEqual(local, { old: "private", remote: "saved" });
  local.next = "new";
  await run();
  assert.deepEqual(cloud, { remote: "saved", next: "new" });
  fail = true;
  local.retry = "newer";
  await assert.rejects(run(), /network/);
  assert.deepEqual(base.ids, ["old"]);
  fail = false;
  await run();
  assert.equal(cloud.retry, "newer");
  assert.ok(!cloud.old);
  await run("same-data");
  assert.deepEqual(base.ids, ["old"]);
  local = { other: "different account" };
  await run("after-switch");
  assert.ok(!cloud.other);
  assert.equal(local.other, "different account");
});

// Windows 与 Linux 的默认系统主题标记可能不同，自定义配色和字号均不能被自动上传。
test("出厂偏好可自动下载，跨账号的个性化设置保留在本机", async () => {
  for (const system of [true, false]) {
    const theme = { system, scheme: 0, gray: false };
    assert.deepEqual(await existingIDs("themes", theme), []);
    assert.deepEqual(await existingIDs("themes", { ...theme, color: "1" }), ["themes"]);
  }
  const local = { defaultSize: 22 };
  const ids = await existingIDs("preferences", local, () => ({ defaultSize: 16 }));
  assert.equal(partitionLocal("preferences", local, ids).value, undefined);
});

const never = () => assert.fail("不应要求用户交互");
const newKey = () => importAccountKey(randomBytes(32).toString("base64"));

// 通过真实加密和版本检查模拟两端副本。历史桥写入访问映射，书签桥写入整棵树。
async function syncFixture(owner, kind, local, cloud) {
  const master = await newKey();
  const state = { user: await bindAccount(owner), local, cloud, writes: 0 };
  let version;
  const store = {
    read: async () => state.base,
    save: async (_key, _master, value) => {
      state.base = structuredClone(value);
    },
  };
  const call = async (action, input) => {
    const { origin, id } = state.user;
    const binding = JSON.stringify(["aegis-link-v1", origin, id, kind]);
    if (action === "profile") {
      if ("value" in input)
        state.local = kind === "history_tabs" ? { visits: input.value } : input.value;
      return state.local;
    }
    if (state.cloud !== undefined && version === undefined) version = 1;
    if (action === "read" && state.cloud === undefined) return { version: 0 };
    if (action === "read")
      return { version, envelope: await seal(state.cloud, master, binding) };
    assert.equal(action, "write");
    assert.equal(input.change.expected_version, version ?? 0);
    if (state.fail) throw Error("conflict");
    state.cloud = (await unseal(input.change.envelope, master, binding, never)).value;
    state.writes++;
    version = (version ?? 0) + 1;
    return { version };
  };
  state.run = () => synchronize(call, state.user, kind, master, store);
  return state;
}

// 同一条资料两端同时编辑，或一端编辑另一端删除，都不能让下轮误判为单边更新。
test("歧义条目保持原状，其余地址双向同步且没有重复写入", async (t) => {
  mockStorage(t);
  const state = await syncFixture(
    { origin: "https://portal.example", id: "owner" }, "addresses",
    { edit: "local", deleted: "changed", a: "A" },
    { edit: "cloud", b: "B" },
  );
  state.base = {
    epoch: state.user.epoch, ids: [], version: 1,
    value: { edit: "old", deleted: "old" },
  };
  await state.run();
  await state.run();
  assert.deepEqual(state.local, { edit: "local", deleted: "changed", a: "A", b: "B" });
  assert.deepEqual(state.cloud, { edit: "cloud", a: "A", b: "B" });
  assert.deepEqual(state.base.value, { edit: "old", deleted: "old", a: "A", b: "B" });
  assert.equal(state.writes, 1);
  state.local.edit = "cloud";
  await state.run();
  assert.equal(state.base.value.edit, "cloud");
  assert.equal(state.writes, 1);
});

// 本机私有条目的主键与云端重叠时，不能阻断其他条目，也不能覆盖、上传或删除私有值。
test("同名私有记录在两端各自保留", async (t) => {
  mockStorage(t);
  const state = await syncFixture(
    { origin: "https://portal.example", id: "owner" }, "addresses",
    { old: "private", fresh: "F" }, { old: "cloud", other: "O" },
  );
  state.base = { epoch: state.user.epoch, ids: ["old"] };
  await state.run();
  await state.run();
  assert.deepEqual(state.local, { old: "private", fresh: "F", other: "O" });
  assert.deepEqual(state.cloud, { old: "cloud", fresh: "F", other: "O" });
  assert.equal(Object.hasOwn(state.base.value, "old"), false);
  assert.equal(state.writes, 1);
});

// 使用真实的信封解析和条件写入。损坏资料不允许当作空集合，其他类别无需等待用户操作。
test("后台隔离不支持的密文，版本竞争后重读一次，再继续其他类别", async (t) => {
  mockStorage(t);
  const user = await bindAccount({ origin: "https://portal.example", id: "owner" });
  for (const kind of syncKinds(user)) {
    if (!["addresses", "apps", "extensions"].includes(kind)) toggleKind(user, kind, false);
  }
  const writes = [], reads = [], bases = new Map();
  const call = async (action, input) => {
    if (action === "key") return { key: randomBytes(32).toString("base64") };
    const kind = input.collection;
    if (action === "profile") return {};
    if (action === "read") {
      reads.push(kind);
      const data = kind === "addresses" ? { version: 1, envelope: "AQ==" } : { version: 0 };
      return JSON.stringify({ data });
    }
    if (action === "write") {
      writes.push(kind);
      if (kind === "apps") throw new Error("conflict");
      return '{"data":{"version":1}}';
    }
    throw new Error("unexpected");
  };
  await syncEnabledCollections(call, user, {
    read: async (key) => bases.get(key),
    save: async (key, _master, value) => bases.set(key, value),
  });
  assert.deepEqual(reads, ["addresses", "apps", "apps", "extensions"]);
  assert.deepEqual(writes, ["apps", "apps", "extensions"]);
  assert.equal([...bases.values()].filter((base) => base.version === 1).length, 1);
});

// 关闭开关或失去原账号后，即使网络请求成功返回也不能再写入。
test("后台同步尊重操作期间关闭的开关和退出登录", async (t) => {
  mockStorage(t);
  const user = await bindAccount({ origin: "https://portal.example", id: "owner" });
  for (const kind of syncKinds(user)) {
    if (!["apps", "extensions", "themes"].includes(kind)) toggleKind(user, kind, false);
  }
  const calls = [];
  const call = async (action, input) => {
    if (action === "key") return { key: randomBytes(32).toString("base64") };
    calls.push([input.collection, action]);
    if (action === "profile") return {};
    if (input.collection === "apps") toggleKind(user, "apps", false);
    else unbindAccount();
    return '{"data":{"version":0}}';
  };
  await syncEnabledCollections(call, user, { read: async () => undefined, save: async () => {} });
  assert.deepEqual(calls, [
    ["apps", "profile"], ["apps", "read"], ["extensions", "profile"], ["extensions", "read"],
  ]);
});

// 仅允许本文件列出的仓库相对路径。测试不从页面或命令行接收文件名。
async function readBrowserSource(relative) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../overlay/chrome/browser");
  const file = resolve(root, relative);
  if (!file.startsWith(root + sep)) throw new Error("读取目标越出浏览器源码目录");
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- 只读经目录边界核对的固定测试源码。
  return readFile(file, "utf8");
}

// 旧标记和过往冲突不能再创建手动入口。用户仍可控制同步类别和单独授权密码同步。
test("设置页不再收集旧口令或要求选择同步副本", async () => {
  const markup = await readBrowserSource("resources/aegis/account.html");
  const script = await readBrowserSource("resources/aegis/account.js");
  const ids = new Set(Array.from(markup.matchAll(/\bid="([^"]+)"/gu), match => match[1]));
  for (const id of ["resolve", "localConflict", "legacy", "oldPass", "decision"]) {
    assert.equal(ids.has(id), false, id);
  }
  assert.doesNotMatch(script, /sync-attention:|处理同步问题|资料格式不受支持|pendingKinds/);
  assert.ok(ids.has("passwordSync"));
  assert.ok(ids.has("signout"));
});

// 首次关联按已开启的类别合并已有条目。失败后自动重试，同一结果不重复上传。
test("首次登录静默合并已有地址", async (t) => {
  mockStorage(t);
  const state = await syncFixture(
    { origin: "https://portal.example", id: "one" }, "addresses",
    { local: "本机地址" }, { remote: "账号地址" },
  );
  state.fail = true;
  await assert.rejects(state.run(), /conflict/);
  assert.deepEqual(state.local, { local: "本机地址" });
  state.fail = false;
  await state.run();
  assert.deepEqual(state.cloud, { local: "本机地址", remote: "账号地址" });
  assert.deepEqual({ ...state.local }, state.cloud);
  await state.run();
  assert.equal(state.writes, 1);
});

// 旧版留下的整类私有偏好不随换号上传。不自动合并来自不同账号的偏好。
test("旧字号在云端无副本时静默保留，两端相同时自动接续", async (t) => {
  mockStorage(t);
  const state = await syncFixture(
    { origin: "https://portal.example", id: "two" }, "preferences",
    { defaultSize: 22 }, undefined,
  );
  state.base = { epoch: state.user.epoch, ids: ["preferences"] };
  await state.run();
  assert.deepEqual(state.base.ids, ["preferences"]);
  state.cloud = { defaultSize: 18 };
  await state.run();
  assert.equal(state.cloud.defaultSize, 18);
  assert.equal(state.writes, 0);
  assert.equal(state.local.defaultSize, 22);
  state.cloud = { defaultSize: 22 };
  await state.run();
  assert.deepEqual(state.base.ids, []);
  assert.equal(state.writes, 0);
  state.local = { defaultSize: 24 };
  await state.run();
  assert.equal(state.cloud.defaultSize, 24);
});

// 模拟旧信封和旧原生桥，验证升级后写入的明文只含访问记录。
test("两端旧访问无日期限制，移除旧标签，换号保护上一账号的历史", async (t) => {
  mockStorage(t);
  const owner = { origin: "https://portal.example", id: "one" };
  const kind = "history_tabs";
  const visit = (name, days = 0) => {
    const time = (BigInt(Date.now() - days * 86400000) + 11644473600000n) * 1000n;
    return { [time + " https://example.test/" + name]: name };
  };
  const original = visit("local", 120),
    remote = visit("remote", 365);
  const state = await syncFixture(
    owner,
    kind,
    { visits: original, tabs: ["private"] },
    {
      visits: remote,
      devices: { old: { tabs: ["old"] } },
    },
  );
  await state.run();
  assert.deepEqual(state.cloud, { visits: { ...original, ...remote } });
  assert.deepEqual(state.base.value, state.cloud);
  assert.deepEqual(state.local, state.cloud);
  await state.run();
  assert.equal(state.writes, 1);
  // 访问相同也要清理旧字段。缺少 visits 则拒绝写回，避免误删整份历史。
  state.cloud.devices = { old: { tabs: ["old"] } };
  await state.run();
  assert.deepEqual(state.cloud, state.local);
  state.cloud = { devices: {} };
  await assert.rejects(state.run(), /invalid/);
  assert.equal(state.writes, 2);

  state.user = await bindAccount({ ...owner, id: "two" });
  state.base = undefined;
  state.cloud = { visits: {} };
  await state.run();
  assert.equal(state.writes, 2);
  const fresh = visit("new");
  Object.assign(state.local.visits, fresh);
  await state.run();
  assert.deepEqual(state.cloud, { visits: fresh });
  assert.deepEqual(state.local.visits, { ...original, ...remote, ...fresh });
});

// 不同时间访问同一网址要分别保留。标题变化既不能引起写回，也不能复活已删除的访问。
test("历史按网址和访问时间去重，标题差异不触发冲突或重复写入", async (t) => {
  mockStorage(t);
  const earlier = "11644473600000001 https://example.test/";
  const later = "11644473600000002 https://example.test/";
  const state = await syncFixture(
    { origin: "https://portal.example", id: "one" },
    "history_tabs",
    { visits: { [earlier]: "本机", [later]: "第二次访问" } },
    { visits: { [earlier]: "云端" } },
  );
  const original = state.local;
  await state.run();
  await state.run();
  assert.equal(state.local, original);
  assert.equal(state.writes, 1);
  assert.deepEqual(state.cloud.visits, { [earlier]: "云端", [later]: "第二次访问" });
  state.cloud.visits = { [later]: "标题变化" };
  state.local.visits = { [earlier]: "本机" };
  await state.run();
  assert.deepEqual(state.local.visits, {});
  assert.deepEqual(state.cloud.visits, {});
});

// 通过真实加密和合并路径验证失败重试、旧版私有标识及换号边界。
test("首登自动合并书签，失败后可重试，旧版保留项和换号前书签不自动上传", async (t) => {
  mockStorage(t);
  const owner = { origin: "https://portal.example", id: "one" };
  const kind = "bookmark_tree";
  const tree = (...bar) => ({ bar, other: [], mobile: [] });
  const link = (id) => ({ id, title: id, url: "https://example.test/" + id });
  const state = await syncFixture(owner, kind, tree(link("old")), tree(link("cloud")));
  state.fail = true;
  await assert.rejects(state.run(), /conflict/);
  assert.deepEqual(state.local, tree(link("old")));
  state.fail = false;
  state.user = await bindAccount(owner);
  await state.run();
  assert.deepEqual(state.cloud, tree(link("old"), link("cloud")));
  assert.deepEqual(state.local, state.cloud);
  await state.run();
  assert.equal(state.writes, 1);

  // 即使当前仍是首次关联，也不能推翻已经落盘的本机保留清单。
  state.base.ids = ["private"];
  state.local.bar.push(link("private"));
  await state.run();
  assert.equal(state.writes, 1);
  unbindAccount();
  state.user = await bindAccount({ ...owner, id: "two" });
  state.base = undefined;
  state.cloud = tree(link("second"));
  await state.run();
  assert.equal(state.writes, 1);
  assert.deepEqual(
    state.local.bar.map((node) => node.id),
    ["old", "cloud", "private", "second"],
  );
});

test("首次同步合并三个根，保留重复收藏的数量和两端原有目录", () => {
  const link = (id) => ({ id, title: "手册", url: "https://example.test/guide" });
  const local = {
    bar: [link("a"), link("b"), link("c")],
    other: [{ id: "folder", title: "本机", children: [] }],
    mobile: [],
  };
  const cloud = { bar: [link("x"), link("y")], other: [], mobile: [link("phone")] };
  const merged = combineBookmarks(local, cloud);
  assert.deepEqual(merged, {
    bar: [link("x"), link("y"), link("c")],
    other: local.other,
    mobile: cloud.mobile,
  });
  assert.deepEqual(combineBookmarks(merged, cloud), merged);
  assert.deepEqual(
    local.bar.map((row) => row.id),
    ["a", "b", "c"],
  );
});

test("跨目录移动与另一端改名同时生效，删除的收藏不会在下轮回来", () => {
  const item = { id: "guide", title: "指南", url: "https://example.test/guide" };
  const obsolete = { id: "old", title: "旧版", url: "https://example.test/old" };
  const initial = { bar: [item], other: [obsolete], mobile: [] };
  const local = { bar: [], other: [], mobile: [item] };
  const kept = { ...item, title: "新指南" };
  const remote = { bar: [kept], other: [obsolete], mobile: [] };
  const merged = mergeTree(local, remote, initial);
  assert.deepEqual(merged, { bar: [], other: [], mobile: [kept] });
  assert.deepEqual(mergeTree(merged, merged, merged), merged);
  const edit = { ...initial, bar: [{ ...item, title: "另一个名称" }] };
  assert.throws(() => mergeTree(edit, remote, initial), /diverged/);
  assert.throws(() => combineBookmarks(edit, remote), /diverged/);
});

test("账号密钥无需口令，密文绑定账号和类别，损坏或错误密钥不能解密", async () => {
  const data = [{ title: "Guide", url: "https://example.test/guide" }];
  const key = await newKey();
  const binding = '["aegis-link-v1","https://portal.example.test","one","bookmarks"]';
  const first = await seal(data, key, binding);
  assert.notEqual(first, await seal(data, key, binding));
  assert.deepEqual(await unseal(first, key, binding, never), {
    value: data,
    legacy: false,
  });
  for (const [wrongKey, wrongBinding] of [
    [await newKey(), binding],
    [key, binding.replace("one", "two")],
    [key, binding.replace("bookmarks", "preferences")],
  ])
    await assert.rejects(unseal(first, wrongKey, wrongBinding, never), /invalid/);
  const corrupt = Buffer.from(first, "base64");
  corrupt[35] ^= 2;
  await assert.rejects(
    unseal(corrupt.toString("base64"), key, binding, never),
    /invalid/,
  );
  assert.equal(await fingerprint(data), await fingerprint(structuredClone(data)));
});

// 固定向量来自已交付的 v1 格式。取消、错误口令均不得覆盖旧云端资料。
test("旧口令迁移成功一次后，其他设备仅凭账号即可读回同一份资料", async (t) => {
  mockStorage(t, [], '["aegis-link-v1","https://portal.example.test","one","bookmark_tree"]');
  const original =
    "AQUFBQUFBQUFBQUFBQUFBQUCAgICAgICAgICAgIgUmmk2ohd/4NfqyHMKL2hMCxTRK7ivQ/wARwXbcbus1ij80AGIjZTDnL7Ukt19XyV0p0Z9DjK2HT56Uz4bKg=";
  const user = { id: "one", origin: "https://portal.example.test" };
  const expected = [{ title: "Old", url: "https://example.test/" }];
  const key = await newKey();
  const empty = () => ({ bar: [], other: [], mobile: [] });
  let local = empty(),
    remote = { version: 0 },
    writeCount = 0,
    stale = false;
  let base;
  const store = {
    read: async () => base,
    save: async (_binding, _key, value) => {
      base = structuredClone(value);
    },
  };
  const call = async (action, input) => {
    if (action === "profile") {
      if ("value" in input) local = structuredClone(input.value);
      return local;
    }
    if (action === "read")
      return input.collection === "bookmarks"
        ? { version: 1, envelope: original }
        : remote;
    assert.equal(action, "write");
    assert.equal(input.collection, "bookmark_tree");
    if (stale) throw new Error("conflict");
    assert.equal(input.change.expected_version, remote.version);
    remote = { version: ++writeCount, envelope: input.change.envelope };
    return remote;
  };
  const sync = (old) =>
    synchronize(call, { ...user, epoch: "first" }, "bookmark_tree", key, store, old);
  // 无迁移凭据时后台保留旧密文，不弹窗，也不创建空库覆盖。
  await assert.rejects(sync(), /locked/);
  assert.equal(writeCount, 0);
  await assert.rejects(
    sync(() => {
      throw Error("cancelled");
    }),
    /cancelled/,
  );
  await assert.rejects(
    sync(() => "wrong"),
    /unlock/,
  );
  stale = true;
  await assert.rejects(
    sync(() => "legacy fixture"),
    /conflict/,
  );
  assert.deepEqual(local, empty());
  assert.equal(writeCount, 0);
  stale = false;
  await sync(() => "legacy fixture");
  assert.deepEqual(
    local.bar.map(({ title, url }) => ({ title, url })),
    expected,
  );
  assert.equal(writeCount, 1);
  const saved = structuredClone(local);
  local = empty();
  base = undefined;
  await sync(never);
  assert.deepEqual(local, saved);
  assert.equal(writeCount, 1);
});
test("账号页顶部展示随浏览器打包的应用图标", async () => {
  const html = await readFile(
    resolve(dirname(fileURLToPath(import.meta.url)), "../overlay/chrome/browser/resources/aegis/account.html"), "utf8");
  const manifest = await readFile(
    resolve(dirname(fileURLToPath(import.meta.url)), "../overlay/chrome/browser/resources/aegis/account_icon.grdp"), "utf8");
  // 两份图都可以成功加载，须验证页面实际展示的是安装图标对应的资源。
  const icon = manifest.match(
    /<include name="IDR_AEGIS_ACCOUNT_ICON" resource_path="([^"]+)"/u,
  );
  assert.ok(icon, "应用图标必须注册本地 WebUI 路径");
  const brand = html.match(/<img\b[^>]*\bclass="brand"[^>]*>/u);
  assert.equal(brand?.[0].match(/\bsrc="([^"]+)"/u)?.[1], icon[1]);
});

// 菜单、授权弹窗、改密和设置共用产品全称。只核对可见文案，协议名和存储键不参与品牌替换。
test("密码同步各入口统一显示 Aegis Link 全称", async () => {
  const sources = [
    ["ui/toolbar/app_menu_model.cc", ["Aegis Link 密码库", "Aegis Link 密碼庫", "Aegis Link password vault"]],
    ["ui/webui/aegis/link_vault_consent.cc", ["Aegis Link 密码同步", "Aegis Link 密碼同步", "Aegis Link password sync"]],
    ["ui/webui/aegis/link_vault_dialog.cc", ["修改 Aegis Link 密码", "變更 Aegis Link 密碼", "Change Aegis Link password"]],
    ["resources/aegis/account.js", ["登录 Aegis Link", "登入 Aegis Link", "Sign in to Aegis Link"]],
  ];
  for (const [path, expected] of sources) {
    const source = await readBrowserSource(path);
    for (const label of expected) assert.ok(source.includes(label), label);
    const literals = source.match(path.endsWith(".cc") ? /u"[^"\n]*"/g : /"[^"\n]*"/g);
    for (const literal of literals) {
      assert.doesNotMatch(literal, /(?<!Aegis )\bLink\b|Aegis Aegis Link/, path);
    }
  }
});

// 设置只管理同步选择，移除可见按钮的同时必须撤回旧父页桥接和原生消息权限。
test("浏览器同步页只保留密码开关，不能发起备份、恢复或重建", async () => {
  for (const path of [
    "resources/aegis/account.html",
    "resources/aegis/account.css",
    "resources/aegis/account.js",
    "resources/settings/aegis_page/aegis_page.ts",
    "ui/webui/aegis/link_account_handler.cc",
  ]) {
    const source = await readBrowserSource(path);
    assert.doesNotMatch(source, /recoveryOptions|recoveryHelp|backupKey|passwordRecovery|ShowVaultSetting|passwordNote/, path);
    if (!path.endsWith(".css")) assert.match(source, /passwordSync/, path);
  }
  const dialog = await readBrowserSource("ui/webui/aegis/link_vault_dialog.cc");
  assert.doesNotMatch(dialog, /VaultMode::kRecover\b|用恢复密钥恢复/);
});

test("欢迎页、工具栏、菜单和同步资料在原生补丁中交付", async () => {
  const patch = await readFile(
    resolve(dirname(fileURLToPath(import.meta.url)), "../patches/0595-aegis-link-desktop-sync.patch"),
    "utf8",
  );
  for (const path of [
    "resources/aegis/account.html",
    "resources/aegis/account.js",
    "resources/aegis/account_crypto.js",
    "resources/aegis/account_sync.js",
    "ui/webui/aegis/link_account_handler.cc",
    "ui/webui/aegis/link_profile_data.cc",
    "ui/views/profiles/avatar_toolbar_button_state_manager.cc",
    "ui/views/profiles/profile_menu_view.cc",
    "ui/startup/startup_browser_creator.cc",
  ]) {
    assert.ok(patch.includes(" b/chrome/browser/" + path), path);
  }
  assert.ok(!patch.includes("chrome-extension://"));
});

// 从原生桥收到的正文开始验证，包括首次零版本、CAS 写入原文及 int64 上界。
test("集合版本使用精确 JSON 整数，字符串与无效写回执不可用", async () => {
  const read = (version) => collectionCall(async () => '{"data":{"version":' + version + '}}', "read", {});
  assert.equal((await read("0")).version, 0);
  for (const token of ['"0"', '"1"', "null", "-1", "1.5", "1e1", "9223372036854775808"])
    await assert.rejects(read(token), /invalid/);
  for (const expected of [0, 2147483648, 9007199254740993n, 9223372036854775806n]) {
    const next = BigInt(expected) + 1n;
    const call = async (action, input) => {
      assert.equal(action, "write");
      assert.equal(input.change, '{"expected_version":' + expected + ',"envelope":"cipher"}');
      return '{"data":{"version":' + next + '}}';
    };
    const saved = await collectionCall(call, "write", { change: { expected_version: expected, envelope: "cipher" } });
    const restored = parseStoredBase(JSON.stringify({ version: versionToken(saved.version), value: { version: "app-label" } }));
    assert.deepEqual(restored, { version: saved.version, value: { version: "app-label" } });
    assert.equal(BigInt(restored.version), next);
  }
  const input = { change: { expected_version: 0, envelope: "cipher" } };
  await assert.rejects(collectionCall(async () => '{"data":{"version":0}}', "write", input), /invalid/);
  await assert.rejects(collectionCall(never, "write", { change: { expected_version: "0" } }), /invalid/);
});
