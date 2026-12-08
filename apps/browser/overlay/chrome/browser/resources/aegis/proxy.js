// 代理设置只查询当前会话、套餐和节点；生命周期随原生设置分区结束。
import { sendWithPromise } from "chrome://resources/js/cr.js";
import { proxyPanel, planDetails } from "./account_proxy.js";

export function initializeProxy(root, signal) {
  const zh = navigator.language.startsWith("zh");
  const el = (id) => root.querySelector("#" + id);
  const call = (action, input = {}) => sendWithPromise("aegisLinkAccount", action, input);
  const identity = el("identity");
  const plan = el("plan");
  const planStatus = el("planStatus");
  const signedOut = el("signedOut");
  const summary = el("summary");
  const checking = zh ? "正在确认登录状态…" : "Checking sign-in status…";
  const show = proxyPanel(root, signal, call, zh, () => recheckSession(2000));
  el("directTitle").textContent = zh ? "当前使用直连" : "Connected directly";
  el("directHint").textContent = zh ? "尚未登录。登录后可查看订阅节点，选择代理模式。" :
      "You’re signed out. Sign in to see your subscription nodes and choose a proxy mode.";
  el("login").textContent = zh ? "登录 Aegis Link" : "Sign in to Aegis Link";

  let account;
  let pending = false;
  let queued = false;
  let revision = 0;
  let timer;

  function clear() {
    account = undefined;
    identity.textContent = "";
    planStatus.textContent = "";
    plan.textContent = "";
    signedOut.hidden = true;
    summary.hidden = false;
    show(null);
  }

  function schedule(delay) {
    clearTimeout(timer);
    if (!signal.aborted && !document.hidden) timer = setTimeout(refresh, delay);
  }

  // 标签失焦隐藏或节点服务报告换号时，先撤下旧资料，使晚到的回执失效。
  function recheckSession(delay) {
    revision++;
    clear();
    plan.textContent = checking;
    schedule(delay);
  }

  // 原生会话和套餐读取共用一个请求槽；切回标签时合并待执行的核验。
  async function refresh() {
    if (signal.aborted || document.hidden) return;
    if (pending) {
      queued = true;
      return;
    }
    pending = true;
    const request = revision;
    let delay = 60000;
    let verified = false;
    try {
      const user = await call("session");
      if (request !== revision) return;
      if (user.id !== account) clear();
      verified = true;
      account = user.id;
      identity.textContent = user.email;
      show(user);
      const subscription = await call("subscription", { account });
      if (request !== revision) return;
      const { active, status, details } = planDetails(subscription, zh);
      planStatus.dataset.active = String(active);
      planStatus.textContent = status;
      plan.textContent = details;
    } catch (error) {
      if (request !== revision) return;
      if (error === "signin") {
        clear();
        summary.hidden = true;
        signedOut.hidden = false;
      } else {
        // 服务不可达与已退出是两种状态。仅已核验的账号可以继续看到节点控件。
        if (!verified) clear();
        planStatus.textContent = "";
        plan.textContent = verified
          ? (zh ? "暂时无法读取套餐，稍后会自动重试。" : "Subscription unavailable. Retrying shortly.")
          : (zh ? "暂时无法确认登录状态，稍后会自动重试。" : "Cannot verify sign-in. Retrying shortly.");
        delay = 10000;
      }
    } finally {
      pending = false;
      if (queued) {
        queued = false;
        schedule(0);
      } else if (request === revision) {
        schedule(delay);
      }
    }
  }

  // 切走原生设置分区时文档仍可见，必须像关闭标签页一样撤销回包和定时器。
  signal.addEventListener("abort", () => {
    revision++;
    clearTimeout(timer);
  }, {once: true});
  document.addEventListener("visibilitychange", () => recheckSession(0), {signal});
  plan.textContent = checking;
  // 设置外壳等待首次核验，后续轮询继续由本分区管理。
  return refresh();
}

if (location.origin === "chrome://aegis" && location.pathname === "/proxy.html") {
  location.replace("chrome://settings/aegisProxy");
}
