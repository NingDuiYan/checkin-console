#!/usr/bin/env node
/**
 * 数据存储:账号列表、签到历史、调度状态与应用设置的 JSON 文件读写
 * 账号凭证明文保存在 data/ 下,仅限本机使用,已加入 .gitignore
 *
 * 写入统一走「临时文件 + rename」原子替换,进程中途被杀不会留下半截 JSON;
 * 所有读写均为同步操作,单线程下天然不会互相覆盖,无需加锁。
 *
 * 账号文件里的凭证以密文落盘:只有真正需要凭证的场景才解密(loadAccounts/getAccount),
 * 更新签到结果/余额等只改元数据的操作直接操作原始密文,不整包解密再重新加密。
 */
'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const { encryptCredential, decryptCredential, encryptValue, decryptValue } = require('./crypto')
const { CHANNEL_DEFS } = require('./channels')

// 历史记录最多保留条数:账号变多后 200 条撑不满 30 天统计,这里放宽到 1000 条
const HISTORY_LIMIT = 1000

/**
 * 获取数据目录:支持通过环境变量 DATA_DIR 覆盖(便于隔离测试/自定义存放位置)
 * @returns {string}
 */
function getDataDir() {
  return process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.join(__dirname, '..', 'data')
}

function dataFile(name) {
  return path.join(getDataDir(), name)
}

/** 确保数据目录存在 */
function ensureDataDir() {
  const dir = getDataDir()
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
}

/**
 * 读取 JSON 文件,不存在、内容损坏或类型不符时返回兜底值
 * @param {string} name 文件名
 * @param {*} fallback 兜底值
 * @param {(val: *) => boolean} [validate] 类型校验
 * @returns {*}
 */
function readJsonSafe(name, fallback, validate) {
  ensureDataDir()
  const file = dataFile(name)
  if (!fs.existsSync(file)) return fallback
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (validate && !validate(parsed)) return fallback
    return parsed
  } catch {
    // 一个坏文件不该拖垮整个服务,按兜底数据处理
    return fallback
  }
}

/**
 * 原子写入 JSON:先写临时文件再 rename,避免写入中途崩溃产生半截文件
 * @param {string} name 文件名
 * @param {*} data
 */
function writeJsonAtomic(name, data) {
  ensureDataDir()
  const file = dataFile(name)
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, file)
  // 写入后让解析缓存立即失效,后续读取拿到最新内容
  jsonCache.delete(file)
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

// 解析结果缓存(按文件绝对路径隔离):/api/status 等 60 秒轮询会反复读 state/settings/账号元数据,
// mtime+size 未变化时复用已解析 JSON,避免重复整文件解析
const jsonCache = new Map()

/**
 * 读取 JSON 并缓存解析结果(返回缓存对象,调用方不得原地修改)
 * @param {string} name
 * @param {*} fallback
 * @param {(val: *) => boolean} [validate]
 * @returns {*}
 */
function readJsonCached(name, fallback, validate) {
  ensureDataDir()
  const file = dataFile(name)
  let stat
  try {
    stat = fs.statSync(file)
  } catch {
    jsonCache.delete(file)
    return fallback
  }
  const hit = jsonCache.get(file)
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) {
    return hit.value
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (validate && !validate(parsed)) {
      jsonCache.delete(file)
      return fallback
    }
    jsonCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, value: parsed })
    return parsed
  } catch {
    jsonCache.delete(file)
    return fallback
  }
}

/**
 * 读取账号原始列表(凭证保持磁盘上的密文/明文原样,不解密)
 * @returns {Array}
 */
function readRawAccounts() {
  return readJsonSafe('accounts.json', [], Array.isArray)
}

/**
 * 写回账号原始列表:已加密凭证原样保留(不重新加密,密文不漂移),
 * 残留的明文凭证字段顺手加密,实现旧数据渐进迁移
 * @param {Array} list
 */
function writeRawAccounts(list) {
  writeJsonAtomic('accounts.json', list.map((item) => ({
    ...item,
    credential: encryptCredential(item?.credential),
  })))
}

/**
 * 读取全部账号(凭证字段自动解密;旧版明文账号原样返回,下次写入时迁移为密文)
 * @returns {Array<{id: string, platform: string, name: string, credential: object, createdAt: string}>}
 */
function loadAccounts() {
  return readRawAccounts().map((item) => ({
    ...item,
    credential: decryptCredential(item?.credential),
  }))
}

