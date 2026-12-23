# AI Agents Board 第 0 至 2 階段交付與複核

對照 [Claude 複核後的實作計畫](implementation-plan-2026-12-18.md)，基準為 af81e1e。本次保留單人本機操作，沒有新增使用者帳密表。正式網站僅監聽 127.0.0.1:3000。

## 複核重點

- 第 0 階段涵蓋套件鎖檔、正式相依、遷移與自動測試。參閱 package.json、.github/workflows/board.yml、scripts/check-board.mjs、scripts/check-board-api.mjs。本次 lint 檢查入口與部署規則。全站風格整理留到後續階段。
- 第 1 階段涵蓋 src/middleware.ts、src/lib/access-policy.ts、operator.ts、agent-auth.ts、board-input.ts。管理網站信任本機使用者與本機程式。變更須來自同源，Worker 使用啟用成員的 Bearer 憑證，依動作檢查專案、角色、持有人與租約。舊的 X-Agent-Id 不再支援。跨機 Worker 需改用 [部署指引](lan-deployment.md) 所述的安全通道，Ollama 仍可使用各成員指定的區網主機。
- 第 1 階段的資料分享與診斷請看 src/lib/secret.ts、scan.ts、inquiry.ts、chat-providers.ts、reply-stream.ts 及工作區和記憶對話框。偵測規則可能誤判或漏判，仍需逐項核對雲端授權。區網 Ollama 使用未加密 HTTP。
- 第 2 階段涵蓋 src/lib/board-write.ts、db.ts、dispatch-runner.ts、rabbitmq.ts。一般看板與聊天室的寫入來源分開，共用鎖定與版本檢查。手動更新或轉移任務時按 API 合約攜帶 revision，遇到 409 先重讀。事件與任務一併提交，通知失敗最快 60 秒後由後續寫入帶動重試，最多嘗試三次。消費端仍須依事件 ID 去重，沒有常駐重試服務。

## 已執行驗收

- Node 24 和 PostgreSQL 18，23 項單元測試通過。正式建置與型別檢查通過。另在乾淨目錄以 npm ci --omit=dev --ignore-scripts 安裝，使用 project-tool.cjs 成功編譯最小 TypeScript 範例。
- 在隔離資料庫執行整合測試，涵蓋正常與跨來源表單、停用及跨專案成員、租約、派工競爭、資料庫指派限制、自動管理任務保護、QA 和驗收、事件失敗回滾、模擬通知重試。另驗證 Worker 專用入口拒絕管理頁面與無效憑證。
- 模擬模型驗證聊天室、工作區、記憶分享與撤銷、協調 HTTP 400 後保留前面發言並續接、派工與交付。沒有以四位正式成員送出測試問題，也沒有連線正式 RabbitMQ 或執行遠端 CI。
- 正式站更新後唯讀載入首頁、看板、成員、API 文件和聊天室成功。升級前後 ChatRoom、ChatMessage、Agent、TeamDiscussion、RoomMemory、TaskArtifact 的各表資料摘要一致。模型與網路實際效能仍待人工測試。

## 資料庫與回復

202612180001_board_consistency 新增 Task.revision、AgentEvent.attempts 和 claimedAt，加入租約及 token 雜湊唯一限制與查詢索引。正式資料遷移前已查重，遷移後 Prisma 結構比對無差異。資料庫備份已用 pg_restore 解讀完整封存內容，未將正式備份還原到另一套資料庫。

本次機器的 tmp/phase012-backup 內保留 board.dump、next-old 和 old-client。該目錄含敏感資訊，僅限本機保管，禁止加入 Git 或分享給模型。若需回復，先停止新寫入並備份當前資料，在本機停站後保留新版建置和 Prisma Client 副本，恢復對應版本的程式、建置與用戶端。優先保留相容的新增欄位與索引。若資料也需復原，先把備份還原到隔離資料庫，核對切換後新增的紀錄再決定如何合併，避免覆蓋新對話。

## 四位成員人工測試

1. 重新整理後檢查原協調進度。若要接續，使用原協調卡片，確認從上次失敗處開始，已完成的發言未重複。
2. 用新討論串做非敏感測試，先點名一位要求個人意見，再請主持人協調其餘三人。確認前者只有一位回答，後者可查閱各自意見、分歧與裁決。
3. 使用獨立範例任務測試核准後的派工、測試、驗收與看板同步。聊天室管理的任務只能從原討論串操作。第 3 階段的原始檔安全替換尚未進行，先勿以正式遊戲專案測試寫入。
