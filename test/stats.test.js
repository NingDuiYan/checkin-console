'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')

const { summarize } = require('../lib/stats')

describe('lib/stats', () => {
  // 用本地时间构造,避免测试机时区不同导致日期键偏移
  const now = new Date(2026, 11, 30, 12, 0, 0)
  const at = (dayOffset, hour) => new Date(2026, 11, 30 + dayOffset, hour, 0, 0).toISOString()

  it('已签到与新签成功分开统计,成功率只按新签成功计算', () => {
    const history = [
      { time: at(0, 11), platform: 'trae', accountId: 'a', accountName: 'A', ok: true },
      { time: at(0, 10), platform: 'trae', accountId: 'b', accountName: 'B', ok: true, already: true },
      { time: at(0, 9), platform: 'qoder', accountId: 'c', accountName: 'C', ok: false },
    ]
    const s = summarize(history, { days: 7, now })
    assert.equal(s.totals.total, 3)
    assert.equal(s.totals.ok, 1)
    assert.equal(s.totals.already, 1)
    assert.equal(s.totals.fail, 1)
    assert.equal(s.totals.successRate, 33)

    const today = s.daily[s.daily.length - 1]
    assert.equal(today.total, 3)
    assert.equal(today.ok, 1)
    assert.equal(today.already, 1)
    assert.equal(today.fail, 1)
  })

  it('窗口外记录不计入,窗口内无记录也保留日期占位', () => {
    const history = [
      { time: at(0, 10), platform: 'trae', accountName: 'A', ok: true },
      { time: new Date(2026, 10, 1, 10, 0, 0).toISOString(), platform: 'trae', accountName: 'A', ok: true },
    ]
    const s = summarize(history, { days: 7, now })
    assert.equal(s.totals.total, 1)
    assert.equal(s.daily.length, 7)
    assert.deepEqual(s.daily.map((d) => d.total).slice(0, 6), [0, 0, 0, 0, 0, 0])
    assert.equal(s.daily[6].total, 1)
  })

  it('非法 days 回退 7 天,平台与账号拆分带成功率', () => {
    const history = [
      { time: at(0, 10), platform: 'trae', accountId: 'a', accountName: 'A', ok: true },
      { time: at(-1, 10), platform: 'trae', accountId: 'a', accountName: 'A', ok: false },
    ]
    const s = summarize(history, { days: 999, now })
    assert.equal(s.days, 7)

    const p = s.byPlatform.find((x) => x.platform === 'trae')
    assert.equal(p.total, 2)
    assert.equal(p.ok, 1)
    assert.equal(p.already, 0)
    assert.equal(p.successRate, 50)

    assert.equal(s.byAccount.length, 1)
    assert.equal(s.byAccount[0].accountName, 'A')
    assert.equal(s.byAccount[0].lastOk, true, '最近一次结果取时间最新的记录')
  })

  it('7/30 天窗口边界与起止日期正确,平台/账号按次数降序', () => {
    const history = [
      { time: at(0, 9), platform: 'trae', accountId: 'a1', accountName: '主号', ok: true },
      { time: at(-1, 9), platform: 'trae', accountId: 'a1', accountName: '主号', ok: true },
      { time: at(0, 9), platform: 'workbuddy', accountId: 'b1', accountName: '副号', ok: false },
      { time: at(-10, 9), platform: 'trae', accountId: 'a1', accountName: '主号', ok: true },
    ]

    const week = summarize(history, { days: 7, now })
    assert.equal(week.days, 7)
    assert.equal(week.totals.total, 3, '10 天前的记录不在 7 天窗口内')
    assert.equal(week.totals.successRate, 67)
    assert.equal(week.daily.length, 7)
    assert.equal(week.from, '2026-12-24')
    assert.equal(week.to, '2026-12-30')

    const month = summarize(history, { days: 30, now })
    assert.equal(month.totals.total, 4)
    assert.equal(month.daily.length, 30)
    assert.equal(month.totals.successRate, 75)

    // 平台与账号都按次数降序:trae(3 次)在 workbuddy(1 次)之前
    assert.equal(month.byPlatform[0].platform, 'trae')
    assert.equal(month.byPlatform[0].total, 3)
    assert.equal(month.byPlatform[1].platform, 'workbuddy')
    assert.equal(month.byAccount[0].accountId, 'a1')
    assert.equal(month.byAccount[0].total, 3)
  })
})
