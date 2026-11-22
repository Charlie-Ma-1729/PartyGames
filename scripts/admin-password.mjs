#!/usr/bin/env node
// 設定隱藏後台（/admin）的密碼：node scripts/admin-password.mjs <新密碼>
// 密碼用 scrypt 雜湊後存在 state/admin.json（不進 git）。也可以改用環境變數 ADMIN_PASSWORD（優先）。
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { hashPassword, passwordFile } from '../server/admin.mjs';

const pw = process.argv[2];
if (!pw || pw.length < 6) { console.error('用法：node scripts/admin-password.mjs <至少 6 個字元的密碼>'); process.exit(1); }
const f = passwordFile();
mkdirSync(path.dirname(f), { recursive: true });
writeFileSync(f, JSON.stringify(hashPassword(pw)));
console.log(`已設定後台密碼 → ${f}（重啟伺服器不需要；下次登入就生效）`);
process.exit(0);
