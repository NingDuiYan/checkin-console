#!/usr/bin/env node
/**
 * 页面主逻辑:公共工具、账号列表与手动签到
 * 弹层/扫码见 bind.js,系统设置见 settings.js
 */
'use strict'

let toastTimer = null
let platforms = []
let accountsCache = []
// 上次渲染账号列表时的数据+忙碌状态快照:没变化就跳过整表重绘,避免轮询打断焦点/悬停
let accountsRenderKey = ''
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

/**
 * 判断 lastCheckin 是否发生在本地自然日的今天
 * 仅在服务端未返回 checkedToday(前端已更新、服务进程还没重启)时兜底使用
 * @param {{ok?: boolean, time?: string}|null} last
 * @returns {boolean}
 */
function isTodayLocal(last) {
  if (!last || last.ok !== true || !last.time) return false
  const t = new Date(last.time)
  if (Number.isNaN(t.getTime())) return false
  const now = new Date()
  return t.getFullYear() === now.getFullYear()
    && t.getMonth() === now.getMonth()
    && t.getDate() === now.getDate()
}

/**
 * 今日签到状态标签:成功(绿) / 未签(灰) / 失败(红)
 * checkedToday 由后端按调度口径计算(含 Qoder 这类按轮次换天的平台),
 * 因此「上次成功」不在本轮时仍会显示未签到,与自动补签的判断保持一致
 * @param {{lastCheckin?: object|null, checkedToday?: boolean}} account
 * @returns {string}
 */
function statusBadge(account) {
  const last = account.lastCheckin
  if (last && last.ok === false) {
    const tip = `${last.message || '签到失败'}${reasonHint(last.reason)}`
    return `<span class="status-badge is-fail" title="${esc(tip)}">签到失败</span>`
  }
  const checked = account.checkedToday === undefined ? isTodayLocal(last) : account.checkedToday === true
  if (last && last.ok === true && checked) {
    return `<span class="status-badge is-ok" title="今天已完成签到">今日已签到</span>`
  }
  return '<span class="status-badge is-pending" title="今天还没有签成">今日未签到</span>'
}

/** 刷新账号列表 */
async function loadAccounts() {
  const list = document.getElementById('accountList')
  try {
    const data = await api('/api/accounts')
    accountsCache = data
    // 列表数据与签到忙碌状态都没变时跳过重绘,避免 60 秒轮询打断键盘焦点与悬停
    const renderKey = JSON.stringify([data, [...checkinBusy].sort()])
    if (renderKey === accountsRenderKey) return
    accountsRenderKey = renderKey
    if (!data.length) {
      list.innerHTML = '<div class="empty">还没有账号,点上方「添加账号」</div>'
      return
    }
    list.innerHTML = data.map((a) => {
      const pm = platformMeta(a.platform)
      const last = a.lastCheckin
      const isBusy = checkinBusy.has(a.id)
      const badge = statusBadge(a)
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
              <button class="btn-inline" onclick="openRenameModal('${esc(a.id)}')">编辑</button>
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
    // 出错后清空渲染快照,恢复成功时强制重绘,避免停留在错误提示
    accountsRenderKey = ''
    list.innerHTML = `<div class="empty">加载失败:${esc(e.message)}</div>`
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

// 进行中的刷新任务:初始化/操作后刷新/轮询可能重叠,复用同一次刷新避免并发请求
let refreshInFlight = null

/**
 * 刷新全部数据并更新「最后更新」时间
 * 先查余额(会落库)再拉账号列表,保证卡片拿到的是本次查询结果
 * @param {boolean} [force=false] 是否绕过余额缓存强制请求平台;默认复用 10 分钟缓存
 * @returns {Promise<void>}
 */
function refresh(force = false) {
  if (refreshInFlight) return refreshInFlight
  refreshInFlight = doRefresh(force === true).finally(() => {
    refreshInFlight = null
  })
  return refreshInFlight
}

/**
 * @param {boolean} force
 */
async function doRefresh(force) {
  const stamp = document.getElementById('lastUpdated')
  const btn = document.getElementById('btnRefresh')
  if (stamp) stamp.textContent = '查询中...'
  if (btn) { btn.disabled = true; btn.textContent = '刷新中...' }
  await loadPlatforms()
  // 只有用户主动点击「刷新」才绕过缓存,初始化与操作后刷新都复用 10 分钟缓存,
  // 避免每次打开页面/添加账号都打一轮平台余额接口
  await loadBalances(force)
  // 设置区由初始化与保存操作单独刷新,这里不重绘,避免覆盖用户正在编辑的通知/调度表单
  await Promise.all([loadAccounts(), loadNextRun()])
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
  } catch (e) {
    toast(e.message, true)
  } finally {
    // 无论成功失败都重绘一次,让轮询期间可能被替换的按钮恢复正确状态
    checkinBusy.delete(id)
    loadAccounts()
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

// ---------- 修改备注名 ----------

let renamingId = null

/**
 * 打开改名弹层并预填当前备注名
 * @param {string} id 账号 ID
 */
function openRenameModal(id) {
  const account = accountsCache.find((a) => a.id === id)
  if (!account) return toast('账号信息已过期,请刷新后重试', true)
  renamingId = account.id
  const input = document.getElementById('renameInput')
  input.value = account.name || ''
  openModal('renameModal')
  input.select()
}

/**
 * 保存备注名(只提交 name,凭证保持原样)
 * @param {HTMLButtonElement} [btn]
 */
async function submitRename(btn) {
  const id = renamingId
  if (!id) return
  const input = document.getElementById('renameInput')
  const name = input.value.trim()
  if (!name) return toast('备注名不能为空', true)
  const account = accountsCache.find((a) => a.id === id)
  if (account && name === account.name) {
    closeModal('renameModal')
    return
  }

  if (btn) { btn.disabled = true; btn.textContent = '保存中...' }
  try {
    const r = await api(`/api/accounts/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    })
    closeModal('renameModal')
    renamingId = null
    toast(`备注名已更新为「${r.name}」`)
    loadAccounts()
  } catch (e) {
    toast(`保存失败:${e.message}`, true)
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '保存' }
  }
}

document.getElementById('renameInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault()
    submitRename(document.getElementById('renameSubmitBtn'))
  }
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
loadSettings()
// 上一轮 60 秒轮询是否尚未完成:账号多且余额缓存过期时 /api/balances 可能较慢,防止下一轮叠加
let pollBusy = false
// 定时刷新账号状态,自动签到结束后卡片徽标无需手动刷新页面
setInterval(async () => {
  if (document.hidden || pollBusy) return
  pollBusy = true
  try {
    // 带缓存查询余额:10 分钟内直接命中后端缓存,缓存过期后会顺带刷新一次平台余额
    await loadBalances(false)
    await Promise.all([loadAccounts(), loadNextRun()])
  } finally {
    pollBusy = false
  }
}, 60 * 1000)
