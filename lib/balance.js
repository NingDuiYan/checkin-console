#!/usr/bin/env node
/**
 * 积分余额:批量查询支持 fetchBalance 的账号,并把结果写回账号文件
 *
 * 只有实现了 fetchBalance 的平台才会被查询,未实现的平台在账号列表不展示余额,
 * 这样新增平台时不需要改这里的逻辑。
 */
'use strict'

const store = require('./store')
const adapters = require('./adapters')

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
 * 个人量级账号直接并发;失败项只回传错误文案,不覆盖账号里已有的余额
 * @returns {Promise<Record<string, {ok: boolean, error?: string}>>}
 */
async function queryBalances() {
  const targets = store.loadAccounts().filter((a) => {
    const adapter = adapters.getAdapter(a.platform)
    return Boolean(adapter && typeof adapter.fetchBalance === 'function')
  })
  const results = await Promise.all(targets.map((a) => queryOne(a)))
  const map = {}
  targets.forEach((a, index) => {
    if (results[index]) map[a.id] = results[index]
  })
  return map
}

module.exports = { queryBalances }
