'use strict'

/**
 * 通知渠道定义:独立成纯数据模块,供 notify / store / settings 共同引用
 * fields 用于前端渲染表单;required 全部非空才算已配置
 * secret 字段不回显前端,留空提交表示保持原值,落盘时加密
 */
const CHANNEL_DEFS = [
  {
    id: 'serverchan',
    label: 'Server酱',
    required: ['sendKey'],
    fields: [{ key: 'sendKey', label: 'SENDKEY', secret: true }],
  },
  {
    id: 'bark',
    label: 'Bark (iOS)',
    required: ['deviceKey'],
    fields: [
      { key: 'url', label: '自建服务器地址(可选,默认官方)', secret: false },
      { key: 'deviceKey', label: 'DEVICE KEY', secret: true },
    ],
  },
  {
    id: 'telegram',
    label: 'Telegram',
    required: ['botToken', 'chatId'],
    fields: [
      { key: 'botToken', label: 'BOT TOKEN', secret: true },
      { key: 'chatId', label: 'CHAT ID', secret: true },
    ],
  },
]

/** @returns {Array} 渠道定义 */
function channelDefs() {
  return CHANNEL_DEFS
}

/**
 * 判断渠道是否已配置
 * @param {object} def 渠道定义
 * @param {object} cfg 渠道配置
 * @returns {boolean}
 */
function isConfigured(def, cfg) {
  return def.required.every((key) => String(cfg?.[key] || '').trim() !== '')
}

module.exports = { CHANNEL_DEFS, channelDefs, isConfigured }
