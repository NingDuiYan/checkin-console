'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')

const { mapWithConcurrency } = require('../lib/util')

describe('lib/util', () => {
  it('结果按原始顺序返回,并发数不超过上限', async () => {
    const items = [1, 2, 3, 4, 5, 6, 7]
    let running = 0
    let peak = 0
    const started = []
    const results = await mapWithConcurrency(items, 3, async (item, index) => {
      started.push(index)
      running += 1
      peak = Math.max(peak, running)
      await new Promise((resolve) => setTimeout(resolve, item % 3 === 0 ? 15 : 5))
      running -= 1
      return item * 10
    })

    assert.deepEqual(results, [10, 20, 30, 40, 50, 60, 70])
    assert.ok(peak <= 3, `并发峰值应不超过 3,实际 ${peak}`)
    assert.equal(started.length, items.length)
  })

  it('空数组与 limit 大于元素数时都能正常完成', async () => {
    assert.deepEqual(await mapWithConcurrency([], 3, async () => 1), [])
    const results = await mapWithConcurrency([1, 2], 10, async (n) => n + 1)
    assert.deepEqual(results, [2, 3])
  })
})
