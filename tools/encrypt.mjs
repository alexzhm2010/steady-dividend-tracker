#!/usr/bin/env node
/**
 * 用口令把 snapshot.json 加密成 snapshot.enc.json（PBKDF2-SHA256 + AES-256-GCM）。
 * 前端 assets/app.js 用 WebCrypto 以相同参数解密；口令不入仓库。
 *
 * 用法：node tools/encrypt.mjs <in.json> <out.json> <password>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes, pbkdf2Sync, createCipheriv } from "node:crypto";

const [, , inPath, outPath, password] = process.argv;
if (!inPath || !outPath || !password) {
  console.error("用法: node tools/encrypt.mjs <in.json> <out.json> <password>");
  process.exit(2);
}

const ITER = 200000;
const plain = readFileSync(inPath);
const salt = randomBytes(16);
const iv = randomBytes(12);
const key = pbkdf2Sync(password, salt, ITER, 32, "sha256");
const cipher = createCipheriv("aes-256-gcm", key, iv);
const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
const tag = cipher.getAuthTag();

writeFileSync(outPath, JSON.stringify({
  v: 1,
  src: inPath.split(/[\\/]/).pop(),
  built: new Date().toISOString(),
  kdf: { name: "PBKDF2-SHA256", iter: ITER, salt: salt.toString("base64") },
  iv: iv.toString("base64"),
  tag: tag.toString("base64"),
  ct: ct.toString("base64"),
}));
console.log(`已加密 → ${outPath}（明文 ${(plain.length / 1024).toFixed(1)} KB）`);
