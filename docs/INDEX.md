# 檔案索引（找檔案先看這裡，不用 glob / grep 全 repo）

多數原始檔第一行有一句話用途註解。
**大檔（>10KB，如各遊戲的 `index.js`／`.mjs`、`hub.test.mjs`）不要整個讀**：先 `node scripts/outline.mjs <檔案…>` 看函式／訊息分支行號，再 `Read offset/limit`。

## 想改某個遊戲 → 動這幾個檔

| 遊戲 id | 伺服器規則 | 前端 | CSS | 測試 | 題庫／資源 |
| --- | --- | --- | --- | --- | --- |
| songguess 猜歌大賽 | `server/games/songguess.mjs`(29) | `js/games/songguess/{index,view}.js`；單人：`js/{main,game,player,ui,questions}.js` | `css/style.css` | `test/songguess.test.mjs` `songstats.test.mjs` `reports.test.mjs` `scoring.test.mjs` | `data/{anime,song,tw,en,vocaloid,ost,movie}.json`（別直接讀） |
| dubbing 配音大師 | `server/games/dubbing.mjs` + `server/{media,clips}.mjs` | `js/games/dubbing/{index,audio,clips,clipref,explorer,stage}.js` | `css/dubbing.css` | `test/clips.test.mjs` `hub.test.mjs` | `data/dubbing/clips.json` |
| headsup 你說我猜 | `server/games/headsup.mjs` | `js/games/headsup/index.js` | `css/headsup.css` | `test/hub.test.mjs` | `data/headsup.json` |
| coopdraw 合力塗鴉 | `server/games/coopdraw.mjs` | `js/games/coopdraw/{index,canvas,rules}.js` | `css/coopdraw.css` | `test/coopdraw.test.mjs` | `data/draw.json` `data/icons/` |
| soramimi 空耳歌王 | `server/games/soramimi.mjs` | `js/games/soramimi/index.js` + `js/hub/songpicker.js` | `css/soramimi.css` | `test/soramimi.test.mjs` | 歌曲題庫 |
| fakeartist 假畫家 | `server/games/fakeartist.mjs` | `js/games/fakeartist/index.js` + `common/{draw,strokes}.js` | `css/fakeartist.css` `common.css` | `test/fakeartist.test.mjs` | `data/draw.json` |
| memorydraw 記憶重畫 | `server/games/memorydraw.mjs` + `server/images.mjs` | `js/games/memorydraw/index.js` | `css/memorydraw.css` | `test/memorydraw.test.mjs` | `data/images/index.json` |
| blindpaint 盲畫指揮 | `server/games/blindpaint.mjs` + `server/images.mjs` | `js/games/blindpaint/index.js` | `css/blindpaint.css` | `test/blindpaint.test.mjs` | `data/images/index.json` `data/cartoons/index.json` |
| mistranslate 亂翻台詞 | `server/games/mistranslate.mjs` | `js/games/mistranslate/index.js` | `css/mistranslate.css` | `test/mistranslate.test.mjs`、`test/mistranslate-kinds.test.mjs` | `data/mistranslate.json`（1.3MB 產物，別讀）← `data/seeds-mistranslate/*.txt` |
| wikirace 維基競速 | `server/games/wikirace.mjs` + `server/wiki.mjs`（向 zh.wikipedia.org 出題） | `js/games/wikirace/index.js`（直接向維基百科取條目、清理 HTML） | `css/wikirace.css` | `test/wikirace.test.mjs`（用 `setWikiApi` 換假 API） | 即時取自 zh.wikipedia.org；熱門題庫是 `wiki.mjs` 的 `POPULAR` |

