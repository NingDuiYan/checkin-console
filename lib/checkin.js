#!/usr/bin/env node
/**
 * 签到分发:按账号平台调用对应适配器
 * 平台的具体实现见 lib/adapters/,入参为账号对象,返回统一结果结构
 *
 * 失败原因统一归一化为 reason 枚举,前端据此给出可操作提示:
 *   expired      凭证过期,需要更新凭证/重新扫码
 *   network      网络或平台侧异常,等下次重试即可
 *   risk         被限流/风控拦截,需要降频或稍后手动处理
 *   needs_client 需要到客户端内完成(客户端安全校验等),服务端无法代劳
 *   unknown      其它失败,只能看原始 message
 */
'use strict'

const { getAdapter } = require('./adapters')

// 允许适配器直接声明的失败原因
const REASONS = ['expired', 'network', 'risk', 'needs_client', 'unknown']

// 适配器把网络错误包装成中文文案,这里按关键字回推原因
const NETWORK_RE = /网络异常|请求超时|fetch failed|socket hang up|ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/i

// 限流/风控类文案
const RISK_RE = /限流|风控|captcha|安全校验/i

/**
 * 归一化适配器返回值:补齐 ok/expired/already/reason/message 五个字段
 * @param {*} raw
 * @returns {{ok: boolean, expired: boolean, already: boolean, reason: string, message: string}}
 */
function normalizeResult(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const ok = r.ok === true
  const message = String(r.message || (ok ? '签到成功' : '签到失败'))
  let reason = ''
  if (!ok) {
    if (REASONS.includes(r.reason)) reason = r.reason
    else if (r.expired === true) reason = 'expired'
    else if (NETWORK_RE.test(message)) reason = 'network'
    else if (RISK_RE.test(message)) reason = 'risk'
    else reason = 'unknown'
  }
  return {
    ok,
    expired: r.expired === true,
    already: r.already === true,
    reason,
    message,
  }
}

/**
 * 按平台分发签到
 * @param {{id: string, platform: string, name: string, credential: object}} account
 * @returns {Promise<{ok: boolean, expired: boolean, already: boolean, reason: string, message: string}>}
 */
async function doCheckin(account) {
  try {
    const adapter = getAdapter(account.platform)
    if (!adapter) {
      return normalizeResult({ ok: false, message: `未知平台:${account.platform}` })
    }
    return normalizeResult(await adapter.checkin(account.credential))
  } catch (e) {
    return normalizeResult({ ok: false, message: `签到异常:${e.message}` })
  }
}

module.exports = { doCheckin, normalizeResult, REASONS }
