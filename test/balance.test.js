'use strict'

const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const store = require('../lib/store')
const adapters = require('../lib/adapters')
const balance = require('../lib/balance')

describe('lib/balance', () => {
  let tmpDir
  let prevDataDir
  let calls

  beforeEach(() => {
    prevDataDir = process.env.DATA_DIR
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkin-balance-'))
    process.env.DATA_DIR = tmpDir
    calls = 0
    adapters.register({
      id: '_balance_mock',
      name: 'BalanceMock',
      credentialSchema: [],
      async checkin() { return { ok: true, message: 'ok' } },
      async fetchBalance() {
        calls += 1
        await new Promise((resolve) => setTimeout(resolve, 20))
        return { ok: true, label: '总积分', value: 123, unit: '分' }
      },
    })
    store.addAccount({ platform: '_balance_mock', name: '余额号', credential: { tag: 'b1' } })
    balance.clearCache()
  })

  afterEach(() => {
    balance.clearCache()
    if (prevDataDir === undefined) delete process.env.DATA_DIR
    else process.env.DATA_DIR = prevDataDir
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('并发非 force 查询复用进行中的请求,只打一次平台', async () => {
    const [r1, r2] = await Promise.all([balance.queryBalances(), balance.queryBalances()])
    assert.equal(calls, 1)
    assert.equal(Object.values(r1)[0].ok, true)
    assert.equal(Object.values(r2)[0].ok, true)
  })

  it('并发的 force 查询只触发一次平台请求,随后复用缓存不重复请求', async () => {
    const [r1, r2] = await Promise.all([
      balance.queryBalances({ force: true }),
      balance.queryBalances({ force: true }),
    ])
    assert.equal(calls, 1, '同时到达的 force 刷新应复用同一任务')
    assert.equal(Object.values(r1)[0].ok, true)
    assert.equal(Object.values(r2)[0].ok, true)

    // 缓存命中后普通查询不再请求平台
    await balance.queryBalances()
    assert.equal(calls, 1)

    // 再次 force 才真正重新拉取
    await balance.queryBalances({ force: true })
    assert.equal(calls, 2)
  })

  it('force 请求遇到进行中的普通查询时,等它结束后再强制刷新', async () => {
    balance.clearCache()
    const normal = balance.queryBalances()
    const forced = balance.queryBalances({ force: true })
    const [r1, r2] = await Promise.all([normal, forced])
    assert.equal(calls, 2, '普通查询与强制刷新各请求一次平台')
    assert.equal(Object.values(r1)[0].ok, true)
    assert.equal(Object.values(r2)[0].ok, true)
  })

  it('查询成功后余额写入账号文件', async () => {
    const res = await balance.queryBalances({ force: true })
    const id = Object.keys(res)[0]
    assert.equal(store.getAccount(id).lastBalance.value, 123)
  })
})
