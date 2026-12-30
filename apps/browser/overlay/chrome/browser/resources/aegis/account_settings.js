// 两端共用设置合并。只在当前账号、集合锁和原生授权内运行，字段能力由本机实时提供。
import { equalValue } from "./account_merge.js";

const searchEngine = "search.prepopulate_id";

// 新账号不能继承换号前的自定义设置。已同步的字段按各自原像接续，避免一个字段
// 的离线修改、策略变化或新增支持项阻断其他设置。旧版 ["settings"] 表示整组隔离。
function bind(local, saved, session) {
  const { epoch, firstLink, migrating } = session;
  // 桌面首次迁移的旧基线还没有登录代次和隔离列表，只有原生确认的原账号可沿用。
  const legacy = migrating && saved?.value && !saved.epoch;
  if (legacy && saved.ids === undefined) return { ...saved, epoch, ids: [] };
  if (saved && !Array.isArray(saved.ids)) throw Error("invalid");
  if (saved?.epoch === epoch || legacy) return { ...saved, epoch };
  if (!saved && firstLink) return { epoch, ids: [] };
  // 只比较快照自身的字段，不继承原型属性或调用对象上的同名 setter。
  const savedValues = new Map(Object.entries(saved?.value ?? {}));
  const value = Object.fromEntries(Object.entries(local).filter(
      ([key, current]) => savedValues.get(key) === current));
  // 保留此前已隔离的键，即使登录时该项因策略暂时不可见。
  const ids = new Set(saved?.ids ?? []);
  for (const key of savedValues.keys()) {
    if (!Object.hasOwn(value, key)) ids.add(key);
  }
  return { epoch, ids: [...ids], value, restricted: true };
}

// 搜索模型可能在换号后的下一轮才加载完成。对首次出现的键也核对默认值，
// 不能因为上一轮暂时读不到，就把其他账号的个性化偏好带到当前账号。
async function privateKeys(local, base, profile) {
  const hidden = new Set(base.ids.includes("settings") ? Object.keys(local) : base.ids);
  if (!base.restricted) return hidden;
  const unbound = Object.entries(local).filter(([key]) =>
    !hidden.has(key) && !Object.hasOwn(base.value, key));
  if (!unbound.length) return hidden;
  const defaults = new Map(Object.entries(await profile({ defaults: true })));
  for (const [key, current] of unbound) {
    if (current !== defaults.get(key)) hidden.add(key);
  }
  return hidden;
}

// 仅接收本机可写的同类型值。未知、受管和另一端特有的字段仍由原信封保留。
// 首次关联到已有账号时逐项采用云端值。旧快照缺少字段不表示用户删除了该偏好。
async function merge(local, cloud, base, profile) {
  // 用 Map 保存动态键，只在原生接口和加密信封边界还原为普通记录。
  const next = new Map(Object.entries(local));
  const remote = new Map(Object.entries(cloud ?? {}));
  const prior = new Map(Object.entries(base.value ?? {}));
  const value = new Map();
  const hidden = await privateKeys(local, base, profile);
  let deferred = false;
  for (const [key, current] of Object.entries(local)) {
    const other = remote.get(key);
    if (hidden.has(key)) {
      if (other !== current) continue;
      hidden.delete(key);
    }
    if (other !== undefined && typeof other !== typeof current) throw Error("invalid");
    const old = prior.get(key);
    let chosen = current;
    if (other !== undefined && current !== other && other !== old) {
      if (old !== undefined && current !== old) {
        // 两端同时改了同一项，只有保留旧基线才能避免下轮误判为单边更新。
        value.set(key, old);
        deferred = true;
        continue;
      }
      // 搜索提供商只按本机已安装的内置编号匹配，不导入 URL 或替换自定义引擎。
      if (key === searchEngine && !(await profile({ searchCandidate: other })).available) continue;
      chosen = other;
    }
    next.set(key, chosen);
    remote.set(key, chosen);
    value.set(key, chosen);
  }
  return {
    next: Object.fromEntries(next),
    remote: Object.fromEntries(remote),
    value: Object.fromEntries(value),
    ids: [...hidden],
    deferred,
  };
}

/** 原生预检通过后由 write 加密、复核本机原像并按版本提交。回读确认后才保存共同基线。 */
export async function syncSettings({
  session, local, saved, profile, cloud, version, migrate, write, save,
}) {
  const base = bind(local, saved, session);
  if (saved?.epoch !== session.epoch) await save(base);
  const { next, remote, value, ids, deferred } = await merge(local, cloud, base, profile);
  const changed = !equalValue(next, local);
  const patch = { before: local, value: next };
  if (changed) await profile({ ...patch, validate: true });
  if (migrate || !equalValue(remote, cloud ?? {})) {
    version = await write(remote);
  }
  if (changed) {
    await profile(patch);
    if (!equalValue(next, await profile())) throw Error("pending");
  }
  // 未解除隔离的旧私有设置不形成空白同步记录。
  if (Object.keys(value).length || Object.keys(base.value ?? {}).length) {
    const result = { epoch: session.epoch, ids, value };
    if (base.restricted) result.restricted = true;
    if (version !== undefined) result.version = version;
    if (!equalValue(base, result)) await save(result);
  }
  return !deferred;
}
