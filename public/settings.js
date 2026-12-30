#!/usr/bin/env node
/**
 * 系统设置:定时调度与通知推送
 * 依赖 app.js 中的 api / toast,脚本需在 app.js 之前加载
 */
'use strict'

let notifySettings = { onlyFail: false, channels: [] }
// 保存中的互斥标记:按钮被快速连点时避免重复提交同一份配置
let savingSettings = false

/**
 * 加载并渲染设置区
 * @param {{schedule?: boolean, notify?: boolean}} [options] 控件是否重绘;默认都重绘
 */
async function loadSettings(options = {}) {
  try {
    const data = await api('/api/settings')
    notifySettings = data
    if (options.schedule !== false) renderScheduleSettings(data.schedule)
    if (options.notify !== false) renderSettings(data)
  } catch {
    // 设置加载失败不阻塞页面
  }
}

function renderScheduleSettings(schedule) {
  if (!schedule) return
  document.getElementById('schedEnabled').checked = schedule.enabled !== false
  document.getElementById('schedHour').value = schedule.hour ?? 8
  document.getElementById('schedMinute').value = schedule.minute ?? 30
  document.getElementById('schedRetry').value = schedule.retryIntervalMinutes ?? 30
  document.getElementById('schedMax').value = schedule.maxAttempts ?? 3
  syncScheduleCardState()
}

function syncScheduleCardState() {
  const enabled = document.getElementById('schedEnabled').checked
  document.getElementById('scheduleCard').classList.toggle('schedule-disabled', !enabled)
}

async function saveScheduleSettings(btn) {
  if (savingSettings) return
  const payload = {
    enabled: document.getElementById('schedEnabled').checked,
    hour: Number(document.getElementById('schedHour').value),
    minute: Number(document.getElementById('schedMinute').value),
    retryIntervalMinutes: Number(document.getElementById('schedRetry').value),
    maxAttempts: Number(document.getElementById('schedMax').value),
  }
  if (btn) { btn.disabled = true; btn.textContent = '保存中...' }
  savingSettings = true
  try {
    const r = await api('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schedule: payload }),
    })
    // 只回写调度区,不重绘通知表单,避免影响用户正在编辑的通知设置
    if (r && r.schedule) renderScheduleSettings(r.schedule)
    toast(payload.enabled ? '调度设置已保存并立即生效' : '已暂停自动调度')
    loadNextRun()
  } catch (e) {
    toast(`保存失败:${e.message}`, true)
  } finally {
    savingSettings = false
    if (btn) { btn.disabled = false; btn.textContent = '保存调度设置' }
  }
}

function renderSettings(data) {
  document.getElementById('onlyFail').checked = data.onlyFail === true
  document.getElementById('notifyChannels').innerHTML = (data.channels || []).map((ch) => `
    <div class="notify-channel">
      <div class="channel-name">${esc(ch.label)}</div>
      ${ch.fields.map((f) => `
        <div class="field">
          <label>${esc(f.label)}${f.configured ? '(已配置)' : ''}</label>
          <input id="nf_${esc(ch.id)}_${esc(f.key)}" placeholder="${f.secret && f.configured ? '已配置,留空保持不变' : ''}" ${f.secret ? 'type="password"' : ''}>
        </div>`).join('')}
    </div>`).join('')
}

async function saveSettings(btn) {
  if (savingSettings) return
  const channels = {}
  for (const ch of notifySettings.channels || []) {
    const entry = {}
    for (const f of ch.fields) {
      const input = document.getElementById(`nf_${ch.id}_${f.key}`)
      entry[f.key] = input ? input.value.trim() : ''
    }
    channels[ch.id] = entry
  }
  if (btn) { btn.disabled = true; btn.textContent = '保存中...' }
  savingSettings = true
  try {
    await api('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ onlyFail: document.getElementById('onlyFail').checked, channels }),
    })
    toast('通知设置已保存')
    // 保存后只重绘通知区(清空已输入的密钥并刷新「已配置」标记),不覆盖正在编辑的调度表单
    loadSettings({ schedule: false })
  } catch (e) {
    toast(`保存失败:${e.message}`, true)
  } finally {
    savingSettings = false
    if (btn) { btn.disabled = false; btn.textContent = '保存通知设置' }
  }
}

/** 发送测试通知(使用已保存的配置) */
async function testNotify() {
  try {
    const r = await api('/api/notify/test', { method: 'POST' })
    if (!r.ok) return toast(r.error || '发送失败', true)
    const lines = (r.results || []).map((x) => `${x.label}:${x.ok ? '已发送' : `失败 ${x.error}`}`)
    toast(`测试通知:${lines.join(';')}`, (r.results || []).some((x) => !x.ok))
  } catch (e) {
    toast(e.message, true)
  }
}
