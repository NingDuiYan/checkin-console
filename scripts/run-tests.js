#!/usr/bin/env node
/**
 * 测试入口:收集 test/ 下全部 *.test.js 后一次性交给 node --test
 * - 显式传文件列表,不依赖 shell 通配符展开(npm scripts 在 Windows/cmd 下同样可用)
 * - 多个文件由 node --test 自动并行执行,比逐个 spawn 更快
 */
'use strict'

const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const testDir = path.join(__dirname, '..', 'test')
const files = fs.readdirSync(testDir)
  .filter((name) => name.endsWith('.test.js'))
  .sort()
  .map((name) => path.join(testDir, name))

if (!files.length) {
  console.error('未找到测试文件')
  process.exit(1)
}

const res = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' })
process.exit(res.status || 0)
