# 项目进度与维护记录（PROGRESS.md）

最后更新：2026-12-30  
当前阶段：**Phase 1.6.10 完成**（三处边角加固）  
开发与协作规范见：[AGENTS.md](./AGENTS.md)

---

## 1. 演进路线图（Roadmap）

项目定位为从本地多账号自动签到脚本演进为**个人多平台签到聚合网站**（方案 A），并为后续按需升级多用户公网部署保留清晰演进路径：

- [x] **Phase 0 — 稳定性、安全与性能加固**（2026-12-15 完成）
- [x] **Phase 1 — 个人多平台聚合架构（方案 A）**（2026-12-15 完成）
- [x] **Phase 1.5 — 日常运维、前端模块化与自动化测试**（2026-12-15 完成）
- [x] **Phase 1.5.1 — 调度一致性、绑定会话治理与模块拆分**（2026-12-15 完成）
- [x] **Phase 1.6.1 — 正确性与界面精修**（2026-12-15 完成）
- [x] **Phase 1.6.2 — 账号余额展示**（2026-12-30 完成）
- [x] **Phase 1.6.3 — 性能、可观测性与安全加固**（2026-12-30 完成）
- [x] **Phase 1.6.4 — 界面精简与账号改名入口**（2026-12-30 完成）
- [x] **Phase 1.6.5 — 仓库迁移与隐私清理**（2026-12-30 完成）
- [x] **Phase 1.6.6 — 性能、安全与整洁度优化**（2026-12-30 完成）
- [x] **Phase 1.6.7 — 体验、维护性与健壮性二轮优化**（2026-12-30 完成）
- [x] **Phase 1.6.8 — 收尾项处理与模块测试补齐**（2026-12-30 完成）
- [x] **Phase 1.6.9 — 并发隐患修复与可选优化**（2026-12-30 完成）
- [x] **Phase 1.6.10 — 三处边角加固**（2026-12-30 完成）
- [ ] **Phase 1.6 — 更多平台适配器与部署体验**（规划中）
- [ ] **Phase 2 — 多用户公网化（方案 B）**（按需启动，暂缓）

---

## 2. 已完成里程碑

### Phase 1.6.10：三处边角加固（2026-12-30）

目标：处理上一轮审查剩余的 3 个低优先级边角项。

- **单实例锁原子独占创建**（`lib/lock.js`）：改为 `writeFileSync(..., { flag: 'wx' })` 独占创建 `.instance.lock`，消除「检查存在 → 写入」之间的启动竞争；文件已存在时按持有进程存活判断拒绝或清理后重试一次，损坏/残留/本进程旧锁自动接管；补充同进程重复申请用例。
- **前端轮询防重叠**（`public/app.js`）：60 秒轮询增加 `pollBusy` 互斥标记，账号多且余额缓存过期导致 `/api/balances` 较慢时不会叠加并发轮询。
- **状态与元数据读取缓存**（`lib/store.js`）：`loadAccountsMeta` / `loadState` / `loadSettings` 经由 `readJsonCached` 按文件绝对路径 + `mtimeMs` + `size` 复用 JSON 解析结果，减少 `/api/status` 等 60 秒轮询的重复整文件解析；`writeJsonAtomic` 写入后立即删除缓存；返回时逐项/浅拷贝避免调用方修改污染缓存，新增缓存失效与隔离用例。
- **验证**：`npm run check` 47 个文件通过；`npm test` 16 个套件 91 项全绿；文档同步更新 AGENTS.md / PROGRESS.md。

### Phase 1.6.9：并发隐患修复与可选优化（2026-12-30）

目标：修复浏览器冷启动并发泄漏，并处理上一轮列出的全部可选优化项。

- **浏览器冷启动并发去重**（`lib/browser.js`）：`getSharedBrowser()` 复用进行中的启动 Promise——多个调用同时冷启动只拉起一个 Chromium，所有等待者共享同一实例；启动失败自动清理状态供下次重试；已断开连接时先关闭旧实例再重启。同时改为按需加载 `playwright`，不使用浏览器型平台时启动阶段不再加载重依赖。新增 `test/browser.test.js` 覆盖并发冷启动、失败重试、断连重建与关闭清理。
- **通知优化**（`lib/notify.js`）：汇总消息的余额行改用 `store.loadAccountsMeta()`，不再整包解密凭证；单渠道发送遇 5xx / 429 / 网络异常自动重试一次（4xx 配置错误不重试），重试间隔可通过 `RETRY_DELAY_MS` 调整便于测试。
- **设置表单局部刷新**（`public/settings.js`）：`loadSettings({ schedule, notify })` 支持按区块渲染，保存通知设置后只重绘通知区，不再覆盖正在编辑的调度参数；保存调度仍只回写调度区。
- **轮询复用余额缓存**（`public/app.js`）：60 秒轮询带缓存调用 `loadBalances(false)`，10 分钟内命中后端缓存不请求平台，缓存过期后自动顺带刷新余额；列表数据变化时正常重绘。
- **计划任务支持指定 node**（`scripts/service/start-hidden.vbs`、`install.ps1`）：`install.ps1` 新增 `-NodePath` 参数，vbs 按「命令行参数 > 环境变量 `CHECKIN_NODE` > PATH 中的 node」选择 node 可执行文件，应对 nvm/nvmd 等版本管理器切换导致的启动失败。
- **验证**：`npm run check` 47 个文件通过；`npm test` 16 个套件 89 项全绿；文档同步更新 AGENTS.md / README.md / PROGRESS.md。

