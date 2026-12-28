// 只读本机开发证书，使用全新目录验证资料隔离。不会写入现有用户资料或系统证书库。
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeProfiles, readDevelopmentCerts, validateLeaf } from "./link_vault_profiles.mjs";

const certs = process.env.AEGIS_DEV_PUBLIC_CERTS;

test("拒绝无效或跨站的开发证书", () => {
  assert.throws(() => validateLeaf(Buffer.alloc(0), "localhost"));
});

test("两套资料只信任对应站点的两个公开叶证书", { skip: !certs }, () => {
  const [portal, form] = readDevelopmentCerts(certs);
  const allowed = validateLeaf(portal, "localhost");
  assert.throws(() => validateLeaf(portal, "fill.example.test"));
  assert.throws(() => validateLeaf(form, "example.test"));
  assert.throws(() => validateLeaf(portal, "localhost", allowed.validToDate.getTime()));
  // Windows 可能通过短文件名提供 TEMP。仅规范化系统临时根，子目录继续严格拒绝链接。
  const parent = mkdtempSync(join(realpathSync.native(tmpdir()), "link-profiles-test-"));
  try {
    const [a, b] = makeProfiles(parent, portal, form);
    assert.notEqual(a, b);
    for (const folder of [a, b]) {
      const db = new DatabaseSync(join(folder, "Default", "ServerCertificate"), { readOnly: true });
      try {
        const result = db.prepare("SELECT der_cert,trust_settings FROM certificates").all();
        assert.equal(result.length, 2);
        // SQLite 不保证查询顺序。两份不同证书均须在场并带有相同的叶证书信任类型。
        for (const der of [portal, form]) {
          const row = result.find(item => der.equals(item.der_cert));
          assert.ok(row);
          assert.equal(Buffer.from(row.trust_settings).toString("hex"), "0a020803");
        }
      } finally {
        db.close();
      }
    }
  } finally {
    // 测试进程刚在系统临时目录排他创建的目录，没有浏览器进程占用。
    rmSync(parent, { recursive: true });
  }
});
