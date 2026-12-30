'use strict'

const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const { acquireInstanceLock, releaseInstanceLock } = require('../lib/lock')

describe('lib/lock', () => {
  let tmpDir
  let prevDataDir

  beforeEach(() => {
    prevDataDir = process.env.DATA_DIR
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkin-lock-'))
    process.env.DATA_DIR = tmpDir
  })

  afterEach(() => {
    releaseInstanceLock()
    if (prevDataDir === undefined) delete process.env.DATA_DIR
    else process.env.DATA_DIR = prevDataDir
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  const lockFile = () => path.join(tmpDir, '.instance.lock')

  it('首次启动写入锁文件,释放后删除', () => {
    const first = acquireInstanceLock()
    assert.equal(first.ok, true)
    assert.equal(fs.existsSync(lockFile()), true)
    assert.equal(JSON.parse(fs.readFileSync(lockFile(), 'utf8')).pid, process.pid)

    releaseInstanceLock()
    assert.equal(fs.existsSync(lockFile()), false)
  })

  it('检测到存活进程时拒绝启动且不覆盖原锁文件', () => {
    fs.writeFileSync(lockFile(), JSON.stringify({ pid: 4321, startedAt: new Date().toISOString() }), 'utf8')
    const res = acquireInstanceLock({ isAlive: () => true })
    assert.equal(res.ok, false)
    assert.match(res.error, /已有签到服务在运行/)
    assert.equal(JSON.parse(fs.readFileSync(lockFile(), 'utf8')).pid, 4321)
  })

  it('残留锁(进程已退出)与损坏锁文件可直接接管', () => {
    fs.writeFileSync(lockFile(), JSON.stringify({ pid: 4321 }), 'utf8')
    assert.equal(acquireInstanceLock({ isAlive: () => false }).ok, true)
    releaseInstanceLock()

    fs.writeFileSync(lockFile(), '{broken', 'utf8')
    assert.equal(acquireInstanceLock({ isAlive: () => true }).ok, true)
    releaseInstanceLock()
  })

  it('同一进程重复申请锁时接管自身旧锁', () => {
    assert.equal(acquireInstanceLock().ok, true)
    assert.equal(acquireInstanceLock().ok, true)
    assert.equal(JSON.parse(fs.readFileSync(lockFile(), 'utf8')).pid, process.pid)
    releaseInstanceLock()
    assert.equal(fs.existsSync(lockFile()), false)
  })
})
