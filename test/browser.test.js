'use strict'

const { describe, it, afterEach } = require('node:test')
const assert = require('node:assert/strict')

const browser = require('../lib/browser')

describe('lib/browser', () => {
  const realLaunch = browser.launchBrowser

  afterEach(async () => {
    await browser.closeSharedBrowser()
    browser.launchBrowser = realLaunch
  })

  const fakeBrowser = (state) => ({
    isConnected: () => state.connected !== false,
    close: async () => {
      state.connected = false
      state.closed = (state.closed || 0) + 1
    },
  })

  it('并发冷启动只拉起一个浏览器实例,所有调用共用同一个实例', async () => {
    let launches = 0
    const state = { connected: true }
    const instance = fakeBrowser(state)
    browser.launchBrowser = async () => {
      launches += 1
      await new Promise((resolve) => setTimeout(resolve, 20))
      return instance
    }

    const [b1, b2, b3] = await Promise.all([
      browser.getSharedBrowser(),
      browser.getSharedBrowser(),
      browser.getSharedBrowser(),
    ])
    assert.equal(launches, 1, '并发冷启动应只启动一次浏览器')
    assert.equal(b1, instance)
    assert.equal(b2, instance)
    assert.equal(b3, instance)
  })

  it('启动失败时清空进行中标记,后续调用可重新启动', async () => {
    let launches = 0
    browser.launchBrowser = async () => {
      launches += 1
      await new Promise((resolve) => setTimeout(resolve, 10))
      if (launches === 1) throw new Error('内核不可用')
      return fakeBrowser({ connected: true })
    }

    const results = await Promise.allSettled([browser.getSharedBrowser(), browser.getSharedBrowser()])
    assert.equal(launches, 1)
    assert.ok(results.every((r) => r.status === 'rejected'), '同时在等待的调用都应收到启动失败')

    const ok = await browser.getSharedBrowser()
    assert.ok(ok.isConnected())
    assert.equal(launches, 2, '失败后下一次调用应重新启动')
  })

  it('已断开连接时先关闭旧实例再重新启动', async () => {
    const states = []
    browser.launchBrowser = async () => {
      const state = { connected: true }
      states.push(state)
      return fakeBrowser(state)
    }

    const first = await browser.getSharedBrowser()
    // 模拟浏览器进程异常断开
    states[0].connected = false
    const second = await browser.getSharedBrowser()
    assert.notEqual(second, first)
    assert.equal(states[0].closed, 1, '失效实例应被关闭')
    assert.equal(states.length, 2)
  })

  it('closeSharedBrowser 关闭实例并清理,下次获取会重新启动', async () => {
    let launches = 0
    const states = []
    browser.launchBrowser = async () => {
      launches += 1
      const state = { connected: true }
      states.push(state)
      return fakeBrowser(state)
    }

    await browser.getSharedBrowser()
    await browser.closeSharedBrowser()
    assert.equal(states[0].closed, 1)

    await browser.getSharedBrowser()
    assert.equal(launches, 2)
  })
})