/**
 * 读取账号元数据(不含凭证、不解密)
 * 仅用于判断是否需要签到、展示下次执行等不需要凭证的场景,避免无谓的全量解密
 * @returns {Array<{id: string, platform: string, name: string, lastCheckin?: object, lastBalance?: object}>}
 */
function loadAccountsMeta() {
  return readJsonCached('accounts.json', [], Array.isArray).map((item) => {
    const { credential, ...meta } = item
    return meta
  })
}

/**
 * 按 id 查找单个账号(只解密命中的那一个账号)
 * @param {string} id
 * @returns {object|null}
 */
function getAccount(id) {
  const raw = readRawAccounts().find((a) => a.id === id)
  if (!raw) return null
  return { ...raw, credential: decryptCredential(raw.credential) }
}

/**
 * 追加账号
 * @param {{platform: string, name: string, credential: object}} input
 * @returns {object} 新增的账号(含生成的 id)
 */
function addAccount(input) {
  const accounts = readRawAccounts()
  const account = {
    id: crypto.randomUUID(),
    platform: input.platform,
    name: input.name || `${input.platform}-${new Date().toISOString().slice(0, 10)}`,
    credential: input.credential,
    createdAt: new Date().toISOString(),
  }
  if (typeof input.credentialMasked === 'string' && input.credentialMasked) {
    account.credentialMasked = input.credentialMasked
  }
  accounts.push(account)
  // writeRawAccounts 写盘时会复制并加密,返回对象保持明文凭证
  writeRawAccounts(accounts)
  return account
}

/**
 * 更新账号备注名或凭证(保留原 id 与 createdAt)
 * 更新凭证时若旧状态为失败,清除旧的失败标注,避免界面继续误报过期
 * @param {string} id 账号 ID
 * @param {{name?: string, credential?: object}} patch
 * @returns {object|null} 更新后的账号,不存在返回 null
 */
function updateAccount(id, patch) {
  const accounts = readRawAccounts()
  const target = accounts.find((a) => a.id === id)
  if (!target) return null

  if (typeof patch.name === 'string' && patch.name.trim()) {
    target.name = patch.name.trim()
  }
  if (patch.credential && isPlainObject(patch.credential)) {
    target.credential = patch.credential
    if (target.lastCheckin && target.lastCheckin.ok === false) {
      delete target.lastCheckin
    }
  }
  if (typeof patch.credentialMasked === 'string' && patch.credentialMasked) {
    target.credentialMasked = patch.credentialMasked
  }
  target.updatedAt = new Date().toISOString()
  writeRawAccounts(accounts)
  return { ...target, credential: decryptCredential(target.credential) }
}

/**
 * 归一化余额结构,避免适配器返回脏数据写进账号文件
 * @param {{label?: string, value?: number, unit?: string}} balance
 * @returns {{label: string, value: number, unit: string, time: string}}
 */
function normalizeBalance(balance) {
  return {
    label: String(balance?.label || '余额'),
    value: Number(balance?.value) || 0,
    unit: String(balance?.unit || ''),
    time: new Date().toISOString(),
  }
}

/**
 * 记录账号最近一次签到结果(用于账号卡片上的失败标注)
 * 只改 lastCheckin 字段,凭证密文原样保留不重新加密
 * @param {string} id 账号 ID
 * @param {{ok: boolean, already?: boolean, expired?: boolean, reason?: string, message: string}} result 签到结果
 */
function updateAccountResult(id, result) {
  const accounts = readRawAccounts()
  const target = accounts.find((a) => a.id === id)
  if (!target) return
  target.lastCheckin = {
    ok: result.ok === true,
    already: result.already === true,
    expired: result.expired === true,
    // 失败原因枚举:前端据此给出「更新凭证 / 去客户端操作」等具体指引
    reason: result.reason || '',
    message: result.message || '',
    time: new Date().toISOString(),
  }
  writeRawAccounts(accounts)
}

/**
 * 单独更新账号积分余额(供 /api/balances 主动查询使用)
 * @param {string} id 账号 ID
 * @param {{label?: string, value?: number, unit?: string}} balance
 */
function updateAccountBalance(id, balance) {
  updateAccountBalances({ [id]: balance })
}

/**
 * 批量更新多个账号的余额:一次读盘、一次写盘
 * 批量查询余额时逐账号落盘会反复读改整个 accounts.json,这里合并成单次写入
 * @param {Record<string, {label?: string, value?: number, unit?: string}>} balances 账号 ID → 余额
 */
