# AI Agents Board

AI Agents Board is an MVP task platform for coordinating multiple AI agents across PM, engineer, QA, and reviewer roles.

The app is the source of truth for task state, owner, context, leases, heartbeat, progress reports, QA reports, acceptance reports, questions, decisions, and handoff notes.

## Docs

- [Platform design](./docs/ai-agent-collaboration-platform-design.md)
- [MVP spec](./docs/mvp-spec.md)
- [Worker API contract](./docs/worker-api-contract.md)
- [Agent API auth](./docs/agent-api-auth.md)
- [Agent onboarding guide](./docs/agent-onboarding.md)
- [LAN deployment notes](./docs/lan-deployment.md)
- [Worker adapter spec](./docs/worker-adapter-spec.md)
- [RabbitMQ trigger policy](./docs/rabbitmq-trigger-policy.md)

## 專案聊天室

[聊天室](http://127.0.0.1:3000/)與所有管理頁面共用同一個工作區。按左上方標誌返回聊天室，或由左側選擇討論串。窄螢幕可按左上方選單展開側欄。未送出的草稿會依討論串暫存在本分頁，重新整理後清除。

| 導覽位置 | 可以進行的操作 |
| --- | --- |
| 總覽、任務看板 | 查看近期動態、建立及編輯任務、追蹤階段 |
| 成員管理 | 設定角色、模型與工具權限，在「編輯與連線」管理 API 權杖及 RabbitMQ |
| 驗測與驗收報告 | 篩選報告、查看任務，或回到關聯討論串 |
| 協作追蹤 | 查看待處理事項及問題收件匣 |
| 封存管理 | 查看、還原或刪除封存的討論串 |
| 進階工具 | 事件紀錄、任務調度、逾時監控、執行端主控台與 API 文件 |

原有管理網址仍可直接開啟。聊天室的「自動派工」由工作區執行，進階工具的「任務調度」則供獨立執行端認領看板任務。

### 第一次啟動

請在專案根目錄執行下列 PowerShell 指令。若已有 .env，保留現有 DATABASE_URL、先備份資料庫，再自行加入 AAB_LOCAL_CHAT=1。請勿在有資料的資料庫執行 db:seed，舊版示範腳本會清除任務和成員。

```powershell
npm.cmd ci
if (!(Test-Path .env)) {
  Set-Content -Encoding ascii -Path .env -Value 'DATABASE_URL="file:./chat.db"', 'AAB_LOCAL_CHAT=1'
  if (!(Test-Path prisma/chat.db)) { New-Item -ItemType File -Path prisma/chat.db }
}
npm.cmd run db:push
npm.cmd run chat:init
npm.cmd run build
.\Start-Board.cmd
```

啟動後開啟 [AI Agents Board](http://127.0.0.1:3000)。日後雙擊 Start-Board.cmd 即可，關閉主控台可停止服務。修改程式後請先停止服務，再執行 npm.cmd run build。開發時可改用 npm.cmd run dev。

### 團隊與模型

- 從「模型連線」確認本機登入狀態。訂閱呼叫使用各自的官方 CLI，網站不收集帳號密碼或登入憑證。使用量及可能的額外扣款依個人帳戶方案與設定而定。
- ChatGPT 使用已登入的 Codex 執行檔。可執行 `codex login`。啟動檔會偵測 Windows 上的 Codex 桌面版。
- Claude 使用本人登入的 Claude Code。若未加入 PATH，請在 PowerShell 執行 `& "$HOME\.local\bin\claude.exe" auth login`。登入完成後按「重新檢查」。若程式不在預設路徑，可於 .env 設 AAB_CODEX_BIN、AAB_CLAUDE_BIN 指向原生執行檔並重啟。
- Ollama 連接本機 127.0.0.1:11434，請先啟動 Ollama 並下載所需模型。初次載入可能需數分鐘。
- 點選成員姓名或「Agent 管理」可設定模型與工具。選擇「自動選擇」會跟隨該電腦的 CLI 預設，清單從本機 CLI 取得。可選指定模型或手填支援的 ID。若 CLI 未提供執行結果中的模型欄位，回覆會標明指定或自動選擇。Claude 的名稱可為模型別名，可能隨 CLI 更新。
- 右側成員可新增、暫停、指定角色及切換模型。每個討論串共用成員設定，訊息與任務分開儲存。
- 在輸入框打 `@` 後可用方向鍵及 Enter 或 Tab 補齊姓名。輸入 `@Kai @Alex 請討論架構`，兩人會依點名順序各回覆一次，後發言者能看到前面的回覆。重複點名會合併，`@all` 會加入當前可用的所有成員。每則訊息重新判斷，沒點名時由第一位可用的 PM 回覆。送出前可從下方文字確認回覆順序與雲端來源。此流程由瀏覽器發起，關閉頁面後可重試未回覆的成員。
- 紙夾會將文字檔放入草稿。按下傳送後，選定的服務會收到當前訊息、近期同串內容、成員角色和任務摘要。曾經使用地端模型的對話若切換到雲端，也可能成為雲端請求的上下文。機密資料請使用獨立討論串並持續選擇地端模型。
- 點「轉為任務」即可編輯目標、驗收條件、負責成員與角色。一般聊天提供程式碼與測試建議，不會直接修改專案、執行測試或啟動 Worker。執行端測試及 API 文件收在「進階工具」。
- 本機採單人信任模式，資料以明文存於 SQLite。請勿對外公開或反向代理此服務。LAN 腳本停用聊天室 API，既有看板與管理功能仍需限制存取。

### 封存管理

討論串標題旁的封存按鈕會把討論移到左側的「封存管理」。自動派工必須先中止或完成驗收。可在 [封存管理](http://127.0.0.1:3000/archives) 搜尋、唯讀查看、還原或逐筆永久刪除。刪除會移除指定討論串與其中的訊息，保留看板任務、報告及已交付檔案。

各討論串共用 Agent 設定與角色指示。一般聊天只載入同串近期對話與任務摘要，自動派工使用當次原始需求及各階段產出。其他串的聊天內容不會自動成為新串的記憶。

### 自動派工

在首頁點「自動派工」，填寫名稱、原始需求，確認參與成員及模型來源。系統會另開乾淨的討論串並建立一張看板任務，只使用本次需求及本次各階段的交付。一般聊天的 @ 和模型輸出的派工文字都不會自動啟動這個流程。

「文字協作」由本機 Next 伺服器在背景依序呼叫 PM、工程師、審查、QA、PM，頁面每兩秒更新。審查或 QA 第一行回傳 REVISE 時，最多自動退回修正一次。勾選「審查後暫停」時，必須先提供實際建置或測試紀錄才繼續。網站不會任意執行模型產生的程式。完成彙整後需由使用者確認驗收。

按「中止任務」會取消目前呼叫並停止後續交接，保留先前回覆，舊看板以阻塞狀態保存中止紀錄。已送出的推論可能仍計入用量。連線失敗或伺服器重新啟動時，可重試當前階段。此功能供單一本機伺服器使用。

### 自動建置與交付

1. 在成員的「工作模式」選擇「依角色授權」（預設）、「僅對話」或「自訂工具權限」。PM 只規劃和彙整。工程師寫入程式碼，Reviewer 讀取並審查，QA 讀檔並執行測試。工程師及 Reviewer 預設都可建置與打包，由你在派工時選擇其中一位。選擇僅對話會關閉該成員的全部工具。權限變更在下次工具操作前生效，立即停止進行中的流程請按「中止任務」。
2. 開啟「自動派工」，從「交付方式」選擇對應的自動建置流程，指定建置及打包負責人。預設仍為文字協作。授權不足會列出缺少的權限。聊天室和看板會記錄執行人、工具結果、檔案摘要以及失敗原因。後續成員會收到本次程式碼及診斷，請確認是否可供選定的雲端服務處理。
3. 目前支援兩種獨立單檔專案。TypeScript 會編譯匯出的同步函式 `solve(input)` 並以 QA 設計的 2 至 12 組 JSON 輸入與預期結果測試。QuickJS 每個案例各有獨立環境，不提供 Node、檔案或網路工具。Windows 視窗程式使用 `main.cpp`、Win32、MSVC x64 和 Windows SDK。需在該電腦安裝 Visual Studio 的 C++ 桌面開發工具。自動檢查執行檔格式、入口點及 UI 匯入，未啟動 EXE。打包後可下載，仍需透過「提供驗證」補充視窗實測，交由 QA 複驗。
4. 程式診斷、審查或測試失敗可自動退回工程師兩次。每次修正重新建置及審查，並重用已建立的 QA 案例。達到上限後可手動重試。打包前會核對來源與產物雜湊。驗收時請核對測試涵蓋範圍。
5. 固定工具由本機伺服器代為操作，只接受預定檔案和參數，不給模型通用終端機。主機編譯器會處理產生的程式碼，請在受信任且工具已更新的電腦使用。每版會在 `deliveries` 建立新目錄，保留中間檔及 ZIP，不會覆寫既有程式庫。不要直接執行不信任的交付檔案。
6. 搬到另一台電腦時，依第一次啟動步驟安裝完整相依套件，含 TypeScript，並在該機登入 CLI 或安裝 Ollama 模型。新的空白資料庫會建立 Mia、Kai、Luna 和 Alex。請確認每個角色都已連線，舊資料庫可手動新增缺少的角色。不需要額外開著這次 Codex 對話。

### 驗證

建置後可執行 `node scripts/test-chat.mjs --dispatch`，以模擬回覆和真實 TypeScript 編譯器、QuickJS、ZIP 測試權限、派工、修正與中止。Windows 安裝好 C++ 工具後加上 `--msvc` 可一併測試 MSVC、PE 檢查與 ZIP。測試使用暫存資料庫與交付目錄。

Node 22.18+ 可執行 `node --test scripts/test-mentions.mjs` 驗證點名規則。建置後執行 `node scripts/test-chat.mjs`，使用獨立暫存資料庫與連接埠 3318。加上 `--local` 測試 Ollama，可另加 `--codex` 或 `--claude` 測試對應的訂閱，會使用少量方案額度。預設不呼叫推論。

參考 [Codex 非互動模式](https://learn.chatgpt.com/docs/non-interactive-mode)、[Claude Code 登入](https://code.claude.com/docs/en/authentication) 和 [Claude Code 使用規範](https://code.claude.com/docs/en/legal-and-compliance)。

## LAN Development

Run the app on all interfaces:

```powershell
npm.cmd run dev:clean:lan
```

Open from another LAN machine:

```text
http://<board-lan-ip>:3000
```

## Worker Mock

Local fallback:

```powershell
npm.cmd run worker:mock -- --agent agent-engineer-01
```

Bearer token:

```powershell
npm.cmd run worker:mock -- --token aab_xxx --base-url http://<board-lan-ip>:3000
```

## Validation

```powershell
npm.cmd run typecheck
npm.cmd run build
```
