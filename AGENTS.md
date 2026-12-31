# AGENTS.md

本文件面向参与本仓库开发与维护的 AI Coding Agent 及开发者，说明项目架构、开发规范、安全红线与验证方式。当前项目进度与待办见 [PROGRESS.md](./PROGRESS.md)。

## 1. 项目定位与技术栈

- **定位**：个人多平台自动签到聚合服务（本地运行，单页 Web 管理），默认监听 `http://127.0.0.1:3000`。
- **运行环境**：Node.js `>=18`（依赖原生 `fetch`、`AbortSignal.timeout`、`crypto.randomUUID`、`node:test`），CommonJS 模块。
- **依赖**：`express` 4 + `playwright` 1.55，无构建工具、无外部数据库。
- **前端**：零构建静态页面 [public/index.html](./public/index.html) + [public/app.css](./public/app.css)，脚本拆为 [public/app.js](./public/app.js)、[public/bind.js](./public/bind.js)、[public/settings.js](./public/settings.js)，按顺序直接加载。

## 2. 目录结构与模块职责

```text
auto-checkin-server/
├── server.js                   # Express 应用工厂 createApp/startServer、Host/Origin 本机校验、安全响应头、API 路由、绑定会话管理与优雅退出
├── lib/
│   ├── store.js                # data/ 下 JSON 文件的防损坏/类型校验读取、原子写入、凭证/通知密钥加解密、账号 CRUD 与元数据读取
│   ├── crypto.js               # 凭证与通知密钥 AES-256-GCM 加解密(密钥在独立钥匙串文件,原子写入/损坏不覆盖,兼容旧明文并渐进迁移)
│   ├── channels.js             # 通知渠道定义(Server酱 / Bark / Telegram;secret 字段标记与必填项)
│   ├── settings.js             # 应用设置领域逻辑(公开设置视图、合并保存、secret 留空保留原值)
│   ├── util.js                 # 公共工具(mapWithConcurrency 有限并发遍历)
│   ├── http.js                 # 适配器共用 HTTP 工具(fetchJson 统一超时/JSON 解析、网络错误文案、过期状态判断)
│   ├── lock.js                 # 单实例锁(同一 DATA_DIR 只允许一个服务进程;flag:'wx' 原子独占创建)
│   ├── accounts.js             # 账号领域逻辑（凭证脱敏/校验、按平台判重新增与更新、本机 Trae 登录态读取、历史兜底）
│   ├── browser.js              # 无头浏览器启动（chrome -> msedge -> bundled，懒加载 playwright）、共享实例冷启动并发去重与空闲回收
│   ├── bind/
│   │   └── workbuddy.js        # WorkBuddy 扫码绑定（登录页操作、二维码裁剪、登录轮询与取消）
│   ├── adapters/
│   │   ├── index.js            # 平台适配器注册表（register / getAdapter / listAdapters）
│   │   ├── trae.js             # Trae 适配器（纯 API + token/deviceId）
│   │   ├── workbuddy.js        # WorkBuddy 适配器（共享浏览器上下文 + cookie）
│   │   ├── qoder.js            # Qoder 适配器（PAT 换 jobToken 后领每日赠送积分）
│   │   ├── zcode.js            # ZCode 适配器（会话 token 读横幅投放并领每日礼包）
│   │   └── minimax.js          # MiniMax Code 适配器（access token + 请求签名领签到积分）
│   ├── local/
│   │   ├── trae.js             # 本机 Trae 登录态读取（调用 scripts/decrypt-token.js）
│   │   ├── zcode.js            # 本机 ZCode 登录态读取（AES-256-GCM 解密，`enc:v2:os` 走系统钥匙串）
│   │   └── minimax.js          # 本机 MiniMax Code 登录态读取（只读 access token，不替客户端刷新）
│   ├── checkin.js              # 统一签到分发器 doCheckin(account)，屏蔽平台差异与异常兜底
│   ├── balance.js              # 积分余额批量查询(10 分钟缓存 + 并发上限 3 + force 刷新,账号列表展示)
│   ├── scheduler.js            # 每分钟轮询调度（网页可配置时刻/开关/重试、按账号精准重试、并发控制、防重入、触发推送）
│   ├── notify.js               # 签到结果推送（Server酱 / Bark / Telegram，支持仅失败推送、单渠道失败重试一次与测试通知）
│   └── stats.js                # 签到统计(近 7/30 天成功率、每日趋势、按平台/账号拆分);仅保留接口,前端已不展示
├── scripts/
│   ├── decrypt-token.js        # 本机 Trae 桌面端 storage.json 解密提取 token 与 deviceId(导出纯函数便于单测,仅直接运行时执行 main)
│   ├── check-syntax.js         # npm run check 入口:动态遍历全部 JS 文件执行 node --check
│   ├── run-tests.js            # npm test 入口:收集 test/*.test.js 一次性传给 node --test(跨平台且并行,不依赖 shell 通配符)
│   └── service/                # Windows 计划任务常驻（登录自启、隐藏窗口、崩溃自动重启）
│       ├── start-hidden.vbs    # 由计划任务调用，隐藏窗口启动 node 并把日志写入 logs/service.log
│       ├── install.ps1         # 注册计划任务（可指定端口）
│       └── uninstall.ps1       # 卸载计划任务
├── public/
│   ├── index.html              # 单页 HTML 结构（账号列表、调度与通知设置、添加/编辑/改名/删除确认弹层）
│   ├── app.css                 # 暗金主题样式表
│   ├── app.js                  # 公共工具、账号列表、改名弹层与手动签到（含 60 秒可见性轮询）
│   ├── bind.js                 # 添加/更新账号弹层、openModal/closeModal 焦点管理与扫码绑定流程（含取消绑定）
│   └── settings.js             # 定时调度与通知推送设置
├── test/
│   ├── store.test.js           # 存储层单元测试（CRUD、updateAccount、坏文件兜底、1000 条裁剪、凭证加密与迁移、元数据与密文保留、批量余额）
│   ├── settings.test.js        # 应用设置测试(secret 留空保留、只改 onlyFail 不清渠道、非法调度不写盘、密钥加密落盘与旧明文迁移)
│   ├── crypto.test.js          # 加密单元测试(AES 往返、密文不二次加密、钥匙串原子写入、损坏/长度异常时保留原文件并降级)
│   ├── adapters.test.js        # 适配器注册表、doCheckin 分发/失败原因归一化与各平台响应(含 WorkBuddy 签到)、余额映射测试
│   ├── balance.test.js         # 余额查询并发去重(非 force 复用、force 复用、force 遇普通查询排队)、缓存与落库测试
│   ├── bind-workbuddy.test.js  # WorkBuddy 扫码二维码定位与裁剪(裁剪坐标换算、回退元素/整页截图)测试
│   ├── browser.test.js         # 共享浏览器测试(并发冷启动只启动一次、失败后可重试、断连重建、关闭清理)
│   ├── decrypt-token.test.js   # Trae 解密脚本测试(合法密文往返、异常密文、设备 ID 回退、命令行输出)
│   ├── local-trae.test.js      # 本机 Trae 登录态读取测试(脚本输出解析、[FAIL] 错误提取、缺 token 兜底)
│   ├── notify.test.js          # 通知推送测试(三渠道协议、单渠道失败隔离、onlyFail 跳过、汇总含余额行)
│   ├── scheduler.test.js       # 调度策略、参数校验、暂停开关、精准重试、getNextRun、并发互斥、最终结果推送与任务合并测试
│   ├── stats.test.js           # 统计口径(已签到与新签成功拆分、窗口裁剪、成功率)测试
│   ├── util.test.js            # 有限并发遍历(顺序保持、并发上限、空数组)测试
│   ├── lock.test.js            # 单实例锁(存活进程拒绝、残留锁接管、释放删除)测试
│   ├── local.test.js           # 本机登录态读取(ZCode 明文/enc:v1 解密、MiniMax 记录挑选与过期兜底)测试
│   └── api.test.js             # 随机端口 + 隔离 DATA_DIR 的 HTTP API 集成测试（含 CSRF、Host 校验、安全头、脱敏文本与单账号签到）
└── data/                       # 运行时数据（已 .gitignore，严禁提交或外传）
    ├── accounts.json           # 账号列表与凭证(凭证字段为 enc:v1 密文)、credentialMasked、lastCheckin、lastBalance、updatedAt
    ├── history.json            # 最近 1000 条签到历史(含 reason 与余额快照)
    ├── state.json              # 调度状态（lastRunDate / lastAttemptDate / lastAttemptAt / lastAttempts）
    └── settings.json           # 应用设置（schedule 调度参数 + notify 通知渠道配置与 onlyFail,secret 字段为 enc:v1 密文）
```

