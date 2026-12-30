#!/usr/bin/env node
/**
 * 全量语法检查:遍历入口/后端/前端/脚本/测试的 JS 文件逐个执行 node --check
 * 替代 package.json 中硬编码的文件列表,新增模块无需再改脚本
 */
'use strict'

const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const TARGET_DIRS = ['lib', 'public', 'scripts', 'test']
// 跳过运行期数据、依赖与日志目录
const EXCLUDE_DIRS = new Set(['node_modules', 'data', 'logs', '.git'])

/**
 * 递归收集目录下的 .js 文件
 * @param {string} dir
 * @param {string[]} [files]
 * @returns {string[]}
 */
function collect(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDE_DIRS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) collect(full, files)
    else if (entry.name.endsWith('.js')) files.push(full)
  }
  return files
}

const files = [path.join(ROOT, 'server.js')]
for (const dir of TARGET_DIRS) {
  const full = path.join(ROOT, dir)
  if (fs.existsSync(full)) collect(full, files)
}
files.sort()

let failed = 0
for (const file of files) {
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })
  if (res.status !== 0) {
    failed += 1
    console.error(`✗ ${path.relative(ROOT, file)}`)
    if (res.stderr) console.error(res.stderr.trim())
  }
}

if (failed) {
  console.error(`语法检查失败:${failed}/${files.length} 个文件`)
  process.exit(1)
}
console.log(`语法检查通过:${files.length} 个文件`)
