# 🏷️ 比價小幫手

一次搜尋 **momo、PChome 24h、酷澎、蝦皮**，自動換算單位價格（每 100 抽、每包、每 100ml…），
列出每個平台最划算的賣場、價格分析和全部結果。

## 運作方式

```
朋友的瀏覽器
 ├─ 比價網頁（放在 GitHub Pages）   ← 畫面、解析、換算都在這裡，你一更新朋友重新整理就是新版
 └─ Tampermonkey 連線元件（.user.js）← 只負責「代為讀取」四個網站的搜尋結果
        ├─ momo / PChome：直接讀
        └─ 酷澎 / 蝦皮：用朋友自己的登入狀態讀，被擋時自動開背景分頁讀完就關
```

因為資料是從朋友自己的瀏覽器讀的，蝦皮、酷澎這種會擋伺服器的網站也讀得到，而且不用架主機、不用錢。

| 檔案 | 用途 | 改了之後朋友要做什麼 |
|---|---|---|
| `index.html` | 網頁外觀 | 重新整理 |
| `app.js` | 搜尋流程、換算、分析、畫面 | 重新整理 |
| `parsers.js` | 各網站的網址與解析器（網站改版通常只改這裡） | 重新整理 |
| `price-compare.user.js` | 連線元件 | 網頁會跳出「點這裡更新」，點一下 |
| `dev/` | 開發測試用，可以不上傳 | — |

## 第一次發布（約 5 分鐘，不需要安裝 git）

1. 登入 GitHub → 右上角 **＋** → **New repository**
   名稱填 `price-compare`，選 **Public** → **Create repository**
2. 在新倉庫頁面點 **uploading an existing file**，把這個資料夾裡的
   `index.html`、`app.js`、`parsers.js`、`price-compare.user.js`、`README.md`、`sample-items.json`（範例畫面用）
   → **Commit changes**（`dev` 資料夾是開發工具，不用上傳）
3. **Settings → Pages** → Source 選 **Deploy from a branch** → Branch 選 `main`、資料夾 `/ (root)` → **Save**
4. 約 1 分鐘後網址就好了：**https://blank0304.github.io/price-compare/**
   把這個網址傳給朋友就完成了。

> 連線元件已鎖定只在這個網址運作（`@match` 和程式內的 `APP_PREFIX` 兩處）。
> 如果改了 GitHub 帳號或倉庫名稱，要同時改這兩處、把 `@version` 加一號再上傳。
> 倉庫名稱請務必取 `price-compare`，否則網址對不上、連線元件不會啟動。

## 朋友怎麼安裝

打開網址，網頁上會直接顯示 3 個步驟：

1. 安裝 Tampermonkey（Chrome / Edge / Firefox 都有）
2. Chrome/Edge 要在 `chrome://extensions` → Tampermonkey「詳細資料」→ 打開 **允許使用者指令碼**，然後**把瀏覽器整個關掉重開**（不重開常常不會生效）
3. 點網頁上的「安裝連線元件」→ 按 **安裝**

蝦皮要先在同一個瀏覽器登入過一次。

## 怎麼更新

**大部分更新（畫面、解析器、換算規則）**：在 GitHub 倉庫點該檔案 → 鉛筆圖示編輯，或 **Add file → Upload files** 覆蓋上傳。
約 1 分鐘生效，朋友重新整理就是新版（GitHub 最多快取 10 分鐘）。
**版號規則：大改動.中改動.小改動**（例如 1.1.0 → 小修 1.1.1、新功能 1.2.0、大改 2.0.0；前面的碼升了，後面歸零）。
每次更新都要升版號（三個地方要一致）：`app.js` 的 `APP_VERSION` 和 `parsers.js?v=`、`index.html` 的 `app.js?v=`。
另外在 `app.js` 的 `CHANGELOG` 最上面加一筆這次的更新內容（新功能寫「做了什麼／怎麼用／為什麼」三段，小修寫一句就好）：網頁最下面的「更新紀錄」會顯示，朋友更新後第一次打開也會跳出「這次新增」。
這樣朋友看網頁最下面的「網頁版本」就知道有沒有拿到新版，也能避免瀏覽器用到舊檔案。

**連線元件更新（很少需要）**：改 `price-compare.user.js` 時，記得把最上面的 `@version` 加一號（例如 1.0.0 → 1.0.1）再上傳。
朋友打開網頁會看到「連線元件有新版本，點這裡更新」，點一下按「更新」即可；Tampermonkey 本身也會每天自動檢查。

> 只有新增網站（要多一個 `@connect` 網域）或讀取方式改變時才需要動連線元件。

## 某個平台突然讀不到怎麼辦

1. 狀態列會顯示原因：「要先登入蝦皮」「被網站擋住了」等，並附「重試」與「開原始搜尋頁」。
2. 如果是網站改版，通常只要改 `parsers.js` 裡對應的 `parseXxx` 函式。
   在電腦上可以跑 `node dev/test.mjs "舒潔 袖珍包"` 檢查 momo / PChome 的解析器和數量換算；
   `node dev/serve.mjs` 後開 `http://localhost:8765/?mock=1` 可以用範例資料看畫面。

## 手機

- **Android**：用 Firefox 安裝 Tampermonkey，步驟和電腦一樣（尚未實測）。
- **iPhone**：Safari 需要另外的使用者腳本 App，尚未測試。如果手機使用的人很多，之後可以加一個雲端版（只能穩定比 momo / PChome）。

## 注意

- 價格是搜尋結果頁上的價格，不含運費、折價券、點數回饋，結帳前以賣場頁面為準。
- 數量是從商品名稱推算，看不懂的會列在最下面；點表格裡的數量可以手動修正（只存在自己的瀏覽器）。
- 連線元件只讀四個網站的「搜尋結果」網址（寫死在腳本的 `ALLOW` 清單），不會碰帳號、購物車或訂單。
- 連線元件只聽 `https://blank0304.github.io/price-compare/` 的指令，其他網站叫不動它。
- 請替 GitHub 帳號開啟兩步驟驗證（Settings → Password and authentication），因為朋友的連線元件會從你的倉庫自動更新。
- 本機 `localhost` 不會啟動連線元件，所以本機只能用 `?mock=1` 範例資料看畫面。
