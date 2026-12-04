// WebUI 只调用本机编译的账号消息；门户地址、Cookie 和 CSRF 均由浏览器进程处理。
import { sendWithPromise } from "chrome://resources/js/cr.js";
import { importAccountKey } from "./account_crypto.js";
import { synchronize, otherTabs } from "./account_sync.js";
import {
  catalog,
  bindAccount,
  unbindAccount,
  syncKinds,
  toggleKind,
  localCount,
} from "./account_catalog.js";
const zh = navigator.language.startsWith("zh");
const words = new Map(
  Object.entries({
    heading: ["Sign in to Aegis Browser", "登录 Aegis Browser"],
    signed: ["Aegis Browser", "Aegis Browser"],
    welcomeTitle: ["Welcome to Aegis Browser", "欢迎使用 Aegis Browser"],
    intro: [
      "Sign in to Aegis Link to sync across devices.",
      "登录 Aegis Link，在设备间同步浏览器资料。",
    ],
    automatic: ["Automatic encrypted sync", "自动加密同步"],
    automaticHint: [
      "Bookmarks, reading list and settings sync by default.",
      "书签、阅读清单和设置等默认开启同步。",
    ],
    historyChoice: [
      "Off by default. Turn it on anytime in your account.",
      "默认关闭，可随时在浏览器账号页开启。",
    ],
    existing: ["Data already on this device", "本机已有资料"],
    existingHint: [
      "Existing bookmarks merge on first sign-in. Choose what else to save.",
      "首次登录自动合并已有书签，其他资料由你选择保存。",
    ],
    later: [
      "You can sign in later from the profile menu.",
      "稍后也可以点击右上角的头像登录。",
    ],
    welcomeLogin: ["Sign in to Aegis Link", "登录 Aegis Link"],
    reconnect: ["Retry connection", "重试连接"],
    offline: [
      "Aegis Link is unavailable. Try again or continue without signing in.",
      "暂时无法连接 Aegis Link。你可以重试或暂不登录。",
    ],
    signIn: ["Sign in", "登录"],
    skip: ["Not now", "暂不登录"],
    logout: ["Sign out", "退出账号"],
    choose: ["Sync on this device", "在此设备同步"],
    activeHint: [
      "Enabled items sync automatically with your account and are encrypted.",
      "已开启的项目会自动加密同步到你的账号。",
    ],
    historyHint: [
      "Includes the past 90 days and open tabs",
      "开启后同步最近 90 天的记录和当前打开的标签页",
    ],
    localNotice: [
      "Some existing data is only on this device",
      "部分已有资料仅保存在此设备",
    ],
    review: ["Choose what to save", "选择保存内容"],
    saveLocal: ["Save to account", "保存到账号"],
    importHint: [
      "Only the categories you select will be merged into this account.",
      "只有选中的本机资料会合并到此账号。",
    ],
    localConflict: [
      "Review existing data before merging this category.",
      "本机与账号中有重叠的条目，请先选择要保存的资料。",
    ],
    enabledDone: ["Selected items synced", "已同步所选项目"],
    storage: ["Could not save your selection.", "无法保存本机选择，请重试。"],
    legacyTitle: ["Move your existing data to account sync", "将旧资料迁移到账号同步"],
    legacyHint: [
      "Enter the passphrase used to encrypt this copy. After migration, signing in is enough.",
      "输入当时加密这份资料的口令。迁移后，在其他设备登录同一账号即可同步。",
    ],
    oldPass: ["Previous passphrase", "旧同步口令"],
    migrate: ["Migrate", "迁移"],
    sync: ["Sync now", "立即同步"],
    ready: ["Auto-sync on", "自动同步已开启"],
    attention: ["Needs attention", "有同步问题待处理"],
    completedAt: ["Finished at", "完成于"],
    checking: ["Checking account…", "正在确认账号…"],
    done: ["Synced", "已同步"],
    resolve: ["Resolve sync issues", "处理同步问题"],
    retry: ["Retry", "重试"],
    conflictTitle: ["Both copies have changes", "两台设备的资料都发生了变化"],
    local: ["Use this device", "使用本机副本"],
    cloud: ["Use cloud copy", "使用云端副本"],
    cancel: ["Cancel", "取消"],
    network: [
      "Cannot reach the account service. Try again.",
      "无法连接账号服务，请重试。",
    ],
    unlock: ["Incorrect sync passphrase.", "同步口令无法解开云端副本。"],
    conflict: ["Data changed. Sync again to compare.", "资料已变更，请重新同步。"],
    account: ["Your account changed. Sign in again.", "账号已变更，请重新登录。"],
    invalid: ["Unsupported data in this collection.", "资料格式不受支持。"],
    limit: ["This collection is too large.", "同步资料超出上限。"],
    folder: ["Bookmarks are unavailable. Try again.", "书签暂不可用，请重试。"],
    managed: ["Your administrator manages this setting.", "这项设置由管理员管理。"],
    unavailable: [
      "Browser data is not ready. Try again.",
      "浏览器资料尚未就绪，请重试。",
    ],
    approval: [
      "Review the item in your browser’s extensions manager.",
      "请在浏览器的扩展管理页确认安装或启用。",
    ],
    otherTabs: ["Tabs from other devices", "其他设备的标签页"],
    noTabs: ["No open tabs on other devices", "其他设备暂无打开的标签页"],
    ...catalog,
    none: ["Select what to sync.", "请选择同步内容。"],
    working: ["Syncing…", "正在同步…"],
  }),
);
const tr = (key) => (words.get(key) ?? words.get("network"))[zh ? 1 : 0];
const el = (id) => document.getElementById(id);
const call = (action, input = {}) => sendWithPromise("aegisLinkAccount", action, input);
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
  if (kind === "history_tabs") {
    input.setAttribute("aria-label", tr(kind));
    input.setAttribute("aria-describedby", "historyHint");
    text.append(el("historyHint"));
  }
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
  el("localNotice").hidden = !syncKinds(user).some((kind) => localCount(user, kind));
}
// 欢迎页和退出页仍使用独立提示。完成时间只属于本页这次操作，不作为后台同步时间。
function feedback(key, state = "error", finished) {
  if (el("sync").hidden) {
    el("status").textContent = key ? tr(key) : "";
    return;
  }
  el("syncFeedback").dataset.state = state;
  el("syncMessage").textContent = tr(key);
  const time = el("syncTime");
  time.hidden = !finished;
  if (finished) {
    time.dateTime = finished.toISOString();
    time.textContent =
      tr("completedAt") +
      " " +
      finished.toLocaleTimeString(document.documentElement.lang, { hour12: false });
  }
}
// 账号或同步范围变化后，不再沿用上次的成功提示。
function resetFeedback() {
  if (el("sync").hidden) return;
  if (pendingKinds(user).length) feedback("attention");
  else feedback(syncKinds(user).length ? "ready" : "none", "idle");
}
// 其他账号标签页修改开关后也要刷新，不能用过期的界面选择覆盖已关闭的项目。
function renderSelection() {
  if (!user) return;
  const enabled = syncKinds(user);
  for (const kind of kinds) el(kind).checked = enabled.includes(kind);
  el("showTabs").hidden = !enabled.includes("history_tabs");
  if (el("showTabs").hidden) clearTabs();
  updateAttention();
}
const welcomeWindow = await call("isWelcomeWindow");
let user,
  busy = false;
