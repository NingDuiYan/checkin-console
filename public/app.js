#!/usr/bin/env node
/**
 * 页面主逻辑:公共工具、账号列表、签到历史与手动签到
 * 弹层/扫码见 bind.js,系统设置见 settings.js
 */
'use strict'

let toastTimer = null
let platforms = []
let accountsCache = []
// 正在请求签到的账号 ID:轮询重绘时据此保持按钮禁用,避免重复触发
const checkinBusy = new Set()

// 平台标签配色:内置平台固定,新平台按 id 哈希分配中性色板
const TAG_CLASS = { trae: 'tag-trae', workbuddy: 'tag-wb' }
const TAG_FALLBACK = ['tag-neutral-1', 'tag-neutral-2', 'tag-neutral-3']

/**
 * 按平台 id 选择标签样式,避免新增平台时复用别的平台配色
 * @param {string} id
 * @returns {string}
 */
function tagClassFor(id) {
  if (TAG_CLASS[id]) return TAG_CLASS[id]
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) % TAG_FALLBACK.length
  return TAG_FALLBACK[hash]
}

/** 平台展示名与标签样式(平台列表加载后启用,未加载时回退内置映射) */
function platformMeta(id) {
  const p = platforms.find((x) => x.id === id)
  const name = p ? p.name : (id === 'trae' ? 'Trae' : id === 'workbuddy' ? 'WorkBuddy' : id)
  return { name, tagClass: tagClassFor(id) }
}

// HTML 转义查表:比每次创建 DOM 节点快,也避免在渲染循环里反复触发解析
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/**
 * HTML 转义,防注入(含引号,可用于单/双引号属性)
 * @param {*} str
 * @returns {string}
 */
function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ESC_MAP[c])
}

/** 失败原因展示文案(与后端 lib/checkin.js 的 reason 枚举对应) */
const REASON_LABEL = {
  expired: '凭证过期',
  network: '网络异常',
  risk: '平台风控',
  needs_client: '需客户端操作',
  unknown: '签到失败',
}

/**
 * 失败原因对应的人工指引,直接拼在 toast 里告诉用户下一步做什么
 * @param {string} reason
 * @returns {string}
 */
function reasonHint(reason) {
  if (reason === 'expired') return '(请点「更新凭证」)'
  if (reason === 'needs_client') return '(需到对应客户端内操作)'
  if (reason === 'network') return '(稍后会自动重试)'
  return ''
}

/**
 * 最近一次失败的中文标签
 * @param {{expired?: boolean, reason?: string}|null} last
 * @returns {string}
 */
function failLabel(last) {
  if (!last) return REASON_LABEL.unknown
  if (last.expired) return REASON_LABEL.expired
  return REASON_LABEL[last.reason] || REASON_LABEL.unknown
}

/** 显示 toast 提示(清除前一次定时器,防止连续提示被提前隐藏) */
function toast(msg, isError) {
  const el = document.getElementById('toast')
  el.textContent = msg
  el.style.display = 'block'
  el.classList.toggle('is-error', Boolean(isError))
  // 错误用 alert 让读屏软件立即播报,普通提示保持礼貌播报
  el.setAttribute('role', isError ? 'alert' : 'status')
  el.setAttribute('aria-live', isError ? 'assertive' : 'polite')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { el.style.display = 'none' }, 3500)
}

async function api(path, options) {
  const res = await fetch(path, options)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
  return data
}

/**
 * 余额数值格式化:千分位 + 最多两位小数(接口可能返回小数额度)
 * @param {number} value
 * @returns {string}
 */