## 3. 核心机制与设计约定

### 3.1 签到与调度链路
- **统一入口**：单账号与批量签到统一走 `scheduler.runOne(account)` / `scheduler.runAll({ accounts })`，内部调用 `lib/checkin.js` 的 `doCheckin(account)` 并负责写历史与 `lastCheckin`，禁止在路由层重复实现落库逻辑。
- **可配置调度**：`scheduler.getScheduleConfig()` 从 `data/settings.json` 的 `schedule` 字段读取配置（默认 `enabled: true, hour: 8, minute: 30, retryIntervalMinutes: 30, maxAttempts: 3`），修改后**实时生效**，无需重启服务。
- **按账号精准重试**：`scheduler.needsCheckinToday(account, today)` 根据账号自身 `lastCheckin` 判断当天是否仍需签到；若适配器提供 `dayStart(now)`（如 Qoder 每天 10:00 换轮），则按该平台的轮次起点判断，而不是自然日；重试只跑未签成的账号，不会因部分账号成功而跳过失败账号。
- **防重入与并发**：`scheduler.runAll()` 通过 `inFlight` 复用进行中的任务，并发上限 `CHECKIN_CONCURRENCY = 3`；`maybeRunDaily()` 有执行互斥，长任务期间轮询不会重复进入；`scheduler.start()` 重复调用不会叠加定时器。
- **手动全量补全**：`scheduler.runAllAccounts()` 会先等待进行中的自动任务结束，再补签剩余账号，并把当天已签成的账号补进结果，保证前端统计覆盖全部账号而非某个子集。
- **状态展示一致**：`scheduler.getNextRun()` 以待签账号实际状态为准（而非仅看 `lastRunDate`），当天收工后新增账号会返回 `pending: true`，避免「显示明天、实际马上补签」的矛盾。
- **浏览器复用**：需要浏览器上下文的适配器与 WorkBuddy 扫码绑定统一调用 `lib/browser.js` 的 `getSharedBrowser()`,单次签到/绑定只创建并关闭独立 `BrowserContext`，共享浏览器空闲 10 分钟后自动关闭；冷启动并发调用复用同一个在途启动 Promise，避免同时拉起多个 Chromium 泄漏进程；playwright 在真正需要浏览器时才按需加载。服务收到 `SIGINT`/`SIGTERM` 时优雅退出：停止调度器、关闭空闲连接并等待 `server.close()` 与 `closeSharedBrowser()` 完成，3 秒内未结束则强制退出兜底。
- **单实例保护**：`startServer()` 启动前调用 `lib/lock.js` 的 `acquireInstanceLock()`，在 `DATA_DIR` 写 `.instance.lock`（pid + 启动时间）；锁内进程仍存活则拒绝启动，残留/损坏锁自动接管，正常退出与启动失败都会释放。
- **批量进度**：`scheduler.runAll()` 维护 `progress`（running/total/done/items），`GET /api/checkin/progress` 供前端在「全部签到」期间轮询展示 n/total。
- **推送时机与重试**：自动签到只在当天收工（全部账号签成/已签，或当天重试次数用尽）时推送一次汇总，中间轮次的失败留给下一次重试，避免同一问题一天收到多条相似推送；单个渠道遇 5xx/429/网络异常自动重试一次（4xx 配置错误不重试），汇总里的余额行用 `loadAccountsMeta()` 读取，不整包解密凭证。
- **适配器 HTTP 约定**：适配器发外部请求统一使用 `lib/http.js` 的 `fetchJson`（默认 20 秒超时、统一网络错误文案、非 JSON 响应容错）与 `isExpiredStatus`（401/403 判过期）；需要手动跟随重定向等特殊场景（MiniMax）可自行请求，但应复用 `networkError` 包装错误文案，禁止无超时的 `fetch`。
- **失败原因**：`lib/checkin.js` 把适配器结果归一化为 `{ok, expired, already, reason, message}`，`reason ∈ expired|network|risk|needs_client|unknown`，写入 `lastCheckin` 与历史，前端据此给出「更新凭证 / 去客户端操作」等指引。
- **扫码取消**：绑定会话支持 `POST /api/bind/workbuddy/cancel/:sessionId`，关闭上下文并终止轮询；前端关闭弹层时必须调用，避免后台继续扫码并静默落库。同时进行的绑定会话上限为 `MAX_BIND_SESSIONS = 2`。

