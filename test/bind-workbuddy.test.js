'use strict'

const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')

const browser = require('../lib/browser')
const { screenshotQrCode } = require('../lib/bind/workbuddy')

describe('lib/bind/workbuddy.screenshotQrCode', () => {
  let realGetSharedBrowser

  beforeEach(() => {
    realGetSharedBrowser = browser.getSharedBrowser
  })

  afterEach(() => {
    browser.getSharedBrowser = realGetSharedBrowser
  })

  const fakePage = ({ rect, bbox }) => {
    let evaluateCount = 0
    const shots = []
    return {
      shots,
      page: {
        waitForFunction: async () => {},
        evaluate: async () => {
          evaluateCount += 1
          // 第一次 evaluate 定位二维码元素位置(只返回 x/y/width/height),第二次在页面里分析截图深色像素边界
          if (evaluateCount === 1) {
            return rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null
          }
          return bbox
        },
        screenshot: async (opts) => {
          shots.push(opts)
          return Buffer.from('fake-png')
        },
      },
    }
  }

  it('定位到二维码元素且能识别深色边界时,按比例裁剪并留出静默区', async () => {
    const { page, shots } = fakePage({
      rect: { x: 100, y: 100, top: 100, width: 120, height: 120 },
      // 截图物理像素 240x240(deviceScaleFactor=2),二维码本体位于 (10,20) 起 160x160(换算后 80px >= 60px 阈值)
      bbox: { x: 10, y: 20, width: 160, height: 160, imgW: 240, imgH: 240 },
    })
    const out = await screenshotQrCode(page)
    assert.equal(out.toString(), 'fake-png')
    assert.equal(shots.length, 2)
    const clip = shots[1].clip
    // ratio = 120 / 240 = 0.5,pad = 12
    assert.equal(clip.x, 100 + 10 * 0.5 - 12)
    assert.equal(clip.y, 100 + 20 * 0.5 - 12)
    assert.equal(clip.width, 160 * 0.5 + 24)
    assert.equal(clip.height, 160 * 0.5 + 24)
  })

  it('深色像素识别失败时回退为元素整块截图', async () => {
    const { page, shots } = fakePage({
      rect: { x: 50, y: 60, top: 60, width: 150, height: 150 },
      bbox: null,
    })
    await screenshotQrCode(page)
    // 识别不到深色边界时直接复用元素截图,不再二次截图
    assert.equal(shots.length, 1)
    assert.deepEqual(shots[0].clip, { x: 50, y: 60, width: 150, height: 150 })
  })

  it('页面上找不到二维码元素时回退为整页截图', async () => {
    const { page, shots } = fakePage({ rect: null, bbox: null })
    await screenshotQrCode(page)
    assert.equal(shots.length, 1)
    assert.deepEqual(shots[0], { type: 'png' })
  })

  it('浏览器导入方式仍兼容模块替换(未调用真实浏览器)', () => {
    // 模块引用的是 browser 对象,测试可直接替换 getSharedBrowser 而不会启动真实 Playwright
    assert.equal(typeof browser.getSharedBrowser, 'function')
  })
})