function formatAmount(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '0'
  return n.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

/**
 * 本地时间格式化为 MM/DD HH:mm
 * @param {string} iso
 * @returns {string}
 */
function shortTime(iso) {
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(t.getMonth() + 1)}/${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}`
}

/**
 * 生成「上次签到」说明文本,时间缺失时给出中性提示
 * @param {{ok: boolean, already?: boolean, expired?: boolean, time: string}|null} last
 * @returns {string}
 */
function lastCheckinText(last) {
  if (!last || !last.time) return '尚未签到'
  const time = shortTime(last.time)
  if (!last.ok) return `上次签到 ${time} · ${failLabel(last)}`
  return `上次签到 ${time} · ${last.already ? '今日已签' : '成功'}`
}

/** 刷新账号列表 */
async function loadAccounts() {
  const list = document.getElementById('accountList')
  try {
    const data = await api('/api/accounts')
    accountsCache = data
    if (!data.length) {
      list.innerHTML = '<div class="empty">还没有账号,点上方「添加账号」</div>'
      return
    }
    list.innerHTML = data.map((a) => {
      const pm = platformMeta(a.platform)
      const last = a.lastCheckin
      const isBusy = checkinBusy.has(a.id)
      const badge = last && !last.ok
        ? `<span class="fail-badge" title="${esc(last.message)}">${esc(failLabel(last))}</span>`
        : ''
      const bal = a.lastBalance
      // 仅展示已查询到余额的账号;未实现余额查询的平台不显示这一行
      const balanceHtml = bal
        ? `<span class="account-balance" title="更新于 ${esc(shortTime(bal.time))}">${esc(bal.label)} <b>${esc(formatAmount(bal.value))}</b>${bal.unit ? `<i>${esc(bal.unit)}</i>` : ''}</span>`
        : ''
      return `
      <div class="card account-card">
        <div class="account-row">
          <span class="platform-tag ${pm.tagClass}">${esc(pm.name)}</span>
          <div class="account-info">
            <div class="account-name-row">
              <span class="account-name">${esc(a.name)}</span>
              ${badge}
            </div>
            <div class="account-meta">
              <span class="account-last${last && !last.ok ? ' is-fail' : ''}">${esc(lastCheckinText(last))}</span>
              ${balanceHtml}
            </div>
          </div>
          <div class="card-actions">
            <button class="btn-ghost" ${isBusy ? 'disabled' : ''} onclick="checkinOne(this, '${esc(a.id)}')">${isBusy ? '签到中...' : '立即签到'}</button>
            <button class="btn-ghost" onclick="openEditModal('${esc(a.id)}')">更新凭证</button>
            <button class="btn-danger" onclick="removeAccount('${esc(a.id)}')">删除</button>
          </div>
        </div>
      </div>`
    }).join('')
  } catch (e) {
    list.innerHTML = `<div class="empty">加载失败:${esc(e.message)}</div>`
  }
}

/** 刷新签到历史 */
async function loadHistory() {
  const el = document.getElementById('historyList')
  try {
    const items = await api('/api/history')
    if (!items.length) {
      el.innerHTML = '<div class="empty">暂无记录</div>'
      return
    }
    el.innerHTML = items.map((h) => {
      const t = new Date(h.time).toLocaleString('zh-CN', { hour12: false })
      const mark = h.already
        ? '<span class="h-skip">已签到</span>'
        : h.ok
          ? '<span class="h-ok">成功</span>'
          : '<span class="h-fail">失败</span>'
      return `<div class="history-item"><span class="h-time">${esc(t)}</span>${mark}<span class="h-msg">${esc(platformMeta(h.platform).name)} / ${esc(h.accountName)} - ${esc(h.message)}</span></div>`
    }).join('')
  } catch (e) {
    el.innerHTML = `<div class="empty">加载失败:${esc(e.message)}</div>`
  }
}

/**
 * 展示下次自动签到时间并同步页头调度说明
 */
async function loadNextRun() {
  const el = document.getElementById('nextRun')
  const metaEl = document.getElementById('mastheadMeta')
  const subEl = document.getElementById('mastheadSub')
  try {
    const s = await api('/api/status')
    if (s.enabled === false) {
      el.textContent = '自动调度已暂停'
      el.classList.remove('is-pending')
      if (metaEl) {
        metaEl.innerHTML = '<span class="meta-dot"></span>自动调度已暂停'
        metaEl.classList.add('is-paused')
      }
      if (subEl) subEl.textContent = '多平台账号自动签到聚合(当前自动调度已暂停,可随时手动签到或在下方恢复)'
      return
    }

    const timeLabel = s.scheduleTime || '08:30'
    if (metaEl) {
      metaEl.innerHTML = `<span class="meta-dot"></span>${esc(timeLabel)} 自动执行`
      metaEl.classList.remove('is-paused')
    }
    if (subEl) {
      subEl.textContent = `多平台账号自动签到聚合,每天 ${timeLabel} 自动执行,服务启动后会自动补签当天(保持本服务运行)`
    }

    if (s.pending) {
      el.textContent = '即将自动补签'
      el.classList.add('is-pending')
      return
    }
    const t = new Date(s.nextRunAt)
    const pad = (n) => String(n).padStart(2, '0')
    el.textContent = `下次自动签到 ${pad(t.getMonth() + 1)}/${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}`
    el.classList.remove('is-pending')
  } catch {
    el.textContent = '下次自动签到 --'
  }
}

async function loadPlatforms() {
  try {
    platforms = await api('/api/platforms')
  } catch {
    platforms = []
  }
}

// ---------- 签到统计 ----------

let statsDays = 7

/**
 * 生成统计卡片 HTML:概览 + 每日趋势 + 平台拆分
 * @param {object} s - /api/stats 响应
 * @returns {string}
 */
function statsHtml(s) {
  if (!s.totals.total) {
    return `<div class="empty">近 ${s.days} 天还没有签到记录</div>`
  }

  const kpis = `<div class="stats-kpis">
    <div class="stats-kpi"><span class="kpi-value">${s.totals.successRate}%</span><span class="kpi-label">新签成功率</span></div>
    <div class="stats-kpi"><span class="kpi-value">${s.totals.ok}</span><span class="kpi-label">新签成功</span></div>
    <div class="stats-kpi"><span class="kpi-value skip">${s.totals.already}</span><span class="kpi-label">已签到</span></div>
    <div class="stats-kpi"><span class="kpi-value fail">${s.totals.fail}</span><span class="kpi-label">失败次数</span></div>
    <div class="stats-kpi"><span class="kpi-value">${s.totals.total}</span><span class="kpi-label">总次数</span></div>
  </div>`

  // 柱高按当天总次数占最大值的比例;底部绿色是新签成功,中间灰色是「今日已签到」
  const maxTotal = Math.max(1, ...s.daily.map((d) => d.total))
  const bars = s.daily.map((d, i) => {
    const totalHeight = Math.round((d.total / maxTotal) * 100)
    const okHeight = d.total ? Math.round((d.ok / d.total) * 100) : 0
    const skipHeight = d.total ? Math.round((d.already / d.total) * 100) : 0
    const showLabel = s.days <= 7 || i % 5 === 0 || i === s.daily.length - 1
    const bar = d.total
      ? `<div class="stats-bar" style="height:${totalHeight}%"><div class="stats-bar-skip" style="height:${skipHeight}%"></div><div class="stats-bar-ok" style="height:${okHeight}%"></div></div>`
      : ''
    return `<div class="stats-day" title="${esc(d.date)} 新签 ${d.ok} / 已签 ${d.already} / 失败 ${d.fail}">
      <div class="stats-bar-slot">${bar}</div>
      <span class="stats-day-label">${showLabel ? esc(d.date.slice(5)) : ''}</span>
    </div>`
  }).join('')

  const rows = s.byPlatform.map((p) => `<tr>
    <td><span class="platform-tag ${tagClassFor(p.platform)}">${esc(p.name)}</span></td>
    <td>${p.total}</td>
    <td class="ok">${p.ok}</td>
    <td class="skip">${p.already}</td>
    <td class="fail">${p.fail}</td>
    <td>${p.successRate}%</td>
  </tr>`).join('')

  return `${kpis}
    <div class="stats-bars">${bars}</div>
    <div class="stats-legend">
      <span class="legend-item"><i class="legend-dot is-ok"></i>新签成功</span>
      <span class="legend-item"><i class="legend-dot is-skip"></i>今日已签到</span>
      <span class="legend-item"><i class="legend-dot is-fail"></i>失败</span>
      <span class="legend-hint">成功率 = 新签成功 / 总次数;柱高等比于当天次数</span>
    </div>
    <table class="stats-table">
      <thead><tr><th>平台</th><th>次数</th><th>新签</th><th>已签</th><th>失败</th><th>成功率</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`
}

/** 加载并渲染签到统计 */
async function loadStats() {
  const el = document.getElementById('statsCard')
  if (!el) return
  try {
    el.innerHTML = statsHtml(await api(`/api/stats?days=${statsDays}`))
    document.getElementById('statsBtn7')?.classList.toggle('is-active', statsDays === 7)
    document.getElementById('statsBtn30')?.classList.toggle('is-active', statsDays === 30)
  } catch (e) {
    el.innerHTML = `<div class="empty">加载失败:${esc(e.message)}</div>`
  }
}

/**
 * 切换统计窗口
 * @param {number} days
 */
function switchStatsDays(days) {
  if (statsDays === days) return
  statsDays = days
  loadStats()
}

/**
 * 批量查询余额:仅后端实现了 fetchBalance 的平台会返回结果,
 * 查询结果已写回账号文件,随后 loadAccounts 即可读到
 * @param {boolean} [force=false] 是否绕过后端 10 分钟缓存强制刷新
 */
async function loadBalances(force) {
  try {
    await api(force ? '/api/balances?force=1' : '/api/balances')
  } catch {
    // 余额查询失败不阻塞页面,沿用账号里已保存的余额
  }
}

/**
 * 刷新全部数据并更新「最后更新」时间
 * 先查余额(会落库)再拉账号列表,保证卡片拿到的是本次查询结果
 */
async function refresh() {
  const stamp = document.getElementById('lastUpdated')
  const btn = document.getElementById('btnRefresh')
  if (stamp) stamp.textContent = '查询中...'
  if (btn) { btn.disabled = true; btn.textContent = '刷新中...' }
  await loadPlatforms()
  // 用户主动刷新才绕过缓存,60 秒轮询不查余额以免反复打平台接口
  await loadBalances(true)
  await Promise.all([loadAccounts(), loadStats(), loadHistory(), loadNextRun(), loadSettings()])
  if (stamp) {
    const now = new Date()
    const pad = (n) => String(n).padStart(2, '0')
    stamp.textContent = `最后更新 ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
  }
  if (btn) { btn.disabled = false; btn.textContent = '刷新' }
}

