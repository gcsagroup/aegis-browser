// 将登录前的本机条目与账号快照分开。私有标识只进入本机加密基线，不进入云端信封。
import { equalValue } from "./account_merge.js";

const roots = ["bar", "other", "mobile"];
function walk(nodes, visit) {
  for (const node of nodes) {
    visit(node);
    if (node.children) walk(node.children, visit);
  }
}

// 首次读取时保守地把已有资料留在本机。历史需要用户单独开启，字号和主题按整体处理。
export async function existingIDs(kind, local, defaults) {
  if (kind === "history_tabs") return [];
  if (kind === "bookmark_tree") {
    const ids = [];
    for (const root of roots) walk(local[root], (node) => ids.push(node.id));
    return ids;
  }
  if (kind === "settings" || kind === "preferences") {
    return equalValue(local, await defaults()) ? [] : [kind];
  }
  if (kind === "themes") {
    // Windows 的默认主题同时是系统主题，Linux 可将两者区分。自定义颜色和扩展主题仍需确认。
    return equalValue(local, { scheme: 0, system: local.system, gray: false })
      ? []
      : [kind];
  }
  return Object.keys(local);
}

function splitTree(tree, hidden) {
  const retained = new Map();
  const privateIDs = new Set();
  function split(nodes, parent) {
    const visible = [];
    nodes.forEach((node, index) => {
      if (hidden.has(node.id)) {
        if (!retained.has(parent)) retained.set(parent, []);
        retained.get(parent).push({ node, index });
        // 本机专用目录连同其子树一起保留，不能上传目录名称或拆散层级。
        walk([node], (item) => privateIDs.add(item.id));
      } else {
        visible.push(
          node.children ? { ...node, children: split(node.children, node.id) } : node,
        );
      }
    });
    return visible;
  }
  const value = Object.fromEntries(roots.map((root) => [root, split(tree[root], root)]));
  function restore(merged) {
    const result = structuredClone(merged);
    const folders = new Map(roots.map((root) => [root, result[root]]));
    for (const root of roots) {
      walk(result[root], (node) => {
        if (privateIDs.has(node.id)) throw new Error("localConflict");
        if (node.children) folders.set(node.id, node.children);
      });
    }
    for (const [parent, rows] of retained) {
      const folder = folders.get(parent);
      // 云端删除父目录时不得连带删除本机条目。交由用户先移动或合并。
      if (!folder) throw new Error("localConflict");
      for (const { node, index } of rows) folder.splice(index, 0, node);
    }
    return result;
  }
  return { value, restore, count: privateIDs.size };
}

// 合并前隐藏本机条目，写回原生模型前恢复。单值设置不能拆分，确认前保持本机原值。
export function partitionLocal(kind, local, ids) {
  if (!ids.length) return { value: local, count: 0, restore: (value) => value };
  if (["settings", "preferences", "themes"].includes(kind)) return { count: 1 };
  const hidden = new Set(ids);
  if (kind === "bookmark_tree") return splitTree(local, hidden);
  const value = { ...local };
  const retained = Object.create(null);
  for (const id of hidden) {
    if (!Object.hasOwn(local, id)) continue;
    retained[id] = local[id];
    delete value[id];
  }
  return {
    value,
    count: Object.keys(retained).length,
    restore(merged) {
      for (const id of Object.keys(retained)) {
        if (Object.hasOwn(merged, id)) throw new Error("localConflict");
      }
      return { ...merged, ...retained };
    },
  };
}
