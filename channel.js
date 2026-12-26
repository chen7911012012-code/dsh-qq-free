/**
 * QQ 官方机器人「AI 对话」通道。
 *
 * 直连开放平台 WebSocket 网关，接收群 @ 消息与私聊消息，先用问答库、
 * 再用 DeepSeek 生成回复，通过被动回复接口（msg_id）发回 QQ。
 *
 * 注意：官方 AppID 同时只能有一个稳定的消息接收方。启用本通道前应停用
 * 官方 QQ 插件（@tencent-connect/dsh-qqbot），否则两个连接会抢事件。
 *
 * @module @local/dsh-qq-free/channel
 */

const INTENT_GROUP_MEMBER = 1 << 24
const INTENT_GROUP_AND_C2C = 1 << 25
// 按钮回调（INTERACTION_CREATE）需要单独订阅；没开通权限的机器人带上它会被网关断开，
// 所以连接被拒时自动去掉这一位重连（见 socket.onclose）。
const INTENT_INTERACTION = 1 << 26
const INTENTS = INTENT_GROUP_MEMBER | INTENT_GROUP_AND_C2C | INTENT_INTERACTION
const MAX_SEEN = 800
const MAX_HISTORY = 12
const MAX_CHUNKS = 20

function stripMentions(text) {
  return String(text ?? '')
    // 官方 QQ 群消息里 @ 的写法：<qqbot-at-user id="..." />、<qqbot-at-everyone />
    .replace(/<qqbot-at-user\b[^>]*\/?>/gi, '')
    .replace(/<qqbot-at-everyone\b[^>]*\/?>/gi, '')
    // 引用（回复）标记：<reply id="..."/>，当指令解析时要清掉，不然「撤回」匹配不上
    .replace(/<(?:qqbot-)?(?:reply|quote|reference)\b[^>]*\/?>/gi, '')
    // 兼容旧写法 <@123> / <@!123>
    .replace(/<@!?[^>]+>/g, '')
    .replace(/<@[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function chunkText(text, size = 1400) {
  const value = String(text ?? '').trim()
  if (value.length <= size) return value.length > 0 ? [value] : []
  const chunks = []
  let rest = value
  while (rest.length > 0 && chunks.length < MAX_CHUNKS) {
    let cut = Math.min(size, rest.length)
    const newline = rest.lastIndexOf('\n', cut)
    if (newline > size * 0.4) cut = newline
    chunks.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  return chunks.filter((chunk) => chunk.length > 0)
}

/**
 * 头像 + 文字合成一条 Markdown 消息的内容：图片放在最上面，
 * 正文每个换行改成空行（QQ Markdown 靠空行分段，单个换行不会换行）。
 * @param {string} text 纯文本正文（日志、降级发送都用原文）
 * @param {string} avatar 头像直链
 * @param {{alt?: string, width?: number, height?: number}} [options] 显示尺寸：默认头像方形 100×100，签到配图按原图比例给更大的框
 * @returns {string} markdown 内容
 */
export function avatarMarkdown(text, avatar, options = {}) {
  const body = String(text ?? '')
    .trim()
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    // 方括号会让昵称被当成 Markdown 链接，这里换成全角，避免出现「[点我](http://…)」这种假链接
    .map((line) => line.replace(/[[\]]/g, (char) => (char === '[' ? '［' : '］')))
    .join('\n\n')
  // QQ Markdown 的图片尺寸写在 alt 里（![说明 #宽px #高px](url)），不带尺寸手机端不渲染
  const alt = String(options.alt ?? '头像').replace(/[[\]#()]/g, '').trim() || '头像'
  const box = (value, fallback) => {
    const number = Math.round(Number(value) || 0)
    return number >= 20 && number <= 2000 ? number : fallback
  }
  const width = box(options.width, 100)
  const height = box(options.height, 100)
  return `![${alt} #${width}px #${height}px](${avatar})\n\n${body}`
}

/**
 * @param {object} deps
 * @param {() => object} deps.getConfig 读取生效配置
 * @param {() => Promise<string>} deps.getAccessToken 取 access_token
 * @param {(question: string) => ({entry: object, score: number}|null)} deps.searchQa 问答库匹配
 * @param {(entry: object) => void} deps.recordQaHit 命中计数
 * @param {(input: {question: string, history: Array<{role: string, text: string}>, persona: string}) => Promise<string>} deps.generateReply DeepSeek 回复
 * @param {(entry: object) => void} deps.onReply 发送成功回调
 * @param {object} deps.logger
 */
export function createChatChannel(deps) {
  const { getConfig, getAccessToken, searchQa, recordQaHit, generateReply, onReply } = deps
  const classifyQuestion = deps.classifyQuestion
  const onMemberAdd = deps.onMemberAdd
  const onMemberRemove = deps.onMemberRemove
  const onBotRemoved = deps.onBotRemoved
  const onBotStateEvent = deps.onBotStateEvent
  const onJoinRequest = deps.onJoinRequest
  const onGroupCommand = deps.onGroupCommand
  const onMemberSeen = deps.onMemberSeen
  const onGroupMessageSeen = deps.onGroupMessageSeen
  const onGroupMessageSent = deps.onGroupMessageSent
  const onGroupModeration = deps.onGroupModeration
  const onMemberBlocked = deps.onMemberBlocked
  const onMentionBlocked = deps.onMentionBlocked
  const onGroupSeen = deps.onGroupSeen
  const onMemberActivity = deps.onMemberActivity
  const onGroupAllBlocked = deps.onGroupAllBlocked
  const onGroupFeatureBlocked = deps.onGroupFeatureBlocked
  // 私聊闲聊总开关（默认开启，可在面板/主网页关闭）
  const onPrivateChatEnabled = deps.onPrivateChatEnabled
  const onInfoCommand = deps.onInfoCommand
  const onFortune = deps.onFortune
  const onCheckIn = deps.onCheckIn
  // 赞助回应：群聊 @机器人「赞助」/ 私聊「赞助」，永远生效、没有开关
  const onSponsor = deps.onSponsor
  const onVerifyCode = deps.onVerifyCode
  // 按钮点击（INTERACTION_CREATE，type=11）：主模块按 group/member/button_data 校验并返回 { reply }
  const onInteraction = deps.onInteraction
  const getGatewaySession = deps.getGatewaySession
  const saveGatewaySession = deps.saveGatewaySession
  /** 上传图片拿 file_info（由插件主模块提供：群/私聊共用同一套鉴权与地址）。 */
  const uploadMedia = deps.uploadMedia
  const logger = deps.logger ?? console

  let socket = null
  let heartbeat = null
  let reconnectTimer = null
  let running = false
  let attempt = 0
  // 订阅的 intents：默认带 INTERACTION；网关因无权限拒绝时自动降级（去掉按钮回调）
  let intents = INTENTS
  let sessionId = null
  let seq = 0
  let lastHelloAt = 0
  let sessionSavedAt = 0
  // 群功能全关时，被 @ 的提示 10 秒内只发一次（避免刷屏）
  const noFeatureNoticeAt = new Map()

  // 把网关 session/seq 落盘：进程重启后先尝试 RESUME，补收掉线期间的成员进/退群等事件，
  // 而不是直接 identify 丢掉这段事件（退群事件丢了就再也收不到）。
  function persistGatewaySession(force = false) {
    if (typeof saveGatewaySession !== 'function') return
    // 通道已停 / 还没拿到 session 时不要写，否则会用空的 sessionId 把上次落盘的会话冲掉
    if (!force && (running !== true || sessionId === null)) return
    if (!force && Date.now() - sessionSavedAt < 10_000) return
    sessionSavedAt = Date.now()
    try {
      saveGatewaySession({ sessionId, seq })
    } catch {
      // 持久化失败不影响连接
    }
  }

  const seen = new Set()
  // 事件去重：Webhook 与 WebSocket 同时推同一事件（或平台重试）时，避免重复触发入群验证/欢迎
  // 按钮互动（INTERACTION_CREATE）不在这里去重，单独走 ackedInteractions / processedInteractions。
  const recentEventKeys = new Map()
  // 按钮互动 ACK 状态：interactionId → 'pending' | 'ok'（同一个互动事件被 WS 和 Webhook 各推一次时只 ACK 一次）
  const ackedInteractions = new Map()
  function isDuplicateEvent(type, data) {
    // 机器人被拉进/移出群：同一群短时间内重复触发是真实的进出群（例如被移出又拉回），不能去重
    if (type === 'GROUP_ADD_ROBOT' || type === 'GROUP_DEL_ROBOT') return false
    const key = type === 'GROUP_JOIN_REQUEST'
      ? `${type}|${String(data?.group_openid ?? '')}|${String(data?.member_openid ?? '')}|${String(data?.join_request_id ?? '')}|${String(data?.apply_at ?? '')}`
      : [
        type,
        String(data?.id ?? ''),
        String(data?.group_openid ?? ''),
        String(data?.member_openid ?? data?.group_member_openid ?? ''),
        String(data?.timestamp ?? ''),
        String(data?.author?.member_openid ?? ''),
      ].join('|')
    const now = Date.now()
    const last = recentEventKeys.get(key)
    // 入群 / 入群申请事件平台可能在 15 秒以后才重推（日志里实测约 17 秒），窗口放宽到 2 分钟；
    // key 里带 timestamp / 申请 id，所以同一成员之后真正的新一次入群不会被误去重。
    const ttl = 120_000
    if (last !== undefined && now - last < ttl) return true
    recentEventKeys.set(key, now)
    if (recentEventKeys.size > 800) {
      for (const [k, at] of recentEventKeys) if (now - at > 60_000) recentEventKeys.delete(k)
    }
    return false
  }
  const seenOrder = []
  const histories = new Map()
  const queues = new Map()

  let status = {
    state: 'stopped',
    since: null,
    lastError: '',
    lastEventAt: null,
    messages: 0,
    replies: 0,
    connectedAt: null,
    frames: 0,
    lastOp: null,
    lastEventType: '',
    lastFrameAt: null,
    lastEventSample: '',
    // 互动事件（按钮回调）是否可用：网关拒绝 INTERACTION 意图时降级为 false
    interactionAvailable: true,
    lastInteractionAt: null,
    lastInteractionAckError: '',
    lastInteractionReplyError: '',
  }

  function setStatus(patch) {
    status = { ...status, ...patch }
  }

  function remember(id) {
    if (seen.has(id)) return false
    seen.add(id)
    seenOrder.push(id)
    if (seenOrder.length > MAX_SEEN) {
      const dropped = seenOrder.shift()
      seen.delete(dropped)
    }
    return true
  }

  function sendFrame(payload) {
    if (socket === null) return
    try {
      socket.send(JSON.stringify(payload))
    } catch (error) {
      logger.warn(`qq-free channel: 发送网关帧失败: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  function stopHeartbeat() {
    if (heartbeat !== null) {
      clearInterval(heartbeat)
      heartbeat = null
    }
  }

  function scheduleReconnect() {
    if (!running) return
    attempt += 1
    const delay = Math.min(30_000, 1_500 * 2 ** Math.min(attempt, 5))
    stopHeartbeat()
    setStatus({ state: 'connecting' })
    if (reconnectTimer !== null) clearTimeout(reconnectTimer)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      void connect()
    }, delay)
  }

  async function apiRequest(token, method, path, body, timeoutMs = 20_000) {
    const base = String(getConfig().apiBase || 'https://api.sgroup.qq.com').replace(/\/+$/, '')
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        authorization: `QQBot ${token}`,
        'content-type': 'application/json',
        'user-agent': 'dsh-qq-free/1.2',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(Number(timeoutMs) > 0 ? Number(timeoutMs) : 20_000),
    })
    const text = await response.text()
    let parsed = null
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
    if (!response.ok) {
      const message = parsed && parsed.message ? parsed.message : text.slice(0, 200)
      throw new Error(`QQ 接口 HTTP ${response.status}: ${message}`)
    }
    return parsed
  }

  async function gatewayUrl(token) {
    const cfg = getConfig()
    const base = String(cfg.apiBase || 'https://api.sgroup.qq.com').replace(/\/+$/, '')
    const response = await fetch(`${base}/gateway`, {
      headers: { authorization: `QQBot ${token}`, 'user-agent': 'dsh-qq-free/1.2' },
      signal: AbortSignal.timeout(15_000),
    })
    const text = await response.text()
    let parsed = null
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
    if (!response.ok || parsed === null || typeof parsed.url !== 'string') {
      throw new Error(`获取 QQ 网关地址失败: HTTP ${response.status} ${text.slice(0, 160)}`)
    }
    return parsed.url
  }

  function startHeartbeat(intervalMs) {
    stopHeartbeat()
    const interval = Math.max(5_000, Number(intervalMs) || 30_000)
    heartbeat = setInterval(() => {
      sendFrame({ op: 1, d: seq === 0 ? null : seq })
    }, interval)
    heartbeat.unref?.()
  }

  function identify(token) {
    sendFrame({
      op: 2,
      d: {
        token: `QQBot ${token}`,
        intents,
        shard: [0, 1],
        properties: {},
      },
    })
  }

  function resume(token) {
    if (sessionId === null) {
      identify(token)
      return
    }
    sendFrame({ op: 6, d: { token: `QQBot ${token}`, session_id: sessionId, seq } })
  }

  async function connect() {
    if (!running) return
    setStatus({ state: 'connecting' })
    let token
    try {
      token = await getAccessToken()
      const url = await gatewayUrl(token)
      if (!running) return
      const WebSocketImpl = globalThis.WebSocket
      if (typeof WebSocketImpl !== 'function') {
        throw new Error('当前运行时不支持 WebSocket（需要 Node 22+ 或 Electron 的 WebSocket）')
      }
      socket = new WebSocketImpl(url)
      socket.onopen = () => {
        attempt = 0
        lastHelloAt = Date.now()
      }
      socket.onmessage = (event) => {
        let frame
        try {
          frame = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data))
        } catch {
          return
        }
        void handleFrame(frame, token)
      }
      socket.onerror = () => {
        setStatus({ lastError: 'WebSocket 连接错误' })
      }
      socket.onclose = (event) => {
        socket = null
        stopHeartbeat()
        // 4013 无效 intent / 4014 未授权 intent：去掉按钮回调这一位再连，保证原有消息通道不断
        const closeCode = Number(event?.code ?? 0)
        if ((closeCode === 4013 || closeCode === 4014) && (intents & INTENT_INTERACTION) !== 0) {
          intents &= ~INTENT_INTERACTION
          setStatus({ interactionAvailable: false })
          logger.warn(`qq-free channel: 网关拒绝互动事件权限（${closeCode}），已去掉按钮回调订阅重连；按钮验证需要 QQ 开放平台开通互动能力`)
        }
        if (!running) {
          setStatus({ state: 'stopped' })
          return
        }
        setStatus({ state: 'connecting' })
        scheduleReconnect()
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setStatus({ state: 'error', lastError: message })
      logger.warn(`qq-free channel: 连接失败: ${message}`)
      scheduleReconnect()
    }
  }

  async function handleFrame(frame, token) {
    if (frame === null || typeof frame !== 'object') return
    status.frames += 1
    status.lastOp = frame.op ?? null
    status.lastFrameAt = new Date().toISOString()
    if (typeof frame.t === 'string' && frame.t.length > 0) {
      status.lastEventType = frame.t
      if (frame.op === 0 && frame.t !== 'READY' && frame.t !== 'RESUMED') {
        status.lastEventSample = JSON.stringify(frame.d ?? {}).slice(0, 800)
        logger.info(`qq-free channel: 收到事件 ${frame.t}`)
      }
    }
    if (typeof frame.s === 'number' && frame.s > seq) seq = frame.s
    persistGatewaySession()
    switch (frame.op) {
      case 10: {
        lastHelloAt = Date.now()
        startHeartbeat(frame.d?.heartbeat_interval)
        if (sessionId !== null) resume(token)
        else identify(token)
        return
      }
      case 0: {
        if (frame.t === 'READY') {
          sessionId = frame.d?.session_id ?? null
          seq = typeof frame.s === 'number' ? frame.s : 0
          attempt = 0
          persistGatewaySession(true)
          setStatus({ state: 'connected', connectedAt: new Date().toISOString(), lastError: '' })
          return
        }
        if (frame.t === 'RESUMED') {
          persistGatewaySession(true)
          setStatus({ state: 'connected', lastError: '' })
          return
        }
        // 外层 frame.id 是完整事件 ID（INTERACTION_CREATE:<uuid>），按钮回调回复要用它当 event_id
        void handleDispatch(frame.t, frame.d, { eventId: String(frame.id ?? ''), token }).catch((error) => {
          const message = error instanceof Error ? error.message : String(error)
          setStatus({ lastError: message })
          logger.warn(`qq-free channel: 事件处理失败: ${message}`)
        })
        return
      }
      case 7: {
        socket?.close()
        return
      }
      case 9: {
        sessionId = null
        seq = 0
        persistGatewaySession(true)
        socket?.close()
        return
      }
      case 11:
      default:
        return
    }
  }

  function mentionsBot(data) {
    const mentions = Array.isArray(data?.mentions) ? data.mentions : []
    // 只认当前机器人被 @；其他机器人也会带 bot:true，不能用它判断
    return mentions.some((mention) => mention && mention.is_you === true)
  }

  /** 这条消息想用的是哪个功能（用于「功能没开」的提示）。 */
  function requestedFeature(text) {
    const value = String(text ?? '').trim()
    // 签到不看群功能开关（历史行为：签到始终可用）
    if (/^(签到|打卡)/.test(value)) return ''
    // 群信息 / 群公告 / 群管理默认开启（和「获取信息」一样，不跟功能开关走）
    if (/^(群信息|获取群信息|群公告|查看群公告)$/.test(value)) return ''
    // 状态：常开能力，不受任何群功能开关影响
    if (/^状态$/.test(value)) return ''
    // 入群待处理：管理员可随时查询并重发未处理申请（常开，不需要 @）
    if (/^入群待处理$/.test(value)) return ''
    if (/^(撤回|撤回消息|删除这条|删掉这条)$/.test(value)) return ''
    if (/^(运势|今日运势|老黄历)/.test(value)) return 'fortune'
    // 同意 / 拒绝 属于「入群申请处理」，不是群管理
    if (/^(同意|通过|拒绝|不同意|拉黑)/.test(value)) return 'joinRequest'
    // 禁言 / 解禁 / 踢人 / 代管 / 引用撤回都归常开的「群管理」
    if (/^(添加代管|取消代管)/.test(value)) return ''
    if (/^(禁|解|踢|飞|禁言|解禁|解除禁言|踢人|踢出|移出)/.test(value)) return ''
    return 'chat'
  }

  /**
   * 被动回复要显示成「引用」，必须在请求里带 `message_reference.message_id`，
   * 而且那个值**不是** message.id（`ROBOT1.0_…`），是平台的消息索引 `REFIDX_…`：
   *   - 用户发的消息 → 事件 `message_scene.ext` 里的 `msg_idx=REFIDX_…`
   *   - 机器人自己发的消息 → 发送响应 `ext_info.ref_idx`
   * 以前只带 msg_id，客户端只会把它当普通回复，所以永远看不到引用气泡。
   */
  function messageRefIndex(data) {
    const ext = Array.isArray(data?.message_scene?.ext) ? data.message_scene.ext : []
    for (const item of ext) {
      const match = /^msg_idx=(.+)$/i.exec(String(item ?? '').trim())
      if (match !== null) {
        const value = match[1].trim()
        if (value.length > 0) return value
      }
    }
    // 兜底：正文里可能内嵌 <reply id="REFIDX_…"/>（引用消息场景）
    const inline = /<(?:qqbot-)?(?:reply|quote|reference)\b[^>]*\bid="([^"]+)"/i.exec(String(data?.content ?? ''))
    return inline !== null ? inline[1].trim() : ''
  }

  /** 这条消息是否带了「引用/回复」标记（官方事件里可能是 message_scene.ext，也可能是正文 <reply/>）。 */
  function hasQuoteMark(data) {
    if (String(data?.message_scene?.source ?? '').toUpperCase() === 'QUOTE') return true
    const ext = Array.isArray(data?.message_scene?.ext) ? data.message_scene.ext : []
    if (ext.some((item) => /^ref_msg_idx=/i.test(String(item ?? '').trim()))) return true
    const content = String(data?.content ?? '')
    if (/<(?:qqbot-)?(?:reply|quote|reference)\b/i.test(content)) return true
    const ref = data?.message_reference ?? data?.reference ?? data?.quote ?? data?.ref_msg ?? null
    return ref !== null && typeof ref === 'object'
      && String(ref.message_id ?? ref.id ?? '').length > 0
  }

  /** 「撤回」类指令（允许带结尾标点，允许前面带 /）。 */
  function isRecallCommandText(text) {
    return /^[/／]?\s*(撤回|撤回消息|撤回这条|撤回本条|撤回一下|撤一下|删除这条|删掉这条|删这条)\s*[。.!！~～]*$/
      .test(String(text ?? '').trim())
  }

  function isOpenModerationCommand(data) {
    // 先清掉官方 @ 标记和旧格式 @，再判断是不是群管理指令（群管理指令不需要 / 也不需要 @机器人）
    const text = String(data?.content ?? '')
      .replace(/<qqbot-at-user\b[^>]*\/?>/gi, '')
      .replace(/<qqbot-at-everyone\b[^>]*\/?>/gi, '')
      .replace(/<(?:qqbot-)?(?:reply|quote|reference)\b[^>]*\/?>/gi, '')
      .replace(/<@!?[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[/／]\s*/, '')
    // 入群待处理：管理员可随时查询并重发未处理申请（不需要 @机器人）
    if (/^入群待处理$/.test(text)) return true
    // 同意 / 拒绝入群申请：带不带昵称都算
    if (/^(同意|通过|拒绝|不同意|拉黑)(\s+\S+)?$/.test(text)) return true
    // 引用一条消息 + 发「撤回」：不需要 @机器人（群里引用本身就很容易看出来）
    if (isRecallCommandText(text) && hasQuoteMark(data)) return true
    // 禁 / 解 / 踢 / 飞 等快捷管理：允许后面跟时长、分钟单位，@ 已被上面清掉
    if (!/^(禁|解|踢|飞|禁言|解禁|解除禁言|踢人|踢出|移出)\s*\d*\s*(?:分钟|分)?$/.test(text)) return false
    // 必须 @ 了一个具体成员（不是机器人自己）才放行
    const mentions = Array.isArray(data?.mentions) ? data.mentions : []
    return mentions.some((mention) => mention && mention.is_you !== true && mention.member_openid)
  }

  // 已处理过的互动 id：ACK 失败后平台重推时只补 ACK，不重复执行按钮业务（避免重复禁言/重复回复）
  const processedInteractions = new Set()
  function markInteractionProcessed(interactionId) {
    if (interactionId.length === 0) return
    processedInteractions.add(interactionId)
    if (processedInteractions.size > 500) {
      const first = processedInteractions.values().next().value
      processedInteractions.delete(first)
    }
  }

  /**
   * 按钮点击（INTERACTION_CREATE）：先 ACK（否则客户端一直转圈），再把按钮数据交给主模块校验。
   * 回复按钮回调要用事件外层完整 id 当 event_id（INTERACTION_CREATE:…），不能用 msg_id。
   *
   * 去重只认 interaction id：
   * - ACK 进行中（pending）→ 忽略重复推送，避免重复 ACK 被平台拒绝；
   * - ACK 失败 → 清掉 pending 并继续业务；平台重推时重新 ACK，但业务不再重复执行；
   * - 不能走通用事件去重表：它会在 ACK 之前记 key，ACK 失败后重推会被丢掉，平台等不到 ACK
   *   就提示「请求第三方失败」。
   */
  async function handleInteractionCreate(data, context = {}) {
    status.lastEventAt = new Date().toISOString()
    status.lastInteractionAt = status.lastEventAt
    const interactionId = String(data.id ?? '').trim()
    const interactionType = Number(data.type ?? data.data?.type ?? 0)
    if (interactionType === 11 && interactionId.length > 0) {
      const ackState = ackedInteractions.get(interactionId)
      if (ackState === 'pending') return
      if (ackState !== 'ok') {
        ackedInteractions.set(interactionId, 'pending')
        if (ackedInteractions.size > 500) {
          const first = ackedInteractions.keys().next().value
          ackedInteractions.delete(first)
        }
        try {
          // 平台要求 3 秒内 ACK：超时设短一点，失败就放开让平台重推再试
          await apiRequest(context.token, 'PUT', `/interactions/${encodeURIComponent(interactionId)}`, { code: 0 }, 2_500)
          ackedInteractions.set(interactionId, 'ok')
          status.lastInteractionAckError = ''
        } catch (error) {
          ackedInteractions.delete(interactionId)
          const message = error instanceof Error ? error.message : String(error)
          status.lastInteractionAckError = message
          logger.warn(`qq-free channel: 回应按钮互动失败 ${message}`)
        }
      }
      // 业务已经执行过（上一次 ACK 失败、这次只是重推）：补完 ACK 就结束，不再执行第二遍
      if (processedInteractions.has(interactionId)) return
      markInteractionProcessed(interactionId)
    }
    if (interactionType !== 11) return
    let result = null
    try {
      result = await onInteraction?.(data, { eventId: String(context.eventId ?? '').trim() })
    } catch (error) {
      logger.warn(`qq-free channel: 处理按钮点击失败 ${error instanceof Error ? error.message : String(error)}`)
    }
    const reply = result !== null && typeof result === 'object' ? String(result.reply ?? '').trim() : ''
    const eventId = String(context.eventId ?? '').trim()
    if (reply.length === 0 || eventId.length === 0) return
    const groupOpenid = String(data.group_openid ?? '')
    const userOpenid = String(data.user_openid ?? '')
    const scope = groupOpenid.length > 0 ? 'group' : (userOpenid.length > 0 ? 'c2c' : '')
    const openid = scope === 'group' ? groupOpenid : userOpenid
    if (scope.length === 0 || openid.length === 0) return
    try {
      const path = scope === 'c2c'
        ? `/v2/users/${encodeURIComponent(openid)}/messages`
        : `/v2/groups/${encodeURIComponent(openid)}/messages`
      await apiRequest(context.token, 'POST', path, {
        content: reply.slice(0, 1500),
        msg_type: 0,
        event_id: eventId,
        msg_seq: 1,
      })
      status.lastInteractionReplyError = ''
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      status.lastInteractionReplyError = message
      logger.warn(`qq-free channel: 回复按钮互动失败 ${message}`)
    }
  }

  async function handleDispatch(type, data, context = {}) {
    if (data === null || typeof data !== 'object') return
    // 按钮互动单独走 interaction 去重/ACK 逻辑，不能进通用事件去重表（否则 ACK 失败后重推被丢）
    if (type === 'INTERACTION_CREATE') {
      await handleInteractionCreate(data, context)
      return
    }
    // 同一事件被 Webhook 和 WebSocket 各推一次（或平台重试）时只处理一次
    if (isDuplicateEvent(type, data)) return
    // 这条消息的引用索引（REFIDX_…）：所有被动回复都拿它去画引用气泡
    const refIdx = messageRefIndex(data)
    if (type === 'GROUP_ADD_ROBOT') {
      status.lastEventAt = new Date().toISOString()
      if (typeof onGroupSeen === 'function' && data.group_openid) {
        // botAdded: 机器人被拉进群 → 主模块会先发「请联系主人开启功能」
        try { onGroupSeen({ groupOpenid: data.group_openid, groupName: data.group_name, defaultBlock: true, botAdded: true }) } catch { /* ignore */ }
      }
      return
    }
    if (type === 'GROUP_DEL_ROBOT') {
      status.lastEventAt = new Date().toISOString()
      if (typeof onBotRemoved === 'function' && data.group_openid) {
        try { onBotRemoved({ groupOpenid: data.group_openid }) } catch { /* ignore */ }
      }
      return
    }
    // 2026-12-11 官方新增：机器人群角色变更 / 管理员权限变更 / 主动消息开关变更 / 接收消息范围变更
    if (type === 'GROUP_MEMBER_ROLE_CHANGE' || type === 'GROUP_BOT_PERMISSION_CHANGE'
      || type === 'GROUP_BOT_PROACTIVE_MSG_CHANGE' || type === 'GROUP_BOT_RECV_SCOPE_CHANGE') {
      status.lastEventAt = new Date().toISOString()
      try { onBotStateEvent?.({ type, data }) } catch (error) {
        logger.warn(`qq-free channel: 机器人状态事件处理失败 ${error instanceof Error ? error.message : String(error)}`)
      }
      return
    }
    if (type === 'GROUP_MEMBER_ADD') {
      status.lastEventAt = new Date().toISOString()
      if (typeof onGroupSeen === 'function' && data.group_openid) {
        try { onGroupSeen({ groupOpenid: data.group_openid, groupName: data.group_name }) } catch { /* ignore */ }
      }
      Promise.resolve(onMemberAdd?.(data)).catch((error) => {
        const message = error instanceof Error ? error.message : String(error)
        setStatus({ lastError: message })
        logger.warn(`qq-free channel: 欢迎消息失败: ${message}`)
      })
      return
    }
    if (type === 'GROUP_MEMBER_REMOVE') {
      status.lastEventAt = new Date().toISOString()
      try { onMemberRemove?.(data) } catch (error) {
        logger.warn(`qq-free channel: 退群处理失败 ${error instanceof Error ? error.message : String(error)}`)
      }
      return
    }
    if (type === 'GROUP_JOIN_REQUEST') {
      status.lastEventAt = new Date().toISOString()
      if (typeof onGroupSeen === 'function' && data.group_openid) {
        try { onGroupSeen({ groupOpenid: data.group_openid, groupName: data.group_name }) } catch { /* ignore */ }
      }
      Promise.resolve(onJoinRequest?.(data)).catch((error) => {
        const message = error instanceof Error ? error.message : String(error)
        setStatus({ lastError: message })
        logger.warn(`qq-free channel: 记录入群申请失败: ${message}`)
      })
      return
    }
    let scope = null
    let openid = null
    let asker = ''
    let askerName = ''
    if (type === 'GROUP_AT_MESSAGE_CREATE' || type === 'GROUP_MESSAGE_CREATE') {
      scope = 'group'
      openid = data.group_openid ?? data.group_id
      asker = String(data.author?.member_openid ?? data.author?.id ?? '')
      askerName = String(data.author?.member_nickname ?? data.author?.username ?? '')
    } else if (type === 'C2C_MESSAGE_CREATE') {
      scope = 'c2c'
      openid = data.author?.user_openid ?? data.author?.id
    }
    if (scope === null || typeof openid !== 'string' || openid.length === 0) return
    // 屏蔽其他机器人（Q群管家等）的消息
    if (data.author?.bot === true || data.author?.is_bot === true) return
    // 屏蔽所有群里的 @所有人 消息
    if (scope === 'group') {
      const mentions = Array.isArray(data.mentions) ? data.mentions : []
      const rawContent = String(data.content ?? '')
      if (mentions.some((mention) => mention && (mention.scope === 'all' || mention.is_everyone === true))
        || /<@all>|<qqbot-at-everyone/i.test(rawContent)) return
    }
    if (scope === 'group' && typeof onGroupSeen === 'function') {
      try { onGroupSeen({ groupOpenid: openid, groupName: data.group_name }) } catch { /* ignore */ }
    }
    // 官方群消息索引缓存（引用撤回用）：把这条消息自己的 msg_idx（REFIDX_…）和官方消息 id（d.id）
    // 交给主模块存起来，之后有人引用这条发「撤回」时就能直接调官方接口撤回。
    if (scope === 'group' && typeof onGroupMessageSeen === 'function') {
      try {
        onGroupMessageSeen({
          groupOpenid: openid,
          messageId: String(data.id ?? ''),
          refIndex: refIdx,
          memberOpenid: asker,
          username: askerName,
          content: String(data.content ?? ''),
          timestamp: String(data.timestamp ?? ''),
        })
      } catch {
        // 缓存失败不影响正常消息处理
      }
    }
    if (scope === 'group' && typeof onMemberActivity === 'function') {
      try {
        onMemberActivity({
          groupOpenid: openid,
          memberOpenid: asker,
          username: String(data.author?.member_nickname ?? data.author?.username ?? ''),
        })
      } catch { /* ignore */ }
    }
    if (scope === 'group') {
      // 群功能全部关闭时：有人 @ 机器人就提示加主人；「获取信息」「群信息」和整套「群管理」
      //（禁言 / 解禁 / 踢人 / 代管 / 引用撤回）是常开能力，照常处理。
      // 但签到 / 今日运势这类没开启的功能，整群关闭时**完全静默**（不提示、不回复）
      if (typeof onGroupAllBlocked === 'function' && onGroupAllBlocked(openid)) {
        const plain = stripMentions(data.content).trim()
        if (/^[/／]?(签到|打卡|今日运势|今日运程|抽运势)/.test(plain)) return
        const needMention = type === 'GROUP_MESSAGE_CREATE' && !mentionsBot(data)
        const allowInfo = (/^[/／]?(获取信息|群信息|获取群信息|群公告|查看群公告|状态)$/.test(plain)
          || /^[/／]?(撤回|撤回消息|撤回这条|删除这条|删掉这条)$/.test(plain)) && !needMention
          // 群管理指令本来就不要求 @机器人（禁 @某人 30 这种）
          || /^[/／]?(禁|解|踢|飞|禁言|解禁|解除禁言|踢人|踢出|移出|添加代管|取消代管|代管列表)/.test(plain)
        if (!allowInfo) {
          const blockedMsgId = String(data.id ?? '')
          if (type === 'GROUP_MESSAGE_CREATE' && mentionsBot(data) && blockedMsgId.length > 0) {
            try { deps.onFeatureNotice?.({ groupOpenid: openid, feature: 'all', content: plain }) } catch { /* ignore */ }
            const lastNoticeAt = Number(noFeatureNoticeAt.get(openid) ?? 0)
            if (Date.now() - lastNoticeAt > 10_000 && remember(blockedMsgId)) {
              noFeatureNoticeAt.set(openid, Date.now())
              await sendReply('group', openid, blockedMsgId, '没有开启该功能，请联系主人3645411938（chen3645411938@qq.com）或1174293395', { quote: true, reference: refIdx }).catch(() => {})
            }
          }
          return
        }
      }
    }
    const id = String(data.id ?? '')
    if (id.length === 0 || !remember(id)) return

    if (scope === 'group' && asker.length > 0 && typeof onMemberSeen === 'function') {
      try {
        onMemberSeen({
          groupOpenid: openid,
          memberOpenid: asker,
          username: String(data.author?.member_nickname ?? data.author?.username ?? ''),
          memberRole: String(data.author?.member_role ?? ''),
          content: String(data.content ?? ''),
          timestamp: String(data.timestamp ?? ''),
        })
      } catch {
        // 成员目录只是辅助信息，失败不影响回复
      }
    }

    // 消息里 @ 到的人通常带昵称：顺手补进成员目录，缺名的成员能慢慢补全
    if (scope === 'group' && typeof onMemberSeen === 'function') {
      const mentions = Array.isArray(data.mentions) ? data.mentions : []
      for (const mention of mentions) {
        if (!mention || mention.is_you === true || mention.bot === true) continue
        const mentionOpenid = String(mention.member_openid ?? mention.user_openid ?? mention.id ?? '')
        const mentionName = String(mention.member_nickname ?? mention.username ?? '').trim()
        if (mentionOpenid.length === 0 || mentionOpenid === asker || mentionName.length === 0) continue
        try {
          onMemberSeen({ groupOpenid: openid, memberOpenid: mentionOpenid, username: mentionName })
        } catch {
          // ignore
        }
      }
    }

    // 赞助：群聊 @机器人 说「赞助」、私聊直接说「赞助」都回谢 + 收款图。
    // 这条**永远生效**：不受群功能开关、全部屏蔽、私聊闲聊开关影响，也不占每日配额。
    if (typeof onSponsor === 'function') {
      let sponsorReply = null
      try {
        sponsorReply = await onSponsor({ scope, openid, type, data })
      } catch (error) {
        logger.warn(`qq-free channel: 赞助回应失败 ${error instanceof Error ? error.message : String(error)}`)
      }
      if (sponsorReply !== null && typeof sponsorReply === 'object' && String(sponsorReply.text ?? '').length > 0) {
        status.messages += 1
        status.lastEventAt = new Date().toISOString()
        const sponsorImage = String(sponsorReply.avatar ?? '')
        await sendReply(scope, openid, id, String(sponsorReply.text), {
          quote: true,
          reference: refIdx,
          ...(sponsorImage.length > 0
            ? {
              avatar: sponsorImage,
              avatarAlt: '赞助码',
              avatarWidth: Number(sponsorReply.avatarSize?.width) || 300,
              avatarHeight: Number(sponsorReply.avatarSize?.height) || 300,
              ...(String(sponsorReply.avatarFile ?? '').length > 0 ? { avatarFile: String(sponsorReply.avatarFile) } : {}),
            }
            : {}),
        })
        return
      }
    }

    // 入群人机验证：未验证成员的所有消息都先交给验证逻辑
    if (scope === 'group' && typeof onVerifyCode === 'function') {
      let verifyResult = null
      try {
        verifyResult = await onVerifyCode(data)
      } catch (error) {
        logger.warn(`qq-free channel: 入群验证失败 ${error instanceof Error ? error.message : String(error)}`)
      }
      if (verifyResult !== null && verifyResult.handled === true) {
        if (typeof verifyResult.reply === 'string' && verifyResult.reply.length > 0) {
          await sendReply('group', openid, id, verifyResult.reply, { quote: true, reference: refIdx })
        }
        if (typeof verifyResult.afterReply === 'function') {
          try {
            await verifyResult.afterReply()
          } catch (error) {
            logger.warn(`qq-free channel: 验证回复后操作失败 ${error instanceof Error ? error.message : String(error)}`)
          }
        }
        return
      }
    }

    // 屏蔽成员：完全忽略该成员在此群的消息
    if (scope === 'group' && typeof onMemberBlocked === 'function' && onMemberBlocked({ groupOpenid: openid, memberOpenid: asker })) {
      return
    }

    // 屏蔽 @ 目标：消息里 @ 了被屏蔽的人就整条忽略
    if (scope === 'group' && typeof onMentionBlocked === 'function' && onMentionBlocked({ groupOpenid: openid, mentions: data.mentions })) {
      return
    }

    // 违规消息处理：违禁词 / 自动撤回链接 / 自动撤回脏话 / 自动撤回违规内容，命中后撤回/禁言/踢人，
    // 并回一条警告，不再走 AI。四个开关里只要有一个开着就往主模块送一次，由那边决定具体命中哪一类。
    const moderationBlocked = typeof onGroupFeatureBlocked === 'function'
      && onGroupFeatureBlocked(openid, 'moderation')
      && onGroupFeatureBlocked(openid, 'linkFilter')
      && onGroupFeatureBlocked(openid, 'abuseFilter')
      && onGroupFeatureBlocked(openid, 'contentFilter')
    if (scope === 'group' && typeof onGroupModeration === 'function' && !moderationBlocked) {
      let moderation = null
      try {
        moderation = await onGroupModeration({
          groupOpenid: openid,
          messageId: id,
          memberOpenid: asker,
          memberName: askerName,
          memberRole: String(data.author?.member_role ?? ''),
          content: data.content,
          attachments: Array.isArray(data.attachments) ? data.attachments : [],
          timestamp: data.timestamp,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        setStatus({ lastError: message })
        logger.warn(`qq-free channel: 违规消息处理失败: ${message}`)
      }
      if (moderation !== null && moderation.handled === true) {
        if (typeof moderation.reply === 'string' && moderation.reply.length > 0) {
          try {
            await sendReply('group', openid, id, moderation.reply, { quote: true, reference: refIdx })
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            setStatus({ lastError: message })
            logger.warn(`qq-free channel: 违规警告发送失败: ${message}`)
          }
        }
        return
      }
    }

    // 「@某人 获取信息」：公开查询，不需要管理员；群全量消息必须 @ 当前机器人
    if (scope === 'group' && typeof onInfoCommand === 'function'
      && (type !== 'GROUP_MESSAGE_CREATE' || mentionsBot(data))) {      let infoReply = null
      try {
        infoReply = await onInfoCommand(data)
      } catch (error) {
        logger.warn(`qq-free channel: 查询成员信息失败 ${error instanceof Error ? error.message : String(error)}`)
      }
      const info = typeof infoReply === 'string'
        ? { text: infoReply, avatar: '' }
        : (infoReply !== null && typeof infoReply === 'object' ? infoReply : null)
      const infoText = String(info?.text ?? '')
      if (infoText.length > 0) {
        await sendReply('group', openid, id, infoText, { avatar: info?.avatar, quote: true, reference: refIdx })
        return
      }
    }

    // 签到 / 今日运势：功能没开启时**完全静默**，不能落到聊天里回复
    if (scope === 'group') {
      const plain = stripMentions(data.content).trim()
      const featureBlocked = (feature) => typeof onGroupFeatureBlocked === 'function' && onGroupFeatureBlocked(openid, feature)
      if (/^[/／]?(签到|打卡)[!！。.，,~～]*$/.test(plain) && featureBlocked('checkin')) return
      if (/^[/／]?(今日运势|今日运程|抽运势)$/.test(plain) && featureBlocked('fortune')) return
    }

    // 签到：发「签到」或「@机器人 签到」都算，每天一次，本地保存积分
    if (scope === 'group' && typeof onCheckIn === 'function') {
      let checkinReply = null
      try {
        checkinReply = await onCheckIn(data)
      } catch (error) {
        logger.warn(`qq-free channel: 签到失败 ${error instanceof Error ? error.message : String(error)}`)
      }
      // 签到可以返回 { text, avatar }：文字和二次元配图合成同一条消息
      const checkinText = typeof checkinReply === 'string'
        ? checkinReply
        : (checkinReply !== null && typeof checkinReply === 'object' ? String(checkinReply.text ?? '') : '')
      const checkinAvatar = checkinReply !== null && typeof checkinReply === 'object'
        ? String(checkinReply.avatar ?? '')
        : ''
      // 签到配图的显示尺寸（按原图比例算好，没给就用 320×420 的框）
      const checkinImageSize = checkinReply !== null && typeof checkinReply === 'object' && checkinReply.avatarSize !== null
        && typeof checkinReply.avatarSize === 'object'
        ? { width: Number(checkinReply.avatarSize.width) || 0, height: Number(checkinReply.avatarSize.height) || 0 }
        : null
      // 配图拿不到图时的兜底：上传本地文件走富媒体（msg_type=7），一定发得出去
      const checkinImageFile = checkinReply !== null && typeof checkinReply === 'object'
        ? String(checkinReply.avatarFile ?? '')
        : ''
      if (checkinText.length > 0) {
        await sendReply('group', openid, id, checkinText, {
          quote: true,
          reference: refIdx,
          ...(checkinAvatar.length > 0
            ? {
              avatar: checkinAvatar,
              avatarAlt: '签到配图',
              ...(checkinImageSize !== null ? { avatarWidth: checkinImageSize.width, avatarHeight: checkinImageSize.height } : {}),
              ...(checkinImageFile.length > 0 ? { avatarFile: checkinImageFile } : {}),
            }
            : {}),
        })
        return
      }
    }

    // 今日运势：无需 @机器人，任何人发「今日运势」都触发，每天一次
    if (scope === 'group' && typeof onFortune === 'function') {
      let fortuneReply = null
      try {
        fortuneReply = await onFortune(data)
      } catch (error) {
        logger.warn(`qq-free channel: 今日运势失败 ${error instanceof Error ? error.message : String(error)}`)
      }
      if (typeof fortuneReply === 'string' && fortuneReply.length > 0) {
        await sendReply('group', openid, id, fortuneReply, { quote: true, reference: refIdx })
        return
      }
    }

    // 群全量消息里，默认必须 @ 当前机器人；禁/解/踢、同意/拒绝、引用+撤回 允许不 @
    if (scope === 'group' && type === 'GROUP_MESSAGE_CREATE'
      && !mentionsBot(data) && !isOpenModerationCommand(data)) return

    // 群里管理员用「同意 / 拒绝 <申请号>」处理入群申请：走被动回复，不耗主动消息
    // 群信息 / 禁言 / 解禁 / 踢人 / 代管 / 引用撤回都是常开的「群管理」；同意 / 拒绝看「入群申请处理」
    const commandText = stripMentions(data.content).trim().replace(/^[/／]\s*/, '')
    const wantsGroupInfo = /^(群信息|获取群信息|群公告|查看群公告)$/.test(commandText)
    const wantsJoinApproval = /^(同意|通过|拒绝|不同意|拉黑)(\s|$)/.test(commandText)
    const wantsModeration = /^(禁|解|踢|飞|禁言|解禁|解除禁言|踢人|踢出|移出)\s*\d*\s*(?:分钟|分)?$/.test(commandText)
    // 引用 + 撤回：文本是「撤回」，且带引用标记。同时也认 @机器人 的写法（兼容之前的行为）
    const wantsQuoteRecall = isRecallCommandText(commandText) && (hasQuoteMark(data) || mentionsBot(data))
    const wantsManagerConfig = /^(添加代管|取消代管|代管列表)$/.test(commandText)
    // 入群待处理：常开，管理员随时可以重发未处理申请通知（不需要 @机器人）
    const wantsJoinPending = /^入群待处理$/.test(commandText)
    // 状态：常开能力，不需要任何权限、不受群功能开关影响
    const wantsStatus = /^状态$/.test(commandText)
    const featureBlocked = (feature) => typeof onGroupFeatureBlocked === 'function' && onGroupFeatureBlocked(openid, feature)
    // 「群管理」现在常开：这里按功能放行，别再被旧的 commands 开关挡住
    const allowByFeature = wantsGroupInfo || wantsModeration || wantsQuoteRecall || wantsManagerConfig || wantsStatus || wantsJoinPending
      || (wantsJoinApproval && !featureBlocked('joinRequest'))
    if (scope === 'group' && typeof onGroupCommand === 'function' && allowByFeature) {
      let commandReply = null
      try {
        commandReply = await onGroupCommand(data)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        setStatus({ lastError: message })
        logger.warn(`qq-free channel: 群管理命令失败: ${message}`)
        commandReply = `处理失败：${message}`
      }
      if (typeof commandReply === 'string' && commandReply.length > 0) {
        status.messages += 1
        status.lastEventAt = new Date().toISOString()
        await sendReply('group', openid, id, commandReply, { quote: true, reference: refIdx })
        return
      }
    }

    // 群全量消息事件只有 @ 机器人的那条才处理，避免对每条群消息都插嘴
    if (scope === 'group' && typeof onGroupFeatureBlocked === 'function' && onGroupFeatureBlocked(openid, 'chat')) return
    if (type === 'GROUP_MESSAGE_CREATE' && !mentionsBot(data)) return
    // 私聊：只走「闲聊」，且必须开着私聊闲聊才回复（不处理签到/运势/禁言等任何指令）
    if (scope === 'c2c') {
      if (typeof onPrivateChatEnabled === 'function' && onPrivateChatEnabled() !== true) return
      const privateQuestion = stripMentions(data.content)
      if (privateQuestion.length === 0) return
      status.messages += 1
      status.lastEventAt = new Date().toISOString()
      const privateKey = `c2c:${openid}`
      const privatePrev = queues.get(privateKey) ?? Promise.resolve()
      const privateNext = privatePrev
        .then(() => handleMessage({ scope, openid, msgId: id, question: privateQuestion, key: privateKey, asker, askerName, mentioned: true, reference: refIdx }))
        .catch((error) => {
          const message = error instanceof Error ? error.message : String(error)
          setStatus({ lastError: message })
          logger.warn(`qq-free channel: 私聊处理失败: ${message}`)
        })
      queues.set(privateKey, privateNext)
      return
    }
    const question = stripMentions(data.content)

    status.messages += 1
    status.lastEventAt = new Date().toISOString()
    const key = `${scope}:${openid}`
    const previous = queues.get(key) ?? Promise.resolve()
    const next = previous
      .then(() => handleMessage({ scope, openid, msgId: id, question, key, asker, askerName, mentioned: scope === 'group' ? mentionsBot(data) : true, reference: refIdx }))
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error)
        setStatus({ lastError: message })
        logger.warn(`qq-free channel: 处理消息失败: ${message}`)
      })
    queues.set(key, next)
  }

  async function sendReply(scope, openid, msgId, text, options = {}) {
    const token = await getAccessToken()
    const path = scope === 'c2c'
      ? `/v2/users/${encodeURIComponent(openid)}/messages`
      : `/v2/groups/${encodeURIComponent(openid)}/messages`
    const chunks = chunkText(text)
    // msg_seq 必须逐条递增（同一条 msg_id 最多 5 条被动回复），失败重试也占序号
    let seqNo = 0
    const nextSeq = () => { seqNo += 1; return seqNo }
    // 头像/配图只挂在第一条上：文字和图片必须在同一条消息里（平台不接受就用引用）
    // 单聊也支持自定义 Markdown，所以 c2c 一样走图文合并
    const avatar = String(options.avatar ?? '').trim()
    const avatarImage = {
      alt: String(options.avatarAlt ?? '头像'),
      width: Number(options.avatarWidth) || 100,
      height: Number(options.avatarHeight) || 100,
    }
    // 引用用的索引（REFIDX_…）：由调用方把事件里的 msg_idx 传进来
    const reference = String(options.reference ?? '').trim()
    // 机器人自己发的群消息也登记「REFIDX 索引 → 官方消息 id」：之后有人引用这条 + 「撤回」时能对上
    const noteSent = (body, payload) => {
      if (scope !== 'group' || typeof onGroupMessageSent !== 'function') return
      const sentId = body && typeof body.id === 'string' ? body.id : ''
      if (sentId.length === 0) return
      try {
        onGroupMessageSent({
          groupOpenid: openid,
          messageId: sentId,
          refIndex: String(body?.ext_info?.ref_idx ?? '').trim(),
          content: String(payload?.content ?? payload?.markdown?.content ?? ''),
          timestamp: new Date().toISOString(),
        })
      } catch {
        // 缓存失败不影响发送
      }
    }
    const passive = async (payload) => {
      const body = await apiRequest(token, 'POST', path, {
        ...payload,
        msg_id: msgId,
        msg_seq: nextSeq(),
      })
      noteSent(body, payload)
      return body
    }
    /**
     * 第一条消息尽量带引用：`msg_id` 只决定「回哪条消息」，真正让客户端画出
     * 引用气泡的是 `message_reference.message_id`（必须是 REFIDX 索引）。
     * 平台不认这个索引时退回不带引用的同一条，内容照常送达。
     */
    const passiveQuoted = async (payload) => {
      if (reference.length === 0) return passive(payload)
      try {
        const body = await apiRequest(token, 'POST', path, {
          ...payload,
          msg_id: msgId,
          msg_seq: nextSeq(),
          message_reference: { message_id: reference },
        })
        noteSent(body, payload)
        return body
      } catch (error) {
        logger.warn(`qq-free channel: 带引用发送被拒，改发不带引用的同一条: ${error instanceof Error ? error.message : String(error)}`)
        return passive(payload)
      }
    }
    let sent = 0
    for (let index = 0; index < chunks.length; index += 1) {
      const first = index === 0
      const mention = first && scope === 'group' && typeof options.mention === 'string' && options.mention.length > 0
        ? options.mention
        : ''
      // 带图（头像/配图）的回复：**图优先，引用让路**。
      // 实测（2026-12）：QQ 客户端在「引用 + Markdown 图」同时存在时会把 Markdown 整段降级成
      // 纯文本 —— 结果就是一条引用消息 + 一条重复文字，图还是不显示。
      // 所以有图时这一条不带 message_reference，保证图真的画出来。
      const hasImage = first && avatar.length > 0
      // 只有第一条带引用：多段拆发时后面几段再引用会把原消息刷满气泡
      const quoteHere = first && options.quote === true && !hasImage
      const post = quoteHere ? passiveQuoted : passive
      const fallbackPrefix = first && mention.length > 0 && options.mentionName
        ? `@${options.mentionName} `
        : ''
      if (hasImage) {
        const merged = `${fallbackPrefix}${chunks[index]}`
        const mergedMarkdown = avatarMarkdown(merged, avatar, avatarImage)
        // ① 图文合并成一条（不带引用）
        try {
          await passive({ msg_type: 2, markdown: { content: mergedMarkdown, force_verify_image_resource: true } })
          sent += 1
          continue
        } catch (error) {
          logger.warn(`qq-free channel: 图文合并消息被拒，改走「文字 → 图片」两条: ${error instanceof Error ? error.message : String(error)}`)
        }
        // ② 兜底：文字一条 → 图片一条（图片引用那条文字，图本身是富媒体，不受降级影响）
        const textBody = await passive({ content: merged, msg_type: 0 })
        sent += 1
        if (typeof uploadMedia === 'function') {
          try {
            // 机器人自己发的消息：引用索引在响应的 ext_info.ref_idx 里
            const textRef = String(textBody?.ext_info?.ref_idx ?? '').trim()
            const fileInfo = String(await uploadMedia(openid, String(options.avatarFile ?? '').length > 0 ? { path: String(options.avatarFile) } : avatar) ?? '')
            if (fileInfo.length > 0) {
              await passive({
                msg_type: 7,
                media: { file_info: fileInfo },
                ...(textRef.length > 0 ? { message_reference: { message_id: textRef } } : {}),
              })
            }
          } catch (uploadError) {
            logger.warn(`qq-free channel: 配图上传失败，只发了文字: ${uploadError instanceof Error ? uploadError.message : String(uploadError)}`)
          }
        }
        continue
      }
      if (mention.length > 0 && !quoteHere) {
        try {
          await post({ msg_type: 2, markdown: { content: `<qqbot-at-user id="${mention}"/> ${chunks[index]}` } })
          sent += 1
          continue
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          logger.warn(`qq-free channel: Markdown @ 失败，降级为文字: ${message}`)
        }
      }
      await post({ content: `${fallbackPrefix}${chunks[index]}`, msg_type: 0 })
      sent += 1
    }
    return sent
  }

  /**
   * 生成回复超时保护：一次模型调用卡住时不能让这个群的聊天队列永远停住
   * （否则后面每条 @ 机器人都不再有回应）。
   */
  function withReplyTimeout(promise, ms = 90_000) {
    let timer = null
    return Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`生成回复超时（${Math.round(ms / 1000)} 秒）`)), ms)
        timer.unref?.()
      }),
    ]).finally(() => {
      if (timer !== null) clearTimeout(timer)
    })
  }

  async function handleMessage({ scope, openid, msgId, question, key, asker, askerName, mentioned = false, reference = '' }) {
    const cfg = getConfig()
    const history = histories.get(key) ?? []
    let answer = ''
    let source = 'deepseek'
    if (question.length === 0) {
      answer = '在的，直接问我问题就行。'
      source = 'prompt'
    } else {
      // 不管分类结果先查问答库：避免「本来是个问题」被误判成闲聊而答偏
      try {
        const isQuestion = typeof classifyQuestion === 'function' ? await classifyQuestion(question) : true
        // 把「这条消息是否 @ 了机器人」传给问答库，由触发方式决定要不要查、怎么查
        const match = searchQa(question, { mentioned: mentioned === true }) ?? null
        if (match !== null) {
          answer = String(match.entry.answer ?? '').trim()
          source = 'library'
          recordQaHit(match.entry)
        }
        if (answer.length === 0) {
          try {
            answer = await withReplyTimeout(generateReply({
              question,
              history,
              persona: cfg.chatPersona || '',
              mode: isQuestion ? 'question' : 'chat',
              chatPersona: cfg.chatAgentPersona || '',
            }))
            source = isQuestion ? 'deepseek' : 'agent'
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            setStatus({ lastError: message })
            logger.warn(`qq-free channel: 生成回复失败: ${message}`)
            // 提问模式失败时再用闲聊人设跑一次，能答就答（自愈），避免静默
            if (isQuestion) {
              try {
                answer = await withReplyTimeout(generateReply({
                  question,
                  history,
                  persona: cfg.chatPersona || '',
                  mode: 'chat',
                  chatPersona: cfg.chatAgentPersona || '',
                }))
                source = 'agent-fallback'
              } catch (fallbackError) {
                const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : String(fallbackError)
                setStatus({ lastError: fallbackMessage })
                logger.warn(`qq-free channel: 闲聊模式兜底也失败: ${fallbackMessage}`)
              }
            }
          }
          if (answer.length === 0) {
            answer = '（刚才走神了一下，没生成出来，能再说一遍吗？）'
            source = 'fallback'
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        setStatus({ lastError: message })
        logger.warn(`qq-free channel: 处理提问失败: ${message}`)
        answer = '（刚才走神了一下，没生成出来，能再说一遍吗？）'
        source = 'fallback'
      }
    }
    if (answer.length === 0) return
    // 群里回答必须 @ 提问的人，并且**真正引用**原消息：
    // msg_id 只让它成为被动回复，引用气泡靠 message_reference（事件里的 msg_idx 索引）。
    const sent = await sendReply(scope, openid, msgId, answer, {
      mention: scope === 'group' ? asker : '',
      mentionName: askerName,
      quote: true,
      reference,
    })
    history.push({ role: 'user', text: question })
    history.push({ role: 'assistant', text: answer })
    while (history.length > MAX_HISTORY) history.shift()
    histories.set(key, history)
    status.replies += sent
    onReply?.({
      at: new Date().toISOString(),
      scope,
      openid,
      asker,
      askerName,
      question,
      answer,
      source,
      chunks: sent,
    })
  }

  return {
    start() {
      if (running) return status
      running = true
      attempt = 0
      // 上次进程留下的网关 session：先 RESUME，尽量补收掉线期间的成员退群等事件
      let saved = null
      try {
        saved = typeof getGatewaySession === 'function' ? getGatewaySession() : null
      } catch {
        saved = null
      }
      sessionId = saved !== null && typeof saved.sessionId === 'string' && saved.sessionId.length > 0 ? saved.sessionId : null
      seq = saved !== null && Number.isFinite(Number(saved.seq)) ? Math.max(0, Number(saved.seq)) : 0
      setStatus({ state: 'connecting', since: new Date().toISOString(), lastError: '' })
      void connect()
      return status
    },
    stop() {
      running = false
      attempt = 0
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      stopHeartbeat()
      const active = socket
      socket = null
      try {
        active?.close()
      } catch {
        // ignore
      }
      sessionId = null
      seq = 0
      setStatus({ state: 'stopped', connectedAt: null })
      return status
    },
    status() {
      return { ...status }
    },
    /** Webhook 模式收到平台事件时，复用和 WebSocket 完全相同的事件分发逻辑。 */
    async ingestEvent(type, data, eventId = '') {
      const token = await getAccessToken()
      await handleDispatch(type, data, { eventId: String(eventId ?? ''), token })
    },
    lastHelloAt() {
      return lastHelloAt
    },
  }
}