// ---------- 签到与删除操作 ----------

async function checkinOne(btn, id) {
  if (checkinBusy.has(id)) return
  checkinBusy.add(id)
  btn.disabled = true
  btn.textContent = '签到中...'
  try {
    const r = await api(`/api/accounts/${id}/checkin`, { method: 'POST' })
    toast(r.ok ? r.message : `签到失败:${r.message}${reasonHint(r.reason)}`, !r.ok)
    loadStats()
    loadHistory()
  } catch (e) {
    toast(e.message, true)
  } finally {
    // 无论成功失败都重绘一次,让轮询期间可能被替换的按钮恢复正确状态
    checkinBusy.delete(id)
    loadAccounts()
    btn.disabled = false
    btn.textContent = '立即签到'
  }
}

/**
 * 全部签到:结果要等整批跑完才返回,期间轮询进度接口展示 n/total,
 * 否则长时间只有「签到中...」看不出进展
 */
async function checkinAll() {
  const btn = document.getElementById('btnCheckinAll')
  btn.disabled = true
  btn.textContent = '签到中...'

  const progressTimer = setInterval(async () => {
    try {
      const p = await api('/api/checkin/progress')
      if (p.running && p.total) btn.textContent = `签到中 ${p.done}/${p.total}`
    } catch {
      // 进度查询失败不影响签到的实际执行
    }
  }, 1500)

  try {
    const results = await api('/api/checkin/all', { method: 'POST' })
    const okCount = results.filter((r) => r.ok).length
    const alreadyCount = results.filter((r) => r.already).length
    const newCount = okCount - alreadyCount
    toast(`全部签到完成:本次签到 ${newCount} 个,已签到 ${alreadyCount} 个,失败 ${results.length - okCount} 个`)
    refresh()
  } catch (e) {
    toast(e.message, true)
  } finally {
    clearInterval(progressTimer)
    btn.disabled = false
    btn.textContent = '全部签到'
  }
}

