// 验证原生账号页的加密协议和原生资源随锁定的 Chromium 补丁交付。
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  fingerprint,
  importAccountKey,
  seal,
  unseal,
} from "../overlay/chrome/browser/resources/aegis/account_crypto.js";
import { synchronize } from "../overlay/chrome/browser/resources/aegis/account_sync.js";
import { combineBookmarks } from "../overlay/chrome/browser/resources/aegis/account_bookmarks.js";
import { mergeTree } from "../overlay/chrome/browser/resources/aegis/account_merge.js";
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
function mockStorage(t, databases = []) {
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

test("首次自动开启七类，历史仅显式开启，全部关闭和损坏配置不会自动启用", async (t) => {
  mockStorage(t);
  const owner = { id: "one", origin: "https://portal.example" };
  const first = await bindAccount(owner);
  assert.equal(first.firstLink, true);
  assert.equal(readSelection(null).length, 7);
  assert.ok(!syncKinds(first).includes("history_tabs"));
  toggleKind(first, "history_tabs", true);
  toggleKind(first, "apps", false);
  const resumed = await bindAccount(owner);
  assert.equal(resumed.firstLink, true);
  assert.ok(syncKinds(resumed).includes("history_tabs"));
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
  assert.deepEqual(syncKinds(await bindAccount(owner)), []);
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
  assert.equal(view.count, 3);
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

test("新地址自动上传，旧地址须明确保存，写入失败不丢失保护，换号后重建边界", async (t) => {
  mockStorage(t);
  const user = await bindAccount({ origin: "https://portal.example", id: "one" });
  const master = await newKey();
  const kind = "addresses";
  const binding = JSON.stringify(["aegis-link-v1", user.origin, user.id, kind]);
  let base,
    count,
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
      return { version: "1", envelope: await seal(cloud, master, binding) };
    if (fail) throw Error("network");
    cloud = (await unseal(input.change.envelope, master, binding, never)).value;
    return { version: "2" };
  };
  const run = (importLocal = false, epoch = "first") =>
    synchronize(
      call,
      user,
      kind,
      master,
      never,
      never,
      {
        epoch,
        importLocal,
        report: (n) => {
          count = n;
        },
      },
      store,
    );
  await run();
  assert.equal(count, 1);
  assert.deepEqual(local, { old: "private", remote: "saved" });
  local.next = "new";
  await run();
  assert.deepEqual(cloud, { remote: "saved", next: "new" });
  fail = true;
  await assert.rejects(run(true), /network/);
  assert.equal(count, 1);
  fail = false;
  await run();
  assert.ok(!cloud.old);
  await run(true);
  assert.equal(cloud.old, "private");
  assert.equal(count, 0);
  await run(false, "same-data");
  assert.equal(count, 0);
  await assert.rejects(run(true, "stale-confirmation"), /account/);
  local = { other: "different account" };
  await run(false, "after-switch");
  assert.ok(!cloud.other);
  assert.equal(local.other, "different account");
});

// Windows 与 Linux 的默认系统主题标记可能不同，自定义配色和字号均不能被自动上传。
test("出厂偏好可自动下载，已有个性化设置等待确认", async () => {
  for (const system of [true, false]) {
    const theme = { system, scheme: 0, gray: false };
    assert.deepEqual(await existingIDs("themes", theme), []);
    assert.deepEqual(await existingIDs("themes", { ...theme, color: "1" }), ["themes"]);
  }
  const local = { defaultSize: 22 };
  const ids = await existingIDs("preferences", local, () => ({ defaultSize: 16 }));
  assert.deepEqual(partitionLocal("preferences", local, ids), { count: 1 });
});

const never = () => assert.fail("不应要求用户交互");
const newKey = () =>
  importAccountKey(crypto.getRandomValues(new Uint8Array(32)).toBase64());

// 通过真实加密和合并路径验证失败重试、旧版私有标识及换号边界。
test("首登自动合并书签，失败后可重试，旧版保留项和换号前书签不自动上传", async (t) => {
  mockStorage(t);
  const owner = { origin: "https://portal.example", id: "one" };
  const master = await newKey();
  const kind = "bookmark_tree";
  const tree = (...bar) => ({ bar, other: [], mobile: [] });
  const link = (id) => ({ id, title: id, url: "https://example.test/" + id });
  let user = await bindAccount(owner);
  let local = tree(link("old"));
  let cloud = tree(link("cloud"));
  let fail = true;
  let writes = 0;
  let base;
  const store = {
    read: async () => base,
    save: async (_key, _master, value) => {
      base = structuredClone(value);
    },
  };
  const call = async (action, input) => {
    const binding = JSON.stringify(["aegis-link-v1", user.origin, user.id, kind]);
    if (action === "profile") {
      if ("value" in input) local = input.value;
      return local;
    }
    if (action === "read")
      return {
        version: String(writes + 1),
        envelope: await seal(cloud, master, binding),
      };
    assert.equal(action, "write");
    if (fail) throw Error("conflict");
    cloud = (await unseal(input.change.envelope, master, binding, never)).value;
    writes++;
    return { version: String(writes + 1) };
  };
  const run = () =>
    synchronize(
      call,
      user,
      kind,
      master,
      never,
      never,
      {
        epoch: user.epoch,
        report: () => {},
      },
      store,
    );
  await assert.rejects(run(), /conflict/);
  assert.deepEqual(local, tree(link("old")));
  fail = false;
  user = await bindAccount(owner);
  await run();
  assert.deepEqual(cloud, tree(link("old"), link("cloud")));
  assert.deepEqual(local, cloud);
  await run();
  assert.equal(writes, 1);

  // 即使当前仍是首次关联，也不能推翻已经落盘的本机保留清单。
  base.ids = ["private"];
  local.bar.push(link("private"));
  await run();
  assert.equal(writes, 1);
  unbindAccount();
  user = await bindAccount({ ...owner, id: "two" });
  base = undefined;
  cloud = tree(link("second"));
  await run();
  assert.equal(writes, 1);
  assert.deepEqual(
    local.bar.map((node) => node.id),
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
  assert.throws(() => mergeTree(edit, remote, initial), /choice/);
  assert.deepEqual(mergeTree(edit, remote, initial, "cloud"), remote);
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
  mockStorage(t);
  const original =
    "AQUFBQUFBQUFBQUFBQUFBQUCAgICAgICAgICAgIgUmmk2ohd/4NfqyHMKL2hMCxTRK7ivQ/wARwXbcbus1ij80AGIjZTDnL7Ukt19XyV0p0Z9DjK2HT56Uz4bKg=";
  const user = { id: "one", origin: "https://portal.example.test" };
  const expected = [{ title: "Old", url: "https://example.test/" }];
  const key = await newKey();
  const empty = () => ({ bar: [], other: [], mobile: [] });
  let local = empty(),
    remote = { version: "0" },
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
        ? { version: "1", envelope: original }
        : remote;
    assert.equal(action, "write");
    assert.equal(input.collection, "bookmark_tree");
    if (stale) throw new Error("conflict");
    assert.equal(input.change.expected_version, remote.version);
    remote = { version: String(++writeCount), envelope: input.change.envelope };
    return remote;
  };
  const sync = (old) =>
    synchronize(
      call,
      user,
      "bookmark_tree",
      key,
      never,
      old,
      { epoch: "first", report: () => {} },
      store,
    );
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
  const resources = new URL(
    "../overlay/chrome/browser/resources/aegis/",
    import.meta.url,
  );
  const html = await readFile(new URL("account.html", resources), "utf8");
  const manifest = await readFile(new URL("account_icon.grdp", resources), "utf8");
  // 两份图都可以成功加载，须验证页面实际展示的是安装图标对应的资源。
  const icon = manifest.match(
    /<include name="IDR_AEGIS_ACCOUNT_ICON" resource_path="([^"]+)"/u,
  );
  assert.ok(icon, "应用图标必须注册本地 WebUI 路径");
  const brand = html.match(/<img\b[^>]*\bclass="brand"[^>]*>/u);
  assert.equal(brand?.[0].match(/\bsrc="([^"]+)"/u)?.[1], icon[1]);
});

test("欢迎页、工具栏、菜单和同步资料在原生补丁中交付", async () => {
  const patch = await readFile(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      "../patches/0562-aegis-link-desktop-sync.patch",
    ),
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
