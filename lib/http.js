#!/usr/bin/env node
/**
 * 适配器共用 HTTP 工具:统一超时、网络异常文案与 JSON 解析
 * 各适配器只负责构造请求头/请求体与解析业务响应,网络层细节集中在这里
 */
'use strict'

// 不设超时的 fetch 一旦卡住会拖死整个签到任务,必须兜底
const DEFAULT_TIMEOUT_MS = 20000

/**
 * 把 fetch 抛出的异常包装成带平台前缀的中文错误
 * @param {Error} e
 * @param {string} label 平台名
 * @returns {Error}
 */
function networkError(e, label) {
  const reason = e.name === 'TimeoutError' ? '请求超时' : (e.cause?.code || e.message)
  return new Error(`${label} 网络异常:${reason}`)
}

/**
 * 发一次请求并解析 JSON(响应非 JSON 时 json 为 null,由调用方结合状态码判断)
 * @param {string} url
 * @param {object} [options] fetch 配置 + 扩展项
 * @param {string} [options.label='接口'] 错误文案里的平台名
 * @param {number} [options.timeout=DEFAULT_TIMEOUT_MS] 超时毫秒
 * @returns {Promise<{status: number, json: object|null}>}
 */
async function fetchJson(url, options = {}) {
  const { label = '接口', timeout = DEFAULT_TIMEOUT_MS, ...init } = options
  let res
  try {
    res = await fetch(url, { ...init, signal: init.signal || AbortSignal.timeout(timeout) })
  } catch (e) {
    throw networkError(e, label)
  }
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    // 非 JSON 响应(风控页等)交给调用方按状态码处理
  }
  return { status: res.status, json }
}

/**
 * 是否为凭证失效状态码
 * @param {number} status
 * @returns {boolean}
 */
function isExpiredStatus(status) {
  return status === 401 || status === 403
}

module.exports = { DEFAULT_TIMEOUT_MS, networkError, fetchJson, isExpiredStatus }