### 3.2 存储层约定
- 所有 JSON 读写必须通过 `lib/store.js` 的 `readJsonSafe`（含类型校验）与 `writeJsonAtomic`（写临时文件再 `renameSync`），禁止在其他模块直接用 `fs.writeFileSync` 写数据文件。
- 存储层使用同步 I/O，在单线程事件循环下天然避免并发写覆盖，无需文件锁。
- **按场景选择读取粒度**：需要凭证才能执行签到/余额/判重时用 `loadAccounts()`；只需要判断是否需要签到、展示状态等元数据时用 `loadAccountsMeta()`（不含凭证、不解密）；按 id 查单个账号用 `getAccount(id)`（只解密命中的账号）。
- `updateAccountResult` / `updateAccountBalance` / `updateAccountBalances` 直接修改磁盘上的原始账号数据，已有凭证密文原样保留（不整体解密再重加密）；批量更新余额必须合并成一次 `updateAccountBalances` 写入。
- 调度状态用 `store.updateState(patch)` 按字段合并写回，不要用任务开始前加载的旧对象整包覆盖，避免覆盖长任务期间的其他字段更新。
- **读取解析缓存**：`loadAccountsMeta()` / `loadState()` / `loadSettings()` 通过 `readJsonCached` 按文件绝对路径 + `mtimeMs` + `size` 缓存 JSON 解析结果，减少 `/api/status` 等 60 秒轮询的重复解析；`writeJsonAtomic` 写入后立即删除对应缓存。缓存值为只读对象，调用方不得原地修改（`loadState` / `loadSettings` 返回浅拷贝；元数据逐项返回新对象）。
- **单实例锁原子创建**：`lib/lock.js` 用 `writeFileSync(..., { flag: 'wx' })` 独占创建 `.instance.lock`，消除「检查存在 → 写入」之间的启动竞争；文件已存在时按持有进程是否存活决定拒绝或清理后重试，损坏/残留/本进程旧锁自动接管。
- `updateAccount(id, patch)` 更新凭证时会保留原 `id`/`createdAt`，并在旧 `lastCheckin.ok === false` 时清除旧失败标注，避免界面继续误报过期；凭证脱敏展示文本 `credentialMasked` 随凭证一起写入账号，`GET /api/accounts` 只用元数据即可返回脱敏信息——仅当存在缺少 `lastCheckin` 的账号时才读 `history.json` 兜底，仅当存在缺少 `credentialMasked` 的旧账号时才一次性加载账号批量补算。
- 数据目录默认为 `./data`，可通过环境变量 `DATA_DIR` 覆盖（`store.getDataDir()` 动态解析，便于隔离测试）。
- **凭证与通知密钥静态加密**：账号凭证与 `settings.json` 通知渠道中声明为 `secret` 的字段经 `lib/crypto.js` 以 AES-256-GCM 加密后落盘（`enc:v1:iv:tag:data`），`loadAccounts()` / `loadSettings()` 自动解密，`saveSettings()` 自动加密；渠道定义统一由 `lib/channels.js` 维护（secret 字段清单也在这里，新增渠道时 `store` 自动跟随加密）。密钥在 `%APPDATA%\auto-checkin-server\keystore.json`（设置了 `DATA_DIR` 时落在该目录内，测试不会碰真实密钥），可用 `CHECKIN_KEYSTORE_DIR` 指定。首次生成钥匙串走临时文件 + rename 原子写入；已有钥匙串损坏或格式异常时保留原文件、不覆盖重写，只告警并暂退明文保存。旧明文可直接读取，下次写入自动迁移；任何情况下都不得因加密问题损坏数据文件。
- **余额查询并发去重**：`lib/balance.js` 复用进行中的查询任务——非 force 请求复用任意进行中查询，force 请求遇到进行中的 force 直接复用、遇到普通查询则等其结束后再强制拉一次，避免双击刷新重复请求平台。
- **应用设置领域逻辑**：`GET /api/settings` 的公开视图组装与 `POST /api/settings` 的合并保存（secret 留空保留原值、只改 `onlyFail` 不清渠道、调度参数严格校验）统一放在 `lib/settings.js`，路由层只做 HTTP 转发。
- **历史上限**：`store.HISTORY_LIMIT = 1000`，`lib/stats.js` 必须引用该常量而不是再写一个数字，否则 30 天统计会与裁剪口径不一致。

