'use strict'

const { describe, it, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const tokenScript = require('../scripts/decrypt-token')

describe('scripts/decrypt-token', () => {
  let tmpDir

  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
    tmpDir = null
  })

  /**
   * 按脚本里的逆向算法构造一份合法密文:
   * 6 字节头部 + 32 字节随机数 + AES-128-CBC(sha512(plaintext) + plaintext)
   */
  function encryptPayload(plaintext, header = tokenScript.HEADER_AES) {
    const random = crypto.randomBytes(32)
    const salt = tokenScript.xorSalt(tokenScript.SALT_A, tokenScript.SALT_B)
    const first = crypto.createHash('sha512').update(random).digest()
    const derived = crypto.createHash('sha512').update(Buffer.concat([first, salt])).digest()
    const key = derived.subarray(0, 16)
    const iv = derived.subarray(16, 32)

    const hash = crypto.createHash('sha512').update(plaintext).digest()
    const cipher = crypto.createCipheriv('aes-128-cbc', key, iv)
    const encrypted = Buffer.concat([cipher.update(Buffer.concat([hash, Buffer.from(plaintext)])), cipher.final()])
    return Buffer.concat([header, random, encrypted]).toString('base64')
  }

  it('解密合法密文得到明文 JSON,且支持两种加密头部', () => {
    const payload = JSON.stringify({ token: 'demo_tok', accessToken: 'demo_access' })
    for (const header of [tokenScript.HEADER_AES, tokenScript.HEADER_AES_PRIVATE]) {
      const encoded = encryptPayload(payload, header)
      assert.equal(tokenScript.decryptTraeStorageValue(encoded), payload)
    }
  })

  it('密文异常时抛出明确错误', () => {
    // 头部不支持
    const badHeader = Buffer.concat([Buffer.from([1, 2, 3, 4, 5, 6]), crypto.randomBytes(120)]).toString('base64')
    assert.throws(() => tokenScript.decryptTraeStorageValue(badHeader), /不支持的加密头部格式/)
    // 密文过短
    assert.throws(() => tokenScript.decryptTraeStorageValue(Buffer.from('short').toString('base64')), /密文太短/)
    // 明文被篡改:解密或 SHA-512 完整性校验必须失败
    const payload = JSON.stringify({ token: 'x' })
    const tampered = Buffer.from(encryptPayload(payload), 'base64')
    tampered[tampered.length - 1] ^= 0xff
    assert.throws(
      () => tokenScript.decryptTraeStorageValue(tampered.toString('base64')),
      (e) => e instanceof Error && e.message !== '',
    )
  })

  it('extractDeviceId 按 icube-dc > devDeviceId > machineId 哈希逐级回退', () => {
    assert.equal(tokenScript.extractDeviceId({ 'iCubeAuthInfo://icube-dc:dc123': 'x' }, '/nope'), 'dc123')
    assert.equal(tokenScript.extractDeviceId({ 'telemetry.devDeviceId': 'dev-x' }, '/nope'), 'dev-x')
    const hashed = tokenScript.extractDeviceId({ 'telemetry.machineId': 'mach-1' }, '/nope')
    assert.equal(hashed, crypto.createHash('sha256').update('mach-1').digest('hex').slice(0, 32))
    assert.equal(tokenScript.extractDeviceId({}, '/nope'), '')
  })

  it('命令行读取明文 storage.json 并输出 TOKEN 与 DEVICE_ID', () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkin-trae-'))
    const storagePath = path.join(tmpDir, 'storage.json')
    fs.writeFileSync(storagePath, JSON.stringify({
      [tokenScript.AUTH_STORAGE_KEY]: JSON.stringify({ token: 'cli_demo_token' }),
      'telemetry.devDeviceId': 'cli_device_1',
    }), 'utf8')

    const res = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'decrypt-token.js')], {
      encoding: 'utf8',
      env: { ...process.env, TRAE_CHECKIN_STORAGE: storagePath },
    })
    assert.equal(res.status, 0, res.stderr)
    assert.match(res.stdout, /^TOKEN:cli_demo_token$/m)
    assert.match(res.stdout, /^DEVICE_ID:cli_device_1$/m)
  })
})
