// 将登录前的本机条目与账号快照分开。私有标识只进入本机加密基线，不进入云端信封。
import { bookmarkRoots } from "./account_bookmarks.js";
import { equalValue } from "./account_merge.js";

function walk(nodes, visit) {
  for (const node of nodes) {
    visit(node);
    if (node.children) walk(node.children, visit);
  }
}

// 换号前的本机条目按标识隔离。历史传入访问记录映射，字号和主题按整体处理。
export async function existingIDs(kind, local, defaults) {
  if (kind === "bookmark_tree") {
    const ids = [];
    for (const [, nodes] of bookmarkRoots(local)) walk(nodes, (node) => ids.push(node.id));
    return ids;
  }
  if (kind === "settings" || kind === "preferences") {
    return equalValue(local, await defaults()) ? [] : [kind];
  }
  if (kind === "themes") {
    // Windows 的默认主题同时是系统主题，Linux 可将两者区分。自定义颜色和扩展主题只保留在本机。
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
  const value = Object.fromEntries(bookmarkRoots(tree).map(([root, nodes]) => [root, split(nodes, root)]));
  function restore(merged) {
    const result = structuredClone(merged);
    const rootEntries = bookmarkRoots(result);
    const folders = new Map(rootEntries);
    for (const [, nodes] of rootEntries) {
      walk(nodes, (node) => {
        if (privateIDs.has(node.id)) throw new Error("localConflict");
        if (node.children) folders.set(node.id, node.children);
      });
    }
    for (const [parent, rows] of retained) {
      const folder = folders.get(parent);
      // 云端删除父目录时不得连带删除本机条目。保留原树，后续轮次重新核对。
      if (!folder) throw new Error("localConflict");
      for (const { node, index } of rows) folder.splice(index, 0, node);
    }
    return result;
  }
  return { value, restore };
}

// 合并前隐藏本机条目，写回原生模型前恢复。单值设置不能拆分，跨账号保留本机原值。
export function partitionLocal(kind, local, ids) {
  if (!ids.length) return { value: local, restore: (value) => value };
  if (["settings", "preferences", "themes"].includes(kind)) return { value: undefined };
  const hidden = new Set(ids);
  if (kind === "bookmark_tree") return splitTree(local, hidden);
  // 标识可能与对象原型的属性同名，按快照自有条目拆分再写回。
  const retained = new Map();
  const visible = new Map();
  for (const [id, item] of Object.entries(local)) {
    (hidden.has(id) ? retained : visible).set(id, item);
  }
  return {
    value: Object.fromEntries(visible),
    restore(merged) {
      for (const id of retained.keys()) {
        if (Object.hasOwn(merged, id)) throw new Error("localConflict");
      }
      return { ...merged, ...Object.fromEntries(retained) };
    },
  };
}
