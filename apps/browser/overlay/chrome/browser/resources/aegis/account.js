// WebUI 只调用本机编译的账号消息；门户地址、Cookie 和 CSRF 均由浏览器进程处理。
import { sendWithPromise } from "chrome://resources/js/cr.js";
import { syncEnabledCollections } from "./account_sync.js";
import { openSignoutDialog } from "./account_signout.js";
import {
  catalog,
  bindAccount,
  unbindAccount,
  syncKinds,
  toggleKind,
} from "./account_catalog.js";
const locale = /^[a-z]{2,3}(?:[-_]|$)/i.test(document.documentElement.lang)
  ? document.documentElement.lang : navigator.language;
const zh = /^zh/i.test(locale);
const traditional = /^zh[-_](?:TW|HK|MO|Hant)/i.test(locale);
const words = new Map(
  Object.entries({
    backupKey: ["Back up recovery key", "备份恢复密钥", "備份復原金鑰"],
    recoveryHelp: ["Can't unlock after a password reset?", "重置密码后无法解锁？", "重設密碼後無法解鎖？"],
    recoveryHint: [
      "Sign in again on a device that previously synced passwords. If that device is unavailable, use a recovery key. Start over only if neither is available.",
      "请先在曾开启密码同步的原设备上用新密码登录。无法使用原设备时，可用备份的恢复密钥。两者都无法使用时，才考虑重新开始。",
      "請先在曾開啟密碼同步的原裝置上用新密碼登入。無法使用原裝置時，可用備份的復原金鑰。兩者都無法使用時，才考慮重新開始。",
    ],
    useKey: ["Use a recovery key", "使用恢复密钥", "使用復原金鑰"],
    startOver: ["Start a new vault", "重新建立密码库", "重新建立密碼庫"],
    passwordTitle: ["Sync passwords", "同步密码", "同步密碼"],
    passwordPrivacy: ["End-to-end encrypted", "端到端加密", "端對端加密"],
    passwordOff: [
      "Keep passwords on this device or turn on sync to autofill across devices.",
      "目前仅保存在本机。开启后，可在其他设备上自动填充。",
      "目前只儲存在本機。開啟後，可在其他裝置上自動填入。",
    ],
    passwordOn: [
      "New and updated passwords are encrypted on this device before syncing. Turning this off keeps copies already in Aegis Link.",
      "新保存或更新的密码会先在本机加密，再同步到 Aegis Link。关闭不会删除已同步的密码。",
      "新儲存或更新的密碼會先在本機加密，再同步至 Aegis Link。關閉不會刪除已同步的密碼。",
    ],
    back: ["Back to settings", "返回设置", "返回設定"],
    heading: ["Sign in to Aegis", "登录 Aegis", "登入 Aegis"],
    signed: ["Aegis", "Aegis", "Aegis"],
    welcomeTitle: ["Welcome to Aegis", "欢迎使用 Aegis", "歡迎使用 Aegis"],
    intro: [
      "Sign in to Aegis Link to sync bookmarks, browsing history and settings across devices.",
      "登录 Aegis Link，在不同设备上同步书签、浏览记录和设置。",
      "登入 Aegis Link，在不同裝置上同步書籤、瀏覽記錄和設定。",
    ],
    automatic: ["Automatic encrypted sync", "自动加密同步", "自動加密同步"],
    automaticHint: [
      "Bookmarks, reading list and settings sync by default.",
      "书签、阅读清单和设置等默认开启同步。",
      "預設自動同步書籤、閱讀清單與設定等項目。",
    ],
    historyChoice: [
      "Browsing history syncs by default. Turn this off in your browser account.",
      "默认同步浏览记录，可在浏览器账号页关闭。",
      "預設同步瀏覽記錄，可在瀏覽器帳號頁關閉。",
    ],
    existing: ["First sign-in", "首次登录", "首次登入"],
    existingHint: [
      "Enabled categories sync automatically with this account. You can change them in account settings.",
      "已开启的类别会自动同步到此账号，可在账号设置中调整。",
      "已開啟的類別會自動同步到此帳號，可在帳號設定中調整。",
    ],
    welcomeLogin: ["Sign in to Aegis Link", "登录 Aegis Link", "登入 Aegis Link"],
    reconnect: ["Retry connection", "重试连接", "重試連線"],
    offline: [
      "Aegis Link is unavailable. Try again or continue without signing in.",
      "暂时无法连接 Aegis Link。你可以重试或暂不登录。",
      "暫時無法連線至 Aegis Link。你可以重試或暫不登入。",
    ],
    signIn: ["Sign in", "登录", "登入"],
    skip: ["Not now", "暂不登录", "暫不登入"],
    choose: ["Sync on this device", "在此设备同步", "在此裝置同步"],
    activeHint: [
      "Enabled items sync automatically with your account and are encrypted.",
      "已开启的项目会自动加密同步到你的账号。",
      "已開啟的項目會自動加密同步到你的帳號。",
    ],
    storage: ["Could not save your selection.", "无法保存本机选择，请重试。", "無法儲存本機選擇，請重試。"],
    checking: ["Checking account…", "正在确认账号…", "正在確認帳號…"],
    retry: ["Retry", "重试", "重試"],
    network: [
      "Cannot reach the account service. Try again.",
      "无法连接账号服务，请重试。",
      "無法連線至帳號服務，請重試。",
    ],
    account: ["Your account changed. Sign in again.", "账号已变更，请重新登录。", "帳號已變更，請重新登入。"],
    unavailable: [
      "Browser data is not ready. Try again.",
      "浏览器资料尚未就绪，请重试。",
      "瀏覽器資料尚未就緒，請重試。",
    ],
    ...catalog,
  }),
);
const tr = (key) => (words.get(key) ?? words.get("network"))[traditional ? 2 : zh ? 1 : 0];
const el = (id) => document.getElementById(id);
// 只有原生设置页挂载的固定视图使用父页桥接；欢迎窗、退出窗和后台文档仍直接调用原生接口。
const embedded = window.parent !== window && location.hash === "#settings";
function call(action, input = {}) {
  if (!embedded) return sendWithPromise("aegisLinkAccount", action, input);
  return new Promise((resolve, reject) => {
    const {port1, port2} = new MessageChannel();
    const timer = setTimeout(() => { port1.close(); reject(new Error("network")); }, 180000);
    port1.onmessage = ({data}) => {
      clearTimeout(timer);
      port1.close();
      // 与原生 sendWithPromise 的失败值一致，失效会话必须触发本机解绑。
      if (data.error) reject(data.error);
      else resolve(data.result);
    };
    parent.postMessage({type: "aegis-link-request", action, input}, "chrome://settings", [port2]);
  });
}
const kinds = Object.keys(catalog);
for (const kind of kinds) {
  const label = document.createElement("label");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("role", "switch");
  input.id = kind;
  const icon = el("typeIcons").content.querySelector(`[data-icon="${kind}"]`);
  const text = document.createElement("span");
  text.textContent = tr(kind);
  label.append(icon.cloneNode(true), text, input);
  el("types").append(label);
}
const background = location.hash === "#autosync";
const menuView = () => new URLSearchParams(location.search).get("view");
// 历史记录中已下线的入口返回普通账号页，未识别的页面没有桥接权限。
if (
  location.search &&
  !["?view=portal-profile", "?view=signout"].includes(location.search)
) {
  location.replace(location.pathname);
}
// 状态栏只反馈当前页面发起的账号操作，后台同步不占用设置页。
function feedback(key) {
  el("status").textContent = key ? tr(key) : "";
}
// 其他账号标签页修改开关后也要刷新，不能用过期的界面选择覆盖已关闭的项目。
function renderSelection() {
  if (!user) return;
  const enabled = syncKinds(user);
  for (const kind of kinds) el(kind).checked = enabled.includes(kind);
}
const welcomeWindow = !embedded && await call("isWelcomeWindow");
// 入口加载失败时仅显示本地重试操作。切回标签不会把当前站点当作可用的账号门户。
const loginUnavailable = !embedded && !location.search && location.hash === "#login-unavailable";
// 只有普通旧账号地址需要进入设置。登录书签即使切到其他标签也不再跳转。
const legacyAccount = !embedded && !welcomeWindow && !background && !location.search;
const directSignin = legacyAccount && location.hash === "#signin";
const redirectToSettings = legacyAccount && !directSignin && !loginUnavailable &&
  location.hash !== "#login-recovery";
