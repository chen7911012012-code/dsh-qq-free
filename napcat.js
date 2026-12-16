/**
 * OneBot / OneBot v11 客户端（只读 + 撤回兜底）。
 *
 * 用来读取群列表、群成员、消息历史（昵称/入群时间/合并转发内容），**不发送任何消息**：
 * - 不调用任何 send_* 动作；
 * - 收到的事件只做「QQ号/申请」缓存，不回复、不转发、不改会话；
 * - 默认只有 get_login_info / get_group_list / get_group_member_list / get_msg / get_forward_msg 等只读接口；
 * - 唯一的写操作是 `delete_msg`：官方撤回接口失败时，用它兜底撤回违规消息。
 *
 * OneBot 必须用电脑版 QQ 登录（QQ NT），默认 OneBot WebSocket 端口 3001。
 *
 * @module @local/dsh-qq-free/napcat
 */

/**
 * QQ 号 → 头像直链。
 *
 * OneBot 实测没有头像接口（`get_user_avatar` / `nc_get_user_avatar` / `get_qq_avatar`
 * 一律返回 1404，`get_stranger_info`、`get_group_member_info` 也不带头像字段），
 * 所以「用 OneBot 取头像」就是：OneBot 给出 QQ 号，再用 QQ 官方头像地址取图。
 *
 * @param {string|number} userId QQ 号
 * @param {number} [size] 头像边长（40/100/140/640）
 * @returns {string} 头像直链；QQ 号不合法时返回空字符串
 */
export function qqAvatarUrl(userId, size = 640) {
  const qq = String(userId ?? '').trim()
  if (!/^\d{5,12}$/.test(qq)) return ''
  const px = [40, 100, 140, 640].includes(Number(size)) ? Number(size) : 640
  return `https://q1.qlogo.cn/g?b=qq&nk=${qq}&s=${px}`
}

const READONLY_ACTIONS = new Set([
  'get_login_info',
  // OneBot 自身的运行状态（online/good/收发统计）与实现版本：/状态 和面板显示用
  'get_status',
  'get_version_info',
  'get_group_list',
  'get_group_member_list',
  'get_group_info',
  'get_group_detail_info',
  'get_group_member_info',
  'get_stranger_info',
  'get_group_system_msg',
  // 只读：拿群消息历史 / 单条消息 / 合并转发内容，用来补官方事件里看不到的文字
  // （官方事件拿不到转发聊天记录、图片里的字，OneBot 至少能把转发的文字展开）
  'get_group_msg_history',
  'get_msg',
  'get_forward_msg',
])

// 唯一允许的写操作：官方撤回接口失败时，用 OneBot 兜底撤回违规消息
const RECALL_ACTIONS = new Set(['delete_msg'])

