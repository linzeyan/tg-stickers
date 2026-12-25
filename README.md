# Telegram 貼圖製作

把圖片、GIF 和影片做成 Telegram 貼圖的網頁。轉檔都在你的裝置上進行，網頁不會上傳檔案。

- 一次選很多個檔案，或上傳一個 ZIP，選完就自動轉檔。
- 檔名寫 emoji（`😂.png`）或 emoji 的名稱（`joy.png`、`生氣.png`），或在 ZIP 裡附一份清單，貼圖就會自動配好 emoji。
- 每張都能裁切：拖曳、輸入寬高，或鎖定正方形。也能把同一個裁切套用到全部，或一次去掉透明邊。
- 圖片做成靜態貼圖（WebP）；GIF 和影片做成動態貼圖（WebM），可以選要哪 3 秒。
- 尺寸、秒數、檔案大小自動符合 Telegram 的規定，透明背景會保留。

在 Telegram 打開 [@tsk_skbot](https://t.me/tsk_skbot) 用同一個頁面，做好就能直接放進貼圖包，之後也能再加。這時做好的貼圖會經過一支 Cloudflare Worker 傳給 Telegram，Worker 不保存檔案。

不用 bot 也可以：下載做好的檔案，傳給 [@Stickers](https://t.me/stickers) 建立貼圖包，步驟寫在網頁下方。

## 開發

```bash
make setup   # 安裝依賴和測試用的瀏覽器
make run     # 開發伺服器
make check   # push 前要過的檢查
```

網頁由 GitHub Actions 部署到 GitHub Pages。bot 用的 Worker 在 `worker/`，要自己部署：

```bash
mise exec -- wrangler login
make deploy                                  # 印出 Worker 的網址
mise exec -- wrangler secret put BOT_TOKEN   # 貼上 BotFather 給的 token
```

把 Worker 的網址寫進 `.env.production` 的 `VITE_API_URL`，網頁才會開啟建立貼圖包的功能。用自己的 bot 或網址時，改 `wrangler.jsonc` 的 `BOT_USERNAME`、`ALLOWED_ORIGIN` 和 `src/telegram.ts` 的 `BOT_URL`。

## 贊助

贊助完全自願，不會解鎖任何功能。除了 Ko-fi，也可以用 [USDT 或 BTC](https://linzeyan.github.io/zh-tw/support/)。

<a href="https://ko-fi.com/C7A32D2NFU"><img height="36" src="https://storage.ko-fi.com/cdn/kofi6.png?v=6" alt="Buy Me a Coffee at ko-fi.com"></a>
