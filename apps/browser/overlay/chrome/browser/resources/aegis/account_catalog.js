// 账号页和后台共享当前个人资料的账号关联与同步选择，旧版字号归入「同步设置」。
export const catalog = {
  // 沿用原集合名及加密绑定，升级后可直接读取旧访问记录。
  history_tabs: ["History", "历史记录", "瀏覽記錄"],
  bookmark_tree: ["Bookmarks", "书签", "書籤"],
  reading_list: ["Reading list", "阅读清单", "閱讀清單"],
  addresses: ["Addresses and other info", "地址和其他信息", "地址和其他資訊"],
  settings: ["Sync settings", "同步设置", "同步設定"],
  apps: ["Apps", "应用", "應用程式"],
  extensions: ["Extensions", "扩展程序", "擴充功能"],
  themes: ["Themes", "主题", "主題"],
};

// 新账号默认同步全部类别。旧版未选历史可能是主动关闭，不能推断同意或重置已存选择。
export function readSelection(saved) {
  const kinds = Object.keys(catalog);
  if (saved === null) return kinds;
  try {
    const value = JSON.parse(saved);
    if (Array.isArray(value)) {
      return kinds.filter((kind) => value.includes(kind));
    }
  } catch {
    return [];
  }
  return [];
}

const activeKey = "sync-profile-active";
const identity = (u) => JSON.stringify([u.profileOrigin ?? u.origin, u.id]);
const selectionKey = (u) => "sync-profile-types:" + identity(u);

// 损坏的关联标记不能授权同步，下一次经原生验证后重新划定本机资料边界。
export function activeAccount() {
  const saved = localStorage.getItem(activeKey);
  if (!saved) return null;
  try {
    const active = JSON.parse(saved);
    if (
      typeof active?.epoch === "string" &&
      active.epoch &&
      typeof active.account === "string"
    )
      return active;
  } catch {
    return null;
  }
  return null;
}

// 调用方持有会话锁。首次关联标记随本次登录保存，后台重试可继续合并已开启的类别。
// 退出后各账号的开关仍在，即使关联标记丢失或换站点，也不能当作首次登录。
export async function bindAccount(user) {
  // Windows 本机中继仅复用此账号已存在的选择和本地基线，避免升级后重开已关闭项。
  // 新资料一律按实际站点隔离。旧标识只由原生开发构建提供，不用于发请求。
  if (localStorage.getItem(selectionKey(user)) === null) {
    for (const profileOrigin of user.previousSyncOrigins ?? []) {
      const prior = { ...user, profileOrigin };
      if (localStorage.getItem(selectionKey(prior)) === null) continue;
      user = prior;
      break;
    }
  }
  const active = activeAccount();
  if (active?.account === identity(user))
    return {
      ...user,
      epoch: active.epoch,
      migrating: active.migrating === true,
      firstLink: active.firstLink === true,
    };
  // 原生账号页的本机存储和加密基线库都无记录时才自动合并。
  // 旧版关联缺少 firstLink，或仅清掉了开关而保留了数据库，均保留原有账号边界。
  const firstLink =
    localStorage.length === 0 && (await indexedDB.databases()).length === 0;
  const oldOwner = "sync-profile-owner:" + (user.profileOrigin ?? user.origin);
  const saved = localStorage.getItem(selectionKey(user));
  const migrating =
    localStorage.getItem(activeKey) === null &&
    saved !== null &&
    localStorage.getItem(oldOwner) === user.id;
  const enabled = readSelection(saved);
  const next = {
    account: identity(user),
    epoch: crypto.randomUUID(),
    migrating,
    firstLink,
  };
  localStorage.removeItem(oldOwner);
  localStorage.setItem(selectionKey(user), JSON.stringify(enabled));
  localStorage.setItem(activeKey, JSON.stringify(next));
  return { ...user, epoch: next.epoch, migrating, firstLink };
}

// 退出只使本机关联失效，不删除加密资料或用户开关。
export function unbindAccount() {
  localStorage.removeItem(activeKey);
}

// 每次提交前重新核对共享标记，阻止过期页面为新登录的账号继续写入。
export function syncKinds(user) {
  if (!user?.epoch || activeAccount()?.epoch !== user.epoch) return [];
  const enabled = readSelection(localStorage.getItem(selectionKey(user)) ?? "[]");
  return enabled.includes("settings") ? [...enabled, "preferences"] : enabled;
}

// 只改变本次操作的类别，避免用旧标签页的整份表单覆盖其他选择。
export function toggleKind(user, kind, checked) {
  if (!user?.epoch || activeAccount()?.epoch !== user.epoch) throw new Error("account");
  const enabled = syncKinds(user);
  localStorage.setItem(
    selectionKey(user),
    JSON.stringify(
      Object.keys(catalog).filter((key) =>
        key === kind ? checked : enabled.includes(key),
      ),
    ),
  );
}
