# PartyGames — 給 Claude 的速讀指南

派對遊戲平台：一個房間、10 個遊戲。純 Node（ESM，Node ≥20，唯一依賴 `ws`）＋原生瀏覽器 JS（無打包、無框架）。
**先讀 [docs/INDEX.md](docs/INDEX.md)（檔案地圖）再動手，不要整個 README 讀（43KB）、不要 glob 全 repo。**
**超過 10KB 的檔不要整檔讀**：先 `node scripts/outline.mjs <檔案…>`（支援 js／md／css）看行號，再 `Read offset/limit`。
增刪原始檔後更新 `docs/INDEX.md`，並跑 `node scripts/outline.mjs --check`。

## 指令
- `npm start` → http://localhost:6713（preview 名稱 `partygames`，見 `.claude/launch.json`）
- `npm test`（`node --test test/*.test.mjs`）；單檔：`node --test test/hub.test.mjs`
- `npm run simulate -- --bots 6` 用真 WebSocket 跑一局猜歌
- 題庫建置：`node scripts/build.mjs`（seeds + cache/resolved.json + overrides → data/anime.json）

## 架構（一句話版）
- `server/room.mjs` 管房間／連線／房主／重連；`server/games/<id>.mjs` 只管規則（繼承 `GameBase`，介面寫在 `server/games/base.mjs` 開頭註解）。
- 前端每個遊戲一個模組 `js/games/<id>/index.js`；外殼 `js/hub/client.js`。兩邊的 id 清單要一致：`server/games/index.mjs` ↔ `js/games/index.js`。
- 訊息：client→server `{t:'g', m:{…}}`；server→client `{t:'g', g:'id', m:{…}}`。房間層訊息與遊戲訊息分離。
- 伺服器權威：祕密資料（目標圖、身分、答案）在 server 端過濾，**不要**把它放進 broadcast。測試有檢查保密。
- 純函式共用（server 與瀏覽器都 import）：`js/scoring.js`、`js/games/common/strokes.js`、`js/games/coopdraw/rules.js`、`js/games/dubbing/clipref.js`。
- 靜態檔走白名單（`server/server.mjs` 的 `ALLOW_PATH`）；新增前端檔案類型／路徑要記得加。

## 新增遊戲 checklist
1. `server/games/<id>.mjs`（class + `static meta/defaults/clean/info/restore`）→ 登錄 `server/games/index.mjs`
2. `js/games/<id>/index.js` → 登錄 `js/games/index.js`；`css/<id>.css`（在 `index.html` 引入）
3. `test/<id>.test.mjs`；README 補一節與程式結構

## ⚠️ 不要讀／不要 cat（很大、都是產物）
`data/*.json`（anime.json 2MB、mistranslate.json 1.3MB）、`data/cache/**`（resolved.json 2.5MB、mal.json、verify-*.json、各種 .log）、
`pipeline.log` `resolve2.log` `build2.log` `wiki-refetch.log`、`package-lock.json`、`node_modules/`、`state/`、`data/images/*`、`data/cartoons/*.jpg`。
要看資料結構：`head -c 600 <file>` 或 `node -e` 取一筆；或看對應的 `server/bank.mjs`／`scripts/*.mjs`。
`.claude/settings.json` 對其中多數路徑設了 Read deny（Bash 指令仍要自己避開）。

## 慣例
- 註解與 UI 文字都是**繁體中文**；每個檔案第一行是一句話用途註解（INDEX 就是從這來的）。
- 檔名 `.mjs`（server/scripts/test）、`.js`（瀏覽器）。測試用 `node:test`，不需任何框架。
- CSS：各遊戲 css 以自己的前綴避免衝突（`dub-`、`cd-`、`fa-`…），`coopdraw` 的 `.cd-*` 被多個畫圖遊戲沿用。
- 不進 git：`state/`、`data/images/*`、`data/cartoons/*`、`data/dubbing/{videos,temp_audio,outputs}`、`*.log`。進 git：`data/admin-overrides.json`、`data/overrides.json`、`data/dubbing/clips.json`。
- 環境變數：`PORT HOST ALLOWED_ORIGINS MAX_ROOMS CREATE_PASSWORD ADMIN_PASSWORD DUBBING_DIR DUBBING_KEEP_HOURS FFMPEG_PATH STATE_FILE SONGSTATS_FILE`。
- 部署：`deploy/PartyGames.service`（systemd）＋ `deploy/party.imatw.org.conf`（反向代理）。

## 環境備註（Windows，repo 在 UNC 網路磁碟）
- `git` 會報 *dubious ownership*：單次用 `git -c safe.directory=* <指令>`，不必改全域設定。
- `git diff` 會含 `data/anime.json` 等大型產物：用 `git diff --stat` 或 `git diff -- server js test`，別看整份。
- 用 Bash 工具時路徑 `Z:/文件/github/PartyGames` 可用。