### 3.3 前后端协作约定
- 后端新增平台适配器后，前端通过 `GET /api/platforms` 动态获取平台列表与 `credentialSchema`，自动渲染添加账号表单、更新凭证表单与账号卡片标签，通常无需改动前端文件。
- 平台标签配色由 `public/app.js` 的 `tagClassFor()` 分配：内置平台固定 `tag-trae` / `tag-wb`，新平台按 id 哈希落到 `tag-neutral-1~3`，新增平台无需改前端样式。
- 前端脚本按 `bind.js` → `settings.js` → `app.js` 顺序加载，共享全局函数与状态；`app.js` 最后执行 `refresh()` 初始化。
- **页面范围**：页面只保留「账号列表 + 系统设置」两块；签到统计与签到记录板块已从页面移除，`GET /api/stats`、`GET /api/history` 仅作为只读接口保留（`history.json` 仍用于失败/过期标注兜底），改动前端时不要假设这两个板块存在。
- **改名与改凭证分开**：账号名旁的行内「编辑」按钮只提交 `PUT /api/accounts/:id { name }`，不带 `credential` 就不会覆盖凭证；更新凭证仍走「更新凭证」弹层（`openEditModal`）。
- **今日状态一致**：账号卡片的「今日已签到 / 今日未签到 / 签到失败」标签，签成与否直接用 `/api/accounts` 返回的 `checkedToday`（服务端复用 `scheduler.needsCheckinToday`，Qoder 这类按轮次换天的平台不会被当成自然日误判）；只有该字段缺失时（前端已更新、服务进程尚未重启）前端才用 `lastCheckin.time` 按自然日兜底，`server.js` 改动必须重启进程才生效。
- **弹层可访问性**：统一用 `bind.js` 的 `openModal(id)` / `closeModal(id)` 开关弹层——打开自动聚焦首个可交互元素、Tab 焦点在弹层内循环、关闭还原焦点；ESC 与点击遮罩由 `app.js` 的 `closeTopModal()` 统一处理。
- 凭证脱敏只暴露长度（`<已隐藏,共 N 字符>`），不得在列表接口返回任何凭证前缀。
- 前端刷新约定：`refresh(force)` 默认复用后端余额缓存（仅工具栏「刷新」按钮传 `refresh(true)`），且不重绘系统设置表单（设置区只在初始化与保存操作后局部刷新——保存调度只回写调度区，保存通知只重绘通知区，避免覆盖正在编辑的内容）；60 秒轮询会带缓存调用 `loadBalances(false)`，缓存过期后顺带刷新余额，带 `pollBusy` 互斥防止上一轮未完成时叠加，并在列表数据与签到忙碌状态均未变化时跳过整表重绘，出错后清空渲染快照保证恢复时重绘。
- `server.js` 导出 `{ createApp, startServer }` 且仅在 `require.main === module` 时自动监听，方便测试以 `startServer({ port: 0, enableScheduler: false })` 启动隔离实例。

