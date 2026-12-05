// 代理页只选择普通资料的模式，不能创建网站规则或把旧会话结果带给新用户。
import assert from "node:assert/strict";
import { test } from "node:test";
import { planText, proxyPanel } from "../overlay/chrome/browser/resources/aegis/account_proxy.js";

test("节点与模式独立写入，失去订阅和换号会移除旧节点", async (t) => {
  const fields = Object.fromEntries(
    ["proxies", "proxyMode", "proxyNodes", "proxyState", "proxyLabel", "proxyModeLabel", "proxyNodeLabel", "proxyRefresh", "proxyHint"].map(
      (id) => [id, {}],
    ),
  );
  const select = fields.proxyNodes;
  const modes = fields.proxyMode;
  for (const field of [select, modes]) {
    field.replaceChildren = (...options) => {
      field.options = options;
      field.value = options[0]?.value ?? "";
    };
    field.add = (option) => field.options.push(option);
  }
  globalThis.document = { getElementById: (id) => fields[id], addEventListener() {} };
  globalThis.Option = class {
    constructor(text, value) {
      Object.assign(this, { text, value });
    }
  };
  const requests = [];
  const panel = proxyPanel((method, input) => {
    assert.equal(method, "proxy");
    const { promise, resolve } = Promise.withResolvers();
    requests.push({ input, resolve });
    return promise;
  }, true, () => panel(null));
  t.after(() => {
    panel(null);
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
  panel({ id: "first" }, true);
  await answer(granted);
  assert.deepEqual(modes.options.map((item) => item.value), ["direct", "auto", "global"]);
  assert.deepEqual(select.options.map((item) => item.value), ["@node:a", "@node:b"]);
  assert.equal(modes.value, "auto");
  assert.equal(select.value, "@node:a");

  // 代理页只发送被修改的维度，不能意外覆盖工具栏或另一窗口的最新选择。
  select.value = "@node:b";
  select.onchange();
  const switched = { ...granted, node: "@node:b" };
  assert.deepEqual(await answer(switched), { account: "first", node: "@node:b" });
  assert.equal(modes.value, "auto");
  assert.match(fields.proxyState.textContent, /规则节点 · 入口 B/);
  modes.value = "global";
  modes.onchange();
  assert.deepEqual(await answer({ ...switched, mode: "global" }), {
    account: "first", mode: "global",
  });
  assert.equal(select.value, "@node:b");
  assert.match(fields.proxyState.textContent, /全局代理 · 入口 B/);

  // 暂时失去核验时不可冒称直连，但用户仍可主动选择直连。
  panel({ id: "first" }, true);
  await answer({ ...empty, mode: "global", failed: true, status: "error" });
  assert.match(fields.proxyState.textContent, /核验失败/);
  assert.equal(modes.value, "global");
  assert.equal(modes.disabled, false);
  assert.equal(select.disabled, true);
  panel({ id: "first" }, true);
  await answer(empty);
  assert.equal(modes.value, "direct");
  assert.equal(select.value, "");

  panel({ id: "first" }, true);
  panel({ id: "second" });
  await answer(granted);
  assert.equal(select.options.length, 0);
  await answer(empty);
  panel({ id: "second" }, true);
  await answer({ ...empty, account: "another" });
  assert.equal(fields.proxies.hidden, true);
});

// 在线节点可能因时钟、版本或协议不满足条件而暂时不可用，不能误报套餐过期。
test("独立显示当前套餐和节点可用性", () => {
  assert.match(planText({
    state: "nodes_unavailable", plan: "开发套餐", end: "2026-12-15T05:54:31Z",
  }, true), /开发套餐 · 订阅有效 · .*到期/);
  assert.equal(planText({ state: "expired" }, true), "订阅已到期");
  assert.equal(planText({ state: "no_period" }, true), "暂无有效订阅");
});
