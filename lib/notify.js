#!/usr/bin/env node
/**
 * 通知推送:自动签到结束后把结果汇总推送到已配置的渠道
 * 渠道配置存于 data/settings.json,secret 字段不回传前端(见 server.js 的设置路由)
 */
'use strict'

const store = require('./store')
const { getAdapter } = require('./adapters')
const { CHANNEL_DEFS, channelDefs, isConfigured } = require('./channels')

const NOTIFY_TIMEOUT = 10000
// 失败后短暂等待再重试一次:只针对网络异常/5xx/429,4xx 多为配置错误重试无意义
const RETRY_DELAY_MS = 500
const MAX_ATTEMPTS = 2

/**
 * 判断错误是否值得重试
 * @param {Error} e
 * @returns {boolean}
 */
function isRetryable(e) {
  const match = /^HTTP (\d+)/.exec(String(e?.message || ''))
  if (match) {
    const status = Number(match[1])
    return status === 429 || status >= 500
  }
  // 网络错误、超时等未知错误都重试
  return true
}

/**
 * 向单个渠道发送通知
 * @param {object} def 渠道定义
 * @param {object} cfg 渠道配置
 * @param {string} title
 * @param {string} text
 */
async function sendToChannel(def, cfg, title, text) {
  if (def.id === 'serverchan') {
    // Server酱 Turbo:POST 表单到 sctapi.ftqq.com/{key}.send
    const res = await fetch(`https://sctapi.ftqq.com/${encodeURIComponent(cfg.sendKey)}.send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ title, desp: text }).toString(),
      signal: AbortSignal.timeout(NOTIFY_TIMEOUT),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return
  }

  if (def.id === 'bark') {
    const base = String(cfg.url || 'https://api.day.app').trim().replace(/\/+$/, '')
    const res = await fetch(`${base}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_key: cfg.deviceKey, title, body: text }),
      signal: AbortSignal.timeout(NOTIFY_TIMEOUT),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return
  }

  if (def.id === 'telegram') {
    const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: cfg.chatId, text: `${title}\n\n${text}` }),
      signal: AbortSignal.timeout(NOTIFY_TIMEOUT),
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status} ${detail.slice(0, 120)}`)
    }
    return
  }

  throw new Error(`未知通知渠道:${def.id}`)
}

/**
 * 向单个渠道发送通知,失败时按需重试一次
 * @param {object} def
 * @param {object} cfg
 * @param {string} title
 * @param {string} text
 */
async function sendToChannelWithRetry(def, cfg, title, text) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await sendToChannel(def, cfg, title, text)
      return
    } catch (e) {
      if (attempt >= MAX_ATTEMPTS || !isRetryable(e)) throw e
      const delay = Number(module.exports.RETRY_DELAY_MS) || 0
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }
}

/**
 * 群发通知到所有已配置渠道
 * @param {string} title
 * @param {string} text
 * @returns {Promise<Array<{channel: string, label: string, ok: boolean, error?: string}>>}
 */
async function sendNotification(title, text) {
  const notifyCfg = store.loadSettings().notify || {}
  const results = []
  for (const def of CHANNEL_DEFS) {
    const cfg = notifyCfg.channels?.[def.id] || {}
    if (!isConfigured(def, cfg)) continue
    try {
      await sendToChannelWithRetry(def, cfg, title, text)
      results.push({ channel: def.id, label: def.label, ok: true })
    } catch (e) {
      results.push({ channel: def.id, label: def.label, ok: false, error: e.message })
      console.error(`[notify] ${def.label} 推送失败:`, e.message)
    }
  }
  return results
}

/**
 * 签到结果汇总推送(自动签到结束後调用,手动触发不推)
 * @param {Array<{platform: string, accountName: string, ok: boolean, already?: boolean, message: string}>} results
 * @param {{attempt?: number}} [meta] 当天第几次自动尝试
 * @returns {Promise<{skipped?: boolean, sent?: Array, error?: string}>}
 */
async function sendCheckinSummary(results, meta = {}) {
  try {
    if (!results?.length) return { skipped: true }
    const notifyCfg = store.loadSettings().notify || {}
    const hasFail = results.some((r) => !r.ok)

    // 仅失败时推送模式下,全部成功则跳过
    if (notifyCfg.onlyFail === true && !hasFail) return { skipped: true }

    const title = `自动签到${meta.attempt ? `(第${meta.attempt}次) ` : ' '}${hasFail ? '有失败' : '全部成功'}`
    const lines = results.map((r) => {
      const mark = !r.ok ? '❌' : (r.already ? '⚪' : '✅')
      return `${mark} ${getAdapter(r.platform)?.name || r.platform}/${r.accountName}:${r.message}`
    })

    // 余额直接取账号里已有的快照,只为拼展示文案用元数据,不必整包解密凭证
    const balanceLines = store.loadAccountsMeta()
      .filter((a) => a.lastBalance && Number.isFinite(Number(a.lastBalance.value)))
      .map((a) => `· ${getAdapter(a.platform)?.name || a.platform}/${a.name}:${a.lastBalance.label} ${a.lastBalance.value}${a.lastBalance.unit || ''}`)
    if (balanceLines.length) {
      lines.push('', '当前余额:', ...balanceLines)
    }

    const text = lines.join('\n')

    const sent = await sendNotification(title, text)
    return { sent }
  } catch (e) {
    // 推送失败不影响签到主流程
    console.error('[notify] 推送签到汇总失败:', e.message)
    return { error: e.message }
  }
}

/**
 * 发送测试通知(用当前已保存的配置)
 * @returns {Promise<{ok: boolean, error?: string, results?: Array}>}
 */
async function testNotification() {
  const results = await sendNotification('签到服务测试通知', '这是一条测试消息,收到即代表渠道配置正确。')
  if (!results.length) {
    return { ok: false, error: '未配置任何通知渠道,请先填写并保存设置' }
  }
  return { ok: true, results }
}

module.exports = { channelDefs, sendNotification, sendCheckinSummary, testNotification, RETRY_DELAY_MS }
