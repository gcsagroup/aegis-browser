// WebUI 只调用本机编译的账号消息；门户地址、Cookie 和 CSRF 均由浏览器进程处理。
import { sendWithPromise } from "chrome://resources/js/cr.js";
import { importAccountKey } from "./account_crypto.js";
import { synchronize } from "./account_sync.js";
import { collectionCall } from "./account_version.js";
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
    passwordTitle: ["Sync passwords", "同步密码", "同步密碼"],
    passwordPrivacy: ["End-to-end encrypted", "端到端加密", "端對端加密"],
    passwordOff: [
      "Keep passwords on this device or turn on sync to autofill across devices.",
      "目前仅保存在本机。开启后，可在其他设备上自动填充。",
      "目前只儲存在本機。開啟後，可在其他裝置上自動填入。",
    ],
    passwordOn: [
      "New and updated passwords are encrypted on this device before syncing. Turning this off keeps copies already in Link.",
      "新保存或更新的密码会先在本机加密，再同步到 Link。关闭不会删除已同步的密码。",
      "新儲存或更新的密碼會先在本機加密，再同步至 Link。關閉不會刪除已同步的密碼。",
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
    localConflict: ["Merge existing device data with this account?", "将此设备的已有资料合并到当前账号？", "要將此裝置的現有資料合併到目前帳號嗎？"],
    mergeLocal: ["Merge this category", "合并此类别", "合併此類別"],
    storage: ["Could not save your selection.", "无法保存本机选择，请重试。", "無法儲存本機選擇，請重試。"],
    legacyTitle: ["Move your existing data to account sync", "将旧资料迁移到账号同步", "將舊資料移轉到帳號同步"],
    legacyHint: [
      "Enter the passphrase used to encrypt this copy. After migration, signing in is enough.",
      "输入当时加密这份资料的口令。迁移后，在其他设备登录同一账号即可同步。",
      "輸入當時加密這份資料的密碼。移轉後，在其他裝置登入同一帳號即可同步。",
    ],
    oldPass: ["Previous passphrase", "旧同步口令", "舊同步密碼"],
    migrate: ["Migrate", "迁移", "移轉"],
    checking: ["Checking account…", "正在确认账号…", "正在確認帳號…"],
    resolve: ["Resolve sync issues", "处理同步问题", "處理同步問題"],
    retry: ["Retry", "重试", "重試"],
    conflictTitle: ["Both copies have changes", "两台设备的资料都发生了变化", "兩台裝置上的資料都有變更"],
    local: ["Use this device", "使用本机副本", "使用本機副本"],
    cloud: ["Use cloud copy", "使用云端副本", "使用雲端副本"],
    cancel: ["Cancel", "取消", "取消"],
    network: [
      "Cannot reach the account service. Try again.",
      "无法连接账号服务，请重试。",
      "無法連線至帳號服務，請重試。",
    ],
    unlock: ["Incorrect sync passphrase.", "同步口令无法解开云端副本。", "同步密碼無法解開雲端副本。"],
    conflict: ["Data changed. Sync again to compare.", "资料已变更，请重新同步。", "資料已變更，請重新同步。"],
    account: ["Your account changed. Sign in again.", "账号已变更，请重新登录。", "帳號已變更，請重新登入。"],
    invalid: ["Unsupported data in this collection.", "资料格式不受支持。", "不支援此資料格式。"],
    limit: ["This collection is too large.", "同步资料超出上限。", "同步資料超出上限。"],
    folder: ["Bookmarks are unavailable. Try again.", "书签暂不可用，请重试。", "暫時無法使用書籤，請重試。"],
    managed: ["Your administrator manages this setting.", "这项设置由管理员管理。", "此設定由管理員管理。"],
    unavailable: [
      "Browser data is not ready. Try again.",
      "浏览器资料尚未就绪，请重试。",
      "瀏覽器資料尚未就緒，請重試。",
    ],
    approval: [
      "Review the item in your browser’s extensions manager.",
      "请在浏览器的扩展管理页确认安装或启用。",
      "請在瀏覽器的擴充功能管理頁確認安裝或啟用。",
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
// 每个账号、来源和数据类型分别记录需要用户选择的冲突，不存储任何同步内容。
const attentionKey = (u, kind) =>
  "sync-attention:" + JSON.stringify([u.origin, u.id, kind]);
function pendingKinds(u) {
  return syncKinds(u).filter((kind) => localStorage.getItem(attentionKey(u, kind)));
}
function updateAttention() {
  el("resolve").hidden = !user || !pendingKinds(user).length;
}
// 后台成功和自动重试不打断页面。前台只解释当前操作的失败原因。
function feedback(key) {
  el("status").textContent = key ? tr(key) : "";
}
// 其他账号标签页修改开关后也要刷新，不能用过期的界面选择覆盖已关闭的项目。
function renderSelection() {
  if (!user) return;
  const enabled = syncKinds(user);
  for (const kind of kinds) el(kind).checked = enabled.includes(kind);
  updateAttention();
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
  el("passwordSync").checked = user?.passwordSync === true;
  el("passwordNote").textContent = tr(user?.passwordSync ? "passwordOn" : "passwordOff");
  el("logout-label").textContent = user?.signoutLabel || "";
  el("logout").hidden = el("sync").hidden;
  // 内嵌设置由父页显示共用登录卡片，欢迎窗和恢复页使用自己的按钮。
  el("welcome").hidden = !!user || embedded;
  renderSelection();
  if (changed) feedback();
}
// 打开设置仅复核身份。后台同步与前台异常恢复沿用同一账号、类别锁和加密基线。
async function refresh(mode = "identity") {
  if (loginUnavailable || directSignin) return;
  const expected = user?.epoch;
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
    if (!background && mode === "identity") return;
    if (!background && current.epoch !== expected) throw new Error("account");
    const selected = mode === "resolve" ? pendingKinds(current) : syncKinds(current);
    if (!selected.length) return;
    const master = await importAccountKey(
      (await call("key", { account: current.id })).key,
    );
    let firstError;
    for (const kind of selected) {
      // 一轮同步可能跨越多个网络请求，尚未开始的类别要尊重期间关闭的开关。
      if (!syncKinds(current).includes(kind)) continue;
      try {
        // 关闭开关或换号后，连正在等待解密、冲突确认或锁的任务也不得发出新的写请求。
        const guardedCall = (action, input) => {
          if (!syncKinds(current).includes(kind)) throw new Error("cancelled");
          return collectionCall(call, action, input);
        };
        const sync = (importLocal = false) =>
          synchronize(guardedCall, current, kind, master, choose, requestLegacy, {
            epoch: current.epoch, migrating: current.migrating, importLocal,
          });
        try {
          await sync();
        } catch (error) {
          if (mode !== "resolve" || error.message !== "localConflict") throw error;
          // 明示类别及目标账号，确认后仍由类别锁和会话标记校验此次合并。
          el("localSubject").textContent =
            tr(kind === "preferences" ? "settings" : kind) + " · " + current.email;
          if (await decision(el("localConflict")) !== "merge") throw new Error("cancelled");
          await sync(true);
        }
        localStorage.removeItem(attentionKey(current, kind));
      } catch (error) {
        if (!syncKinds(current).includes(kind)) continue;
        // 连接中断、版本竞争和模型未就绪由下一轮重试，保留已有的待处理标记。
        if (background && ["network", "conflict", "unavailable", "cancelled"].includes(error?.message || error)) continue;
        firstError ??= error;
        localStorage.setItem(attentionKey(current, kind), "1");
      }
    }
    if (!background && firstError) throw firstError;
  } catch (error) {
    const key = error?.message || error;
    if (key === "signin" || !user) {
      show(null);
      // 同步期间会话可能过期；重新读取身份，让设置页显示对应状态。
      if (embedded && key === "signin" && sessionVerified) queueMicrotask(() => refresh());
    }
    feedback(["cancelled", "signin"].includes(key) ? "" : key);
    el("retry").hidden = ["signin", "cancelled"].includes(key) || mode !== "identity";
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
    updateAttention();
    el("sync").querySelector("fieldset").disabled = false;
    el("logout").disabled = false;
    if (background) await call("finishAutoSync");
  }
}
el("login").onclick = () => call("login");
el("skip").onclick = () => call("skip");
el("retry").onclick = () => refresh();
el("resolve").onclick = () => refresh("resolve");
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
async function decision(dialog) {
  if (background) throw new Error("attention");
  dialog.returnValue = "cancel";
  const closed = new Promise((resolve) =>
    dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true }),
  );
  dialog.showModal();
  const answer = await closed;
  if (answer === "cancel") throw new Error("cancelled");
  return answer;
}
async function choose(kind) {
  el("subject").textContent = tr(kind === "preferences" ? "settings" : kind);
  return decision(el("decision"));
}
async function requestLegacy() {
  return (async () => {
    await decision(el("legacy"));
    return el("oldPass").value;
  })().finally(() => {
    el("oldPass").value = "";
  });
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
  } else if (key.startsWith("sync-attention:")) {
    updateAttention();
    if (!busy && !pendingKinds(user).length) feedback();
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
