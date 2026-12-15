// 代理页只选择普通资料的模式，不能创建网站规则或把旧会话结果带给新用户。
import assert from "node:assert/strict";
import { test } from "node:test";
import { planDetails, proxyPanel } from "../overlay/chrome/browser/resources/aegis/account_proxy.js";

test("节点与模式独立写入，失去订阅和换号会移除旧节点", async (t) => {
  const fields = new Map(
    ["proxies", "proxyMode", "proxyNodes", "proxyState", "proxyLabel", "proxyModeLabel", "proxyNodeLabel", "proxyHint"].map(
      (id) => [id, { dataset: {} }],
    ),
  );
  const select = fields.get("proxyNodes");
  const modes = fields.get("proxyMode");
  for (const field of [select, modes]) {
    field.options = [];
    field.replaceChildren = (...options) => {
      field.options = options;
      field.value = options[0]?.value ?? "";
    };
    field.add = (option) => field.options.push(option);
  }
  globalThis.document = { addEventListener() {} };
  globalThis.Option = class {
    constructor(text, value) {
      Object.assign(this, { text, value });
    }
  };
  const requests = [];
  // 设置路由向代理面板提供当前分区和卸载信号，覆盖同一份生产契约。
  const root = { querySelector: (selector) => fields.get(selector.slice(1)) };
  const lifecycle = new AbortController();
  const panel = proxyPanel(root, lifecycle.signal, (method, input) => {
    assert.equal(method, "proxy");
    const { promise, resolve } = Promise.withResolvers();
    requests.push({ input, resolve });
    return promise;
  }, true, () => panel(null));
  t.after(() => {
    lifecycle.abort();
    delete globalThis.document;
    delete globalThis.Option;
  });
  const answer = async (data) => {
    const { input, resolve } = requests.shift();
    resolve({ account: input.account, ...data });
    await Promise.resolve();
    return input;
  };
  const empty = { mode: "direct", node: "", nodes: [], status: "direct" };
  const granted = {
    mode: "auto",
    node: "@node:a",
    nodes: [
      { name: "入口 A", id: "@node:a" },
      { name: "入口 B", id: "@node:b" },
    ],
    status: "ready",
  };

  panel({ id: "first" });
  await answer(empty);
  assert.equal(select.disabled, true);
  assert.equal(modes.value, "direct");
  panel({ id: "first" });
  await answer(granted);
  assert.deepEqual(modes.options.map((item) => item.value), ["direct", "auto", "global"]);
  assert.deepEqual(select.options.map((item) => item.value), ["@node:a", "@node:b"]);
  assert.equal(modes.value, "auto");
  // 自动只显示名称，直连例外仅在全局模式下出现。
  assert.equal(modes.options[1].text, "自动");
  assert.equal(fields.get("proxyHint").hidden, true);
  assert.equal(select.value, "@node:a");

  // 代理页只发送被修改的维度，不能意外覆盖工具栏或另一窗口的最新选择。
  select.value = "@node:b";
  select.onchange();
  const switched = { ...granted, node: "@node:b" };
  assert.deepEqual(await answer(switched), { account: "first", node: "@node:b" });
  assert.equal(modes.value, "auto");
  assert.match(fields.get("proxyState").textContent, /已连接 · 入口 B/);
  assert.equal(fields.get("proxyState").dataset.state, "ready");
  modes.value = "global";
  modes.onchange();
  assert.deepEqual(await answer({ ...switched, mode: "global" }), {
    account: "first", mode: "global",
  });
  assert.equal(select.value, "@node:b");
  assert.match(fields.get("proxyState").textContent, /全局代理 · 入口 B/);
  assert.equal(fields.get("proxyHint").hidden, false);

  // 连接就绪也必须匹配当前节点，不能把其他节点当作已连接。
  modes.onchange();
  await answer({...switched, node: '@node:stale'});
  assert.match(fields.get('proxyState').textContent, /尚未确认/);
  assert.equal(fields.get('proxyState').dataset.state, 'unknown');
  // 暂时失去核验时不可冒称直连，但用户仍可主动选择直连。
  panel({ id: "first" });
  await answer({ ...empty, mode: "global", failed: true, status: "error" });
  assert.match(fields.get("proxyState").textContent, /核验失败/);
  assert.equal(fields.get("proxyState").dataset.state, "error");
  assert.equal(modes.value, "global");
  assert.equal(modes.disabled, false);
  assert.equal(select.disabled, true);
  panel({ id: "first" });
  await answer(empty);
  assert.equal(modes.value, "direct");
  assert.equal(select.value, "");

  panel({ id: "first" });
  panel({ id: "second" });
  await answer(granted);
  assert.equal(select.options.length, 0);
  await answer(empty);
  panel({ id: "second" });
  await answer({ ...empty, account: "another" });
  assert.equal(fields.get("proxies").hidden, true);
});

// 在线节点可能因时钟、版本或协议不满足条件而暂时不可用，不能误报套餐过期。
test("独立显示当前套餐和节点可用性", () => {
  const result = planDetails({
    state: "nodes_unavailable", plan: "开发套餐", end: "2026-12-15T05:54:31Z",
  }, true);
  assert.equal(result.status, "订阅有效");
  assert.equal(result.active, true);
  assert.match(result.details, /开发套餐 · .*到期/);
  assert.deepEqual(planDetails({ state: "expired" }, true), {
    active: false, status: "订阅已到期", details: "",
  });
  assert.equal(planDetails({ state: "no_period" }, true).status, "暂无有效订阅");
});

test("代理套餐状态按界面语言显示，用户的套餐名不翻译", () => {
  for (const [zh, traditional, title, expired] of [
    [true, true, "訂閱有效", "訂閱已到期"],
    [true, false, "订阅有效", "订阅已到期"],
    [false, false, "Active", "Subscription expired"],
  ]) {
    const result = planDetails({ plan: "开发套餐", end: "2026-12-15T05:54:31Z" }, zh, traditional);
    assert.equal(result.status, title);
    assert.ok(result.details.startsWith("开发套餐 · "));
    assert.equal(planDetails({state: "expired"}, zh, traditional).status, expired);
  }
});