### Phase 1.6.8：收尾项处理与模块测试补齐（2026-12-30）

目标：处理第三轮审查剩余的收尾项，补齐此前未覆盖的模块单测。

- **测试入口并行化**（`scripts/run-tests.js`）：不再逐个文件串行 spawn，改为一次性把全部 `*.test.js` 传给 `node --test`，多文件并行执行，仍不依赖 shell 通配符。
- **WorkBuddy 签到单测与边界修复**（`lib/adapters/workbuddy.js`、`test/adapters.test.js`）：补齐签到成功 / 400 已签到 / 401 过期 / 缺 cookie 分支；`parseCookieString` 过滤没有 `=` 或 name 为空的畸形片段，不再生成错误 cookie。
- **账号列表接口懒读**（`server.js`）：`GET /api/accounts` 仅当存在缺 `lastCheckin` 的账号时才解析 `history.json` 兜底；仅当存在缺 `credentialMasked` 的旧账号时才一次性加载账号批量补算脱敏文本，常规轮询不再产生无效读盘。
- **优雅退出完善**（`server.js`）：`startServer().close()` 与 `SIGINT`/`SIGTERM` 处理先断开空闲 keep-alive 连接，再等待 `server.close()` 与 `closeSharedBrowser()` 都完成，3 秒未结束则强制退出兜底，避免退出瞬间截断进行中的签到请求。
- **模块测试补齐**：`lib/bind/workbuddy.js` 与 `lib/local/trae.js` 改为引用模块对象便于替换注入；`scripts/decrypt-token.js` 导出纯函数并加 `require.main === module` 守卫；新增 `test/bind-workbuddy.test.js`（二维码定位裁剪与回退截图）、`test/local-trae.test.js`（脚本输出解析与失败原因提取）、`test/decrypt-token.test.js`（密文往返、异常密文、设备 ID 回退与命令行输出）。
- **验证**：`npm run check` 46 个文件通过；`npm test` 15 个套件 84 项全绿；文档同步更新 AGENTS.md / PROGRESS.md。

### Phase 1.6.7：体验、维护性与健壮性二轮优化（2026-12-30）

目标：处理第二轮审查发现的体验、维护性与健壮性问题，补齐对应模块的单测。

