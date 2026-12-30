#!/usr/bin/env node
/**
 * 积分余额:批量查询支持 fetchBalance 的账号,并把结果写回账号文件
 *
 * 只有实现了 fetchBalance 的平台才会被查询,未实现的平台在账号列表不展示余额,
 * 这样新增平台时不需要改这里的逻辑。
 *
 * 余额接口是「只读展示」数据,不值得每次刷新页面都打一轮:
 * 结果缓存 10 分钟,页面轮询直接复用缓存,只有用户主动刷新(force)才重新请求。
 */
'use strict'

const store = require('./store')
const adapters = require('./adapters')
const { mapWithConcurrency } = require('./util')

// 缓存有效期:余额变化慢,10 分钟内复用结果足够
const CACHE_TTL_MS = 10 * 60 * 1000

// 单次批量查询的并发上限,避免多账号同时打接口被平台限流
const QUERY_CONCURRENCY = 3

/** accountId -> {at: number, result: {ok: boolean, error?: string}} */
const cache = new Map()

// 进行中的批量查询任务与它是否 force,用于并发去重
let inFlight = null
let inFlightForce = false

/**
 * 查询单个账号余额
 * @param {object} account
 * @returns {Promise<{ok: boolean, balance?: object, error?: string}|null>} 平台不支持时返回 null
 */
async function queryOne(account) {
  const adapter = adapters.getAdapter(account.platform)
  if (!adapter || typeof adapter.fetchBalance !== 'function') return null
  try {
    const res = await adapter.fetchBalance(account.credential)
    if (!res || res.ok !== true) {
      return { ok: false, error: res?.message || '查询余额失败' }
    }
    return { ok: true, balance: { label: res.label, value: res.value, unit: res.unit } }
  } catch (e) {
    // 单个账号查询失败不能影响其它账号
    return { ok: false, error: e.message }
  }
}

/**
 * 查询全部支持余额的账号
 * 支持 10 分钟缓存:未过期且未指定 force 时直接返回上次结果,不再请求平台;
 * 失败项只回传错误文案,不覆盖账号里已有的余额
 * 并发去重:进行中的查询被复用;非 force 请求复用任何进行中查询,force 请求只有在
 * 进行中的也是 force 时才复用,否则等它结束后再强制拉一次(避免快速重复点击打重复请求)
 * @param {{force?: boolean}} [options] force=true 时忽略缓存强制刷新
 * @returns {Promise<Record<string, {ok: boolean, error?: string}>>}
 */
function queryBalances(options = {}) {
  const force = options.force === true
  if (inFlight) {
    if (!force || inFlightForce) return inFlight
    return inFlight.then(() => queryBalances({ force: true }))
  }
  inFlightForce = force
  const task = doQueryBalances(force).finally(() => {
    if (inFlight === task) {
      inFlight = null
      inFlightForce = false
    }
  })
  inFlight = task
  return task
}

/**
 * @param {boolean} force
 * @returns {Promise<Record<string, {ok: boolean, error?: string}>>}
 */
async function doQueryBalances(force) {
  const targets = store.loadAccounts().filter((a) => {
    const adapter = adapters.getAdapter(a.platform)
    return Boolean(adapter && typeof adapter.fetchBalance === 'function')
  })

  const map = {}
  const now = Date.now()
  const stale = []
  targets.forEach((a) => {
    const hit = force ? null : cache.get(a.id)
    if (hit && now - hit.at < CACHE_TTL_MS) {
      map[a.id] = hit.result
    } else {
      stale.push(a)
    }
  })

  if (stale.length) {
    const results = await mapWithConcurrency(stale, QUERY_CONCURRENCY, (a) => queryOne(a))
    // 成功的余额合并成一次写盘,避免多账号逐个重写 accounts.json
    const updates = {}
    stale.forEach((a, index) => {
      const result = results[index]
      if (!result) return
      if (result.ok && result.balance) updates[a.id] = result.balance
      const publicResult = result.ok ? { ok: true } : { ok: false, error: result.error }
      map[a.id] = publicResult
      cache.set(a.id, { at: Date.now(), result: publicResult })
    })
    store.updateAccountBalances(updates)
  }

  // 已删除账号的缓存不必留着,避免缓存无限增长
  if (cache.size > targets.length) {
    const alive = new Set(targets.map((a) => a.id))
    for (const id of [...cache.keys()]) {
      if (!alive.has(id)) cache.delete(id)
    }
  }

  return map
}

/** 清空余额缓存(手动改过凭证后调用,避免展示旧账号的余额) */
function clearCache() {
  cache.clear()
}

module.exports = { CACHE_TTL_MS, queryBalances, clearCache }
