'use strict'

const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const store = require('../lib/store')
const settings = require('../lib/settings')

describe('lib/settings', () => {
  let tmpDir
  let prevDataDir

  beforeEach(() => {
    prevDataDir = process.env.DATA_DIR
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkin-settings-'))
    process.env.DATA_DIR = tmpDir
  })

  afterEach(() => {
    if (prevDataDir === undefined) delete process.env.DATA_DIR
    else process.env.DATA_DIR = prevDataDir
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('通知 secret 字段以密文落盘,读回自动解密,非 secret 字段与非 notify 配置保持明文', () => {
    const res = settings.applySettingsPatch({
      onlyFail: true,
      channels: {
        serverchan: { sendKey: 'SCT_secret_111' },
        bark: { url: 'https://bark.example.com', deviceKey: 'bark_secret_222' },
        telegram: { botToken: 'tg_secret_333', chatId: '123456' },
      },
    })
    assert.equal(res.ok, true)

    const raw = fs.readFileSync(path.join(tmpDir, 'settings.json'), 'utf8')
    for (const secret of ['SCT_secret_111', 'bark_secret_222', 'tg_secret_333', '123456']) {
      assert.ok(!raw.includes(secret), `settings.json 不应出现明文 ${secret}`)
    }
    // 非 secret 的自建地址保持明文
    assert.ok(raw.includes('https://bark.example.com'))
    assert.match(raw, /enc:v1:/)

    const loaded = store.loadSettings().notify
    assert.equal(loaded.onlyFail, true)
    assert.equal(loaded.channels.serverchan.sendKey, 'SCT_secret_111')
    assert.equal(loaded.channels.bark.url, 'https://bark.example.com')
    assert.equal(loaded.channels.bark.deviceKey, 'bark_secret_222')
    assert.equal(loaded.channels.telegram.botToken, 'tg_secret_333')
    assert.equal(loaded.channels.telegram.chatId, '123456')
  })

  it('兼容读取旧版明文 settings.json,下次保存时迁移为密文', () => {
    fs.writeFileSync(path.join(tmpDir, 'settings.json'), JSON.stringify({
      onlyFail: false,
      notify: { channels: { serverchan: { sendKey: 'legacy_plain_key' } } },
    }), 'utf8')
    assert.equal(store.loadSettings().notify.channels.serverchan.sendKey, 'legacy_plain_key')

    // 只改调度也要把旧明文通知密钥顺带迁移为密文
    const res = settings.applySettingsPatch({
      schedule: { enabled: true, hour: 7, minute: 0, retryIntervalMinutes: 30, maxAttempts: 3 },
    })
    assert.equal(res.ok, true)
    const raw = fs.readFileSync(path.join(tmpDir, 'settings.json'), 'utf8')
    assert.ok(!raw.includes('legacy_plain_key'))
    assert.equal(store.loadSettings().notify.channels.serverchan.sendKey, 'legacy_plain_key')
  })

  it('secret 留空保留原值、只改 onlyFail 不清空渠道、非法调度不写盘', () => {
    settings.applySettingsPatch({
      channels: {
        serverchan: { sendKey: 'keep_me_key' },
        bark: { url: 'https://bark.local', deviceKey: 'keep_device_key' },
      },
    })

    // 只提交 onlyFail:原有渠道配置(含非 secret 地址)必须保留
    let res = settings.applySettingsPatch({ onlyFail: true })
    assert.equal(res.ok, true)
    let notify = store.loadSettings().notify
    assert.equal(notify.onlyFail, true)
    assert.equal(notify.channels.serverchan.sendKey, 'keep_me_key')
    assert.equal(notify.channels.bark.url, 'https://bark.local')

    // secret 字段留空提交:保持原值
    res = settings.applySettingsPatch({ channels: { serverchan: { sendKey: '' } } })
    assert.equal(res.ok, true)
    notify = store.loadSettings().notify
    assert.equal(notify.channels.serverchan.sendKey, 'keep_me_key')

    // 非法调度:返回错误且不覆盖已保存的调度配置
    const before = fs.readFileSync(path.join(tmpDir, 'settings.json'), 'utf8')
    res = settings.applySettingsPatch({
      onlyFail: false,
      schedule: { enabled: true, hour: 99, minute: 0, retryIntervalMinutes: 30, maxAttempts: 3 },
    })
    assert.equal(res.ok, false)
    assert.match(res.error, /小时/)
    assert.equal(fs.readFileSync(path.join(tmpDir, 'settings.json'), 'utf8'), before)
    assert.equal(store.loadSettings().notify.onlyFail, true)
  })

  it('getPublicSettings 不回显 secret 明文且正确标记 configured', () => {
    settings.applySettingsPatch({
      onlyFail: true,
      channels: {
        serverchan: { sendKey: 'public_hide_key' },
        telegram: { botToken: 'bot_token_hidden' },
      },
    })
    const pub = settings.getPublicSettings()
    const text = JSON.stringify(pub)
    assert.ok(!text.includes('public_hide_key'))
    assert.ok(!text.includes('bot_token_hidden'))
    assert.equal(pub.onlyFail, true)

    const sc = pub.channels.find((c) => c.id === 'serverchan')
    assert.equal(sc.fields[0].configured, true)
    const tg = pub.channels.find((c) => c.id === 'telegram')
    assert.equal(tg.fields.find((f) => f.key === 'botToken').configured, true)
    assert.equal(tg.fields.find((f) => f.key === 'chatId').configured, false)
    assert.ok(pub.schedule.hour >= 0)
  })
})
