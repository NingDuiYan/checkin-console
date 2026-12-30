#!/usr/bin/env node
/**
 * 单实例锁:同一个数据目录只允许一个服务进程运行
 *
 * 两个服务同时跑会各自补签、各自写 history/state,并重复请求平台接口。
 * 这里在 DATA_DIR 下写 .instance.lock(pid + 启动时间),
 * 启动时若锁里的进程仍存活则拒绝启动;进程已不在(异常退出残留)则直接接管。
 */
'use strict'

const fs = require('fs')
const path = require('path')

const store = require('./store')

const LOCK_NAME = '.instance.lock'

// 当前进程是否持有锁,避免重复释放误删别人的锁
let held = false

/**
 * 锁文件路径(跟随 DATA_DIR,便于多数据目录并行调试)
 * @returns {string}
 */
function lockFile() {
  return path.join(store.getDataDir(), LOCK_NAME)
}

/**
 * 判断进程是否存活
 * signal 0 不发送信号,只做存在性检查;EPERM 说明进程存在但无权限,同样视为存活
 * @param {number} pid
 * @returns {boolean}
 */
function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

/**
 * 以独占方式创建锁文件(flag: 'wx'),避免「检查存在 -> 写入」两步之间的并发竞争
 * 若文件已存在:持有进程存活则拒绝;残留/损坏/本进程旧锁则清理后重试一次
 * @param {string} file
 * @param {(pid: number) => boolean} isAlive
 * @returns {{ok: true} | {ok: false, error: string}}
 */
function writeLockExclusive(file, isAlive) {
  const payload = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }, null, 2)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(file, payload, { encoding: 'utf8', flag: 'wx' })
      return { ok: true }
    } catch (e) {
      if (e.code !== 'EEXIST') {
        return { ok: false, error: `写入实例锁失败:${e.message}` }
      }
      let info = null
      try {
        info = JSON.parse(fs.readFileSync(file, 'utf8'))
      } catch {
        // 锁文件损坏(写一半被杀)按残留处理,直接接管
        info = null
      }
      const pid = Number(info?.pid)
      if (pid && pid !== process.pid && isAlive(pid)) {
        return { ok: false, error: `已有签到服务在运行(pid ${pid}),请先关闭后再启动` }
      }
      try {
        fs.unlinkSync(file)
      } catch (unlinkErr) {
        if (unlinkErr.code !== 'ENOENT') {
          return { ok: false, error: `写入实例锁失败:${unlinkErr.message}` }
        }
      }
    }
  }
  return { ok: false, error: '写入实例锁失败:锁文件被并发占用' }
}

/**
 * 申请实例锁
 * @param {{isAlive?: (pid: number) => boolean}} [options] isAlive 便于测试注入
 * @returns {{ok: true} | {ok: false, error: string}}
 */
function acquireInstanceLock(options = {}) {
  const isAlive = typeof options.isAlive === 'function' ? options.isAlive : isPidAlive
  const file = lockFile()
  try {
    fs.mkdirSync(store.getDataDir(), { recursive: true })
  } catch (e) {
    return { ok: false, error: `写入实例锁失败:${e.message}` }
  }
  const result = writeLockExclusive(file, isAlive)
  if (result.ok) held = true
  return result
}

/**
 * 释放实例锁(仅当锁仍属于当前进程时删除,避免误删后续进程的锁)
 */
function releaseInstanceLock() {
  if (!held) return
  held = false
  const file = lockFile()
  try {
    const info = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (Number(info?.pid) === process.pid) fs.rmSync(file, { force: true })
  } catch {
    // 锁文件已不存在或不可解析,无需处理
  }
}

module.exports = { acquireInstanceLock, releaseInstanceLock, isPidAlive }
