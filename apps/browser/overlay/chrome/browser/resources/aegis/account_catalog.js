// 账号页只列可由本机原生模型读写的类别，旧版字号归入「设置」。
export const catalog = {
  history_tabs: ["History and tabs", "历史记录和标签页"],
  bookmark_tree: ["Bookmarks", "书签"],
  reading_list: ["Reading list", "阅读清单"],
  addresses: ["Addresses and other info", "地址和其他信息"],
  settings: ["Settings", "设置"],
  apps: ["Apps", "应用"],
  extensions: ["Extensions", "扩展程序"],
  themes: ["Themes", "主题"],
};

// 仅历史和打开的标签要求单独开启；损坏或明确清空的选择不能扩大同步范围。
export function readSelection(saved) {
  const kinds = Object.keys(catalog);
  if (saved === null) return kinds.filter((kind) => kind !== "history_tabs");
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
const identity = (u) => JSON.stringify([u.origin, u.id]);
const selectionKey = (u) => "sync-profile-types:" + identity(u);

// 损坏的关联标记不能授权同步，下一次经原生验证后重新划定本机资料边界。
function activeAccount() {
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

// 同一 Profile 的账号页与后台在锁内核对会话。换号、退出再登录都建立新边界，
// 保留普通开关，但不继承历史许可，也不沿用另一段登录期间的合并基线。
export function bindAccount(user) {
  const active = activeAccount();
  if (active?.account === identity(user))
    return { ...user, epoch: active.epoch, migrating: active.migrating === true };
  const oldOwner = "sync-profile-owner:" + user.origin;
  const saved = localStorage.getItem(selectionKey(user));
  const migrating =
    localStorage.getItem(activeKey) === null &&
    saved !== null &&
    localStorage.getItem(oldOwner) === user.id;
  const enabled = readSelection(saved).filter(
    (kind) => migrating || kind !== "history_tabs",
  );
  const next = { account: identity(user), epoch: crypto.randomUUID(), migrating };
  localStorage.removeItem(oldOwner);
  localStorage.setItem(selectionKey(user), JSON.stringify(enabled));
  localStorage.setItem(activeKey, JSON.stringify(next));
  return { ...user, epoch: next.epoch, migrating };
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

// 提示区只记录数量与关联标记，条目标识和内容留在加密基线中。
export function localCount(user, kind, count) {
  const key = "sync-local:" + identity(user) + kind;
  if (count !== undefined) {
    if (count) localStorage.setItem(key, JSON.stringify({ epoch: user.epoch, count }));
    else localStorage.removeItem(key);
  }
  const saved = JSON.parse(localStorage.getItem(key));
  return saved?.epoch === user.epoch ? saved.count : 0;
}