### 3.4 内置平台与项目边界
- 内置平台：`trae`、`workbuddy`、`qoder`、`zcode`、`minimax`；前端平台卡片、添加表单与更新表单全部由 `GET /api/platforms` 的 `credentialSchema` 驱动。
- **项目边界**：只接「个人 AI 编程 / 编辑器类」平台的每日签到领额度（Trae、WorkBuddy 这类）。模型社区（魔搭）、聊天助手（智谱清言）、通用网站签到一律不接，保持定位单一。
- `qoder`：个人访问令牌（PAT）→ `POST {openApi}/api/v1/jobToken/exchange` 换 jobToken → `GET /sash/api/v1/me/campaigns` 找当天 `CLAIM_BENEFIT` → `POST .../campaigns/{id}/claim`。国内版 `openapi.qoder.com.cn`、海外版 `openapi.qoder.sh`，由凭证 `region` 选择（默认 `cn`）。每日活动按 UTC+8 的 10:00 换轮，早于 10:00 返回「活动未开始」让调度重试；`replayed` 与 `claimStatus !== CLAIMABLE` 都按「今日已领」处理。由于轮次跨自然日，适配器额外提供 `dayStart(now)`，`scheduler.needsCheckinToday` 对这类平台按本轮起点判断是否已签，不套用自然日。
- `zcode`：`GET {zcode.z.ai}/api/v1/marketing/touch?seq=0` 读横幅投放，递归找 `claim_zcode_plan` 的 `plan_id`，再 `POST /api/v1/zcode-plan/billing/claim` 逐个领取。业务码 0 成功、1003 已领、1004 无资格、3002 限流、3007 需客户端安全校验（只能提示去 App 领取）。凭证是客户端会话 token，不是 GLM Coding Plan 的 API Key；请求必须带 `X-ZCode-App-Version`（版本过低时横幅 feed 直接返回空）。支持从本机读取（`lib/local/zcode.js` 解密 `~/.zcode/v2/credentials.json` 的 `zcodejwttoken`，兼容明文 / `enc:v1` / `enc:v2:env` / `enc:v2:os`）。
- `minimax`：`GET/POST {origin}/minimax-cloud/api/v1/signin/{status,claim}?timezone_id=<IANA>`，必须带 `x-timestamp` 与 `x-signature = md5(时间戳 + 盐 + 请求体)`；`agent.minimax.io` 会 307 跳到 `agent.minimaxi.com`，因此自行跟随重定向并保留 `Authorization`（交给 fetch 跟随会丢 token）。`region=cn` 用 `agent.minimax.cn`。签到表 `status`：2 可领、3 已领；`claim_result`：1 成功、2 今天已领。支持从本机读取（`lib/local/minimax.js` 读 `~/.minimax/auth/<env>/<region>/mcode-public/auth.json`，取过期时间最晚的一条并只读不刷新）。
- 平台内部接口随时可能改版，适配器只依赖抓到的请求形态；失效时优先修改对应适配器文件，不要在路由层做平台特判。
- **余额接口**：账号列表展示的总余额由适配器可选钩子 `fetchBalance` 提供，`GET /api/balances` 批量查询后写回 `account.lastBalance`（`{label, value, unit, time}`）。已实现：Trae（`POST /trae/api/v2/pay/ide_user_ent_usage` → `data.total_balance`）、Qoder（PAT 换 jobToken 后 `GET /api/v2/quota/usage` → `userQuota.remaining`）、ZCode（`GET /api/v1/zcode-plan/billing/balance?app_version=` → `data.balances[].remaining_units` 求和）、WorkBuddy（cookie 上下文 `POST /billing/meter/get-user-resource-summary` → `data.TotalCredits`）；MiniMax 没有余额接口，保持不支持。签到积分（如 Trae 的 `credits`）不是账户总余额，不要混用。

