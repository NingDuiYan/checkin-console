# Aggregated AI Check-in

个人多平台 AI 编辑器「每日签到领额度」聚合服务：本地运行、单页 Web 管理，一个页面管住所有账号的自动签到、历史与余额。

## 功能

- **自动签到**：每天按网页配置的时刻执行，修改后实时生效；服务启动后会补签当天，错过时刻或电脑休眠恢复后也能补上。
- **精准重试**：按账号自身签到状态判断是否仍需补签，只重试失败账号；Qoder 这类按「10:00 换轮」的平台按轮次起点判断，不套自然日。
- **账号余额**：账号列表直接展示当前总余额（Trae / Qoder / ZCode / WorkBuddy），悬浮可看更新时间。
- **账号管理**：凭证原地更新（改备注、换 token、重新扫码），支持从本机客户端一键读取登录态。
- **记录与统计**：最近 200 条签到历史、近 7 / 30 天成功率与每日趋势、按平台拆分。
- **结果推送**：Server酱 / Bark / Telegram，可选仅失败时推送。
- **常驻运行**：Windows 计划任务登录自启、隐藏窗口、异常自动重启。

## 支持平台

| 平台 | 凭证获取方式 | 每日签到 | 余额展示 |
|---|---|---|---|
| Trae | 本机一键读取 token 与 deviceId | 签到积分 | 账户总余额 |
| WorkBuddy（CodeBuddy） | 扫码绑定 cookie | 每日签到 | 总积分 |
| Qoder | 个人访问令牌（PAT） | 每日赠送积分（UTC+8 10:00 换轮） | 剩余额度 |
| ZCode（智谱 GLM Coding） | 本机读取客户端会话 token | 每日礼包 | 剩余额度 |
| MiniMax Code | 本机读取 / 手动填 access token | 每日签到积分 | 暂不支持 |

> 项目只接「个人 AI 编程 / 编辑器类」平台的签到，模型社区、聊天助手等通用网站签到不在范围内。

## 快速开始

要求 Node.js >= 18（用到原生 `fetch`、`AbortSignal.timeout`、`node:test`）。

```bash
npm install
npm start
```

打开 <http://127.0.0.1:3000>，点「添加账号」选择平台：支持本机读取的平台可直接读取登录态，WorkBuddy 用微信扫码绑定，其余平台手动粘贴凭证。

> 需要浏览器上下文的平台（WorkBuddy 签到/余额）会优先使用本机 Chrome / Edge；都没有时先执行 `npx playwright install chromium`。

## 配置

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `3000` | 监听端口 |
| `HOST` | `127.0.0.1` | 监听地址（不建议改为 0.0.0.0） |
| `DATA_DIR` | `./data` | 数据目录，测试与调试时建议指向临时目录 |

签到时刻、重试间隔、单日最大次数、通知渠道均在网页「系统设置」中修改，保存后立即生效，无需重启。

运行时数据全部位于 `data/`（已加入 `.gitignore`）：

- `accounts.json`：账号与凭证、最近签到结果、最近余额
- `history.json`：最近 200 条签到历史
- `state.json`：调度状态
- `settings.json`：调度参数与通知配置

## 常用命令

```bash
npm start            # 启动服务
npm run check        # 全量语法检查（后端 + 前端 + 脚本）
npm test             # 自动化测试（隔离临时 DATA_DIR，不触碰真实 data/）
npm run extract:trae # 手动提取本机 Trae 登录态
npm run service:install    # 注册 Windows 计划任务，登录自启 + 隐藏窗口
npm run service:uninstall  # 卸载计划任务（不删 data/ 与 logs/）
```

隔离环境调试：

```bash
# PowerShell
$env:PORT=3999; $env:DATA_DIR="$env:TEMP\checkin-dev"; node server.js
```

## 目录结构（简版）

```text
server.js              # Express 应用工厂与 API 路由
lib/
  adapters/            # 平台适配器（签到 + 余额），新增平台只需加一个文件
  local/               # 从本机客户端读取登录态
  scheduler.js         # 每分钟轮询调度、精准重试、并发控制
  balance.js           # 余额批量查询
  store.js             # data/ 下 JSON 原子读写
  notify.js            # 通知推送
  stats.js             # 签到统计
public/                # 零构建前端（index.html + app.css + 3 个 js）
test/                  # node:test 自动化测试
data/                  # 运行时数据（禁止提交或外传）
```

## API 摘要

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/status` | 调度状态与下次执行时间 |
| GET | `/api/platforms` | 平台列表与凭证字段 schema |
| GET/POST | `/api/accounts` | 账号列表 / 添加账号 |
| PUT/DELETE | `/api/accounts/:id` | 更新账号 / 删除账号 |
| POST | `/api/accounts/:id/checkin` | 单账号签到 |
| POST | `/api/checkin/all` | 全部账号签到 |
| GET | `/api/balances` | 查询各账号余额 |
| GET | `/api/history` | 最近 50 条签到历史 |
| GET | `/api/stats?days=7\|30` | 签到统计 |
| GET/POST | `/api/settings` | 读取 / 保存调度与通知设置 |
| POST | `/api/notify/test` | 发送测试通知 |
| POST | `/api/bind/workbuddy/start` | 发起 WorkBuddy 扫码绑定 |

完整说明见 [AGENTS.md](./AGENTS.md)。

## 安全与隐私

- 服务默认只监听 `127.0.0.1`，所有写请求校验 `Origin` 必须与本机同源（防 localhost CSRF）。
- 凭证以明文存放在 `data/`，仅适用于本机个人可信环境；如需公网部署，必须先做鉴权与凭证加密。
- **禁止提交、上传、截图或外发 `data/`、`logs/`、`.env*`、`.trae/` 下的任何内容**；远程仓库请保持 Private，误提交需立即轮换凭证并清理历史，详见 [AGENTS.md](./AGENTS.md) 6.1 / 6.2。
- 平台内部接口随时可能改版，失效时优先修改对应适配器文件。

## 相关文档

- [AGENTS.md](./AGENTS.md)：架构、设计约定、安全红线与开发规范
- [PROGRESS.md](./PROGRESS.md)：演进路线、已完成里程碑与待办
