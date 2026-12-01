# hold-and-approve spec

> 基準分支：`develop`（e848bcb）。工作分支 `feat/hold-and-approve`。
> 決策：ADR-0005（Proposed）。原始需求與討論結果：`request.md`。
> 狀態：**已實作**（2026-11-30），尚未用真的 Duffel token 與 Resend 端對端跑過。與設計稿的差異：
> - 連結密鑰沒設 `LINK_SECRET` 時，自動產生並存在 `.data/link-secret`（不用改 bootstrap）。
> - 商家 ML-KEM-1024 金鑰由 `MERCHANT_MNEMONIC` 推導，`GET /api/trips/kem` 公開公鑰；瀏覽器加密，伺服器只在建立 hold 時解密。
> - mandate 由伺服器依保留的 order 算出，隨 `GET /api/trips/[id]?t=` 回傳；`/api/live/mandate` 介面不變，owner 在錢包裡看到的就是這份。
> - 只保留不需要護照資料（`passenger_identity_documents_required`）的報價。
> - 公開的進度紀錄不含 order id 與旅客資料；這些只在帶有效 token 時回傳。

## §1 問題

現在的流程（ADR-0003）是：`/` 輸入條件 → `/mandate` 用 QoreX 簽授權，**同時存入整筆預算** → `/search` agent 自己比價，倒數 5 秒後自動下單。

這個流程有兩個問題：

1. **還沒看到機票就要先付錢。** owner 第一步就要把預算存進合約，連會買到哪一班都不知道。一般人不會這樣訂票。
2. **agent 不像 agent。** 搜尋只在 `/search` 頁面開著時才跑，關掉分頁 agent 就停了。

## §2 新流程

```
/                輸入一句話 + Email + 乘客資料 → Start agent
                 （不用錢包、不用簽、不用付錢）
   │  POST /api/trips → 回傳 tripId，畫面跳到 /trip/<id>（看進度，關掉也沒關係）
   ▼  背景任務
Agent            搜尋 Duffel（最多 7 天）→ 閘門 → 只留可以先保留的報價 → 排序 → 選一班
   ▼
Merchant         建立 Duffel hold order（不付錢）→ 拿到 order id、payment_required_by
   ▼
Email（Resend）   「Agent 找到 ZZ 101，TPE→TYO 12/20，US$389，保留到 12/03 11:50」
                 [Review your held flight] → /trip/<id>?t=<簽名的連結 token>
   ▼  點連結（手機也可以）
/trip/<id>       機票細節、閘門通過了哪幾條、保留倒數、價格保證到何時
                 [Approve & pay] → /mandate?trip=<id>&t=…（要在有 QoreX 的電腦上）
   ▼
/mandate         一筆 QoreX 交易：MsgSend（存入＝這張票的價格）＋ openMandate
                 授權只限這一張票：maxTickets＝已用＋1、上限＝票價、同航線、同一天、同艙等、同退票條件
   ▼
/checkout        商家向 Duffel 重讀 order 價格 → 簽 quote → agent book() 鎖款
                 → 商家付清 hold order（Duffel 回傳真的 booking reference）→ confirmTicket() 放款
   ▼
/ticket          真的 booking reference（#34 一起完成）

沒在 payment_required_by 之前簽 → hold 自動失效，trip 變成 expired，一毛錢都沒花。
```

**誰有權做什麼：**

| 動作 | 需要什麼 | 理由 |
|---|---|---|
| 開始 agent、搜尋、保留 | 只要 Email（有次數限制） | 保留是免費的，不動任何人的錢 |
| 查看保留的機票 | Email 裡有簽名的連結 token | 只能看，不能花錢；連結被轉寄也沒有損失 |
| 付錢 | owner 的 QoreX 簽章（openMandate＋存款） | 只有錢包簽章能代表 owner 同意（ADR-0003 不變） |
| agent 下單 | 鏈上 mandate＋瀏覽器的 session key | 跟現在一樣 |

## §3 狀態機（存在伺服器，不再只存 sessionStorage）

```
queued → searching ─找不到─▶ no_match（寄信：沒有符合的航班，附上被擋下的原因）
             │
             ▼
          holding ─Duffel 拒絕─▶ 換下一班可保留的報價（最多 3 次）─都失敗─▶ failed
             │
             ▼
           held ──寄信──▶ 等 owner ─過了 payment_required_by─▶ expired
             │
             ▼  /mandate 簽完、鏈上驗過
          approved → booking（book() 已鎖款）─付款失敗─▶ refunded（cancel()）
                            │
                            ▼
                         ticketed
```

## §4 實作清單

### 4.1 伺服器（`src/server/trips/**`，都以 `import "server-only"` 開頭）

| 模組 | 內容 |
|---|---|
| `store.ts` | Trip 的讀寫。存在 `.data/trips.json`（加進 `.gitignore`），用「寫暫存檔再 rename」避免寫壞。介面寫成 `TripStore`，以後可以換成 KV。 |
| `worker.ts` | `runTrip(id)`：照 §3 往下走。由 `POST /api/trips` 用 `after()`（`next/server`）啟動。伺服器重啟時，把卡在 `searching`／`holding` 的 trip 重新排進來。 |
| `hold.ts` | 選報價：先過閘門（`src/lib/gate.ts`），再只留 `requires_instant_payment === false` 的，然後沿用現在的排序。建立 hold order。 |
| `link.ts` | 連結 token：`HMAC-SHA256(LINK_SECRET, tripId‖exp)`，`exp` 等於 `payment_required_by`。驗證時用 constant-time 比較。 |
| `mail.ts` | 用 Resend 寄信（plain fetch，不另外裝 SDK）。沒設定 `RESEND_API_KEY` 時，**不寄信**，改成把信件內容印在 server log，`/trip/<id>` 也會顯示「Email not sent: RESEND_API_KEY missing」。 |

