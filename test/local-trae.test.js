'use strict'

const { describe, it, afterEach } = require('node:test')
const assert = require('node:assert/strict')

const childProcess = require('node:child_process')
const { readLocalTraeCredential } = require('../lib/local/trae')

describe('lib/local/trae', () => {
  const realExecFile = childProcess.execFile

  afterEach(() => {
    childProcess.execFile = realExecFile
  })

  it('解析脚本输出的 TOKEN 与 DEVICE_ID', async () => {
    childProcess.execFile = (cmd, args, opts, cb) => {
      cb(null, 'TOKEN:trae_tok_1\nDEVICE_ID:dev_1\n', '[OK] ok\n')
    }
    const cred = await readLocalTraeCredential()
    assert.deepEqual(cred, { token: 'trae_tok_1', deviceId: 'dev_1' })
  })

  it('脚本失败时优先提取 [FAIL] 行作为错误原因,并标记 400', async () => {
    childProcess.execFile = (cmd, args, opts, cb) => {
      const err = new Error('Command failed')
      cb(err, '', '[FAIL] 未找到 storage.json\n请确认已登录\n')
    }
    await assert.rejects(readLocalTraeCredential(), (e) => {
      assert.equal(e.message, '未找到 storage.json')
      assert.equal(e.status, 400)
      return true
    })
  })

  it('脚本成功但未输出 TOKEN 时给出明确提示', async () => {
    childProcess.execFile = (cmd, args, opts, cb) => {
      cb(null, 'DEVICE_ID:dev_only\n', '')
    }
    await assert.rejects(readLocalTraeCredential(), (e) => {
      assert.match(e.message, /未读取到 token/)
      assert.equal(e.status, 400)
      return true
    })
  })
})
