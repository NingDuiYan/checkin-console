'use strict'

/**
 * 公共工具:零依赖小函数,供调度器与余额查询等模块共用
 */

/**
 * 有限并发遍历(零依赖),结果按原始顺序返回
 * @param {Array} items
 * @param {number} limit 并发上限
 * @param {(item: *, index: number) => Promise<*>} fn
 * @returns {Promise<Array>}
 */
async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length)
  let cursor = 0
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await fn(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

module.exports = { mapWithConcurrency }
