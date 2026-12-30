'use strict'

const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const store = require('../lib/store')
const notify = require('../lib/notify')

describe('lib/notify', () => {
  let tmpDir
  let prevDataDir
  let realFetch
  let realRetryDelay

  beforeEach(() => {
    prevDataDir = process.env.DATA_DIR
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkin-notify-'))
    process.env.DATA_DIR = tmpDir
    realFetch = global.fetch
    // 测试里缩短重试等待,避免拖慢用例
    realRetryDelay = notify.RETRY_DELAY_MS
    notify.RETRY_DELAY_MS = 5
  })

  afterEach(() => {
    notify.RETRY_DELAY_MS = realRetryDelay
    global.fetch = realFetch
    if (prevDataDir === undefined) delete process.env.DATA_DIR
    else process.env.DATA_DIR = prevDataDir
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('未配置任何渠道时群发为空,测试通知返回明确错误', async () => {
    let called = 0
    global.fetch = async () => { called += 1; return { status: 200, ok: true } }
    const results = await notify.sendNotification('标题', '内容')
    assert.deepEqual(results, [])
    assert.equal(called, 0)

    const test = await notify.testNotification()
    assert.equal(test.ok, false)
    assert.match(test.error, /未配置任何通知渠道/)
  })

  it('三个渠道分别按各自协议发送,结果逐渠道回报', async () => {
    store.saveSettings({
      notify: {
        channels: {
          serverchan: { sendKey: 'SCT_key_1' },
          bark: { url: 'https://bark.example.com/', deviceKey: 'bark-device-key' },
          telegram: { botToken: 'tg-bot-token', chatId: '10086' },
        },
      },
    })
    const requests = []
    global.fetch = async (url, init) => {
      requests.push({ url: String(url), init })
      return { status: 200, ok: true, text: async () => 'ok' }
    }

    const results = await notify.sendNotification('签到汇总', '全部成功')
    assert.equal(results.length, 3)
    assert.ok(results.every((r) => r.ok === true))

    const sc = requests.find((r) => r.url.includes('sctapi.ftqq.com/SCT_key_1.send'))
    assert.ok(sc, '应调用 Server酱接口')
    assert.match(String(sc.init.body), /title=/)
    assert.match(String(sc.init.body), /desp=/)

    const bark = requests.find((r) => r.url === 'https://bark.example.com/push')
    assert.ok(bark, 'Bark 自建地址应去掉末尾斜杠后拼接 /push')
    assert.equal(JSON.parse(bark.init.body).device_key, 'bark-device-key')

    const tg = requests.find((r) => r.url.includes('api.telegram.org/bottg-bot-token/sendMessage'))
    assert.ok(tg, '应调用 Telegram sendMessage')
    const tgBody = JSON.parse(tg.init.body)
    assert.equal(tgBody.chat_id, '10086')
    assert.match(tgBody.text, /签到汇总/)
  })

  it('单个渠道失败不影响其他渠道,并回报失败原因', async () => {
    store.saveSettings({
      notify: {
        channels: {
          serverchan: { sendKey: 'key_fail' },
          telegram: { botToken: 'tg', chatId: '1' },
        },
      },
    })
    global.fetch = async (url) => {
      if (String(url).includes('sctapi.ftqq.com')) {
        return { status: 500, ok: false, text: async () => 'error' }
      }
      return { status: 200, ok: true, text: async () => 'ok' }
    }
    const results = await notify.sendNotification('标题', '内容')
    const sc = results.find((r) => r.channel === 'serverchan')
    const tg = results.find((r) => r.channel === 'telegram')
    assert.equal(sc.ok, false)
    assert.match(sc.error, /HTTP 500/)
    assert.equal(tg.ok, true)
  })

  it('onlyFail 模式全部成功时跳过推送,有失败时标题标明且有余额行', async () => {
    store.saveSettings({
      notify: {
        onlyFail: true,
        channels: { serverchan: { sendKey: 'key_only_fail' } },
      },
    })
    let bodies = []
    global.fetch = async (url, init) => {
      bodies.push(String(init.body))
      return { status: 200, ok: true, text: async () => 'ok' }
    }

    const skipped = await notify.sendCheckinSummary([
      { platform: 'trae', accountName: '大号', ok: true, already: false, message: '签到成功' },
    ])
    assert.equal(skipped.skipped, true)
    assert.equal(bodies.length, 0)

    // 写入一条余额快照,失败汇总末尾应带上
    const acc = store.addAccount({ platform: 'trae', name: '大号', credential: { token: 't' } })
    store.updateAccountBalance(acc.id, { label: '总余额', value: 88, unit: '分' })

    const sent = await notify.sendCheckinSummary([
      { platform: 'trae', accountName: '大号', ok: false, message: 'token 已过期' },
    ], { attempt: 2 })
    assert.equal(bodies.length, 1)
    assert.ok(sent.sent?.[0]?.ok)
    const text = decodeURIComponent(bodies[0].replace(/\+/g, ' '))
    assert.match(text, /有失败/)
    assert.match(text, /第2次/)
    assert.match(text, /当前余额/)
    assert.match(text, /总余额 88分/)
  })

  it('空结果不推送', async () => {
    const res = await notify.sendCheckinSummary([])
    assert.equal(res.skipped, true)
  })

  it('5xx/网络异常会自动重试一次,4xx 配置错误不重试', async () => {
    store.saveSettings({
      notify: { channels: { serverchan: { sendKey: 'retry_key' } } },
    })

    // 1. 首次 500,重试后成功
    let scCalls = 0
    global.fetch = async () => {
      scCalls += 1
      return scCalls === 1
        ? { status: 500, ok: false, text: async () => 'err' }
        : { status: 200, ok: true, text: async () => 'ok' }
    }
    const recovered = await notify.sendNotification('标题', '内容')
    assert.equal(scCalls, 2, '5xx 应重试一次')
    assert.equal(recovered[0].ok, true)

    // 2. 400 属于配置/参数错误,不重试
    let badCalls = 0
    global.fetch = async () => {
      badCalls += 1
      return { status: 400, ok: false, text: async () => 'bad request' }
    }
    const failed = await notify.sendNotification('标题', '内容')
    assert.equal(badCalls, 1, '4xx 不应重试')
    assert.equal(failed[0].ok, false)
    assert.match(failed[0].error, /HTTP 400/)

    // 3. 网络异常重试后仍失败:回报最后一次错误
    let netCalls = 0
    global.fetch = async () => {
      netCalls += 1
      throw new Error('socket hang up')
    }
    const netFailed = await notify.sendNotification('标题', '内容')
    assert.equal(netCalls, 2, '网络异常应重试一次')
    assert.equal(netFailed[0].ok, false)
  })
})
