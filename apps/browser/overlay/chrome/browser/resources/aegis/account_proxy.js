// 仅与内置账号页交换入口名称、ID 和网站状态。凭证及规则发布留在浏览器进程。
export function proxyPanel(call, zh) {
  const el = (id) => document.getElementById(id);
  const panel = el("proxies");
  const nodes = el("proxyNodes");
  const domain = el("proxyWebsite");
  const toggle = el("proxyToggle");
  const status = el("proxyState");
  const t = (cn, en) => zh ? cn : en;
  el("proxyLabel").textContent = t("订阅代理", "Subscription proxy");
  el("proxyRefresh").textContent = t("刷新节点", "Refresh nodes");
  domain.setAttribute("aria-label", t("网站域名", "Website domain"));
  el("proxyHint").textContent = t(
    "选择节点后，可在工具栏打开「本站代理」，或在这里按网站设置。规则覆盖该网站、子域名和页面加载的资源。其他网站保持原连接。",
    "Choose a node, then enable the site proxy in the toolbar or here. Rules cover the site, subdomains and page resources. Other sites keep their usual connection."
  );
  let account, sequence = 0, timer, address, enabled = false;

  // 延迟返回的状态不能覆盖刚输入的网站或新账号。等待核心验证完成后才显示已连接。
  async function update(change = {}, attempts = 0) {
    clearTimeout(timer);
    const seq = ++sequence;
    if (!account) return;
    const host = domain.value.trim();
    const website = host && !/[\s/:@?#*\\]/.test(host) ? "https://" + host : "";
    if (!website || address !== website) toggle.disabled = true;
    address = website;
    try {
      const state = await call("proxy", { account, website, ...change });
      if (seq !== sequence) return;
      if (!state.nodes) throw Error();
      const available = state.nodes.some((n) => n.id === state.selected);
      const placeholder = t("选择订阅节点", "Select a node");
      nodes.replaceChildren(new Option(placeholder, ""));
      for (const n of state.nodes) nodes.add(new Option(n.name, n.id));
      nodes.value = available ? state.selected : "";
      status.title = state.reason || "";
      enabled = !!state.on;
      toggle.textContent = enabled ? t("关闭代理", "Disable") : t("启用代理", "Enable");
      toggle.disabled = !state.site || state.loading || state.connecting || (!available && !enabled);
      if (state.loading || state.connecting) {
        if (attempts >= 100) throw Error();
        status.textContent = state.loading ? t("正在读取订阅…", "Loading subscription…")
          : t("正在更新网站连接…", "Updating connection…");
        timer = setTimeout(() => update({}, attempts + 1), 300);
      } else if (state.failed || (state.selected && !available)) {
        status.textContent = t("节点不可用，请刷新或重新选择。", "Node unavailable. Refresh or choose another node.");
      } else if (!state.nodes.length) {
        status.textContent = t("当前订阅暂无可用的 VLESS Vision 节点。", "No active VLESS Vision nodes in this subscription.");
      } else if (host && !state.site) {
        status.textContent = t("请检查网站域名，或稍后重试。", "Check the domain or try again.");
      } else if (state.site) {
        status.textContent = state.site + " · " + (state.ready && enabled
          ? t("代理已连接", "Proxy connected")
          : enabled ? t("代理未连接，刷新该网站重试", "Proxy disconnected. Reload the site to retry.")
          : state.error ? t("连接失败，请检查节点后重试。", state.reason) : t("使用原连接", "Default connection"));
      } else {
        status.textContent = "";
      }
    } catch {
      if (seq !== sequence) return;
      toggle.disabled = true;
      nodes.replaceChildren();
      status.textContent = t("无法更新代理，请刷新账号页。", "Could not update the proxy. Reload this page.");
    }
  }
  nodes.onchange = () => update({ select: nodes.value });
  el("proxyRefresh").onclick = () => update({ refresh: true });
  domain.oninput = () => update();
  toggle.onclick = () => {
    toggle.disabled = true;
    void update({ enabled: !enabled });
  };
  return (user) => {
    const id = user?.subscriptions ? user.id : undefined;
    if (id !== account) {
      nodes.replaceChildren();
      status.textContent = domain.value = "";
    }
    account = id;
    panel.hidden = !id;
    void update();
  };
}