## 4. HTTP API 概览

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/status` | 调度状态 `{ enabled, scheduleTime, retryIntervalMinutes, maxAttempts, nextRunAt, pending }` |
| GET | `/api/health` | 健康检查 `{ ok, version, uptime, pid, schedulerEnabled }`（不含任何凭证信息） |
| GET | `/api/platforms` | 已注册平台元信息与 `credentialSchema` |
| GET | `/api/accounts` | 账号列表（按适配器 schema 通用脱敏，含 `lastCheckin`、`lastBalance` 与 `checkedToday`「今天是否已签」） |
| GET | `/api/balances` | 查询各账号积分/额度余额（仅实现 `fetchBalance` 的平台），结果写回账号 `lastBalance`；默认 10 分钟缓存，`?force=1` 强制刷新 |
| POST | `/api/accounts` | 通用添加账号 `{ platform, name?, credential }`（按 schema 校验并去重） |
| PUT | `/api/accounts/:id` | 更新已有账号 `{ name?, credential? }`（判重排除自身，冲突返回 409） |
| DELETE | `/api/accounts/:id` | 删除账号 |
| POST | `/api/accounts/:id/checkin` | 手动签到单个账号（内部走 `scheduler.runOne`，同时更新 `lastCheckin` 与写入历史） |
| POST | `/api/accounts/:platform/local` | 从本机客户端读取登录态并添加账号（仅 `readLocalCredential` 平台：`trae`、`zcode`、`minimax`） |
| POST | `/api/accounts/:id/refresh-local` | 从本机客户端一键刷新已有账号凭证（同上平台） |
| POST | `/api/bind/workbuddy/start` | 发起 WorkBuddy 扫码绑定（可选 `accountId` 表示为已有账号重绑续期，进行中的会话上限 2 个） |
| GET | `/api/bind/workbuddy/status/:sessionId` | 轮询扫码绑定状态、二维码截图与 `updated` 标记 |
| POST | `/api/bind/workbuddy/cancel/:sessionId` | 取消进行中的扫码绑定并关闭浏览器上下文 |
| POST | `/api/checkin/all` | 手动触发全部账号签到（自动任务进行中会等待并补签剩余账号，返回覆盖全部账号的结果） |
| GET | `/api/checkin/progress` | 批量签到进度 `{ running, total, done, startedAt, items }`（前端「全部签到」期间轮询） |
| GET | `/api/history` | 最近 50 条签到历史（只读接口，前端已不展示） |
| GET | `/api/stats?days=7\|30` | 签到统计（成功率、每日趋势、按平台/账号拆分；只读接口，前端已不展示，非法 `days` 回退 7 天） |
| GET | `/api/settings` | 读取通知与调度设置（`secret` 字段仅返回 `configured: boolean`，不回显明文） |
| POST | `/api/settings` | 保存通知和/或调度设置（支持独立更新；通知 `secret` 留空保持原值；调度参数严格校验；secret 加密落盘） |
| POST | `/api/notify/test` | 使用已保存配置发送测试通知 |

## 5. 如何新增平台适配器

1. 在 `lib/adapters/` 下新建 `<platform>.js`，导出以下结构：

```js
'use strict'

