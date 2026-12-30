'use strict'

const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const store = require('../lib/store')

describe('lib/store', () => {
  let tmpDir
  let prevDataDir

  beforeEach(() => {
    prevDataDir = process.env.DATA_DIR
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkin-store-'))
    process.env.DATA_DIR = tmpDir
  })

  afterEach(() => {
    if (prevDataDir === undefined) delete process.env.DATA_DIR
    else process.env.DATA_DIR = prevDataDir
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('支持账号的增、查、改、删且无残留临时文件', () => {
    assert.deepEqual(store.loadAccounts(), [])

    const a = store.addAccount({
      platform: 'trae',
      name: '主号',
      credential: { token: 'tok_1', deviceId: 'dev_1' },
    })
    assert.ok(a.id)
    assert.equal(store.getAccount(a.id).name, '主号')

    // 记录一次失败结果后更新凭证:应清除旧失败标注,保留原 id 与 createdAt
    store.updateAccountResult(a.id, { ok: false, expired: true, message: 'token 已过期' })
    assert.equal(store.getAccount(a.id).lastCheckin.ok, false)
    assert.equal(store.getAccount(a.id).lastCheckin.expired, true)

    const updated = store.updateAccount(a.id, {
      name: '主号-新',
      credential: { token: 'tok_2', deviceId: 'dev_2' },
    })
    assert.equal(updated.id, a.id)
    assert.equal(updated.createdAt, a.createdAt)
    assert.equal(updated.name, '主号-新')
    assert.equal(updated.credential.token, 'tok_2')
    assert.equal(updated.lastCheckin, undefined)

    // 记录成功结果后再仅改备注名:应保留成功标注
    store.updateAccountResult(a.id, { ok: true, already: false, message: '签到成功' })
    const renamed = store.updateAccount(a.id, { name: '主号-终版' })
    assert.equal(renamed.lastCheckin.ok, true)

    assert.equal(store.removeAccount(a.id), true)
    assert.equal(store.removeAccount(a.id), false)
    assert.equal(store.getAccount(a.id), null)

    const leftovers = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp'))
    assert.deepEqual(leftovers, [])
  })

  it('损坏或非预期类型的 JSON 文件按兜底值安全读取', () => {
    fs.writeFileSync(path.join(tmpDir, 'accounts.json'), '{broken json', 'utf8')
    fs.writeFileSync(path.join(tmpDir, 'history.json'), '{"not":"array"}', 'utf8')
    fs.writeFileSync(path.join(tmpDir, 'state.json'), '[]', 'utf8')
    fs.writeFileSync(path.join(tmpDir, 'settings.json'), 'null', 'utf8')

    assert.deepEqual(store.loadAccounts(), [])
    assert.deepEqual(store.loadHistory(), [])
    assert.deepEqual(store.loadState(), {})
    assert.deepEqual(store.loadSettings(), {})

    // 写入恢复正常
    store.appendHistory({ accountId: '1', accountName: 'a', platform: 'trae', ok: true, message: 'ok' })
    assert.equal(store.loadHistory().length, 1)
  })

  it('历史记录自动裁剪到上限(最新在前)', () => {
    // 直接写入超量历史再追加一条,避免上千次文件写入拖慢测试
    const bulk = Array.from({ length: store.HISTORY_LIMIT + 5 }, (_, i) => ({
      accountId: 'a1',
      accountName: `old-${i}`,
      platform: 'trae',
      ok: true,
      message: '',
      time: new Date().toISOString(),
    }))
    fs.writeFileSync(path.join(tmpDir, 'history.json'), JSON.stringify(bulk), 'utf8')

    store.appendHistory({ accountId: 'a1', accountName: 'newest', platform: 'trae', ok: true, message: '' })
    const all = store.loadHistory(store.HISTORY_LIMIT + 10)
    assert.equal(all.length, store.HISTORY_LIMIT)
    assert.equal(all[0].accountName, 'newest')
  })

  it('凭证以密文落盘,读回自动解密,旧明文账号下次写入时迁移', () => {
    const acc = store.addAccount({
      platform: 'trae',
      name: '加密号',
      credential: { token: 'plain_token_123456' },
    })

    const raw = fs.readFileSync(path.join(tmpDir, 'accounts.json'), 'utf8')
    assert.ok(!raw.includes('plain_token_123456'), '账号文件不应出现明文凭证')
    assert.match(raw, /enc:v1:/)
    assert.equal(store.getAccount(acc.id).credential.token, 'plain_token_123456')

    // 旧版明文账号:先能正常读取,再在写入时自动加密
    fs.writeFileSync(path.join(tmpDir, 'accounts.json'), JSON.stringify([{
      id: 'legacy',
      platform: 'trae',
      name: '旧号',
      credential: { token: 'legacy_plain_token' },
      createdAt: new Date().toISOString(),
    }]), 'utf8')
    assert.equal(store.getAccount('legacy').credential.token, 'legacy_plain_token')

    store.updateAccountResult('legacy', { ok: true, message: 'ok' })
    const migrated = fs.readFileSync(path.join(tmpDir, 'accounts.json'), 'utf8')
    assert.ok(!migrated.includes('legacy_plain_token'), '写入后应迁移为密文')
    assert.equal(store.getAccount('legacy').credential.token, 'legacy_plain_token')
  })

  it('loadAccountsMeta 返回不含凭证的元数据', () => {
    const acc = store.addAccount({
      platform: 'trae',
      name: '元数据号',
      credential: { token: 'meta_secret_token' },
    })
    store.updateAccountResult(acc.id, { ok: true, message: 'ok' })

    const meta = store.loadAccountsMeta()
    assert.equal(meta.length, 1)
    assert.equal(meta[0].id, acc.id)
    assert.equal(meta[0].name, '元数据号')
    assert.equal(meta[0].lastCheckin.ok, true)
    assert.equal(meta[0].credential, undefined, '元数据不应包含凭证')
    assert.ok(!JSON.stringify(meta).includes('meta_secret_token'))
  })

  it('更新签到结果/余额不改动已有凭证密文,余额支持批量一次写盘', () => {
    const a1 = store.addAccount({ platform: 'trae', name: '号1', credential: { token: 'tok_a1' } })
    const a2 = store.addAccount({ platform: 'trae', name: '号2', credential: { token: 'tok_a2' } })
    const rawBefore = JSON.parse(fs.readFileSync(path.join(tmpDir, 'accounts.json'), 'utf8'))
    const cipherBefore = rawBefore.map((a) => a.credential.token)
    assert.ok(cipherBefore.every((v) => String(v).startsWith('enc:v1:')))

    store.updateAccountResult(a1.id, { ok: true, message: 'ok' })
    const rawAfterResult = JSON.parse(fs.readFileSync(path.join(tmpDir, 'accounts.json'), 'utf8'))
    assert.deepEqual(rawAfterResult.map((a) => a.credential.token), cipherBefore, '只更新结果不应重新加密凭证')

    store.updateAccountBalances({
      [a1.id]: { label: '总积分', value: 100, unit: '分' },
      [a2.id]: { label: '剩余额度', value: 20, unit: '元' },
    })
    const rawAfterBalance = JSON.parse(fs.readFileSync(path.join(tmpDir, 'accounts.json'), 'utf8'))
    assert.deepEqual(rawAfterBalance.map((a) => a.credential.token), cipherBefore, '批量更新余额不应重新加密凭证')
    assert.equal(store.getAccount(a1.id).lastBalance.value, 100)
    assert.equal(store.getAccount(a2.id).lastBalance.label, '剩余额度')
  })

  it('元数据/状态/设置读取带解析缓存,写入后立即失效且不被调用方修改污染', () => {
    const acc = store.addAccount({ platform: 'trae', name: '缓存号', credential: { token: 'cache_tok' } })

    // 连续读取返回独立对象:外部改动第一个不影响后续读取
    const m1 = store.loadAccountsMeta()
    const m2 = store.loadAccountsMeta()
    assert.notEqual(m1[0], m2[0])
    m1[0].name = '被外部修改'
    assert.equal(store.loadAccountsMeta()[0].name, '缓存号')

    // 写入后缓存立即失效,能读到最新值
    store.updateAccountResult(acc.id, { ok: true, message: 'ok' })
    assert.equal(store.loadAccountsMeta()[0].lastCheckin.ok, true)

    store.saveState({ lastRunDate: '2026-01-01', lastAttempts: 1 })
    const s1 = store.loadState()
    assert.equal(s1.lastRunDate, '2026-01-01')
    s1.lastAttempts = 99
    assert.equal(store.loadState().lastAttempts, 1, '修改返回的状态对象不应污染缓存')
    store.updateState({ lastAttempts: 2 })
    assert.equal(store.loadState().lastRunDate, '2026-01-01')
    assert.equal(store.loadState().lastAttempts, 2)

    store.saveSettings({ onlyFail: true, notify: { channels: {} } })
    assert.equal(store.loadSettings().onlyFail, true)
    store.saveSettings({ onlyFail: false, notify: { channels: {} } })
    assert.equal(store.loadSettings().onlyFail, false)
  })
})