- **适配器 HTTP 公共层**（新增 `lib/http.js`）：统一 `fetchJson`（20 秒超时、JSON 解析容错、中文网络错误文案）、`networkError` 与 `isExpiredStatus(401/403)`；`trae` / `qoder` / `zcode` / `minimax` 均改用公共工具（MiniMax 保留手动跟随重定向的请求循环，但复用网络错误包装），删除四份重复的 fetch 样板与超时常量。
- **余额查询并发去重**（`lib/balance.js`）：复用进行中的查询 Promise——普通查询复用任意进行中任务；`force` 刷新复用进行中的 `force`，遇到普通查询则等待后再强制拉取一次，双击刷新不再重复请求平台。
- **前端体验修复**（`public/app.js`、`public/settings.js`）：`refresh()` 不再重绘通知/调度表单（改为初始化与保存后局部更新，避免覆盖编辑中的内容）；60 秒账号轮询在列表数据与签到忙碌状态均未变化时跳过整表重绘，避免打断键盘焦点与悬停，出错后清空渲染快照保证恢复重绘。
- **通知仅在最终结果推送**（`lib/scheduler.js`）：自动签到只在当天收工（全部签成/已签或重试次数用尽）时推送一次汇总，中间轮次失败留给下一次重试，避免同一问题一天收到多条相似推送。
- **钥匙串写入加固**（`lib/crypto.js`）：首次生成密钥改为临时文件 + rename 原子写入；已存在的钥匙串损坏或密钥长度异常时保留原文件不覆盖（避免丢旧密钥导致旧密文永久不可解），明确告警并暂退明文保存。
- **列表接口免解密与安全头**（`lib/accounts.js`、`lib/store.js`、`server.js`）：凭证脱敏文本 `credentialMasked` 随新增/更新凭证写入账号，`GET /api/accounts` 改用 `loadAccountsMeta()` 返回列表，旧账号缺失时按单账号补算；所有响应附加 `X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`X-Frame-Options: DENY`。
- **测试补齐与跨平台入口**：新增 `test/balance.test.js`、`test/crypto.test.js`、`test/notify.test.js`、`test/util.test.js`，加强 `scheduler.start()` 幂等断言（实际统计定时器创建/清理次数）并覆盖最终结果推送时机；`npm test` 改由 `scripts/run-tests.js` 逐个调用 `node --test`，不依赖 shell 通配符展开（修复 Windows cmd 下通配符不展开导致找不到测试文件的问题）。
- **验证**：`npm run check` 43 个文件通过；`npm test` 12 个套件 72 项全绿；文档同步更新 AGENTS.md / README.md / PROGRESS.md。

### Phase 1.6.6：性能、安全与整洁度优化（2026-12-30）

目标：按代码审查清单逐项优化，保持现有功能与 API 不变。

- **余额缓存不再被绕过**（`public/app.js` / `public/index.html`）：`refresh(force)` 默认复用后端 10 分钟缓存，只有工具栏「刷新」按钮传 `refresh(true)`；初始化、添加/删除/改凭证后的刷新不再各打一轮平台余额接口。同时给 `refresh()` 加进行中任务复用（并发去重），`checkinOne` 去掉重绘后对已脱离 DOM 旧按钮的冗余还原。
- **全请求 Host 校验**（`server.js`）：所有请求（含 GET 与静态资源）的 `Host` 必须是 `127.0.0.1` / `localhost` / `::1`，否则 403，封堵 DNS rebinding 借用恶意域名读取本机 API；原有写操作 `Origin` 同源校验保留。
- **存储层不再整包解密/重加密**（`lib/store.js`）：新增 `loadAccountsMeta()`（不含凭证、不解密）供调度判断、`getNextRun` 与手动全量筛选使用；`updateAccountResult` / `updateAccountBalance` / 新增的 `updateAccountBalances` 直接改原始账号文件，凭证密文原样保留（密文不漂移），残留明文仍在写盘时迁移为密文；`getAccount` 只解密命中的单个账号。
- **余额批量落盘**（`lib/balance.js`）：批量查询结果合并为一次 `updateAccountBalances` 写盘，不再逐账号重写 `accounts.json`。
- **调度器加固**（`lib/scheduler.js`）：`start()` 重复调用不叠加定时器；`maybeRunDaily` 加执行互斥（长任务期间轮询不重复进入）；状态写回改用 `store.updateState(patch)` 按字段合并，避免用开始前的旧状态整包覆盖。
- **设置逻辑抽取与测试**（新增 `lib/settings.js`、`lib/channels.js`）：`GET/POST /api/settings` 的视图组装与合并逻辑从路由移到 `lib/settings.js`（渠道定义独立为纯数据 `lib/channels.js`），新增 `test/settings.test.js` 覆盖 secret 留空保留、只改 `onlyFail` 不清空渠道、非法调度不写盘、公开视图不回显密钥。
- **通知密钥加密**（`lib/store.js`）：`settings.json` 里声明为 `secret` 的渠道字段（SENDKEY / Bark deviceKey / Telegram botToken 与 chatId）复用 `lib/crypto.js` 加密落盘（`enc:v1:`），读取自动解密；旧版明文配置兼容读取并在下次保存时迁移，Bark 自建地址等非 secret 字段保持明文。
- **公共工具抽取与动态语法检查**：`mapWithConcurrency` 抽到 `lib/util.js`（调度器与余额查询共用）；`npm run check` 改为 `scripts/check-syntax.js` 动态遍历 `server.js` 与 `lib/`、`public/`、`scripts/`、`test/` 下全部 JS，新增模块无需再维护文件列表。
- **死样式清理**（`public/app.css`）：删除已无引用的统计/记录板块规则（`.stats-*`、`.kpi-*`、`.legend-*`、`.history-item`、`.h-*`）与移动端对应规则，以及不再使用的 `--panel-soft` 变量；只读接口 `/api/stats`、`/api/history` 按约定保留。
- **验证**：`npm run check` 37 个文件通过；`npm test` 55 项全绿（新增元数据读取、密文不重加密、批量余额、设置合并与密钥加密、Host 校验、自动签到并发互斥等回归用例）。

### Phase 1.6：AI 编程平台适配器扩展（进行中）

目标：只围绕「个人 AI 编程 / 编辑器类」平台的每日签到领额度做扩展，保持项目定位单一。

- **定位纠偏**：确认项目只接 Trae、WorkBuddy 这类 AI 编程平台的每日签到领积分/额度；模型社区（魔搭 ModelScope）、聊天助手（智谱清言）、通用网站签到均不属于范围，已移除对应的临时适配器（`modelscope` / `astudio` / `custom`）。
- **新增 Qoder 适配器**（`lib/adapters/qoder.js`）：个人访问令牌（PAT）换短期 jobToken 后领取每日赠送积分；区分国内版 `openapi.qoder.com.cn` 与海外版 `openapi.qoder.sh`（凭证 `region`，默认国内版）；每日活动按 UTC+8 的 10:00 换轮，早于 10:00 返回「活动未开始」交给调度重试，重复领取（`replayed`）与 `claimStatus !== CLAIMABLE` 均按「今日已领」处理。
- **新增 ZCode 适配器**（`lib/adapters/zcode.js`）：`GET /api/v1/marketing/touch?seq=0` 读客户端横幅投放，递归提取 `claim_zcode_plan` 的 `plan_id` 后逐个 `POST /api/v1/zcode-plan/billing/claim`；业务码 1003 视为已领，3007 明确提示「需在 ZCode 客户端内领取（客户端安全校验）」，没有横幅时返回未完成以便重试。
- **新增 MiniMax Code 适配器**（`lib/adapters/minimax.js`）：`signin/status` + `signin/claim`，按客户端算法附加 `x-timestamp` / `x-signature`（`md5(时间戳 + 盐 + 请求体)`）；自行跟随 307 重定向以保留 `Authorization`；`status=3` 与 `claim_result=2` 均按今日已签处理。
- **本机读取通用化**：适配器新增可选 `readLocalCredential()`，新增通用路由 `POST /api/accounts/:platform/local`、`POST /api/accounts/:id/refresh-local`，前端「从本机读取/刷新」按钮改为 schema 驱动（Trae、ZCode 自动出现，不再写死 Trae 文案）；`scripts/decrypt-token.js` 的调用下沉到 `lib/local/trae.js`。
- **ZCode 本机读取**：新增 `lib/local/zcode.js`，解密 `~/.zcode/v2/credentials.json` 的 `zcodejwttoken`，兼容明文、`enc:v1`、`enc:v2:env` 与 `enc:v2:os`（Windows 经 CredReadW 读系统凭据管理器）；已在本机 ZCode 4.x 实测读取成功。
- **MiniMax 本机读取**：新增 `lib/local/minimax.js`，读 `~/.minimax/auth/<env>/<region>/mcode-public/auth.json` 的 `records`，取过期时间最晚的一条，并按目录推断国内站 / 国际站；只读 access token，不替客户端刷新（refresh token 一次性，动它会顶掉客户端登录）。
- **已知限制**：MiniMax 的 token 过期后仍需打开客户端刷新（服务端不代刷）；ZCode 的礼包领取若被客户端安全校验拦截，只能在 ZCode App 内完成。
- **Qoder 轮次单独判断**：适配器新增可选钩子 `dayStart(now)` 声明「当天」起点，`scheduler.needsCheckinToday` 对这类平台按本轮（UTC+8 10:00 → 次日 09:59）判断是否已签，不再套自然日。修复了次日 8:30 把上一轮的成功误判成「今天没签」、反复请求直到耗尽重试次数的问题。
- **测试**：`test/adapters.test.js` 用 mock fetch 覆盖三家平台的过期 / 已签 / 成功 / 异常分支，`test/local.test.js` 覆盖 ZCode 明文与 `enc:v1` 解密、MiniMax 记录挑选与过期兜底、缺失文件时的 400；`npm run check && npm test` 全绿（34 项）。

- **Windows 常驻运行**：新增 `scripts/service/start-hidden.vbs`（隐藏窗口启动、日志重定向到 `logs/service.log`）、`install.ps1`、`uninstall.ps1` 与 `npm run service:install` / `service:uninstall`。计划任务登录后触发、不限执行时长、异常退出一分钟内最多重启 3 次；卸载只删任务，不动 `data/`。
- **签到统计面板**：新增 `lib/stats.js`（`summarize` 纯函数 + `buildStats`）与 `GET /api/stats?days=7|30`，按日期 / 平台 / 账号统计次数、成功、失败与成功率；前端在账号列表下方新增统计卡片（成功率概览、每日趋势柱状、平台拆表），支持 7/30 天切换，随签到操作与 60 秒轮询自动刷新。统计口径只覆盖 `history.json` 实际保留的记录，不对缺失天数补算，因此不虚构成功率。

### Phase 1.6.2：账号余额展示（2026-12-30）

目标：账号列表直接展示各平台当前总余额，不改动签到链路与调度逻辑。

- **适配器钩子**：新增可选 `fetchBalance(credential)`，返回 `{ok, label, value, unit?, expired?, message}`；未实现的平台在列表里不显示余额。
- **Trae**：`POST /trae/api/v2/pay/ide_user_ent_usage`（body `{"require_usage":true,"req_source":1}`）→ `data.total_balance`；本机实测 200 且解析正确。签到接口的 `credits / extra_credits` 只是签到积分，不是账户总余额，两者已区分。
- **Qoder**：PAT 换 jobToken 后 `GET /api/v2/quota/usage` → `userQuota.remaining`（带 `unit`）。
- **ZCode**：`GET /api/v1/zcode-plan/billing/balance?app_version=4.2.0` → `data.balances[].remaining_units` 求和；本机账号无 Coding Plan，实测 200 且 `balances` 为空，按「无可用额度」提示而不是报错。
- **WorkBuddy**：在携带 cookie 的 Playwright 上下文 `POST /billing/meter/get-user-resource-summary`（无 `/v2` 前缀）→ `data.TotalCredits`；cookie 上下文逻辑抽成 `withCookieContext`，与签到共用。
- **MiniMax**：未找到余额接口，保持不支持（不编造字段）。
- **链路**：新增 `lib/balance.js` 与 `GET /api/balances`，查询结果写回 `account.lastBalance` 并由 `/api/accounts` 透出；前端卡片显示「总余额 1,245.94」，悬浮显示更新时间；60 秒轮询只读本地结果，仅在手动刷新与操作后主动查询，避免频繁请求平台。
- **测试**：新增 Trae 余额映射与 `/api/balances` 落库回归用例，`npm run check && npm test` 37 项全绿。

### Phase 1.6.3：性能、可观测性与安全加固（2026-12-30）

目标：在不改架构的前提下，按「性能 → 可观测性 → 安全」逐项优化，全部改动都有回归用例。

- **余额查询缓存与限流**（`lib/balance.js`）：结果缓存 10 分钟、单批并发上限 3，新增 `force` 参数；`GET /api/balances?force=1` 只在用户主动点「刷新」或改凭证后调用，60 秒轮询不再重复请求平台接口。改凭证（PUT / 本机刷新）会清空缓存，避免展示旧账号余额。
- **余额回归用例补齐**：Qoder（PAT 换 jobToken 后读 `quota/usage`）与 WorkBuddy（假浏览器上下文读 `TotalCredits`）此前只能用真实凭证手测，现用 mock 固化为单测；`lib/adapters/workbuddy.js` 改为引用 `require('../browser')` 模块对象，便于测试注入假浏览器。
- **单实例保护**（`lib/lock.js`）：启动时在 `DATA_DIR` 写 `.instance.lock`（pid + 启动时间），锁内进程仍存活则拒绝启动；残留锁（进程已退出）或损坏锁文件自动接管，正常退出/启动失败都会释放，避免两个进程各自补签、重复写历史。
- **历史上限 200 → 1000**（`lib/store.js` 导出 `HISTORY_LIMIT`，`lib/stats.js` 直接引用）：账号变多后 200 条撑不满 30 天窗口，30 天统计不再因裁剪而失真。
- **失败原因枚举**（`lib/checkin.js` 的 `reason`）：`expired / network / risk / needs_client / unknown`，适配器可显式声明（ZCode 客户端安全校验 → `needs_client`），其余由 `expired` 标记与文案关键字推导；贯通 `lastCheckin`、历史记录与前端提示（凭证过期 → 提示更新凭证，需客户端操作 → 提示去客户端）。
- **批量签到进度**：`scheduler` 维护 `progress`（running/total/done/items），新增 `GET /api/checkin/progress`；前端「全部签到」期间每 1.5 秒轮询，按钮显示「签到中 3/8」，结束后自动停止。
- **余额进历史与推送**：`scheduler.runOne` 把当前 `lastBalance` 快照写进历史条目；通知汇总末尾附各账号余额（直接读账号快照，不额外请求平台）。
- **统计口径拆分**（`lib/stats.js` + 前端）：`already`（今日已签到）单独计数，成功率 = 新签成功 / 总次数，避免补签把成功率虚高；图表新增「已签到」灰色段与图例说明。
- **可观测性**：新增 `GET /api/health`（ok / version / uptime / pid / schedulerEnabled）；`scripts/service/start-hidden.vbs` 启动前按 5MB 轮转 `logs/service.log` → `service.log.1`。
- **ZCode 余额单位分组**：按 `unit_type` 分组求和，多单位时取最大的分组作为主池并在 message 中列出全部单位，不再把不同单位直接相加。
- **凭证静态加密**（`lib/crypto.js` + `lib/store.js`）：`accounts.json` 的凭证字段以 AES-256-GCM 密文保存（`enc:v1:iv:tag:data`），密钥独立存放于 `%APPDATA%\auto-checkin-server\keystore.json`（设置 `DATA_DIR` 时落在该目录内，测试不污染真实用户目录）；旧明文凭证仍可读取，下次写入自动迁移；钥匙串不可用或解密失败时退化为原文并告警，绝不丢数据。**回退方式**：删除 `keystore.json` 前先备份 `data/accounts.json`，之后重新填写凭证即可。
- **前端可访问性与可用性**：弹层加 `role="dialog" aria-modal="true"` + 标题关联，打开自动聚焦首个输入、Tab 焦点在弹层内循环、关闭还原焦点；错误 toast 用 `role="alert"`；`esc()` 改为查表替换（不再每次创建 DOM）；移动端账号卡片三个按钮平分一行不再挤成两行。
- **测试**：`npm run check && npm test` 45 项全绿（新增余额 mock、失败原因、实例锁、统计口径、凭证加密迁移用例）。

### Phase 1.6.4：界面精简与账号改名入口（2026-12-30）

目标：页面聚焦「账号列表 + 系统设置」，并补上单独改备注名的入口。

- **移除两个板块**（`public/index.html` / `public/app.js`）：删除「签到统计」与「签到记录 · 最近 50 条」，同时移除 `statsHtml` / `loadStats` / `switchStatsDays` / `loadHistory` 及 `refresh()`、单账号签到、60 秒轮询里的调用；轮询现在只刷新账号列表与下次执行时间。
- **后端接口保留**：`GET /api/stats`、`GET /api/history`、`lib/stats.js` 与 `history.json` 写入均未改动——`history` 仍用于服务重启后的失败/过期标注兜底，签到与调度链路零影响。
- **账号改名入口**（`public/index.html` / `public/app.js` / `public/app.css`）：账号名旁新增行内「编辑」按钮与 `#renameModal` 弹层，只提交 `PUT /api/accounts/:id { name }`，不带 `credential` 因此不会覆盖凭证；名称未变时直接关闭不写盘，输入框支持回车提交，弹层沿用 `openModal/closeModal` 的焦点管理。改名放在名称旁而不是右侧操作区，避免移动端把四个按钮挤成两行。
- **签到状态标签**：账号名旁新增「今日已签到 / 今日未签到 / 签到失败」标签（绿 / 灰 / 红），失败态的悬浮提示带具体原因与下一步指引；`GET /api/accounts` 新增 `checkedToday`，服务端复用 `scheduler.needsCheckinToday` 判断，Qoder 这类按轮次换天的平台不会被自然日误判。原来的 `fail-badge` 被 `.status-badge` 三态样式取代。
- **验证**：`npm run check && npm test` 91 项全绿（`api.test.js` 增加未签到 `checkedToday: false`、签到后 `checkedToday: true` 断言）；文档同步更新 AGENTS.md / README.md / PROGRESS.md。

