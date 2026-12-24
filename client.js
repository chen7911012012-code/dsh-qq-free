/**
 * QQ 官方机器人「自由发言台」——浏览器半边。
 *
 * 注册两个展示位：
 * - `main` 主面板（侧栏「QQ 自由发言」入口）
 * - `settings.section` 设置页栏目
 *
 * 所有数据走同源 HTTP 路由（/qq-free/*），由宿主插件提供；
 * 视觉全部使用宿主主题变量（--dsw-alias-*），不引入任何外部依赖。
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-qq-free',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState, useCallback } = React

    const STYLE_ID = 'qq-free-panel-styles'
    const MAIN_PANEL_ID = 'qq-free'
    const PACKAGE_NAME = '@local/dsh-qq-free'
    // 群功能开关：不含获取信息、群管理（两者始终开启，不可关闭，也不在这里显示）
    const QQ_FEATURE_LABELS = {
      chat: 'AI 聊天',
      auto: '自主发言',
      welcome: '入群欢迎',
      joinNotice: '入群申请通知',
      joinRequest: '入群申请处理',
      joinVerify: '入群人机验证',
      fortune: '今日运势',
      moderation: '违禁词',
      linkFilter: '自动撤回链接',
      abuseFilter: '自动撤回脏话',
      contentFilter: '自动撤回违规内容',
      recall: '撤回复述', checkin: '签到',
    }

    // 成员显示名：没有昵称（或旧数据把 openid 当昵称）时退回「成员<尾号>」，不显示 32 位 openid
    function memberLabel(name, openid) {
      const label = String(name ?? '').trim()
      const id = String(openid ?? '')
      if (label.length > 0 && label !== id) return label
      return id.length >= 6 ? `成员${id.slice(-6)}` : '成员'
    }

    /** 入群时间：2025年-04月-12日-10:20 */
    function fmtJoinTime(value) {
      if (!value) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value)
      const pad = (n) => String(n).padStart(2, '0')
      return `${date.getFullYear()}年-${pad(date.getMonth() + 1)}月-${pad(date.getDate())}日-${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    const CSS = `
