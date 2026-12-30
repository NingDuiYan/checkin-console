#!/usr/bin/env node
/**
 * WorkBuddy(CodeBuddy)平台适配器:浏览器上下文 + cookie 方式签到
 * 适配器接口约定见 lib/adapters/index.js
 */
'use strict'

// 引用模块对象而非解构函数:单测可直接替换 browser.getSharedBrowser 注入假上下文
const browser = require('../browser')

// 真实签到接口带 /v2 前缀,旧版路径会 404
const WB_CHECKIN_URL = 'https://www.codebuddy.cn/v2/billing/meter/daily-checkin'
// 积分余额接口没有 /v2 前缀(带 /v2 会 404),与 web 个人中心一致
const WB_RESOURCE_URL = 'https://www.codebuddy.cn/billing/meter/get-user-resource-summary'
const WB_COOKIE_DOMAIN = '.codebuddy.cn'

// 网络请求超时:卡死的请求会拖住整个签到任务,必须兜底
const HTTP_TIMEOUT = 20000

/**
 * 把 "a=b; c=d" 形式的 cookie 串转为 Playwright cookie 对象
 * @param {string} cookie - 绑定时保存的 cookie 串
 * @returns {Array<{name: string, value: string, domain: string, path: string}>}
 */
function parseCookieString(cookie) {
  return cookie
    .split('; ')
    .map((pair) => {
      const i = pair.indexOf('=')
      // 跳过没有 "=" 或 name 为空的畸形片段,避免生成无意义 cookie
      if (i <= 0) return null
      return {
        name: pair.slice(0, i),
        value: pair.slice(i + 1),
        domain: WB_COOKIE_DOMAIN,
        path: '/',
      }
    })
    .filter((item) => item && item.name)
}

/**
 * 在携带账号 cookie 的浏览器上下文中执行一次请求
 * 网关只认浏览器 cookie jar,直接 fetch 会被判 invalid_token
 * @param {string} cookie
 * @param {(ctx: import('playwright').BrowserContext) => Promise<*>} fn
 * @returns {Promise<*>}
 */
async function withCookieContext(cookie, fn) {
  const instance = await browser.getSharedBrowser()
  let ctx
  try {
    ctx = await instance.newContext()
    await ctx.addCookies(parseCookieString(cookie))
    return await fn(ctx)
  } finally {
    // 只关上下文,浏览器实例留给后续签到复用
    if (ctx) {
      await ctx.close().catch(() => {})
    }
  }
}

module.exports = {
  id: 'workbuddy',
  name: 'WorkBuddy',
  description: 'CodeBuddy(WorkBuddy)账号,推荐扫码绑定,也可手动粘贴 cookie',
  credentialSchema: [
    { key: 'cookie', label: 'COOKIE', required: true, placeholder: '扫码绑定自动获取;手动填 a=b; c=d 格式' },
  ],
  // 支持扫码绑定(server.js 的 /api/bind/workbuddy 流程)
  bindSupported: true,

  /**
   * 查询账户总积分:与 web 个人中心的余额口径一致(TotalCredits)
   * @param {object} credential - {cookie}
   * @returns {Promise<{ok: boolean, label?: string, value?: number, expired?: boolean, message: string}>}
   */
  async fetchBalance(credential) {
    if (!credential.cookie) {
      return { ok: false, message: '缺少 cookie' }
    }
    return withCookieContext(credential.cookie, async (ctx) => {
      const res = await ctx.request.post(WB_RESOURCE_URL, {
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://www.codebuddy.cn',
          Referer: 'https://www.codebuddy.cn/profile/usage',
        },
        data: {},
        timeout: HTTP_TIMEOUT,
      })
      const status = res.status()
      let body = null
      try {
        body = await res.json()
      } catch {
        // 响应体可能为空
      }
      if (status === 401 || status === 403) {
        return { ok: false, expired: true, message: 'cookie 已过期,请重新扫码绑定' }
      }
      if (status !== 200) {
        return { ok: false, message: `查询余额失败 HTTP ${status}` }
      }
      const value = Number(body?.data?.TotalCredits)
      if (!Number.isFinite(value)) {
        return { ok: false, message: '查询余额失败:响应缺少 TotalCredits' }
      }
      return { ok: true, label: '总积分', value, message: `账户总积分 ${value}` }
    })
  },

  /**
   * WorkBuddy 每日签到
   * @param {object} credential - {cookie}
   * @returns {Promise<{ok: boolean, expired: boolean, already?: boolean, message: string}>}
   */
  async checkin(credential) {
    if (!credential.cookie) {
      return { ok: false, expired: false, message: '缺少 cookie' }
    }

    return withCookieContext(credential.cookie, async (ctx) => {
      const res = await ctx.request.post(WB_CHECKIN_URL, {
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://www.codebuddy.cn',
          Referer: 'https://www.codebuddy.cn/profile/usage',
        },
        data: {},
        timeout: HTTP_TIMEOUT,
      })
      const status = res.status()

      let body = null
      try {
        body = await res.json()
      } catch {
        // 响应体可能为空
      }
      const message = body?.message || body?.msg || ''

      if (status === 200) {
        const credit = Number(body?.credit ?? 0)
        const streak = Number(body?.streak_days ?? 0)
        return {
          ok: true,
          expired: false,
          message: credit ? `签到成功!获得 ${credit} 积分(连续 ${streak} 天)` : '签到成功',
        }
      }
      if (status === 400 && /已签到/.test(message)) {
        return { ok: true, expired: false, already: true, message: '今日已签到,无需重复签到' }
      }
      if (status === 401 || status === 403) {
        return { ok: false, expired: true, message: 'cookie 已过期,请重新扫码绑定' }
      }
      return { ok: false, expired: false, message: `签到失败 HTTP ${status} ${message}` }
    })
  },
}