### Phase 1.6.5：仓库迁移与隐私清理（2026-12-30）

目标：消除提交历史里的个人邮箱与本地明文凭证两项隐私风险，并把远程迁到历史干净的公开仓库。

- **提交历史邮箱清理**：旧远程公开仓库中 6 个提交的作者/提交者邮箱为个人邮箱；用 `git filter-branch --env-filter` 把 `main` 上这 6 个提交统一改写为 GitHub noreply 作者地址（代码树不变），清理 reflog 并 `git gc --prune=now` 清除旧对象；本仓库级 `user.name` / `user.email` 固定为仓库展示名与 noreply 地址，不受全局配置影响。
- **远程仓库迁移**：强推后 GitHub 仍能通过旧提交 SHA 的 `.patch` 取到旧邮箱，因此删除旧仓库，新建公开仓库并推送清理后的 `main`，旧仓库地址与旧提交均返回 404。
- **本地凭证加密迁移**：通过 `store.updateAccount` 把 `data/accounts.json` 中全部账号的凭证字段迁移为 `enc:v1` 密文，首次生成 `%APPDATA%\auto-checkin-server\keystore.json`；逐字段解密回读指纹与迁移前一致，明文备份已删除。
- **文档同步**：AGENTS.md 6.2 改为「允许公开但须保持历史干净、作者邮箱使用 noreply」；README / PROGRESS 同步仓库信息与隐私说明，README API 摘要补齐本机读取与扫码状态/取消接口。
- **验证**：`npm run check && npm test` 46 项全绿；本地所有引用与 reflog 中个人邮箱均为 0 次。

