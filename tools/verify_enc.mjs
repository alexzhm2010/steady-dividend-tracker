#!/usr/bin/env node
/**
 * 校验密文：用给定口令解密，输出明文长度与 sha256（供发布脚本比对，防止发错口令）。
 * 用法：node tools/verify_enc.mjs <enc.json> <password>
 * 成功输出一行 JSON：{"bytes":123,"sha256":"..."}；失败退出码 1。
 */
import { readFileSync } from "node:fs";
import { pbkdf2Sync, createDecipheriv, createHash } from "node:crypto";

const [, , encPath, password] = process.argv;
if (!encPath || !password) {
  console.error("用法: node tools/verify_enc.mjs <enc.json> <password>");
  process.exit(2);
}

try {
  const o = JSON.parse(readFileSync(encPath, "utf8"));
  const key = pbkdf2Sync(password, Buffer.from(o.kdf.salt, "base64"), o.kdf.iter, 32, "sha256");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(o.iv, "base64"));
  d.setAuthTag(Buffer.from(o.tag, "base64"));
  const plain = Buffer.concat([d.update(Buffer.from(o.ct, "base64")), d.final()]);
  // 顺手确认是合法 JSON（页面要直接 parse）
  JSON.parse(plain.toString("utf8"));
  console.log(JSON.stringify({
    bytes: plain.length,
    sha256: createHash("sha256").update(plain).digest("hex"),
  }));
} catch (e) {
  console.error("解密失败：" + (e.code || e.message));
  process.exit(1);
}
