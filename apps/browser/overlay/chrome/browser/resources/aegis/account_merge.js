// 在已认证的账号快照间合并资料。访问记录按键去重，书签等可编辑资料的冲突交由本人选择。
/** JSON 对象的字段次序不表达资料变化，数组顺序表达书签的位置。 */
export function equalValue(a, b) {
  if (a === b) return true;
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && equalValue(a[key], b[key]))
  );
}
/** 网址和精确访问时间共同标识一次访问。标题由 Chromium 按网址更新，不代表用户修改。 */
export function sameVisits(a, b) {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key))
  );
}

/** 新访问取并集；只有双方上次同步过的访问，才允许一端删除传到另一端。
 * 相同访问沿用云端标题，避免不同设备的网页标题反复覆盖或触发冲突。 */
export function mergeVisits(local, cloud, prior) {
  const merged = { ...local, ...cloud };
  for (const key of Object.keys(prior ?? {})) {
    if (!Object.hasOwn(local, key) || !Object.hasOwn(cloud, key)) delete merged[key];
  }
  return merged;
}

/** 对同一主键的增删改执行三方合并；偏好只处理确实发生冲突的条目。 */
export function mergeRows(local, cloud, prior, prefer, mergeExisting) {
  const result = Object.create(null);
  for (const key of new Set([
    ...Object.keys(local),
    ...Object.keys(cloud),
    ...Object.keys(prior ?? {}),
  ])) {
    const a = Object.hasOwn(local, key) ? local[key] : undefined;
    const b = Object.hasOwn(cloud, key) ? cloud[key] : undefined;
    const old = prior && Object.hasOwn(prior, key) ? prior[key] : undefined;
    let chosen;
    if (equalValue(a, b) || equalValue(b, old)) chosen = a;
    else if (equalValue(a, old)) chosen = b;
    else if (mergeExisting && a && b && old) chosen = mergeExisting(a, b, old, prefer);
    else if (prefer === "local") chosen = a;
    else if (prefer === "cloud") chosen = b;
    else throw new Error("choice");
    if (chosen !== undefined) result[key] = chosen;
  }
  return result;
}
const roots = ["bar", "other", "mobile"];
function flatten(tree) {
  const entries = Object.create(null);
  function add(rows, parent, depth) {
    if (!Array.isArray(rows) || depth > 128) throw new Error("invalid");
    let index = 0;
    for (const row of rows) {
      if (!row || typeof row.id !== "string" || Object.hasOwn(entries, row.id))
        throw new Error("invalid");
      entries[row.id] = {
        parent,
        index: index++,
        title: row.title,
        ...(row.children ? {} : { url: row.url }),
      };
      if (row.children) add(row.children, row.id, depth + 1);
    }
  }
  for (const root of roots) add(tree[root], root, 0);
  return entries;
}
/** 父目录、顺序、名称与地址参与三方比较；未发生冲突的新增和删除不随用户的冲突选择丢失。 */
export function mergeTree(local, cloud, prior, prefer) {
  // 分别比较同一节点的属性：一台改名、另一台移动时，两项操作可以同时保留。
  const rows = mergeRows(
    flatten(local),
    flatten(cloud),
    flatten(prior),
    prefer,
    mergeRows,
  );
  const result = { bar: [], other: [], mobile: [] };
  const children = new Map(roots.map((root) => [root, result[root]]));
  const items = Object.entries(rows).sort(
    ([id, a], [other, b]) => a.index - b.index || id.localeCompare(other),
  );
  const nodes = new Map();
  for (const [id, row] of items) {
    const node = {
      id,
      title: row.title,
      ...(Object.hasOwn(row, "url") ? { url: row.url } : { children: [] }),
    };
    nodes.set(id, node);
    if (node.children) children.set(id, node.children);
  }
  for (const [id, row] of items) {
    const parent = children.get(row.parent);
    if (!parent) throw new Error("structure");
    parent.push(nodes.get(id));
  }
  if (Object.keys(flatten(result)).length !== items.length) throw new Error("structure");
  return result;
}
