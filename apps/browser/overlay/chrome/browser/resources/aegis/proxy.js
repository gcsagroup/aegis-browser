// 独立代理页只读取会话和套餐，选择操作由原生订阅服务复核。没有同步权限。
import { sendWithPromise } from "chrome://resources/js/cr.js";
import { proxyPanel, planDetails } from "./account_proxy.js";

const zh = navigator.language.startsWith("zh");
const el = (id) => document.getElementById(id);
const call = (action, input = {}) => sendWithPromise("aegisLinkAccount", action, input);
const identity = el("identity");
const plan = el("plan");
const planStatus = el("planStatus");
const refreshButton = el("proxyRefresh");
const login = el("login");
const show = proxyPanel(call, zh, () => {
  clear();
  plan.textContent = zh ? "登录状态已改变，请刷新。" : "Session changed. Refresh to continue.";
});
document.documentElement.lang = zh ? "zh-CN" : "en";
document.title = el("proxyLabel").textContent;
login.textContent = zh ? "登录账号" : "Sign in";

let account;
let pending = false;
let timer;

function clear() {
  account = undefined;
  identity.textContent = "";
  planStatus.textContent = "";
  plan.textContent = "";
  show(null);
}

// 绑定套餐读取开始时的会话。切回页面重新核验，不依赖同步任务是否开启。
async function refresh(force) {
  if (pending || document.hidden) return;
  clearTimeout(timer);
  pending = true;
  refreshButton.disabled = true;
  try {
    const user = await call("session");
    if (user.id !== account) clear();
    account = user.id;
    identity.textContent = user.email;
    login.hidden = true;
    show(user, force);
    const summary = await call("subscription", { account });
    if (user.id === account) {
      const { active, status, details } = planDetails(summary, zh);
      planStatus.dataset.active = String(active);
      planStatus.textContent = status;
      plan.textContent = details;
    }
  } catch (error) {
    if (error === "signin") {
      clear();
      identity.textContent = zh ? "未登录 · 直连" : "Signed out · Direct";
      login.hidden = false;
    } else {
      // 本次未能确认套餐时收起旧标记，避免把过期的核验结果显示为有效。
      planStatus.textContent = "";
      plan.textContent = zh ? "暂时无法读取套餐，请刷新。" : "Cannot read subscription. Try refreshing.";
    }
  } finally {
    pending = false;
    refreshButton.disabled = false;
    timer = setTimeout(() => refresh(false), 60000);
  }
}

refreshButton.onclick = () => refresh(true);
document.addEventListener("visibilitychange", () => refresh(false));
void refresh(false);
