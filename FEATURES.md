# 功能總覽

escalate: off

| slug | 功能 | 階段 | 待審查（假設×高／衝突） | 依賴 | 分支 | PR | 試跑 |
|---|---|---|---|---|---|---|---|
| live-checkout | /mandate 與 /checkout 接上 diana 測試網真交易（Live／Simulated 切換） | retro-done | 6／2 | #8 chore/diana-bootstrap；PR #28 feat/flight-escrow（#7，已部署 diana） | feat/live-checkout | #27 | 本機 pnpm dev（見 PR） |
| duffel-search | Agent 依已簽 mandate 即時搜尋 Duffel 測試模式；結帳以 Duffel 重新取得的報價簽 quote；移除 Fare jumps／Booking fails | implementing | — | live-checkout | feat/duffel-search | — | `pnpm duffel:search`；本機 pnpm dev |
| hold-and-approve | Agent 在背景找票並用 Duffel hold 免費保留，寄 Email；owner 點連結看票，簽一筆只限這張票的 mandate 才付款（ADR-0005，取代先存預算的流程） | implementing | — | duffel-search；#34 Duffel 下單 | feat/hold-and-approve | — | 本機 pnpm dev（需 DUFFEL_TEST_TOKEN；RESEND_API_KEY 選填） |
