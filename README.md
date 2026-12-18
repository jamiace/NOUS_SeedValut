# NOUS 末日種子庫 — 可執行版

2–6 人連線合作，按住發話（無線電式）語音。

## 啟動

0. 把 `NOUS-SeedVault.zip` 解開，得到 `nous` 資料夾。

1. 安裝 Node.js 18 以上（https://nodejs.org）。
2. Windows：雙擊 `start.bat`。macOS / Linux：執行 `./start.sh`。
3. 視窗會顯示網址，例如 `http://localhost:8080` 和區網位址 `http://192.168.x.x:8080`。
4. 主機開 `http://localhost:8080`，輸入名字建立房間，把房號給隊友。

不需要 `npm install`，需要的套件已經放在 `node_modules`。

## 在其他電腦開發（從 GitHub 取得）

    git clone https://github.com/jamiace/NOUS_SeedValut.git
    cd NOUS_SeedValut
    npm install
    node tools/preview.js

開 `http://localhost:8090`。場景、角色等大型美術檔不在 repo 裡，預覽伺服器會在第一次用到時從線上版抓下來，快取在 `build/asset_cache/`。
規則測試（`tools/sim.js`、`tools/solo_bot.js`、`tools/radio.js`）先 `node server.js` 再執行。

**效能測試只在 ROG Strix G614（RTX 4080）上做**：Chrome 視窗要在前景、不要同時開其他 3D 程式。其他電腦量到的幀率不列入比較。

## 讓其他人連進來

瀏覽器只允許 **https 或 localhost** 使用麥克風。隊友用 `http://區網IP:8080` 可以玩，但不能發話。要讓隊友也能發話，二選一：

- **自簽憑證（區網）**：執行 `make-cert.bat`（或 `./make-cert.sh`，需要 openssl），資料夾裡會多出 `key.pem`、`cert.pem`，重新啟動後網址變成 `https://...`。隊友第一次開會看到憑證警告，按「繼續前往」即可。
- **通道服務（外網）**：用 cloudflared、ngrok 這類工具把 8080 轉成 https 網址，再把那個網址給隊友。

## 語音

即時語音，玩家之間直接連線（WebRTC）。畫面右下會顯示「即時語音 連上人數/總人數」。
連不上的人（少數網路環境穿不過去）會自動改成「放開後才送出整段錄音」，不會沒聲音。
要讓所有網路環境都能即時，需要一台 TURN 中繼伺服器，啟動前設定：

    ICE_SERVERS='[{"urls":"turn:你的主機:3478","username":"帳號","credential":"密碼"}]'

改連接埠：啟動前設定環境變數 `PORT`，例如 `PORT=9000`。

## 操作

- 移動：WASD／方向鍵，滑鼠拖曳轉視角
- 互動：E
- 發話：按住空白鍵（或畫面右下「按住發話」）即時講話，放開就停
- 持續開麥：按 V（或畫面右下「開麥」）切換，像語音頻道一樣一直開著
- 測試單人：網址加 `?solo=1`，可再加 `&stage=S1`（S1–S4）直接進某一關

## 目前狀態

- 四關流程、房間、移動同步、按住發話都已測過。
- 場景以 S1、S2 為準；S3、S4 可以玩，畫面還會再調。
- 角色頭像還沒放（大廳會是空的圖）。
- 人物有影子：漫射光下方向固定，靠近動態光時改由動態光投射；場景物件本身的影子在光照圖裡。
