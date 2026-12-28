// 在已认证的账号快照间合并资料。访问记录按键去重，只有能确定共同结果的变更才跨端写回。
import { bookmarkRoots } from "./account_bookmarks.js";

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
  const left = Object.entries(a);
  const right = new Map(Object.entries(b));
  return left.length === right.size &&
      left.every(([key, value]) => right.has(key) && equalValue(value, right.get(key)));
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
  const merged = new Map([...Object.entries(local), ...Object.entries(cloud)]);
  for (const key of Object.keys(prior ?? {})) {
    if (!Object.hasOwn(local, key) || !Object.hasOwn(cloud, key)) merged.delete(key);
  }
  return Object.fromEntries(merged);
}

// 书签的目录、位置和内容有依赖关系。无法确定唯一结果时整棵树保持原状。
function divergent() {
  throw new Error("diverged");
}

/** 按主键做三方比较。只要一侧仍与上次相同，就能确定另一侧的编辑或删除。 */
export function mergeRows(local, cloud, prior, onConflict = divergent) {
  const left = new Map(Object.entries(local));
  const right = new Map(Object.entries(cloud));
  const baseline = new Map(Object.entries(prior ?? {}));
  // 账号数据可以包含任意自有键，临时索引不向普通对象的原型链读写。
  const result = new Map();
  for (const key of new Set([...left.keys(), ...right.keys()])) {
    const a = left.get(key);
    const b = right.get(key);
    const old = baseline.get(key);
    let chosen;
    if (equalValue(a, b) || equalValue(b, old)) chosen = a;
    else if (equalValue(a, old)) chosen = b;
    else chosen = onConflict(a, b, old, key);
    if (chosen !== undefined) result.set(key, chosen);
  }
  return Object.assign(Object.create(null), Object.fromEntries(result));
}

/** 独立条目两端都改过时，各自保留原值和上轮共同基线。其他条目照常同步。
 * 不能把冲突的某一端当作新基线，否则下轮会误判另一端是单边编辑或删除。 */
export function reconcileRows(local, cloud, prior, privateIDs) {
  const localOnly = new Map();
  const cloudOnly = new Map();
  const visible = new Map(Object.entries(cloud));
  // 本机保留项已拆出。同名云端项只回到云端，不进入共同基线。
  for (const id of privateIDs) {
    if (!visible.has(id)) continue;
    cloudOnly.set(id, visible.get(id));
    visible.delete(id);
  }
  const conflicts = new Set();
  const base = mergeRows(local, Object.fromEntries(visible), prior, (left, right, old, id) => {
    conflicts.add(id);
    if (left !== undefined) localOnly.set(id, left);
    if (right !== undefined) cloudOnly.set(id, right);
    return old;
  });
  const common = Object.entries(base).filter(([id]) => !conflicts.has(id));
  return {
    local: Object.fromEntries([...common, ...localOnly]),
    cloud: Object.fromEntries([...common, ...cloudOnly]),
    base,
  };
}

function flatten(tree) {
  const entries = new Map();
  function add(rows, parent, depth) {
    if (!Array.isArray(rows) || depth > 128) throw new Error("invalid");
    let index = 0;
    for (const row of rows) {
      if (!row || typeof row.id !== "string" || entries.has(row.id))
        throw new Error("invalid");
      entries.set(row.id, {
        parent,
        index: index++,
        title: row.title,
        ...(row.children ? {} : { url: row.url }),
      });
      if (row.children) add(row.children, row.id, depth + 1);
    }
  }
  for (const [root, nodes] of bookmarkRoots(tree)) add(nodes, root, 0);
  return Object.fromEntries(entries);
}
/** 父目录、顺序、名称与地址参与三方比较；结构不完整或产生循环时不允许提交。 */
export function mergeTree(local, cloud, prior) {
  // 分别比较同一节点的属性：一台改名、另一台移动时，两项操作可以同时保留。
  const rows = mergeRows(
    flatten(local),
    flatten(cloud),
    flatten(prior),
    (left, right, old) => {
      if (!left || !right || !old) return divergent();
      return mergeRows(left, right, old);
    },
  );
  const result = { bar: [], other: [], mobile: [] };
  const children = new Map(bookmarkRoots(result));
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