### Phase 1.6.1：正确性与界面精修（2026-12-15）

目标：修掉并发重复签到、设置误清空等正确性问题，并在不改架构的前提下打磨账号卡片、确认弹层与统计可读性。

- **单账号签到并发去重**（`lib/scheduler.js`）：新增账号级 `accountInFlight`，`runOne` 对同一账号并发调用复用同一 Promise；手动单账号签到与「全部签到」同时命中同一账号时不再重复请求平台、不再重复写历史。
- **设置局部更新不误清渠道**（`server.js`）：`POST /api/settings` 仅在提交 `channels` 时重建渠道配置，未提交 `onlyFail` 时沿用原值；只改「仅失败推送」不会再清空 Bark 地址等非 secret 字段。
- **过期标注兜底**（`lib/accounts.js`）：历史兜底的 `lastCheckin` 补齐 `expired`，服务重启后过期账号仍显示「凭证过期」而非笼统的「签到失败」。
- **前端签到状态不被轮询重置**（`public/app.js`）：新增 `checkinBusy` 集合，60 秒轮询重绘时保持按钮禁用与「签到中...」，避免重复触发；签到结束统一重绘。
- **界面精修**：账号卡片副信息改为「上次签到 时间 · 结果」，凭证长度收进悬浮提示；删除改用自定义确认弹层（替代原生 `confirm`）；弹层支持 ESC 与点击遮罩关闭（扫码会话同步取消）；toast 增加 `aria-live`；统计卡片补成功/失败图例与说明，空状态在卡片内不再叠加虚线框；工具栏新增「刷新」与「最后更新 时:分:秒」；移动端微调统计间距与更新时间换行。
- **测试**：新增「同一账号并发 `runOne` 只请求一次且只写一条历史」与「只提交 `onlyFail` 保留渠道配置」回归用例，`npm run check && npm test` 35 项全绿；隔离实例浏览器回归 4 项全部 PASS。