.qqf-page {
  height: 100%; min-height: 0; overflow: auto; box-sizing: border-box;
  padding: 24px clamp(16px, 4vw, 48px) 40px;
  color: var(--dsw-alias-label-primary, #1f2329);
  background: transparent;
  font-size: 13px;
}
.qqf-wrap { max-width: 1120px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
.qqf-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.qqf-title { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.3; }
.qqf-sub { margin: 6px 0 0; color: var(--dsw-alias-label-secondary, #646a73); line-height: 1.6; max-width: 46em; }
.qqf-note {
  margin: 0; padding: 8px 12px; border-radius: 8px; font-size: 12px; line-height: 1.65;
  color: var(--dsw-alias-label-secondary, #646a73);
  background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.08));
  border-left: 3px solid var(--dsw-alias-state-warn-primary, #d29922);
}
.qqf-draft {
  display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 8px;
  border: 1px dashed var(--dsw-alias-border-l2, rgba(128,128,128,.35));
  background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.06));
}
.qqf-draft-text { line-height: 1.6; white-space: pre-wrap; word-break: break-word; }
.qqf-badges { display: flex; gap: 8px; flex-wrap: wrap; }
.qqf-badge {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35));
  color: var(--dsw-alias-label-secondary, #646a73); font-size: 12px; white-space: nowrap;
}
.qqf-badge--on { color: var(--dsw-alias-state-success-primary, #2ea043); border-color: currentColor; }
.qqf-badge--warn { color: var(--dsw-alias-state-warn-primary, #d29922); border-color: currentColor; }
.qqf-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.qqf-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(330px, 1fr)); gap: 16px; align-items: start; }
.qqf-card {
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.22));
  background: var(--dsw-alias-bg-layer-1, rgba(128,128,128,.04));
  border-radius: 12px; padding: 16px; display: flex; flex-direction: column; gap: 12px;
}
.qqf-card--wide { grid-column: 1 / -1; }
.qqf-card-head { display: flex; flex-direction: column; gap: 4px; }
.qqf-card h3 { margin: 0; font-size: 14px; font-weight: 600; }
.qqf-hint { margin: 0; font-size: 12px; line-height: 1.65; color: var(--dsw-alias-label-tertiary, #8a9099); }
.qqf-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.qqf-grow { flex: 1 1 160px; min-width: 0; }
.qqf-field { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--dsw-alias-label-secondary, #646a73); flex: 1 1 120px; min-width: 0; }
.qqf-field--full { flex-basis: 100%; }
.qqf-input, .qqf-select, .qqf-textarea {
  width: 100%; box-sizing: border-box; font: inherit; font-size: 13px;
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.06));
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35));
  border-radius: 8px; padding: 7px 10px; outline: none;
  transition: border-color .15s ease, box-shadow .15s ease;
}
.qqf-input:focus, .qqf-select:focus, .qqf-textarea:focus {
  border-color: var(--dsw-alias-brand-primary, #4d6bfe);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 18%, transparent);
}
.qqf-textarea { resize: vertical; min-height: 76px; line-height: 1.6; }
.qqf-btn {
  font: inherit; font-size: 13px; cursor: pointer; padding: 7px 14px; border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.4));
  background: transparent; color: inherit; white-space: nowrap;
  transition: background-color .15s ease, opacity .15s ease, border-color .15s ease;
}
.qqf-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.12)); }
.qqf-btn:disabled { opacity: .5; cursor: default; }
.qqf-btn--primary { background: var(--dsw-alias-brand-primary, #4d6bfe); border-color: transparent; color: var(--dsw-alias-label-on-color, #fff); font-weight: 500; }
.qqf-btn--primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-fill-hover, #3b5cf0); }
.qqf-btn--danger { color: var(--dsw-alias-state-error-primary, #f26d6d); border-color: currentColor; }
.qqf-btn--sm { padding: 4px 10px; font-size: 12px; }
.qqf-link { border: none; background: none; padding: 0; font: inherit; font-size: 12px; color: var(--dsw-alias-brand-primary, #4d6bfe); cursor: pointer; }
.qqf-answer {
  display: flex; flex-direction: column; gap: 10px; padding: 12px; border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.22));
  background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.06));
}
.qqf-answer-text { margin: 0; line-height: 1.7; white-space: pre-wrap; word-break: break-word; font-size: 13px; }
.qqf-qa-list {
  list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px;
  max-height: 360px; overflow: auto;
}
.qqf-qa-item {
  display: flex; justify-content: space-between; gap: 12px; align-items: flex-start;
  padding: 10px; border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.22)); border-radius: 8px;
}
.qqf-qa-main { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.qqf-qa-q { font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
.qqf-qa-a {
  color: var(--dsw-alias-label-secondary, #646a73); line-height: 1.6;
  overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical;
  white-space: pre-wrap; word-break: break-word;
}
.qqf-targets { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }.qqf-target {
  display: flex; justify-content: space-between; align-items: center; gap: 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.22));
  border-radius: 8px; padding: 8px 10px; font-size: 13px; min-width: 0;
}
.qqf-target-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.qqf-target-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qqf-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; color: var(--dsw-alias-label-tertiary, #8a9099); overflow: hidden; text-overflow: ellipsis; }
.qqf-chat { display: flex; flex-direction: column; gap: 8px; max-height: 240px; overflow: auto; padding: 2px; }
.qqf-chat-empty { color: var(--dsw-alias-label-tertiary, #8a9099); font-size: 12px; }
.qqf-msg {
  max-width: 86%; padding: 8px 10px; border-radius: 10px; line-height: 1.6;
  white-space: pre-wrap; word-break: break-word; font-size: 13px;
}
.qqf-msg--user { align-self: flex-end; background: var(--dsw-alias-brand-primary, #4d6bfe); color: var(--dsw-alias-label-on-color, #fff); }
.qqf-msg--assistant { align-self: flex-start; background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.08)); }
.qqf-log-wrap { overflow: auto; max-height: 320px; }
.qqf-log { width: 100%; border-collapse: collapse; font-size: 12px; }
.qqf-log th, .qqf-log td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.18)); vertical-align: top; }
.qqf-log th { color: var(--dsw-alias-label-secondary, #646a73); font-weight: 500; white-space: nowrap; }
.qqf-log td.qqf-log-text { word-break: break-word; }
.qqf-ok { color: var(--dsw-alias-state-success-primary, #2ea043); }
.qqf-fail { color: var(--dsw-alias-state-error-primary, #f26d6d); }
.qqf-notice {
  border-radius: 10px; padding: 10px 12px; font-size: 13px; line-height: 1.6;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35));
  background: var(--dsw-alias-bg-layer-1, rgba(128,128,128,.05));
}
.qqf-notice--error { color: var(--dsw-alias-state-error-primary, #f26d6d); border-color: currentColor; }
.qqf-notice--ok { color: var(--dsw-alias-state-success-primary, #2ea043); border-color: currentColor; }
.qqf-empty { color: var(--dsw-alias-label-tertiary, #8a9099); font-size: 13px; padding: 12px 0; }
.qqf-split { height: 1px; background: var(--dsw-alias-border-l1, rgba(128,128,128,.18)); }
@media (max-width: 560px) {
  .qqf-page { padding: 16px 12px 32px; }
  .qqf-card { padding: 12px; }
}
`

    /** 同源 JSON 请求。 */
    async function request(path, body) {
      const init = body === undefined
        ? { cache: 'no-store' }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      const response = await fetch(path, init)
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data.ok !== true) {
        throw new Error(data.error || `请求失败（HTTP ${response.status}）`)
      }
      return data
    }

    function useSnapshot() {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const load = useCallback(async () => {
        try {
          const next = await request('/qq-free/state')
          setData(next)
          setError('')
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
        }
      }, [])
      useEffect(() => {
        let stopped = false
        const tick = () => { if (!stopped) void load() }
        tick()
        const timer = setInterval(tick, 6000)
        return () => { stopped = true; clearInterval(timer) }
      }, [load])
      return { data, error, reload: load, setData }
    }

    function Badge({ tone, children }) {
      const className = `qqf-badge${tone ? ` qqf-badge--${tone}` : ''}`
      return h('span', { className }, h('span', { className: 'qqf-dot' }), children)
    }

    function Card({ title, hint, wide, children, actions }) {
      return h('section', { className: `qqf-card${wide ? ' qqf-card--wide' : ''}` },
        h('div', { className: 'qqf-card-head' },
          h('div', { className: 'qqf-row' }, h('h3', { className: 'qqf-grow' }, title), actions),
          hint ? h('p', { className: 'qqf-hint' }, hint) : null),
        children)
    }

    function TargetSelect({ targets, boards, value, onChange, ariaLabel }) {
      return h('select', {
        className: 'qqf-select qqf-grow',
        'aria-label': ariaLabel || '选择会话目标',
        value: value || '',
        onChange: (event) => onChange(event.target.value),
      },
        h('option', { value: '' }, targets.length === 0 && (boards?.length ?? 0) === 0 ? '（还没有会话目标）' : '选择会话目标…'),
        targets.map((target) => h('option', { key: target.id, value: target.id },
          `${target.name} · ${target.scope === 'group' ? '群聊' : '私聊'} · ${target.openid.slice(0, 6)}…${target.openid.slice(-4)}`)),
        (boards ?? []).map((board) => h('option', { key: board.id, value: board.id },
          `板块：${board.name}（${board.count} 个群）`)))
    }

    function Panel() {
      const { data, error, reload, setData } = useSnapshot()
      const [notice, setNotice] = useState(null)
      const [busy, setBusy] = useState('')
      const [form, setForm] = useState(null)
      const [autoForm, setAutoForm] = useState(null)
      const [targetForm, setTargetForm] = useState({ scope: 'group', openid: '', name: '' })
      const [targetId, setTargetId] = useState('')
      const [mentionOpenid, setMentionOpenid] = useState('')
      const [text, setText] = useState('')
      const [draft, setDraft] = useState('')
      const [topic, setTopic] = useState('')
      const [chatInput, setChatInput] = useState('')
      const [chat, setChat] = useState([])
      const [qa, setQa] = useState({ entries: [], stats: { count: 0, hits: 0, threshold: 0.45 } })
      const [qaQuestion, setQaQuestion] = useState('')
      const [qaAnswer, setQaAnswer] = useState('')
      const [qaKeywords, setQaKeywords] = useState('')
      const [qaEditingId, setQaEditingId] = useState('')
      const [qaAsk, setQaAsk] = useState('')
      const [qaResult, setQaResult] = useState(null)
      const [channelPersona, setChannelPersona] = useState(null)
      const [channelAgentPersona, setChannelAgentPersona] = useState(null)
      const [channelArmed, setChannelArmed] = useState(false)
      const [channelUseQa, setChannelUseQa] = useState(null)
      const [remoteForm, setRemoteForm] = useState(null)
      const [boardName, setBoardName] = useState('')
      const [boardTargetIds, setBoardTargetIds] = useState([])
      const [modForm, setModForm] = useState(null)
      const [cloudForm, setCloudForm] = useState(null)
      const [githubForm, setGithubForm] = useState(null)
      const [updateInfo, setUpdateInfo] = useState(null)
      const [blockGroup, setBlockGroup] = useState('')
      const [blockMember, setBlockMember] = useState('')
      const [blockName, setBlockName] = useState('')
      const [gbGroup, setGbGroup] = useState('')
      const [gbEnabled, setGbEnabled] = useState([])
      const [annForm, setAnnForm] = useState({ name: '', groups: [], date: '', time: '09:00', text: '', enabled: true })
      const [annImage, setAnnImage] = useState(null)
      // 分群网页公告：只在分群网页上显示，可选「仅显示一次」
      const [paForm, setPaForm] = useState({ text: '', mode: 'once', groups: [] })
      // 每个群的欢迎设置（面板逐群编辑）
      const [wgForms, setWgForms] = useState(null)
      // 每个群的入群问答自动通过
      const [jaForms, setJaForms] = useState(null)
      // 每个群的「按 QQ 等级自动同意」
      const [jlForms, setJlForms] = useState(null)
      // 每个群的「GitHub star 入群审核」（项目链接各自独立）
      const [jsForms, setJsForms] = useState(null)
      // GitHub star 审核的三段提示文案（全局共用）
      const [starTexts, setStarTexts] = useState(null)
      // 每个群的「名单链接自动同意入群」（链接里的 QQ 号随时更新）
      const [jwForms, setJwForms] = useState(null)
      const [wlInterval, setWlInterval] = useState(null)
      const [wlTestQq, setWlTestQq] = useState('')
      const [ownerId, setOwnerId] = useState(null)
      const [gmGroup, setGmGroup] = useState('')
      const [gmMember, setGmMember] = useState('')
      const [gmName, setGmName] = useState('')
      const [groupInfo, setGroupInfo] = useState('')
      const [jvEnabled, setJvEnabled] = useState(null)
      const [jvGroups, setJvGroups] = useState([])
      const [jvFailAction, setJvFailAction] = useState('kick')
      const [jvMuteMinutes, setJvMuteMinutes] = useState(60)
      const [jvMethod, setJvMethod] = useState('code')
      const [jvMuteOnJoin, setJvMuteOnJoin] = useState('none')
      const [jvSecondEnabled, setJvSecondEnabled] = useState(false)
      const [jvSecondGroups, setJvSecondGroups] = useState([])
      const [napcatEnabled, setNapcatEnabled] = useState(null)
      const [napcatUrl, setNapcatUrl] = useState('ws://127.0.0.1:3001')
      const [joinDetectSource, setJoinDetectSource] = useState('official')
      const [permCheckGroup, setPermCheckGroup] = useState('')
      const [permCheckText, setPermCheckText] = useState('')
      const [qaTriggerMode, setQaTriggerMode] = useState('both')
      const [napcatRosterGroup, setNapcatRosterGroup] = useState('')
      const [napcatRoster, setNapcatRoster] = useState([])
      const [napcatRosterBusy, setNapcatRosterBusy] = useState(false)
      const [cleanupForm, setCleanupForm] = useState(null)
      const [gpForm, setGpForm] = useState({ groupOpenid: '', expiresAt: '', token: '', say: true, joinApprove: true, memberManage: true, settings: true })
      const [fortuneForm, setFortuneForm] = useState(null)
      const [mentionMember, setMentionMember] = useState('')
      const [mentionName, setMentionName] = useState('')
      const [welcomeForm, setWelcomeForm] = useState(null)
      const [adminGroup, setAdminGroup] = useState('')
      const [joins, setJoins] = useState([])
      const [memberOpenid, setMemberOpenid] = useState('')
      const [muteMinutes, setMuteMinutes] = useState(60)
      const [joinBlacklist, setJoinBlacklist] = useState(false)
      const [kickArmed, setKickArmed] = useState(false)
      const [operatorName, setOperatorName] = useState('管理员')
      const [mediaFile, setMediaFile] = useState(null)
      const [mediaCaption, setMediaCaption] = useState('')
      const [replyLogFile, setReplyLogFile] = useState(null)
      const [memberSyncBusy, setMemberSyncBusy] = useState(false)
      // @ 群成员下拉：点击后才向服务端拉取该群成员，不在面板加载时下发
      const [mentionMembers, setMentionMembers] = useState([])
      const [mentionQuery, setMentionQuery] = useState('')
      const mentionLoadedGroup = useRef('')
      const noticeTimer = useRef(null)

      const flash = useCallback((kind, message) => {
        setNotice({ kind, message })
        if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(() => setNotice(null), 7000)
      }, [])

      useEffect(() => () => { if (noticeTimer.current !== null) clearTimeout(noticeTimer.current) }, [])

      async function loadMentionMembers(groupOpenid) {
        if (typeof groupOpenid !== 'string' || groupOpenid.length === 0) return
        if (mentionLoadedGroup.current === groupOpenid) return
        mentionLoadedGroup.current = groupOpenid
        try {
          const result = await request('/qq-free/group-members', { groupOpenid })
          setMentionMembers(Array.isArray(result.members) ? result.members : [])
        } catch (err) {
          mentionLoadedGroup.current = ''
          flash('error', err instanceof Error ? err.message : String(err))
        }
      }

      // 切换会话目标时清空已加载的 @ 成员列表，下次点击重新拉取
      useEffect(() => {
        const target = (data?.targets ?? []).find((item) => item.id === targetId) ?? null
        const openid = target !== null && target.scope === 'group' ? target.openid : ''
        if (mentionLoadedGroup.current !== openid) {
          mentionLoadedGroup.current = ''
          setMentionMembers([])
        }
      }, [data, targetId])

      async function syncMembersNow() {
        const target = (data?.targets ?? []).find((item) => item.id === targetId) ?? null
        if (target === null || target.scope !== 'group') {
          flash('error', '先在会话目标里选一个群聊')
          return
        }
        setMemberSyncBusy(true)
        try {
          const result = await request('/qq-free/members-sync', { groupOpenid: target.openid })
          flash('ok', result?.viaNapcat
            ? `已同步全部 ${Number(result?.groupsSynced) || 0} 个群：OneBot 共 ${Number(result?.totalNapcatMembers) || 0} 人，本群 ${Number(result?.napcatMembers) || 0} 人，本次补全 ${Number(result?.synced) || 0} 项（不再后台补全 QQ 等级，成员发言时会自动补）。${result?.matchedGroup === false ? '（该群未在 OneBot 中匹配到）' : ''}`
            : `已同步群成员：${Number(result?.synced) || 0} 人。`)
          mentionLoadedGroup.current = ''
          setMentionMembers([])
          await reload()
        } catch (err) {
          flash('error', err instanceof Error ? err.message : String(err))
        } finally {
          setMemberSyncBusy(false)
        }
      }

      const loadQa = useCallback(async () => {
        try {
          const result = await request('/qq-free/qa')
          setQa({ entries: result.entries, stats: result.stats })
        } catch {
          // 旧版本插件没有问答路由时保持沉默
        }
      }, [])

      useEffect(() => { void loadQa() }, [loadQa])
      useEffect(() => { void loadQa() }, [data?.qa?.count, data?.qa?.hits, loadQa])
      useEffect(() => {
        if (napcatRosterGroup === '' && data) {
          const first = (data.targets ?? []).find((item) => item.scope === 'group')
          if (first) setNapcatRosterGroup(first.openid)
        }
      }, [data, napcatRosterGroup])

      useEffect(() => {
        if (data === null) return
        if (form === null) {
          setForm({
            appId: data.credential.appId || '',
            appSecret: '',
            provider: data.model.provider || '',
            model: data.model.model || '',
            persona: data.persona || '',
            dailyLimit: data.limits.dailyLimit,
            quietHoursStart: data.limits.quietHoursStart,
            quietHoursEnd: data.limits.quietHoursEnd,
          })
        }
        if (autoForm === null) {
          setAutoForm({
            enabled: data.auto.enabled,
            targetId: data.auto.targetId || '',
            intervalMinutes: data.auto.intervalMinutes || 120,
            topics: data.auto.topics || '',
            imageUrl: data.auto.imageUrl || '',
          })
        }
        if (channelPersona === null) setChannelPersona(data.chat?.persona || '')
        if (channelAgentPersona === null) setChannelAgentPersona(data.chat?.agentPersona || '')
        if (data.chat && channelUseQa === null) setChannelUseQa(data.chat.useQa === true)
        if (remoteForm === null && data.remote) {
          setRemoteForm({
            enabled: data.remote.enabled === true,
            port: data.remote.port || 8788,
            token: data.remote.token || '',
            publicBaseUrl: data.remote.publicUrl || '',
          })
        }
        if (modForm === null && data.moderation) {          setModForm({
            enabled: data.moderation.enabled === true,
            words: (data.moderation.words || []).join('\n'),
            groups: (data.moderation.groups || []).join('\n'),
            contentAi: data.moderation.contentAi !== false,
            muteMinutes: data.moderation.muteMinutes || 10,
            muteAfter: data.moderation.muteAfter ?? 2,
            kickAfter: data.moderation.kickAfter ?? 3,
          })
        }
        if (cloudForm === null && data.cloud) {
          setCloudForm({
            enabled: data.cloud.enabled === true,
            url: data.cloud.url || '',
            user: data.cloud.user || '',
            password: '',
            auto: data.cloud.auto === true,
          })
        }
        if (ownerId === null) setOwnerId(data.ownerOpenid || '')
        if (jvEnabled === null && data.joinVerify) {
          setJvEnabled(data.joinVerify.enabled === true)
          setJvGroups(Array.isArray(data.joinVerify.groups) ? data.joinVerify.groups : [])
          setJvFailAction(data.joinVerify.failAction === 'mute' ? 'mute' : 'kick')
          setJvMuteMinutes(Number(data.joinVerify.muteMinutes) || 60)
          setJvMethod(data.joinVerify.method === 'button' ? 'button' : 'code')
          setJvMuteOnJoin(data.joinVerify.muteOnJoin === 'mute30d' ? 'mute30d' : 'none')
          setJvSecondEnabled(data.joinVerify.secondEnabled === true)
          setJvSecondGroups(Array.isArray(data.joinVerify.secondGroups) ? data.joinVerify.secondGroups : [])
        }
        if (napcatEnabled === null && data.napcat) {
          setNapcatEnabled(data.napcat.enabled === true)
          setNapcatUrl(String(data.napcat.wsUrl || data.napcat.url || 'ws://127.0.0.1:3001'))
        }
        if (data.joinDetect) setJoinDetectSource(data.joinDetect.source === 'onebot' ? 'onebot' : 'official')
        if (data.qaTriggerMode) setQaTriggerMode(['keyword', 'at', 'both'].includes(data.qaTriggerMode) ? data.qaTriggerMode : 'both')
        if (cleanupForm === null && data.inactiveCleanup) {
          setCleanupForm({
            enabled: data.inactiveCleanup.enabled === true,
            groups: Array.isArray(data.inactiveCleanup.groups) ? data.inactiveCleanup.groups : [],
            time: data.inactiveCleanup.time || '03:00',
            days: data.inactiveCleanup.days || 30,
            maxLevel: data.inactiveCleanup.maxLevel ?? 1,
            mode: data.inactiveCleanup.mode || 'daily',
            everyDays: data.inactiveCleanup.everyDays || 7,
            monthDay: data.inactiveCleanup.monthDay || 1,
          })
        }
        if (fortuneForm === null && data.fortune) {
          setFortuneForm({
            enabled: data.fortune.enabled === true,
            groups: Array.isArray(data.fortune.groups) ? data.fortune.groups : [],
          })
        }
        if (githubForm === null && data.github) {          setGithubForm({
            enabled: data.github.enabled === true,
            owner: data.github.owner || 'chen7911012012-code',
            repo: data.github.repo || 'dsh-qq-free',
            token: '',
            auto: data.github.auto === true,
          })
        }
        if (welcomeForm === null && data.welcome) {
          setWelcomeForm({
            enabled: data.welcome.enabled === true,
            text: data.welcome.text || '',
            groups: (data.welcome.groups || []).join('\n'),
            joinNotice: data.welcome.joinNoticeEnabled !== false,
            joinAvatar: data.welcome.joinNoticeAvatar !== false,
          })
        }
        if (wgForms === null && data.welcome) {
          const rows = {}
          for (const target of (data.targets || []).filter((item) => item.scope === 'group')) {
            const per = data.welcome.perGroup?.[target.openid]
            rows[target.openid] = {
              enabled: per ? per.enabled === true : data.welcome.enabled === true,
              text: per ? String(per.text || '') : String(data.welcome.text || ''),
            }
          }
          setWgForms(rows)
        }
        if (jaForms === null && data.joinAnswers) {
          const rows = {}
          for (const target of (data.targets || []).filter((item) => item.scope === 'group')) {
            const rule = data.joinAnswers[target.openid]
            rows[target.openid] = {
              enabled: rule?.enabled === true,
              question: rule?.question || '',
              answer: rule?.answer || '',
            }
          }
          setJaForms(rows)
        }
        if (jlForms === null && data.joinLevelRules) {
          const rows = {}
          for (const target of (data.targets || []).filter((item) => item.scope === 'group')) {
            const rule = data.joinLevelRules[target.openid]
            rows[target.openid] = {
              enabled: rule?.enabled === true,
              minLevel: Number(rule?.minLevel) || 30,
            }
          }
          setJlForms(rows)
        }
        if (jsForms === null && data.joinStarRules) {
          const rows = {}
          for (const target of (data.targets || []).filter((item) => item.scope === 'group')) {
            const rule = data.joinStarRules[target.openid]
            rows[target.openid] = {
              enabled: rule?.enabled === true,
              repoUrl: rule?.repoUrl || '',
            }
          }
          setJsForms(rows)
        }
        if (starTexts === null && data.joinStar?.texts) setStarTexts(data.joinStar.texts)
        if (jwForms === null && data.joinWhitelistRules) {
          const rows = {}
          for (const target of (data.targets || []).filter((item) => item.scope === 'group')) {
            const rule = data.joinWhitelistRules[target.openid]
            rows[target.openid] = {
              enabled: rule?.enabled === true,
              url: rule?.url || '',
              outside: rule?.outside === 'reject' ? 'reject' : 'ignore',
            }
          }
          setJwForms(rows)
        }
        if (wlInterval === null && data.joinWhitelist) setWlInterval(Number(data.joinWhitelist.intervalMinutes) || 5)
        if (adminGroup === '') {
          const firstGroup = (data.targets || []).find((target) => target.scope === 'group')
          if (firstGroup) setAdminGroup(firstGroup.openid)
        }
        if (replyLogFile === null) setReplyLogFile(data.replyLogFile || 'qq-replies.md')
      }, [data, form, autoForm, channelPersona, welcomeForm, adminGroup, replyLogFile, jwForms])

      useEffect(() => {
        if (data === null || autoForm === null) return
        if (autoForm.targetId === '' || data.targets.some((target) => target.id === autoForm.targetId)) return
        setAutoForm({ ...autoForm, targetId: '' })
      }, [data, autoForm])

      useEffect(() => {
        if (data === null) return
        if (targetId !== '' && data.targets.some((target) => target.id === targetId)) return
        const preferred = data.targets.find((target) => target.id === data.auto.targetId)
          ?? data.targets.find((target) => target.id === data.defaultTarget)
          ?? data.targets[0]
          ?? null
        setTargetId(preferred === null ? '' : preferred.id)
      }, [data, targetId])

      useEffect(() => {
        setMentionOpenid('')
      }, [targetId])

      async function run(key, action) {
        setBusy(key)
        try {
          const result = await action()
          if (result && result.state) setData(result.state)
          return result
        } catch (err) {
          flash('error', err instanceof Error ? err.message : String(err))
          return null
        } finally {
          setBusy('')
        }
      }

      if (error !== '' && data === null) {
        return h('div', { className: 'qqf-page' }, h('style', null, CSS),
          h('div', { className: 'qqf-wrap' },
            h('div', { className: 'qqf-notice qqf-notice--error' }, `读取插件状态失败：${error}`),
            h('p', { className: 'qqf-hint' }, '如果插件刚安装，稍等几秒后点下面的按钮重试。'),
            h('div', { className: 'qqf-row' }, h('button', { className: 'qqf-btn qqf-btn--primary', onClick: () => void reload() }, '重试'))))
      }

      if (data === null) {
        return h('div', { className: 'qqf-page' }, h('style', null, CSS), h('div', { className: 'qqf-wrap' }, h('div', { className: 'qqf-empty' }, '正在载入…')))
      }

      const targets = data.targets
      const providers = Array.isArray(data.model.providers) ? data.model.providers : []
      const providerOptions = form !== null && form.provider !== '' && !providers.some((provider) => provider.id === form.provider)
        ? [...providers, { id: form.provider, name: form.provider }]
        : providers
      const currentTarget = targets.find((target) => target.id === targetId) ?? null
      const usedToday = currentTarget === null ? 0 : (data.usage.find((item) => item.key === `${currentTarget.scope}:${currentTarget.openid}`)?.used ?? 0)
      const remaining = Math.max(0, data.limits.dailyLimit - usedToday)
      const credentialTone = data.credential.configured ? 'on' : 'warn'
      const modelTone = data.model.available ? 'on' : 'warn'
      const chatState = data.chat ?? { enabled: false, state: 'stopped' }
      const groupTargets = targets.filter((target) => target.scope === 'group')
      const groupMembers = mentionQuery.trim().length === 0
        ? mentionMembers
        : mentionMembers.filter((member) => {
          const text = `${memberLabel(member.name, member.openid)} ${member.name ?? ''} ${member.qq ?? ''} ${member.openid ?? ''}`.toLowerCase()
          return text.includes(mentionQuery.trim().toLowerCase())
        })
      const memberSyncState = currentTarget === null ? null : ((data.memberSync ?? {})[currentTarget.openid] ?? null)
      const pendingJoins = (joins.length > 0 ? joins : (data.pendingJoins ?? [])).map((item) => ({
        group_openid: item.group_openid ?? item.groupOpenid ?? adminGroup,
        member_openid: item.member_openid ?? item.memberOpenid ?? '',
        join_request_id: item.join_request_id ?? item.joinRequestId ?? '',
        username: item.username ?? '',
        apply_at: item.apply_at ?? item.applyAt ?? '',
        risk_tips: item.risk_tips ?? item.riskTips ?? '',
      }))
      const creatorCard = (props, ...children) => data.creator === true ? h(Card, props, ...children) : null
      const chatTone = chatState.enabled
        ? chatState.state === 'connected' ? 'on' : 'warn'
        : undefined
      const chatLabel = chatState.enabled !== true
        ? '通道未启用'
        : chatState.state === 'connected'
          ? '通道已连接'
          : chatState.state === 'connecting'
            ? '正在连接…'
            : chatState.state === 'error'
              ? '连接失败'
              : '通道已停止'

      async function saveConfig() {
        if (form === null) return
        const payload = {
          provider: form.provider.trim(),
          model: form.model.trim(),
          persona: form.persona,
          dailyLimit: Number(form.dailyLimit),
          quietHoursStart: form.quietHoursStart,
          quietHoursEnd: form.quietHoursEnd,
        }
        if (form.appId.trim() !== '') payload.appId = form.appId.trim()
        if (form.appSecret.trim() !== '') payload.appSecret = form.appSecret.trim()
        const result = await run('config', () => request('/qq-free/config', payload))
        if (result !== null) {
          setForm({ ...form, appSecret: '' })
          flash('ok', '设置已保存，立即生效。')
        }
      }

      async function addTarget() {
        const result = await run('target', () => request('/qq-free/targets', {
          action: 'add',
          scope: targetForm.scope,
          openid: targetForm.openid.trim(),
          name: targetForm.name.trim(),
        }))
        if (result !== null) {
          setTargetForm({ scope: 'group', openid: '', name: '' })
          flash('ok', '会话目标已添加。')
        }
      }

      async function removeTarget(target) {
        const result = await run(`remove-${target.id}`, () => request('/qq-free/targets', { action: 'remove', id: target.id }))
        if (result !== null) flash('ok', '已移除。')
      }

      async function sendNow() {
        const result = await run('send', () => request('/qq-free/send', { targetId, text, mention: mentionOpenid.trim() }))
        if (result !== null) {
          setText('')
          flash('ok', `已发送到 QQ${result.messageId ? `（消息 ${result.messageId}）` : ''}。`)
        }
      }

      async function generate(send) {
        const source = topic.trim() !== '' ? topic.trim() : text.trim()
        const result = await run(send ? 'generate-send' : 'generate', () => request('/qq-free/generate', { topic: source, targetId, send, mention: mentionOpenid.trim() }))
        if (result === null) return
        if (result.sent === true) {
          flash('ok', `DeepSeek 已直接说了一句：${result.text}`)
          return
        }
        if (text.trim() === '') {
          setText(result.text)
          flash('ok', 'DeepSeek 写好了一句，已填进输入框，可以改完再发。')
          return
        }
        setDraft(result.text)
        flash('ok', 'DeepSeek 写好了，在输入框下方可以选用。')
      }

      async function saveAuto() {
        const result = await run('auto', () => request('/qq-free/auto', {
          enabled: autoForm.enabled,
          targetId: autoForm.targetId || targetId,
          intervalMinutes: Number(autoForm.intervalMinutes),
          topics: autoForm.topics,
          imageUrl: autoForm.imageUrl ?? '',
        }))
        if (result !== null) flash('ok', '自动发言设置已保存。')
      }

      async function runAutoNow() {
        const result = await run('auto-now', () => request('/qq-free/auto', { runNow: true }))
        if (result !== null) flash('ok', `机器人在群里说：${result.text}`)
      }

      async function importTargets() {
        const result = await run('import', () => request('/qq-free/import', {}))
        if (result !== null) flash('ok', `导入完成：新增 ${result.imported} 个会话目标。`)
      }

      async function sendChat() {
        const question = chatInput.trim()
        if (question === '') return
        const nextChat = [...chat, { role: 'user', text: question }]
        setChat(nextChat)
        setChatInput('')
        const result = await run('chat', () => request('/qq-free/chat', { messages: nextChat }))
        if (result !== null) setChat([...nextChat, { role: 'assistant', text: result.text }])
      }

      function resetQaForm() {
        setQaQuestion('')
        setQaAnswer('')
        setQaKeywords('')
        setQaEditingId('')
      }

      async function saveQaEntry() {
        const result = await run('qa-save', () => request('/qq-free/qa', {
          action: qaEditingId === '' ? 'add' : 'update',
          id: qaEditingId === '' ? undefined : qaEditingId,
          question: qaQuestion,
          answer: qaAnswer,
          keywords: qaKeywords,
        }))
        if (result === null) return
        flash('ok', result.updated ? '问答已更新。' : '问答已添加。')
        resetQaForm()
        void loadQa()
      }

      async function removeQa(id) {
        const result = await run(`qa-remove-${id}`, () => request('/qq-free/qa', { action: 'remove', id }))
        if (result === null) return
        flash('ok', '问答已删除。')
        void loadQa()
      }

      function startEditQa(entry) {
        setQaEditingId(entry.id)
        setQaQuestion(entry.question)
        setQaAnswer(entry.answer)
        setQaKeywords(entry.keywords.join('，'))
      }

      async function askQa(fallback) {
        const question = qaAsk.trim()
        if (question === '') return
        const result = await run(fallback ? 'qa-deepseek' : 'qa-lookup', () => request('/qq-free/qa/lookup', { question, fallback }))
        if (result !== null) {
          setQaResult(result)
          void loadQa()
        }
      }

      async function sendQaAnswer() {
        if (qaResult === null || qaResult.answer === '') return
        const result = await run('qa-send', () => request('/qq-free/send', { targetId, text: qaResult.answer }))
        if (result !== null) flash('ok', '问答答案已发到 QQ。')
      }

      async function toggleChannel() {
        const enabling = data?.chat?.enabled !== true
        if (enabling && !channelArmed) {
          setChannelArmed(true)
          return
        }
        const result = await run('channel', () => request('/qq-free/channel', {
          enabled: enabling,
          confirm: true,
          persona: channelPersona ?? '',
        }))
        if (result === null) return
        setChannelArmed(false)
        flash('ok', enabling ? 'QQ AI 对话通道已启动。' : 'QQ AI 对话通道已停止。')
      }

      async function saveChannelPersona() {
        const result = await run('channel-persona', () => request('/qq-free/channel', {
          enabled: data?.chat?.enabled === true,
          confirm: true,
          persona: channelPersona ?? '',
          agentPersona: channelAgentPersona ?? '',
          useQa: channelUseQa !== false,
        }))
        if (result !== null) flash('ok', '对话设置已保存。')
      }

      async function saveRemote(regenerate) {
        if (remoteForm === null) return
        const result = await run(regenerate ? 'remote-regen' : 'remote', () => request('/qq-free/remote', {
          enabled: remoteForm.enabled,
          port: Number(remoteForm.port) || 8788,
          token: remoteForm.token,
          publicBaseUrl: remoteForm.publicBaseUrl ?? '',
          ...(regenerate ? { regenerate: true } : {}),
        }))
        if (result !== null) {
          const remote = result.state?.remote
          if (remote) {
            setRemoteForm({
              enabled: remote.enabled,
              port: remote.port,
              token: remote.token,
              publicBaseUrl: remote.publicUrl || '',
            })
          }
          flash('ok', regenerate ? '已生成新 token。' : '远程发言设置已保存。')
        }
      }

      async function addBoard() {
        if (boardName.trim() === '' || boardTargetIds.length === 0) return
        const result = await run('board', () => request('/qq-free/boards', {
          action: 'add',
          name: boardName.trim(),
          targetIds: boardTargetIds,
        }))
        if (result !== null) {
          setBoardName('')
          setBoardTargetIds([])
          flash('ok', '板块已添加。')
        }
      }

      async function removeBoard(board) {
        const result = await run(`board-${board.id}`, () => request('/qq-free/boards', { action: 'remove', id: board.id }))
        if (result !== null) flash('ok', '板块已删除。')
      }

      function toggleBoardTarget(id) {
        setBoardTargetIds((current) => current.includes(id)
          ? current.filter((item) => item !== id)
          : current.length >= 3 ? current : [...current, id])
      }

      async function saveModeration() {
        if (modForm === null) return
        const result = await run('moderation', () => request('/qq-free/config', {
          moderationEnabled: modForm.enabled,
          bannedWords: modForm.words.split(/[\n,，、]+/).map((word) => word.trim()).filter(Boolean),
          moderationGroups: modForm.groups.split(/[\n,，、\s]+/).map((group) => group.trim()).filter(Boolean),
          contentFilterAi: modForm.contentAi !== false,
          moderationMuteMinutes: Number(modForm.muteMinutes) || 10,
          moderationMuteAfter: Math.round(Number(modForm.muteAfter) || 0),
          moderationKickAfter: Math.round(Number(modForm.kickAfter) || 0),
        }))
        if (result !== null) flash('ok', '违禁词设置已保存。')
      }

      async function resetStrikes(key) {
        const result = await run('strikes', () => request('/qq-free/moderation', { action: 'reset', ...(key ? { key } : {}) }))
        if (result !== null) flash('ok', '违规次数已重置。')
      }

      async function addBlock() {
        if (blockGroup === '' || blockMember.trim() === '') return
        const result = await run('block', () => request('/qq-free/blocklist', {
          action: 'add',
          groupOpenid: blockGroup,
          memberOpenid: blockMember.trim(),
          name: blockName.trim(),
        }))
        if (result !== null) {
          setBlockMember('')
          setBlockName('')
          flash('ok', '已屏蔽该成员。')
        }
      }

      async function removeBlock(entry) {
        const result = await run(`block-${entry.memberOpenid}`, () => request('/qq-free/blocklist', {
          action: 'remove',
          groupOpenid: entry.groupOpenid,
          memberOpenid: entry.memberOpenid,
        }))
        if (result !== null) flash('ok', '已取消屏蔽。')
      }

      async function addMentionBlock() {
        if (blockGroup === '' || mentionMember.trim() === '') return
        const result = await run('mention-block', () => request('/qq-free/blocklist', {
          action: 'add-mention',
          groupOpenid: blockGroup,
          memberOpenid: mentionMember.trim(),
          name: mentionName.trim(),
        }))
        if (result !== null) {
          setMentionMember('')
          setMentionName('')
          flash('ok', '已屏蔽 @ 该成员的消息。')
        }
      }

      async function removeMentionBlock(entry) {
        const result = await run(`mention-block-${entry.memberOpenid}`, () => request('/qq-free/blocklist', {
          action: 'remove-mention',
          groupOpenid: entry.groupOpenid,
          memberOpenid: entry.memberOpenid,
        }))
        if (result !== null) flash('ok', '已取消 @ 屏蔽。')
      }

      function selectFeatureGroup(openid) {
        setGbGroup(openid)
        const current = (data?.groupFeatureStates ?? []).find((item) => item.groupOpenid === openid)
        setGbEnabled(Array.isArray(current?.enabled) ? [...current.enabled] : [])
      }

      async function saveGroupFeatures(enabled = gbEnabled) {
        if (gbGroup === '') {
          flash('error', '先在会话目标里选一个群聊')
          return
        }
        const result = await run('group-features', () => request('/qq-free/group-blocks', {
          action: 'save',
          groupOpenid: gbGroup,
          enabled,
        }))
        if (result !== null) {
          if (enabled.length === 0) flash('ok', '已关闭该群所有功能（获取信息 / 群管理仍然可用）。')
          else flash('ok', `已开启：${enabled.map((key) => QQ_FEATURE_LABELS[key] || key).join('、')}`)
        }
      }

      async function createGroupLink(groupOpenid) {
        const result = await run(`group-link-${groupOpenid}`, () => request('/qq-free/group-pages', {
          action: 'save',
          groupOpenid,
          say: true,
          joinApprove: true,
          memberManage: true,
          settings: true,
        }))
        if (result === null) return
        const page = (result.state?.groupPages ?? []).find((item) => item.groupOpenid === groupOpenid)
        if (page?.url) {
          try { await navigator.clipboard.writeText(page.url) } catch { /* 复制失败不影响创建 */ }
          flash('ok', `分群网页链接（已复制）：${page.url}`)
        } else {
          flash('ok', '分群网页链接已创建。')
        }
      }

      async function copyGroupLink(url) {
        try {
          await navigator.clipboard.writeText(url)
          flash('ok', `链接已复制：${url}`)
        } catch {
          flash('error', '复制失败，请手动复制链接。')
        }
      }

      async function clearMemberRecords() {
        const target = (data?.targets ?? []).find((item) => item.id === targetId) ?? null
        if (target === null || target.scope !== 'group') {
          flash('error', '先在会话目标里选一个群聊')
          return
        }
        if (!confirm('只清空该群的本地成员记录（不踢人、不影响群成员），确定？')) return
        const result = await run('members-clear', () => request('/qq-free/group-admin', {
          action: 'members-clear',
          groupOpenid: target.openid,
        }))
        if (result !== null) {
          mentionLoadedGroup.current = ''
          setMentionMembers([])
          flash('ok', `已清空本群成员记录 ${result.cleared ?? 0} 条（成员再次发言会自动重新记录）。`)
        }
      }

      async function publishPageAnnouncement() {
        const result = await run('page-announcement', () => request('/qq-free/page-announcements', {
          action: 'add',
          text: paForm.text,
          mode: paForm.mode,
          groups: paForm.groups,
        }))
        if (result !== null) {
          setPaForm({ text: '', mode: paForm.mode, groups: paForm.groups })
          flash('ok', '分群网页公告已发布。')
        }
      }

      async function togglePageAnnouncement(entry) {
        const result = await run(`page-announcement-${entry.id}`, () => request('/qq-free/page-announcements', {
          action: 'toggle',
          id: entry.id,
          active: entry.active === false,
        }))
        if (result !== null) flash('ok', entry.active === false ? '公告已启用。' : '公告已停用。')
      }

      async function removePageAnnouncement(entry) {
        const result = await run(`page-announcement-${entry.id}`, () => request('/qq-free/page-announcements', {
          action: 'remove',
          id: entry.id,
        }))
        if (result !== null) flash('ok', '已删除分群网页公告。')
      }

      async function saveAnnouncement() {        const result = await run('announcement', () => request('/qq-free/announcements', {
          action: 'save',
          name: annForm.name,
          groupOpenids: annForm.groups,
          date: annForm.date,
          time: annForm.time,
          text: annForm.text,
          enabled: annForm.enabled,
          ...(annImage ? { imageData: annImage.data, imageName: annImage.name } : {}),
        }))
        if (result !== null) {
          setAnnImage(null)
          flash('ok', '定时群公告已保存。')
        }
      }

      async function removeAnnouncement(entry) {
        const result = await run(`announcement-${entry.id}`, () => request('/qq-free/announcements', {
          action: 'remove',
          id: entry.id,
        }))
        if (result !== null) flash('ok', '已删除群公告。')
      }

      async function runAnnouncement(entry) {
        const result = await run(`announcement-run-${entry.id}`, () => request('/qq-free/announcements', {
          action: 'run',
          id: entry.id,
        }))
        if (result !== null) {
          const failed = (result.results ?? []).filter((item) => item.ok !== true)
          flash(failed.length > 0 ? 'error' : 'ok', failed.length > 0 ? failed[0].error : '已立即发送。')
        }
      }

      async function saveOwner() {
        const result = await run('owner', () => request('/qq-free/owner', { ownerOpenid: (ownerId ?? '').trim() }))
        if (result !== null) flash('ok', '主人已保存。')
      }

      async function addGroupManager() {
        if (gmGroup === '' || gmMember.trim() === '') return
        const result = await run('group-manager', () => request('/qq-free/group-managers', {
          action: 'save',
          groupOpenid: gmGroup,
          memberOpenid: gmMember.trim(),
          name: gmName.trim(),
        }))
        if (result !== null) {
          setGmMember('')
          setGmName('')
          flash('ok', '已添加代管。')
        }
      }

      async function removeGroupManager(entry) {
        const result = await run(`group-manager-${entry.memberOpenid}`, () => request('/qq-free/group-managers', {
          action: 'remove',
          groupOpenid: entry.groupOpenid,
          memberOpenid: entry.memberOpenid,
        }))
        if (result !== null) flash('ok', '已取消代管。')
      }

      async function fetchGroupInfo(groupOpenid) {
        if (groupOpenid === '') return
        const result = await run('group-info', () => request('/qq-free/group-info', { groupOpenid }))
        if (result !== null) setGroupInfo(result.text || '')
      }

      async function saveJoinVerify() {
        const result = await run('join-verify', () => request('/qq-free/config', {
          joinVerifyEnabled: jvEnabled === true,
          joinVerifyGroups: jvGroups,
          joinVerifyFailAction: jvFailAction === 'mute' ? 'mute' : 'kick',
          joinVerifyMuteMinutes: Math.max(1, Math.min(43200, Number(jvMuteMinutes) || 60)),
          joinVerifyMethod: jvMethod === 'button' ? 'button' : 'code',
          joinVerifyMuteOnJoin: jvMuteOnJoin === 'mute30d' ? 'mute30d' : 'none',
          joinVerifySecondEnabled: jvSecondEnabled === true,
          joinVerifySecondGroups: jvSecondGroups,
        }))
        if (result !== null) flash('ok', '入群验证设置已保存。')
      }

      async function saveNapcat() {
        const url = String(napcatUrl || '').trim()
        if (!/^wss?:\/\//i.test(url)) {
          flash('error', 'OneBot 地址要以 ws:// 或 wss:// 开头')
          return
        }
        const result = await run('napcat', () => request('/qq-free/config', {
          napcatSyncEnabled: napcatEnabled === true,
          napcatWsUrl: url,
        }))
        if (result !== null) flash('ok', 'OneBot 同步设置已保存。')
      }

      async function saveQaTrigger() {
        const result = await run('qa-trigger', () => request('/qq-free/qa', { action: 'trigger-mode', mode: qaTriggerMode }))
        if (result !== null) flash('ok', '问答库触发方式已保存。')
      }

      async function runPermissionCheck() {        const result = await run('perm-check', () => request('/qq-free/permission-check', { groupOpenid: permCheckGroup }))
        if (result === null) return
        const info = result.result ?? result
        setPermCheckText(String(info.text ?? '（没有返回内容）'))
        flash(info.ok === true ? 'ok' : 'error', info.ok === true ? '该群权限正常。' : '发现缺失权限，见下方清单。')
      }

      async function saveJoinDetect() {        const result = await run('join-detect', () => request('/qq-free/config', {
          joinDetectSource,
        }))
        if (result !== null) flash('ok', '入群检测来源已保存。')
      }

      async function syncNapcatNames() {
        const result = await run('napcat-sync', () => request('/qq-free/napcat-sync', {}))
        if (result === null) return
        const unmatched = Array.isArray(result.unmatched) ? result.unmatched.length : 0
        flash('ok', `已用 OneBot 补全 ${result.updated ?? 0} 个成员昵称、${result.enriched ?? 0} 条 QQ号/等级${unmatched > 0 ? `（${unmatched} 个群未匹配）` : ''}。`)
        if (napcatRosterGroup.length > 0) void loadNapcatRoster()
      }

      async function recoverNapcat() {
        setNapcatRosterBusy(true)
        try {
          await request('/qq-free/napcat-recover', {})
          flash('ok', '已重新检查 OneBot：成员昵称/QQ号已重新同步（不再后台补全 QQ 等级，成员发言时会自动补）。')
          await reload()
        } catch (error) {
          flash('error', error instanceof Error ? error.message : String(error))
        } finally {
          setNapcatRosterBusy(false)
        }
      }

      async function loadNapcatRoster() {
        const groupOpenid = String(napcatRosterGroup || '').trim()
        if (groupOpenid.length === 0) {
          flash('error', '先在列表里选一个群聊')
          return
        }
        setNapcatRosterBusy(true)
        try {
          const result = await request('/qq-free/napcat-roster', { groupOpenid })
          const members = Array.isArray(result?.members) ? result.members : []
          setNapcatRoster(members)
          flash('ok', `已加载 OneBot 群成员 ${members.length} 人（只读，不能 @ / 踢人）。`)
        } catch (error) {
          flash('error', error instanceof Error ? error.message : String(error))
        } finally {
          setNapcatRosterBusy(false)
        }
      }

      async function saveCleanup() {
        if (cleanupForm === null) return
        const result = await run('cleanup', () => request('/qq-free/config', {
          inactiveCleanupEnabled: cleanupForm.enabled,
          inactiveCleanupGroups: cleanupForm.groups,
          inactiveCleanupTime: cleanupForm.time,
          inactiveCleanupDays: Number(cleanupForm.days) || 30,
          inactiveCleanupMaxLevel: Number(cleanupForm.maxLevel) || 1,
          inactiveCleanupMode: ['every', 'monthly'].includes(cleanupForm.mode) ? cleanupForm.mode : 'daily',
          inactiveCleanupEveryDays: Number(cleanupForm.everyDays) || 7,
          inactiveCleanupMonthDay: Number(cleanupForm.monthDay) || 1,
        }))
        if (result !== null) flash('ok', '沉默成员清理设置已保存。')
      }

      async function cancelVerifications() {
        const result = await run('join-verify-cancel', () => request('/qq-free/join-verify/cancel', {}))
        if (result !== null) flash('ok', `已取消 ${result.cancelled ?? 0} 个待验证成员，下一位入群仍会验证。`)
      }

      async function saveGroupPage(overrides = {}) {
        const form = { ...gpForm, ...overrides }
        if (form.groupOpenid === '') return
        const result = await run('group-page', () => request('/qq-free/group-pages', {
          action: 'save',
          groupOpenid: form.groupOpenid,
          expiresAt: form.expiresAt,
          token: form.token,
          say: form.say !== false,
          joinApprove: form.joinApprove !== false,
          memberManage: form.memberManage !== false,
          settings: form.settings !== false,
        }))
        if (result !== null) flash('ok', '分群网页已保存。')
      }

      async function removeGroupPage(entry) {
        const result = await run(`group-page-${entry.groupOpenid}`, () => request('/qq-free/group-pages', {
          action: 'remove',
          groupOpenid: entry.groupOpenid,
        }))
        if (result !== null) flash('ok', '分群网页已删除。')
      }

      async function copyText(text) {
        try {
          await navigator.clipboard.writeText(text)
          flash('ok', '链接已复制。')
        } catch {
          flash('error', '复制失败，请手动复制。')
        }
      }

      async function saveFortune() {
        if (fortuneForm === null) return
        const result = await run('fortune', () => request('/qq-free/config', {
          fortuneEnabled: fortuneForm.enabled,
          fortuneGroups: fortuneForm.groups,
        }))
        if (result !== null) flash('ok', '今日运势设置已保存。')
      }

      async function runCleanup() {
        const result = await run('cleanup-run', () => request('/qq-free/inactive-cleanup', { action: 'run' }))
        if (result !== null) {
          const groups = result.results ?? []
          flash(groups.some((item) => item.error) ? 'error' : 'ok',
            groups.length === 0 ? '没有需要处理的群。' : `已检查 ${groups.length} 个群。`)
        }
      }

      async function cloudAction(action) {
        const result = await run(`cloud-${action}`, () => request('/qq-free/cloud', action === 'save' ? {
          action: 'save',
          enabled: cloudForm?.enabled === true,
          url: cloudForm?.url ?? '',
          user: cloudForm?.user ?? '',
          password: cloudForm?.password ?? '',
          auto: cloudForm?.auto !== false,
        } : { action }))
        if (result !== null) {
          const message = action === 'push' ? `已上传 ${result.result?.files ?? 0} 个文件`
            : action === 'pull' ? `已从云端恢复 ${result.result?.files ?? 0} 个文件，重启插件后生效`
              : action === 'test' ? '云端连接成功'
                : '云端同步设置已保存'
          flash('ok', message)
        }
      }

      async function updateAction(download) {
        const result = await run(download ? 'update-download' : 'update-check', () => request('/qq-free/update', {
          action: download ? 'download' : 'check',
        }))
        if (result !== null) {
          setUpdateInfo(result.result)
          flash('ok', download ? '更新包已下载。' : (result.result?.hasUpdate ? `发现新版本 ${result.result.latest}` : '已经是最新版本。'))
        }
      }

      async function githubAction(action) {
        const result = await run(`github-${action}`, () => request('/qq-free/github', action === 'save' ? {
          action: 'save',
          enabled: githubForm?.enabled === true,
          owner: githubForm?.owner ?? '',
          repo: githubForm?.repo ?? '',
          token: githubForm?.token ?? '',
          auto: githubForm?.auto !== false,
        } : { action }))
        if (result !== null) {
          flash('ok', action === 'push' ? `已同步 ${result.result?.synced ?? 0} 个文件到 GitHub` : 'GitHub 同步设置已保存')
        }
      }

      async function saveJoinAnswer(target) {
        const row = jaForms?.[target.openid] ?? { enabled: false, question: '', answer: '' }
        const result = await run(`join-answer-${target.openid}`, () => request('/qq-free/join-answer', {
          action: 'save',
          groupOpenid: target.openid,
          enabled: row.enabled === true,
          question: row.question ?? '',
          answer: row.answer ?? '',
        }))
        if (result !== null) flash('ok', `已保存「${target.name}」的入群问答。`)
      }

      async function saveJoinLevel(target) {
        const row = jlForms?.[target.openid] ?? { enabled: false, minLevel: 30 }
        const result = await run(`join-level-${target.openid}`, () => request('/qq-free/join-level', {
          action: 'save',
          groupOpenid: target.openid,
          enabled: row.enabled === true,
          minLevel: Number(row.minLevel) || 30,
        }))
        if (result !== null) flash('ok', `已保存「${target.name}」的等级自动同意设置。`)
      }

      async function saveJoinStar(target) {
        const row = jsForms?.[target.openid] ?? { enabled: false, repoUrl: '' }
        const result = await run(`join-star-${target.openid}`, () => request('/qq-free/join-star', {
          action: 'save',
          groupOpenid: target.openid,
          enabled: row.enabled === true,
          repoUrl: row.repoUrl ?? '',
        }))
        if (result !== null) flash('ok', `已保存「${target.name}」的 GitHub star 审核设置。`)
      }

      async function saveStarTexts() {
        const result = await run('star-texts', () => request('/qq-free/join-star-texts', {
          needUsername: starTexts.needUsername,
          userMissing: starTexts.userMissing,
          needStar: starTexts.needStar,
        }))
        if (result !== null) flash('ok', '入群 Star 提示文案已保存。')
      }

      // 名单链接自动同意入群（每群一份：保存 / 立即刷新 / 核对某个 QQ 号）
      async function saveJoinWhitelist(target) {
        const row = jwForms?.[target.openid] ?? { enabled: false, url: '', outside: 'ignore' }
        const result = await run(`join-whitelist-${target.openid}`, () => request('/qq-free/join-whitelist', {
          action: 'save',
          groupOpenid: target.openid,
          enabled: row.enabled === true,
          url: row.url ?? '',
          outside: row.outside === 'reject' ? 'reject' : 'ignore',
        }))
        if (result !== null) {
          flash('ok', `已保存「${target.name}」的名单设置，名单里现在有 ${Number(result.joinWhitelist?.count) || 0} 个 QQ 号。`)
        }
      }

      async function refreshJoinWhitelist(target) {
        const result = await run(`join-whitelist-refresh-${target.openid}`, () => request('/qq-free/join-whitelist', {
          action: 'refresh', groupOpenid: target.openid,
        }))
        if (result !== null) flash('ok', `「${target.name}」的名单已刷新，共 ${Number(result.joinWhitelist?.count) || 0} 个 QQ 号。`)
      }

      async function testJoinWhitelist(target) {
        const qq = String(wlTestQq).trim()
        if (!/^\d{5,12}$/.test(qq)) { flash('err', '先填一个 QQ 号来核对'); return }
        const result = await run(`join-whitelist-test-${target.openid}`, () => request('/qq-free/join-whitelist', {
          action: 'test', groupOpenid: target.openid, qq,
        }))
        if (result === null) return
        const matched = result.result?.matched === true
        flash(matched ? 'ok' : 'err', matched
          ? `QQ ${qq} 在「${target.name}」的名单里（共 ${Number(result.result?.count) || 0} 个）`
          : `QQ ${qq} 不在「${target.name}」的名单里（${result.result?.reason === 'no-qq' ? 'QQ 号格式不对' : `共 ${Number(result.result?.count) || 0} 个`}）`)
      }

      async function saveJoinWhitelistInterval() {
        const result = await run('join-whitelist-interval', () => request('/qq-free/join-whitelist', {
          action: 'save-interval', intervalMinutes: Number(wlInterval) || 5,
        }))
        if (result !== null) flash('ok', '名单刷新间隔已保存。')
      }

      async function saveGroupWelcome(target) {
        const row = wgForms?.[target.openid] ?? { enabled: false, text: '' }
        const result = await run(`group-welcome-${target.openid}`, () => request('/qq-free/welcome-group', {
          action: 'save',
          groupOpenid: target.openid,
          enabled: row.enabled === true,
          text: row.text ?? '',
        }))
        if (result !== null) flash('ok', `已保存「${target.name}」的欢迎设置。`)
      }

      async function decideGroupRequest(entry, approve) {
        const result = await run(`group-request-${entry.id}`, () => request('/qq-free/group-requests', {
          action: approve ? 'approve' : 'reject',
          id: entry.id,
        }))
        if (result !== null) flash('ok', approve ? '已同意申请，设置已生效。' : '已拒绝申请。')
      }

      async function saveWelcome() {
        if (welcomeForm === null) return
        const result = await run('welcome', () => request('/qq-free/config', {
          welcomeEnabled: welcomeForm.enabled,
          welcomeText: welcomeForm.text,
          welcomeGroups: welcomeForm.groups.split(/[\n,，、\s]+/).filter(Boolean),
          joinNoticeEnabled: welcomeForm.joinNotice,
          joinNoticeAvatar: welcomeForm.joinAvatar,
        }))
        if (result !== null) flash('ok', '入群欢迎设置已保存。')
      }

      async function refreshJoins() {
        if (adminGroup === '') return
        const result = await run('joins', () => request('/qq-free/group-admin', { action: 'list', groupOpenid: adminGroup }))
        if (result !== null) {
          setJoins(Array.isArray(result.list) ? result.list : [])
          flash('ok', `入群申请：${Array.isArray(result.list) ? result.list.length : 0} 条`)
        }
      }

      async function decideJoin(entry, op) {
        const result = await run(`join-${op}`, () => request('/qq-free/group-admin', {
          action: op,
          groupOpenid: entry.groupOpenid ?? entry.group_openid,
          memberOpenid: entry.member_openid,
          joinRequestId: entry.join_request_id,
          operator: operatorName.trim() || '管理员',
          ...(op === 'decline' ? { rejectReason: '管理员拒绝', blacklist: joinBlacklist } : {}),
        }))
        if (result !== null) {
          flash('ok', `${operatorName.trim() || '管理员'} 已${op === 'approve' ? '通过' : '拒绝'}入群申请。`)
          setJoins((current) => current.filter((item) => item.member_openid !== entry.member_openid))
        }
      }

      async function forgetJoin(entry) {
        const result = await run(`join-forget`, () => request('/qq-free/group-admin', {
          action: 'forget',
          groupOpenid: entry.groupOpenid ?? entry.group_openid,
          memberOpenid: entry.member_openid,
        }))
        if (result !== null) {
          flash('ok', '已从本地待处理列表移除（不会影响平台申请）。')
          setJoins((current) => current.filter((item) => item.member_openid !== entry.member_openid))
        }
      }

      async function sendMediaNow() {
        if (mediaFile === null) return
        const result = await run('media', () => request('/qq-free/send-media', {
          targetId,
          type: mediaFile.type,
          data: mediaFile.data,
          fileName: mediaFile.name,
          caption: mediaCaption,
          mention: mentionOpenid.trim(),
        }))
        if (result !== null) {
          setMediaFile(null)
          setMediaCaption('')
          flash('ok', `已发送${mediaFile.type === 1 ? '图片' : mediaFile.type === 2 ? '视频' : mediaFile.type === 3 ? '语音' : '文件'}。`)
        }
      }

      function pickMediaFile(event) {
        const file = event.target.files?.[0]
        if (!file) return
        if (file.size > 5 * 1024 * 1024) {
          flash('error', '文件超过 5MB，QQ 接口不接受')
          event.target.value = ''
          return
        }
        const mime = String(file.type || '')
        const type = mime.startsWith('image/') ? 1 : mime.startsWith('video/') ? 2 : mime.startsWith('audio/') ? 3 : 4
        const reader = new FileReader()
        reader.onload = () => setMediaFile({ name: file.name, mime, type, data: String(reader.result || '') })
        reader.onerror = () => flash('error', '读取本地文件失败')
        reader.readAsDataURL(file)
        event.target.value = ''
      }

      async function saveReplyLogFile() {
        const result = await run('reply-log', () => request('/qq-free/config', {
          replyLogFile: replyLogFile ?? 'qq-replies.md',
        }))
        if (result !== null) flash('ok', '回复日志路径已保存。')
      }

      async function memberAction(action) {
        if (adminGroup === '' || memberOpenid.trim() === '') return
        if (action === 'kick' && !kickArmed) {
          setKickArmed(true)
          return
        }
        const result = await run(`member-${action}`, () => request('/qq-free/group-admin', {
          action,
          groupOpenid: adminGroup,
          memberOpenid: memberOpenid.trim(),
          ...(action === 'mute' ? { minutes: Number(muteMinutes) || 60 } : {}),
          ...(action === 'kick' ? { blacklist: false } : {}),
        }))
        if (result !== null) {
          setKickArmed(false)
          flash('ok', action === 'mute' ? '已设置禁言。' : action === 'unmute' ? '已解除禁言。' : '已移出群成员。')
        }
      }

      return h('div', { className: 'qqf-page' },
        h('style', null, CSS),
        h('div', { className: 'qqf-wrap' },
          h('header', { className: 'qqf-head' },
            h('div', null,
              h('h2', { className: 'qqf-title' }, 'QQ 官方机器人 · 自由发言台'),
              h('p', { className: 'qqf-sub' },
                '不@也能开口：手动发一条、让 DeepSeek 现场写一句、或按间隔自动说话。消息走 QQ 开放平台主动消息接口，'
                + '群 / 私聊都用 openid 定位。')),
            h('div', { className: 'qqf-badges' },
              h(Badge, { tone: credentialTone }, data.credential.configured ? `凭据 ${data.credential.appId}` : '未配置凭据'),
              h(Badge, { tone: modelTone }, data.model.available ? 'LLM 服务可用' : 'LLM 不可用'),
              h(Badge, { tone: data.auto.enabled ? 'on' : undefined }, data.auto.enabled ? '自动发言已开启' : '自动发言已暂停'),
              h('button', {
                className: 'qqf-btn qqf-btn--sm',
                onClick: () => void reload(),
                disabled: busy !== '',
              }, '刷新'))),

          h('p', { className: 'qqf-note' },
            '这个插件只负责「主动发送」：不接收群消息，被 @ 的回复仍由官方 QQ 插件处理；'
            + '群里不 @ 也能自动接话需要平台下发全量群消息的权限，那部分不在本插件内。'),

          notice !== null
            ? h('div', { className: `qqf-notice qqf-notice--${notice.kind === 'ok' ? 'ok' : 'error'}` }, notice.message)
            : null,

          h('div', { className: 'qqf-grid' },
            h(Card, {
              title: '连接与模型',
              hint: 'AppID / AppSecret 来自 QQ 开放平台机器人后台，保存后立刻生效，不需要重启。Provider / Model 决定 DeepSeek 走哪条路由，保存后可以用「DeepSeek 试聊」验证。',
            },
              h('div', { className: 'qqf-row' },
                h('label', { className: 'qqf-field' }, h('span', null, 'AppID'),
                  h('input', {
                    className: 'qqf-input', value: form?.appId ?? '', placeholder: '例如 102757755',
                    onChange: (event) => setForm({ ...form, appId: event.target.value }),
                  })),
                h('label', { className: 'qqf-field' }, h('span', null, 'AppSecret'),
                  h('input', {
                    className: 'qqf-input', type: 'password', value: form?.appSecret ?? '',
                    placeholder: data.credential.configured ? '已保存，留空表示不修改' : '在开放平台复制',
                    onChange: (event) => setForm({ ...form, appSecret: event.target.value }),
                  }))),
              h('div', { className: 'qqf-row' },
                h('label', { className: 'qqf-field' }, h('span', null, 'Provider'),
                  providerOptions.length > 0
                    ? h('select', {
                      className: 'qqf-select', value: form?.provider ?? '', 'aria-label': 'Provider',
                      onChange: (event) => setForm({ ...form, provider: event.target.value }),
                    }, providerOptions.map((provider) => h('option', { key: provider.id, value: provider.id }, `${provider.name}（${provider.id}）`)))
                    : h('input', {
                      className: 'qqf-input', value: form?.provider ?? '', placeholder: 'deepseek-account',
                      onChange: (event) => setForm({ ...form, provider: event.target.value }),
                    })),
                h('label', { className: 'qqf-field' }, h('span', null, 'Model'),
                  h('input', {
                    className: 'qqf-input', value: form?.model ?? '', placeholder: 'deepseek-flash',
                    onChange: (event) => setForm({ ...form, model: event.target.value }),
                  }))),
              h('label', { className: 'qqf-field qqf-field--full' }, h('span', null, '机器人人设（system prompt）'),
                h('textarea', {
                  className: 'qqf-textarea', value: form?.persona ?? '', placeholder: '它说话的风格、身份、禁忌……留空用内置的群友口吻。',
                  onChange: (event) => setForm({ ...form, persona: event.target.value }),
                })),
              h('div', { className: 'qqf-row' },
                h('label', { className: 'qqf-field' }, h('span', null, '每个会话每日上限（0 = 不限）'),
                  h('input', {
                    className: 'qqf-input', type: 'number', min: 0, max: 200, value: form?.dailyLimit ?? 4,
                    onChange: (event) => setForm({ ...form, dailyLimit: event.target.value }),
                  })),
                h('label', { className: 'qqf-field' }, h('span', null, '静默开始'),
                  h('input', {
                    className: 'qqf-input', type: 'time', value: form?.quietHoursStart ?? '23:00',
                    onChange: (event) => setForm({ ...form, quietHoursStart: event.target.value }),
                  })),
                h('label', { className: 'qqf-field' }, h('span', null, '静默结束'),
                  h('input', {
                    className: 'qqf-input', type: 'time', value: form?.quietHoursEnd ?? '08:00',
                    onChange: (event) => setForm({ ...form, quietHoursEnd: event.target.value }),
                  }))),
              h('div', { className: 'qqf-row' },
                h('button', { className: 'qqf-btn qqf-btn--primary', disabled: busy !== '', onClick: () => void saveConfig() }, busy === 'config' ? '保存中…' : '保存设置'),
                h('button', {
                  className: 'qqf-btn qqf-btn--danger', disabled: busy !== '',
                  onClick: async () => {
                    const okConfirm = window.confirm('只有换了 QQ 机器人账号（AppID 变了）才需要点：会清空本地的群列表、成员、签到、入群申请和处罚记录（不影响 QQ 群本身），并让机器人用新账号重新连接。继续？')
                    if (!okConfirm) return
                    const result = await run('reset-account', () => request('/qq-free/reset-account', { confirm: true }))
                    if (result !== null) {
                      flash('ok', `已清理旧账号数据：群 ${result.cleared?.targets ?? 0}、成员 ${result.cleared?.members ?? 0}、签到 ${result.cleared?.checkins ?? 0}。`)
                    }
                  },
                }, busy === 'reset-account' ? '清理中…' : '切换账号后清理旧数据'),
                h('span', { className: 'qqf-hint' },
                  data.limits.dailyLimit === 0
                    ? '今日主动消息不限（平台配额仍然生效）'
                    : `今日剩余额度：${remaining} / ${data.limits.dailyLimit}`))),
              data.startupCheck
                ? h('p', { className: 'qqf-hint' },
                  !data.startupCheck.genuine
                    ? '⚠️ 正版验证未通过'
                    : data.startupCheck.online && !data.startupCheck.upToDate
                      ? `⚠️ 发现新版本 ${data.startupCheck.latest}（当前 ${data.startupCheck.local}），建议更新后重启插件`
                      : data.startupCheck.online
                        ? `启动验证通过：当前 ${data.startupCheck.local}，线上最新 ${data.startupCheck.latest}`
                        : `启动验证：当前 ${data.startupCheck.local}（未能联网核对最新版本${data.startupCheck.error ? `：${data.startupCheck.error}` : ''}）`)
                : null,

            h(Card, {
              title: '发一条（自由发言）',
              hint: '不需要 @，直接以机器人身份推送。官方平台对主动消息有频率与配额限制，超限会返回平台错误。',
            },
              h(TargetSelect, { targets, boards: data.boards, value: targetId, onChange: setTargetId, ariaLabel: '发送目标' }),
              currentTarget !== null && currentTarget.scope === 'group'
                ? h('input', {
                  className: 'qqf-input', value: mentionQuery,
                  placeholder: '搜索成员名字 / QQ号 / 末尾数字（先搜索再选择要 @ 的人）',
                  onChange: (event) => setMentionQuery(event.target.value),
                  onFocus: () => void loadMentionMembers(currentTarget.openid),
                })
                : null,
              currentTarget !== null && currentTarget.scope === 'group'
                ? h('select', {
                  className: 'qqf-select', value: mentionOpenid, 'aria-label': '要 @ 的群成员',
                  // 点击（聚焦）后才向服务端拉取该群成员
                  onFocus: () => void loadMentionMembers(currentTarget.openid),
                  onMouseDown: () => void loadMentionMembers(currentTarget.openid),
                  onChange: (event) => setMentionOpenid(event.target.value),
                },
                  h('option', { value: '' }, groupMembers.length > 0 ? '不 @ 成员' : '点击加载群成员…'),
                  groupMembers.map((member) => h('option', { key: member.openid, value: member.openid },
                    `@${memberLabel(member.name, member.openid)}${member.qq ? ` · QQ ${member.qq}` : ''}${member.level != null ? ` · 本群Lv ${member.level}` : ''}`)))
                : h('input', {
                  className: 'qqf-input', value: mentionOpenid, placeholder: '要 @ 的群成员 openid（可选，仅群聊）',
                  onChange: (event) => setMentionOpenid(event.target.value),
                }),
              currentTarget !== null && currentTarget.scope === 'group'
                ? h('div', { className: 'qqf-row' },
                  h('button', {
                    className: 'qqf-btn', disabled: memberSyncBusy,
                    onClick: () => void syncMembersNow(),
                  }, memberSyncBusy ? '同步中…' : '同步群成员'),
                  h('button', {
                    className: 'qqf-btn', disabled: busy !== '',
                    onClick: () => void clearMemberRecords(),
                  }, '清空成员记录'),
                  h('span', { className: 'qqf-hint qqf-grow' },
                    data.napcat?.connected === true
                      ? 'OneBot 已连接：点「同步群成员」会只读补全昵称/QQ号/等级，不再调用官方接口。'
                      : memberSyncState?.denied
                        ? '没有「获取群成员列表」接口权限（11253）；可在上方启用 OneBot 只读同步来补全成员。'
                        : memberSyncState?.at
                          ? `上次同步：${new Date(memberSyncState.at).toLocaleString('zh-CN', { hour12: false })}`
                          : '成员列表来自发言与入群记录；启用 OneBot 后可同步真实昵称/QQ号/等级。'))
                : null,
              h('textarea', {
                className: 'qqf-textarea', value: text, maxLength: data.limits.maxText,
                readOnly: busy === 'send',
                placeholder: '想让它说什么？也可以先让 DeepSeek 写一句。',
                onChange: (event) => setText(event.target.value),
              }),
              h('div', { className: 'qqf-row' },
                h('span', { className: 'qqf-hint qqf-grow' }, `${text.length} / ${data.limits.maxText}`),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || targets.length === 0,
                  onClick: () => void generate(false),
                }, busy === 'generate' ? '生成中…' : 'DeepSeek 写一句'),
                h('button', {
                  className: 'qqf-btn qqf-btn--primary',
                  disabled: busy !== '' || text.trim() === '' || targets.length === 0,
                  onClick: () => void sendNow(),
                }, busy === 'send' ? '发送中…' : '发送到 QQ')),
              draft !== ''
                ? h('div', { className: 'qqf-draft' },
                  h('span', { className: 'qqf-draft-text' }, draft),
                  h('div', { className: 'qqf-row' },
                    h('button', {
                      className: 'qqf-btn qqf-btn--sm',
                      onClick: () => { setText(draft); setDraft('') },
                    }, '用这句'),
                    h('button', { className: 'qqf-btn qqf-btn--sm', onClick: () => setDraft('') }, '忽略')))
                : null,
              h('div', { className: 'qqf-split' }),
              h('div', { className: 'qqf-row' },
                h('input', {
                  className: 'qqf-input qqf-grow', value: topic, placeholder: '给个话题（可选），例如：周一上班好困',
                  onChange: (event) => setTopic(event.target.value),
                }),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || targets.length === 0,
                  onClick: () => void generate(true),
                }, busy === 'generate-send' ? '生成中…' : '生成并直接发送')),
              h('div', { className: 'qqf-split' }),
              h('label', { className: 'qqf-field qqf-field--full' }, h('span', null, '从本地选择图片 / 表情包 / 视频 / 语音 / 文件（≤5MB）'),
                h('input', {
                  className: 'qqf-input', type: 'file', accept: 'image/*,video/*,audio/*,*/*',
                  onChange: pickMediaFile,
                })),
              mediaFile
                ? h('p', { className: 'qqf-hint' }, `已选：${mediaFile.name} · ${mediaFile.type === 1 ? '图片/表情包' : mediaFile.type === 2 ? '视频' : mediaFile.type === 3 ? '语音' : '文件'}`)
                : null,
              h('div', { className: 'qqf-row' },
                h('input', {
                  className: 'qqf-input qqf-grow', value: mediaCaption, placeholder: '可选说明文字（会单独发一条）',
                  onChange: (event) => setMediaCaption(event.target.value),
                }),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || targets.length === 0 || mediaFile === null,
                  onClick: () => void sendMediaNow(),
                }, busy === 'media' ? '发送中…' : '发送媒体'))),

            h(Card, {
              title: '自动发言',
              hint: '按固定间隔让 DeepSeek 自己找话说。开启后从当前时刻开始计时，第一句在一个间隔之后；想马上发就用「现在就来一句」。静默时段和每日上限会自动生效。',
            },
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: autoForm?.enabled ?? false,
                  onChange: (event) => setAutoForm({ ...autoForm, enabled: event.target.checked }),
                }),
                h('span', null, '开启自动开口')),
              h(TargetSelect, {
                targets, boards: data.boards, value: autoForm?.targetId || targetId,
                onChange: (value) => setAutoForm({ ...autoForm, targetId: value }),
                ariaLabel: '自动发言目标',
              }),
              h('div', { className: 'qqf-row' },
                h('label', { className: 'qqf-field' }, h('span', null, '间隔（分钟）'),
                  h('input', {
                    className: 'qqf-input', type: 'number', min: 5, max: 10080, value: autoForm?.intervalMinutes ?? 120,
                    onChange: (event) => setAutoForm({ ...autoForm, intervalMinutes: event.target.value }),
                  })),
                h('label', { className: 'qqf-field qqf-field--full' }, h('span', null, '偏好话题（可留空）'),
                  h('input', {
                    className: 'qqf-input', value: autoForm?.topics ?? '', placeholder: '例如：游戏、加班、周末去哪玩',
                    onChange: (event) => setAutoForm({ ...autoForm, topics: event.target.value }),
                  }))),
              h('label', { className: 'qqf-field qqf-field--full' }, h('span', null, '配图（可留空；填了就把图和文字合成一条发）'),
                h('input', {
                  className: 'qqf-input', value: autoForm?.imageUrl ?? '', placeholder: 'https://example.com/pic.png',
                  onChange: (event) => setAutoForm({ ...autoForm, imageUrl: event.target.value }),
                })),
              h('div', { className: 'qqf-row' },
                h('button', { className: 'qqf-btn qqf-btn--primary', disabled: busy !== '', onClick: () => void saveAuto() }, busy === 'auto' ? '保存中…' : '保存自动发言'),
                h('button', { className: 'qqf-btn', disabled: busy !== '', onClick: () => void runAutoNow() }, busy === 'auto-now' ? '发言中…' : '现在就来一句')),
              h('p', { className: 'qqf-hint' },
                data.auto.lastAt ? `上次自动发言：${new Date(data.auto.lastAt).toLocaleString('zh-CN', { hour12: false })}` : '还没有自动发过言。',
                data.auto.nextAt ? ` · 下一句最早 ${new Date(data.auto.nextAt).toLocaleString('zh-CN', { hour12: false })}` : '',
                data.auto.quiet ? ' · 当前处于静默时段' : '',
                data.auto.error ? ` · 最近错误：${data.auto.error}` : ''),
              (() => {
                const autoTarget = targets.find((target) => target.id === (autoForm?.targetId || data.auto.targetId))
                if (autoTarget === undefined) return null
                const used = data.usage.find((item) => item.key === `${autoTarget.scope}:${autoTarget.openid}`)?.used ?? 0
                return h('p', { className: 'qqf-hint' },
                  data.limits.dailyLimit === 0
                    ? `自动发言目标今日已发 ${used} 条（不限）`
                    : `自动发言目标今日已发 ${used} / ${data.limits.dailyLimit} 条`)
              })()),

            h(Card, {
              title: '问答库触发方式',
              wide: true,
              hint: '「只认关键词」：只有整句正好是问题原文或关键词才用库答案，闲聊里带个词不会误触发；'
                + '「只认 @机器人」：只有 @ 机器人提问才查库；「两者都认」：@ 时宽松匹配，未 @ 只认关键词。',
            },
              h('div', { className: 'qqf-row' },
                h('select', {
                  className: 'qqf-select',
                  value: qaTriggerMode,
                  onChange: (event) => setQaTriggerMode(event.target.value),
                },
                  h('option', { value: 'keyword' }, '只认关键词（整句命中）'),
                  h('option', { value: 'at' }, '只认 @机器人 时的提问'),
                  h('option', { value: 'both' }, '两者都认')),
                h('button', {
                  className: 'qqf-btn',
                  disabled: busy !== '',
                  onClick: () => void saveQaTrigger(),
                }, busy === 'qa-trigger' ? '保存中…' : '保存触发方式'))),

            h(Card, {
              title: '问答库',
              wide: true,
              hint: '群友 @ 机器人提问时，它会先查这里的答案，再决定怎么回；网页里也能查，并可一键发到 QQ。',
              actions: h('span', { className: 'qqf-hint' }, `共 ${qa.stats.count} 条 · 命中 ${qa.stats.hits} 次`),
            },
              h('div', { className: 'qqf-row' },
                h('input', {
                  className: 'qqf-input qqf-grow', value: qaAsk, placeholder: '问一个试试，例如：群规是什么',
                  onChange: (event) => setQaAsk(event.target.value),
                  onKeyDown: (event) => {
                    if (event.key !== 'Enter') return
                    if (event.nativeEvent?.isComposing === true) return
                    event.preventDefault()
                    if (busy === '') void askQa(false)
                  },
                }),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || qaAsk.trim() === '',
                  onClick: () => void askQa(false),
                }, busy === 'qa-lookup' ? '查询中…' : '查问答库'),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || qaAsk.trim() === '',
                  onClick: () => void askQa(true),
                }, busy === 'qa-deepseek' ? '回答中…' : '问 DeepSeek')),
              qaResult !== null
                ? h('div', { className: 'qqf-answer' },
                  h('div', { className: 'qqf-row' },
                    h(Badge, { tone: qaResult.matched ? 'on' : undefined },
                      qaResult.matched
                        ? `问答库命中 ${Math.round(Number(qaResult.score) * 100)}%`
                        : qaResult.source === 'deepseek' ? 'DeepSeek 现答' : '没有命中'),
                    h('span', { className: 'qqf-hint qqf-grow' }, qaResult.question)),
                  h('p', { className: 'qqf-answer-text' }, qaResult.answer || '问答库里没有匹配的答案，可以换种问法，或点「问 DeepSeek」。'),
                  h('div', { className: 'qqf-row' },
                    h('button', {
                      className: 'qqf-btn qqf-btn--sm', disabled: busy !== '' || qaResult.answer === '',
                      onClick: () => void sendQaAnswer(),
                    }, '发送到 QQ'),
                    h('button', {
                      className: 'qqf-btn qqf-btn--sm',
                      onClick: () => {
                        setQaQuestion(qaResult.question)
                        setQaAnswer(qaResult.answer)
                        setQaKeywords('')
                        setQaEditingId('')
                      },
                    }, '存进问答库'),
                    h('button', { className: 'qqf-btn qqf-btn--sm', onClick: () => setQaResult(null) }, '关闭')))
                : null,
              h('div', { className: 'qqf-split' }),
              h('div', { className: 'qqf-row' },
                h('input', {
                  className: 'qqf-input qqf-grow', value: qaQuestion, placeholder: '问题，例如：群里能发广告吗',
                  onChange: (event) => setQaQuestion(event.target.value),
                }),
                h('input', {
                  className: 'qqf-input qqf-grow', value: qaKeywords, placeholder: '关键词，逗号分隔（可选）',
                  onChange: (event) => setQaKeywords(event.target.value),
                })),
              h('textarea', {
                className: 'qqf-textarea', value: qaAnswer, placeholder: '答案。写清楚规则/步骤，机器人会按原意回答。',
                onChange: (event) => setQaAnswer(event.target.value),
              }),
              h('div', { className: 'qqf-row' },
                h('button', {
                  className: 'qqf-btn qqf-btn--primary',
                  disabled: busy !== '' || qaQuestion.trim() === '' || qaAnswer.trim() === '',
                  onClick: () => void saveQaEntry(),
                }, busy === 'qa-save' ? '保存中…' : qaEditingId === '' ? '添加问答' : '保存修改'),
                qaEditingId !== ''
                  ? h('button', { className: 'qqf-btn', disabled: busy !== '', onClick: resetQaForm }, '取消编辑')
                  : null),
              h('div', { className: 'qqf-split' }),
              qa.entries.length === 0
                ? h('p', { className: 'qqf-empty' }, '问答库还是空的。添加几条，或问 DeepSeek 后点「存进问答库」。')
                : h('ul', { className: 'qqf-qa-list' },
                  qa.entries.slice(0, 40).map((entry) => h('li', { key: entry.id, className: 'qqf-qa-item' },
                    h('div', { className: 'qqf-qa-main' },
                      h('div', { className: 'qqf-qa-q' }, entry.question),
                      h('div', { className: 'qqf-qa-a' }, entry.answer),
                      h('div', { className: 'qqf-mono' },
                        `${entry.enabled ? '启用' : '停用'} · 命中 ${entry.hits}`
                        + (entry.keywords.length > 0 ? ` · 关键词 ${entry.keywords.join(' / ')}` : ''))),
                    h('div', { className: 'qqf-row' },
                      h('button', { className: 'qqf-btn qqf-btn--sm', onClick: () => startEditQa(entry) }, '编辑'),
                      h('button', {
                        className: 'qqf-btn qqf-btn--sm qqf-btn--danger',
                        disabled: busy !== '',
                        onClick: () => void removeQa(entry.id),
                      }, '删除')))))),

            h(Card, {
              title: 'QQ AI 对话（自带通道）',
              wide: true,
              hint: '开启后由本插件直接连 QQ 网关：私聊和群里 @ 机器人的消息，先查问答库，再用 DeepSeek 回复。'
                + '启用前必须先停用官方 QQ 机器人插件，否则两个连接会抢消息、重复回复。这个通道只做聊天和问答，不带 DSH 工具与文件能力。',
            },
              h('div', { className: 'qqf-row' },
                h(Badge, { tone: chatTone }, chatLabel),
                h('span', { className: 'qqf-hint qqf-grow' },
                  `收到 ${data.chat?.messages ?? 0} 条 · 回复 ${data.chat?.replies ?? 0} 条`),
                h('button', {
                  className: 'qqf-btn qqf-btn--primary',
                  disabled: busy !== '',
                  onClick: () => void toggleChannel(),
                }, busy === 'channel' ? '处理中…' : data.chat?.enabled === true
                  ? '停止通道'
                  : channelArmed ? '确认启用（已停用官方插件）' : '启用通道')),
              channelArmed && data.chat?.enabled !== true
                ? h('div', { className: 'qqf-notice qqf-notice--error' },
                  '请先到「插件」里停用官方 QQ 机器人插件（@tencent-connect/dsh-qqbot），再点「确认启用」；否则两个 WebSocket 会抢消息。',
                  h('div', { className: 'qqf-row' },
                    h('button', { className: 'qqf-btn qqf-btn--sm', onClick: () => setChannelArmed(false) }, '取消')))
                : null,
              data.chat?.lastError
                ? h('p', { className: 'qqf-hint' }, `最近错误：${data.chat.lastError}`)
                : null,
              h('label', { className: 'qqf-field qqf-field--full' }, h('span', null, '对话人设（留空用全局人设）'),
                h('textarea', {
                  className: 'qqf-textarea', value: channelPersona ?? '',
                  placeholder: '它在 QQ 里聊天时的身份、语气、边界……',
                  onChange: (event) => setChannelPersona(event.target.value),
                })),
              h('label', { className: 'qqf-field qqf-field--full' }, h('span', null, '闲聊智能体人设（非提问时使用）'),
                h('textarea', {
                  className: 'qqf-textarea', value: channelAgentPersona ?? '',
                  placeholder: '它闲聊时的身份、语气，例如：群里的老网友，接话自然、简短、偶尔吐槽。',
                  onChange: (event) => setChannelAgentPersona(event.target.value),
                })),
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: channelUseQa !== false,
                  onChange: (event) => setChannelUseQa(event.target.checked),
                }),
                h('span', null, '优先使用问答库（命中即用库答案，未命中走 DeepSeek）')),
              h('p', { className: 'qqf-hint' }, '每条消息会先判断是不是提问：提问 → 问答库命中用库答案，否则 DeepSeek；闲聊 → 用上面的智能体人设接话。'),
              h('div', { className: 'qqf-row' },
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '',
                  onClick: () => void saveChannelPersona(),
                }, busy === 'channel-persona' ? '保存中…' : '保存设置'),
                h('span', { className: 'qqf-hint' },
                  data.chat?.connectedAt
                    ? `已连接：${new Date(data.chat.connectedAt).toLocaleString('zh-CN', { hour12: false })}`
                    : '未连接'))),

            h(Card, {
              title: '远程发言网页',
              wide: true,
              hint: '默认局域网使用：同一 Wi-Fi 打开 http://<本机局域网IP>:8788/?token=...，防火墙放行 TCP 8788。外网不要直接做端口映射；请安装 Tailscale 或 cloudflared 后再访问，详见安装说明。',
            },
              h('div', { className: 'qqf-row' },
                h('label', { className: 'qqf-row' },
                  h('input', {
                    type: 'checkbox', checked: remoteForm?.enabled ?? false,
                    onChange: (event) => setRemoteForm({ ...remoteForm, enabled: event.target.checked }),
                  }),
                  h('span', null, '启用远程网页')),
                h('label', { className: 'qqf-field' }, h('span', null, '端口'),
                  h('input', {
                    className: 'qqf-input', type: 'number', min: 1024, max: 65535, value: remoteForm?.port ?? 8788,
                    onChange: (event) => setRemoteForm({ ...remoteForm, port: event.target.value }),
                  }))),
              h('label', { className: 'qqf-field qqf-field--full' }, h('span', null, '访问 token'),
                h('input', {
                  className: 'qqf-input', value: remoteForm?.token ?? '', maxLength: 6,
                  placeholder: '6 位字母/数字，留空自动生成',
                  onChange: (event) => setRemoteForm({ ...remoteForm, token: event.target.value }),
                })),
              h('label', { className: 'qqf-field qqf-field--full' }, h('span', null, '固定公网地址（重启后不变）'),
                h('input', {
                  className: 'qqf-input', value: remoteForm?.publicBaseUrl ?? '',
                  placeholder: '留空自动识别 Tailscale Funnel，例如 https://xxx.tail1234.ts.net',
                  onChange: (event) => setRemoteForm({ ...remoteForm, publicBaseUrl: event.target.value }),
                })),
              h('p', { className: 'qqf-hint' }, '外网访问统一走 Tailscale Funnel 固定域名：主网页和分群网页都是这个域名，重启不变；cloudflared 临时隧道已停用。'),
              h('div', { className: 'qqf-row' },
                h('button', {
                  className: 'qqf-btn qqf-btn--primary', disabled: busy !== '',
                  onClick: () => void saveRemote(false),
                }, busy === 'remote' ? '保存中…' : '保存 / 启动'),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '',
                  onClick: () => void saveRemote(true),
                }, busy === 'remote-regen' ? '生成中…' : '重新生成 token'),
                h('span', { className: 'qqf-hint' },
                  data.remote?.running ? `运行中 · 端口 ${data.remote.port}` : '未运行')),
              data.remote?.lastError ? h('p', { className: 'qqf-hint' }, `最近错误：${data.remote.lastError}`) : null,
              data.remote?.publicUrls && data.remote.publicUrls.length > 0
                ? h('div', null,
                  h('p', { className: 'qqf-hint' }, '固定公网地址（手机书签就用这个，重启不变）：'),
                  data.remote.publicUrls.map((url) => h('p', { key: url, className: 'qqf-mono' },
                    h('a', { href: url, target: '_blank', rel: 'noreferrer', style: { color: 'inherit' } }, url))))
                : h('p', { className: 'qqf-hint' },
                  data.remote?.publicUrlDetect?.lastError
                    ? `还没有固定公网地址：${data.remote.publicUrlDetect.lastError}`
                    : '还没有固定公网地址，正在识别 Tailscale Funnel…'),
              data.remote?.urls && data.remote.urls.length > 0
                ? h('div', null,
                  h('p', { className: 'qqf-hint' }, '局域网地址（同一 Wi-Fi 用）：'),
                  data.remote.urls.map((url) => h('p', { key: url, className: 'qqf-mono' },
                    h('a', { href: url, target: '_blank', rel: 'noreferrer', style: { color: 'inherit' } }, url))))
                : null),

            h(Card, {
              title: '会话目标',
              hint: '官方开放平台没有「列出群」接口，所以用 openid 记录目标；可以从官方 QQ 插件已记录的会话里导入。',
              actions: h('button', { className: 'qqf-btn qqf-btn--sm', disabled: busy !== '', onClick: () => void importTargets() }, busy === 'import' ? '导入中…' : '导入已知会话'),
            },
              h('div', { className: 'qqf-row' },
                h('select', {
                  className: 'qqf-select', value: targetForm.scope, 'aria-label': '目标类型',
                  onChange: (event) => setTargetForm({ ...targetForm, scope: event.target.value }),
                }, h('option', { value: 'group' }, '群聊'), h('option', { value: 'c2c' }, '私聊')),
                h('input', {
                  className: 'qqf-input qqf-grow', value: targetForm.openid, placeholder: 'group_openid / user_openid',
                  onChange: (event) => setTargetForm({ ...targetForm, openid: event.target.value }),
                })),
              h('div', { className: 'qqf-row' },
                h('input', {
                  className: 'qqf-input qqf-grow', value: targetForm.name, placeholder: '备注名，例如：摸鱼群',
                  onChange: (event) => setTargetForm({ ...targetForm, name: event.target.value }),
                }),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || targetForm.openid.trim() === '',
                  onClick: () => void addTarget(),
                }, busy === 'target' ? '添加中…' : '添加目标')),
              targets.length === 0
                ? h('p', { className: 'qqf-empty' }, '还没有目标。点「导入已知会话」，或手动粘贴 openid。')
                : h('ul', { className: 'qqf-targets' },
                  targets.map((target) => h('li', { key: target.id, className: 'qqf-target' },
                    h('div', { className: 'qqf-target-main' },
                      h('span', { className: 'qqf-target-name' }, `${target.name} · ${target.scope === 'group' ? '群聊' : '私聊'}`),
                      h('span', { className: 'qqf-mono' }, target.openid)),
                    h('button', {
                      className: 'qqf-btn qqf-btn--sm qqf-btn--danger', disabled: busy !== '',
                      onClick: () => void removeTarget(target),
                    }, '移除'))))),

            h(Card, {
              title: '入群欢迎与群管理',
              wide: true,
              hint: '欢迎消息走主动消息（受平台配额限制）；入群审批、禁言、踢人需要机器人在该群是管理员，并已打开对应权限。禁言/踢人也可在群里直接发「禁言 @某人 60」「踢人 @某人」，不用记 openid。',
            },
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: welcomeForm?.enabled ?? false,
                  onChange: (event) => setWelcomeForm({ ...welcomeForm, enabled: event.target.checked }),
                }),
                h('span', null, '有人入群时发送欢迎语')),
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: welcomeForm?.joinNotice ?? true,
                  onChange: (event) => setWelcomeForm({ ...welcomeForm, joinNotice: event.target.checked }),
                }),
                h('span', null, '有人申请入群时，在对应群里发申请通知（管理员可回复「同意 申请号」/「拒绝 申请号」）')),
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: welcomeForm?.joinAvatar ?? true,
                  onChange: (event) => setWelcomeForm({ ...welcomeForm, joinAvatar: event.target.checked }),
                }),
                h('span', null, '申请通知附带头像（和通知合在同一条消息里；QQ 号来自 OneBot，取不到时退回官方头像）')),
              h('textarea', {
                className: 'qqf-textarea', value: welcomeForm?.text ?? '',
                placeholder: '欢迎语，支持 {member_openid} / {group_openid} 占位符',
                onChange: (event) => setWelcomeForm({ ...welcomeForm, text: event.target.value }),
              }),
              h('textarea', {
                className: 'qqf-textarea', value: welcomeForm?.groups ?? '',
                placeholder: '只在这些群生效（每行一个 group_openid，留空 = 全部群）',
                onChange: (event) => setWelcomeForm({ ...welcomeForm, groups: event.target.value }),
              }),
              h('div', { className: 'qqf-row' },
                h('button', { className: 'qqf-btn qqf-btn--primary', disabled: busy !== '', onClick: () => void saveWelcome() }, busy === 'welcome' ? '保存中…' : '保存全局默认'),
                h('span', { className: 'qqf-hint' }, '欢迎消息是主动消息，可能受平台频率/配额限制')),

              h('div', { className: 'qqf-split' }),
              h('p', { className: 'qqf-hint' }, '每个群可以单独设置欢迎语（分群网页也能改自己群的）；下面每行单独保存，未单独设置的群沿用上面的全局默认。'),
              groupTargets.length === 0
                ? h('p', { className: 'qqf-empty' }, '还没有群目标。')
                : h('ul', { className: 'qqf-targets' },
                  groupTargets.map((target) => {
                    const row = wgForms?.[target.openid] ?? { enabled: false, text: '' }
                    const inherited = !(data.welcome?.perGroup?.[target.openid])
                    return h('li', { key: target.id, className: 'qqf-target' },
                      h('div', { className: 'qqf-target-main' },
                        h('span', { className: 'qqf-target-name' }, `${target.name}${inherited ? ' · 未单独设置（沿用全局）' : ''}`),
                        h('label', { className: 'qqf-row' },
                          h('input', {
                            type: 'checkbox', checked: row.enabled === true,
                            onChange: (event) => setWgForms({ ...wgForms, [target.openid]: { ...row, enabled: event.target.checked } }),
                          }),
                          h('span', null, '启用本群欢迎')),
                        h('input', {
                          className: 'qqf-input', value: row.text ?? '',
                          placeholder: '本群欢迎语（留空则用全局默认文案）',
                          onChange: (event) => setWgForms({ ...wgForms, [target.openid]: { ...row, text: event.target.value } }),
                        })),
                      h('div', { className: 'qqf-row' },
                        h('button', {
                          className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                          onClick: () => void saveGroupWelcome(target),
                        }, busy === `group-welcome-${target.openid}` ? '保存中…' : '保存本群')))
                  })),

              h('div', { className: 'qqf-split' }),
              h('p', { className: 'qqf-hint' }, '入群问答自动通过（每群独立）：开启后，入群申请里填写的答案与下面答案一致就直接同意，不用人工审批；答案按忽略空格/大小写/全角半角比较。'),
              groupTargets.length === 0
                ? h('p', { className: 'qqf-empty' }, '还没有群目标。')
                : h('ul', { className: 'qqf-targets' },
                  groupTargets.map((target) => {
                    const row = jaForms?.[target.openid] ?? { enabled: false, question: '', answer: '' }
                    return h('li', { key: target.id, className: 'qqf-target' },
                      h('div', { className: 'qqf-target-main' },
                        h('span', { className: 'qqf-target-name' }, target.name),
                        h('label', { className: 'qqf-row' },
                          h('input', {
                            type: 'checkbox', checked: row.enabled === true,
                            onChange: (event) => setJaForms({ ...jaForms, [target.openid]: { ...row, enabled: event.target.checked } }),
                          }),
                          h('span', null, '启用本群自动通过')),
                        h('input', {
                          className: 'qqf-input', value: row.question ?? '',
                          placeholder: '问题（仅展示给管理员看，例如：入群暗号是什么）',
                          onChange: (event) => setJaForms({ ...jaForms, [target.openid]: { ...row, question: event.target.value } }),
                        }),
                        h('input', {
                          className: 'qqf-input', value: row.answer ?? '',
                          placeholder: '正确答案（必填）',
                          onChange: (event) => setJaForms({ ...jaForms, [target.openid]: { ...row, answer: event.target.value } }),
                        })),
                      h('div', { className: 'qqf-row' },
                        h('button', {
                          className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                          onClick: () => void saveJoinAnswer(target),
                        }, busy === `join-answer-${target.openid}` ? '保存中…' : '保存本群')))
                  })),

              h('div', { className: 'qqf-split' }),
              h('p', { className: 'qqf-hint' }, '按 QQ 资料卡等级自动同意（每群独立）：申请人 QQ 等级 ≥ 设置值才自动同意；如果本群同时开了入群问答自动通过，还要求答案正确。QQ 等级由 OneBot 同步。'),
              groupTargets.length === 0
                ? h('p', { className: 'qqf-empty' }, '还没有群目标。')
                : h('ul', { className: 'qqf-targets' },
                  groupTargets.map((target) => {
                    const row = jlForms?.[target.openid] ?? { enabled: false, minLevel: 30 }
                    return h('li', { key: target.id, className: 'qqf-target' },
                      h('div', { className: 'qqf-target-main' },
                        h('span', { className: 'qqf-target-name' }, target.name),
                        h('label', { className: 'qqf-row' },
                          h('input', {
                            type: 'checkbox', checked: row.enabled === true,
                            onChange: (event) => setJlForms({ ...jlForms, [target.openid]: { ...row, enabled: event.target.checked } }),
                          }),
                          h('span', null, '启用本群等级自动同意')),
                        h('label', { className: 'qqf-row' },
                          h('span', null, 'QQ 等级 ≥'),
                          h('input', {
                            className: 'qqf-input', type: 'number', min: 1, max: 300, value: row.minLevel ?? 30,
                            onChange: (event) => setJlForms({ ...jlForms, [target.openid]: { ...row, minLevel: Number(event.target.value) || 30 } }),
                          }))),
                      h('div', { className: 'qqf-row' },
                        h('button', {
                          className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                          onClick: () => void saveJoinLevel(target),
                        }, busy === `join-level-${target.openid}` ? '保存中…' : '保存本群')))
                  })),

              h('div', { className: 'qqf-split' }),
              h('p', { className: 'qqf-hint' }, 'GitHub star 入群审核（每群独立）：开启后，入群申请会先取申请人填的 GitHub username，确认 GitHub 上有这个人、且他给下面这个项目点过 star，才自动同意入群。没有 username / 查无此人 / 没点 star 都会在群里提示对方。每个群的项目分开配，不会混。'),
              groupTargets.length === 0
                ? h('p', { className: 'qqf-empty' }, '还没有群目标。')
                : h('ul', { className: 'qqf-targets' },
                  groupTargets.map((target) => {
                    const row = jsForms?.[target.openid] ?? { enabled: false, repoUrl: '' }
                    const slug = data.joinStarRules?.[target.openid]?.repoSlug ?? ''
                    return h('li', { key: target.id, className: 'qqf-target' },
                      h('div', { className: 'qqf-target-main' },
                        h('span', { className: 'qqf-target-name' }, `${target.name}${slug ? ` · ${slug}` : ''}`),
                        h('label', { className: 'qqf-row' },
                          h('input', {
                            type: 'checkbox', checked: row.enabled === true,
                            onChange: (event) => setJsForms({ ...jsForms, [target.openid]: { ...row, enabled: event.target.checked } }),
                          }),
                          h('span', null, '启用本群 star 审核')),
                        h('input', {
                          className: 'qqf-input', value: row.repoUrl ?? '',
                          placeholder: 'GitHub 项目链接，例如 https://github.com/owner/repo',
                          onChange: (event) => setJsForms({ ...jsForms, [target.openid]: { ...row, repoUrl: event.target.value } }),
                        })),
                      h('div', { className: 'qqf-row' },
                        h('button', {
                          className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                          onClick: () => void saveJoinStar(target),
                        }, busy === `join-star-${target.openid}` ? '保存中…' : '保存本群')))
                  })),
              h('p', { className: 'qqf-hint' }, '入群提示文案（占位符：{user} GitHub 用户名、{repo} 项目链接、{group} 群名）：'),
              h('input', {
                className: 'qqf-input', value: starTexts?.needUsername ?? '',
                placeholder: '没填 GitHub username 时的提示',
                onChange: (event) => setStarTexts({ ...starTexts, needUsername: event.target.value }),
              }),
              h('input', {
                className: 'qqf-input', value: starTexts?.userMissing ?? '',
                placeholder: 'GitHub 上找不到用户时的提示',
                onChange: (event) => setStarTexts({ ...starTexts, userMissing: event.target.value }),
              }),
              h('input', {
                className: 'qqf-input', value: starTexts?.needStar ?? '',
                placeholder: '没给项目点 star 时的提示',
                onChange: (event) => setStarTexts({ ...starTexts, needStar: event.target.value }),
              }),
              h('div', { className: 'qqf-row' },
                h('button', {
                  className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                  onClick: () => void saveStarTexts(),
                }, busy === 'star-texts' ? '保存中…' : '保存入群 Star 提示文案')),

              h('div', { className: 'qqf-split' }),
              h('p', { className: 'qqf-hint' }, '名单链接自动同意入群（每群独立）：填一个放 QQ 号的链接（内容随时更新都行）。申请人的 QQ 号在名单里就自动同意；不在名单里按「名单外」设置处理（不管 / 自动拒绝）。开了多个审核（名单 / 问答 / 等级 / star）时，必须全部通过才会自动同意。分群网页也能配（那边要申请，你同意后生效）。'),
              groupTargets.length === 0
                ? h('p', { className: 'qqf-empty' }, '还没有群目标。')
                : h('ul', { className: 'qqf-targets' },
                  groupTargets.map((target) => {
                    const row = jwForms?.[target.openid] ?? { enabled: false, url: '' }
                    const live = data.joinWhitelist?.perGroup?.[target.openid] ?? {}
                    return h('li', { key: `wl-${target.id}`, className: 'qqf-target' },
                      h('div', { className: 'qqf-target-main' },
                        h('span', { className: 'qqf-target-name' },
                          `${target.name}${row.enabled ? ` · 名单 ${Number(live.count) || 0} 个` : ''}`),
                        h('label', { className: 'qqf-row' },
                          h('input', {
                            type: 'checkbox', checked: row.enabled === true,
                            onChange: (event) => setJwForms({ ...jwForms, [target.openid]: { ...row, enabled: event.target.checked } }),
                          }),
                          h('span', null, '启用本群名单自动同意')),
                        h('input', {
                          className: 'qqf-input', value: row.url ?? '',
                          placeholder: '名单链接，例如 https://example.com/qq-list.txt',
                          onChange: (event) => setJwForms({ ...jwForms, [target.openid]: { ...row, url: event.target.value } }),
                        }),
                        h('label', { className: 'qqf-row' },
                          h('span', null, '名单外：'),
                          h('select', {
                            className: 'qqf-select', value: row.outside === 'reject' ? 'reject' : 'ignore',
                            onChange: (event) => setJwForms({ ...jwForms, [target.openid]: { ...row, outside: event.target.value } }),
                          },
                          h('option', { value: 'ignore' }, '不管（转人工）'),
                          h('option', { value: 'reject' }, '自动拒绝'))),
                        live.error ? h('span', { className: 'qqf-hint' }, `上次拉取错误：${live.error}`) : null),
                      h('div', { className: 'qqf-row' },
                        h('button', {
                          className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                          onClick: () => void saveJoinWhitelist(target),
                        }, busy === `join-whitelist-${target.openid}` ? '保存中…' : '保存本群'),
                        h('button', {
                          className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                          onClick: () => void refreshJoinWhitelist(target),
                        }, busy === `join-whitelist-refresh-${target.openid}` ? '刷新中…' : '刷新名单'),
                        h('button', {
                          className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                          onClick: () => void testJoinWhitelist(target),
                        }, busy === `join-whitelist-test-${target.openid}` ? '核对中…' : '核对 QQ')))
                  })),
              h('div', { className: 'qqf-row' },
                h('span', null, '后台刷新间隔（分钟）'),
                h('input', {
                  className: 'qqf-input', type: 'number', min: 1, max: 1440, value: wlInterval ?? 5,
                  onChange: (event) => setWlInterval(Number(event.target.value) || 5),
                }),
                h('button', {
                  className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                  onClick: () => void saveJoinWhitelistInterval(),
                }, busy === 'join-whitelist-interval' ? '保存中…' : '保存间隔')),
              h('input', {
                className: 'qqf-input', value: wlTestQq,
                placeholder: '输入 QQ 号，点某个群的「核对 QQ」检查是否在名单里',
                onChange: (event) => setWlTestQq(event.target.value),
              }),
              h('p', { className: 'qqf-hint' },
                `名单机制：后台每隔 ${Number(data.joinWhitelist?.intervalMinutes) || 5} 分钟预热一次；每次入群申请都会拉最新名单。`
                + (data.joinWhitelist?.last
                  ? ` 最近一次：${data.joinWhitelist.last.result === 'approved' ? '已自动同意' : data.joinWhitelist.last.result === 'no-qq' ? '没拿到 QQ 号' : '不在名单里'}（QQ ${data.joinWhitelist.last.qq || '未知'}）`
                  : '')),

              h('div', { className: 'qqf-split' }),
              h('div', { className: 'qqf-row' },
                h('select', {
                  className: 'qqf-select qqf-grow', value: adminGroup, 'aria-label': '管理群',
                  onChange: (event) => setAdminGroup(event.target.value),
                }, groupTargets.length === 0
                  ? h('option', { value: '' }, '（没有群目标）')
                  : groupTargets.map((target) => h('option', { key: target.id, value: target.openid },
                    `${target.name} · ${target.openid.slice(-6)}`))),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || adminGroup === '',
                  onClick: () => void refreshJoins(),
                }, busy === 'joins' ? '读取中…' : '刷新入群申请')),
              h('input', {
                className: 'qqf-input', value: operatorName,
                placeholder: '操作人（记录在审批记录里）',
                onChange: (event) => setOperatorName(event.target.value),
              }),
              pendingJoins.length === 0
                ? h('p', { className: 'qqf-empty' }, '没有待处理的入群申请。')
                : h('ul', { className: 'qqf-qa-list' },
                  pendingJoins.map((entry) => h('li', { key: `${entry.join_request_id}-${entry.member_openid}`, className: 'qqf-qa-item' },
                    h('div', { className: 'qqf-qa-main' },
                      h('div', { className: 'qqf-qa-q' }, memberLabel(entry.username, entry.member_openid)),
                      h('div', { className: 'qqf-mono' },
                        `成员 openid：${entry.member_openid}`),
                      h('div', { className: 'qqf-mono' },
                        `${entry.apply_at ? `申请时间：${entry.apply_at}` : ''}${entry.risk_tips ? ` · ${entry.risk_tips}` : ''}`)),
                    h('div', { className: 'qqf-row' },
                      h('button', {
                        className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                        onClick: () => void decideJoin(entry, 'approve'),
                      }, '通过'),
                      h('button', {
                        className: 'qqf-btn qqf-btn--sm qqf-btn--danger', disabled: busy !== '',
                        onClick: () => void decideJoin(entry, 'decline'),
                      }, '拒绝'),
                      h('button', {
                        className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                        onClick: () => void forgetJoin(entry),
                      }, '移除'))))),
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: joinBlacklist,
                  onChange: (event) => setJoinBlacklist(event.target.checked),
                }),
                h('span', null, '拒绝时同时加入群黑名单')),

              h('div', { className: 'qqf-split' }),
              h('div', { className: 'qqf-row' },
                h('input', {
                  className: 'qqf-input qqf-grow', value: memberOpenid,
                  placeholder: '成员 openid（官方不提供 QQ号映射；也可群里发「禁言 @成员 60」）',
                  onChange: (event) => setMemberOpenid(event.target.value),
                }),
                h('label', { className: 'qqf-field' }, h('span', null, '禁言分钟'),
                  h('input', {
                    className: 'qqf-input', type: 'number', min: 1, max: 43200, value: muteMinutes,
                    onChange: (event) => setMuteMinutes(event.target.value),
                  }))),
              h('div', { className: 'qqf-row' },
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || memberOpenid.trim() === '',
                  onClick: () => void memberAction('mute'),
                }, '禁言'),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || memberOpenid.trim() === '',
                  onClick: () => void memberAction('unmute'),
                }, '解除禁言'),
                h('button', {
                  className: 'qqf-btn qqf-btn--danger', disabled: busy !== '' || memberOpenid.trim() === '',
                  onClick: () => void memberAction('kick'),
                }, kickArmed ? '确认踢出' : '踢出'),
                kickArmed ? h('button', { className: 'qqf-btn qqf-btn--sm', onClick: () => setKickArmed(false) }, '取消') : null)),

            h(Card, {
              title: '分群网页申请',
              wide: true,
              hint: '分群网页「打开功能」需要申请（关闭功能直接生效）；在这里或主网页同意后才会写入配置，拒绝则丢弃。',
            },
              data.groupChangeRequests && data.groupChangeRequests.length > 0
                ? h('ul', { className: 'qqf-targets' },
                  data.groupChangeRequests.map((entry) => {
                    const featureNames = {
                      chat: 'AI 聊天',
                      auto: '自主发言',
                      welcome: '入群欢迎',
                      joinNotice: '入群申请通知',
                      joinRequest: '入群申请处理',
                      joinVerify: '入群人机验证',
                      fortune: '今日运势',
                      commands: '群管理',
                      moderation: '违禁词',
                      linkFilter: '自动撤回链接',
                      abuseFilter: '自动撤回脏话',
                      recall: '撤回复述', checkin: '签到',
                      contentFilter: '自动撤回违规内容',
                      info: '获取信息',
                    }
                    const kindLabel = {
                      features: '打开功能',
                      joinVerify: '打开入群人机验证',
                      cleanup: '打开沉默清理',
                      fortune: '打开今日运势',
                      welcome: '打开入群欢迎',
                      manager: '添加代管',
                      joinAnswer: '打开入群问答自动通过',
        joinLevel: '按 QQ 等级自动同意入群',
                      joinVerifyFail: '修改入群验证失败处理',
                      joinVerifySettings: '修改入群验证方式',
                      joinVerifySecond: '打开人机二次验证',
                    }[entry.kind] || '未知申请'
                    const groupTarget = (data.targets || []).find((target) => target.openid === entry.groupOpenid)
                    const groupName = entry.groupName || groupTarget?.name || '未知群'
                    const memberName = entry.kind === 'manager'
                      ? (entry.payload?.name
                        || (data.members || []).find((member) => member.openid === entry.payload?.memberOpenid)?.name
                        || '该成员')
                      : ''
                    const detail = entry.kind === 'features'
                      ? `打开：${(entry.payload?.unblock || []).map((key) => featureNames[key] || key).join('、') || '无'}`
                      : entry.kind === 'welcome'
                        ? `开启入群欢迎，文案：${entry.payload?.text || '（空）'}`
                        : entry.kind === 'manager'
                          ? `代管：${memberName}（${String(entry.payload?.memberOpenid || '').slice(-6)}）`
                          : entry.kind === 'joinAnswer'
                            ? `问题：${entry.payload?.question || '（未填写）'} · 答案：${entry.payload?.answer || ''}`
                            : entry.kind === 'cleanup'
                            ? `开启清理 · ${entry.payload?.time || '03:00'} · 未发言 ${entry.payload?.days || 30} 天`
                            : entry.kind === 'joinVerifyFail'
                              ? (entry.payload?.failAction === 'mute' ? `验证失败改为禁言 ${entry.payload?.muteMinutes || 60} 分钟` : '验证失败改为踢出本群')
                              : entry.kind === 'joinVerifySettings'
                                ? `验证方式改为${entry.payload?.method === 'button' ? '点击按钮' : '发送数字'} · 新人入群后${entry.payload?.muteOnJoin === 'mute30d' ? '直接禁言 30 天' : '不禁言'}`
                                : entry.kind === 'joinVerifySecond'
                                  ? '第一次验证超时后再点旧按钮会重新发验证码，第二次验证失败直接踢出本群'
                                  : '开启'
                    return h('li', { key: entry.id, className: 'qqf-target' },
                      h('div', { className: 'qqf-target-main' },
                        h('span', { className: 'qqf-target-name' },
                          `${groupName} · ${kindLabel} · ${new Date(entry.requestedAt).toLocaleString('zh-CN', { hour12: false })}`),
                        h('span', { className: 'qqf-hint' }, detail)),
                      h('div', { className: 'qqf-row' },
                        h('button', {
                          className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                          onClick: () => void decideGroupRequest(entry, true),
                        }, '同意'),
                        h('button', {
                          className: 'qqf-btn qqf-btn--sm qqf-btn--danger', disabled: busy !== '',
                          onClick: () => void decideGroupRequest(entry, false),
                        }, '拒绝')))
                  }))
                : h('p', { className: 'qqf-empty' }, '没有待处理的申请。'),
              data.groupRequestHistory && data.groupRequestHistory.length > 0
                ? h('div', { style: { marginTop: '12px' } },
                  h('p', { className: 'qqf-hint' }, '最近申请记录：哪个群、什么时候提交了什么权限申请，以及处理结果。'),
                  h('ul', { className: 'qqf-targets' },
                    data.groupRequestHistory.slice(0, 12).map((entry) => {
                      const statusText = entry.action === 'approved'
                        ? '已同意'
                        : entry.action === 'rejected' ? '已拒绝' : '待处理'
                      return h('li', { key: entry.id, className: 'qqf-target' },
                        h('div', { className: 'qqf-target-main' },
                          h('span', { className: 'qqf-target-name' },
                            `${entry.groupName || '未知群'} · ${entry.label || entry.kind} · ${statusText}`),
                          h('span', { className: 'qqf-hint' },
                            `${new Date(entry.at).toLocaleString('zh-CN', { hour12: false })}${entry.detail ? ` · ${entry.detail}` : ''}`)))
                    })))
                : null),

            h(Card, {
              title: 'GitHub 更新',
              wide: true,
              hint: '从 GitHub Release 检查新版本并下载 tgz 更新包；下载后按提示重新安装。',
            },
              h('div', { className: 'qqf-row' },
                h('span', { className: 'qqf-hint' }, `当前版本：${data.version || '未知'}`),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '',
                  onClick: () => void updateAction(false),
                }, busy === 'update-check' ? '检查中…' : '检查更新'),
                h('button', {
                  className: 'qqf-btn qqf-btn--ghost', disabled: busy !== '',
                  onClick: () => void updateAction(true),
                }, busy === 'update-download' ? '下载中…' : '下载最新版')),
              updateInfo
                ? h('div', null,
                  h('p', { className: 'qqf-hint' },
                    `最新版本：${updateInfo.latest}${updateInfo.hasUpdate ? '（有更新）' : '（已是最新）'}`),
                  updateInfo.notes
                    ? h('pre', {
                      className: 'qqf-mono',
                      style: { whiteSpace: 'pre-wrap', maxHeight: '180px', overflow: 'auto' },
                    }, updateInfo.notes)
                    : null,
                  updateInfo.file
                    ? h('p', { className: 'qqf-hint' }, `已下载到：${updateInfo.file}`)
                    : null,
                  updateInfo.installHint
                    ? h('p', { className: 'qqf-mono' }, updateInfo.installHint)
                    : null,
                  updateInfo.url
                    ? h('p', { className: 'qqf-hint' }, h('a', { href: updateInfo.url, target: '_blank', rel: 'noreferrer' }, '打开发布页'))
                    : null)
                : h('p', { className: 'qqf-empty' }, '点「检查更新」查看 GitHub 最新版本。')),

            creatorCard({
              title: '云端同步（WebDAV）',
              wide: true,
              hint: '把插件源码打包上传到 WebDAV 网盘；其他电脑填同一个地址/账号后点「从云端恢复」。文件改动后会自动上传（需勾选自动）。密码保存在本机 config.json，建议用 HTTPS。',
            },
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: cloudForm?.enabled ?? false,
                  onChange: (event) => setCloudForm({ ...cloudForm, enabled: event.target.checked }),
                }),
                h('span', null, '启用云端同步'),
                h('input', {
                  type: 'checkbox', checked: cloudForm?.auto ?? true,
                  onChange: (event) => setCloudForm({ ...cloudForm, auto: event.target.checked }),
                }),
                h('span', null, '改动后自动上传')),
              h('label', { className: 'qqf-field qqf-field--full' }, h('span', null, 'WebDAV 地址（文件夹）'),
                h('input', {
                  className: 'qqf-input', value: cloudForm?.url ?? '',
                  placeholder: 'https://dav.jianguoyun.com/dav/qq-free',
                  onChange: (event) => setCloudForm({ ...cloudForm, url: event.target.value }),
                })),
              h('div', { className: 'qqf-row' },
                h('input', {
                  className: 'qqf-input qqf-grow', value: cloudForm?.user ?? '', placeholder: 'WebDAV 账号',
                  onChange: (event) => setCloudForm({ ...cloudForm, user: event.target.value }),
                }),
                h('input', {
                  className: 'qqf-input qqf-grow', type: 'password', value: cloudForm?.password ?? '',
                  placeholder: data.cloud?.hasPassword ? '密码已保存，留空不改' : 'WebDAV 密码',
                  onChange: (event) => setCloudForm({ ...cloudForm, password: event.target.value }),
                })),
              h('div', { className: 'qqf-row' },
                h('button', { className: 'qqf-btn', disabled: busy !== '', onClick: () => void cloudAction('save') },
                  busy === 'cloud-save' ? '保存中…' : '保存'),
                h('button', { className: 'qqf-btn', disabled: busy !== '', onClick: () => void cloudAction('test') }, '测试连接'),
                h('button', { className: 'qqf-btn', disabled: busy !== '', onClick: () => void cloudAction('push') }, '立即上传'),
                h('button', { className: 'qqf-btn', disabled: busy !== '', onClick: () => void cloudAction('pull') }, '从云端恢复')),
              h('p', { className: 'qqf-hint' },
                data.cloud?.lastAt
                  ? `最近同步：${new Date(data.cloud.lastAt).toLocaleString('zh-CN', { hour12: false })} · ${data.cloud.lastAction || ''}`
                  : '还没有同步记录'),
              data.cloud?.lastError ? h('p', { className: 'qqf-hint' }, `最近错误：${data.cloud.lastError}`) : null),

            creatorCard({
              title: 'GitHub 直连同步',
              wide: true,
              hint: '源码改动后约 3 秒直接提交到 GitHub（Contents API），不依赖 git 命令；和 WebDAV / Actions 互为兜底。token 只存在本机 config.json 里。',
            },
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: githubForm?.enabled ?? false,
                  onChange: (event) => setGithubForm({ ...githubForm, enabled: event.target.checked }),
                }),
                h('span', null, '启用 GitHub 直连'),
                h('input', {
                  type: 'checkbox', checked: githubForm?.auto ?? true,
                  onChange: (event) => setGithubForm({ ...githubForm, auto: event.target.checked }),
                }),
                h('span', null, '改动后自动提交')),
              h('div', { className: 'qqf-row' },
                h('input', {
                  className: 'qqf-input qqf-grow', value: githubForm?.owner ?? '', placeholder: 'GitHub owner',
                  onChange: (event) => setGithubForm({ ...githubForm, owner: event.target.value }),
                }),
                h('input', {
                  className: 'qqf-input qqf-grow', value: githubForm?.repo ?? '', placeholder: '仓库名',
                  onChange: (event) => setGithubForm({ ...githubForm, repo: event.target.value }),
                })),
              h('input', {
                className: 'qqf-input', type: 'password', value: githubForm?.token ?? '',
                placeholder: data.github?.hasToken ? 'token 已保存，留空不改' : 'GitHub token（repo/contents 权限）',
                onChange: (event) => setGithubForm({ ...githubForm, token: event.target.value }),
              }),
              h('div', { className: 'qqf-row' },
                h('button', { className: 'qqf-btn', disabled: busy !== '', onClick: () => void githubAction('save') },
                  busy === 'github-save' ? '保存中…' : '保存'),
                h('button', { className: 'qqf-btn', disabled: busy !== '', onClick: () => void githubAction('push') },
                  busy === 'github-push' ? '同步中…' : '全量同步')),
              h('p', { className: 'qqf-hint' },
                data.github?.lastAt
                  ? `最近同步：${new Date(data.github.lastAt).toLocaleString('zh-CN', { hour12: false })} · ${data.github.lastFile || data.github.lastAction || ''}`
                  : '还没有同步记录'),
              data.github?.lastError ? h('p', { className: 'qqf-hint' }, `最近错误：${data.github.lastError}`) : null),

            h(Card, {
              title: '定时群公告（@所有人）',
              wide: true,
              hint: '@全体成员要求机器人是群管理员，每个群每天只能发 1 次；可同时发文字和一张图片。时间按本机时区，日期留空表示每天。',
            },
              h('input', {
                className: 'qqf-input', value: annForm.name, placeholder: '公告名称（可选）',
                onChange: (event) => setAnnForm({ ...annForm, name: event.target.value }),
              }),
              groupTargets.length === 0
                ? h('p', { className: 'qqf-empty' }, '先添加群聊目标。')
                : h('div', { className: 'qqf-row' },
                  groupTargets.map((target) => h('label', { key: target.id, className: 'qqf-row' },
                    h('input', {
                      type: 'checkbox', checked: annForm.groups.includes(target.openid),
                      onChange: (event) => setAnnForm({
                        ...annForm,
                        groups: event.target.checked
                          ? [...new Set([...annForm.groups, target.openid])]
                          : annForm.groups.filter((item) => item !== target.openid),
                      }),
                    }),
                    h('span', null, target.name)))),
              h('div', { className: 'qqf-row' },
                h('label', { className: 'qqf-field' }, h('span', null, '日期（留空=每天）'),
                  h('input', {
                    className: 'qqf-input', type: 'date', value: annForm.date,
                    onChange: (event) => setAnnForm({ ...annForm, date: event.target.value }),
                  })),
                h('label', { className: 'qqf-field' }, h('span', null, '时间'),
                  h('input', {
                    className: 'qqf-input', type: 'time', value: annForm.time,
                    onChange: (event) => setAnnForm({ ...annForm, time: event.target.value }),
                  }))),
              h('textarea', {
                className: 'qqf-textarea', value: annForm.text, placeholder: '要 @所有人 发送的文字',
                onChange: (event) => setAnnForm({ ...annForm, text: event.target.value }),
              }),
              h('label', { className: 'qqf-field qqf-field--full' }, h('span', null, '图片（可选，≤5MB）'),
                h('input', {
                  className: 'qqf-input', type: 'file', accept: 'image/*',
                  onChange: (event) => {
                    const file = event.target.files?.[0]
                    if (!file) return
                    if (file.size > 5 * 1024 * 1024) {
                      flash('error', '图片超过 5MB')
                      event.target.value = ''
                      return
                    }
                    const reader = new FileReader()
                    reader.onload = () => setAnnImage({ name: file.name, data: String(reader.result || '') })
                    reader.readAsDataURL(file)
                    event.target.value = ''
                  },
                })),
              annImage ? h('p', { className: 'qqf-hint' }, `已选图片：${annImage.name}`) : null,
              h('button', {
                className: 'qqf-btn', disabled: busy !== '' || annForm.groups.length === 0 || annForm.text.trim() === '',
                onClick: () => void saveAnnouncement(),
              }, busy === 'announcement' ? '保存中…' : '保存定时公告'),
              data.announcements && data.announcements.length > 0
                ? h('ul', { className: 'qqf-targets' },
                  data.announcements.map((entry) => h('li', { key: entry.id, className: 'qqf-target' },
                    h('div', { className: 'qqf-target-main' },
                      h('span', { className: 'qqf-target-name' },
                        `${entry.name || '群公告'} · ${entry.date || '每天'} ${entry.time}${entry.enabled === false ? '（已停用）' : ''}`),
                      h('span', { className: 'qqf-mono' },
                        `${(entry.groupOpenids || []).map((openid) => groupTargets.find((target) => target.openid === openid)?.name || openid).join(' / ')}${entry.imagePath ? ' · 含图片' : ''}`),
                      h('span', { className: 'qqf-mono' }, entry.text)),
                    h('div', { className: 'qqf-row' },
                      h('button', {
                        className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                        onClick: () => void runAnnouncement(entry),
                      }, '立即发送'),
                      h('button', {
                        className: 'qqf-btn qqf-btn--sm qqf-btn--danger', disabled: busy !== '',
                        onClick: () => void removeAnnouncement(entry),
                      }, '删除')))))
                : h('p', { className: 'qqf-empty' }, '还没有定时公告。')),

            h(Card, {
              title: '分群网页公告',
              wide: true,
              hint: '只显示在分群网页顶部，不会发到 QQ 群。不选群 = 所有分群网页都会显示。「仅显示一次」：访客点过「知道了」后，这台设备下次打开不再显示；「每次都显示」：直到删除或停用。',
            },
              h('textarea', {
                className: 'qqf-textarea', value: paForm.text, maxLength: 2000,
                placeholder: '公告内容，例如：本群网页 8 月 1 日起改用新地址……',
                onChange: (event) => setPaForm({ ...paForm, text: event.target.value }),
              }),
              groupTargets.length === 0
                ? h('p', { className: 'qqf-empty' }, '还没有群目标，公告会显示在所有分群网页。')
                : h('div', { className: 'qqf-row' },
                  groupTargets.map((target) => h('label', { key: target.id, className: 'qqf-row' },
                    h('input', {
                      type: 'checkbox', checked: paForm.groups.includes(target.openid),
                      onChange: (event) => setPaForm({
                        ...paForm,
                        groups: event.target.checked
                          ? [...new Set([...paForm.groups, target.openid])]
                          : paForm.groups.filter((item) => item !== target.openid),
                      }),
                    }),
                    h('span', null, target.name)))),
              h('p', { className: 'qqf-hint' }, paForm.groups.length === 0 ? '不选群 = 所有分群网页' : `只在选中的 ${paForm.groups.length} 个分群网页显示`),
              h('div', { className: 'qqf-row' },
                h('label', { className: 'qqf-row' },
                  h('input', {
                    type: 'radio', name: 'paMode', checked: paForm.mode === 'once',
                    onChange: () => setPaForm({ ...paForm, mode: 'once' }),
                  }),
                  h('span', null, '仅显示一次（点「知道了」下次不显示）')),
                h('label', { className: 'qqf-row' },
                  h('input', {
                    type: 'radio', name: 'paMode', checked: paForm.mode === 'always',
                    onChange: () => setPaForm({ ...paForm, mode: 'always' }),
                  }),
                  h('span', null, '每次都显示'))),
              h('button', {
                className: 'qqf-btn qqf-btn--primary', disabled: busy !== '' || paForm.text.trim() === '',
                onClick: () => void publishPageAnnouncement(),
              }, busy === 'page-announcement' ? '发布中…' : '发布分群网页公告'),
              data.pageAnnouncements && data.pageAnnouncements.length > 0
                ? h('ul', { className: 'qqf-targets' },
                  data.pageAnnouncements.slice().reverse().map((entry) => h('li', { key: entry.id, className: 'qqf-target' },
                    h('div', { className: 'qqf-target-main' },
                      h('span', { className: 'qqf-target-name' },
                        `${entry.mode === 'always' ? '每次都显示' : '仅显示一次'}${entry.active === false ? '（已停用）' : ''} · ${new Date(entry.createdAt).toLocaleString('zh-CN', { hour12: false })}`),
                      h('span', { className: 'qqf-mono' },
                        (entry.groups || []).length === 0
                          ? '所有分群网页'
                          : (entry.groups || []).map((openid) => groupTargets.find((target) => target.openid === openid)?.name || openid).join(' / ')),
                      h('span', { className: 'qqf-mono' }, entry.text)),
                    h('div', { className: 'qqf-row' },
                      h('button', {
                        className: 'qqf-btn qqf-btn--sm qqf-btn--ghost', disabled: busy !== '',
                        onClick: () => void togglePageAnnouncement(entry),
                      }, entry.active === false ? '启用' : '停用'),
                      h('button', {
                        className: 'qqf-btn qqf-btn--sm qqf-btn--danger', disabled: busy !== '',
                        onClick: () => void removePageAnnouncement(entry),
                      }, '删除')))))
                : h('p', { className: 'qqf-empty' }, '还没有分群网页公告。')),

            h(Card, {
              title: '群板块（一次发多个群）',
              wide: true,
              hint: '把 1–3 个群建成一个板块；发送/生成/媒体/自动发言选中板块就会一次发到所有群。',
            },
              h('div', { className: 'qqf-row' },
                h('input', {
                  className: 'qqf-input qqf-grow', value: boardName, placeholder: '板块名，例如：活动通知',
                  onChange: (event) => setBoardName(event.target.value),
                }),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || boardName.trim() === '' || boardTargetIds.length === 0,
                  onClick: () => void addBoard(),
                }, busy === 'board' ? '添加中…' : '添加板块（1–3 群）')),
              groupTargets.length === 0
                ? h('p', { className: 'qqf-empty' }, '先添加群聊目标。')
                : h('div', { className: 'qqf-row' },
                  groupTargets.map((target) => h('label', { key: target.id, className: 'qqf-row' },
                    h('input', {
                      type: 'checkbox',
                      checked: boardTargetIds.includes(target.id),
                      disabled: !boardTargetIds.includes(target.id) && boardTargetIds.length >= 3,
                      onChange: () => toggleBoardTarget(target.id),
                    }),
                    h('span', null, `${target.name}（${target.openid.slice(-6)}）`)))),
              data.boards && data.boards.length > 0
                ? h('ul', { className: 'qqf-targets' },
                  data.boards.map((board) => h('li', { key: board.id, className: 'qqf-target' },
                    h('div', { className: 'qqf-target-main' },
                      h('span', { className: 'qqf-target-name' }, `${board.name} · ${board.count} 个群`),
                      h('span', { className: 'qqf-mono' }, board.targets.map((target) => target.name).join(' / '))),
                    h('button', { className: 'qqf-btn qqf-btn--sm qqf-btn--danger', disabled: busy !== '', onClick: () => void removeBoard(board) }, '删除'))))
                : h('p', { className: 'qqf-empty' }, '还没有板块。')),

            h(Card, {
              title: '违禁词与处罚',
              wide: true,
              hint: '只对开启的群生效：第 1 次撤回+警告，第 2 次撤回+禁言，第 3 次撤回+踢出。管理员/群主不会被处罚。「自动撤回链接」「自动撤回脏话」在下面的「群功能开关」里按群打开，处罚次数与这里共用。',
            },
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: modForm?.enabled ?? false,
                  onChange: (event) => setModForm({ ...modForm, enabled: event.target.checked }),
                }),
                h('span', null, '启用违禁词检测')),
              h('label', { className: 'qqf-field qqf-field--full' }, h('span', null, '违禁词（每行一个）'),
                h('textarea', {
                  className: 'qqf-textarea', value: modForm?.words ?? '',
                  placeholder: '例如：广告\n代练\n加微信',
                  onChange: (event) => setModForm({ ...modForm, words: event.target.value }),
                })),
              h('label', { className: 'qqf-field qqf-field--full' }, h('span', null, '生效的群 group_openid（每行一个）'),
                h('textarea', {
                  className: 'qqf-textarea', value: modForm?.groups ?? '',
                  placeholder: '只填要管理的群；留空 = 不检测',
                  onChange: (event) => setModForm({ ...modForm, groups: event.target.value }),
                })),
              h('div', { className: 'qqf-row' },
                h('label', { className: 'qqf-field' }, h('span', null, '违规几次后禁言（0=不禁言）'),
                  h('input', {
                    className: 'qqf-input', type: 'number', min: 0, max: 100, value: modForm?.muteAfter ?? 2,
                    onChange: (event) => setModForm({ ...modForm, muteAfter: event.target.value }),
                  })),
                h('label', { className: 'qqf-field' }, h('span', null, '禁言时长（分钟）'),
                  h('input', {
                    className: 'qqf-input', type: 'number', min: 1, max: 43200, value: modForm?.muteMinutes ?? 10,
                    onChange: (event) => setModForm({ ...modForm, muteMinutes: event.target.value }),
                  })),
                h('label', { className: 'qqf-field' }, h('span', null, '违规几次后踢出（0=不踢）'),
                  h('input', {
                    className: 'qqf-input', type: 'number', min: 0, max: 100, value: modForm?.kickAfter ?? 3,
                    onChange: (event) => setModForm({ ...modForm, kickAfter: event.target.value }),
                  }))),
              h('p', { className: 'qqf-hint' },
                '踢出次数必须大于禁言次数；填 0 表示不启用该处罚。这两项只能在 DSH 面板和主网页设置，分群网页只显示。'),
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: modForm?.contentAi !== false,
                  onChange: (event) => setModForm({ ...modForm, contentAi: event.target.checked }),
                }),
                h('span', null, '「自动撤回违规内容」词库没命中时，再用模型判断一次（广告/引流/色情更准，会多一次模型调用）')),
              h('div', { className: 'qqf-row' },
                h('button', { className: 'qqf-btn qqf-btn--primary', disabled: busy !== '', onClick: () => void saveModeration() },
                  busy === 'moderation' ? '保存中…' : '保存违禁词设置')),
              data.moderation?.strikes && data.moderation.strikes.length > 0
                ? h('div', null,
                  h('p', { className: 'qqf-hint' }, '违规次数：'),
                  h('ul', { className: 'qqf-targets' },
                    data.moderation.strikes.map((entry) => h('li', { key: entry.key, className: 'qqf-target' },
                      h('div', { className: 'qqf-target-main' },
                        h('span', { className: 'qqf-target-name' }, `${memberLabel(entry.name, entry.memberOpenid)} · ${entry.count} 次`),
                        h('span', { className: 'qqf-mono' }, `${entry.key} · ${entry.lastWord || ''}`)),
                      h('button', {
                        className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                        onClick: () => void resetStrikes(entry.key),
                      }, '重置')))),
                  h('button', { className: 'qqf-btn qqf-btn--sm', disabled: busy !== '', onClick: () => void resetStrikes('') }, '全部重置'))
                : null),

            h(Card, {
              title: '屏蔽成员',
              wide: true,
              hint: '指定群里完全忽略某个成员的消息：不回复、不执行命令、不参与违禁词处罚。',
            },
              h('div', { className: 'qqf-row' },
                h('select', {
                  className: 'qqf-select qqf-grow', value: blockGroup,
                  onChange: (event) => setBlockGroup(event.target.value),
                },
                  h('option', { value: '' }, '选择群聊…'),
                  groupTargets.map((target) => h('option', { key: target.id, value: target.openid }, target.name))),
                h('input', {
                  className: 'qqf-input qqf-grow', value: blockMember, placeholder: '成员 member_openid',
                  onChange: (event) => setBlockMember(event.target.value),
                }),
                h('input', {
                  className: 'qqf-input', value: blockName, placeholder: '备注（可选）',
                  onChange: (event) => setBlockName(event.target.value),
                }),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || blockGroup === '' || blockMember.trim() === '',
                  onClick: () => void addBlock(),
                }, busy === 'block' ? '添加中…' : '屏蔽')),
              data.blockedMembers && data.blockedMembers.length > 0
                ? h('ul', { className: 'qqf-targets' },
                  data.blockedMembers.map((entry) => h('li', { key: `${entry.groupOpenid}-${entry.memberOpenid}`, className: 'qqf-target' },
                    h('div', { className: 'qqf-target-main' },
                      h('span', { className: 'qqf-target-name' }, memberLabel(entry.name, entry.memberOpenid)),
                      h('span', { className: 'qqf-mono' }, `${entry.groupOpenid} · ${entry.memberOpenid}`)),
                    h('button', {
                      className: 'qqf-btn qqf-btn--sm qqf-btn--danger', disabled: busy !== '',
                      onClick: () => void removeBlock(entry),
                    }, '取消'))))
                : h('p', { className: 'qqf-empty' }, '还没有屏蔽成员。'),
              h('div', { className: 'qqf-split' }),
              h('p', { className: 'qqf-hint' }, '屏蔽 @ 某人：消息里只要 @ 到这个人，就忽略整条消息（不管发送者是谁）。'),
              h('div', { className: 'qqf-row' },
                h('input', {
                  className: 'qqf-input qqf-grow', value: mentionMember, placeholder: '被 @ 的成员 member_openid',
                  onChange: (event) => setMentionMember(event.target.value),
                }),
                h('input', {
                  className: 'qqf-input', value: mentionName, placeholder: '备注（可选）',
                  onChange: (event) => setMentionName(event.target.value),
                }),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || blockGroup === '' || mentionMember.trim() === '',
                  onClick: () => void addMentionBlock(),
                }, busy === 'mention-block' ? '添加中…' : '屏蔽 @')),
              data.blockedMentions && data.blockedMentions.length > 0
                ? h('ul', { className: 'qqf-targets' },
                  data.blockedMentions.map((entry) => h('li', { key: `${entry.groupOpenid}-${entry.memberOpenid}`, className: 'qqf-target' },
                    h('div', { className: 'qqf-target-main' },
                      h('span', { className: 'qqf-target-name' }, memberLabel(entry.name, entry.memberOpenid)),
                      h('span', { className: 'qqf-mono' }, `${entry.groupOpenid} · ${entry.memberOpenid}`)),
                    h('button', {
                      className: 'qqf-btn qqf-btn--sm qqf-btn--danger', disabled: busy !== '',
                      onClick: () => void removeMentionBlock(entry),
                    }, '取消'))))
                : h('p', { className: 'qqf-empty' }, '还没有 @ 屏蔽。')),

            h(Card, {
              title: '主人与代管',
              wide: true,
              hint: '主人拥有全部权限；群主、群管理员默认有管理权限；代管可执行审批、禁言、踢人、群信息等操作。',
            },
              h('div', { className: 'qqf-row' },
                h('input', {
                  className: 'qqf-input qqf-grow', value: ownerId ?? '', placeholder: '主人 member_openid',
                  onChange: (event) => setOwnerId(event.target.value),
                }),
                h('button', { className: 'qqf-btn', disabled: busy !== '', onClick: () => void saveOwner() }, '保存主人')),
              h('div', { className: 'qqf-split' }),
              h('div', { className: 'qqf-row' },
                h('select', {
                  className: 'qqf-select qqf-grow', value: gmGroup,
                  onChange: (event) => setGmGroup(event.target.value),
                },
                  h('option', { value: '' }, '选择群聊…'),
                  groupTargets.map((target) => h('option', { key: target.id, value: target.openid }, target.name))),
                h('input', {
                  className: 'qqf-input qqf-grow', value: gmMember, placeholder: '代管 member_openid',
                  onChange: (event) => setGmMember(event.target.value),
                }),
                h('input', {
                  className: 'qqf-input', value: gmName, placeholder: '备注',
                  onChange: (event) => setGmName(event.target.value),
                }),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || gmGroup === '' || gmMember.trim() === '',
                  onClick: () => void addGroupManager(),
                }, '添加代管')),
              h('div', { className: 'qqf-row' },
                h('button', {
                  className: 'qqf-btn qqf-btn--ghost', disabled: busy !== '' || gmGroup === '',
                  onClick: () => void fetchGroupInfo(gmGroup),
                }, '获取群信息')),
              groupInfo ? h('pre', { className: 'qqf-mono', style: { whiteSpace: 'pre-wrap' } }, groupInfo) : null,
              data.groupManagers && data.groupManagers.length > 0
                ? h('ul', { className: 'qqf-targets' },
                  data.groupManagers.map((entry) => h('li', { key: `${entry.groupOpenid}-${entry.memberOpenid}`, className: 'qqf-target' },
                    h('div', { className: 'qqf-target-main' },
                      h('span', { className: 'qqf-target-name' }, memberLabel(entry.name, entry.memberOpenid)),
                      h('span', { className: 'qqf-mono' }, `${entry.groupOpenid} · ${entry.memberOpenid}`)),
                    h('button', {
                      className: 'qqf-btn qqf-btn--sm qqf-btn--danger', disabled: busy !== '',
                      onClick: () => void removeGroupManager(entry),
                    }, '取消'))))
                : h('p', { className: 'qqf-empty' }, '还没有代管。')),

            h(Card, {
              title: '入群人机验证',
              wide: true,
              hint: '只在勾选的群生效：新成员入群后 @他 发送验证。可选「发送数字」（原方式：2 分钟内 @机器人 回复图片里的 6 位验证码）或「点击按钮」（一条消息同时带图片、文字和 6 个随机数字按钮，点一下会自动发送那个数字、不用手动输入）；超时或失败按下面的「验证失败处理」执行。',
            },
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: jvEnabled === true,
                  onChange: (event) => setJvEnabled(event.target.checked),
                }),
                h('span', null, '启用入群人机验证')),
              h('label', { className: 'qqf-row' },
                h('span', null, '验证方式：'),
                h('select', {
                  className: 'qqf-select', value: jvMethod,
                  onChange: (event) => setJvMethod(event.target.value === 'button' ? 'button' : 'code'),
                },
                  h('option', { value: 'code' }, '发送数字（原方式）'),
                  h('option', { value: 'button' }, '点击按钮（点一下自动发送数字）')),
                h('span', { className: 'qqf-hint' },
                  jvMethod === 'button'
                    ? '按钮方式：6 个不重复的 6 位数字，其中一个是图片里的正确验证码，位置随机；点一下客户端自动发送 @机器人 + 该数字，不走互动回调，点对即通过'
                    : '发送数字：新成员 @机器人 回复图片里的 6 位验证码')),
              h('label', { className: 'qqf-row' },
                h('span', null, '新人入群后：'),
                h('select', {
                  className: 'qqf-select', value: jvMuteOnJoin,
                  onChange: (event) => setJvMuteOnJoin(event.target.value === 'mute30d' ? 'mute30d' : 'none'),
                },
                  h('option', { value: 'none' }, '不禁言（原方式）'),
                  h('option', { value: 'mute30d' }, '直接禁言 30 天（验证通过自动解禁）')),
                jvMethod !== 'button' && jvMuteOnJoin === 'mute30d'
                  ? h('span', { className: 'qqf-hint' }, '发送数字方式下不会执行入群禁言（否则成员没法发言验证）')
                  : (jvMuteOnJoin === 'mute30d' ? h('span', { className: 'qqf-hint' }, '按钮验证需要成员点按钮自动发消息，目前也不会执行入群直接禁言；等 QQ 开放平台开通互动回调按钮后才生效') : null)),
              h('label', { className: 'qqf-row' },
                h('span', null, '验证失败处理：'),
                h('select', {
                  className: 'qqf-select', value: jvFailAction,
                  onChange: (event) => setJvFailAction(event.target.value === 'mute' ? 'mute' : 'kick'),
                },
                  h('option', { value: 'kick' }, '1. 踢出本群'),
                  h('option', { value: 'mute' }, '2. 禁言（自定义时长）')),
                jvFailAction === 'mute'
                  ? h('input', {
                    className: 'qqf-input', type: 'number', min: 1, max: 43200, value: jvMuteMinutes,
                    onChange: (event) => setJvMuteMinutes(event.target.value),
                  })
                  : null,
                jvFailAction === 'mute' ? h('span', { className: 'qqf-hint' }, '分钟') : null),
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: jvSecondEnabled === true,
                  onChange: (event) => setJvSecondEnabled(event.target.checked),
                }),
                h('span', null, '启用「人机二次验证」'),
                h('span', { className: 'qqf-hint' }, '第一次验证超时后，成员再点旧验证按钮会 @ 他重新发验证码；第二次验证失败直接踢出本群')),
              groupTargets.length === 0
                ? null
                : h('div', { className: 'qqf-row' },
                  groupTargets.map((target) => h('label', { key: target.id, className: 'qqf-row' },
                    h('input', {
                      type: 'checkbox', checked: jvSecondGroups.includes(target.openid),
                      onChange: (event) => setJvSecondGroups(event.target.checked
                        ? [...new Set([...jvSecondGroups, target.openid])]
                        : jvSecondGroups.filter((item) => item !== target.openid)),
                    }),
                    h('span', null, `二次验证生效：${target.name}`)))),
              groupTargets.length === 0
                ? h('p', { className: 'qqf-empty' }, '先添加群聊目标。')
                : h('div', { className: 'qqf-row' },
                  groupTargets.map((target) => h('label', { key: target.id, className: 'qqf-row' },
                    h('input', {
                      type: 'checkbox', checked: jvGroups.includes(target.openid),
                      onChange: (event) => setJvGroups(event.target.checked
                        ? [...new Set([...jvGroups, target.openid])]
                        : jvGroups.filter((item) => item !== target.openid)),
                    }),
                    h('span', null, target.name)))),
              h('button', { className: 'qqf-btn', disabled: busy !== '', onClick: () => void saveJoinVerify() },
                busy === 'join-verify' ? '保存中…' : '保存入群验证设置'),
              h('button', { className: 'qqf-btn qqf-btn--ghost', disabled: busy !== '', onClick: () => void cancelVerifications() },
                busy === 'join-verify-cancel' ? '取消中…' : '取消本次验证'),
              data.joinVerifications && data.joinVerifications.length > 0
                ? h('ul', { className: 'qqf-targets' },
                  data.joinVerifications.map((entry) => h('li', { key: `${entry.groupOpenid}-${entry.memberOpenid}`, className: 'qqf-target' },
                    h('div', { className: 'qqf-target-main' },
                      h('span', { className: 'qqf-target-name' }, memberLabel(entry.name, entry.memberOpenid)),
                      h('span', { className: 'qqf-mono' }, `${entry.groupOpenid} · ${entry.deferred ? '等待禁言结束/下次发言' : `到期 ${new Date(entry.expiresAt).toLocaleTimeString('zh-CN', { hour12: false })}`}`)))))
                : h('p', { className: 'qqf-empty' }, '当前没有待验证的新成员。')),

            h(Card, {
              title: 'OneBot 状态',
              wide: true,
              hint: 'OneBot 自身状态（连接、在线、收发消息统计；群里 @机器人 /状态 也能查，常开不可关闭）。',
            },
              (() => {
                const st = data.oneBotStatus ?? {}
                const tone = st.connected === true ? (st.online === false ? 'warn' : 'on') : undefined
                const label = st.connected !== true
                  ? (st.running === true ? '连接中 / 未连接' : '未启用')
                  : (st.online === true ? (st.good === false ? '在线（good=false）' : '在线') : '已连接 / OneBot 未就绪')
                return h('div', null,
                  h(Badge, { tone }, label),
                  h('pre', { className: 'qqf-mono', style: { whiteSpace: 'pre-wrap', marginTop: '8px' } }, String(st.text ?? '')))
              })()),

            h(Card, {
              title: 'OneBot 成员同步（只读）',
              wide: true,
              hint: '只用来读取群成员昵称，绝不回复任何消息。需要电脑版 QQ 扫码登录 OneBot，并在 OneBot 里开启 OneBot v11 WebSocket（默认 127.0.0.1:3001）。官方入群事件不带昵称，OneBot 按入群时间匹配后补全真实昵称；完整群成员名单（昵称/QQ号/等级）在分群网页「成员管理」里查看。',
            },
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: napcatEnabled === true,
                  onChange: (event) => setNapcatEnabled(event.target.checked),
                }),
                h('span', null, '启用 OneBot 只读同步')),
              h('input', {
                className: 'qqf-input', value: napcatUrl, placeholder: 'ws://127.0.0.1:3001',
                onChange: (event) => setNapcatUrl(event.target.value),
              }),
              h('div', { className: 'qqf-row' },
                h('button', { className: 'qqf-btn', disabled: busy !== '', onClick: () => void saveNapcat() },
                  busy === 'napcat' ? '保存中…' : '保存 OneBot 设置'),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || data.napcat?.connected !== true,
                  onClick: () => void syncNapcatNames(),
                }, busy === 'napcat-sync' ? '同步中…' : '同步成员昵称')),
              h('p', { className: 'qqf-hint' },
                `状态：${data.napcat?.connected === true ? '已连接' : (data.napcat?.running === true ? '连接中/未连接' : '未启用')}`
                + (data.napcat?.loginNickname ? ` · 登录：${data.napcat.loginNickname}` : '')
                + (data.napcat?.levelSync?.running === true ? ` · QQ等级补全中 ${data.napcat.levelSync.done}/${data.napcat.levelSync.total}` : '')
                + (data.napcat?.levelsCached ? ` · 已缓存 ${data.napcat.levelsCached} 个 QQ 等级` : '')
                + (data.napcat?.lastError ? ` · ${data.napcat.lastError}` : '')),
              h('div', { className: 'qqf-row' },
                h('select', {
                  className: 'qqf-select', value: napcatRosterGroup,
                  onChange: (event) => setNapcatRosterGroup(event.target.value),
                },
                  h('option', { value: '' }, '选择群聊…'),
                  groupTargets.map((target) => h('option', { key: target.id, value: target.openid }, target.name))),
                h('button', {
                  className: 'qqf-btn', disabled: napcatRosterBusy || napcatRosterGroup.length === 0 || data.napcat?.connected !== true,
                  onClick: () => void loadNapcatRoster(),
                }, napcatRosterBusy ? '加载中…' : '加载群成员名单'),
                h('button', {
                  className: 'qqf-btn qqf-btn--sm', disabled: napcatRosterBusy || data.napcat?.connected !== true,
                  onClick: () => void recoverNapcat(),
                }, napcatRosterBusy ? '检查中…' : '重新检查/恢复')),
              napcatRoster.length > 0
                ? h('ul', { className: 'qqf-targets' },
                  napcatRoster.slice(0, 200).map((member, index) => h('li', { key: `${member.qq}-${index}`, className: 'qqf-target' },
                    h('div', { className: 'qqf-target-main' },
                      h('span', { className: 'qqf-target-name' }, member.name || `QQ ${member.qq}`),
                      h('span', { className: 'qqf-hint' },
                        `QQ ${member.qq || '未知'} · QQ等级 ${member.qqLevel != null ? `Lv ${member.qqLevel}` : '未知'} · 本群等级 ${member.level == null ? '未知' : `Lv ${member.level}`}`
                        + (member.joinAt ? ` · 入群 ${fmtJoinTime(member.joinAt)}` : ''))))))
                : h('p', { className: 'qqf-empty' }, data.napcat?.connected === true
                  ? '需要看群成员时点「加载群成员名单」（只读，最多 500 人）。'
                  : 'OneBot 未连接。')),

            h(Card, {
              title: '入群检测来源（仅主网页 / 面板可切换）',
              wide: true,
              hint: '新成员入群、退群事件从哪边识别：官方机器人事件，或 OneBot 事件。官方机器人不需要管理员权限就能识别新成员入群，推荐用官方；选了哪边就只用哪边，不会自动切换。分群网页不能改。',
            },
              h('div', { className: 'qqf-row' },
                h('select', {
                  className: 'qqf-select',
                  value: joinDetectSource,
                  onChange: (event) => setJoinDetectSource(event.target.value),
                },
                  h('option', { value: 'official' }, '官方机器人事件'),
                  h('option', { value: 'onebot' }, 'OneBot 事件')),
                h('button', {
                  className: 'qqf-btn',
                  disabled: busy !== '',
                  onClick: () => void saveJoinDetect(),
                }, busy === 'join-detect' ? '保存中…' : '保存入群检测来源')),
              h('p', { className: 'qqf-hint' },
                joinDetectSource === 'official'
                  ? '当前：官方机器人事件（入群验证需要官方 openid，功能最完整）'
                  : '当前：OneBot 事件（只有 QQ 号，能识别入群/退群；新成员拿不到官方 openid，入群验证可能不生效）')),

            h(Card, {
              title: '权限完整性自检',
              wide: true,
              hint: '自动测试本群需要的能力（读群信息、成员资料、成员列表、禁言、入群申请、OneBot 连接）是否可用，并列出缺什么权限。',
            },
              h('div', { className: 'qqf-row' },
                h('select', {
                  className: 'qqf-select',
                  value: permCheckGroup,
                  onChange: (event) => setPermCheckGroup(event.target.value),
                },
                  ...groupTargets.map((target) => h('option', { key: target.openid, value: target.openid }, target.name || target.openid))),
                h('button', {
                  className: 'qqf-btn',
                  disabled: busy !== '' || permCheckGroup.length === 0,
                  onClick: () => void runPermissionCheck(),
                }, busy === 'perm-check' ? '检测中…' : '测试本群权限')),
              permCheckText.length > 0
                ? h('pre', { className: 'qqf-hint', style: { whiteSpace: 'pre-wrap', margin: 0 } }, permCheckText)
                : h('p', { className: 'qqf-empty' }, '选择群后点「测试本群权限」。')),

            h(Card, {
              title: '沉默低等级成员清理',
              wide: true,
              hint: '指定群、指定时间清理长时间未发言且群聊等级低于阈值的成员；群主/管理员/主人/代管不会清理。等级以 OneBot 识别到的「本群等级」为准（每次清理时拉一次群名单，先按 QQ 号、再按入群时间/昵称匹配）；OneBot 也取不到等级时才用本地发言次数估算，并会在日志里注明。',
            },
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: cleanupForm?.enabled === true,
                  onChange: (event) => setCleanupForm({ ...cleanupForm, enabled: event.target.checked }),
                }),
                h('span', null, '启用沉默低等级成员清理')),
              groupTargets.length === 0
                ? h('p', { className: 'qqf-empty' }, '先添加群聊目标。')
                : h('div', { className: 'qqf-row' },
                  groupTargets.map((target) => h('label', { key: target.id, className: 'qqf-row' },
                    h('input', {
                      type: 'checkbox', checked: cleanupForm?.groups?.includes(target.openid) === true,
                      onChange: (event) => setCleanupForm({
                        ...cleanupForm,
                        groups: event.target.checked
                          ? [...new Set([...(cleanupForm?.groups ?? []), target.openid])]
                          : (cleanupForm?.groups ?? []).filter((item) => item !== target.openid),
                      }),
                    }),
                    h('span', null, target.name)))),
              h('div', { className: 'qqf-row' },
                h('label', { className: 'qqf-field' }, h('span', null, '清理时间'),
                  h('input', {
                    className: 'qqf-input', type: 'time', value: cleanupForm?.time ?? '03:00',
                    onChange: (event) => setCleanupForm({ ...cleanupForm, time: event.target.value }),
                  })),
                h('label', { className: 'qqf-field' }, h('span', null, '超过多少天未发言'),
                  h('input', {
                    className: 'qqf-input', type: 'number', min: 1, max: 3650, value: cleanupForm?.days ?? 30,
                    onChange: (event) => setCleanupForm({ ...cleanupForm, days: event.target.value }),
                  })),
                h('label', { className: 'qqf-field' }, h('span', null, '清理等级低于'),
                  h('input', {
                    className: 'qqf-input', type: 'number', min: 0, max: 100, value: cleanupForm?.maxLevel ?? 1,
                    onChange: (event) => setCleanupForm({ ...cleanupForm, maxLevel: event.target.value }),
                  }))),
              h('div', { className: 'qqf-row' },
                h('label', { className: 'qqf-field' }, h('span', null, '清理频率'),
                  h('select', {
                    className: 'qqf-select', value: cleanupForm?.mode ?? 'daily',
                    onChange: (event) => setCleanupForm({ ...cleanupForm, mode: event.target.value }),
                  },
                    h('option', { value: 'daily' }, '每天'),
                    h('option', { value: 'every' }, '每隔几天'),
                    h('option', { value: 'monthly' }, '每月固定日期'))),
                (cleanupForm?.mode ?? 'daily') === 'every'
                  ? h('label', { className: 'qqf-field' }, h('span', null, '隔几天清理一次'),
                    h('input', {
                      className: 'qqf-input', type: 'number', min: 1, max: 365, value: cleanupForm?.everyDays ?? 7,
                      onChange: (event) => setCleanupForm({ ...cleanupForm, everyDays: event.target.value }),
                    }))
                  : null,
                (cleanupForm?.mode ?? 'daily') === 'monthly'
                  ? h('label', { className: 'qqf-field' }, h('span', null, '每月几号清理'),
                    h('input', {
                      className: 'qqf-input', type: 'number', min: 1, max: 31, value: cleanupForm?.monthDay ?? 1,
                      onChange: (event) => setCleanupForm({ ...cleanupForm, monthDay: event.target.value }),
                    }))
                  : null),
              h('div', { className: 'qqf-row' },
                h('button', { className: 'qqf-btn', disabled: busy !== '', onClick: () => void saveCleanup() },
                  busy === 'cleanup' ? '保存中…' : '保存清理设置'),
                h('button', { className: 'qqf-btn qqf-btn--ghost', disabled: busy !== '', onClick: () => void runCleanup() },
                  busy === 'cleanup-run' ? '检查中…' : '立即检查')),
              data.inactiveCleanup?.lastResult
                ? h('pre', { className: 'qqf-mono', style: { whiteSpace: 'pre-wrap' } },
                  (data.inactiveCleanup.lastResult.groups ?? []).map((item) => `${item.name || item.groupOpenid}：清理 ${item.removed}，跳过 ${item.skipped}${item.warning ? `，${item.warning}` : ''}${item.error ? `，错误 ${item.error}` : ''}`).join('\n'))
                : null),

            h(Card, {
              title: '分群网页与权限',
              wide: true,
              hint: '每个群生成独立网页，只操作本群；可设置有效期和「机器人发言」权限。群友打开公网首页、输入这里的 6 位网页密码，会自动跳到对应的分群网页。权限关闭后，分群网页点击发言会提示「你无权限」。主网页不受这里限制。',
            },
              h('div', { className: 'qqf-row' },
                h('select', {
                  className: 'qqf-select qqf-grow', value: gpForm.groupOpenid,
                  onChange: (event) => setGpForm({ ...gpForm, groupOpenid: event.target.value }),
                },
                  h('option', { value: '' }, '选择群聊…'),
                  groupTargets.map((target) => h('option', { key: target.id, value: target.openid }, target.name))),
                h('label', { className: 'qqf-field' }, h('span', null, '网页密码（6位）'),
                  h('input', {
                    className: 'qqf-input', value: gpForm.token, maxLength: 6,
                    placeholder: '留空自动生成',
                    onChange: (event) => setGpForm({ ...gpForm, token: event.target.value }),
                  })),
                h('label', { className: 'qqf-field' }, h('span', null, '有效期至'),
                  h('input', {
                    className: 'qqf-input', type: 'datetime-local', value: gpForm.expiresAt,
                    onChange: (event) => setGpForm({ ...gpForm, expiresAt: event.target.value }),
                  })),
                h('label', { className: 'qqf-row' },
                  h('input', {
                    type: 'checkbox', checked: gpForm.say,
                    onChange: (event) => setGpForm({ ...gpForm, say: event.target.checked }),
                  }),
                  h('span', null, '允许机器人发言')),
                ...['joinApprove', 'memberManage', 'settings'].map((key) => h('label', { key, className: 'qqf-row' },
                  h('input', {
                    type: 'checkbox', checked: gpForm[key] !== false,
                    onChange: (event) => setGpForm({ ...gpForm, [key]: event.target.checked }),
                  }),
                  h('span', null, key === 'joinApprove' ? '入群审批' : key === 'memberManage' ? '成员管理' : '群设置'))),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || gpForm.groupOpenid === '',
                  onClick: () => void saveGroupPage(),
                }, busy === 'group-page' ? '保存中…' : '生成 / 更新')),
              data.groupPages && data.groupPages.length > 0
                ? h('ul', { className: 'qqf-targets' },
                  data.groupPages.map((entry) => {
                    const base = String(data.remote?.publicUrl || '').replace(/\/+$/, '')
                    const url = entry.url || (base.length > 0 ? `${base}/g/${entry.token}` : `/g/${entry.token}`)
                    return h('li', { key: entry.groupOpenid, className: 'qqf-target' },
                      h('div', { className: 'qqf-target-main' },
                        h('span', { className: 'qqf-target-name' }, `${entry.groupName || entry.groupOpenid} · ${entry.permissions?.say ? '可发言' : '只读'}`),
                        h('span', { className: 'qqf-mono' }, entry.expiresAt ? `有效期至 ${new Date(entry.expiresAt).toLocaleString('zh-CN', { hour12: false })}` : '长期有效'),
                        h('span', { className: 'qqf-mono' }, url)),
                      h('div', { className: 'qqf-row' },
                        h('button', { className: 'qqf-btn qqf-btn--sm', disabled: busy !== '', onClick: () => void copyText(url) }, '复制链接'),
                        h('button', {
                          className: 'qqf-btn qqf-btn--sm qqf-btn--ghost', disabled: busy !== '',
                          onClick: () => void saveGroupPage({
                            groupOpenid: entry.groupOpenid,
                            expiresAt: entry.expiresAt ? new Date(entry.expiresAt).toISOString() : '',
                            say: !entry.permissions?.say,
                          }),
                        }, entry.permissions?.say ? '关闭发言' : '开启发言'),
                        h('button', {
                          className: 'qqf-btn qqf-btn--sm qqf-btn--ghost', disabled: busy !== '',
                          onClick: () => {
                            const next = window.prompt('输入新的 6 位网页密码（字母或数字）', entry.token)
                            if (next === null) return
                            void saveGroupPage({
                              groupOpenid: entry.groupOpenid,
                              expiresAt: entry.expiresAt ? new Date(entry.expiresAt).toISOString() : '',
                              token: next.trim(),
                              say: entry.permissions?.say !== false,
                              joinApprove: entry.permissions?.joinApprove !== false,
                              memberManage: entry.permissions?.memberManage !== false,
                              settings: entry.permissions?.settings !== false,
                            })
                          },
                        }, '改密码'),
                        h('button', {
                          className: 'qqf-btn qqf-btn--sm qqf-btn--danger', disabled: busy !== '',
                          onClick: () => void removeGroupPage(entry),
                        }, '删除')))
                  }))
                : h('p', { className: 'qqf-empty' }, '还没有分群网页。')),

            h(Card, {
              title: '今日运势',
              wide: true,
              hint: '群成员直接发送「今日运势」（无需 @机器人），每天一次，随机运势 + 二次元图片，0 点刷新；数据保存在本地。群聊不选表示全部群。',
            },
              h('label', { className: 'qqf-row' },
                h('input', {
                  type: 'checkbox', checked: fortuneForm?.enabled === true,
                  onChange: (event) => setFortuneForm({ ...fortuneForm, enabled: event.target.checked }),
                }),
                h('span', null, '启用今日运势')),
              groupTargets.length === 0
                ? h('p', { className: 'qqf-empty' }, '先添加群聊目标。')
                : h('div', { className: 'qqf-row' },
                  groupTargets.map((target) => h('label', { key: target.id, className: 'qqf-row' },
                    h('input', {
                      type: 'checkbox', checked: fortuneForm?.groups?.includes(target.openid) === true,
                      onChange: (event) => setFortuneForm({
                        ...fortuneForm,
                        groups: event.target.checked
                          ? [...new Set([...(fortuneForm?.groups ?? []), target.openid])]
                          : (fortuneForm?.groups ?? []).filter((item) => item !== target.openid),
                      }),
                    }),
                    h('span', null, target.name)))),
              h('button', { className: 'qqf-btn', disabled: busy !== '', onClick: () => void saveFortune() },
                busy === 'fortune' ? '保存中…' : '保存今日运势设置'),
              data.fortunes && data.fortunes.length > 0
                ? h('ul', { className: 'qqf-targets' },
                  data.fortunes.slice(0, 20).map((entry) => h('li', { key: `${entry.groupOpenid}-${entry.memberOpenid}`, className: 'qqf-target' },
                    h('div', { className: 'qqf-target-main' },
                      h('span', { className: 'qqf-target-name' }, `${memberLabel(entry.name, entry.memberOpenid)} · ${entry.date || ''}`),
                      h('span', { className: 'qqf-mono' }, `${groupTargets.find((target) => target.openid === entry.groupOpenid)?.name || entry.groupOpenid}${entry.imagePath ? ' · 含图片' : ''}`),
                      entry.fortune ? h('span', { className: 'qqf-mono' }, `今日运势：${entry.fortune}`) : null))))
                : h('p', { className: 'qqf-empty' }, '还没有今日运势记录。')),

            h(Card, {
              title: '群功能开关',
              wide: true,
              hint: '新进群默认全部功能关闭（「获取信息」「群管理」始终开启，不可关闭，也不在这里显示）。勾选并保存即开启：这里直接生效；分群网页里的开启会提交申请，管理员同意后生效。',
            },
              h('div', { className: 'qqf-row' },
                h('select', {
                  className: 'qqf-select qqf-grow', value: gbGroup,
                  onChange: (event) => selectFeatureGroup(event.target.value),
                },
                  h('option', { value: '' }, '选择群聊…'),
                  groupTargets.map((target) => h('option', { key: target.id, value: target.openid }, target.name)))),
              h('p', { className: 'qqf-hint' }, '常开（不进开关列表、不可关闭）：获取信息（@某人 获取信息）、群管理（群信息 / 禁言 / 解禁 / 踢人 / 代管 / 引用消息后 @机器人 发「撤回」）。'),
              gbGroup === ''
                ? h('p', { className: 'qqf-empty' }, '先选一个群聊，再勾选要开启的功能。')
                : h('div', { className: 'qqf-row' },
                  Object.keys(QQ_FEATURE_LABELS).map((key) => h('label', { key, className: 'qqf-row' },
                    h('input', {
                      type: 'checkbox', checked: gbEnabled.includes(key),
                      onChange: (event) => setGbEnabled((current) => event.target.checked
                        ? [...new Set([...current, key])]
                        : current.filter((item) => item !== key)),
                    }),
                    h('span', null, QQ_FEATURE_LABELS[key])))),
              h('div', { className: 'qqf-row' },
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '' || gbGroup === '',
                  onClick: () => void saveGroupFeatures(),
                }, busy === 'group-features' ? '保存中…' : '保存该群功能'),
                h('button', {
                  className: 'qqf-btn qqf-btn--danger', disabled: busy !== '' || gbGroup === '',
                  onClick: () => void saveGroupFeatures([]),
                }, '关闭该群全部功能')),
              data.groupFeatureStates && data.groupFeatureStates.length > 0
                ? h('ul', { className: 'qqf-targets' },
                  data.groupFeatureStates.map((entry) => {
                    const enabledLabels = (entry.enabled || []).map((key) => QQ_FEATURE_LABELS[key] || key)
                    const summary = enabledLabels.length > 0 ? `已开启：${enabledLabels.join('、')}` : '全部功能关闭（获取信息 / 群管理可用）'
                    return h('li', { key: entry.groupOpenid, className: 'qqf-target' },
                      h('div', { className: 'qqf-target-main' },
                        h('span', { className: 'qqf-target-name' }, entry.groupName || entry.groupOpenid),
                        h('span', { className: 'qqf-hint' }, summary),
                        entry.pageUrl ? h('span', { className: 'qqf-mono' }, entry.pageUrl) : null),
                      h('div', { className: 'qqf-row' },
                        h('button', {
                          className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                          onClick: () => void createGroupLink(entry.groupOpenid),
                        }, entry.pageUrl ? '重新创建链接' : '创建链接'),
                        entry.pageUrl
                          ? h('button', {
                            className: 'qqf-btn qqf-btn--sm', disabled: busy !== '',
                            onClick: () => void copyGroupLink(entry.pageUrl),
                          }, '复制链接')
                          : null))
                  }))
                : h('p', { className: 'qqf-empty' }, '还没有群聊目标。')),

            h(Card, {
              title: 'DeepSeek 试聊',
              hint: '不经过 QQ，直接在网页里试人设和回复效果。',
            },
              h('div', { className: 'qqf-chat' },
                chat.length === 0
                  ? h('span', { className: 'qqf-chat-empty' }, '问它一句，看看现在的人设效果。')
                  : chat.map((message, index) => h('div', {
                    key: index,
                    className: `qqf-msg qqf-msg--${message.role === 'user' ? 'user' : 'assistant'}`,
                  }, message.text))),
              h('div', { className: 'qqf-row' },
                h('input', {
                  className: 'qqf-input qqf-grow', value: chatInput, placeholder: '例如：帮我写条周五下午的摸鱼通知',
                  onChange: (event) => setChatInput(event.target.value),
                  onKeyDown: (event) => {
                    if (event.key !== 'Enter') return
                    if (event.nativeEvent?.isComposing === true) return
                    event.preventDefault()
                    if (busy === '') void sendChat()
                  },
                }),
                h('button', {
                  className: 'qqf-btn qqf-btn--primary', disabled: busy !== '' || chatInput.trim() === '',
                  onClick: () => void sendChat(),
                }, busy === 'chat' ? '思考中…' : '发送')),

            h(Card, {
              title: 'QQ 对话记录',
              wide: true,
              hint: `群聊/私聊的问答会同步写进工作区文件：${data.replyLogPath || ''}`,
            },
              h('div', { className: 'qqf-row' },
                h('input', {
                  className: 'qqf-input qqf-grow', value: replyLogFile ?? '',
                  placeholder: '日志文件（相对当前工作区，或绝对路径）',
                  onChange: (event) => setReplyLogFile(event.target.value),
                }),
                h('button', {
                  className: 'qqf-btn', disabled: busy !== '',
                  onClick: () => void saveReplyLogFile(),
                }, busy === 'reply-log' ? '保存中…' : '保存路径')),
              data.chatLog && data.chatLog.length > 0
                ? h('ul', { className: 'qqf-qa-list' },
                  data.chatLog.slice(0, 20).map((entry, index) => h('li', { key: `${entry.at}-${index}`, className: 'qqf-qa-item' },
                    h('div', { className: 'qqf-qa-main' },
                      h('div', { className: 'qqf-qa-q' }, `问：${entry.question || '（空）'}`),
                      h('div', { className: 'qqf-qa-a' }, `答：${entry.answer}`),
                      h('div', { className: 'qqf-mono' },
                        `${entry.atLabel || ''} · ${entry.askerName || entry.asker || ''} · ${entry.source}`)))))
                : h('p', { className: 'qqf-empty' }, '还没有对话记录。')),

            h(Card, {
              title: '发送记录',
              wide: true,
              hint: `最近 ${data.log.length} 条；日志同时保存在 ${data.dataDir}。`,
            },
              data.log.length === 0
                ? h('p', { className: 'qqf-empty' }, '还没有发送记录。')
                : h('div', { className: 'qqf-log-wrap' },
                  h('table', { className: 'qqf-log' },
                    h('thead', null, h('tr', null,
                      h('th', null, '时间'), h('th', null, '来源'), h('th', null, '目标'), h('th', null, '内容'), h('th', null, '结果'))),
                    h('tbody', null,
                      data.log.map((entry, index) => h('tr', { key: `${entry.at}-${index}` },
                        h('td', { className: 'qqf-mono' }, entry.atLabel),
                        h('td', null, entry.kind === 'auto' ? '自动' : entry.kind === 'tool' ? '工具' : entry.kind === 'generated' ? 'DeepSeek' : '手动'),
                        h('td', null, `${entry.name}（${entry.scope === 'group' ? '群' : '私聊'}）`),
                        h('td', { className: 'qqf-log-text' }, entry.text),
                        h('td', { className: entry.ok ? 'qqf-ok' : 'qqf-fail' }, entry.ok ? '成功' : entry.error || '失败'))))))))
          )))
    }

    function Page() {
      return h(Panel)
    }

    function OpenAction({ subject, packageName, onOpen }) {
      if (subject?.kind !== 'bundle' && subject?.kind !== 'row') return null
      if (subject.pkg?.name !== PACKAGE_NAME) return null
      if (subject.kind === 'row' && subject.row?.moduleName !== PACKAGE_NAME) return null
      return h('button', { type: 'button', className: 'qqf-btn', onClick: onOpen }, '打开面板')
    }

    function SidebarIcon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.36A1 1 0 0 1 4 18.57V5.5Z',
          stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round',
        }),
        h('path', { d: 'M8 8.5h8M8 12h5', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' }))
    }

    function installStyles() {
      if (typeof document === 'undefined' || document.getElementById(STYLE_ID) !== null) return null
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS
      document.head.appendChild(style)
      return () => { style.remove() }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const disposers = []
        const styleDispose = installStyles()
        if (styleDispose !== null) disposers.push(styleDispose)
        const slots = ctx.slots
        if (slots !== undefined) {
          disposers.push(slots.inject('settings.section', () => slots.register({
            name: 'settings.section',
            id: 'qq-free',
            order: 8,
            label: 'QQ 自由发言',
          }, Panel)))
        }
        const ctxInject = ctx.inject
        if (typeof ctxInject === 'function') {
          ctxInject.call(ctx, ['layout'], (pageCtx) => {
            const pageSlots = pageCtx.slots
            const layout = pageCtx.layout
            if (pageSlots === undefined || layout === undefined) return undefined
            const stopMain = pageSlots.inject('main', () => pageSlots.register({
              name: 'main',
              key: MAIN_PANEL_ID,
            }, Page))
            const stopSidebar = pageSlots.inject('sidebar.panellist', () => pageSlots.register({
              name: 'sidebar.panellist',
              id: MAIN_PANEL_ID,
              order: 11,
              label: 'QQ 自由发言',
            }, SidebarIcon))
            const stopActions = pageSlots.inject('plugins.detail.actions', () => pageSlots.register({
              name: 'plugins.detail.actions',
              id: 'qq-free-open',
              order: 21,
              inject: () => ({ packageName: PACKAGE_NAME, onOpen: () => layout.selectPanel(MAIN_PANEL_ID) }),
            }, OpenAction))
            return () => { stopMain(); stopSidebar(); stopActions() }
          })
        }
        ctx.effect(() => () => {
          for (const dispose of disposers.reverse()) dispose()
        }, 'qq-free.client')
      },
    }
  },
})