function updateAccountBalances(balances) {
  if (!balances || typeof balances !== 'object') return
  const ids = Object.keys(balances)
  if (!ids.length) return
  const accounts = readRawAccounts()
  const byId = new Map(accounts.map((a) => [a.id, a]))
  let changed = false
  for (const id of ids) {
    const target = byId.get(id)
    if (!target) continue
    target.lastBalance = normalizeBalance(balances[id])
    changed = true
  }
  if (changed) writeRawAccounts(accounts)
}

/**
 * 按 id 删除账号
 * @param {string} id
 * @returns {boolean} 是否删除成功
 */
function removeAccount(id) {
  const accounts = readRawAccounts()
  const next = accounts.filter((a) => a.id !== id)
  if (next.length === accounts.length) return false
  writeRawAccounts(next)
  return true
}

/**
 * 追加签到历史(自动裁剪到 HISTORY_LIMIT)
 * @param {{accountId?: string, accountName: string, platform: string, ok: boolean, message: string}} entry
 */
function appendHistory(entry) {
  const list = readJsonSafe('history.json', [], Array.isArray)
  list.unshift({ ...entry, time: new Date().toISOString() })
  writeJsonAtomic('history.json', list.slice(0, HISTORY_LIMIT))
}

/**
 * 读取签到历史
 * @param {number} [limit=50] 返回条数
 * @returns {Array}
 */
function loadHistory(limit = 50) {
  return readJsonSafe('history.json', [], Array.isArray).slice(0, limit)
}

/**
 * 读取调度状态(最近自动签到日期、重试次数等)
 * @returns {object} 状态对象,无文件时返回空对象
 */
function loadState() {
  const state = readJsonCached('state.json', {}, isPlainObject)
  // 浅拷贝返回,避免调用方修改污染缓存
  return { ...state }
}

/**
 * 保存调度状态
 * @param {object} state
 */
function saveState(state) {
  writeJsonAtomic('state.json', state)
}

/**
 * 按字段合并更新调度状态:读最新状态再覆盖指定字段
 * 避免长任务结束后用开始前加载的旧对象整包写回,覆盖掉期间的其他字段更新
 * @param {object} patch 需要更新的字段
 * @returns {object} 合并后的状态
 */
function updateState(patch) {
  const next = { ...loadState(), ...(isPlainObject(patch) ? patch : {}) }
  writeJsonAtomic('state.json', next)
  return next
}

/**
 * 对设置里的通知 secret 字段做统一变换(加密/解密)
 * 只处理渠道定义中标记为 secret 的字段,地址等非敏感字段保持明文
 * @param {object} settings
 * @param {(value: string) => string} transform
 * @returns {object}
 */
function mapNotifySecrets(settings, transform) {
  const channels = settings?.notify?.channels
  if (!channels || typeof channels !== 'object') return settings
  const nextChannels = {}
  for (const [id, cfg] of Object.entries(channels)) {
    if (!cfg || typeof cfg !== 'object') {
      nextChannels[id] = cfg
      continue
    }
    const def = CHANNEL_DEFS.find((d) => d.id === id)
    if (!def) {
      nextChannels[id] = cfg
      continue
    }
    const nextCfg = { ...cfg }
    for (const f of def.fields) {
      if (f.secret !== true) continue
      const value = nextCfg[f.key]
      if (typeof value === 'string' && value !== '') nextCfg[f.key] = transform(value)
    }
    nextChannels[id] = nextCfg
  }
  return { ...settings, notify: { ...settings.notify, channels: nextChannels } }
}

/**
 * 读取应用设置(通知渠道与调度配置等)
 * 通知 secret 字段自动解密;旧版明文配置原样返回,下次保存时迁移为密文
 * @returns {object} 无文件时返回空对象
 */
function loadSettings() {
  const raw = readJsonCached('settings.json', {}, isPlainObject)
  return { ...mapNotifySecrets(raw, decryptValue) }
}

/**
 * 保存应用设置(通知 secret 字段统一加密后落盘)
 * @param {object} settings
 */
function saveSettings(settings) {
  writeJsonAtomic('settings.json', mapNotifySecrets(settings, encryptValue))
}

module.exports = {
  HISTORY_LIMIT,
  getDataDir,
  loadAccounts,
  loadAccountsMeta,
  getAccount,
  addAccount,
  updateAccount,
  removeAccount,
  updateAccountResult,
  updateAccountBalance,
  updateAccountBalances,
  appendHistory,
  loadHistory,
  loadState,
  saveState,
  updateState,
  loadSettings,
  saveSettings,
}
