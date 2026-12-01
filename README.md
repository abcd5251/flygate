# FlyGate

AI agent 幫你訂機票，每一筆錢都受鏈上規則限制。你輸入條件和 Email，agent 在背景比價，並用 Duffel 的 hold order 免費保留一個座位，再寄信給你；你點信裡的連結看機票，用自己的 QoreX 錢包簽一次「只限這張票」的授權，才會花錢（ADR-0005）。錢先鎖在合約，商家付款開票後才放款。授權和報價用 ML-DSA-87 簽章，旅客資料用 ML-KEM-1024 加密給商家。

簽章、加密、閘門規則是真的；鏈上步驟是 QoreChain diana 測試網的真交易；航班報價、保留（hold order）、付款與訂位代號都來自 Duffel 測試模式（ADR-0004、ADR-0005），不會開出真的機票。真與模擬的對照寫在 [docs/FLOW.md](docs/FLOW.md)。

## 執行

```bash
pnpm install
pnpm dev --port 3100
```

打開 http://localhost:3100 。介面全部是英文。

環境變數照 `.env.example` 填進 `.env.local`。Agent 搜尋航班需要 `DUFFEL_TEST_TOKEN`（Duffel dashboard → Developer test mode → Access tokens，開頭是 `duffel_test_`）；沒有設定時首頁按 Start agent 會直接顯示錯誤，不會退回假資料。寄信需要 `RESEND_API_KEY`；沒有設定時不寄信，trip 頁面會直接顯示審核連結。背景任務跑在 Next.js 伺服器程序裡，狀態存在 `.data/`，所以要用 `pnpm dev` 或 `pnpm start` 這種常駐伺服器，不支援 serverless。`pnpm duffel:search` 可以用你的 token 試打一次真的搜尋。

> ⚠️ **已移除**：Demo 控制台（切換情境、調整速度、跳頁、重設）在 c2dfc35（launch build）移除；Fare jumps 與 Booking fails 兩個情境在 #33 移除。

## 畫面

| 路徑 | 畫面 |
|---|---|
| `/` | 首頁：一句話解析成條件，填 Email 和旅客資料（以 ML-KEM-1024 加密給商家），按 Start agent，不用簽、不用付錢 |
| `/trip/[id]` | Agent 在背景搜尋、過閘門、保留座位的進度；帶著信裡的 `?t=` 連結才看得到保留的機票和 Approve & pay |
| `/mandate` | 核准：用自己的 QoreX 錢包簽一筆交易，存入這張票的價格並開啟只限這張票的 mandate（ADR-0003、ADR-0005）；也可關閉 mandate 取回餘額 |
| `/search` | 已移除，轉到 `/` |
| `/checkout` | 閘門通關：8 道關卡，其中「付清 hold order」是真的 Duffel 付款；付不了就 `cancel()` 立刻退款 |
| `/ticket` | 電子機票與 8 筆可驗證的證明 |

## 文件

- [docs/FLOW.md](docs/FLOW.md)：整體流程設計、狀態機、Demo 點擊路線、真與模擬對照、接上真實服務的順序
- [docs/PITCH.md](docs/PITCH.md)：簡報結構、3 分鐘影片分段、評審 Q&A

## 技術

Next.js 16（App Router）、React 19、Tailwind CSS 4、`@noble/post-quantum`（ML-DSA-87、ML-KEM-1024）、`lucide-react`。
