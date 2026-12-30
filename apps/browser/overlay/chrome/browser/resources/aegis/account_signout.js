// 头像菜单与账号设置共用退出确认。只在用户确认后注销，扩展清理默认关闭。
import { activeAccount, bindAccount, unbindAccount } from "./account_catalog.js";
import { importAccountKey } from "./account_crypto.js";
import { readBase } from "./account_base.js";

/** 仅本次账号关联成功同步过的扩展可供选择。旧基线或本机保留清单均不授权卸载。 */
export function signoutExtensionIDs(base, epoch) {
  if (!epoch || !base?.version || base.epoch !== epoch || !Array.isArray(base.ids) ||
      !base.value || typeof base.value !== "object" || Array.isArray(base.value)) return [];
  const local = new Set(base.ids);
  return Object.keys(base.value).filter((id) => /^[a-p]{32}$/.test(id) && !local.has(id));
}

// 调用方持有会话锁。服务端已确认会话失效时使本机关联过期，断网时保留它。
async function withSession(call, action, input) {
  try {
    return await call(action, input);
  } catch (error) {
    if ((error?.message || error) === "signin") unbindAccount();
    throw error;
  }
}

/** 在会话锁内重新核验账号。注销失败时保留本机关联，允许原弹窗重试。 */
export async function submitSignout(call, account, removeExtensions) {
  return navigator.locks.request("aegis-session", async () => {
    const current = await bindAccount(await withSession(call, "session"));
    if (current.epoch !== account.epoch) throw new Error("account");
    const cleaned = await withSession(call, "logout", { account: account.id, removeExtensions });
    unbindAccount();
    return cleaned;
  });
}

// 本机退出必须再次确认。锁内换号后不再操作，也不沿用扩展清理授权。
export async function unlinkLocally(call, epoch) {
  return navigator.locks.request("aegis-session", async () => {
    if ((activeAccount()?.epoch ?? "") !== epoch) throw new Error("account");
    if (await call("unlinkLocal", { epoch }) !== true) throw new Error("account");
    unbindAccount();
  });
}

