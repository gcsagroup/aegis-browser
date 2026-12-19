// 只读本机开发证书，使用全新目录验证资料隔离。不会写入现有用户资料或系统证书库。
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeProfiles, validateLeaf } from "./link_vault_profiles.mjs";

const certs = process.env.AEGIS_DEV_PUBLIC_CERTS;

test("拒绝无效或跨站的开发证书", () => {
  assert.throws(() => validateLeaf(Buffer.alloc(0), "localhost"));
});

test("两套资料只信任对应站点的两个公开叶证书", { skip: !certs }, () => {
  const raw = name => readFileSync(join(certs, name + ".der"));
  const portal = raw("portal"), form = raw("form");
  const allowed = validateLeaf(portal, "localhost");
  assert.throws(() => validateLeaf(portal, "fill.example.test"));
  assert.throws(() => validateLeaf(form, "example.test"));
  assert.throws(() => validateLeaf(portal, "localhost", allowed.validToDate.getTime()));
  const parent = mkdtempSync(join(tmpdir(), "link-profiles-test-"));
  try {
    const [a, b] = makeProfiles(parent, portal, form);
    assert.notEqual(a, b);
    for (const folder of [a, b]) {
      const db = new DatabaseSync(join(folder, "Default", "ServerCertificate"), { readOnly: true });
      try {
        const result = db.prepare("SELECT der_cert,trust_settings FROM certificates").all();
        assert.equal(result.length, 2);
        for (const [i, der] of [portal, form].entries()) {
          assert.ok(der.equals(result[i].der_cert));
          assert.equal(Buffer.from(result[i].trust_settings).toString("hex"), "0a020803");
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
