#!/usr/bin/env node
/**
 * 应用设置领域逻辑:对外提供设置视图与合并保存
 * 从 server.js 路由抽离,便于单元测试覆盖「secret 留空保留原值」「只更新调度不覆盖通知」等约定
 */
'use strict'

const store = require('./store')
const { channelDefs } = require('./channels')
const scheduler = require('./scheduler')

/**
 * 生成 GET /api/settings 的响应:通知渠道 secret 不回显明文,只给 configured 标记
 * @returns {{onlyFail: boolean, channels: Array, schedule: object}}
 */
function getPublicSettings() {
  const saved = store.loadSettings()
  const savedNotify = saved.notify || {}
  const channels = channelDefs().map((def) => ({
    id: def.id,
    label: def.label,
    fields: def.fields.map((f) => {
      const value = String(savedNotify.channels?.[def.id]?.[f.key] || '')
      return {
        key: f.key,
        label: f.label,
        secret: f.secret === true,
        configured: value !== '',
      }
    }),
  }))
  return {
    onlyFail: savedNotify.onlyFail === true,
    channels,
    schedule: scheduler.getScheduleConfig(),
  }
}

/**
 * 合并并保存设置(支持只更新通知、只更新调度或同时更新)
 * 通知 secret 字段留空提交表示保持原值
 * @param {object} body 请求体 { channels?, onlyFail?, schedule? }
 * @returns {{ok: true, schedule: object} | {ok: false, error: string}}
 */
function applySettingsPatch(body) {
  const patch = body && typeof body === 'object' ? body : {}
  const cur = store.loadSettings()
  const next = { ...cur }

  if (patch.channels !== undefined || patch.onlyFail !== undefined) {
    const curNotify = cur.notify || {}
    const nextNotify = {
      ...curNotify,
      // 未提交 onlyFail 时沿用原值,避免「只改渠道」顺手把仅失败推送关掉
      onlyFail: patch.onlyFail === undefined ? curNotify.onlyFail === true : patch.onlyFail === true,
    }
    // 未提交 channels 时保留原有渠道配置,避免只改 onlyFail 把 Bark 地址等非 secret 字段清空
    if (patch.channels !== undefined && patch.channels !== null) {
      const incoming = patch.channels || {}
      nextNotify.channels = {}
      for (const def of channelDefs()) {
        const old = curNotify.channels?.[def.id] || {}
        const incomingCh = incoming[def.id] || {}
        const merged = {}
        for (const f of def.fields) {
          const v = String(incomingCh[f.key] ?? '').trim()
          merged[f.key] = (f.secret && v === '') ? (old[f.key] || '') : v
        }
        nextNotify.channels[def.id] = merged
      }
    }
    next.notify = nextNotify
  }

  if (patch.schedule !== undefined) {
    const checked = scheduler.validateScheduleInput(patch.schedule)
    if (!checked.ok) {
      return { ok: false, error: checked.error }
    }
    next.schedule = checked.value
  }

  store.saveSettings(next)
  return { ok: true, schedule: scheduler.getScheduleConfig() }
}

module.exports = { getPublicSettings, applySettingsPatch }