### Phase 1.5.1：调度一致性、绑定会话治理与模块拆分（2026-12-15）

目标：修复调度展示与实际执行不一致、手动全量结果残缺、扫码取消无效等正确性问题，并把超长文件拆到可维护规模。

- **调度状态与执行对齐**：`scheduler.getNextRun()` 改为以待签账号实际状态判断，当天收工后新增账号不再出现「显示明天、实际马上补签」的矛盾。
- **手动全量结果完整**：新增 `scheduler.runAllAccounts()`，自动任务进行中时先等待再补签剩余账号，并把当天已签成账号补进结果，前端统计不再遗漏。
- **签到落库统一**：新增 `scheduler.runOne(account)`，单账号签到与批量签到共用同一套写历史/`lastCheckin` 逻辑，删除 `server.js` 中的重复实现。
- **扫码绑定可取消**：新增 `POST /api/bind/workbuddy/cancel/:sessionId`，关闭浏览器上下文并终止轮询；前端关闭/返回弹层时自动取消。同时绑定上限 2 个会话，重绑时若登录态与其他账号重复会明确报错而不是静默失败。
- **模块拆分**：新增 `lib/accounts.js`（凭证脱敏/校验、判重新增与更新、本机登录态读取）与 `lib/bind/workbuddy.js`（扫码绑定流程），`server.js` 从 695 行降到约 457 行；前端拆为 `app.js` / `bind.js` / `settings.js`，均低于 500 行。
- **体验与清理**：账号列表每 60 秒（页面可见时）自动刷新；平台标签按 id 哈希分配中性色板，新增平台不再复用 Trae 配色；凭证脱敏改为只显示长度；修正编辑弹层二维码未重置的问题；删除 `maybeRunDaily` 的无调用方参数；`decrypt-token.js` 文案改为本机服务口径。
- **测试补充**：新增 `getNextRun` 待签回归、`runOne`、`runAllAccounts` 合并、Trae 适配器响应映射（mock fetch）、单账号签到 API 与取消绑定 404 等用例。