module.exports = {
  id: 'example',                 // 唯一标识，写入 account.platform
  name: 'Example',               // 展示名称
  description: '简短说明',        // 前端平台卡片说明
  credentialSchema: [
    { key: 'cookie', label: 'COOKIE', required: true, placeholder: '粘贴 Cookie' },
  ],
  // 可选：同平台判重键，返回相同字符串时 POST /api/accounts 返回 existing: true，PUT 冲突返回 409
  dedupeKey: (credential) => credential.cookie,
  // 可选标记：supportsLocalRead / bindSupported
  async checkin(credential) {
    // 必须返回统一结构：
    // { ok: boolean, expired: boolean, already?: boolean, reason?: string, message: string }
    // reason 可选，取值 expired|network|risk|needs_client|unknown；
    // 省略时由 lib/checkin.js 依据 expired 与 message 关键字推导
    return { ok: true, expired: false, message: '签到成功' }
  },
  // 可选钩子：账号列表展示余额，返回 { ok, label, value, unit?, expired?, message }
  async fetchBalance(credential) {
    return { ok: true, label: '总积分', value: 1234, message: '账户总积分 1234' }
  },
}
```

2. 在 `lib/adapters/index.js` 中 `register(require('./<platform>'))`；`npm run check` 会自动覆盖新文件，无需改脚本。
3. 如需发外部 HTTP 请求，必须设置超时（如 `AbortSignal.timeout(20000)` 或 Playwright `timeout`）。
4. 如需浏览器上下文，必须通过 `getSharedBrowser()` 获取实例并在 `finally` 中关闭 `ctx`（切勿关闭共享 `browser`）。

## 6. 安全红线与开发规范

- **敏感数据保护**：严禁读取、打印、截图、上传或提交本项目 `data/` 下的真实凭证、Cookie、Token 与通知密钥；本机客户端凭据的使用边界见 6.1。
- **本机防 CSRF 与 DNS rebinding**：`server.js` 对所有请求校验 `Host` 必须为本机回环地址（`127.0.0.1`/`localhost`/`::1`），并对所有非 `GET/HEAD/OPTIONS` 请求校验 `Origin` 必须与本机 `Host` 同源；所有响应附加 `X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`X-Frame-Options: DENY`。这些都不能放宽。
- **异步错误兜底**：Express 4 中所有 `async` 路由必须用 `wrap(...)` 包装，防止未捕获 rejection 导致进程崩溃。
- **防 XSS**：前端 `public/app.js` 中所有动态插入 HTML 的文本与属性必须经过 `esc()` 转义。
- **代码风格**：
  - CommonJS + 文件首行 `'use strict'`。
  - 2 空格缩进、单引号、无分号，与现有代码保持一致。
  - 注释使用简洁中文，重点说明设计原因与边界条件。
- **文档同步**：完成阶段性功能、架构调整或 API 变更后，同步更新 [PROGRESS.md](./PROGRESS.md) 与本文件。

### 6.1 敏感信息禁止上传仓库（硬性红线）

- **绝对禁止提交、推送、上传或外发**：`data/` 与 `data*/`（`accounts.json` / `settings.json` / `history.json` / `state.json` / `.instance.lock` / `keystore.json`）、`logs/`、`*.log`、`.env` 与 `.env.*`、`.trae/`（MCP 配置常带密钥）、`node_modules/`、任何截图或导出文件。以上已在 [.gitignore](./.gitignore) 中忽略，**不要改动这些忽略规则**来「图方便」。
- **本机客户端凭据只在本机内存中使用，禁止落盘与非必要外发**：
  - Trae：`scripts/decrypt-token.js` 解出的 `token` / `deviceId`；
  - ZCode：`~/.zcode/v2/credentials.json` 的 `zcodejwttoken` 及系统钥匙串里的 `ZCode Credential Encryption` 密钥；
  - MiniMax Code：`~/.minimax/auth/<env>/<region>/mcode-public/auth.json` 的 `accessToken` / `refreshToken`；
  - Qoder：个人访问令牌（PAT）。
  这些值不得写入日志、注释、测试快照、`docs/`、issue、聊天记录或任何外部服务；调试时最多输出长度或布尔值（如 `tokenLength=255`）。
- **测试与验证**：所有测试必须使用临时 `DATA_DIR`，禁止对默认 `data/` 做写操作；禁止在测试里断言凭据原文。
- **提交前自检**（每次 `git add` 后执行）：
  - `git status --short` 确认没有 `data/`、`logs/`、`.env*`、截图等未跟踪文件被加入；
  - `git diff --cached --stat` 复核改动范围，必要时 `git diff --cached` 逐行确认；
  - 发现敏感文件已进入暂存区：`git restore --staged <file>` 后从工作区删除，不要直接提交。
- **一旦误提交**：删除文件并不能消除历史中的泄露，必须立即在对应平台**轮换凭证/密钥**（重新登录客户端或重新生成 PAT），再清理历史（`git filter-repo` 等），并把事件记录到 [PROGRESS.md](./PROGRESS.md) 的技术债里。

### 6.2 推送到远程仓库前的隐私检查（硬性）