## server/（Node，HTTP + WebSocket）
- `server.mjs` 入口：靜態檔白名單 `ALLOW_PATH`、`/healthz`、`/api/config`、`/ws`、房間存檔（`state/rooms.json`）、SIGHUP 重載題庫
- `room.mjs` 房間：成員、房主移交、重連、踢人、選遊戲、存檔／還原
- `protocol.mjs` 訊息驗證、`cleanNick`、`num/oneOf/subset` 設定夾限、`shuffle`、房間代碼
- `wiki.mjs` 維基競速出題（zh.wikipedia.org，難度（隨機走連結）、40 秒期限＋429 退讓）　`bank.mjs` 讀 `data/*.json` 題庫（SIGHUP 重載）　`songstats.mjs` 猜歌動態難度（`state/songstats.json`）　`reports.mjs` 玩家回報的問題歌曲（`data/song-reports.json`，回報後暫停出題；審查時讀這個檔）
- `overrides.mjs` 後台難度人工調整（`data/admin-overrides.json`）　`admin.mjs` 隱藏後台 API（`/admin`，密碼 scrypt 存 `state/admin.json`，留言 `state/admin-comments.json`）
- `fuzzy.mjs` 模糊比對（猜題）　`images.mjs` 圖庫　`media.mjs` 影片串流／錄音上傳／ffmpeg　`clips.mjs` YouTube 片段庫 API
- `games/base.mjs` **GameBase 介面說明（寫新遊戲先讀它的開頭註解）**　`games/index.mjs` 登錄　`games/votes.mjs` 投票純函式

## js/（瀏覽器 ES module，無打包）
- `hub/client.js` 外殼：首頁、大廳、連線、載入 `GAME_MODULES`（用戶端模組介面見其開頭註解）
- `hub/net.js` WebSocket 自動重連＋NTP 式對時　`hub/view.js` 大廳共用 DOM 小工具　`hub/vote.js` 星等／挑選列　`hub/songpicker.js` 選歌元件
- `games/index.js` 前端遊戲登錄　`games/common/` 畫圖類遊戲共用（`draw.js` 畫布部件、`strokes.js` 筆畫規則，與伺服器共用）
- `admin/main.js` 後台前端　`config.js` 伺服器位址（GitHub Pages 單人時用）
- 單人猜歌：`main.js` `game.js`（狀態機）`player.js`（YouTube IFrame 封裝）`ui.js` `questions.js`　`scoring.js` 計分（伺服器共用）

## 其他入口
- `index.html`（主頁）`admin.html` `preview.html`　`css/hub.css` 外殼樣式　`css/common.css` 畫圖類共用　`css/admin.css` 後台
- `deploy/` systemd service 與反向代理設定
- `.claude/launch.json` preview 伺服器設定　`.claude/settings.json` 權限（deny 大檔）
## scripts/（題庫產線，平常不用動）
`lib.mjs` 共用（解析 seeds）→ `fetch-mal.mjs` `fetch-wiki.mjs`（抓歌單）→ `resolve.mjs`（找 YouTube 影片）→ `build.mjs`（合併成 data/anime.json）
輔助：`pin.mjs` 手動指定影片　`verify-movie.mjs` 查核　`discover-score.mjs` 找配樂　`build-mistranslate.mjs` 亂翻題庫　`audit-mistranslate.mjs` 審亂翻題庫（共用 `mt-metrics.mjs`）　
`fetch-images.mjs` `fetch-cartoons.mjs` `make-icons.mjs`（形狀定義在 `icon-shapes.mjs`，35KB）圖庫　`outline.mjs` 檔案大綱／`--check` 查本索引漏檔　`admin-password.mjs` 設後台密碼　`simulate-multi.mjs` 機器人模擬
種子資料：`data/seeds*/`（純文字歌單，小檔可讀）。

## 測試
`test/*.test.mjs`（node:test）。`hub.test.mjs`（30KB）涵蓋房間／大廳／重連／你說我猜／配音；`songguess.test.mjs`（37KB）最大。
跨遊戲：`lobby.test.mjs` 公開／私人大廳　`admin.test.mjs` 後台　`common.test.mjs` 模糊比對／投票／筆畫　`icons.test.mjs` 簡單卡通圖庫
改某遊戲只跑該檔：`node --test test/<id>.test.mjs`。

## 常見任務 → 起點
- 房間／大廳／重連／房主：`server/room.mjs` + `js/hub/client.js`；測試 `hub.test.mjs`
- 新的 HTTP 路徑或靜態檔：`server/server.mjs` 的 `ALLOW_PATH`
- 後台功能：`server/admin.mjs` + `js/admin/main.js` + `admin.html` + `css/admin.css`
- 亂翻題庫：改 `data/seeds-mistranslate/` → `scripts/build-mistranslate.mjs` → `audit-mistranslate.mjs`

## README（43KB，不要整個讀）
`node scripts/outline.mjs README.md` 取得章節行號再分段讀。前半是平台與各遊戲玩法；「動漫猜歌大賽」之後是舊版猜歌 README（題庫維護、單人、部署）。
