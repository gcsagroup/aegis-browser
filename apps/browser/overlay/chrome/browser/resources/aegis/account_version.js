// 集合同步的 JSON 边界。WebUI 原生桥的数值经过 double，因此两侧传递完整 JSON 正文，在此读取整数原文。
const maxCollectionVersion = (1n << 63n) - 1n;

/** 生成数字 token。安全整数直接传输，较大的 int64 用原始整数写入 JSON。 */
export function versionToken(value) {
  if (typeof value === "bigint" && value >= 0n && value <= maxCollectionVersion)
    return JSON.rawJSON(value.toString());
  if (Number.isSafeInteger(value) && value >= 0) return value;
  throw new Error("invalid");
}

// 只处理快照自身的版本。用户资料内部也可含 version 字段，不能将其作为同步元数据解释。
function parseRecord(text, response) {
  const tokens = new WeakMap();
  const parsed = JSON.parse(text, function (key, value, context) {
    if (key === "version" && typeof value === "number") tokens.set(this, context.source);
    return value;
  });
  const record = response ? parsed?.data : parsed;
  if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("invalid");
  const digits = tokens.get(record);
  if (digits === undefined) {
    if (response) throw new Error("invalid");
    // 本机尚未写过的基线可只有隔离信息。历史基线的内容仍用于合并，文本版本不能作为写入条件。
    delete record.version;
  } else {
    if (!/^(0|[1-9][0-9]{0,18})$/.test(digits)) throw new Error("invalid");
    if (!Number.isSafeInteger(record.version)) {
      const exact = BigInt(digits);
      if (exact > maxCollectionVersion) throw new Error("invalid");
      record.version = exact;
    }
  }
  return record;
}

/** 解密本机基线后恢复完整版本；记录的其他内容及未同步的私有条目仍由合并层管理。 */
export function parseStoredBase(text) {
  return parseRecord(text, false);
}

/** 沿用原生会话和账号校验，将读取和条件写入绑定到相同的完整版本。 */
export async function collectionCall(call, action, input) {
  if (action !== "read" && action !== "write") return call(action, input);
  if (action === "read") return parseRecord(await call(action, input), true);
  const { expected_version, envelope } = input.change;
  const change = JSON.stringify({ expected_version: versionToken(expected_version), envelope });
  const saved = parseRecord(await call(action, { ...input, change }), true);
  if (BigInt(saved.version) !== BigInt(expected_version) + 1n) throw new Error("invalid");
  return saved;
}