export function createNapCatClient(deps = {}) {
  const getConfig = deps.getConfig ?? (() => ({}))
  const logger = deps.logger ?? console
  const WebSocketImpl = deps.WebSocketImpl ?? globalThis.WebSocket
  const onEvent = typeof deps.onEvent === 'function' ? deps.onEvent : null
  const onLogin = typeof deps.onLogin === 'function' ? deps.onLogin : null

  let socket = null
  let running = false
  let connected = false
  let reconnectTimer = null
  let attempt = 0
  let seq = 0
  let lastError = ''
  let lastConnectedAt = null
  let login = null
  let loginNotified = false
  let heartbeatTimer = null
  const pending = new Map()

  let status = {
    running: false,
    connected: false,
    url: '',
    loginUser: '',
    loginNickname: '',
    lastError: '',
    lastConnectedAt: null,
    calls: 0,
    // OneBot 自身状态（get_status 返回）：online/good/stat
    online: false,
    good: false,
    oneBotStat: null,
    oneBotVersion: null,
    statusAt: null,
  }

  function setStatus(patch) {
    status = { ...status, ...patch }
  }

  function endpoint() {
    return String(getConfig().napcatWsUrl || 'ws://127.0.0.1:3001').trim()
  }

  function scheduleReconnect() {
    if (!running) return
    attempt += 1
    const delay = Math.min(30_000, 2_000 * 2 ** Math.min(attempt, 4))
    if (reconnectTimer !== null) clearTimeout(reconnectTimer)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      void connect()
    }, delay)
    reconnectTimer.unref?.()
  }

  function rejectPending(message) {
    for (const [echo, entry] of pending) {
      clearTimeout(entry.timer)
      entry.reject(new Error(message))
      pending.delete(echo)
    }
  }

  function connect() {
    if (!running) return
    if (typeof WebSocketImpl !== 'function') {
      setStatus({ lastError: '当前运行时不支持 WebSocket（需要 Node 22+ 或 Electron）' })
      return
    }
    const url = endpoint()
    setStatus({ url })
    let ws
    try {
      ws = new WebSocketImpl(url)
    } catch (error) {
      setStatus({ connected: false, lastError: error instanceof Error ? error.message : String(error) })
      scheduleReconnect()
      return
    }
    socket = ws
    ws.onopen = () => {
      attempt = 0
      connected = true
      loginNotified = false
      lastConnectedAt = new Date().toISOString()
      setStatus({ connected: true, lastError: '', lastConnectedAt })
      void refreshLogin()
      void refreshOneBotStatus()
    }
    ws.onmessage = (event) => {
      let data
      try {
        data = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data))
      } catch {
        return
      }
      // 只处理我们主动调用的响应；OneBot 推送的消息/通知一律忽略（不回复任何消息）
      if (data !== null && typeof data === 'object' && typeof data.echo === 'string' && pending.has(data.echo)) {
        const entry = pending.get(data.echo)
        pending.delete(data.echo)
        clearTimeout(entry.timer)
        if (data.status === 'failed' || data.retcode !== 0) {
          const message = String(data.message ?? data.wording ?? 'OneBot 接口调用失败')
          entry.reject(new Error(message))
        } else {
          entry.resolve(data.data ?? null)
        }
        return
      }
      // 事件只交给同步逻辑做「昵称/QQ号/入群申请」缓存，绝不回复、不转发
      if (data !== null && typeof data === 'object' && typeof data.post_type === 'string') {
        try {
          onEvent?.(data)
        } catch {
          // 事件处理失败不影响连接
        }
      }
    }
    ws.onerror = () => {
      setStatus({ lastError: 'OneBot WebSocket 连接错误' })
    }
    ws.onclose = () => {
      socket = null
      connected = false
      loginNotified = false
      setStatus({ connected: false })
      rejectPending('OneBot 连接已断开')
      if (running) scheduleReconnect()
    }
  }

  async function call(action, params = {}, timeoutMs = 15_000) {
    if (!READONLY_ACTIONS.has(action) && !RECALL_ACTIONS.has(action)) throw new Error(`OneBot 客户端不允许调用 ${action}`)
    if (!socket || !connected) throw new Error('OneBot 未连接')
    const echo = `qqfree-${Date.now()}-${++seq}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(echo)
        reject(new Error(`OneBot ${action} 超时`))
      }, timeoutMs)
      pending.set(echo, { resolve, reject, timer })
      try {
        socket.send(JSON.stringify({ action, params, echo }))
        setStatus({ calls: status.calls + 1 })
      } catch (error) {
        clearTimeout(timer)
        pending.delete(echo)
        reject(error)
      }
    })
  }

  async function refreshLogin() {
    try {
      const info = await call('get_login_info')
      login = info && typeof info === 'object' ? info : null
      setStatus({
        loginUser: login ? String(login.user_id ?? '') : '',
        loginNickname: login ? String(login.nickname ?? '') : '',
      })
      // 每次连接后第一次拿到登录信息时通知插件做自动恢复（例如 QQ 重新登录后）
      if (login && String(login.user_id ?? '').length > 0 && !loginNotified) {
        loginNotified = true
        try {
          onLogin?.(login)
        } catch {
          // 恢复逻辑失败不影响连接
        }
      }
    } catch (error) {
      setStatus({ lastError: error instanceof Error ? error.message : String(error) })
    }
  }

  /**
   * OneBot 自身的运行状态（不是 WebSocket 连接状态）：
   * get_status → online / good / stat（message_received / message_sent / last_message_time / startup_time）
   * get_version_info → app_name / app_version / protocol_version
   */
  async function refreshOneBotStatus() {
    if (!socket || !connected) return
    try {
      const data = await call('get_status')
      const stat = data && typeof data === 'object' ? (data.stat ?? {}) : {}
      setStatus({
        online: data?.online === true,
        good: data?.good === true,
        oneBotStat: {
          messageReceived: Number(stat.message_received) || 0,
          messageSent: Number(stat.message_sent) || 0,
          lastMessageTime: Number(stat.last_message_time) || 0,
          startupTime: Number(stat.startup_time) || 0,
        },
        statusAt: new Date().toISOString(),
      })
    } catch {
      // get_status 不被支持时保留旧值
    }
    try {
      const version = await call('get_version_info')
      if (version && typeof version === 'object') {
        setStatus({
          oneBotVersion: {
            appName: String(version.app_name ?? ''),
            appVersion: String(version.app_version ?? ''),
            protocolVersion: String(version.protocol_version ?? ''),
          },
        })
      }
    } catch {
      // 同上
    }
  }

  return {
    start() {
      if (running) return status
      running = true
      setStatus({ running: true, lastError: '' })
      if (heartbeatTimer === null) {
        // 连接着但还没拿到登录信息时重试一次；同时刷新 OneBot 自身状态（online/good/收发统计），
        // 面板和 /状态 才能显示真实状态。
        // 默认 5 分钟一次（napcatStatusRefreshSeconds 可调，60~3600 秒）：以前每分钟查
        // get_status + get_version_info，LLBot 的控制台就会每分钟刷三条「收到正向 Websocket 消息」。
        // 群里 /状态 仍然是点一次实时刷新（refreshStatus）。
        const refreshSeconds = Math.max(60, Math.min(3600, Number(getConfig().napcatStatusRefreshSeconds) || 300))
        heartbeatTimer = setInterval(() => {
          if (!connected) return
          if (!loginNotified) void refreshLogin()
          void refreshOneBotStatus()
        }, refreshSeconds * 1000)
        heartbeatTimer.unref?.()
      }
      connect()
      return status
    },
    stop() {
      running = false
      attempt = 0
      connected = false
      loginNotified = false
      if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer)
        heartbeatTimer = null
      }
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      const active = socket
      socket = null
      try { active?.close() } catch { /* ignore */ }
      rejectPending('OneBot 客户端已停止')
      setStatus({ running: false, connected: false })
      return status
    },
    status() {
      return { ...status }
    },
    /** 主动刷新 OneBot 自身状态（/状态 命令、面板刷新时调用；失败保留旧值）。 */
    refreshStatus() {
      return refreshOneBotStatus()
    },
    async listGroups() {
      const data = await call('get_group_list')
      return Array.isArray(data) ? data : []
    },
    async listMembers(groupId) {
      const data = await call('get_group_member_list', { group_id: Number(groupId) || groupId })
      return Array.isArray(data) ? data : []
    },
    async getMemberInfo(groupId, userId) {
      const data = await call('get_group_member_info', { group_id: Number(groupId) || groupId, user_id: Number(userId) || userId })
      return data && typeof data === 'object' ? data : null
    },
    /** 群资料（含 groupCreateTime / memberNum；部分 OneBot 实现没有这个接口）。 */
    async getGroupDetailInfo(groupId) {
      const data = await call('get_group_detail_info', { group_id: Number(groupId) || groupId })
      return data && typeof data === 'object' ? data : null
    },
    /** 群基础资料（含 group_create_time / group_name / member_count）。 */
    async getGroupInfo(groupId) {
      const data = await call('get_group_info', { group_id: Number(groupId) || groupId })
      return data && typeof data === 'object' ? data : null
    },
    /** QQ 资料卡（含 qqLevel）。 */
    async getStrangerInfo(userId) {
      const data = await call('get_stranger_info', { user_id: Number(userId) || userId })
      return data && typeof data === 'object' ? data : null
    },
    /** 入群申请列表（只读，带申请人 QQ 号 requester/invitor_uin）。 */
    async listJoinRequests() {
      const data = await call('get_group_system_msg')
      const list = data && Array.isArray(data.join_requests) ? data.join_requests : []
      return list
    },
    /** 群消息历史（只读；用来找官方事件里看不到的那条消息，例如合并转发）。 */
    async listMessageHistory(groupId, count = 30) {
      const data = await call('get_group_msg_history', { group_id: Number(groupId) || groupId, count })
      if (Array.isArray(data)) return data
      return data && Array.isArray(data.messages) ? data.messages : []
    },
    /** 单条消息详情（只读，带 message 段）。 */
    async getMessage(messageId) {
      const data = await call('get_msg', { message_id: messageId })
      return data && typeof data === 'object' ? data : null
    },
    /** 合并转发 / 聊天记录的内容（只读）。 */
    async getForwardMessage(id) {
      const value = String(id ?? '').trim()
      if (value.length === 0) return []
      for (const params of [{ id: value }, { message_id: value }]) {
        try {
          const data = await call('get_forward_msg', params)
          if (Array.isArray(data)) return data
          if (data && Array.isArray(data.messages)) return data.messages
          if (data && Array.isArray(data.message)) return data.message
        } catch {
          // 换一种参数名再试
        }
      }
      return []
    },
    /** 撤回消息（唯一的写操作，只在官方撤回接口失败时兜底用）。 */
    async deleteMessage(messageId) {
      const id = messageId === undefined || messageId === null ? '' : messageId
      if (String(id).length === 0) throw new Error('缺少 message_id')
      await call('delete_msg', { message_id: id })
    },
    refreshLogin,
    call,
  }
}
