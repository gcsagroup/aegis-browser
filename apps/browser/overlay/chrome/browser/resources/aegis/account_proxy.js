// 独立代理页只交换模式、节点 ID 和公开状态，凭证与分流由普通 Profile 独占。
export function proxyPanel(root, signal, call, zh, invalidated, traditional = false) {
  const el = (id) => root.querySelector("#" + id);
  const panel = el("proxies");
  const modes = el("proxyMode");
  const choices = el("proxyNodes");
  const status = el("proxyState");
  const hint = el("proxyHint");
  const t = (cn, en, tw) => traditional ? tw : zh ? cn : en;
  const direct = t("直连", "Direct", "直連");
  const auto = new Option(t("自动", "Auto", "自動"), "auto");
  const global = new Option(t("全局代理", "Global proxy", "全域代理"), "global");
  modes.replaceChildren(new Option(direct, "direct"), auto, global);
  el("proxyModeLabel").textContent = t("代理模式", "Proxy mode", "代理模式");
  el("proxyNodeLabel").textContent = t("代理节点", "Proxy node", "代理節點");
  hint.textContent = t("账号服务和本地地址直连", "Account services and local addresses connect directly", "帳號服務和本機位址直連");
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
      // 只更新选项，保留原生选择框用于截断长名称的 selectedcontent。
      choices.options.length = 0;
      for (const item of nodes) choices.add(new Option(item.name, item.id));
      if (!nodes.length) choices.add(new Option(t("暂无可用节点", "No active nodes", "暫無可用節點"), ""));
    }
    if (choices.value !== node) choices.value = node;
    choices.disabled = !nodes.length;
    // 颜色和状态文字依据原生连接结果。只有全局模式需要提示直连例外。
    hint.hidden = mode !== "global";
    status.dataset.state = state.failed ? "error" : state.status;
    if (state.failed) return t("订阅核验失败，稍后会自动重试。", "Subscription verification failed. It will retry automatically.", "訂閱驗證失敗，稍後會自動重試。");
    if (state.status === "error") return t("节点连接失败，可切换节点。", "Connection failed. Try another node.", "節點連線失敗，可切換節點。");
    if (state.status === "connecting") return t("正在切换连接…", "Switching connection…", "正在切換連線…");
    if (state.loading && !nodes.length) return t("正在读取订阅…", "Loading subscription…", "正在讀取訂閱…");
    if (!nodes.length) {
      if (mode === "direct" && state.status === "direct")
        return t("暂无可用节点，当前直连。", "No active nodes. Using direct connection.", "暫無可用節點，目前直連。");
      return t("暂无可用节点，尚未确认当前线路。", "No active nodes. Route unconfirmed.", "暫無可用節點，尚未確認目前的線路。");
    }
    if (mode === "direct") return t("直连 · 预选节点暂不使用", "Direct · Selected node is inactive", "直連 · 暫不使用預選節點");
    const selected = nodes.find(item => item.id === node);
    if (!selected || state.status !== "ready") {
      status.dataset.state = "unknown";
      return t("线路尚未确认，请检查所选节点。", "Route unconfirmed. Check the selected node.", "尚未確認線路，請檢查所選節點。");
    }
    const label = mode === "auto"
      ? t("已连接 · ", "Connected · ", "已連線 · ")
      : t("全局代理 · ", "Global proxy · ", "全域代理 · ");
    return label + selected.name;
  }

  // 换号或新选择之后，丢弃先前异步响应。隐藏页面不持续轮询。
  async function update(change = {}) {
    clearTimeout(timer);
    const seq = ++sequence;
    if (!account || document.hidden) return;
    try {
      const state = await call("proxy", { account, ...change });
      if (seq !== sequence) return;
      if (state.account !== account) {
        invalidated();
        return;
      }
      if (!state.nodes) throw Error();
      const text = paint(state);
      if (status.textContent !== text) status.textContent = text;
      timer = setTimeout(update, state.loading || state.status === "connecting" ? 350 : 2000);
    } catch {
      if (seq !== sequence) return;
      reset();
      status.dataset.state = "error";
      status.textContent = t("暂时无法读取代理状态，稍后会自动重试。", "Proxy status is unavailable. Retrying shortly.", "暫時無法讀取代理狀態，稍後會自動重試。");
      timer = setTimeout(update, 5000);
    }
  }

  function reset() {
    signature = undefined;
    modes.value = "direct";
    modes.disabled = true;
    choices.options.length = 0;
    choices.disabled = true;
    hint.hidden = true;
    delete status.dataset.state;
    status.textContent = "";
  }
  signal.addEventListener("abort", () => {
    sequence++;
    clearTimeout(timer);
  }, {once: true});
  document.addEventListener("visibilitychange", () => update(), {signal});
  modes.onchange = () => update({ mode: modes.value });
  choices.onchange = () => update({ node: choices.value });
  return (user) => {
    const id = user?.id;
    if (id !== account) reset();
    account = id;
    panel.hidden = !id;
    void update();
  };
}

// 节点列表为空不等于套餐失效，套餐名和到期时间以门户返回的当前周期为准。
export function planDetails(summary, zh, traditional = false) {
  if (summary.plan) {
    const end = new Date(summary.end);
    const date = Number.isFinite(end.getTime())
      ? end.toLocaleString(traditional ? "zh-TW" : zh ? "zh-CN" : "en", { dateStyle: "medium", timeStyle: "short" })
      : "";
    return {
      active: true,
      status: traditional ? "訂閱有效" : zh ? "订阅有效" : "Active",
      details: [summary.plan, date && (zh ? date + " 到期" : "Expires " + date)]
        .filter(Boolean).join(" · "),
    };
  }
  let status = traditional ? "訂閱尚未生效" : zh ? "订阅尚未生效" : "Subscription pending";
  if (summary.state === "expired") status = traditional ? "訂閱已到期" : zh ? "订阅已到期" : "Subscription expired";
  if (summary.state === "no_period") status = traditional ? "暫無有效訂閱" : zh ? "暂无有效订阅" : "No active subscription";
  return { active: false, status, details: "" };
}