document.documentElement.lang = zh ? "zh-CN" : "en";
document
  .querySelectorAll("[data-copy]")
  .forEach((node) => (node.textContent = tr(node.dataset.copy)));
if (welcomeWindow) {
  // 离线时在登录按钮的原位置重试，始终保留跳过入口，不跳入无法返回的登录页。
  el("login").before(el("retry"));
  el("retry").classList.remove("secondary");
  el("retry").textContent = tr("reconnect");
}
function show(account) {
  const changed = account?.epoch !== user?.epoch;
  if (changed) clearTabs();
  user = account;
  const signout = !!user && menuView() === "signout";
  // 首启布局和跳过操作仅属于原生欢迎窗，普通账号页和退出确认不受影响。
  const firstRun = welcomeWindow && !user;
  document.body.classList.toggle("first-run", firstRun);
  let heading = user ? "signed" : "heading";
  if (firstRun) heading = "welcomeTitle";
  if (signout) heading = "logout";
  el("heading").textContent = tr(heading);
  document.querySelector(".benefits").hidden = !firstRun;
  el("skip").hidden = !firstRun;
  el("later").hidden = !firstRun;
  el("login").textContent = tr(firstRun ? "welcomeLogin" : "signIn");
  el("identity").hidden = !user;
  el("identity").textContent = user?.email || "";
  el("sync").hidden = !user || signout;
  el("logout").hidden = el("sync").hidden;
  el("signout").hidden = !signout;
  el("welcome").hidden = !!user;
  renderSelection();
  if (changed) resetFeedback();
}
// 会话检查、换号与退出串行执行。只有后台自动任务、手动刷新和用户确认的导入取密钥。
async function refresh(mode = "identity", imports = []) {
  const expected = user?.epoch;
  if (busy) return;
  busy = true;
  const manual = !background && mode !== "identity";
  const retrying = !el("retry").hidden;
  const started = performance.now();
  if (manual && syncKinds(user).length) feedback("working", "working");
  if (welcomeWindow) {
    el("retry").disabled = true;
    el("login").disabled = true;
  } else {
    el("retry").hidden = true;
  }
  el("run").disabled = true;
  el("logout").disabled = true;
  el("sync").querySelector("fieldset").disabled = true;
  try {
    const current = await navigator.locks.request("aegis-session", async () => {
      try {
        return bindAccount(await call("session"));
      } catch (error) {
        if (error === "signin") unbindAccount();
        throw error;
      }
    });
    show(current);
    el("status").textContent = "";
    if (welcomeWindow) return;
    if (menuView() === "portal-profile") {
      await call("portalProfile", { account: current.id });
      return;
    }
    if (!background && mode === "identity") {
      // 返回标签页只复核账号，保留同一账号刚完成的反馈。连接恢复后清理旧错误。
      if (retrying) resetFeedback();
      return;
    }
    if (!background && current.epoch !== expected) throw new Error("account");
    const selected =
      mode === "resolve"
        ? pendingKinds(current)
        : mode === "import"
          ? syncKinds(current).filter((kind) => imports.includes(kind))
          : syncKinds(current);
    if (!selected.length) {
      if (manual) resetFeedback();
      return;
    }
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
          return call(action, input);
        };
        await synchronize(guardedCall, current, kind, master, choose, requestLegacy, {
          epoch: current.epoch,
          migrating: current.migrating,
          importLocal: imports.includes(kind),
          report: (count) => localCount(current, kind, count),
        });
        localStorage.removeItem(attentionKey(current, kind));
      } catch (error) {
        if (!syncKinds(current).includes(kind)) continue;
        firstError ??= error;
        localStorage.setItem(attentionKey(current, kind), "1");
      }
    }
    if (manual) {
      if (firstError) throw firstError;
      // 读写已完成且锁已释放。只为前台快速成功保留可读的反馈时长，
      // 后台调度、故障提示及用户确认不等待动画。
      const finished = new Date();
      const remaining = 800 - (performance.now() - started);
      if (remaining > 0 && !document.hidden)
        await new Promise((resolve) => setTimeout(resolve, remaining));
      updateAttention();
      const enabled = syncKinds(current);
      if (
        pendingKinds(current).length ||
        !selected.every((kind) => enabled.includes(kind))
      ) {
        resetFeedback();
      } else {
        const all = el("localNotice").hidden && enabled.length === selected.length;
        feedback(all ? "done" : "enabledDone", "done", finished);
      }
    }
  } catch (error) {
    const key = error?.message || error;
    if (key === "signin" || !user) {
      show(null);
      if (key === "signin" && location.hash === "#signin") await call("login");
    }
    if (key === "cancelled") resetFeedback();
    else feedback(key === "signin" ? "" : key);
    el("retry").hidden = ["signin", "cancelled"].includes(key) || mode !== "identity";
    if (welcomeWindow) {
      el("login").hidden = !el("retry").hidden;
      el("later").hidden = !el("retry").hidden;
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
    el("run").disabled = false;
    el("logout").disabled = false;
    if (background) await call("finishAutoSync");
  }
}
el("login").onclick = () => call("login");
el("skip").onclick = () => call("skip");
el("retry").onclick = () => refresh();
el("resolve").onclick = () => refresh("resolve");
el("confirmLogout").onclick = el("logout").onclick = async () => {
  if (busy) return;
  busy = true;
  try {
    await navigator.locks.request("aegis-session", async () => {
      await call("logout");
      unbindAccount();
    });
    history.replaceState(null, "", location.pathname);
    show(null);
    el("status").textContent = "";
  } catch (error) {
    feedback(error?.message || error);
  } finally {
    busy = false;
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
  try {
    await decision(el("legacy"));
    return el("oldPass").value;
  } finally {
    el("oldPass").value = "";
  }
}
function clearTabs() {
  el("tabList").replaceChildren();
  el("tabList").hidden = true;
}
el("showTabs").onclick = async () => {
  if (!user || busy || !syncKinds(user).includes("history_tabs")) return;
  const account = user;
  busy = true;
  try {
    const master = await importAccountKey(
      (await call("key", { account: account.id })).key,
    );
    const tabs = await otherTabs(call, account, master, requestLegacy);
    if (user !== account || !syncKinds(account).includes("history_tabs")) return;
    const items = tabs.map((tab) => {
      const item = document.createElement("li"),
        link = document.createElement("a");
      link.textContent = tab.title || tab.url;
      link.href = tab.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      item.append(link);
      return item;
    });
    el("tabList").replaceChildren(...items);
    if (!items.length) el("tabList").textContent = tr("noTabs");
    el("tabList").hidden = false;
  } catch (error) {
    feedback(error?.message || error);
  } finally {
    busy = false;
  }
};
// 对话框只为当前账号、当前列出的类别授权。关闭或取消均保持原来的本机边界。
el("review").onclick = async () => {
  if (!user || busy) return;
  const account = user;
  const available = syncKinds(account).filter((kind) => localCount(account, kind));
  const group = (kind) => (kind === "preferences" ? "settings" : kind);
  el("destination").textContent = account.email;
  el("imports").replaceChildren();
  for (const name of new Set(available.map(group))) {
    const label = document.createElement("label");
    const check = document.createElement("input");
    check.type = "checkbox";
    check.id = "import-" + name;
    const count = localCount(account, name);
    label.append(
      check,
      tr(name) + (count && name !== "settings" ? " (" + count + ")" : ""),
    );
    el("imports").append(label);
  }
  el("saveLocal").disabled = true;
  try {
    if ((await decision(el("localData"))) !== "save") return;
    if (account.epoch !== user?.epoch) throw new Error("account");
    await refresh(
      "import",
      available.filter((kind) => el("import-" + group(kind)).checked),
    );
  } catch (error) {
    if (error.message !== "cancelled") feedback(error.message);
  }
};
el("imports").onchange = () => {
  el("saveLocal").disabled = !el("imports").querySelector(":checked");
};
el("sync").onchange = async ({ target }) => {
  if (!user || !kinds.includes(target.id)) return;
  try {
    toggleKind(user, target.id, target.checked);
    renderSelection();
    resetFeedback();
    if (target.checked) await call("requestSync", { account: user.id });
  } catch (error) {
    renderSelection();
    feedback(error instanceof DOMException ? "storage" : error.message || error);
  }
};
el("sync").onsubmit = (event) => {
  event.preventDefault();
  if (user) void refresh("now");
};
window.addEventListener("storage", ({ key }) => {
  if (key === null || key.startsWith("sync-profile-")) {
    renderSelection();
    resetFeedback();
    if (key === "sync-profile-active" && !background) void refresh();
  } else if (key.startsWith("sync-attention:") || key.startsWith("sync-local:")) {
    updateAttention();
    if (!busy && key.startsWith("sync-attention:")) resetFeedback();
  }
});
window.addEventListener("hashchange", () => {
  if (!background) void refresh();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !background) void refresh();
});
// 会话尚未确认时不先渲染登录按钮，避免打开已登录账号页时闪过访客界面。
if (welcomeWindow) show(null);
else el("heading").textContent = tr("checking");
void refresh();
