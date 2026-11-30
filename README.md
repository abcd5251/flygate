# FlyGate

AI agent 幫你訂機票，每一筆錢都受鏈上規則限制。你只簽一次授權，agent 在條件內自己比價、下單；錢先鎖在合約，商家開票後才放款。授權和報價用 ML-DSA-87 簽章，護照用 ML-KEM-1024 加密。

簽章、加密、閘門規則是真的；鏈上步驟是 QoreChain diana 測試網的真交易；航班報價來自 Duffel 測試模式（ADR-0004），下單與訂位代號仍是模擬的（#34）。真與模擬的對照寫在 [docs/FLOW.md](docs/FLOW.md)。

## 執行

```bash
pnpm install
pnpm dev --port 3100
```

打開 http://localhost:3100 。介面全部是英文。

環境變數照 `.env.example` 填進 `.env.local`。Agent 搜尋航班需要 `DUFFEL_TEST_TOKEN`（Duffel dashboard → Developer test mode → Access tokens，開頭是 `duffel_test_`）；沒有設定時 `/search` 會直接顯示錯誤，不會退回假資料。`pnpm duffel:search` 可以用你的 token 試打一次真的搜尋。

> ⚠️ **已移除**：Demo 控制台（切換情境、調整速度、跳頁、重設）在 c2dfc35（launch build）移除；Fare jumps 與 Booking fails 兩個情境在 #33 移除。

## 畫面

| 路徑 | 畫面 |
|---|---|
| `/` | 首頁：一句話解析成條件，即時顯示會變成哪些鏈上規則 |
| `/mandate` | 簽署授權：用自己的 QoreX 錢包一筆交易存入預算並開啟 mandate（ADR-0003），護照以 ML-KEM-1024 加密；也可關閉 mandate 取回餘額 |
| `/search` | Agent 比價：依已簽的 mandate 搜尋 Duffel 測試模式，每個報價過閘門，Agent 只在通過的航班裡排序並自動下單 |
| `/checkout` | 閘門通關：8 道關卡（票價變動擋下、下單失敗退款兩個情境已移除） |
| `/ticket` | 電子機票與 8 筆可驗證的證明 |

## 文件

- [docs/FLOW.md](docs/FLOW.md)：整體流程設計、狀態機、Demo 點擊路線、真與模擬對照、接上真實服務的順序
- [docs/PITCH.md](docs/PITCH.md)：簡報結構、3 分鐘影片分段、評審 Q&A

## 技術

Next.js 16（App Router）、React 19、Tailwind CSS 4、`@noble/post-quantum`（ML-DSA-87、ML-KEM-1024）、`lucide-react`。
