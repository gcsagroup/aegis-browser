// 全量书签保留 Chromium 的永久根、顺序与节点 UUID。旧版目录快照只在首次导入时按内容匹配。
/** 按 Chromium 的固定顺序枚举永久书签根，忽略快照的其他字段。 */
export function bookmarkRoots(tree) {
  return [["bar", tree.bar], ["other", tree.other], ["mobile", tree.mobile]];
}

/** 首次关联先按 UUID 归并移动过的节点，再在同一父目录匹配标题、类型和网址。
 * 采用云端已知的 UUID，重复的同名节点按出现次数一对一匹配，与后续改名或移动使用同一身份。 */
export function combineBookmarks(local, cloud) {
  const merged = structuredClone(local);
  const localById = new Map(),
    cloudIds = new Set();
  function walk(rows, depth, visit) {
    if (!Array.isArray(rows) || depth > 128) throw new Error("invalid");
    for (const row of rows) {
      if (
        !row ||
        typeof row.id !== "string" ||
        typeof row.title !== "string" ||
        Array.isArray(row.children) === (typeof row.url === "string")
      )
        throw new Error("invalid");
      visit(row);
      if (row.children) walk(row.children, depth + 1, visit);
    }
  }
  const localRoots = new Map(bookmarkRoots(merged));
  const cloudRoots = bookmarkRoots(cloud);
  for (const [root, remoteNodes] of cloudRoots) {
    walk(localRoots.get(root), 0, (row) => {
      if (localById.has(row.id)) throw new Error("invalid");
      localById.set(row.id, row);
    });
    walk(remoteNodes, 0, (row) => {
      if (cloudIds.has(row.id)) throw new Error("invalid");
      cloudIds.add(row.id);
    });
  }
  function add(rows, target) {
    const candidates = new Map();
    const signature = (row) => JSON.stringify([row.title, row.url ?? null]);
    for (const item of target) {
      if (cloudIds.has(item.id)) continue;
      const key = signature(item);
      if (!candidates.has(key)) candidates.set(key, []);
      candidates.get(key).push(item);
    }
    for (const row of rows) {
      let match = localById.get(row.id);
      // 同一标识在首次合并时缺少共同历史，不能把另一端的改名或地址更新静默丢掉。
      if (match && signature(match) !== signature(row)) throw new Error("diverged");
      if (!match) {
        match = candidates.get(signature(row))?.shift();
        if (match) {
          localById.delete(match.id);
          match.id = row.id;
        } else {
          match = row.children
            ? { id: row.id, title: row.title, children: [] }
            : { ...row };
          target.push(match);
        }
        localById.set(row.id, match);
      }
      if (!!row.children !== !!match.children) throw new Error("invalid");
      if (row.children) add(row.children, match.children);
    }
  }
  for (const [root, nodes] of cloudRoots) add(nodes, localRoots.get(root));
  return merged;
}
/** 老客户端没有 UUID。每层按名称、类型、URL 一对一匹配，重复收藏的数量不会被折叠。 */
export function importLegacyBookmarks(current, legacy) {
  const merged = structuredClone(current);
  function add(rows, target, depth) {
    if (!Array.isArray(rows) || depth > 128) throw new Error("invalid");
    const remaining = new Set(target);
    for (const row of rows) {
      if (
        !row ||
        typeof row.title !== "string" ||
        Array.isArray(row.children) === (typeof row.url === "string")
      )
        throw new Error("invalid");
      let match = [...remaining].find(
        (item) =>
          item.title === row.title &&
          (row.children ? !!item.children : item.url === row.url),
      );
      if (match) remaining.delete(match);
      else {
        match = row.children
          ? { id: crypto.randomUUID(), title: row.title, children: [] }
          : { id: crypto.randomUUID(), title: row.title, url: row.url };
        target.push(match);
      }
      if (row.children) add(row.children, match.children, depth + 1);
    }
  }
  add(legacy, merged.bar, 0);
  return merged;
}