// ---------- 确认弹层(替代原生 confirm,保持暗金风格一致) ----------

let confirmResolve = null

/**
 * 打开确认弹层
 * @param {string} text 提示文案
 * @returns {Promise<boolean>} 用户是否确认
 */
function openConfirm(text) {
  return new Promise((resolve) => {
    confirmResolve = resolve
    document.getElementById('confirmText').textContent = text
    openModal('confirmModal')
  })
}

/**
 * 关闭确认弹层并回传结果
 * @param {boolean} ok
 */
function closeConfirm(ok) {
  closeModal('confirmModal')
  const resolve = confirmResolve
  confirmResolve = null
  if (resolve) resolve(ok === true)
}

/** 关闭当前可见的最上层弹层(ESC / 点击遮罩共用) */
function closeTopModal() {
  if (document.getElementById('confirmModal').classList.contains('show')) {
    return closeConfirm(false)
  }
  const opened = [...document.querySelectorAll('.modal-mask.show')].pop()
  if (opened) closeModal(opened.id)
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeTopModal()
    return
  }
  // 焦点锁定:Tab / Shift+Tab 只在最上层弹层内循环,避免焦点跑到背景页面
  if (e.key !== 'Tab') return
  const mask = [...document.querySelectorAll('.modal-mask.show')].pop()
  if (!mask) return
  const focusables = [...mask.querySelectorAll('button, input:not([type="hidden"]), select, textarea, [href]')]
    .filter((el) => !el.disabled && el.offsetParent !== null)
  if (!focusables.length) return
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault()
    first.focus()
  }
})
document.querySelectorAll('.modal-mask').forEach((mask) => {
  mask.addEventListener('mousedown', (e) => {
    if (e.target === mask) closeTopModal()
  })
})

async function removeAccount(id) {
  const account = accountsCache.find((a) => a.id === id)
  const ok = await openConfirm(`确定删除账号「${account ? account.name : id}」?删除后不再参与签到,历史记录会保留。`)
  if (!ok) return
  try {
    await api(`/api/accounts/${id}`, { method: 'DELETE' })
    toast('已删除')
    refresh()
  } catch (e) {
    toast(e.message, true)
  }
}

refresh()
// 定时刷新账号状态与历史,自动签到结束后卡片徽标无需手动刷新页面
setInterval(() => {
  if (document.hidden) return
  loadAccounts()
  loadStats()
  loadHistory()
  loadNextRun()
}, 60 * 1000)
