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

// 缓存有效期:余额变化慢,10 分钟内复用结果足够
const CACHE_TTL_MS = 10 * 60 * 1000

// 单次批量查询的并发上限,避免多账号同时打接口被平台限流
const QUERY_CONCURRENCY = 3

/** accountId -> {at: number, result: {ok: boolean, error?: string}} */
const cache = new Map()

/**
 * 有限并发遍历(与调度器同款实现,避免一次拉起过多请求)
 * @param {Array} items
 * @param {number} limit
 * @param {(item: *, index: number) => Promise<*>} fn
 * @returns {Promise<Array>}
 */
async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length)
  let cursor = 0
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await fn(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

/**
 * 查询单个账号余额并落库
 * @param {object} account
 * @returns {Promise<{ok: boolean, error?: string}|null>} 平台不支持时返回 null
 */
async function queryOne(account) {
  const adapter = adapters.getAdapter(account.platform)
  if (!adapter || typeof adapter.fetchBalance !== 'function') return null
  try {
    const res = await adapter.fetchBalance(account.credential)
    if (!res || res.ok !== true) {
      return { ok: false, error: res?.message || '查询余额失败' }
    }
    store.updateAccountBalance(account.id, res)
    return { ok: true }
  } catch (e) {
    // 单个账号查询失败不能影响其它账号
    return { ok: false, error: e.message }
  }
}

/**
 * 查询全部支持余额的账号
 * 支持 10 分钟缓存:未过期且未指定 force 时直接返回上次结果,不再请求平台;
 * 失败项只回传错误文案,不覆盖账号里已有的余额
 * @param {{force?: boolean}} [options] force=true 时忽略缓存强制刷新
 * @returns {Promise<Record<string, {ok: boolean, error?: string}>>}
 */
async function queryBalances(options = {}) {
  const force = options.force === true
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
    stale.forEach((a, index) => {
      const result = results[index]
      if (!result) return
      map[a.id] = result
      cache.set(a.id, { at: Date.now(), result })
    })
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
