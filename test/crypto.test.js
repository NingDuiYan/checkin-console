'use strict'

const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const crypto = require('../lib/crypto')

describe('lib/crypto', () => {
  let tmpDir
  let prevKeystoreDir

  beforeEach(() => {
    prevKeystoreDir = process.env.CHECKIN_KEYSTORE_DIR
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkin-crypto-'))
    process.env.CHECKIN_KEYSTORE_DIR = tmpDir
    crypto.resetKeyCache()
  })

  afterEach(() => {
    if (prevKeystoreDir === undefined) delete process.env.CHECKIN_KEYSTORE_DIR
    else process.env.CHECKIN_KEYSTORE_DIR = prevKeystoreDir
    crypto.resetKeyCache()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('加密/解密往返一致,已加密内容不重复加密,非字符串原样返回', () => {
    const encrypted = crypto.encryptValue('hello_secret')
    assert.equal(crypto.isEncrypted(encrypted), true)
    assert.ok(!encrypted.includes('hello_secret'))
    assert.equal(crypto.decryptValue(encrypted), 'hello_secret')
    // 已是密文不再二次加密
    assert.equal(crypto.encryptValue(encrypted), encrypted)
    assert.equal(crypto.encryptValue(''), '')
    assert.equal(crypto.encryptValue(123), 123)
    assert.equal(crypto.decryptValue('plain_text'), 'plain_text')

    const cred = crypto.encryptCredential({ token: 't1', deviceId: 'd1', meta: { a: 1 } })
    assert.equal(crypto.isEncrypted(cred.token), true)
    assert.equal(crypto.isEncrypted(cred.deviceId), true)
    assert.deepEqual(cred.meta, { a: 1 })
    assert.deepEqual(crypto.decryptCredential(cred), { token: 't1', deviceId: 'd1', meta: { a: 1 } })
  })

  it('首次生成钥匙串走原子写入,不残留临时文件', () => {
    const encrypted = crypto.encryptValue('atomic_check')
    assert.ok(encrypted.startsWith('enc:v1:'))
    const keystore = crypto.keystoreFile()
    assert.equal(fs.existsSync(keystore), true)
    const leftovers = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp'))
    assert.deepEqual(leftovers, [])
    const parsed = JSON.parse(fs.readFileSync(keystore, 'utf8'))
    assert.equal(parsed.algorithm, 'aes-256-gcm')
    assert.ok(parsed.key)
  })

  it('钥匙串损坏时保留原文件、不覆盖重写,并降级为明文', () => {
    const keystore = crypto.keystoreFile()
    const broken = '{broken json'
    fs.writeFileSync(keystore, broken, 'utf8')

    const value = crypto.encryptValue('fallback_plain')
    assert.equal(value, 'fallback_plain', '钥匙串不可用时降级明文,不丢数据')
    assert.equal(fs.readFileSync(keystore, 'utf8'), broken, '损坏的钥匙串不应被覆盖')
  })

  it('钥匙串密钥长度异常时同样保留原文件并降级', () => {
    const keystore = crypto.keystoreFile()
    const invalid = JSON.stringify({ version: 1, algorithm: 'aes-256-gcm', key: 'short' })
    fs.writeFileSync(keystore, invalid, 'utf8')

    assert.equal(crypto.encryptValue('x'), 'x')
    assert.equal(fs.readFileSync(keystore, 'utf8'), invalid)
  })
})