### 4.2 Duffel（`src/server/duffel/client.ts` 加三個呼叫）

- `createHoldOrder(offerId, passengers)` → `POST /air/orders`，帶 `type: "hold"`
- `getOrder(orderId)` → 讀最新價格、`payment_required_by`、`price_guarantee_expires_at`
- `payOrder(orderId, amount, currency)` → `POST /air/payments`，帶 `type: "balance"`（測試模式的 balance）

**價格保證：** 在 fixture 裡，有些報價的 `price_guarantee_expires_at` 是 `null`，也就是沒有價格保證。這種報價在付款時價格可能會變。所以有兩個規則：
- 排序時，有價格保證的報價優先。
- 下單前一定要重讀 order。價格比 owner 存入的金額高時，在 `book()` 之前就拒絕（錢沒動），並提示 owner 用 `closeMandate` 取回存款。

### 4.3 API routes

| Route | 用途 |
|---|---|
| `POST /api/trips` | body：intent 解析結果、email、加密的乘客資料。回傳 `{ tripId }`。限制：每個 email 同時只能有 1 個進行中的 trip、每個 IP 每小時 5 個。 |
| `GET /api/trips/[id]?t=` | 進度與保留結果。沒有 token 時只回傳進度，不回傳航班與乘客。 |
| `POST /api/live/mandate` | 改：多一個 `tripId`。伺服器依保留的 order 算出 mandate，**不採用瀏覽器送來的 mandate**。 |
| `POST /api/live/checkout` | 改：不再帶 offer id，改成帶 tripId。商家從 order 簽 quote；付款改成真的呼叫 `payOrder`。 |
| `POST /api/live/offers` | 移除（搜尋改在背景任務裡做）。 |

### 4.4 畫面

| 路徑 | 改動 |
|---|---|
| `/` | 加 Email 欄位和乘客資料（從 `/mandate` 移過來）。按鈕從「Create mandate」改成「Start agent」。不需要連接錢包。 |
| `/trip/[id]` | **新頁面**。顯示 agent 進度（沿用 `AgentFeed`、`FlightCard`），每 2 秒輪詢一次。保留成功後顯示機票、閘門結果、到期倒數、[Approve & pay]。 |
| `/mandate` | 從 `?trip=&t=` 讀取保留的機票。授權條件改成唯讀（由那張票決定），存入金額＝票價。原本的「關閉 mandate、取回餘額」保留。 |
| `/search` | 移除。舊連結轉到 `/`。 |
| `/checkout`、`/ticket` | 大致不變。「Duffel 下單」步驟的標籤從 Simulated 改成 Live（依 `source`，CODING_STANDARDS）。 |

### 4.5 乘客資料

Duffel 建立 order 需要：`title`、`given_name`、`family_name`、`born_on`、`gender`、`email`、`phone_number`。現在的表單只有姓、名、護照號碼、國籍，所以要再加**生日、性別、電話**（email 用 trip 的）。

乘客資料在瀏覽器裡照舊用 ML-KEM-1024 加密給商家，然後送進 `POST /api/trips`。伺服器只在建立 hold order 的那一刻解密，store 裡只存密文。

### 4.6 環境變數（`.env.example`）

```
RESEND_API_KEY=      # 沒有就只印 log，不寄信
MAIL_FROM=           # 例：FlyGate <agent@your-verified-domain>；Resend 測試可用 onboarding@resend.dev（只能寄給自己的帳號信箱）
LINK_SECRET=         # 32 bytes 以上的隨機字串，pnpm bootstrap 自動產生
APP_URL=http://localhost:3000   # 信裡的連結用
```

## §5 測試

- `src/server/trips/*.test.ts`：狀態機每條分支都要跑到，用 fake Duffel、fake mail、fake clock。要涵蓋：沒有可保留的報價、hold 被拒後換下一班、過期、價格上漲時在 `book()` 前就拒絕、付款失敗時 `cancel()`。
- `link.test.ts`：token 竄改、過期、用在別的 trip 上，都要被拒絕。
- 沿用 `fake.ts` 的 Duffel fixture，另外補 hold order 與 payment 的 fixture（先用 `pnpm duffel:search` 在測試模式實際打一次，把回應存下來）。
- 端對端（手動）：`/` 開始 → 收到真的信 → 用手機打開連結看得到機票 → 電腦上簽 → `/ticket` 看到 Duffel 回傳的 booking reference。

## §6 文件要跟著改

README（畫面表格）、`docs/FLOW.md`（流程圖、狀態機、真與模擬對照：Duffel 下單從模擬改成真的）、`docs/PITCH.md`（主軸從「簽一次，agent 自己買」改成「agent 找票並保留，你簽一次確認，鏈上保證只花這筆錢」）、GLOSSARY（新增 **Trip**、**Hold**、**Review link**）、ADR-0003 標註部分被 ADR-0005 取代。

## §7 還沒決定的事

1. **找不到時要不要繼續找？** 這版只搜尋一輪，沒有結果就寄 no_match 信。要不要每 N 小時重找、直到出發日前，之後再決定。
2. **合約的 ticket window。** 現在是 600 秒。付款加開票通常幾秒就完成，應該夠用，實測後再決定要不要調整。
3. **Resend 寄件網域。** 沒有驗證自己的網域時，Resend 只能從 `onboarding@resend.dev` 寄到 Resend 帳號本人的信箱。Demo 用自己的 Gmail 可以，要寄給評審就需要驗證網域。