let user,
  busy = false;
document.documentElement.lang = traditional ? "zh-TW" : zh ? "zh-CN" : "en";
document
  .querySelectorAll("[data-copy]")
  .forEach((node) => (node.textContent = tr(node.dataset.copy)));
// 原生首启窗口拥有自己的引导布局，普通账号设置与设置中心共用导航和操作组件。
if (!welcomeWindow && !loginUnavailable && !directSignin && menuView() !== "signout") {
  document.body.classList.add("settings-surface", "account-settings");
  const back = el("account-back");
  back.title = tr("back");
  back.setAttribute("aria-label", tr("back"));
  back.hidden = false;
  document.querySelector("main > header").classList.add("settings-page-heading");
  for (const id of ["welcome", "sync"]) el(id).classList.add("settings-card");
  for (const id of ["login", "confirmLogout"]) el(id).classList.add("primary");
  for (const id of ["logout", "retry"]) el(id).classList.add("settings-action");
}
if (embedded) {
  document.body.classList.add("embedded-account");
  el("account-back").hidden = true;
}
if (welcomeWindow) {
  // 离线时在登录按钮的原位置重试，始终保留跳过入口，不跳入无法返回的登录页。
  el("login").before(el("retry"));
  el("retry").classList.remove("secondary");
  el("retry").textContent = tr("reconnect");
}
// 后台同步和首启欢迎窗不管理网站开关。
function show(account) {
  const changed = account?.epoch !== user?.epoch;
  user = account;
  // 首启布局和跳过操作仅属于原生欢迎窗，普通账号页和退出确认不受影响。
  const firstRun = welcomeWindow && !user;
  document.body.classList.toggle("first-run", firstRun);
  let heading = user ? "signed" : "heading";
  if (firstRun) heading = "welcomeTitle";
  el("heading").textContent = tr(heading);
  document.querySelector(".benefits").hidden = !firstRun;
  el("skip").hidden = !firstRun;
  el("login").textContent = tr(firstRun ? "welcomeLogin" : "signIn");
  el("identity").hidden = !user;
  el("identity").textContent = user?.email || "";
  el("sync").hidden = !user;
  // 只有当前账号的原生答复能点亮开关。旧构建和后台资料页不展示无法使用的功能。
  el("passwordRow").hidden = !embedded || typeof user?.passwordSync !== "boolean";
  el("recoveryOptions").hidden = el("passwordRow").hidden;
  el("backupKey").hidden = user?.passwordSync !== true;
  el("recoveryHelp").open = false;
  el("passwordSync").checked = user?.passwordSync === true;
  el("passwordNote").textContent = tr(user?.passwordSync ? "passwordOn" : "passwordOff");
  el("logout-label").textContent = user?.signoutLabel || "";
  el("logout").hidden = el("sync").hidden;
  // 内嵌设置由父页显示共用登录卡片，欢迎窗和恢复页使用自己的按钮。
  el("welcome").hidden = !!user || embedded;
  renderSelection();
  if (changed) feedback();
}
// 设置页只核实账号和开关。资料处理由独立的后台文档负责，旧版待处理标记不再参与渲染。
async function refresh() {
  if (loginUnavailable || directSignin) return;
  if (busy) return;
  busy = true;
  if (welcomeWindow) {
    el("retry").disabled = true;
    el("login").disabled = true;
  } else {
    el("retry").hidden = true;
  }
  el("logout").disabled = true;
  el("sync").querySelector("fieldset").disabled = true;
  let sessionVerified = false;
  try {
    const current = await navigator.locks.request("aegis-session", async () => {
      try {
        return bindAccount(await call("session"));
      } catch (error) {
        if (error === "signin") unbindAccount();
        throw error;
      }
    });
    sessionVerified = true;
    // 首启会话确认后由原生窗口恢复启动，此时也无需绘制同步设置。
    if (welcomeWindow) return;
    show(current);
    el("status").textContent = "";
    if (menuView() === "portal-profile") {
      await call("portalProfile", { account: current.id });
      return;
    }
    if (background) await syncEnabledCollections(call, current);
  } catch (error) {
    const key = error?.message || error;
    if (key === "signin" || !user) {
      show(null);
      // 同步期间会话可能过期；重新读取身份，让设置页显示对应状态。
      if (embedded && key === "signin" && sessionVerified) queueMicrotask(() => refresh());
    }
    if (!background) feedback(key === "signin" ? "" : key);
    el("retry").hidden = background || key === "signin";
    if (welcomeWindow) {
      el("login").hidden = !el("retry").hidden;
      if (key === "network") el("status").textContent = tr("offline");
    }
  } finally {
    busy = false;
    if (welcomeWindow) {
      el("retry").disabled = false;
      el("login").disabled = false;
    }
    el("sync").querySelector("fieldset").disabled = false;
    el("logout").disabled = false;
    if (background) await call("finishAutoSync");
  }
}
el("login").onclick = () => call("login");
el("skip").onclick = () => call("skip");
el("retry").onclick = () => refresh();
const dedicatedSignout = menuView() === "signout";
// 两个入口都由原生标签弹窗确认。设置页传递显示中的账号，防止换号后误退。
el("logout").onclick = async () => {
  if (busy || !user) return;
  try {
    await call("openSignout", { account: user.id, epoch: user.epoch });
  } catch (error) {
    feedback(error?.message || error);
  }
};
// 仅传递操作名称和当前账号。原生端重验用户手势、会话与资料，关闭后再获取真实状态。
for (const [id, kind] of [["backupKey", "backup"], ["useKey", "recover"], ["startOver", "restart"]]) {
  el(id).onclick = async () => {
    if (busy || !embedded || !user || typeof user.passwordSync !== "boolean") return;
    try {
      await call("passwordRecovery", { account: user.id, kind });
      await refresh();
    } catch {
      feedback("unavailable");
    }
  };
}
// 不向 localStorage 或普通同步队列写入密码开关。用户取消、拒绝或切号后重新获取真实状态。
el("passwordSync").onchange = async ({ target }) => {
  const enabled = target.checked;
  target.checked = user?.passwordSync === true;
  if (busy || !embedded || !user || typeof user.passwordSync !== "boolean") return;
  target.disabled = true;
  try {
    await call("passwordSync", { account: user.id, enabled });
    await refresh();
  } catch {
    feedback("unavailable");
  } finally {
    target.disabled = false;
  }
};
el("sync").onchange = async ({ target }) => {
  if (!user || !kinds.includes(target.id)) return;
  try {
    toggleKind(user, target.id, target.checked);
    renderSelection();
    feedback();
    if (target.checked) await call("requestSync", { account: user.id });
  } catch (error) {
    renderSelection();
    feedback(error instanceof DOMException ? "storage" : error.message || error);
  }
};
window.addEventListener("storage", ({ key }) => {
  if (dedicatedSignout) return;
  if (key === null || key.startsWith("sync-profile-")) {
    renderSelection();
    feedback();
    if (key === "sync-profile-active" && !background) void refresh();
  }
});
window.addEventListener("hashchange", () => {
  if (!background && !dedicatedSignout) void refresh();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !background && !dedicatedSignout) void refresh();
});
// 首次展示时立即允许跳过。登录回跳仍在原生首启窗内，但只有核验失败
// 才恢复访客或离线重试界面。URL 片段只影响首帧，不授予首启或登录权限。
if (redirectToSettings) {
  location.replace("chrome://settings/aegisLink");
} else if (directSignin) {
  await call("login");
  // 已有登录表单时，原书签页仍可手动切回该表单，不会自动夺回焦点。
  show(null);
} else if (loginUnavailable) {
  show(null);
  feedback("network");
  el("login").textContent = tr("retry");
} else if (dedicatedSignout) {
  document.body.classList.add("signout-window");
  void openSignoutDialog({ call, zh, traditional });
} else {
  if (welcomeWindow && location.hash === "#welcome") show(null);
  else el("heading").textContent = tr("checking");
  void refresh().finally(() => {
    if (!embedded) return;
    // 身份核验决定显示登录页还是同步表单，首次测量必须在该决定之后。
    const main = document.querySelector("main");
    const reportHeight = () => parent.postMessage({
      type: "aegis-settings-height", height: main.getBoundingClientRect().height,
    }, "chrome://settings");
    new ResizeObserver(reportHeight).observe(main);
    reportHeight();
  });
}