---

### Phase 1.5：凭证原地更新、可配置调度、前端拆分与自动化测试（2026-12-15）

目标：解决日常运维核心痛点（凭证过期需删号重加、签到时间写死），完成前端模块化拆分，并建立零依赖自动化回归测试体系。

- **账号凭证原地更新与重绑**：
  - `lib/store.js` 新增 `getAccount(id)`、`updateAccount(id, patch)`（保留原 `id`/`createdAt`，更新凭证时自动清除旧失败标注），并增加 JSON 类型校验与动态 `getDataDir()`。
  - `server.js` 新增 `PUT /api/accounts/:id`（改名/更新凭证、冲突返回 409）、`POST /api/accounts/:id/refresh-trae`（Trae 一键从本机刷新覆盖）以及 `POST /api/bind/workbuddy/start` 支持 `accountId` 重绑已有账号；凭证脱敏升级为按适配器 schema 通用展示。
- **定时调度网页可配置并实时生效**：
  - `lib/scheduler.js` 新增 `getScheduleConfig`、`normalizeSchedule`、`validateScheduleInput`，从 `settings.json` 动态读取 `enabled`、`hour`、`minute`、`retryIntervalMinutes`、`maxAttempts`，修改即生效无需重启。
  - `GET/POST /api/settings` 支持独立或联合保存通知与调度配置，`GET /api/status` 同步返回当前生效调度摘要。
  - `server.js` 重构为 `createApp()` / `startServer()` 工厂模式，支持测试以 `port: 0` 与 `enableScheduler: false` 隔离启动。
- **前端模块化拆分与体验增强**：
  - 将原单文件 `public/index.html` 拆分为零构建三文件：`public/index.html` + `public/app.css` + `public/app.js`。
  - 账号卡片新增「更新凭证」按钮与通用编辑弹层（支持改备注、Trae 一键本机刷新、WorkBuddy 重新扫码更新或手动填新凭证），凭证过期时展示「凭证过期」标签。
  - 新增「定时调度」设置卡片并与「自动签到推送」并排展示；页头副标题与状态徽标随调度设置动态更新；修复 `toast()` 连续提示被前一次定时器提前隐藏的问题。
- **自动化回归测试套件**：
  - 新增 `test/store.test.js`、`test/adapters.test.js`、`test/scheduler.test.js`、`test/api.test.js`（基于 Node 内置 `node:test` + `node:assert/strict`，零新增依赖）。
  - `package.json` 新增 `npm test` 与 `npm run check`。

**验证结果**：
- `npm run check` 全量 11 个 JS 文件语法检查通过。
- `npm test` 4 个测试套件共 **14 项测试全部通过**（约 670ms，完全使用临时 `DATA_DIR`，未触碰真实 `data/`）。

---