/** 在原生弹窗内核对会话、显示可选清理项，关闭后由宿主恢复焦点。 */
export function openSignoutDialog({ call, zh, traditional = false }) {
  const byId = (id) => document.getElementById(id);
  const dialog = byId("signout"), confirm = byId("confirmLogout"), cancel = byId("cancelLogout");
  const remove = byId("removeExtensions"), options = byId("signout-options");
  const message = byId("signout-message");
  const t = (cn, en, tw) => traditional ? tw : zh ? cn : en;
  const title = t("要在 Aegis 中退出账号吗？", "Sign out of Aegis?", "要在 Aegis 中登出帳號嗎？");
  const confirmLabel = t("退出账号", "Sign out", "登出帳號");
  const closeLabel = t("关闭", "Close", "關閉");
  byId("signout-title").textContent = title;
  byId("signout-description").textContent = t(
    "退出后，这台设备将停止与 Aegis Link 同步，Access 套餐账户保持不变。再次登录即可访问已同步的账号数据。",
    "This device will stop syncing with Aegis Link. Your Access account stays unchanged. Sign in again to access your synced data.", "登出後，這台裝置將停止與 Aegis Link 同步，Access 方案帳號維持不變。重新登入即可存取已同步的帳號資料。");
  byId("extension-summary").textContent = t("查看扩展程序", "Show extensions", "查看擴充功能");
  let attempt = 0, account, submitting = false, finished = false;

  let offlineEpoch;
  function offerLocal(error) {
    if ((error?.message || error) !== "offlineSignout") return false;
    const current = activeAccount()?.epoch ?? "";
    if (account && account.epoch !== current) return false;
    offlineEpoch = current;
    remove.checked = false;
    options.hidden = true;
    confirm.textContent = t("仅解除本机关联", "Unlink this Mac", "僅解除本機關聯");
    message.textContent = t(
      "无法连接门户。解除后本机停止 Link 同步，需重新登录。无法确认服务端会话已撤销。Access 套餐账户和扩展不变。",
      "Portal unavailable. Unlinking stops Link sync until you sign in again. Server sign-out is unconfirmed. Your Access account and extensions stay unchanged.",
      "無法連接入口。解除後本機停止 Link 同步，需重新登入。無法確認伺服器工作階段已撤銷。Access 方案帳號及擴充功能不變。");
    return true;
  }

  async function close() {
    if (submitting) return;
    ++attempt;
    dialog.close();
    if (!(await call("closeSignout"))) location.replace(location.pathname);
  }
  cancel.onclick = close;
  dialog.oncancel = (event) => { event.preventDefault(); close(); };

  // 每次打开均重置勾选。读取候选失败时，仍允许用户单纯退出账号。
  async function open() {
    const ticket = ++attempt;
    account = undefined;
    finished = false;
    remove.checked = false;
    options.hidden = true;
    options.querySelector("details").open = false;
    confirm.hidden = false;
    confirm.disabled = true;
    confirm.textContent = confirmLabel;
    cancel.textContent = t("取消", "Cancel", "取消");
    message.textContent = t("正在确认账号…", "Checking account…", "正在確認帳號…");
    if (!dialog.open) dialog.show();
    try {
      const current = await navigator.locks.request("aegis-session", async () =>
        bindAccount(await withSession(call, "session")));
      if (ticket !== attempt) return;
      if (current.expectedEpoch && current.expectedEpoch !== current.epoch) throw new Error("account");
      account = current;
      // 读取和同步使用相同的加密基线键。密钥和本机安装清单均不进入页面持久化。
      const binding = JSON.stringify(["aegis-link-v1", current.profileOrigin ?? current.origin, current.id, "extensions"]);
      const master = await importAccountKey((await call("key", { account: current.id })).key);
      if (ticket !== attempt) return;
      const ids = signoutExtensionIDs(await readBase(binding, master), current.epoch);
      if (ticket !== attempt) return;
      const names = await call("signoutExtensions", { account: current.id, ids });
      if (ticket !== attempt) return;
      byId("signout-extensions").replaceChildren(...names.map((name) => {
        const item = document.createElement("li");
        item.textContent = name;
        return item;
      }));
      byId("remove-label").textContent = t(
        `移除 ${names.length} 个扩展程序及其保存在此设备上的数据`,
        `Remove ${names.length} extension${names.length === 1 ? "" : "s"} and their data from this device`,
        `移除 ${names.length} 個擴充功能及其在此裝置上的資料`,
      );
      options.hidden = names.length === 0;
      message.textContent = "";
    } catch (error) {
      if (ticket !== attempt) return;
      if (offerLocal(error)) return;
      message.textContent = account
        ? t("暂时无法读取扩展列表。你仍可退出并保留本机扩展。", "Extensions could not be listed. You can still sign out and keep them.", "暫時無法讀取擴充功能清單。你仍可登出並保留本機擴充功能。")
        : t("无法确认当前账号。请关闭后重试。", "Could not verify this account. Close and try again.", "無法確認目前的帳號。請關閉後重試。");
    } finally {
      if (ticket === attempt) {
        confirm.disabled = !account && offlineEpoch === undefined;
        if (document.activeElement === dialog || document.activeElement === document.body) {
          (account ? confirm : cancel).focus();
        }
      }
    }
  }

  confirm.onclick = async () => {
    if (submitting || (!account && offlineEpoch === undefined) || finished) return;
    submitting = true;
    cancel.disabled = confirm.disabled = remove.disabled = true;
    try {
      if (offlineEpoch !== undefined) {
        await unlinkLocally(call, offlineEpoch);
        finished = true;
        submitting = false;
        await close();
        return;
      }
      const cleaned = await submitSignout(call, account, !options.hidden && remove.checked);
      finished = true;
      if (!cleaned) {
        message.textContent = t("已退出账号。部分扩展未能移除，请在扩展管理页查看。",
          "Signed out. Some extensions could not be removed. Check the extensions page.", "已登出帳號。部分擴充功能未能移除，請在擴充功能管理頁查看。");
        options.hidden = confirm.hidden = true;
        cancel.textContent = closeLabel;
      } else {
        submitting = false;
        close();
      }
    } catch (error) {
      if (offerLocal(error)) return;
      if ((error?.message || error) === "account" || (error?.message || error) === "signin") {
        offlineEpoch = undefined;
        account = undefined;
        options.hidden = true;
        message.textContent = t("账号已变更或会话已结束。请关闭后重新打开。", "The account changed or the session ended. Close and reopen.", "帳號已變更或工作階段已結束。請關閉後重新開啟。");
      } else {
        message.textContent = t("退出失败，请重试。", "Couldn't sign out. Try again.", "登出失敗，請重試。");
      }
    } finally {
      submitting = cancel.disabled = remove.disabled = false;
      confirm.disabled = (!account && offlineEpoch === undefined) || finished;
    }
  };
  return open();
}
