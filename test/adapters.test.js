'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')

const adapters = require('../lib/adapters')
const trae = require('../lib/adapters/trae')
const qoder = require('../lib/adapters/qoder')
const zcode = require('../lib/adapters/zcode')
const minimax = require('../lib/adapters/minimax')
const workbuddy = require('../lib/adapters/workbuddy')
const browser = require('../lib/browser')
const { doCheckin } = require('../lib/checkin')

describe('lib/adapters 与 lib/checkin', () => {
  it('内置包含 AI 编程平台适配器且元信息规范', () => {
    const list = adapters.listAdapters()
    const ids = list.map((p) => p.id)
    for (const id of ['trae', 'workbuddy', 'qoder', 'zcode', 'minimax']) {
      assert.ok(ids.includes(id), `缺少内置平台 ${id}`)
    }

    for (const p of list) {
      assert.equal(typeof p.checkin, 'undefined', '元信息不应暴露 checkin 实现函数')
      assert.ok(Array.isArray(p.credentialSchema))
      assert.ok(p.name)
    }
  })

  it('注册非法适配器应抛错', () => {
    assert.throws(() => adapters.register(null), /无效的适配器/)
    assert.throws(() => adapters.register({ id: 'bad' }), /无效的适配器/)
  })

  it('doCheckin 正确分发到注册的适配器并兜底异常', async () => {
    adapters.register({
      id: '_test_ok',
      name: 'TestOK',
      credentialSchema: [{ key: 'key', label: 'KEY', required: true }],
      async checkin(cred) {
        return { ok: cred.key === 'good', expired: false, message: `got:${cred.key}` }
      },
    })
    adapters.register({
      id: '_test_throw',
      name: 'TestThrow',
      credentialSchema: [],
      async checkin() {
        throw new Error('boom')
      },
    })

    const okRes = await doCheckin({ id: '1', platform: '_test_ok', name: 't', credential: { key: 'good' } })
    assert.equal(okRes.ok, true)
    assert.equal(okRes.message, 'got:good')

    const failRes = await doCheckin({ id: '2', platform: '_test_ok', name: 't', credential: { key: 'bad' } })
    assert.equal(failRes.ok, false)

    const throwRes = await doCheckin({ id: '3', platform: '_test_throw', name: 't', credential: {} })
    assert.equal(throwRes.ok, false)
    assert.match(throwRes.message, /签到异常:boom/)

    const unknownRes = await doCheckin({ id: '4', platform: 'unknown_xyz', name: 't', credential: {} })
    assert.equal(unknownRes.ok, false)
    assert.match(unknownRes.message, /未知平台/)
  })

  it('trae 适配器正确映射过期、已签到、缺少设备 ID 与正常签到', async () => {
    const realFetch = global.fetch
    const jsonRes = (status, body) => ({
      status,
      ok: status >= 200 && status < 300,
      text: async () => JSON.stringify(body),
      json: async () => body,
    })
    try {
      // 1. token 过期
      global.fetch = async () => jsonRes(401, {})
      const expired = await trae.checkin({ token: 't' })
      assert.equal(expired.ok, false)
      assert.equal(expired.expired, true)

      // 2. 今日已签到:标记 already,不能算作本次签到成果
      global.fetch = async () => jsonRes(200, {
        data: { checked_in: true, enable: true, credits: 12, extra_credits: 1 },
      })
      const already = await trae.checkin({ token: 't' })
      assert.equal(already.ok, true)
      assert.equal(already.already, true)
      assert.match(already.message, /12/)

      // 3. claim 返回 9004:提示补齐 deviceId
      global.fetch = async (url) => (String(url).endsWith('/status')
        ? jsonRes(200, { data: { checked_in: false, enable: true } })
        : jsonRes(200, { data: { code: 9004, message: 'no device' } }))
      const noDevice = await trae.checkin({ token: 't' })
      assert.equal(noDevice.ok, false)
      assert.match(noDevice.message, /deviceId/)

      // 4. 正常签到:status → claim → status 共三次请求
      const calls = []
      global.fetch = async (url) => {
        calls.push(String(url))
        if (String(url).endsWith('/status')) {
          return jsonRes(200, { data: { checked_in: false, enable: true, credits: 3 } })
        }
        return jsonRes(200, { data: { code: 0 } })
      }
      const okRes = await trae.checkin({ token: 't' })
      assert.equal(okRes.ok, true)
      assert.equal(okRes.already, undefined)
      assert.match(okRes.message, /积分 3/)
      assert.equal(calls.filter((u) => u.endsWith('/claim')).length, 1)
      assert.equal(calls.filter((u) => u.endsWith('/status')).length, 2)
    } finally {
      global.fetch = realFetch
    }
  })

  it('trae 余额查询走支付额度接口,支持过期与缺少字段兜底', async () => {
    const realFetch = global.fetch
    const jsonRes = (status, body) => ({
      status,
      ok: status >= 200 && status < 300,
      text: async () => JSON.stringify(body),
      json: async () => body,
    })
    const calls = []
    try {
      global.fetch = async (url, init) => {
        calls.push({ url: String(url), body: String(init?.body || '') })
        return jsonRes(200, { data: { total_balance: 12345 } })
      }
      const ok = await trae.fetchBalance({ token: 't' })
      assert.equal(ok.ok, true)
      assert.equal(ok.value, 12345)
      assert.match(calls[0].url, /\/pay\/ide_user_ent_usage$/)
      assert.match(calls[0].body, /require_usage/)

      global.fetch = async () => jsonRes(401, {})
      const expired = await trae.fetchBalance({ token: 't' })
      assert.equal(expired.expired, true)

      global.fetch = async () => jsonRes(200, { data: {} })
      const missing = await trae.fetchBalance({ token: 't' })
      assert.equal(missing.ok, false)
      assert.match(missing.message, /total_balance/)
    } finally {
      global.fetch = realFetch
    }
  })

  it('qoder 适配器正确映射令牌失效、领取成功、已领取与无活动', async () => {
    const realFetch = global.fetch
    const jsonRes = (status, body) => ({
      status,
      ok: status >= 200 && status < 300,
      text: async () => JSON.stringify(body),
    })
    const now = Date.now()
    const exchangeOk = (url) => String(url).includes('/jobToken/exchange')
    try {
      // 1. PAT 无效
      global.fetch = async () => jsonRes(401, {})
      const bad = await qoder.checkin({ personalToken: 'bad' })
      assert.equal(bad.ok, false)
      assert.equal(bad.expired, true)

      // 2. 有可领活动:exchange → campaigns → claim
      global.fetch = async (url) => {
        const u = String(url)
        if (exchangeOk(u)) return jsonRes(200, { token: 'jwt' })
        if (u.includes('/me/campaigns/')) {
          return jsonRes(200, { data: { status: 'CLAIMED', benefit: { amount: 100 } } })
        }
        return jsonRes(200, {
          campaigns: [{
            campaignId: 'c1',
            actionType: 'CLAIM_BENEFIT',
            claimStatus: 'CLAIMABLE',
            startAt: now - 3600_000,
            endAt: now + 3600_000,
            benefit: { amount: 100 },
          }],
        })
      }
      const okRes = await qoder.checkin({ personalToken: 'pat' })
      assert.equal(okRes.ok, true)
      assert.equal(okRes.already, undefined)
      assert.match(okRes.message, /100/)

      // 3. 活动已领过:claimStatus 不是 CLAIMABLE,不能再去 POST claim
      global.fetch = async (url) => {
        if (exchangeOk(String(url))) return jsonRes(200, { token: 'jwt' })
        return jsonRes(200, {
          campaigns: [{
            campaignId: 'c1',
            actionType: 'CLAIM_BENEFIT',
            claimStatus: 'CLAIMED',
            startAt: now,
            endAt: now + 3600_000,
          }],
        })
      }
      const already = await qoder.checkin({ personalToken: 'pat' })
      assert.equal(already.ok, true)
      assert.equal(already.already, true)

      // 4. 完全没有签到活动
      global.fetch = async (url) => (exchangeOk(String(url))
        ? jsonRes(200, { token: 'jwt' })
        : jsonRes(200, { campaigns: [] }))
      const none = await qoder.checkin({ personalToken: 'pat' })
      assert.equal(none.ok, false)
      assert.match(none.message, /没有可领取/)
    } finally {
      global.fetch = realFetch
    }
  })

  it('minimax 适配器正确映射令牌失效、已签到、领取成功与已领过', async () => {
    const realFetch = global.fetch
    const jsonRes = (status, body) => ({
      status,
      ok: status >= 200 && status < 300,
      text: async () => JSON.stringify(body),
    })
    try {
      // 1. token 失效
      global.fetch = async () => jsonRes(401, {})
      const expired = await minimax.checkin({ accessToken: 't' })
      assert.equal(expired.expired, true)

      // 2. 今天已经领过:直接读签到表即可判定
      global.fetch = async () => jsonRes(200, {
        base_resp: { status_code: 0 },
        data: { days: [{ day_no: 3, points: 10, bonus_points: 5, status: 3, is_today: true }] },
      })
      const already = await minimax.checkin({ accessToken: 't' })
      assert.equal(already.ok, true)
      assert.equal(already.already, true)
      assert.match(already.message, /第 3 天/)

      // 3. 可领 → claim 成功;同时确认签名头已带上,否则网关直接 400
      const calls = []
      global.fetch = async (url, init) => {
        calls.push({ url: String(url), headers: (init && init.headers) || {} })
        if (String(url).includes('/signin/claim')) {
          return jsonRes(200, {
            base_resp: { status_code: 0 },
            data: { claim_result: 1, day_no: 4, points: 10 },
          })
        }
        return jsonRes(200, {
          base_resp: { status_code: 0 },
          data: { days: [{ day_no: 4, points: 10, status: 2, is_today: true }] },
        })
      }
      const okRes = await minimax.checkin({ accessToken: 't' })
      assert.equal(okRes.ok, true)
      assert.match(okRes.message, /第 4 天/)
      assert.ok(calls[0].headers['x-signature'])
      assert.ok(calls[0].headers['x-timestamp'])
      assert.match(calls[0].headers.authorization, /^Bearer /)

      // 4. claim 返回 2:今天已领过
      global.fetch = async (url) => {
        if (String(url).includes('/signin/claim')) {
          return jsonRes(200, { base_resp: { status_code: 0 }, data: { claim_result: 2, day_no: 4 } })
        }
        return jsonRes(200, {
          base_resp: { status_code: 0 },
          data: { days: [{ day_no: 4, points: 10, status: 2, is_today: true }] },
        })
      }
      const dup = await minimax.checkin({ accessToken: 't' })
      assert.equal(dup.ok, true)
      assert.equal(dup.already, true)
    } finally {
      global.fetch = realFetch
    }
  })

  it('zcode 适配器正确映射礼包领取、已领、客户端校验与无投放', async () => {
    const realFetch = global.fetch
    const jsonRes = (status, body) => ({
      status,
      ok: status >= 200 && status < 300,
      text: async () => JSON.stringify(body),
    })
    const feed = {
      data: {
        deliveries: [{
          banner: {
            buttons: [{ action: { type: 'claim_zcode_plan', args: { plan_id: 'plan-1' } } }],
            background: { args: { zcode_plan: { name: 'ZCODE WEEKEND BUILD' } } },
          },
        }],
      },
    }
    const withClaim = (body) => async (url) => (String(url).includes('/marketing/touch')
      ? jsonRes(200, feed)
      : jsonRes(200, body))
    try {
      // 1. 领取成功
      global.fetch = withClaim({ code: 0, msg: 'Plan claimed successfully.' })
      const okRes = await zcode.checkin({ sessionToken: 'jwt' })
      assert.equal(okRes.ok, true)
      assert.match(okRes.message, /WEEKEND/)

      // 2. 1003:今天已领过
      global.fetch = withClaim({ code: 1003, msg: 'already claimed' })
      const already = await zcode.checkin({ sessionToken: 'jwt' })
      assert.equal(already.ok, true)
      assert.equal(already.already, true)

      // 3. 3007:需要客户端安全校验,必须如实提示而不是报成功
      global.fetch = withClaim({ code: 3007, msg: 'captcha required' })
      const captcha = await zcode.checkin({ sessionToken: 'jwt' })
      assert.equal(captcha.ok, false)
      assert.match(captcha.message, /客户端/)

      // 4. 横幅没有投放
      global.fetch = async () => jsonRes(200, { data: { deliveries: [] } })
      const none = await zcode.checkin({ sessionToken: 'jwt' })
      assert.equal(none.ok, false)
      assert.match(none.message, /没有可领取/)

      // 5. 登录态失效
      global.fetch = async () => jsonRes(401, {})
      const expired = await zcode.checkin({ sessionToken: 'jwt' })
      assert.equal(expired.expired, true)
    } finally {
      global.fetch = realFetch
    }
  })

  it('zcode 余额按 unit_type 分组求和,多单位时主池作为展示值', async () => {
    const realFetch = global.fetch
    const jsonRes = (status, body) => ({
      status,
      ok: status >= 200 && status < 300,
      text: async () => JSON.stringify(body),
    })
    try {
      // 同单位求和,不同单位不能相加
      global.fetch = async () => jsonRes(200, {
        data: {
          balances: [
            { remaining_units: 10, unit_type: 'credits' },
            { remaining_units: 5, unit_type: 'credits' },
            { remaining_units: 2, unit_type: 'tokens' },
          ],
        },
      })
      const multi = await zcode.fetchBalance({ sessionToken: 'jwt' })
      assert.equal(multi.ok, true)
      assert.equal(multi.value, 15, '主池应为同单位求和后的最大值')
      assert.equal(multi.unit, 'credits')
      assert.match(multi.message, /2tokens/, '其余单位应在 message 中列出')

      // 单一单位:保持简单文案
      global.fetch = async () => jsonRes(200, { data: { balances: [{ remaining_units: 42, unit_type: 'credits' }] } })
      const single = await zcode.fetchBalance({ sessionToken: 'jwt' })
      assert.equal(single.value, 42)
      assert.equal(single.message, '剩余额度 42credits')

      // 未订阅:明确返回不可用而不是 0
      global.fetch = async () => jsonRes(200, { data: { balances: [] } })
      const none = await zcode.fetchBalance({ sessionToken: 'jwt' })
      assert.equal(none.ok, false)
    } finally {
      global.fetch = realFetch
    }
  })

  it('qoder 余额查询用 PAT 换 jobToken 后读额度用量', async () => {
    const realFetch = global.fetch
    const jsonRes = (status, body) => ({
      status,
      ok: status >= 200 && status < 300,
      text: async () => JSON.stringify(body),
    })
    try {
      global.fetch = async (url) => (String(url).includes('/jobToken/exchange')
        ? jsonRes(200, { token: 'jwt' })
        : jsonRes(200, { data: { userQuota: { remaining: 88, unit: 'credits' } } }))
      const okRes = await qoder.fetchBalance({ personalToken: 'pat' })
      assert.equal(okRes.ok, true)
      assert.equal(okRes.value, 88)
      assert.equal(okRes.unit, 'credits')

      global.fetch = async () => jsonRes(401, {})
      const expired = await qoder.fetchBalance({ personalToken: 'pat' })
      assert.equal(expired.ok, false)
      assert.equal(expired.expired, true)
    } finally {
      global.fetch = realFetch
    }
  })

  it('workbuddy 余额查询读 TotalCredits 并映射 cookie 过期', async () => {
    const realGetSharedBrowser = browser.getSharedBrowser
    // 用假浏览器上下文替代真实 Playwright,避免单测拉起 Chromium
    const fakeBrowser = (status, body) => async () => ({
      newContext: async () => ({
        addCookies: async () => {},
        request: { post: async () => ({ status: () => status, json: async () => body }) },
        close: async () => {},
      }),
    })
    try {
      browser.getSharedBrowser = fakeBrowser(200, { data: { TotalCredits: 520 } })
      const okRes = await workbuddy.fetchBalance({ cookie: 'a=b; c=d' })
      assert.equal(okRes.ok, true)
      assert.equal(okRes.value, 520)

      browser.getSharedBrowser = fakeBrowser(401, {})
      const expired = await workbuddy.fetchBalance({ cookie: 'a=b' })
      assert.equal(expired.ok, false)
      assert.equal(expired.expired, true)

      browser.getSharedBrowser = fakeBrowser(200, { data: {} })
      const missing = await workbuddy.fetchBalance({ cookie: 'a=b' })
      assert.equal(missing.ok, false)
      assert.match(missing.message, /TotalCredits/)
    } finally {
      browser.getSharedBrowser = realGetSharedBrowser
    }
  })

  it('workbuddy 签到映射成功、已签到、cookie 过期、缺凭证,并过滤畸形 cookie 片段', async () => {
    const realGetSharedBrowser = browser.getSharedBrowser
    // 假浏览器上下文:记录写入的 cookie,按状态返回签到响应
    const fakeBrowser = (status, body, record) => async () => ({
      newContext: async () => ({
        addCookies: async (cookies) => { if (record) record.cookies = cookies },
        request: { post: async () => ({ status: () => status, json: async () => body }) },
        close: async () => {},
      }),
    })
    try {
      const record = {}

      // 1. 签到成功:返回积分与连续天数
      browser.getSharedBrowser = fakeBrowser(200, { credit: 5, streak_days: 3 }, record)
      const okRes = await workbuddy.checkin({ cookie: 'a=b; junk; c=d=; =bad' })
      assert.equal(okRes.ok, true)
      assert.match(okRes.message, /5 积分/)
      assert.match(okRes.message, /连续 3 天/)
      assert.deepEqual(record.cookies.map((c) => c.name), ['a', 'c'], '应过滤畸形 cookie 片段')
      assert.equal(record.cookies[0].value, 'b')
      assert.equal(record.cookies[1].value, 'd=')

      // 2. 已签到:HTTP 400 + 已签到文案按成功(already)处理
      browser.getSharedBrowser = fakeBrowser(400, { message: '今日已签到' })
      const already = await workbuddy.checkin({ cookie: 'a=b' })
      assert.equal(already.ok, true)
      assert.equal(already.already, true)

      // 3. cookie 过期
      browser.getSharedBrowser = fakeBrowser(401, {})
      const expired = await workbuddy.checkin({ cookie: 'a=b' })
      assert.equal(expired.ok, false)
      assert.equal(expired.expired, true)

      // 4. 缺 cookie:直接返回,不拉起浏览器
      let launched = false
      browser.getSharedBrowser = async () => { launched = true; return {} }
      const missing = await workbuddy.checkin({ cookie: '' })
      assert.equal(missing.ok, false)
      assert.equal(launched, false, '缺少 cookie 时不应拉起浏览器')
    } finally {
      browser.getSharedBrowser = realGetSharedBrowser
    }
  })

  it('doCheckin 归一化失败原因:过期 / 网络 / 风控 / 未知', async () => {
    adapters.register({
      id: '_reason_mock',
      name: 'ReasonMock',
      credentialSchema: [],
      async checkin(cred) {
        return { ok: false, expired: cred.expired === true, message: cred.msg }
      },
    })
    const run = (credential) => doCheckin({ id: 'r', platform: '_reason_mock', name: 't', credential })

    assert.equal((await run({ msg: 'token 已过期', expired: true })).reason, 'expired')
    assert.equal((await run({ msg: 'Trae 接口网络异常:ECONNRESET' })).reason, 'network')
    assert.equal((await run({ msg: '被限流,请稍后再试' })).reason, 'risk')
    assert.equal((await run({ msg: '签到失败 HTTP 500' })).reason, 'unknown')

    // 成功结果不带失败原因
    adapters.register({
      id: '_reason_ok',
      name: 'ReasonOk',
      credentialSchema: [],
      async checkin() {
        return { ok: true, message: '签到成功' }
      },
    })
    const okRes = await doCheckin({ id: 'r2', platform: '_reason_ok', name: 't', credential: {} })
    assert.equal(okRes.reason, '')
  })
})
