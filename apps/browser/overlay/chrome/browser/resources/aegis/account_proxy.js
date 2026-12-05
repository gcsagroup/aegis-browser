// 内置账号页只交换模式、节点 ID 和公开状态，凭证与分流由普通 Profile 独占。
export function proxyPanel(call, zh) {
  const el = (id) => document.getElementById(id);
  const panel = el("proxies");
  const modes = el("proxyMode");
  const choices = el("proxyNodes");
  const status = el("proxyState");
  const t = (cn, en) => zh ? cn : en;
  const direct = t("直连", "Direct");
  const auto = new Option(t("自动 · 按规则分流", "Auto · By rule"), "auto");
  const global = new Option(t("全局代理", "Global proxy"), "global");
  modes.replaceChildren(new Option(direct, "direct"), auto, global);
  el("proxyLabel").textContent = t("浏览器代理", "Browser proxy");
  el("proxyModeLabel").textContent = t("代理模式", "Proxy mode");
  el("proxyNodeLabel").textContent = t("代理节点", "Proxy node");
  el("proxyRefresh").textContent = t("刷新节点", "Refresh nodes");
  el("proxyHint").textContent = t(
    "切换节点不改变模式。自动模式仅代理命中内置规则的请求。全局代理仍对账号服务和本地地址直连。",
    "Changing nodes keeps the mode. Auto proxies matching requests only. Global still connects directly to account services and local addresses."
  );
  let account, timer, signature;
  let sequence = 0;

  // 工具栏和其他窗口可能随时切换模式。状态刷新不重建未改变的选项。
  function paint(state) {
    const { nodes, mode, node } = state;
    // 核验失败时保留之前的分流范围，允许用户明确退回直连。
    auto.disabled = global.disabled = !nodes.length;
    modes.disabled = !nodes.length && mode === "direct";
    if (modes.value !== mode) modes.value = mode;
    const key = JSON.stringify(nodes);
    if (signature !== key) {
      signature = key;
      choices.replaceChildren();
      for (const item of nodes) choices.add(new Option(item.name, item.id));
      if (!nodes.length) choices.add(new Option(t("暂无可用节点", "No active nodes"), ""));
    }
    if (choices.value !== node) choices.value = node;
    choices.disabled = !nodes.length;
    if (state.failed) return t("订阅核验失败，请刷新节点。", "Verification failed. Refresh nodes.");
    if (state.status === "error") return t("节点连接失败，请刷新或切换节点。", "Connection failed. Refresh or switch nodes.");
    if (state.status === "connecting") return t("正在切换连接…", "Switching connection…");
    if (state.loading && !nodes.length) return t("正在读取订阅…", "Loading subscription…");
    if (!nodes.length) return t("当前无可用订阅节点，使用直连。", "No active nodes. Using direct connection.");
    if (mode === "direct") return t("直连 · 预选节点暂不使用", "Direct · Selected node is inactive");
    const label = mode === "auto"
      ? t("规则节点 · ", "Rule node · ")
      : t("全局代理 · ", "Global proxy · ");
    return label + nodes.find((item) => item.id === node).name;
  }

  // 换号或新选择之后，丢弃先前异步响应。隐藏页面不持续轮询。
  async function update(change = {}) {
    clearTimeout(timer);
    const seq = ++sequence;
    if (!account || document.hidden) return;
    try {
      const state = await call("proxy", { account, ...change });
      if (seq !== sequence) return;
      if (state.account !== account || !state.nodes) throw Error();
      const text = paint(state);
      if (status.textContent !== text) status.textContent = text;
      timer = setTimeout(update, state.loading || state.status === "connecting" ? 350 : 2000);
    } catch {
      if (seq !== sequence) return;
      reset();
      status.textContent = t("无法读取代理状态，请刷新账号页。", "Cannot read proxy status. Reload the account page.");
    }
  }

  function reset() {
    signature = undefined;
    modes.value = "direct";
    modes.disabled = true;
    choices.replaceChildren();
    choices.disabled = true;
    status.textContent = "";
  }
  document.addEventListener("visibilitychange", () => update());
  modes.onchange = () => update({ mode: modes.value });
  choices.onchange = () => update({ node: choices.value });
  el("proxyRefresh").onclick = () => update({ refresh: true });
  return (user) => {
    const id = user?.subscriptions ? user.id : undefined;
    if (id !== account) reset();
    account = id;
    panel.hidden = !id;
    void update();
  };
}
