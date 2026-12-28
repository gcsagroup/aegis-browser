// 每种资料的上次成功状态以账号密钥加密保存在 IndexedDB，三方合并只在受信账号页内存进行。
import { seal, unseal } from "./account_crypto.js";
import { parseStoredBase, versionToken } from "./account_version.js";
let database;
function open() {
  if (!database)
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open("aegis-sync-base", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("copies");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        database = undefined;
        reject(request.error);
      };
    });
  return database;
}
async function access(key, value) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("copies", value === undefined ? "readonly" : "readwrite");
    const store = tx.objectStore("copies");
    const request = value === undefined ? store.get(key) : store.put(value, key);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error ?? new Error("storage"));
  });
}
/** 读取上次成功同步的个人基线，首次关联时没有记录。 */
export async function readBase(binding, master) {
  const saved = await access(binding);
  if (!saved) return undefined;
  return (
    await unseal(saved, master, binding, () => {
      throw new Error("invalid");
    }, parseStoredBase)
  ).value;
}
/** 只有写入事务提交才算保存成功，下次可从同一版本重试。 */
export async function saveBase(binding, master, value) {
  const record = value.version === undefined ? value : { ...value, version: versionToken(value.version) };
  await access(binding, await seal(record, master, binding));
}