- **远程可见性**：仓库可设为公开，但公开前必须保证提交历史干净——提交作者/提交者邮箱使用 GitHub noreply 地址（不要把个人邮箱写进 `user.email`），且从未提交过敏感文件；推送前先 `git remote -v` 确认目标仓库，拿不准就不要推。
- **文档与提交信息脱敏**：README / AGENTS / PROGRESS 等文档和提交信息中不得写入个人邮箱、手机号、账号用户名、本机路径或真实仓库账号；记录隐私事件时只描述处理方式，不粘贴原始敏感值。
- **只暂存明确文件**：禁止 `git add -A`、`git add .`、`git commit -a`，逐个 `git add <具体文件>`，避免把运行时产物、截图、临时脚本一并带上。
- **推送前三项自检**（缺一不可）：
  - `git status --short`：不应出现 `data/`、`data*/`、`logs/`、`*.log`、`.env*`、`.trae/`、截图/导出文件；
  - `git diff --cached --stat`：确认改动范围与提交信息一致，必要时 `git diff --cached` 逐行复核；
  - `git ls-files`：抽查是否已有敏感文件被跟踪——**文件一旦被跟踪，`.gitignore` 就不再生效**。
- **验证忽略规则确实生效**：`git check-ignore -v data/accounts.json logs/service.log .trae/mcp.json` 应逐条命中；不要为了「图方便」改动 `.gitignore` 现有规则。
- **首次推送前扫描文件名**：`git ls-files | Select-String -Pattern 'data/|logs/|\.env|\.trae/|\.png$|\.jpg$|\.har$|\.zip$'`，命中即先排查。
- **推送操作约束**：不执行 `git push --force` / `--force-with-lease` 覆盖远程历史；不跳过 hook、不加 `--no-verify`；直推 `main`/`master` 前再次确认远程归属。
- **误推后的处置**：立即在对应平台**轮换凭证**（Trae / ZCode 重新登录、MiniMax 刷新登录、Qoder 重新生成 PAT、WorkBuddy 重新扫码），再用 `git filter-repo` 清理历史并更新远程，最后把事件与轮换时间写入 [PROGRESS.md](./PROGRESS.md) 的技术债。仅在最新提交里删除文件**不能**消除历史中的泄露。

## 7. 常用命令与测试验证规范

```bash
# 启动服务（默认 http://127.0.0.1:3000）
npm start

# 使用自定义端口与隔离数据目录启动（开发调试推荐）
PORT=3999 DATA_DIR=/tmp/checkin-dev node server.js

# 全量语法检查（后端 + 前端 JS + 脚本）
npm run check

# 运行自动化测试套件（隔离临时目录，不触碰真实 data/）
npm test

# 手动运行 Trae 本机凭证提取脚本
npm run extract:trae

# 注册 / 卸载 Windows 计划任务常驻（登录自启、隐藏窗口、崩溃自动重启）
npm run service:install
npm run service:uninstall
```

### 常驻运行（Windows 计划任务）
- `npm run service:install` 注册计划任务 `AutoCheckinServer`：登录后由 `wscript.exe` 隐藏启动 `node server.js`，输出追加到 `logs/service.log`（已在 `.gitignore` 中忽略）。
- `start-hidden.vbs` 启动前按 5MB 轮转日志：`service.log` 超限则改名为 `service.log.1`（旧的 `.1` 会被覆盖），长期运行不会撑爆磁盘；使用的 node 可执行文件优先级为 `install.ps1 -NodePath` 参数 > 环境变量 `CHECKIN_NODE` > PATH 中的 `node`，避免 nvm/nvmd 等版本管理器切换导致计划任务找不到可用 node。
- 任务设置为不限执行时长、异常退出一分钟内最多重启 3 次；改端口用 `powershell -ExecutionPolicy Bypass -File scripts/service/install.ps1 -Port 3999`，指定 node 用 `-NodePath "C:\Program Files\nodejs\node.exe"`。
- 卸载只删除计划任务，不动 `data/` 与 `logs/`；若服务仍在运行需手动结束对应 node 进程。重复启动会被 `lib/lock.js` 的实例锁拦截并提示已有服务在运行。

### 验证注意事项
- **禁止直接对默认 `data/` 目录执行写操作测试或启动测试服务**：服务启动后会自动运行 `scheduler.start()` 补签，可能触发真实账号签到或污染 `state.json`/`history.json`。
- 新增功能或修复缺陷后，必须执行 `npm run check && npm test` 确保全绿，并在 `test/` 中补充对应回归用例（`npm test` 由 `scripts/run-tests.js` 收集全部 `*.test.js` 一次性传给 `node --test`，不依赖 shell 通配符，Windows/Unix 行为一致且多文件并行）。