### Phase 1：平台适配器插件化与通知推送（2026-12-15）

目标：解耦平台硬编码，实现“新增一个平台 = 新增一个适配器文件，前端零改动”，并补齐自动签到结果推送。

- **浏览器实例抽离**：新增 `lib/browser.js`，统一 `launchBrowser`、共享浏览器懒加载与 10 分钟空闲回收。
- **平台适配器架构**：新增 `lib/adapters/index.js` 注册表，拆分 `trae.js` 与 `workbuddy.js`，`lib/checkin.js` 精简为分发器。
- **通知推送系统**：新增 `lib/notify.js`（Server酱 / Bark / Telegram，支持仅失败推送与测试发送）；`store.js` 新增 `settings.json` 读写与 `DATA_DIR` 覆盖；调度器自动签到后异步推送结果汇总。
- **API 与前端升级**：新增 `/api/platforms`、通用 `POST /api/accounts`、`/api/settings`、`/api/notify/test`；前端改为 schema 驱动渲染添加账号弹窗与通知设置区。

---

### Phase 0：稳定性、调度精度与性能优化（2026-12-15）

目标：修复生产隐患，消除单点故障与无效重试，降低多账号签到耗时。

- **存储可靠性**：`readJsonSafe` 防坏文件崩溃 + `writeJsonAtomic` 原子替换。
- **网络与进程健壮性**：Trae / WorkBuddy 请求增加 20 秒超时；Express 4 异步路由 `wrap` 包装 + 统一错误中间件；优雅退出清理 Chromium。
- **调度器重构**：按账号 `lastCheckin` 精准重试、并发上限 3、`inFlight` 防重入、准确计算重试窗口与下次执行时间。
- **安全与一致性**：写操作本机同源 `Origin` 校验（防 localhost CSRF）；手动单账号签到补写历史并引入 `accountId` 精确匹配；`package.json` 声明 `node >=18`。

---

## 3. 当前已知限制与技术债

1. **敏感数据加密范围**：`data/accounts.json` 的账号凭证与 `data/settings.json` 中的通知密钥均以 AES-256-GCM 静态加密（密钥在用户目录的 `keystore.json`），但整体仍只适用于本机个人可信环境，公网部署前还需补访问鉴权与 HTTPS。钥匙串文件丢失后旧凭证/通知密钥不可恢复，改动前请先备份 `data/accounts.json`。
2. **版本控制**：远程 `origin` 为公开仓库，提交历史已清理个人邮箱并统一使用 GitHub noreply 作者地址；提交前按 [AGENTS.md](./AGENTS.md) 6.1 / 6.2 复核忽略规则，确保 `data/`、`logs/`、`.env*`、本机客户端凭据与截图不会进入仓库，新提交保持 noreply 作者邮箱。
3. **无头扫码流程依赖页面 DOM**：WorkBuddy 扫码绑定依赖目标登录页按钮与二维码结构，若目标站点改版需同步调整 `lib/bind/workbuddy.js` 中的选择器；绑定会话保存在内存中，服务重启后需重新发起。

---

## 4. 后续待办规划（Backlog）

### P1（推荐下一步）
- [x] **初始化 Git 仓库与版本基线**：已建立仓库并推送远程（现为公开仓库，历史已清理个人邮箱），`.gitignore` 覆盖 `data/`、`logs/`、`.env*`、`.trae/`、`keystore.json` 与 `.instance.lock`。
- [ ] **真实签到冒烟验证**：用 ZCode / MiniMax 本机读取各添加一个账号并手动签到一次，确认横幅投放、签到表解析与过期提示符合预期。

### P2（能力扩展）
- [ ] **多渠道通知扩展**：按需增加飞书 / 钉钉 / 企业微信 Webhook、Webhook 自定义模板。
- [x] **签到统计面板**：按账号/平台统计近 7/30 天签到成功率与每日趋势（历史未记录积分数值，故不做积分变化曲线）。*Phase 1.6.4 起前端不再展示，`GET /api/stats` 与 `lib/stats.js` 保留为只读接口。*
- [ ] **账号独立计划**：支持单个账号自定义签到时间或临时禁用（不参与批量自动签到）。
- [x] **通知密钥加密**：`settings.json` 中的 SENDKEY / deviceKey / botToken 复用 `lib/crypto.js` 加密（Phase 1.6.6 完成）。
- [x] **清理无引用的统计/记录样式**：`public/app.css` 中 `.stats-*` 与 `.history-item` 等规则已删除（Phase 1.6.6 完成）。

### P3（部署与远期可选）
- [x] **本机常驻运行方案（Windows 计划任务）**：登录自启、隐藏窗口、崩溃自动重启，日志落 `logs/service.log`；PM2 / Docker 方案暂不需要。
- [ ] **公网个人自用部署指南**：Caddy 反代 + 访问鉴权 + HTTPS。
- [ ] **多用户平台化（Phase 2，按需评估）**：用户认证、SQLite 多租户、凭证加密、全局浏览器任务队列限流。
