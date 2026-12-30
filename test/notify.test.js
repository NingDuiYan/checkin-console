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

  beforeEach(() => {
    prevDataDir = process.env.DATA_DIR
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkin-notify-'))
    process.env.DATA_DIR = tmpDir
    realFetch = global.fetch
  })

  afterEach(() => {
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
})
