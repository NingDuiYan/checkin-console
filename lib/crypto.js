#!/usr/bin/env node
/**
 * 凭证加密:accounts.json 里的凭证字段以 AES-256-GCM 密文保存
 *
 * 密钥放在独立钥匙串文件(默认 %APPDATA%\auto-checkin-server\keystore.json),
 * 不随 data/ 一起备份或拷贝,这样即使 data/ 被误传,凭证也不可直接使用。
 * 兼容旧的明文凭证:读取时原样返回,下次写回时自动迁移为密文。
 * 任何加密/解密异常都退化为原文,绝不因加密问题丢数据。
 */
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')

// 密文前缀,带版本号便于后续换算法
const PREFIX = 'enc:v1:'
const ALGORITHM = 'aes-256-gcm'
const KEY_BYTES = 32
const IV_BYTES = 12

let cachedKey = null
let warnedFile = false

/**
 * 只提示一次,避免每次读写账号都刷屏
 * @param {string} message
 */
function warnOnce(message) {
  if (warnedFile) return
  warnedFile = true
  console.warn(`[crypto] ${message}`)
}

/**
 * 钥匙串目录
 * 设置了 DATA_DIR(测试/隔离运行)时跟随数据目录,避免污染真实用户目录与真实密钥
 * @returns {string}
 */
function keystoreDir() {
  if (process.env.CHECKIN_KEYSTORE_DIR) return path.resolve(process.env.CHECKIN_KEYSTORE_DIR)
  if (process.env.DATA_DIR) return path.resolve(process.env.DATA_DIR)
  const base = process.env.APPDATA || path.join(os.homedir(), '.config')
  return path.join(base, 'auto-checkin-server')
}

/**
 * 钥匙串文件路径
 * @returns {string}
 */
function keystoreFile() {
  return path.join(keystoreDir(), 'keystore.json')
}

/**
 * 读取或首次创建密钥;不可用时返回 null(调用方退化为明文)
 * @returns {Buffer|null}
 */
function loadKey() {
  if (cachedKey) return cachedKey
  const file = keystoreFile()
  try {
    if (fs.existsSync(file)) {
      let raw
      try {
        raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      } catch (e) {
        // 损坏的钥匙串绝不覆盖重写:覆盖会丢旧密钥,已有密文永久不可解;保留原文件供人工恢复
        warnOnce(`钥匙串文件损坏(${e.message}),已保留原文件;凭证暂以明文保存`)
        return null
      }
      const key = Buffer.from(String(raw?.key || ''), 'base64')
      if (key.length === KEY_BYTES) {
        cachedKey = key
        return cachedKey
      }
      warnOnce('钥匙串文件格式异常(密钥长度不符),已保留原文件;凭证暂以明文保存')
      return null
    }
    const key = crypto.randomBytes(KEY_BYTES)
    fs.mkdirSync(keystoreDir(), { recursive: true })
    // 原子写入:先写临时文件再 rename,避免首次生成中途被杀留下损坏钥匙串
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(
      tmp,
      JSON.stringify({ version: 1, algorithm: ALGORITHM, key: key.toString('base64') }, null, 2),
      { encoding: 'utf8', mode: 0o600 },
    )
    fs.renameSync(tmp, file)
    cachedKey = key
    return cachedKey
  } catch (e) {
    warnOnce(`钥匙串不可用(${e.message}),凭证将以明文保存`)
    return null
  }
}

/**
 * 是否为密文
 * @param {*} value
 * @returns {boolean}
 */
function isEncrypted(value) {
  return typeof value === 'string' && value.startsWith(PREFIX)
}

/**
 * 加密单个字符串
 * @param {string} plain
 * @returns {string}
 */
function encryptValue(plain) {
  if (typeof plain !== 'string' || plain === '' || isEncrypted(plain)) return plain
  const key = loadKey()
  if (!key) return plain
  try {
    const iv = crypto.randomBytes(IV_BYTES)
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv)
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    return `${PREFIX}${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${data.toString('base64')}`
  } catch (e) {
    console.warn(`[crypto] 凭证加密失败(${e.message}),本条以明文保存`)
    return plain
  }
}

/**
 * 解密单个字符串;无法解密时保留原文,避免把数据改坏
 * @param {string} value
 * @returns {string}
 */
function decryptValue(value) {
  if (!isEncrypted(value)) return value
  const key = loadKey()
  if (!key) return value
  try {
    const [ivB64, tagB64, dataB64] = value.slice(PREFIX.length).split(':')
    const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, 'base64'))
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8')
  } catch (e) {
    console.warn(`[crypto] 凭证解密失败(${e.message}),保留原值`)
    return value
  }
}

/**
 * 逐字段加密凭证对象(凭证结构是扁平字符串字段)
 * @param {object} credential
 * @returns {object}
 */
function encryptCredential(credential) {
  if (!credential || typeof credential !== 'object') return credential
  const out = {}
  for (const [k, v] of Object.entries(credential)) {
    out[k] = typeof v === 'string' ? encryptValue(v) : v
  }
  return out
}

/**
 * 逐字段解密凭证对象
 * @param {object} credential
 * @returns {object}
 */
function decryptCredential(credential) {
  if (!credential || typeof credential !== 'object') return credential
  const out = {}
  for (const [k, v] of Object.entries(credential)) {
    out[k] = typeof v === 'string' ? decryptValue(v) : v
  }
  return out
}

/** 清空密钥缓存(仅测试用:切换钥匙串目录后重新加载) */
function resetKeyCache() {
  cachedKey = null
  warnedFile = false
}

module.exports = {
  isEncrypted,
  encryptValue,
  decryptValue,
  encryptCredential,
  decryptCredential,
  keystoreFile,
  resetKeyCache,
}
