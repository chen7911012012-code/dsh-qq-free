/**
 * QQ 官方机器人「自由发言」——Host 半边。
 *
 * 能力：
 * - 通过 QQ 开放平台 OpenAPI v2 主动发送群聊 / 私聊消息（无需被 @，即「自由发言」）；
 * - 用 DSH 的 llm 服务（默认 DeepSeek 账号路由）生成发言内容、网页试聊；
 * - 定时自动开口（间隔、主题、人设、静默时段、每日配额）；
 * - 注册 `qq_free_say` 工具，让任意 DSH 会话里的智能体都能让机器人在 QQ 说话；
 * - 把状态、目标、发送、日志暴露成同源 HTTP 路由，供 client.js 的网页面板使用。
 *
 * 只使用 node 内置模块，不引入任何 npm 依赖：插件以链接目录方式安装时，
 * 裸包导入在宿主里解析不到，所有 DSH 服务都通过 ctx.get() 取得。
 *
 * @module @local/dsh-qq-free
 */

import { createHash, randomInt } from 'node:crypto'
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { homedir, networkInterfaces, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { avatarMarkdown, createChatChannel } from './channel.js'
import { createNapCatClient, qqAvatarUrl } from './napcat.js'
import { createRemoteServer } from './remote.js'
import { createCloudSync } from './cloud.js'
import { createGitHubSync } from './github.js'
import { createGitHubStar, extractUsername, parseRepo } from './github-star.js'
import { createJoinWhitelist } from './join-whitelist.js'
import { createTunnel } from './tunnel.js'
import { imageDisplaySize, pickCheckinImage } from './checkin-image.js'
import { deleteMarkdownImage, listMarkdownImages, uploadMarkdownImage } from './media-library.js'
import { detectTailscaleBaseUrl, ensureTailscaleFunnel, findTailscaleBinary, joinBaseUrl, normalizeBaseUrl } from './public-url.js'
import { createOneBotLogin } from './onebot-login.js'
import { renderVerificationImage } from './verification-image.js'
import { createWebhookHandler } from './webhook.js'

export const name = 'qq-free'

/**
 * 数据目录：优先环境变量 QQ_FREE_DATA_DIR；Windows 上有 D 盘时固定放 D:\dsh-qq-free；
 * 否则退回 profile 目录 / ~/.dsh（旧行为）。
 */
function resolveDataDir() {
  const custom = process.env.QQ_FREE_DATA_DIR
  if (typeof custom === 'string' && custom.trim().length > 0) return resolve(custom.trim())
  if (process.platform === 'win32' && existsSync('D:\\')) return 'D:\\dsh-qq-free'
  const profileDir = process.env.DSH_PROFILE_DIR
  if (typeof profileDir === 'string' && profileDir.trim().length > 0) {
    return join(profileDir.trim(), '.qq-free')
  }
  const dshHome = process.env.DSH_HOME
  if (typeof dshHome === 'string' && dshHome.trim().length > 0) {
    return join(dshHome.trim(), 'qq-free')
  }
  return join(homedir(), '.dsh', 'qq-free')
}

const DATA_DIR = resolveDataDir()
/** 所有日志统一落一份到这里，供独立日志窗口实时查看（不依赖 DSH 控制台）。 */
const LOG_DIR = join(DATA_DIR, 'logs')
const ALL_LOG_FILE = join(LOG_DIR, 'qq-free.log')
const LOG_WINDOW_SCRIPT = join(LOG_DIR, 'show-log-window.ps1')
const LOG_WINDOW_PID = join(LOG_DIR, 'show-log-window.pid')

function logText(value) {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.stack || value.message
  try { return JSON.stringify(value) } catch { return String(value) }
}

/** 写一行到统一日志文件；写失败不影响主流程。 */
function writeAllLog(level, text) {
  try {
    mkdirSync(LOG_DIR, { recursive: true })
    appendFileSync(ALL_LOG_FILE, `${new Date().toISOString()} [${level}] ${text}\n`, 'utf8')
  } catch {
    // 日志窗口是辅助能力，写失败不能影响机器人
  }
}

/**
 * 启动一个独立的日志窗口进程（Windows）。
 * 窗口只负责 tail 统一日志文件，关掉它不影响机器人；插件重启时会自动补开。
 */
function ensureLogWindow() {
  if (process.platform !== 'win32') return
  // 测试（数据目录在临时目录）和显式关闭时不弹窗
  if (process.env.QQ_FREE_NO_LOG_WINDOW === '1') return
  try {
    if (resolve(DATA_DIR).toLowerCase().startsWith(resolve(tmpdir()).toLowerCase())) return
  } catch { /* 路径比较失败就继续 */ }
  try {
    const pid = Number(String(readFileSync(LOG_WINDOW_PID, 'utf8')).trim())
    if (Number.isFinite(pid) && pid > 1) {
      try { process.kill(pid, 0); return } catch { /* 旧窗口已关闭，继续重开 */ }
    }
  } catch { /* 还没有 PID 文件 */ }
  try {
    const script = [
      "param([string]$LogFile = '', [string]$PidFile = '')",
      "try { $Host.UI.RawUI.WindowTitle = 'QQ群管机器人 - 实时日志' } catch {}",
      'try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}',
      'if ($PidFile) { try { $PID | Out-File -FilePath $PidFile -Encoding ascii -Force } catch {} }',
      "Write-Host ('日志文件：' + $LogFile + '（关掉本窗口不影响机器人）') -ForegroundColor Cyan",
      "while (-not (Test-Path -LiteralPath $LogFile)) { Write-Host '等待日志文件创建…'; Start-Sleep -Milliseconds 800 }",
      'Get-Content -LiteralPath $LogFile -Tail 200 -Encoding UTF8 | ForEach-Object { Write-Host $_ }',
      'Get-Content -LiteralPath $LogFile -Tail 0 -Wait -Encoding UTF8 | ForEach-Object { Write-Host $_ }',
    ].join('\n')
    // Windows PowerShell 5.1 读 .ps1 需要 BOM，否则中文会按 ANSI 解码导致脚本语法错误
    writeFileSync(LOG_WINDOW_SCRIPT, `\uFEFF${script}`, 'utf8')
    const child = spawn('cmd.exe', [
      '/c', 'start', '', 'powershell.exe', '-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', LOG_WINDOW_SCRIPT, '-LogFile', ALL_LOG_FILE, '-PidFile', LOG_WINDOW_PID,
    ], { detached: true, stdio: 'ignore', windowsHide: false })
    child.unref()
  } catch {
    // 弹窗失败不影响机器人
  }
}

/** 旧版本可能用过的数据目录（一次性迁移到 D 盘 / 自定义目录时用）。 */
function legacyDataDirs() {
  const list = []
  const profileDir = process.env.DSH_PROFILE_DIR
  if (typeof profileDir === 'string' && profileDir.trim().length > 0) list.push(join(profileDir.trim(), '.qq-free'))
  const dshHome = process.env.DSH_HOME
  if (typeof dshHome === 'string' && dshHome.trim().length > 0) list.push(join(dshHome.trim(), 'qq-free'))
  list.push(join(homedir(), '.dsh', 'qq-free'))
  return [...new Set(list.map((dir) => resolve(dir)))]
}

function fileMtime(file) {
  try { return statSync(file).mtimeMs } catch { return 0 }
}

/** 把 JSON 里记录的旧数据目录路径改成新目录，避免迁移后图片/文件找不到。 */
function rewriteDataDirPaths(file, fromDir, toDir) {
  try {
    if (!existsSync(file)) return
    const raw = readFileSync(file, 'utf8')
    const escapedFrom = JSON.stringify(fromDir).slice(1, -1)
    const escapedTo = JSON.stringify(toDir).slice(1, -1)
    let next = raw.split(escapedFrom).join(escapedTo)
    next = next.split(fromDir).join(toDir)
    next = next.split(fromDir.replace(/\\/g, '/')).join(toDir.replace(/\\/g, '/'))
    if (next !== raw) writeFileSync(file, next, 'utf8')
  } catch {
    // 路径重写失败不影响启动，最多是历史图片路径打不开
  }
}

/**
 * 一次性迁移：把旧目录（~/.dsh/qq-free 等）的数据复制到新目录（D 盘）。
 *
 * 只复制配置、状态和图片目录，不复制 backups / cloudflared.exe 这些大块头，
 * 避免插件启动时同步拷贝几百 MB 把加载卡住；迁移完成后写标记文件，
 * 之后启动不再重复迁移（旧目录保留作备份）。
 */
function migrateLegacyDataDir() {
  const marker = join(DATA_DIR, '.migrated-from-legacy')
  const targetState = join(DATA_DIR, 'state.json')
  const targetConfig = join(DATA_DIR, 'config.json')
  if (existsSync(marker) && (existsSync(targetState) || existsSync(targetConfig))) return
  let best = null
  for (const dir of legacyDataDirs()) {
    if (resolve(dir) === resolve(DATA_DIR)) continue
    const stateFile = join(dir, 'state.json')
    const configFile = join(dir, 'config.json')
    if (!existsSync(stateFile) && !existsSync(configFile)) continue
    const mtime = Math.max(fileMtime(stateFile), fileMtime(configFile))
    if (best === null || mtime > best.mtime) best = { dir, mtime }
  }
  if (best === null) return
  const targetHasData = existsSync(targetState) || existsSync(targetConfig)
  const targetMtime = Math.max(fileMtime(targetState), fileMtime(targetConfig))
  if (targetHasData && best.mtime <= targetMtime) {
    try { writeFileSync(marker, new Date().toISOString(), 'utf8') } catch { /* ignore */ }
    return
  }
  try {
    mkdirSync(DATA_DIR, { recursive: true })
    // 核心文件每次迁移都覆盖（旧目录更新时补最新状态）
    for (const name of ['config.json', 'state.json', 'qa.json']) {
      const src = join(best.dir, name)
      if (existsSync(src)) cpSync(src, join(DATA_DIR, name), { force: true })
    }
    // 图片/素材目录：目标没有才复制，避免覆盖新目录里已有的内容
    for (const name of ['checkin', 'fortune', 'verifications', 'checkin-pool', 'updates']) {
      const src = join(best.dir, name)
      if (existsSync(src) && !existsSync(join(DATA_DIR, name))) {
        cpSync(src, join(DATA_DIR, name), { recursive: true, force: true })
      }
    }
    rewriteDataDirPaths(targetState, best.dir, DATA_DIR)
    rewriteDataDirPaths(targetConfig, best.dir, DATA_DIR)
    writeFileSync(marker, `${new Date().toISOString()} ${best.dir}`, 'utf8')
  } catch {
    // 复制失败时保持旧目录可用；下次启动再试
  }
}

// 只有使用默认数据目录时才自动迁移；显式设置 QQ_FREE_DATA_DIR（测试 / 自定义目录）时不动旧数据。
if (typeof process.env.QQ_FREE_DATA_DIR !== 'string' || process.env.QQ_FREE_DATA_DIR.trim().length === 0) {
  migrateLegacyDataDir()
}
const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
const PACKAGE_VERSION = (() => {
  try {
    return String(JSON.parse(readFileSync(join(PLUGIN_DIR, 'package.json'), 'utf8')).version || '')
  } catch {
    return ''
  }
})()
const CONFIG_FILE = join(DATA_DIR, 'config.json')
const STATE_FILE = join(DATA_DIR, 'state.json')
const QA_FILE = join(DATA_DIR, 'qa.json')
/** 签到精选池：人挑过的图放这里，签到优先从这里抽（池空才走网络图源）。 */
const CHECKIN_POOL_DIR = join(DATA_DIR, 'checkin-pool')
/** 插件自带的精选池（随插件发布）：数据目录没有池子时用它。 */
const BUNDLED_CHECKIN_POOL_DIR = join(PLUGIN_DIR, 'assets', 'checkin-pool')

// 启动验证：每次插件启动都联网核对「是不是最新版 / 是不是原版」
const UPDATE_REPO = 'chen7911012012-code/dsh-qq-free'
const STARTUP_CHECK_TIMEOUT_MS = 6000

function parseVersionParts(value) {
  return String(value ?? '').replace(/^v/i, '').split(/[.\-+]/).map((part) => Number(part) || 0)
}
function compareVersion(a, b) {
  const left = parseVersionParts(a)
  const right = parseVersionParts(b)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] || 0) - (right[index] || 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}
/** 本地文件身份校验：包名/作者/署名文件都得是原作者的。 */
function verifyLocalIdentity() {
  const readIfExists = (file) => {
    try {
      return readFileSync(join(PLUGIN_DIR, file), 'utf8')
    } catch {
      return ''
    }
  }
  let pkg = {}
  try {
    pkg = JSON.parse(readIfExists('package.json') || '{}')
  } catch {
    pkg = {}
  }
  const name = String(pkg.name ?? '')
  const authorText = typeof pkg.author === 'string' ? pkg.author : String(pkg.author?.name ?? '')
  const notice = readIfExists('NOTICE.md')
  const authors = readIfExists('AUTHORS.md')
  const license = readIfExists('LICENSE')
  const hasName = name === '@local/dsh-qq-free' || name === 'dsh-qq-free'
  const hasAuthor = authorText.includes('都有文明每天')
  const hasNotice = notice.includes('都有文明每天') && notice.includes('3645411938@qq.com')
  const hasAuthors = authors.includes('都有文明每天')
  return { ok: hasName && hasAuthor && hasNotice && hasAuthors && license.length > 0, name, authorText }
}

/** 取线上最新版本：GitHub Release 优先，失败再问 npm。 */
async function fetchLatestVersion() {
  try {
    const response = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, {
      headers: { 'user-agent': 'dsh-qq-free-startup-check', accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(STARTUP_CHECK_TIMEOUT_MS),
    })
    if (response.ok) {
      const body = await response.json()
      const tag = String(body?.tag_name ?? '').trim()
      if (tag.length > 0) return tag.replace(/^v/i, '')
    }
  } catch {
    // 换 npm 再试
  }
  try {
    const response = await fetch('https://registry.npmjs.org/dsh-qq-free/latest', {
      signal: AbortSignal.timeout(STARTUP_CHECK_TIMEOUT_MS),
    })
    if (response.ok) {
      const body = await response.json()
      if (typeof body?.version === 'string') return body.version
    }
  } catch {
    // 网络不可用
  }
  return ''
}

const MAX_LOG = 200
const MAX_TEXT = 1500

/**
 * 把超长文本切成若干段（每段不超过 size），用于「超过平台限制自动分段发送」。
 * 切分优先级：换行 > 句号/问号/感叹号 > 空格 > 硬切，尽量不把一句话劈开。
 */
function splitLongText(text, size = MAX_TEXT) {
  const value = String(text ?? '')
  if (value.length <= size) return value.length > 0 ? [value] : []
  const chunks = []
  let rest = value
  while (rest.length > size) {
    const window = rest.slice(0, size)
    let cut = -1
    // 1) 最近的换行
    const newline = window.lastIndexOf('\n')
    if (newline > size * 0.5) cut = newline + 1
    // 2) 句末标点
    if (cut < 0) {
      const m = /[。！？!?；;…](?=[^。！？!?；;…]*$)/.exec(window)
      if (m && m.index > size * 0.5) cut = m.index + m[0].length
    }
    // 3) 空格
    if (cut < 0) {
      const space = window.lastIndexOf(' ')
      if (space > size * 0.6) cut = space + 1
    }
    // 4) 硬切
    if (cut <= 0) cut = size
    chunks.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest.length > 0) chunks.push(rest)
  return chunks.filter((chunk) => chunk.length > 0)
}

const DEFAULT_PERSONA = '你是一个真实、幽默、热心的 QQ 群友，说话简短自然，像在群里随手聊天，不用 Markdown，不列出条目。'

const DEFAULT_CONFIG = {
  appId: '',
  appSecret: '',
  apiBase: 'https://api.sgroup.qq.com',
  provider: 'deepseek-account',
  model: 'deepseek-flash',
  persona: '',
  defaultTarget: '',
  dailyLimit: 4,
  quietHoursStart: '23:00',
  quietHoursEnd: '08:00',
  autoEnabled: false,
  autoTarget: '',
  autoIntervalMinutes: 120,
  autoTopics: '',
  // 自主发言配图：留空 = 只发文字；填了就把图和文字合成一条发
  autoImageUrl: '',
  qaThreshold: 0.45,
  chatEnabled: false,
  chatPersona: '',
  chatAgentPersona: '',
  welcomeEnabled: false,
  welcomeText: '欢迎新成员加入本群！🎉',
  welcomeGroups: [],
  joinNoticeEnabled: true,
  joinNoticeAvatar: true,
  replyLogFile: 'qq-replies.md',
  chatUseQa: true,
  // 问答库触发方式：keyword=只认关键词（必须整句就是关键词或问题原文，不混在闲聊里）
  //               at=只认 @机器人 时提问；both=两者都认
  qaTriggerMode: 'both',
  webEnabled: false,
  webPort: 8788,
  webToken: '',
  moderationEnabled: true,
  moderationGroups: [],
  bannedWords: [],
  moderationMuteMinutes: 10,
  // 违规第几次禁言 / 第几次踢出；0 表示该处罚不启用
  moderationMuteAfter: 2,
  moderationKickAfter: 3,
  // 「自动撤回违规内容」里，规则词库没命中时再用模型判断一次（广告/引流/色情很难靠词穷举）
  contentFilterAi: true,
  cloudEnabled: false,
  cloudUrl: '',
  cloudUser: '',
  cloudPass: '',
  cloudAuto: true,
  githubEnabled: false,
  githubOwner: 'chen7911012012-code',
  githubRepo: 'dsh-qq-free',
  githubToken: '',
  githubAuto: true,
  creatorMode: false,
  ownerOpenid: '',
  joinVerifyEnabled: false,
  joinVerifyGroups: [],
  // 允许进行多次验证：验证失败/超时后，成员再点旧验证按钮或发旧验证码会重新发验证码，
  // 可以反复进行多次；每次失败都按本群「验证失败处理」执行（不再固定第二次失败踢出）
  joinVerifySecondEnabled: false,
  joinVerifySecondGroups: [],
  // 入群验证方式：code=群里 @ 机器人回复图片里的 6 位数字（原有）；button=点击消息里的数字按钮（新）
  joinVerifyMethod: 'code',
  // 新人入群后是否先禁言：none=不禁言（原有）；mute30d=直接禁言 30 天，验证通过自动解禁
  joinVerifyMuteOnJoin: 'none',
  // 入群验证失败怎么处理：kick=踢出本群（默认），mute=禁言自定义时长
  joinVerifyFailAction: 'kick',
  joinVerifyMuteMinutes: 60,
  // GitHub star 入群审核的提示文案（每群的项目链接在 state.joinStarRules 里）
  joinStarTextNeedUsername: '请填写 GitHub username 后再申请入群（在入群申请的问题里填你的 GitHub 用户名，例如 octocat）。',
  joinStarTextUserMissing: '没有在 GitHub 上找到用户 {user}，请确认用户名是否正确后重新申请。',
  joinStarTextNeedStar: '请先给项目点 star：{repo} ，点完后再申请一次入群。',
  // 名单链接自动同意入群：每个群一份 { enabled, url, outside }，链接里的 QQ 号会随时更新。
  // 名单里的申请人直接同意；名单外怎么处理由 outside 决定：ignore=不管（默认，转人工）/ reject=自动拒绝。
  joinWhitelistIntervalMinutes: 5,
  fortuneEnabled: true,
  fortuneGroups: [],
  fortuneImageEnabled: true,
  inactiveCleanupEnabled: false,
  inactiveCleanupGroups: [],
  inactiveCleanupTime: '03:00',
  inactiveCleanupDays: 30,
  inactiveCleanupMaxLevel: 1,
  // 清理排期：daily=每天；every=每隔 N 天；monthly=每月几号
  inactiveCleanupMode: 'daily',
  inactiveCleanupEveryDays: 7,
  inactiveCleanupMonthDay: 1,
  tunnelEnabled: false,
  tunnelBin: '',
  // OneBot 只读同步：只用来读群成员昵称，不回复任何消息（OneBot 通过 LLBot 登录 QQ）
  napcatSyncEnabled: false,
  napcatWsUrl: 'ws://127.0.0.1:3001',
  // OneBot 自身状态（get_status/get_version_info）的后台刷新间隔（秒，60~3600）。
  // 默认 5 分钟：之前每分钟查一次，LLBot 日志里每分钟三条「收到正向 Websocket 消息」。
  napcatStatusRefreshSeconds: 300,
  // 入群检测来源：official=官方机器人事件（默认），onebot=OneBot 事件；只能在主网页/面板里手动切换
  joinDetectSource: 'official',
  // 私聊（c2c）：默认只开启闲聊；关闭后私信机器人不回复任何内容
  privateChatEnabled: true,
  // 新发现的群默认关闭全部功能（获取信息恒开）；老版本默认关闭该策略，保持原有行为
  defaultBlockNewGroups: false,
  // 机器人被人拉进新群时，先主动发一条「请联系主人开启功能」，让群主知道要授权
  joinBannerEnabled: true,
  joinBannerText: '请加主人3645411938开启功能',
  // 固定的公网基础地址（如 https://xxx.tail1234.ts.net），留空自动识别 Tailscale Funnel
  publicBaseUrl: '',
}

const EDITABLE_KEYS = new Set(Object.keys(DEFAULT_CONFIG))

function remoteUrls(port, token) {
  const suffix = token ? `?token=${encodeURIComponent(token)}` : ''
  const urls = [`http://127.0.0.1:${port}/${suffix}`]
  try {
    for (const entries of Object.values(networkInterfaces())) {
      for (const entry of entries ?? []) {
        if (entry.family === 'IPv4' && entry.internal === false) {
          urls.push(`http://${entry.address}:${port}/${suffix}`)
        }
      }
    }
  } catch {
    // ignore
  }
  return urls
}

/** 局域网优先的本地访问地址（用于没有公网地址时的兜底）。 */
function lanBaseUrl(port) {
  const urls = remoteUrls(port, '')
  const preferred = urls.find((url) => !url.includes('127.0.0.1')) ?? urls[0] ?? ''
  return preferred.replace(/\/+$/, '')
}

/** 违禁词归一化：去掉空格/零宽字符、全角转半角、英文统一小写后去重，避免 lz/LZ、坏 词/坏词 这类重复。 */
function normalizeBannedWords(list) {
  const seen = new Set()
  const words = []
  for (const item of Array.isArray(list) ? list : []) {
    const raw = String(item ?? '')
      .normalize('NFKC')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, '')
      .trim()
    if (raw.length === 0) continue
    const key = raw.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    words.push(raw.slice(0, 100))
    if (words.length >= 500) break
  }
  return words
}

/** 只挑出已知键，并做最基本的类型收敛。 */
function pickConfig(input) {
  const out = {}
  if (input === null || typeof input !== 'object') return out
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (!(key in input)) continue
    const value = input[key]
    if (value === undefined || value === null) continue
    if (key === 'dailyLimit' || key === 'autoIntervalMinutes') {
      const n = Number(value)
      if (!Number.isFinite(n)) continue
      if (key === 'autoIntervalMinutes') {
        out[key] = Math.max(5, Math.min(10080, Math.round(n)))
      } else {
        out[key] = Math.max(0, Math.min(200, Math.round(n)))
      }
    } else if (key === 'qaThreshold') {
      const n = Number(value)
      if (!Number.isFinite(n)) continue
      out[key] = Math.max(0, Math.min(1, n))
    } else if (key === 'autoEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'chatEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'welcomeEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'joinNoticeEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'joinNoticeAvatar') {
      out[key] = value === true || value === 'true'
    } else if (key === 'qaTriggerMode') {
      out[key] = ['keyword', 'at', 'both'].includes(String(value)) ? String(value) : 'both'
    } else if (key === 'chatUseQa') {
      out[key] = value === true || value === 'true'
    } else if (key === 'webEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'napcatSyncEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'defaultBlockNewGroups') {
      out[key] = value === true || value === 'true'
    } else if (key === 'joinBannerEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'joinBannerText') {
      const text = String(value ?? '').trim().slice(0, 200)
      if (text.length === 0) continue
      out[key] = text
    } else if (key === 'napcatStatusRefreshSeconds') {
      const n = Number(value)
      if (!Number.isFinite(n)) continue
      out[key] = Math.max(60, Math.min(3600, Math.round(n)))
    } else if (key === 'napcatWsUrl') {
      const url = String(value ?? '').trim()
      if (!/^wss?:\/\//i.test(url)) continue
      out[key] = url.slice(0, 200)
    } else if (key === 'joinDetectSource') {
      out[key] = 'official'
    } else if (key === 'privateChatEnabled') {
      out[key] = value !== false
    } else if (key === 'webPort') {
      const port = Number(value)
      if (!Number.isFinite(port)) continue
      out[key] = Math.max(1024, Math.min(65535, Math.round(port)))
    } else if (key === 'welcomeGroups') {
      const list = Array.isArray(value) ? value : String(value).split(/[,，、\s]+/)
      out[key] = list.map((item) => String(item).trim()).filter(Boolean).slice(0, 20)
    } else if (key === 'bannedWords') {
      const list = Array.isArray(value) ? value : String(value).split(/[\n,，、]+/)
      out[key] = normalizeBannedWords(list)
    } else if (key === 'moderationGroups') {
      const list = Array.isArray(value) ? value : String(value).split(/[\n,，、]+/)
      out[key] = list.map((item) => String(item).trim()).filter(Boolean).slice(0, 30)
    } else if (key === 'joinVerifyGroups') {
      const list = Array.isArray(value) ? value : String(value).split(/[\n,，、\s]+/)
      out[key] = list.map((item) => String(item).trim()).filter(Boolean).slice(0, 30)
    } else if (key === 'joinVerifySecondGroups') {
      const list = Array.isArray(value) ? value : String(value).split(/[\n,，、\s]+/)
      out[key] = list.map((item) => String(item).trim()).filter(Boolean).slice(0, 30)
    } else if (key === 'joinVerifySecondEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'joinVerifyFailAction') {
      out[key] = value === 'mute' ? 'mute' : 'kick'
    } else if (key === 'joinVerifyMethod') {
      out[key] = value === 'button' ? 'button' : 'code'
    } else if (key === 'joinVerifyMuteOnJoin') {
      out[key] = value === 'mute30d' ? 'mute30d' : 'none'
    } else if (key === 'joinVerifyMuteMinutes') {
      const minutes = Number(value)
      if (!Number.isFinite(minutes)) continue
      out[key] = Math.max(1, Math.min(43200, Math.round(minutes)))
    } else if (key === 'inactiveCleanupGroups') {
      const list = Array.isArray(value) ? value : String(value).split(/[\n,，、\s]+/)
      out[key] = list.map((item) => String(item).trim()).filter(Boolean).slice(0, 30)
    } else if (key === 'fortuneGroups') {
      const list = Array.isArray(value) ? value : String(value).split(/[\n,，、\s]+/)
      out[key] = list.map((item) => String(item).trim()).filter(Boolean).slice(0, 30)
    } else if (key === 'inactiveCleanupDays') {
      out[key] = Math.max(1, Math.min(3650, Math.round(Number(value) || 30)))
    } else if (key === 'inactiveCleanupMaxLevel') {
      out[key] = Math.max(0, Math.min(100, Math.round(Number(value) || 1)))
    } else if (key === 'inactiveCleanupMode') {
      out[key] = ['daily', 'every', 'monthly'].includes(value) ? value : 'daily'
    } else if (key === 'inactiveCleanupEveryDays') {
      out[key] = Math.max(1, Math.min(365, Math.round(Number(value) || 7)))
    } else if (key === 'inactiveCleanupMonthDay') {
      out[key] = Math.max(1, Math.min(31, Math.round(Number(value) || 1)))
    } else if (key === 'moderationMuteMinutes') {
      const minutes = Number(value)
      if (!Number.isFinite(minutes)) continue
      out[key] = Math.max(1, Math.min(43200, Math.round(minutes)))
    } else if (key === 'moderationMuteAfter' || key === 'moderationKickAfter') {
      const times = Number(value)
      if (!Number.isFinite(times)) continue
      out[key] = Math.max(0, Math.min(100, Math.round(times)))
    } else if (key === 'moderationEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'contentFilterAi') {
      out[key] = value === true || value === 'true'
    } else if (key === 'joinVerifyEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'joinWhitelistIntervalMinutes') {
      const minutes = Number(value)
      if (!Number.isFinite(minutes)) continue
      out[key] = Math.max(1, Math.min(1440, Math.round(minutes)))
    } else if (key === 'inactiveCleanupEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'fortuneEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'fortuneImageEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'cloudEnabled' || key === 'cloudAuto') {
      out[key] = value === true || value === 'true'
    } else if (key === 'githubEnabled' || key === 'githubAuto') {
      out[key] = value === true || value === 'true'
    } else if (key === 'tunnelEnabled') {
      out[key] = value === true || value === 'true'
    } else if (key === 'publicBaseUrl') {
      // 只接受 http(s) 地址；填错时存空串，交给自动识别兜底
      out[key] = normalizeBaseUrl(value)
    } else {
      out[key] = String(value).slice(0, key === 'appSecret' ? 256 : 4000)
    }
  }
  return out
}

function readJson(file, fallback) {
  try {
    if (!existsSync(file)) return fallback
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed ?? fallback
  } catch {
    return fallback
  }
}

function writeJson(file, value) {
  try {
    mkdirSync(DATA_DIR, { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/** 今天（本地时区）的日期键。 */
function todayKey(now = new Date()) {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function minutesOfDay(text) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim())
  if (match === null) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) return null
  return hours * 60 + minutes
}

/** 静默时段判定，支持跨午夜。 */
function inQuietHours(config, now = new Date()) {
  const start = minutesOfDay(config.quietHoursStart)
  const end = minutesOfDay(config.quietHoursEnd)
  if (start === null || end === null || start === end) return false
  const current = now.getHours() * 60 + now.getMinutes()
  return start < end ? current >= start && current < end : current >= start || current < end
}

function targetKey(target) {
  return `${target.scope}:${target.openid}`
}

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleString('zh-CN', { hour12: false })
  } catch {
    return String(iso)
  }
}

export async function apply(ctx, config) {
  mkdirSync(DATA_DIR, { recursive: true })
  mkdirSync(LOG_DIR, { recursive: true })
  // 把插件里所有 logger 输出复制一份到独立日志文件（DSH 控制台里看不到插件日志）。
  const baseLogger = ctx.logger ?? console
  const logger = {
    info: (...args) => {
      writeAllLog('INFO', args.map(logText).join(' '))
      if (typeof baseLogger.info === 'function') baseLogger.info(...args)
    },
    warn: (...args) => {
      writeAllLog('WARN', args.map(logText).join(' '))
      if (typeof baseLogger.warn === 'function') baseLogger.warn(...args)
    },
    error: (...args) => {
      writeAllLog('ERROR', args.map(logText).join(' '))
      if (typeof baseLogger.error === 'function') baseLogger.error(...args)
    },
    debug: (...args) => {
      writeAllLog('DEBUG', args.map(logText).join(' '))
      if (typeof baseLogger.debug === 'function') baseLogger.debug(...args)
    },
  }

  writeAllLog('INFO', `===== QQ群管机器人启动（版本 ${PACKAGE_VERSION}，数据目录 ${DATA_DIR}）=====`)

  /** 6 位网页密码：大小写字母 + 数字混排，避免 O/0、I/1 等易混字符。 */
  const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
  function randomPassword(length = 6) {
    let value = ''
    for (let index = 0; index < length; index += 1) {
      value += PASSWORD_ALPHABET[randomInt(0, PASSWORD_ALPHABET.length)]
    }
    return value
  }

  function isWebPassword(value) {
    return typeof value === 'string' && /^[A-Za-z0-9]{6}$/.test(value)
  }

  function uniqueWebPassword(used) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const value = randomPassword(6)
      if (!used.has(value)) return value
    }
    throw new Error('无法生成不重复的网页密码')
  }

  /** 行配置（patch）与网页写入的 config.json 合并后的生效配置。 */
  let liveConfig = {}
  let credentialSource = null
  function reloadConfig() {
    const rowConfig = pickConfig(config ?? {})
    const rawFile = readJson(CONFIG_FILE, {})
    const fileConfig = pickConfig(rawFile)
    liveConfig = { ...DEFAULT_CONFIG, ...rowConfig, ...fileConfig }
    // 历史配置里可能有 lz/LZ、带空格的重复违禁词：加载时顺手清理并写回配置文件
    if (Array.isArray(rawFile.bannedWords)) {
      const cleaned = normalizeBannedWords(rawFile.bannedWords)
      if (JSON.stringify(cleaned) !== JSON.stringify(rawFile.bannedWords)) {
        try {
          writeJson(CONFIG_FILE, { ...rawFile, bannedWords: cleaned })
        } catch {
          // 清理失败不影响运行
        }
      }
    }
    // 外网链接统一走 Tailscale Funnel 固定域名，cloudflared 临时隧道一律不启用
    liveConfig.tunnelEnabled = false
    credentialSource = rowConfig.appId && rowConfig.appSecret ? 'profile' : fileConfig.appId && fileConfig.appSecret ? 'panel' : null
    // 环境变量作为凭据兜底（与官方 QQ 插件使用同一组变量名）
    if (!liveConfig.appId && typeof process.env.QQBOT_APPID === 'string') liveConfig.appId = process.env.QQBOT_APPID.trim()
    if (!liveConfig.appSecret && typeof process.env.QQBOT_SECRET === 'string') liveConfig.appSecret = process.env.QQBOT_SECRET.trim()
    if (credentialSource === null && liveConfig.appId && liveConfig.appSecret) credentialSource = 'env'
    return liveConfig
  }
  reloadConfig()

  function saveConfigPatch(patch) {
    const next = pickConfig({ ...pickConfig(readJson(CONFIG_FILE, {})), ...patch })
    if (!writeJson(CONFIG_FILE, next)) throw new Error('保存设置失败')
    reloadConfig()
    return next
  }

  /**
   * 保存「面板 / 主网页」提交的整段配置。
   *
   * DSH 面板和主网页（远程网页）共用同一套校验和副作用：
   * 换 AppID 要清旧账号数据、OneBot 设置要立刻生效、全局功能设置要写进各群开关。
   * 任何一处漏掉，都会出现「面板改了生效、主网页改了不生效」的错觉。
   */
  function applyPanelConfig(submitted) {
    const input = submitted && typeof submitted === 'object' && submitted.config && typeof submitted.config === 'object'
      ? submitted.config
      : (submitted ?? {})
    const known = pickConfig(input)
    const unknown = Object.keys(input).filter((key) => !EDITABLE_KEYS.has(key))
    if (unknown.length > 0) throw new Error(`不支持的字段：${unknown.join(', ')}`)
    const current = pickConfig(readJson(CONFIG_FILE, {}))
    const next = { ...current, ...known }
    if (Object.prototype.hasOwnProperty.call(known, 'moderationMuteAfter')
      || Object.prototype.hasOwnProperty.call(known, 'moderationKickAfter')) {
      assertModerationThresholds(next.moderationMuteAfter, next.moderationKickAfter)
    }
    if (!writeJson(CONFIG_FILE, next)) throw new Error(`无法写入配置文件：${CONFIG_FILE}`)
    const previousAppId = String(liveConfig.appId ?? '')
    reloadConfig()
    const nextAppId = String(liveConfig.appId ?? '')
    const accountChanged = previousAppId.length > 0 && nextAppId.length > 0 && previousAppId !== nextAppId
    // 换了 appId：清掉旧账号的群/成员数据、旧网关 session，并用新账号重新连接
    const resetBySwitch = maybeResetForAccountSwitch()
    if (accountChanged || resetBySwitch) {
      state.gatewaySession = { sessionId: '', seq: 0, savedAt: '' }
      persistState()
      try { chatChannel.stop() } catch { /* ignore */ }
      try { if (liveConfig.chatEnabled) chatChannel.start() } catch { /* ignore */ }
    }
    applyNapCatState()
    // 群管理里的全局功能设置（入群验证 / 今日运势 / 入群欢迎 / 违禁词）改动后，
    // 把改到的功能按绝对状态写进各群「群功能开关」（只处理本次真正改了的，保存别的设置不碰群开关）
    const touchedFeatureKeys = []
    for (const [feature, flagKey] of Object.entries(FEATURE_FLAG_KEYS)) {
      const listKey = FEATURE_GROUP_KEYS[feature]
      if (Object.prototype.hasOwnProperty.call(known, flagKey)
        || Object.prototype.hasOwnProperty.call(known, listKey)) {
        touchedFeatureKeys.push(feature)
      }
    }
    if (touchedFeatureKeys.length > 0) {
      syncFeatureBlocksFromGlobalConfig(touchedFeatureKeys)
      // 再把全局 flag / 名单按各群最终开关重算一遍，保证「群管理」里显示的就是实际生效的
      reconcileFeatureConfig()
    }
    return { changed: Object.keys(known) }
  }

  /**
   * 保存「远程发言网页」设置（面板 / 主网页共用）。
   * 端口、口令、固定公网地址、启停都在这里落地，改完立刻重开监听。
   */
  function saveRemoteSettings(body) {
    const current = pickConfig(readJson(CONFIG_FILE, {}))
    const next = { ...current }
    if ('enabled' in body) next.webEnabled = body.enabled === true
    if ('port' in body) {
      const port = Number(body.port)
      if (!Number.isFinite(port)) throw new Error('端口不合法')
      next.webPort = Math.max(1024, Math.min(65535, Math.round(port)))
    }
    // 外网只走 Tailscale Funnel 固定域名，cloudflared 临时隧道一律停用
    if ('tunnelEnabled' in body) next.tunnelEnabled = false
    if (typeof body.tunnelBin === 'string') next.tunnelBin = ''
    if ('publicBaseUrl' in body) {
      const raw = String(body.publicBaseUrl ?? '').trim()
      const normalized = normalizeBaseUrl(raw)
      if (raw.length > 0 && normalized.length === 0) {
        throw new Error('固定公网地址必须以 http:// 或 https:// 开头')
      }
      next.publicBaseUrl = normalized
    }
    if (body.regenerate === true) {
      next.webToken = uniqueWebPassword(new Set(state.groupPages.map((item) => String(item.token || ''))))
    } else if (typeof body.token === 'string' && body.token.trim().length > 0) {
      const requested = body.token.trim()
      if (!isWebPassword(requested)) throw new Error('网页密码必须是 6 位字母或数字')
      if (state.groupPages.some((item) => String(item.token || '') === requested)) {
        throw new Error('网页密码已被分群网页使用，请换一个')
      }
      next.webToken = requested
    }
    if (!isWebPassword(next.webToken)) {
      next.webToken = uniqueWebPassword(new Set(state.groupPages.map((item) => String(item.token || ''))))
    }
    if (!writeJson(CONFIG_FILE, next)) throw new Error('保存远程发言设置失败')
    reloadConfig()
    if (next.webEnabled) remoteServer.start()
    else remoteServer.stop()
    // 外网只走 Tailscale Funnel：收掉可能残留的 cloudflared 隧道
    tunnel.stop(true)
    // 清空固定地址后自动重新识别；顺便修复 Funnel，保证地址固定
    safeBackground(ensureStablePublicUrl(), '恢复固定公网地址')
    return { saved: true }
  }

  /** 违规处罚次数校验：0 表示不启用该处罚，两个都启用时踢出必须晚于禁言。 */
  function assertModerationThresholds(muteAfter, kickAfter) {
    const mute = Math.round(Number(muteAfter) || 0)
    const kick = Math.round(Number(kickAfter) || 0)
    if (!Number.isFinite(mute) || !Number.isFinite(kick) || mute < 0 || mute > 100 || kick < 0 || kick > 100) {
      throw new Error('违规次数需要 0–100 的整数（0 表示不启用该处罚）')
    }
    if (mute > 0 && kick > 0 && kick <= mute) {
      throw new Error('踢出次数必须大于禁言次数，或把其中一个设为 0')
    }
    return { mute, kick }
  }

  /** 网页对外的基础地址：只认固定公网地址（Tailscale Funnel），没有就退回局域网。 */
  function siteBaseUrl() {
    const configured = String(liveConfig.publicBaseUrl || '').trim()
    if (configured.length > 0) return configured
    return lanBaseUrl(Number(liveConfig.webPort) || 8788)
  }

  /** 主网页 / 分群网页的完整链接（重启后保持不变）。 */
  function siteLink(pathname) {
    return joinBaseUrl(siteBaseUrl(), pathname)
  }

  let state = readJson(STATE_FILE, {})
  if (state === null || typeof state !== 'object') state = {}
  state.targets = Array.isArray(state.targets) ? state.targets.filter((t) => t && typeof t.openid === 'string') : []
  state.log = Array.isArray(state.log) ? state.log.slice(-MAX_LOG) : []
  state.usage = state.usage !== null && typeof state.usage === 'object' ? state.usage : {}
  state.lastAutoAt = Number(state.lastAutoAt) || 0
  state.lastError = typeof state.lastError === 'string' ? state.lastError : ''
  if (Array.isArray(state.pendingJoins)) {
    // 未处理的入群申请全部保留（只按「群 + 申请人」去重，同一人重复申请留最新一条）
    const seenPending = new Set()
    state.pendingJoins = state.pendingJoins
      .filter((entry) => entry && typeof entry === 'object')
      .filter((entry) => {
        const key = `${String(entry.groupOpenid ?? '')}|${String(entry.memberOpenid ?? '')}`
        if (seenPending.has(key)) return false
        seenPending.add(key)
        return true
      })
      .slice(-200)
  } else {
    state.pendingJoins = []
  }
  // 已处理过的入群申请 id（事件推送 + 定时轮询可能重复拿到同一条，按申请 id 去重）
  state.joinRequestSeenIds = Array.isArray(state.joinRequestSeenIds)
    ? state.joinRequestSeenIds.filter((item) => typeof item === 'string' && item.length > 0).slice(-1000)
    : []
  state.chatLog = Array.isArray(state.chatLog) ? state.chatLog.slice(-200) : []
  state.lastApproval = state.lastApproval && typeof state.lastApproval === 'object' ? state.lastApproval : null
  state.members = Array.isArray(state.members)
    ? state.members.filter((item) => item && typeof item.openid === 'string' && typeof item.groupOpenid === 'string').slice(-5000)
    : []
  state.strikes = state.strikes !== null && typeof state.strikes === 'object' ? state.strikes : {}
  state.checkins = state.checkins !== null && typeof state.checkins === 'object' ? state.checkins : {}
  const checkinKeys = Object.keys(state.checkins)
  if (checkinKeys.length > 5000) {
    for (const staleKey of checkinKeys.slice(0, checkinKeys.length - 5000)) delete state.checkins[staleKey]
  }
  state.boards = Array.isArray(state.boards)
    ? state.boards.filter((item) => item && typeof item.id === 'string' && Array.isArray(item.targetIds)).slice(-50)
    : []
  state.blockedMembers = Array.isArray(state.blockedMembers)
    ? state.blockedMembers.filter((item) => item && typeof item.groupOpenid === 'string' && typeof item.memberOpenid === 'string').slice(-500)
    : []
  state.blockedMentions = Array.isArray(state.blockedMentions)
    ? state.blockedMentions.filter((item) => item && typeof item.groupOpenid === 'string' && typeof item.memberOpenid === 'string').slice(-500)
    : []
  state.groupBlocks = Array.isArray(state.groupBlocks)
    ? state.groupBlocks.filter((item) => item && typeof item.groupOpenid === 'string').slice(-200)
    : []
  state.featureBlocks = Array.isArray(state.featureBlocks)
    ? state.featureBlocks.filter((item) => item && typeof item.groupOpenid === 'string' && typeof item.feature === 'string').slice(-500)
    : []
  // 新增「自动撤回链接」「自动撤回脏话」「自动撤回违规内容」三个群功能：老版本的群屏蔽列表里
  // 没有这些 key，按「没列出=开启」会被当成默认打开，等于升级后突然开始删消息。
  // 升级时一次性把它们补进已有的屏蔽列表（= 默认关闭），之后完全以群功能开关为准。
  state.migrations = state.migrations !== null && typeof state.migrations === 'object' ? state.migrations : {}
  if (state.migrations.autoRecallDefaultsOff !== true) {
    for (const block of state.groupBlocks) {
      if (block.all === true) continue
      const features = new Set(Array.isArray(block.features) ? block.features : [])
      features.add('linkFilter')
      features.add('abuseFilter')
      block.features = [...features]
    }
    state.migrations.autoRecallDefaultsOff = true
    persistState()
  }
  if (state.migrations.contentFilterDefaultsOff !== true) {
    for (const block of state.groupBlocks) {
      if (block.all === true) continue
      const features = new Set(Array.isArray(block.features) ? block.features : [])
      features.add('contentFilter')
      block.features = [...features]
    }
    state.migrations.contentFilterDefaultsOff = true
    persistState()
  }
  // 新增「撤回复述」功能：老群的屏蔽列表里没有这个 key，按「没列出=开启」会被默认打开，
  // 升级时一次性补进屏蔽列表（= 默认关闭），要用再在群功能开关里打开。
  if (state.migrations.recallEchoDefaultsOff !== true) {
    for (const block of state.groupBlocks) {
      if (block.all === true) continue
      const features = new Set(Array.isArray(block.features) ? block.features : [])
      features.add('recall')
      block.features = [...features]
    }
    state.migrations.recallEchoDefaultsOff = true
    persistState()
  }
  // 新增「签到」功能：老群默认关闭（要用再在群功能开关里打开）
  if (state.migrations.checkinDefaultsOff !== true) {
    for (const block of state.groupBlocks) {
      if (block.all === true) continue
      const features = new Set(Array.isArray(block.features) ? block.features : [])
      features.add('checkin')
      block.features = [...features]
    }
    state.migrations.checkinDefaultsOff = true
    persistState()
  }
  // 「群管理」（群信息 / 禁言 / 解禁 / 踢人 / 代管 / 引用撤回消息）改成常开能力：
  // 机器人进任何群都默认可用，不受群功能开关控制，后台也不再显示这一项。
  // 历史数据里可能还留着 commands，清掉，免得变成「看着能关、其实关不掉」的死开关。
  if (state.migrations.groupAdminAlwaysOn !== true) {
    for (const block of state.groupBlocks) {
      if (Array.isArray(block.features)) block.features = block.features.filter((item) => item !== 'commands')
      if (Array.isArray(block.enabled)) block.enabled = block.enabled.filter((item) => item !== 'commands')
    }
    state.migrations.groupAdminAlwaysOn = true
    persistState()
  }
  state.memberJoins = state.memberJoins !== null && typeof state.memberJoins === 'object' ? state.memberJoins : {}
  // 机器人被拉进新群时发的「请联系主人开启功能」提示：记录已发过的群，避免重复刷
  state.joinBanners = state.joinBanners !== null && typeof state.joinBanners === 'object' ? state.joinBanners : {}
  state.announcements = Array.isArray(state.announcements)
    ? state.announcements.filter((item) => item && typeof item.id === 'string' && typeof item.text === 'string').slice(-100)
    : []
  state.groupManagers = Array.isArray(state.groupManagers)
    ? state.groupManagers.filter((item) => item && typeof item.groupOpenid === 'string' && typeof item.memberOpenid === 'string').slice(-500)
    : []
  state.joinVerifications = Array.isArray(state.joinVerifications)
    ? state.joinVerifications.filter((item) => item && typeof item.groupOpenid === 'string' && typeof item.memberOpenid === 'string').slice(-200)
    : []
  // 入群验证的「失败/已通过」记录（跨重启保留）：验证失败的人再点按钮 → 重新发验证（两分钟一次）；
  // 已通过验证的人再点按钮 → 提示「验证已失效或已处理。」（两分钟一次）
  state.verifyFailedMembers = state.verifyFailedMembers !== null && typeof state.verifyFailedMembers === 'object' ? state.verifyFailedMembers : {}
  state.verifyPassedMembers = state.verifyPassedMembers !== null && typeof state.verifyPassedMembers === 'object' ? state.verifyPassedMembers : {}
  state.verifyResendAt = state.verifyResendAt !== null && typeof state.verifyResendAt === 'object' ? state.verifyResendAt : {}
  state.verifyPassedPromptAt = state.verifyPassedPromptAt !== null && typeof state.verifyPassedPromptAt === 'object' ? state.verifyPassedPromptAt : {}
  state.memberActivity = state.memberActivity !== null && typeof state.memberActivity === 'object' ? state.memberActivity : {}
  // 旧版本在昵称缺失时把 openid 存成了名字：能从活跃记录找回昵称就找回，否则清空，展示时回退成「成员<尾号>」
  for (const member of state.members) {
    if (typeof member.name !== 'string' || member.name !== member.openid) continue
    const activity = state.memberActivity[`${member.groupOpenid}:${member.openid}`]
    const activityName = activity && typeof activity.name === 'string' ? activity.name.trim() : ''
    member.name = activityName.length > 0 && activityName !== member.openid ? activityName : ''
  }
  state.cleanupSlots = state.cleanupSlots !== null && typeof state.cleanupSlots === 'object' ? state.cleanupSlots : {}
  // QQ号 -> QQ资料卡等级缓存（跨群、跨重启复用）
  state.napcatLevels = state.napcatLevels !== null && typeof state.napcatLevels === 'object' ? state.napcatLevels : {}
  // 官方 bot_state 缓存（2026-12-11 起响应带 admin_permissions）：
  // groupOpenid -> { role, allowProactiveMsg, recvScope, adminPermissions, joinedAt, at }
  state.botStates = state.botStates !== null && typeof state.botStates === 'object' ? state.botStates : {}
  state.groupPages = Array.isArray(state.groupPages)
    ? state.groupPages.filter((item) => item && typeof item.groupOpenid === 'string' && typeof item.token === 'string').slice(-100)
    : []
  state.fortunes = state.fortunes !== null && typeof state.fortunes === 'object' ? state.fortunes : {}
  // 签到配图：已经发过的图（滚动保留最近 500 条），保证每次签到都换一张
  state.checkinImageSeen = Array.isArray(state.checkinImageSeen)
    ? state.checkinImageSeen.filter((item) => typeof item === 'string').slice(-500)
    : []
  // 签到配图内容哈希（滚动保留最近 2000 条）：链接变了但图是同一张也不重复发
  state.checkinImageHashes = Array.isArray(state.checkinImageHashes)
    ? state.checkinImageHashes.filter((item) => typeof item === 'string').slice(-2000)
    : []
  // 签到配图对应的平台素材（qqbot-media://）：内容 sha1 -> { url, imageId, at }
  state.checkinMedia = state.checkinMedia !== null && typeof state.checkinMedia === 'object' ? state.checkinMedia : {}
  // 素材对应的本地文件：内容 sha1 -> 本地路径（Markdown 图片被拒时走富媒体兜底）
  state.checkinMediaFallback = state.checkinMediaFallback !== null && typeof state.checkinMediaFallback === 'object'
    ? state.checkinMediaFallback
    : {}
  // 赞助收款图的平台素材引用（只传一次，一直复用）
  state.sponsorMedia = state.sponsorMedia !== null && typeof state.sponsorMedia === 'object'
    ? state.sponsorMedia
    : {}
  // 每个群独立的「入群问答自动通过」：答案一致的入群申请直接同意
  state.joinAnswers = state.joinAnswers !== null && typeof state.joinAnswers === 'object' ? state.joinAnswers : {}
  // 每个群独立的「按 QQ 资料卡等级自动同意入群」：{ enabled, minLevel }
  state.joinLevelRules = state.joinLevelRules !== null && typeof state.joinLevelRules === 'object' ? state.joinLevelRules : {}
  // 每个群独立的「GitHub star 审核」：{ enabled, repoUrl } —— 每个群的 GitHub 项目分开配
  state.joinStarRules = state.joinStarRules !== null && typeof state.joinStarRules === 'object' ? state.joinStarRules : {}
  // 每个群独立的「名单链接自动同意入群」：{ enabled, url, outside } —— 链接里的 QQ 号会随时更新
  state.joinWhitelistRules = state.joinWhitelistRules !== null && typeof state.joinWhitelistRules === 'object'
    ? state.joinWhitelistRules
    : {}
  for (const [key, rule] of Object.entries(state.joinWhitelistRules)) {
    if (!rule || typeof rule !== 'object' || typeof key !== 'string' || key.length === 0) {
      delete state.joinWhitelistRules[key]
      continue
    }
    const url = String(rule.url ?? '').trim().slice(0, 500)
    state.joinWhitelistRules[key] = {
      enabled: rule.enabled === true && /^https?:\/\//i.test(url),
      url,
      // 名单外怎么处理：ignore=不管（默认）/ reject=自动拒绝
      outside: rule.outside === 'reject' ? 'reject' : 'ignore',
      updatedAt: String(rule.updatedAt ?? ''),
    }
  }
  for (const [key, rule] of Object.entries(state.joinStarRules)) {
    if (!rule || typeof rule !== 'object' || typeof key !== 'string' || key.length === 0) { delete state.joinStarRules[key]; continue }
    const repoUrl = String(rule.repoUrl ?? '').slice(0, 200)
    state.joinStarRules[key] = {
      enabled: rule.enabled === true && parseRepo(repoUrl) !== null,
      repoUrl,
      updatedAt: String(rule.updatedAt ?? ''),
    }
  }
  for (const [key, rule] of Object.entries(state.joinLevelRules)) {
    if (!rule || typeof rule !== 'object' || typeof key !== 'string' || key.length === 0) { delete state.joinLevelRules[key]; continue }
    state.joinLevelRules[key] = {
      enabled: rule.enabled === true,
      minLevel: Math.max(1, Math.min(300, Number(rule.minLevel) || 30)),
      updatedAt: String(rule.updatedAt ?? ''),
    }
  }
  // 每个群独立的入群人机验证设置（覆盖全局默认）：{ method, muteOnJoin, failAction, muteMinutes }
  // 分群网页改的设置只写进对应群，不影响别的群。
  state.joinVerifyRules = state.joinVerifyRules !== null && typeof state.joinVerifyRules === 'object'
    ? state.joinVerifyRules
    : {}
  for (const [key, rule] of Object.entries(state.joinVerifyRules)) {
    if (!rule || typeof rule !== 'object' || typeof key !== 'string' || key.length === 0) {
      delete state.joinVerifyRules[key]
      continue
    }
    const next = { updatedAt: String(rule.updatedAt ?? '') }
    if (rule.method === 'button' || rule.method === 'code') next.method = rule.method
    if (rule.muteOnJoin === 'mute30d' || rule.muteOnJoin === 'none') next.muteOnJoin = rule.muteOnJoin
    if (rule.failAction === 'mute' || rule.failAction === 'kick') next.failAction = rule.failAction
    if (rule.muteMinutes !== undefined) {
      next.muteMinutes = Math.max(1, Math.min(43200, Number(rule.muteMinutes) || 60))
    }
    if (Object.keys(next).length === 1) {
      delete state.joinVerifyRules[key]
      continue
    }
    state.joinVerifyRules[key] = next
  }
  // 每个群独立的入群欢迎（覆盖全局默认）
  state.groupWelcomes = state.groupWelcomes !== null && typeof state.groupWelcomes === 'object' ? state.groupWelcomes : {}
  for (const [key, value] of Object.entries(state.groupWelcomes)) {
    if (!value || typeof value !== 'object' || typeof key !== 'string' || key.length === 0) delete state.groupWelcomes[key]
  }
  // openid → QQ 群号 的已确认映射（同名群会有歧义，用成员重合度消歧后记住）
  state.napcatGroupMap = state.napcatGroupMap !== null && typeof state.napcatGroupMap === 'object' ? state.napcatGroupMap : {}
  for (const [key, value] of Object.entries(state.napcatGroupMap)) {
    if (typeof key !== 'string' || typeof value !== 'string' || !/^\d{5,}$/.test(value)) delete state.napcatGroupMap[key]
  }
  // 「入群欢迎」功能开关打开、但该群单独的欢迎设置是关闭的（历史遗留）：删掉单独设置，让全局欢迎生效。
  // 以前在功能开关里勾了「入群欢迎」却发不出欢迎，就是这些单独的关闭设置挡住的。
  if (state.migrations.welcomeFeatureSyncFixed !== true) {
    for (const target of state.targets) {
      if (target.scope !== 'group') continue
      const welcome = state.groupWelcomes[target.openid]
      if (!welcome || welcome.enabled === true) continue
      const block = state.groupBlocks.find((item) => item.groupOpenid === target.openid)
      const blocked = block !== null && block !== undefined
        && (block.all === true || (Array.isArray(block.features) && block.features.includes('welcome')))
      if (!blocked) delete state.groupWelcomes[target.openid]
    }
    state.migrations.welcomeFeatureSyncFixed = true
    persistState()  }
  // 分群网页提交的权限/开关改动申请，需要面板或主网页同意后才会生效
  state.groupChangeRequests = Array.isArray(state.groupChangeRequests)
    ? state.groupChangeRequests
      .filter((item) => item && typeof item.id === 'string' && typeof item.groupOpenid === 'string' && typeof item.kind === 'string')
      .slice(-200)
    : []
  // 分群网页权限申请的历史记录：什么群、什么时候、申请/处理了什么权限
  state.groupRequestHistory = Array.isArray(state.groupRequestHistory)
    ? state.groupRequestHistory
      .filter((item) => item && typeof item.id === 'string' && typeof item.groupOpenid === 'string'
        && typeof item.kind === 'string' && typeof item.action === 'string')
      .slice(-300)
    : []
  // QQ 网关会话（session_id / seq）：重启后先 RESUME，补收掉线期间的成员进/退群事件
  state.gatewaySession = state.gatewaySession !== null && typeof state.gatewaySession === 'object'
    ? {
      sessionId: typeof state.gatewaySession.sessionId === 'string' ? state.gatewaySession.sessionId : '',
      seq: Math.max(0, Number(state.gatewaySession.seq) || 0),
      savedAt: typeof state.gatewaySession.savedAt === 'string' ? state.gatewaySession.savedAt : '',
    }
    : { sessionId: '', seq: 0, savedAt: '' }
  // 分群网页公告：只展示在分群网页上，可选「仅显示一次」
  state.pageAnnouncements = Array.isArray(state.pageAnnouncements)
    ? state.pageAnnouncements
      .filter((item) => item && typeof item.id === 'string' && typeof item.text === 'string')
      .slice(-50)
    : []
  // 机器人账号（appId）：换了账号后旧账号的群 openid / 成员 / 签到等全部作废
  state.botAccount = state.botAccount !== null && typeof state.botAccount === 'object'
    ? { appId: String(state.botAccount.appId ?? ''), at: String(state.botAccount.at ?? '') }
    : null
  // 第一次记录账号时（从没有 botAccount 的旧版本升级上来），无法确认网关 session 属于哪个账号，
  // 清掉一次强制重新 IDENTIFY，避免切换账号后一直 RESUME 旧账号的会话、看起来「连不上」
  if (state.botAccount === null) {
    state.gatewaySession = { sessionId: '', seq: 0, savedAt: '' }
  }

  /**
   * 换 QQ 机器人账号（appId 变了）后：旧账号的群 openid、成员、签到、申请、网关 session 全部作废。
   * 清掉这些数据，并清掉配置里按群 openid 记的名单；人设/违禁词/阈值/端口/token 等保留。
   */
  function resetAccountBoundData(reason = '') {
    const cleared = {
      targets: state.targets.length,
      members: state.members.length,
      checkins: Object.keys(state.checkins).length,
      groupBlocks: state.groupBlocks.length,
    }
    try {
      writeJson(join(DATA_DIR, 'state.before-account-switch.json'), state)
    } catch {
      // 备份失败不影响清理
    }
    state.targets = []
    state.members = []
    state.memberJoins = {}
    state.memberActivity = {}
    state.napcatLevels = {}
    state.botStates = {}
    state.pendingJoins = []
    state.joinVerifications = []
    state.verifyFailedMembers = {}
    state.verifyPassedMembers = {}
    state.verifyResendAt = {}
    state.verifyPassedPromptAt = {}
    state.joinAnswers = {}
    state.joinLevelRules = {}
    state.joinStarRules = {}
    state.joinVerifyRules = {}
    // 名单链接（QQ 号名单）跟机器人账号无关：换账号保留，不用重新填链接
    state.joinWhitelistRules = {}
    state.lastWhitelistAudit = null
    state.groupWelcomes = {}
    state.groupBlocks = []
    state.featureBlocks = []
    // 🔴 分群网页链接永久不变：换账号清理时保留 groupPages，
    // 否则 17 个 /g/<token> 链接会全部失效，群友书签作废。
    state.groupManagers = []
    state.groupChangeRequests = []
    state.groupRequestHistory = []
    state.pageAnnouncements = []
    state.announcements = []
    state.boards = []
    state.checkins = {}
    state.checkinImageSeen = []
    state.checkinImageHashes = []
    // 素材是按旧账号（appId）传的，换账号后引用一律失效
    state.checkinMedia = {}
    state.checkinMediaFallback = {}
    state.sponsorMedia = {}
    state.fortunes = {}
    state.strikes = {}
    state.cleanupSlots = {}
    state.moderationEvents = []
    state.lastModerationEvent = null
    state.lastCleanup = null
    state.lastApproval = null
    state.chatLog = []
    state.log = []
    state.replyLogPath = ''
    state.usage = {}
    state.lastAutoAt = 0
    state.lastError = ''
    state.gatewaySession = { sessionId: '', seq: 0, savedAt: '' }
    state.botAccount = { appId: String(liveConfig.appId ?? '').trim(), at: new Date().toISOString() }
    persistState()
    try {
      saveConfigPatch({
        defaultTarget: '',
        autoTarget: '',
        ownerOpenid: '',
        moderationGroups: [],
        fortuneGroups: [],
        joinVerifyGroups: [],
        inactiveCleanupGroups: [],
        welcomeGroups: [],
      })
    } catch {
      // 配置清理失败不影响状态清理
    }
    appendLog({
      at: new Date().toISOString(),
      scope: 'system',
      name: '账号切换',
      text: `${reason ? `${reason}，` : ''}已清理旧账号数据（群 ${cleared.targets}、成员 ${cleared.members}、签到 ${cleared.checkins}）`,
      ok: true,
      kind: 'account-switch',
    })
    return cleared
  }

  /** appId 变了就自动清一次旧账号数据；第一次运行只记录当前账号。 */
  function maybeResetForAccountSwitch() {
    const appId = String(liveConfig.appId ?? '').trim()
    if (appId.length === 0) return false
    if (state.botAccount === null) {
      state.botAccount = { appId, at: new Date().toISOString() }
      persistState()
      return false
    }
    if (String(state.botAccount.appId ?? '') === appId) return false
    resetAccountBoundData(`检测到机器人账号切换（${state.botAccount.appId || '未记录'} → ${appId}）`)
    return true
  }

  maybeResetForAccountSwitch()

  /**
   * 后台任务兜底：定时器 / 事件回调里的 Promise 如果 reject 且没人接，Node 会直接把进程带走
   * （之前「自动发言目标失效」就是这么把 DSH 弄崩的）。所有「发起后不管」的任务都走这里。
   */
  function safeBackground(promise, label) {
    if (promise && typeof promise.catch === 'function') {
      promise.catch((error) => {
        const message = error instanceof Error ? error.message : String(error)
        logger.warn(`qq-free: ${label}失败: ${message}`)
      })
    }
    return promise
  }

  // 网页密码只补齐空值，绝不因重启重置已保存的 token
  const usedWebPasswords = new Set()
  if (typeof liveConfig.webToken === 'string' && liveConfig.webToken.length > 0) {
    usedWebPasswords.add(liveConfig.webToken)
  } else {
    const generated = uniqueWebPassword(usedWebPasswords)
    usedWebPasswords.add(generated)
    saveConfigPatch({ webToken: generated })
  }
  // 🔴 分群网页 token 永久不变：只登记已有 token 到去重集合，绝不重新生成覆盖。
  // 历史逻辑在 token 与主 token 冲突/为空时会重置，导致群友的 /g/<token> 链接失效，已废弃。
  for (const page of state.groupPages) {
    if (typeof page.token === 'string' && page.token.length > 0) {
      usedWebPasswords.add(page.token)
    }
  }

  /**
   * 启动验证：每次插件启动联网核对最新版本与正版身份。
   * - 身份/署名被改动（非正版）：直接停止加载；
   * - 有新版本：写日志并在面板提示，但继续运行；
   * - 联网失败：记一条警告继续运行（不能因为断网把机器人卡死）。
   */
  async function runStartupVerification() {
    const identity = verifyLocalIdentity()
    const check = {
      at: new Date().toISOString(),
      local: PACKAGE_VERSION,
      latest: '',
      upToDate: true,
      genuine: identity.ok,
      online: false,
      error: '',
    }
    try {
      const latest = await fetchLatestVersion()
      if (latest.length > 0) {
        check.online = true
        check.latest = latest
        check.upToDate = compareVersion(PACKAGE_VERSION, latest) >= 0
      } else {
        check.error = '无法获取线上最新版本（网络不可用或接口失败）'
      }
    } catch (error) {
      check.error = error instanceof Error ? error.message : String(error)
    }
    state.startupCheck = check
    persistState()
    if (!identity.ok) {
      logger.error(`qq-free: 启动验证未通过：插件身份/署名被改动（包名 ${identity.name || '空'}，作者 ${identity.authorText || '空'}）`)
      throw new Error('启动验证未通过：缺少原作者「都有文明每天」的署名信息，插件已停止加载。请使用官方正版：https://github.com/chen7911012012-code/dsh-qq-free')
    }
    if (check.online && !check.upToDate) {
      logger.warn(`qq-free: 启动验证：发现新版本 ${check.latest}（当前 ${PACKAGE_VERSION}）`)
      appendLog({
        at: new Date().toISOString(),
        scope: 'system',
        name: '启动验证',
        text: `发现新版本 ${check.latest}（当前 ${PACKAGE_VERSION}），建议更新`,
        ok: true,
        kind: 'startup-check',
      })
    } else {
      logger.info(`qq-free: 启动验证通过（当前 ${PACKAGE_VERSION}${check.online ? `，线上最新 ${check.latest}` : '，未能联网'}）`)
    }
    return check
  }

  // 日志文件第一次创建时，把最近的事件日志补进去，日志窗口不会一片空白
  try {
    if (!existsSync(ALL_LOG_FILE) || statSync(ALL_LOG_FILE).size === 0) {
      appendFileSync(ALL_LOG_FILE, `===== ${new Date().toISOString()} QQ群管机器人日志启动 =====\n`, 'utf8')
      for (const entry of state.log.slice(-50)) {
        writeAllLog('事件', `${entry.at || ''} [事件] ${entry.name || entry.kind || entry.scope || ''}${entry.ok === false ? '（失败）' : ''} ${entry.text ?? ''}`.trim())
      }
    }
  } catch { /* 补历史日志失败不影响启动 */ }
  ensureLogWindow()

  await runStartupVerification()

  // 只保留今天的配额计数
  const today = todayKey()
  for (const key of Object.keys(state.usage)) {
    if (!key.startsWith(`${today}|`)) delete state.usage[key]
  }

  function persistState() {
    state.log = state.log.slice(-MAX_LOG)
    writeJson(STATE_FILE, state)
  }

  function rememberError(message) {
    state.lastError = message
    persistState()
  }

  function appendLog(entry) {
    state.log.push(entry)
    if (state.log.length > MAX_LOG) state.log = state.log.slice(-MAX_LOG)
    // 事件日志也写进统一日志文件（日志窗口能看到，重启后还在文件里）
    const at = String(entry.at ?? new Date().toISOString())
    const head = `[事件] ${entry.name || entry.kind || entry.scope || ''}${entry.ok === false ? '（失败）' : ''}`
    writeAllLog('EVENT', `${at} ${head} ${entry.text ?? ''}`.trim())
    persistState()
  }

  let membersPersistTimer = null
  /** 记录最近在群里说过话的成员，供自由发言选择 @ 成员。 */
  let inactivityPersistTimer = null

  function recordMemberActivity({ groupOpenid, memberOpenid, username }) {
    if (typeof groupOpenid !== 'string' || groupOpenid.length === 0) return
    if (typeof memberOpenid !== 'string' || memberOpenid.length === 0) return
    const key = `${groupOpenid}:${memberOpenid}`
    const previous = state.memberActivity[key]
    state.memberActivity[key] = {
      groupOpenid,
      memberOpenid,
      name: String(username || previous?.name || '').slice(0, 80),
      lastAt: new Date().toISOString(),
      count: (Number(previous?.count) || 0) + 1,
    }
    const keys = Object.keys(state.memberActivity)
    if (keys.length > 2000) {
      for (const oldKey of keys.slice(0, keys.length - 2000)) delete state.memberActivity[oldKey]
    }
    if (inactivityPersistTimer === null) {
      inactivityPersistTimer = setTimeout(() => {
        inactivityPersistTimer = null
        persistState()
      }, 10_000)
      inactivityPersistTimer.unref?.()
    }
  }

  function captureTestGroupOwner(data) {
    const groupOpenid = String(data.group_openid ?? data.group_id ?? '')
    const memberOpenid = String(data.author?.member_openid ?? '')
    const role = String(data.author?.member_role ?? '')
    if (role !== 'owner' || memberOpenid.length === 0) return
    const target = findTarget(groupOpenid)
    if (!target || !String(target.name || '').includes('机器人测试')) return
    if (liveConfig.ownerOpenid === memberOpenid) return
    saveConfigPatch({ ownerOpenid: memberOpenid })
    appendLog({
      at: new Date().toISOString(),
      scope: 'group',
      openid: groupOpenid,
      name: target.name || '机器人测试群',
      text: `自动把群主 ${memberOpenid} 设为主人`,
      ok: true,
      kind: 'owner',
    })
  }

  /**
   * QQ 昵称里可能带零宽空格、双向控制符、Hangul 填充符之类的不可见字符，
   * 直接塞进 <option> 会显示成空白名或被 bidi 控制符打乱成「乱码」。
   * 这里只做展示用清洗：去掉控制/格式字符、合并空白，清洗后没有可见字符
   * 时退回 openid 尾号，避免下拉框出现空白选项。
   */
  function memberDisplayName(name, openid) {
    const cleaned = String(name ?? '')
      .replace(/[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\u3164\uFFA0\uFFFB\uFFFC]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    const fallbackOpenid = String(openid ?? '').trim()
    const label = cleaned.length > 0
      ? cleaned
      : (fallbackOpenid.length >= 6 ? `成员${fallbackOpenid.slice(-6)}` : '成员')
    const chars = Array.from(label)
    return chars.length > 24 ? `${chars.slice(0, 24).join('')}…` : label
  }

  /** 某个群当前记录的成员（@ 下拉框点击后才拉取，不在页面加载时下发）。 */
  function groupMemberList(groupOpenid) {
    return state.members
      .filter((item) => item.groupOpenid === groupOpenid)
      .slice(-5000)
      .map((item) => ({
        openid: item.openid,
        name: memberDisplayName(item.name, item.openid),
        role: String(item.role ?? 'member'),
        qq: String(item.qq ?? ''),
        level: Number.isFinite(Number(item.level)) ? Number(item.level) : null,
        qqLevel: Number.isFinite(Number(item.qqLevel)) ? Number(item.qqLevel) : null,
      }))
  }

  function rememberMember({ groupOpenid, memberOpenid, username, memberRole }) {
    if (typeof groupOpenid !== 'string' || groupOpenid.length === 0) return
    if (typeof memberOpenid !== 'string' || memberOpenid.length === 0) return
    // 昵称缺失时不要拿 openid 冒充名字，交给展示层回退成「成员<尾号>」
    const rawName = String(username ?? '').trim()
    const safeName = rawName.length > 0 && rawName !== memberOpenid ? rawName.slice(0, 80) : ''
    const existing = state.members.find((item) => item.groupOpenid === groupOpenid && item.openid === memberOpenid)
    // 新事件没带昵称时保留已经知道的昵称，别把好名字覆盖成空
    const keepName = safeName.length > 0 ? safeName : String(existing?.name ?? '')
    state.members = state.members.filter((item) => !(item.groupOpenid === groupOpenid && item.openid === memberOpenid))
    state.members.push({
      groupOpenid,
      openid: memberOpenid,
      name: keepName,
      role: String(memberRole || existing?.role || ''),
      at: new Date().toISOString(),
      // 保留已经同步到的 QQ号/等级，不能被后续事件清空
      qq: String(existing?.qq ?? ''),
      level: existing?.level,
      qqLevel: existing?.qqLevel,
    })
    if (state.members.length > 5000) state.members = state.members.slice(-5000)
    if (membersPersistTimer === null) {
      membersPersistTimer = setTimeout(() => {
        membersPersistTimer = null
        persistState()
      }, 5000)
      membersPersistTimer.unref?.()
    }
  }

  function resolveReplyLogFile() {
    const value = String(liveConfig.replyLogFile || 'qq-replies.md').trim() || 'qq-replies.md'
    return isAbsolute(value) ? value : join(process.cwd(), value)
  }

  /** 把一次问答写进工作区文件，方便在 DSH 工作区里直接查看。 */
  function appendReplyLogFile(entry) {
    const text = [
      `## ${formatTime(entry.at)} · ${entry.scope === 'group' ? '群' : '私聊'} ${entry.openid}`,
      `问（${entry.askerName || entry.asker || '成员'}）：${entry.question}`,
      `答（${entry.source}）：${entry.answer}`,
      '',
    ].join('\n')
    const targets = [resolveReplyLogFile(), join(DATA_DIR, 'qq-replies.md')]
    for (const file of targets) {
      try {
        mkdirSync(dirname(file), { recursive: true })
        appendFileSync(file, `${text}\n`, 'utf8')
        state.replyLogPath = file
        return
      } catch {
        // 工作区不可写时退到数据目录
      }
    }
  }

  function recordChatReply(entry) {
    state.chatLog.push(entry)
    if (state.chatLog.length > 200) state.chatLog = state.chatLog.slice(-200)
    appendReplyLogFile(entry)
    appendLog({
      at: entry.at,
      scope: entry.scope,
      openid: entry.openid,
      name: 'QQ AI 对话',
      text: entry.answer,
      ok: true,
      kind: 'chat',
    })
  }

  async function fillGroupName(groupOpenid, target) {
    try {
      const info = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/info`)
      const name = String(info?.group_name ?? info?.name ?? '').trim()
      if (name.length > 0) {
        const current = state.targets.find((item) => item.id === target.id)
        if (current) {
          current.name = name.slice(0, 60)
          current.nameResolved = true
          persistState()
          logger.info(`qq-free: 新群名称 ${name}`)
        }
      }
    } catch {
      // 没有群信息权限时保留占位名
    }
  }

  /** 收到新群事件时自动把群加进会话目标，面板下一次轮询就能看到。 */
  // 新发现的群默认「屏蔽全部功能」（只有获取信息恒开），除非调用方显式传 defaultBlock: false。
  function rememberGroupTarget({ groupOpenid, groupName, defaultBlock, botAdded }) {
    const openid = String(groupOpenid ?? '').trim()
    if (!/^[A-Za-z0-9_-]{8,}$/.test(openid)) return
    markGroupMember(openid)
    const existing = state.targets.find((target) => target.scope === 'group' && target.openid === openid)
    if (existing) {
      // 群名以 QQ 最新名称为准：后台改过名、QQ 里又改过名时也要同步回来
      const incomingName = String(groupName ?? '').trim().slice(0, 60)
      if (incomingName.length > 0 && incomingName !== existing.name) {
        logger.info(`qq-free: 群名已更新 ${existing.name || '（空）'} → ${incomingName}`)
        existing.name = incomingName
        existing.nameResolved = true
      }
      if (defaultBlock === true && !state.groupBlocks.some((item) => item.groupOpenid === openid)) {
        state.groupBlocks.push({
          groupOpenid: openid,
          all: true,
          features: [],
          updatedAt: new Date().toISOString(),
          defaultBlocked: true,
        })
      }
      persistState()
      // 机器人是被拉进「已知的群」也要发提示（例如曾退出过、这次又被拉回来）
      if (botAdded === true) safeBackground(sendJoinBanner(openid, existing.name || groupName || ''), '新群开功能提示')
      return
    }
    const target = {
      id: `group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      scope: 'group',
      openid,
      name: String(groupName || '').trim().slice(0, 60) || `QQ 群 ${openid.slice(-6)}`,
      nameResolved: Boolean(groupName),
      auto: true,
      addedAt: new Date().toISOString(),
    }
    state.targets.push(target)
    // 新群默认策略：defaultBlockNewGroups 打开时新群默认关闭全部功能（获取信息恒开）
    const blockNewGroup = defaultBlock === true
      || (defaultBlock !== false && liveConfig.defaultBlockNewGroups === true)
    if (blockNewGroup && !state.groupBlocks.some((item) => item.groupOpenid === openid)) {
      state.groupBlocks.push({
        groupOpenid: openid,
        all: true,
        features: [],
        updatedAt: new Date().toISOString(),
        defaultBlocked: true,
      })
    }
    persistState()
    logger.info(`qq-free: 自动发现新群 ${openid}${blockNewGroup ? '，默认屏蔽全部功能' : ''}`)
    if (!liveConfig.defaultTarget) saveConfigPatch({ defaultTarget: target.id })
    if (!target.nameResolved) safeBackground(fillGroupName(openid, target), '补全群名')
    // 机器人被拉进新群：先发「请联系主人开启功能」，否则群主不知道要授权
    if (botAdded === true) safeBackground(sendJoinBanner(openid, target.name), '新群开功能提示')
  }

  // ── 群成员状态：机器人不在的群，后台不再显示（分群网页链接保持原样） ──────
  const groupMembershipCache = new Map()
  const GROUP_MEMBERSHIP_TTL_MS = 5 * 60_000

  /** 官方 bot_state：200=在群，11293=非群成员，11255=群已注销；其他错误返回 null（不下结论）。 */
  async function checkBotInGroup(groupOpenid, force = false) {
    const cached = groupMembershipCache.get(groupOpenid)
    if (!force && cached !== undefined && Date.now() - cached.at < GROUP_MEMBERSHIP_TTL_MS) return cached.inGroup
    if (!liveConfig.appId || !liveConfig.appSecret) return null
    try {
      const data = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/bot_state`)
      // 2026-12-11 起 bot_state 带 admin_permissions / allow_proactive_msg / recv_msg_setting / member_role：
      // 顺手缓存下来，群信息、/状态、权限自检和事件处理共用
      rememberBotState(groupOpenid, {
        memberOpenid: String(data?.member_openid ?? ''),
        joinedAt: String(data?.joined_at ?? ''),
        role: String(data?.member_role ?? ''),
        allowProactiveMsg: typeof data?.allow_proactive_msg === 'boolean' ? data.allow_proactive_msg : undefined,
        recvScope: String(data?.recv_msg_setting ?? ''),
        adminPermissions: normalizeAdminPermissions(data?.admin_permissions),
      })
      groupMembershipCache.set(groupOpenid, { at: Date.now(), inGroup: true })
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/11293|非群成员|11255|已注销|不存在/.test(message)) {
        groupMembershipCache.set(groupOpenid, { at: Date.now(), inGroup: false })
        return false
      }
      return null
    }
  }

  /** 标记「机器人已不在这个群」：后台目标列表隐藏它，但 state / 分群链接都保留。 */
  function markGroupNotMember(groupOpenid, reason = '') {
    const openid = String(groupOpenid ?? '').trim()
    if (openid.length === 0) return false
    const target = state.targets.find((item) => item.scope === 'group' && item.openid === openid)
    let changed = false
    if (target && target.notMember !== true) {
      target.notMember = true
      target.leftAt = new Date().toISOString()
      changed = true
    }
    if (state.joinBanners[openid] === true) {
      delete state.joinBanners[openid]
      changed = true
    }
    // 这个群的入群验证倒计时停掉，避免给不在的群继续排队处罚
    const pending = state.joinVerifications.filter((item) => item.groupOpenid === openid)
    for (const item of pending) {
      const timer = verificationTimers.get(verificationKey(item.groupOpenid, item.memberOpenid))
      if (timer !== undefined) clearTimeout(timer)
      verificationTimers.delete(verificationKey(item.groupOpenid, item.memberOpenid))
    }
    if (pending.length > 0) {
      state.joinVerifications = state.joinVerifications.filter((item) => item.groupOpenid !== openid)
      changed = true
    }
    if (changed) {
      persistState()
      appendLog({
        at: new Date().toISOString(), scope: 'group', openid, name: target?.name || openid,
        text: `机器人已不在群${reason ? `（${reason}）` : ''}，后台不再显示该群`,
        ok: true, kind: 'group-membership',
      })
      logger.info(`qq-free: 机器人已不在群 ${target?.name || openid}，后台不再显示（链接保留）`)
    }
    groupMembershipCache.set(openid, { at: Date.now(), inGroup: false })
    return changed
  }

  /** 机器人重新进群 / 在群里出现：恢复显示。 */
  function markGroupMember(groupOpenid) {
    const openid = String(groupOpenid ?? '').trim()
    const target = state.targets.find((item) => item.scope === 'group' && item.openid === openid)
    if (target && target.notMember === true) {
      delete target.notMember
      delete target.leftAt
      persistState()
      logger.info(`qq-free: 机器人重新在群 ${target.name || openid}`)
    }
    if (target) groupMembershipCache.set(openid, { at: Date.now(), inGroup: true })
  }

  let membershipSweepBusy = false
  /** 逐个群查 bot_state：不在的群标 notMember；重新进群的恢复显示。 */
  async function sweepGroupMembership({ force = false } = {}) {
    if (membershipSweepBusy) return { checked: 0, hidden: 0, restored: 0 }
    if (!liveConfig.appId || !liveConfig.appSecret) return { checked: 0, hidden: 0, restored: 0 }
    membershipSweepBusy = true
    const stats = { checked: 0, hidden: 0, restored: 0 }
    try {
      const targets = state.targets.filter((item) => item.scope === 'group')
      for (const target of targets) {
        const inGroup = await checkBotInGroup(target.openid, force)
        stats.checked += 1
        if (inGroup === false && markGroupNotMember(target.openid, 'bot_state 检查')) stats.hidden += 1
        else if (inGroup === true && target.notMember === true) {
          markGroupMember(target.openid)
          stats.restored += 1
        }
      }
    } finally {
      membershipSweepBusy = false
    }
    return stats
  }

  // ── 问答库 ───────────────────────────────────────────────────────────────

  let qa = readJson(QA_FILE, [])
  qa = Array.isArray(qa)
    ? qa.filter((entry) => entry && typeof entry.id === 'string' && typeof entry.question === 'string' && typeof entry.answer === 'string')
      .map((entry) => ({
        id: entry.id,
        question: String(entry.question).slice(0, 500),
        answer: String(entry.answer).slice(0, 5000),
        keywords: Array.isArray(entry.keywords) ? entry.keywords.map((k) => String(k).slice(0, 50)).filter(Boolean).slice(0, 10) : [],
        enabled: entry.enabled !== false,
        hits: Number(entry.hits) || 0,
        createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : new Date().toISOString(),
        updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date().toISOString(),
      }))
    : []

  // 清理历史重复条目：同一个问题只保留最新的一条
  {
    const unique = new Map()
    for (const entry of qa) {
      const key = normalizeText(entry.question)
      const previous = unique.get(key)
      if (!previous || String(entry.updatedAt) >= String(previous.updatedAt)) unique.set(key, entry)
    }
    if (unique.size !== qa.length) {
      qa = [...unique.values()]
      saveQa()
    }
  }

  function saveQa() {
    writeJson(QA_FILE, qa)
  }

  /** 归一化：全角转半角、忽略大小写、去掉空白与标点。 */
  function normalizeText(text) {
    return String(text ?? '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\p{P}\p{S}]+/gu, '')
  }

  /** 字符二元组，用于中文短文本的相似度。 */
  function bigrams(text) {
    const set = new Set()
    if (text.length <= 1) {
      if (text.length === 1) set.add(text)
      return set
    }
    for (let index = 0; index < text.length - 1; index += 1) set.add(text.slice(index, index + 2))
    return set
  }

  function diceSimilarity(left, right) {
    const a = bigrams(left)
    const b = bigrams(right)
    if (a.size === 0 || b.size === 0) return 0
    let intersection = 0
    for (const gram of a) if (b.has(gram)) intersection += 1
    return (2 * intersection) / (a.size + b.size)
  }

  /**
   * 严格问答匹配：只用于「关键词触发」模式。
   *
   * 只认两种情况，命中不掺水：
   *   1. 整句（去掉标点空格后）完全等于问题原文
   *   2. 整句完全等于某个关键词，或多个关键词按顺序拼接（允许中间有空格）
   * 不做包含匹配、不做相似度匹配——避免闲聊里带到一个词就误触发。
   */
  function findQaStrictMatch(question) {
    const query = normalizeText(question)
    if (query.length === 0) return null
    for (const entry of qa) {
      if (!entry.enabled) continue
      const target = normalizeText(entry.question)
      if (target.length > 0 && target === query) return { entry, score: 1 }
      const keywords = entry.keywords.map(normalizeText).filter((k) => k.length > 0)
      if (keywords.length === 0) continue
      // 单个关键词整句命中
      if (keywords.some((keyword) => keyword === query)) return { entry, score: 1 }
      // 多个关键词整句拼接命中（顺序拼接，中间可有空格）
      if (keywords.length > 1 && keywords.join('') === query) return { entry, score: 1 }
      // 关键词之间用空格分隔时，query 去掉空格后也能对上
      const joined = keywords.join('')
      const queryNoSpace = query
      if (joined.length > 0 && joined === queryNoSpace) return { entry, score: 1 }
    }
    return null
  }

  /**
   * 按当前触发方式选匹配函数：
   *   keyword → 只做严格关键词匹配（不认模糊）
   *   at      → 只有 @机器人 时才走问答库（用宽松匹配）
   *   both    → @机器人 时宽松匹配；没 @ 时也允许严格关键词匹配
   * @returns {{entry: object, score: number}|null}
   */
  function matchQaForMessage(question, { mentioned = false } = {}) {
    if (liveConfig.chatUseQa === false) return null
    const mode = ['keyword', 'at', 'both'].includes(String(liveConfig.qaTriggerMode))
      ? String(liveConfig.qaTriggerMode)
      : 'both'
    if (mode === 'keyword') return findQaStrictMatch(question)
    if (mode === 'at') return mentioned ? findQaMatch(question) : null
    // both
    return mentioned ? findQaMatch(question) : findQaStrictMatch(question)
  }

  /**
   * 在问答库里找最匹配的一条。
   * 命中规则：原文相同 > 关键词全中 > 互相包含 > 二元组相似度。
   */
  function findQaMatch(question) {
    const query = normalizeText(question)
    if (query.length === 0) return null
    const threshold = Number(liveConfig.qaThreshold) || DEFAULT_CONFIG.qaThreshold
    let best = null
    for (const entry of qa) {
      if (!entry.enabled) continue
      const target = normalizeText(entry.question)
      if (target.length === 0) continue
      const keywords = entry.keywords.map(normalizeText).filter((k) => k.length > 0)
      let score = 0
      if (target === query) score = 1
      else if (keywords.length > 0 && keywords.every((keyword) => query.includes(keyword))) score = 0.95
      else if (target.length >= 2 && (query.includes(target) || target.includes(query))) score = 0.85
      else score = diceSimilarity(query, target)
      if (best === null || score > best.score) best = { entry, score }
    }
    if (best === null || best.score < threshold) return null
    return best
  }

  function qaStats() {
    return {
      count: qa.length,
      enabled: qa.filter((entry) => entry.enabled).length,
      hits: qa.reduce((sum, entry) => sum + (Number(entry.hits) || 0), 0),
      threshold: Number(liveConfig.qaThreshold) || DEFAULT_CONFIG.qaThreshold,
    }
  }

  /**
   * 把问答库渲染进系统提示：不依赖智能体“记得调用工具”，
   * 被 @ 提问时模型始终能看到库里的答案。
   */
  function renderQaLibrary() {
    const entries = qa.filter((entry) => entry.enabled).slice(0, 30)
    if (entries.length === 0) return ''
    const lines = entries.map((entry, index) => {
      const question = entry.question.slice(0, 200)
      const answer = entry.answer.length > 300 ? `${entry.answer.slice(0, 300)}…` : entry.answer
      return `${index + 1}. 问：${question}\n   答：${answer}`
    })
    return '当前问答库（回答用户提问时优先使用这些答案，保持原意，不要编造；没有相近的再用常识回答）：\n'
      + lines.join('\n')
  }

  function addQaEntry({ question, answer, keywords }) {
    const now = new Date().toISOString()
    const entry = {
      id: `qa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      question: String(question ?? '').trim().slice(0, 500),
      answer: String(answer ?? '').trim().slice(0, 5000),
      keywords: Array.isArray(keywords) ? keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 10) : [],
      enabled: true,
      hits: 0,
      createdAt: now,
      updatedAt: now,
    }
    if (entry.question.length === 0) throw new Error('问题不能为空')
    if (entry.answer.length === 0) throw new Error('答案不能为空')
    const duplicate = qa.find((item) => normalizeText(item.question) === normalizeText(entry.question))
    if (duplicate !== undefined) {
      duplicate.answer = entry.answer
      if (entry.keywords.length > 0) duplicate.keywords = entry.keywords
      duplicate.updatedAt = now
      saveQa()
      return { entry: duplicate, updated: true }
    }
    qa.push(entry)
    saveQa()
    return { entry, updated: false }
  }

  function updateQaEntry(id, patch) {
    const entry = qa.find((item) => item.id === id)
    if (entry === undefined) throw new Error('没有找到这条问答')
    if (typeof patch.question === 'string') {
      const question = patch.question.trim().slice(0, 500)
      if (question.length === 0) throw new Error('问题不能为空')
      entry.question = question
    }
    if (typeof patch.answer === 'string') {
      const answer = patch.answer.trim().slice(0, 5000)
      if (answer.length === 0) throw new Error('答案不能为空')
      entry.answer = answer
    }
    if (Array.isArray(patch.keywords)) entry.keywords = patch.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 10)
    if (typeof patch.enabled === 'boolean') entry.enabled = patch.enabled
    entry.updatedAt = new Date().toISOString()
    saveQa()
    return entry
  }

  // ── QQ OpenAPI ───────────────────────────────────────────────────────────

  const tokenCache = new Map()

  async function getAccessToken(cfg) {
    if (!cfg.appId || !cfg.appSecret) {
      throw new Error('还没有配置 QQ 机器人凭据：请在下面填写 AppID / AppSecret，或设置环境变量 QQBOT_APPID、QQBOT_SECRET')
    }
    const cacheKey = `${cfg.appId}:${cfg.appSecret.slice(0, 6)}`
    const cached = tokenCache.get(cacheKey)
    if (cached !== undefined && cached.expiresAt > Date.now() + 60_000) return cached.token
    const response = await fetch('https://bots.qq.com/app/getAppAccessToken', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'dsh-qq-free/1.0' },
      body: JSON.stringify({ appId: cfg.appId, clientSecret: cfg.appSecret }),
      signal: AbortSignal.timeout(15_000),
    })
    const text = await response.text()
    let body = null
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
    if (!response.ok || body === null || typeof body.access_token !== 'string') {
      const detail = body === null ? text.slice(0, 200) : JSON.stringify(body).slice(0, 200)
      throw new Error(`获取 access_token 失败（HTTP ${response.status}）：${detail || '响应为空'}`)
    }
    const expiresAt = Date.now() + (Number(body.expires_in) || 7200) * 1000
    tokenCache.set(cacheKey, { token: body.access_token, expiresAt })
    return body.access_token
  }

  function usageFor(target, day = todayKey()) {
    return Number(state.usage[`${day}|${targetKey(target)}`]) || 0
  }

  function quotaExceeded(target) {
    const limit = Number(liveConfig.dailyLimit) || 0
    return limit > 0 && usageFor(target) >= limit
  }

  /**
   * 主动发送一条文本消息（不带 msg_id，属于「主动消息」，也就是自由发言）。
   * 返回平台响应里的消息 id。
   */
  async function sendText(target, text, meta = {}) {
    const cfg = liveConfig
    const trimmed = String(text ?? '').trim()
    if (trimmed.length === 0) throw new Error('消息内容不能为空')
    // 超过平台单条上限：自动拆成多条依次发送，不丢内容
    // （第一条带 @ / @全体，后面的只发正文，避免重复提醒）
    if (trimmed.length > MAX_TEXT) {
      const chunks = splitLongText(trimmed, MAX_TEXT)
      let firstMessageId = ''
      let sentCount = 0
      for (let index = 0; index < chunks.length; index += 1) {
        const chunkMeta = index === 0
          ? meta
          : { ...meta, mention: '', everyone: false }
        const sent = await sendText(target, chunks[index], chunkMeta)
        sentCount += 1
        if (index === 0) firstMessageId = sent.messageId
      }
      logger.info(`qq-free: 消息超长（${trimmed.length} 字），已分段发送 ${sentCount} 条`)
      return { messageId: firstMessageId, chunks: sentCount, text: trimmed }
    }
    if (target.scope !== 'group' && target.scope !== 'c2c') throw new Error(`未知的会话类型：${target.scope}`)
    if (!target.openid) throw new Error('缺少目标 openid')
    // ignoreBlock：「新群开功能提示」这类必须能发出去的通知，不受「全部屏蔽」限制
    if (target.scope === 'group' && isGroupAllBlocked(target.openid) && meta.ignoreBlock !== true) {
      throw new Error('这个群已屏蔽所有功能，不会发送消息')
    }
    if (quotaExceeded(target) && meta.ignoreDailyLimit !== true) {
      throw new Error(`今天给这个会话的主动消息已达到上限（${liveConfig.dailyLimit} 条），可在「连接与模型」里调高每日配额`)
    }
    const token = await getAccessToken(cfg)
    const base = String(cfg.apiBase || 'https://api.sgroup.qq.com').replace(/\/+$/, '')
    const path = target.scope === 'c2c' ? `/v2/users/${encodeURIComponent(target.openid)}/messages` : `/v2/groups/${encodeURIComponent(target.openid)}/messages`
    const mention = target.scope === 'group' ? String(meta.mention ?? '').trim() : ''
    const everyone = target.scope === 'group' && meta.everyone === true
    if (mention.length > 0 && !/^[A-Za-z0-9_-]{8,}$/.test(mention)) throw new Error('@成员 openid 不合法')
    const mentionName = mention.length > 0
      ? memberDisplayName(state.members.find((item) => item.groupOpenid === target.openid && item.openid === mention)?.name ?? '', mention)
      : ''
    const post = (payload) => fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        authorization: `QQBot ${token}`,
        'content-type': 'application/json',
        'user-agent': 'dsh-qq-free/1.5',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    })
    let response
    let raw = ''
    let body = null
    try {
      const payload = everyone
        ? { markdown: { content: `<qqbot-at-everyone /> ${trimmed}` }, msg_type: 2 }
        : mention.length > 0
          ? { markdown: { content: `<qqbot-at-user id="${mention}"/> ${trimmed}` }, msg_type: 2 }
          : { content: trimmed, msg_type: 0 }
      response = await post(payload)
      raw = await response.text()
      try {
        body = JSON.parse(raw)
      } catch {
        body = null
      }
      // Markdown @ 不可用时退化成「@昵称」文字，至少把消息发出去（@全体不降级，避免假装 @ 了所有人）
      if (!response.ok && mention.length > 0 && !everyone) {
        response = await post({ content: mentionName ? `@${mentionName} ${trimmed}` : trimmed, msg_type: 0 })
        raw = await response.text()
        try {
          body = JSON.parse(raw)
        } catch {
          body = null
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const failure = `调用 QQ 开放平台失败：${message}`
      appendLog({
        at: new Date().toISOString(),
        scope: target.scope,
        openid: target.openid,
        name: target.name || (target.scope === 'c2c' ? '私聊' : '群聊'),
        text: trimmed,
        ok: false,
        error: failure,
        kind: meta.kind || 'manual',
      })
      state.lastError = failure
      throw new Error(failure)
    }
    if (!response.ok) {
      const code = body && (body.code ?? body.err_code)
      const message = (body && body.message) || raw.slice(0, 200) || response.statusText
      const suffix = code !== undefined ? `（平台错误码 ${code}）` : ''
      const failure = `QQ 平台拒绝了这次发送：HTTP ${response.status} ${message}${suffix}`
      appendLog({
        at: new Date().toISOString(),
        scope: target.scope,
        openid: target.openid,
        name: target.name || (target.scope === 'c2c' ? '私聊' : '群聊'),
        text: trimmed,
        ok: false,
        error: failure,
        kind: meta.kind || 'manual',
      })
      state.lastError = failure
      throw new Error(failure)
    }
    const messageId = body && typeof body.id === 'string' ? body.id : ''
    // 引用气泡要的是索引：机器人自己发的消息用响应里的 ext_info.ref_idx（REFIDX_…），
    // 不是 message_id。后面「文字 + 图片」拆两条发时靠它把图片引用到文字那条上。
    const refIdx = body && typeof body.ext_info?.ref_idx === 'string' ? body.ext_info.ref_idx : ''
    // 机器人自己发的群消息也登记进官方消息缓存：群成员引用机器人消息 + 「撤回」时能对上官方 id
    if (target.scope === 'group' && messageId.length > 0) {
      rememberOfficialGroupMessage({
        groupOpenid: target.openid,
        messageId,
        refIndex: refIdx,
        username: '机器人',
        content: trimmed,
        timestamp: new Date().toISOString(),
      })
    }
    const entry = {
      at: new Date().toISOString(),
      scope: target.scope,
      openid: target.openid,
      name: target.name || (target.scope === 'c2c' ? '私聊' : '群聊'),
      text: trimmed,
      ok: true,
      messageId,
      kind: meta.kind || 'manual',
    }
    const key = `${todayKey()}|${targetKey(target)}`
    state.usage[key] = usageFor(target) + 1
    appendLog(entry)
    state.lastError = ''
    return { messageId, refIdx, entry }
  }

  const MEDIA_LABELS = { 1: '图片', 2: '视频', 3: '语音', 4: '文件' }

  /**
   * 发送图片/视频/语音/文件：先上传拿 file_info，再发 msg_type=7。
   * 支持 http(s) URL（平台代下载）或本地路径（<=5MB，base64 直传）。
   */
  async function sendMedia(target, options = {}) {
    const cfg = liveConfig
    if (target.scope !== 'group' && target.scope !== 'c2c') throw new Error(`未知的会话类型：${target.scope}`)
    if (!target.openid) throw new Error('缺少目标 openid')
    if (target.scope === 'group' && isGroupAllBlocked(target.openid)) throw new Error('这个群已屏蔽所有功能，不会发送媒体')
    if (quotaExceeded(target) && options.ignoreDailyLimit !== true) {
      throw new Error(`今天给这个会话的主动消息已达到上限（${liveConfig.dailyLimit} 条），可在「连接与模型」里调高每日配额`)
    }
    const fileType = [1, 2, 3, 4].includes(Number(options.type)) ? Number(options.type) : 1
    const token = await getAccessToken(cfg)
    const base = String(cfg.apiBase || 'https://api.sgroup.qq.com').replace(/\/+$/, '')
    const targetPath = target.scope === 'c2c'
      ? `/v2/users/${encodeURIComponent(target.openid)}`
      : `/v2/groups/${encodeURIComponent(target.openid)}`

    let payload
    let label
    if (typeof options.path === 'string' && options.path.trim().length > 0) {
      const absPath = resolve(options.path.trim())
      let info
      try {
        info = statSync(absPath)
      } catch {
        throw new Error(`本地文件不存在或不可读：${absPath}`)
      }
      if (!info.isFile()) throw new Error('本地路径不是文件')
      if (info.size > 5 * 1024 * 1024) throw new Error('本地文件超过 5MB，请改用可访问的 http(s) URL')
      payload = { file_type: fileType, file_name: basename(absPath), file_data: readFileSync(absPath).toString('base64') }
      label = basename(absPath)
    } else if (typeof options.data === 'string' && options.data.length > 0) {
      const data = options.data.replace(/^data:[^;]+;base64,/i, '')
      const size = Math.floor((data.length * 3) / 4)
      if (size > 5 * 1024 * 1024) throw new Error('上传文件超过 5MB，QQ 接口不接受')
      const fileName = String(options.fileName || 'upload').slice(0, 120)
      payload = { file_type: fileType, file_name: fileName, file_data: data }
      label = fileName
    } else {
      const url = String(options.url ?? '').trim()
      if (!/^https?:\/\//i.test(url)) throw new Error('请填写 http(s) 媒体 URL 或本地文件路径')
      payload = { file_type: fileType, url }
      label = url
    }

    const uploadRes = await fetch(`${base}${targetPath}/files`, {
      method: 'POST',
      headers: { authorization: `QQBot ${token}`, 'content-type': 'application/json', 'user-agent': 'dsh-qq-free/1.6' },
      body: JSON.stringify({ ...payload, srv_send_msg: false }),
      signal: AbortSignal.timeout(60_000),
    })
    const uploadRaw = await uploadRes.text()
    let uploadBody = null
    try {
      uploadBody = JSON.parse(uploadRaw)
    } catch {
      uploadBody = null
    }
    if (!uploadRes.ok || !uploadBody || typeof uploadBody.file_info !== 'string') {
      const message = uploadBody?.message || uploadRaw.slice(0, 200)
      throw new Error(`媒体上传失败：HTTP ${uploadRes.status} ${message}`)
    }

    const sendRes = await fetch(`${base}${targetPath}/messages`, {
      method: 'POST',
      headers: { authorization: `QQBot ${token}`, 'content-type': 'application/json', 'user-agent': 'dsh-qq-free/1.6' },
      body: JSON.stringify({ media: { file_info: uploadBody.file_info }, msg_type: 7 }),
      signal: AbortSignal.timeout(30_000),
    })
    const sendRaw = await sendRes.text()
    let sendBody = null
    try {
      sendBody = JSON.parse(sendRaw)
    } catch {
      sendBody = null
    }
    if (!sendRes.ok) {
      const message = sendBody?.message || sendRaw.slice(0, 200)
      throw new Error(`媒体发送失败：HTTP ${sendRes.status} ${message}`)
    }
    const messageId = sendBody && typeof sendBody.id === 'string' ? sendBody.id : ''
    if (target.scope === 'group' && messageId.length > 0) {
      rememberOfficialGroupMessage({
        groupOpenid: target.openid,
        messageId,
        refIndex: sendBody && typeof sendBody.ext_info?.ref_idx === 'string' ? sendBody.ext_info.ref_idx : '',
        username: '机器人',
        content: `[${MEDIA_LABELS[fileType]}]`,
        timestamp: new Date().toISOString(),
      })
    }
    state.usage[`${todayKey()}|${targetKey(target)}`] = usageFor(target) + 1
    appendLog({
      at: new Date().toISOString(),
      scope: target.scope,
      openid: target.openid,
      name: target.name || (target.scope === 'c2c' ? '私聊' : '群聊'),
      text: `[${MEDIA_LABELS[fileType]}] ${label}`,
      ok: true,
      messageId,
      kind: 'media',
    })
    return { messageId, fileInfo: uploadBody.file_info, type: fileType, label }
  }

  // ── 头像：OneBot 拿 QQ 号 → QQ 头像直链 → 和文字并成一条消息 ─────────────

  /** 头像直链：QQ 号来自 OneBot（OneBot 本身没有头像接口），头像用 QQ 官方头像地址。 */
  function avatarFromQq(qq) {
    return qqAvatarUrl(qq, 640)
  }

  /** 群/私聊消息的通用 POST，返回平台响应体；失败抛出可读错误。 */
  async function postTargetMessage(target, payload) {
    const cfg = liveConfig
    const token = await getAccessToken(cfg)
    const base = String(cfg.apiBase || 'https://api.sgroup.qq.com').replace(/\/+$/, '')
    const path = target.scope === 'c2c'
      ? `/v2/users/${encodeURIComponent(target.openid)}/messages`
      : `/v2/groups/${encodeURIComponent(target.openid)}/messages`
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { authorization: `QQBot ${token}`, 'content-type': 'application/json', 'user-agent': 'dsh-qq-free/1.7' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    })
    const raw = await response.text()
    let body = null
    try {
      body = JSON.parse(raw)
    } catch {
      body = null
    }
    if (!response.ok) {
      const code = body && (body.code ?? body.err_code)
      const message = (body && body.message) || raw.slice(0, 200) || response.statusText
      throw new Error(`QQ 平台拒绝了这次发送：HTTP ${response.status} ${message}${code !== undefined ? `（平台错误码 ${code}）` : ''}`)
    }
    return body
  }

  /**
   * 上传一张图片，只拿 file_info，不单独发消息。
   * 支持 http(s) 直链（平台代下载）或本地文件路径 / Buffer（base64 直传，≤5MB）。
   */
  async function uploadImageFile(target, source) {
    const cfg = liveConfig
    if (target.scope !== 'group' && target.scope !== 'c2c') throw new Error(`未知的会话类型：${target.scope}`)
    if (!target.openid) throw new Error('缺少目标 openid')
    let payload
    if (Buffer.isBuffer(source)) {
      if (source.length === 0) throw new Error('图片内容为空')
      if (source.length > 5 * 1024 * 1024) throw new Error('图片超过 5MB，没法直传')
      payload = { file_type: 1, file_name: 'image.png', file_data: source.toString('base64') }
    } else if (source !== null && typeof source === 'object' && typeof source.path === 'string') {
      const absPath = resolve(source.path)
      let info
      try {
        info = statSync(absPath)
      } catch {
        throw new Error(`本地图片不存在：${absPath}`)
      }
      if (!info.isFile()) throw new Error('本地路径不是文件')
      if (info.size > 5 * 1024 * 1024) throw new Error('本地图片超过 5MB，没法直传')
      payload = { file_type: 1, file_name: basename(absPath), file_data: readFileSync(absPath).toString('base64') }
    } else {
      const value = String(source ?? '').trim()
      if (!/^https?:\/\//i.test(value)) throw new Error('图片地址不是 http(s) 链接')
      payload = { file_type: 1, url: value }
    }
    const token = await getAccessToken(cfg)
    const base = String(cfg.apiBase || 'https://api.sgroup.qq.com').replace(/\/+$/, '')
    const targetPath = target.scope === 'c2c'
      ? `/v2/users/${encodeURIComponent(target.openid)}`
      : `/v2/groups/${encodeURIComponent(target.openid)}`
    const response = await fetch(`${base}${targetPath}/files`, {
      method: 'POST',
      headers: { authorization: `QQBot ${token}`, 'content-type': 'application/json', 'user-agent': 'dsh-qq-free/1.7' },
      body: JSON.stringify({ ...payload, srv_send_msg: false }),
      signal: AbortSignal.timeout(60_000),
    })
    const raw = await response.text()
    let body = null
    try {
      body = JSON.parse(raw)
    } catch {
      body = null
    }
    if (!response.ok || body === null || typeof body.file_info !== 'string') {
      const message = (body && body.message) || raw.slice(0, 200) || response.statusText
      throw new Error(`图片上传失败：HTTP ${response.status} ${message}`)
    }
    return body.file_info
  }

  /** 用量 +1 并写一条发送记录（合并消息和普通文字共用）。 */
  function recordSent(target, text, messageId, kind) {
    const key = `${todayKey()}|${targetKey(target)}`
    state.usage[key] = usageFor(target) + 1
    appendLog({
      at: new Date().toISOString(),
      scope: target.scope,
      openid: target.openid,
      name: target.name || (target.scope === 'c2c' ? '私聊' : '群聊'),
      text,
      ok: true,
      messageId,
      kind: kind || 'manual',
    })
  }

  /**
   * 「文字 + 头像」放在同一条消息里：用 Markdown 消息（msg_type=2）内嵌头像图片。
   * 平台拒绝合并（或图片转存失败）时退回「文字一条 → 头像一条，并引用前面那条文字」，
   * 绝不发两条互不相干的。
   * @returns {'one'|'quoted'|'text'} 文字最终怎么送出去的
   */
  async function sendTextWithAvatar(target, text, avatar, meta = {}) {
    const trimmed = String(text ?? '').trim()
    if (trimmed.length === 0) throw new Error('消息内容不能为空')
    if (target.scope !== 'group' && target.scope !== 'c2c') throw new Error(`未知的会话类型：${target.scope}`)
    if (!target.openid) throw new Error('缺少目标 openid')
    if (target.scope === 'group' && isGroupAllBlocked(target.openid)) throw new Error('这个群已屏蔽所有功能，不会发送消息')
    if (quotaExceeded(target) && meta.ignoreDailyLimit !== true) {
      throw new Error(`今天给这个会话的主动消息已达到上限（${liveConfig.dailyLimit} 条），可在「连接与模型」里调高每日配额`)
    }
    try {
      // avatar 为空时不带图，只发文字（此时也要支持 keyboard）
      const bodyContent = avatar.length > 0
        ? avatarMarkdown(trimmed, avatar)
        : trimmed.split('\n').map((line) => line.trim()).filter((line) => line.length > 0)
          .map((line) => line.replace(/[[\]]/g, (char) => (char === '[' ? '［' : '］'))).join('\n\n')
      const body = await postTargetMessage(target, {
        msg_type: 2,
        markdown: { content: bodyContent, force_verify_image_resource: true },
        ...(meta.keyboard ? { keyboard: meta.keyboard } : {}),
      })
      const messageId = body && typeof body.id === 'string' ? body.id : ''
      // 机器人自己发的图文消息也登记官方 id / 引用索引，之后被引用 + 「撤回」时能对上
      if (target.scope === 'group' && messageId.length > 0) {
        rememberOfficialGroupMessage({
          groupOpenid: target.openid,
          messageId,
          refIndex: body && typeof body.ext_info?.ref_idx === 'string' ? body.ext_info.ref_idx : '',
          username: '机器人',
          content: trimmed,
          timestamp: new Date().toISOString(),
        })
      }
      recordSent(target, trimmed, messageId, meta.kind)
      return 'one'
    } catch (error) {
      logger.warn(`qq-free: 图文合并消息被拒绝，改为「文字 + 引用头像」: ${error instanceof Error ? error.message : String(error)}`)
    }
    // 分开就只能引用：先发文字，再发引用那条文字的头像
    const sent = await sendText(target, trimmed, meta)
    try {
      const fileInfo = await uploadImageFile(target, avatar)
      // 引用要填索引（REFIDX_…）：别拿 messageId 充数，平台不认，气泡不会出现
      const quoteId = String(sent.refIdx ?? '').trim()
      await postTargetMessage(target, {
        msg_type: 7,
        media: { file_info: fileInfo },
        ...(quoteId.length > 0 ? { message_reference: { message_id: quoteId } } : {}),
      })
      return 'quoted'
    } catch (error) {
      logger.warn(`qq-free: 引用头像发送失败: ${error instanceof Error ? error.message : String(error)}`)
    }
    return 'text'
  }

  async function sendTargets(input, text, meta = {}) {
    const targets = resolveTargets(input)
    const results = []
    for (const target of targets) {
      const sent = await sendText(target, text, meta)
      results.push({ target, messageId: sent.messageId })
    }
    return results
  }

  async function sendMediaTargets(input, options, caption, mention) {
    const targets = resolveTargets(input)
    const results = []
    for (const target of targets) {
      const media = await sendMedia(target, options)
      results.push({ target, messageId: media.messageId, label: media.label })
      if (typeof caption === 'string' && caption.trim().length > 0) {
        await sendText(target, caption, { kind: 'media-caption', mention })
      }
    }
    return results
  }

  // ── DeepSeek / LLM ───────────────────────────────────────────────────────

  function getLlm() {
    const llm = ctx.get('llm')
    if (!llm || typeof llm.stream !== 'function') {
      throw new Error('当前 profile 没有可用的 llm 服务，无法调用 DeepSeek')
    }
    return llm
  }

  function providerIds() {
    try {
      const llm = ctx.get('llm')
      if (!llm || typeof llm.listProviders !== 'function') return []
      const list = llm.listProviders()
      if (!Array.isArray(list)) return []
      return list
        .map((item) => (item && typeof item === 'object' ? { id: String(item.id ?? ''), name: String(item.name ?? item.id ?? '') } : null))
        .filter((item) => item !== null && item.id.length > 0)
    } catch {
      return []
    }
  }

  function personaText() {
    const persona = String(liveConfig.persona ?? '').trim()
    return persona.length > 0 ? persona : DEFAULT_PERSONA
  }

  const DEFAULT_CHAT_AGENT_PERSONA = '你是一个群聊里的智能体助手，像真人一样自然接话：简短、口语化、有自己的判断，不端着，不机械列点；聊闲天时轻松一点，别长篇大论，也不要主动暴露自己是模型。'

  async function desktopAgentReply(question) {
    const agents = ctx.get('agents')
    if (!agents || typeof agents.list !== 'function') {
      throw new Error('当前 profile 没有可用的 agents 服务')
    }
    const qqWorkspace = join(process.env.USERPROFILE || homedir(), 'Desktop', 'qq对话')
    const isQqWorkspace = (cwdValue) => {
      const cwd = String(cwdValue ?? '')
      return cwd === qqWorkspace || cwd.endsWith('qq对话') || cwd.endsWith('QQ对话') || cwd.includes('qq对话') || cwd.includes('QQ对话')
    }
    // QQ 对话固定用同一个会话：以前每次提问都新建 session-qq-<时间戳>，会话越积越多（最多见过 359 个），
    // 既拖慢 DSH 启动，也把内存堆满。现在固定 sessionId，没有就建一次，之后一直复用。
    const fixedSessionId = 'session-qq-free-chat'
    let handle = null
    let agent = agents.list().find((item) => item?.session?.id === fixedSessionId || isQqWorkspace(item?.session?.meta?.cwd))
    if (!agent) {
      const sessions = ctx.get('sessions')
      const list = typeof sessions?.list === 'function' ? sessions.list() : []
      const target = list.find((item) => item?.id === fixedSessionId) ?? list.find((item) => isQqWorkspace(item?.meta?.cwd))
      if (target && typeof agents.resume === 'function') {
        try {
          handle = await agents.resume({ sessionId: target.id })
          agent = handle.agent
        } catch (error) {
          logger.warn(`qq-free: 恢复 QQ 对话会话失败: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    if (!agent && typeof agents.get === 'function') {
      try {
        const found = agents.get(fixedSessionId)
        if (found) agent = found
      } catch {
        // 没找到就继续
      }
    }
    if (!agent && typeof agents.create === 'function') {
      const current = agents.get?.(process.env.DSH_SESSION_ID)
      const selected = current?.model?.current?.()
      try {
        handle = await agents.create({
          sessionId: fixedSessionId,
          meta: { cwd: qqWorkspace, agentPreset: 'standard' },
          ...(selected ? { agentOptions: { provider: selected.provider, model: selected.model } } : {}),
        })
        agent = handle.agent
      } catch (error) {
        // 会话可能已经存在（并发创建），再放开一次
        try {
          handle = await agents.resume({ sessionId: fixedSessionId })
          agent = handle.agent
        } catch {
          throw error
        }
      }
    }
    if (!agent || typeof agent.followup !== 'function' || typeof agent.whenIdle !== 'function') {
      throw new Error('QQ 对话工作区没有打开的会话')
    }
    try {
      const session = agent.session
      const beforeSeq = Number(session?.seq) || 0
      agent.followup({
        content: [{
          type: 'text',
          text: `[QQ 群问题] ${question}\n\n请直接回答这个问题，只输出要发回 QQ 的最终回答，不要写分析过程。`,
        }],
        source: { kind: 'user' },
      })
      await new Promise((resolve) => setTimeout(resolve, 60))
      await Promise.race([
        agent.whenIdle(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('QQ 对话工作区超时')), 120_000)),
      ])
      const events = session?.snapshotEvents?.() ?? []
      for (let index = events.length - 1; index >= 0; index -= 1) {
        const event = events[index]
        if (!event || Number(event.seq) <= beforeSeq || event.type !== 'assistant/message') continue
        const data = event.data ?? {}
        const content = Array.isArray(data.content) ? data.content : Array.isArray(data.message?.content) ? data.message.content : []
        const text = content
          .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('')
          .trim()
        if (text.length > 0) return text
      }
      const messages = session?.deriveMessages?.() ?? []
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index]
        if (!message || message.role !== 'assistant') continue
        const text = (Array.isArray(message.content) ? message.content : [])
          .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('')
          .trim()
        if (text.length > 0) return text
      }
      throw new Error('工作区 QQ 对话没有返回文本')
    } finally {
      if (handle !== null) await handle.dispose().catch(() => {})
    }
  }

  /** 先用一个小模型调用判断：这句话是在提问/求助，还是纯闲聊。 */
  async function classifyQuestion(text) {
    const value = String(text ?? '').trim()
    if (value.length === 0) return false
    try {
      const result = await generateText({
        system: '你是意图分类器。判断用户这句话是不是在提问、求助或询问信息。只输出一个词：QUESTION 或 CHAT。',
        prompt: value,
        maxTokens: 8,
      })
      return /question/i.test(result)
    } catch {
      // 判断失败时保守地按提问处理，保证走 DeepSeek 回答
      return true
    }
  }

  /** 调用模型，返回纯文本。 */
  async function generateText({ system, prompt, maxTokens = 400 }) {
    const llm = getLlm()
    const provider = String(liveConfig.provider || 'deepseek-account')
    const model = String(liveConfig.model || 'deepseek-flash')
    const attempt = async () => {
      let output = ''
      let failure = null
      const stream = llm.stream({
        provider,
        model,
        system,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        maxTokens,
      })
      for await (const chunk of stream) {
        if (chunk === null || typeof chunk !== 'object') continue
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') output += chunk.text
        if (chunk.type === 'finish' && chunk.reason && (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted')) {
          failure = chunk.reason.failure ?? { message: '模型调用失败', code: 'UNKNOWN' }
        }
      }
      if (failure !== null) {
        throw new Error(`DeepSeek 调用失败（${failure.code ?? 'ERROR'}）：${failure.message ?? '未知错误'}`)
      }
      return output.trim()
    }
    // 模型偶尔会返回空文本（触发内容过滤/抽风），重试一次再失败才报错
    let text = ''
    for (let round = 0; round < 2 && text.length === 0; round += 1) {
      text = await attempt()
    }
    if (text.length === 0) throw new Error('DeepSeek 没有返回文本')
    return text
  }

  function stripQuotes(text) {
    return text
      .replace(/^```[a-zA-Z]*\n?/, '')
      .replace(/```$/, '')
      .trim()
      .replace(/^["'“”‘’「」]+|["'“”‘’「」]+$/g, '')
      .trim()
  }

  async function composeLine(topic) {
    const subject = String(topic ?? '').trim()
    const prompt = subject.length > 0
      ? `现在轮到你在群里主动开口。围绕「${subject}」说一句话。要求：口语化、自然、不超过 60 字，不要 @ 任何人，不要解释你在做什么，不要加引号。`
      : '现在轮到你在群里主动开口。随便聊一个轻松的话题，或者抛出一个能让大家接话的问题。要求：口语化、自然、不超过 60 字，不要 @ 任何人，不要解释你在做什么，不要加引号。'
    return stripQuotes(await generateText({ system: personaText(), prompt, maxTokens: 200 }))
  }

  // ── 入群欢迎 / 群管理 ───────────────────────────────────────────────────

  /** 每个群独立的欢迎设置；没单独设置过的群沿用全局默认。 */
  function getGroupWelcome(groupOpenid) {
    // 群功能开关是硬门槛：开关关着，单群配置再开也不生效
    const featureOn = featureEnabled(groupOpenid, 'welcome')
    const perGroup = state.groupWelcomes[groupOpenid]
    if (perGroup && typeof perGroup === 'object') {
      return {
        enabled: featureOn && perGroup.enabled === true,
        text: String(perGroup.text ?? ''),
        perGroup: true,
        updatedAt: perGroup.updatedAt || '',
        featureOn,
      }
    }
    return {
      enabled: featureOn,
      text: String(liveConfig.welcomeText ?? ''),
      perGroup: false,
      updatedAt: '',
      featureOn,
    }
  }

  /** 保存某个群的欢迎设置（面板、主网页、分群网页都走这里）。 */
  function saveGroupWelcome({ groupOpenid, enabled, text }) {
    const openid = assertGroupOpenid(groupOpenid)
    state.groupWelcomes[openid] = {
      enabled: enabled === true,
      text: String(text ?? '').slice(0, 1000),
      updatedAt: new Date().toISOString(),
    }
    persistState()
    // 注意：这里**不**去改群功能开关。群功能开关是总闸，单群欢迎只是它的从属配置，
    // 从属配置不能反过来打开总闸（否则用户关掉功能后，保存一次单群设置又被打开）。
    return getGroupWelcome(openid)
  }

  /**
   * 新成员入群时用 OneBot 补官方接口不开放的数据：QQ号 / QQ等级 / 头像。
   * 官方入群事件只给 openid，用「入群时间 ±5 秒唯一」在 OneBot 成员列表里找到这个人。
   */
  async function resolveOneBotJoinInfo(groupOpenid, joinTimestamp, nameHint = '') {
    const empty = { qq: '', qqLevel: NaN, level: NaN, avatar: '', name: '' }
    if (napcatClient.status().connected !== true) {
      logger.warn('qq-free: 入群欢迎没补 QQ号：OneBot 未连接')
      return empty
    }
    try {
      const groups = await napcatGroups()
      const target = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)
      const groupId = target ? await resolveNapcatGroupIdSmart(target, groups) : ''
      if (groupId.length === 0) {
        logger.warn(`qq-free: 入群欢迎没补 QQ号：群名没对上 OneBot 群（${groupOpenid} → "${target?.name ?? ''}"）`)
        return empty
      }
      const joinSeconds = joinTimeSeconds(joinTimestamp)
      let qq = ''
      let displayName = ''
      // 4.1 优先：刚才那个 OneBot 入群通知（同一群、入群时间相差 3 分钟内，取最近的一条）
      const recent = recentOneBotIncreases
        .filter((item) => item.groupId === groupId && item.used !== true)
        .map((item) => ({ item, delta: Math.abs(item.at - joinSeconds) }))
        .filter((entry) => joinSeconds <= 0 || entry.delta <= 180)
        .sort((a, b) => a.delta - b.delta)
      logger.info(`qq-free: 入群欢迎解析：群 ${groupId}，入群时间 ${joinSeconds}，OneBot 入群通知 ${recentOneBotIncreases.length} 条（本群未用 ${recent.length}）`)
      if (recent.length > 0 && (recent.length === 1 || recent[0].delta < recent[1].delta)) {
        recent[0].item.used = true
        qq = recent[0].item.qq
        logger.info(`qq-free: 入群欢迎匹配到 OneBot 入群通知 QQ ${qq}（误差 ${recent[0].delta} 秒）`)
      }
      // 4.2 兜底：没收到 OneBot 入群通知时，按「入群时间 ±5 秒唯一」在 OneBot 成员列表里找（只在入群时按需查一次）
      if (qq.length === 0) {
        try {
          const members = await napcatClient.listMembers(groupId)
          const found = joinSeconds > 0
            ? members.filter((member) => Math.abs((Number(member?.join_time) || 0) - joinSeconds) <= 5)
            : []
          if (found.length === 1) {
            qq = String(found[0].user_id ?? '')
            displayName = String(found[0].card ?? '').trim() || String(found[0].nickname ?? '').trim()
            logger.info(`qq-free: 入群欢迎按入群时间匹配到 OneBot 成员 QQ ${qq}`)
          }
        } catch {
          // 成员列表拉取失败就保持未知
        }
      }
      if (qq.length === 0) {
        logger.info(`qq-free: 入群欢迎没补到 QQ号：OneBot 未推送入群通知，成员列表也没按入群时间匹配到`)
        return empty
      }
      if (!/^\d{5,}$/.test(qq)) return empty
      let qqLevel = NaN
      let level = NaN
      try {
        const info = await napcatClient.getMemberInfo(groupId, qq)
        if (info) {
          const qqLevelValue = Number(info.qq_level)
          // 0 也是有效等级（新号/活跃天数不足）
          if (Number.isFinite(qqLevelValue) && qqLevelValue >= 0) qqLevel = qqLevelValue
          const levelValue = Number(info.level)
          if (Number.isFinite(levelValue)) level = levelValue
          if (displayName.length === 0) {
            displayName = String(info.card ?? '').trim() || String(info.nickname ?? '').trim()
          }
        }
      } catch {
        // 详情失败再用资料卡兜底
      }
      if (!qqLevelKnown(qqLevel)) {
        try {
          const stranger = await napcatClient.getStrangerInfo(qq)
          const raw = stranger?.qqLevel ?? stranger?.qq_level ?? stranger?.level
          if (raw !== undefined && raw !== null && raw !== '') {
            const value = Number(raw)
            if (Number.isFinite(value) && value >= 0) qqLevel = value
          }
        } catch {
          // 保持未知
        }
      }
      if (qqLevelKnown(qqLevel)) state.napcatLevels[qq] = Number(qqLevel)
      return { qq, qqLevel, level, avatar: qqAvatarUrl(qq), name: displayName }
    } catch (error) {
      logger.warn(`qq-free: 入群欢迎解析失败：${error instanceof Error ? error.message : String(error)}`)
      return empty
    }
  }

  /**
   * 机器人被拉进新群时，先主动发一条「请联系主人开启功能」。
   *
   * 为什么要这样：新群默认是「全部屏蔽」状态，群主不看到这句话就不知道要来找主人开权限。
   * 这条消息**不受任何群功能开关限制**（新群正是全关状态），也不占用每日主动配额。
   * 同一个群只发一次（`state.joinBanners`），机器人退了再进也不重复刷。
   */
  async function sendJoinBanner(groupOpenid, groupName = '') {
    if (liveConfig.joinBannerEnabled === false) return
    const openid = String(groupOpenid ?? '').trim()
    if (openid.length === 0) return
    if (state.joinBanners[openid] === true) return
    const text = String(liveConfig.joinBannerText ?? '').trim() || '请加主人3645411938开启功能'
    state.joinBanners[openid] = true
    persistState()
    const target = { scope: 'group', openid, name: groupName || '' }
    try {
      await sendText(target, text, { kind: 'join-banner', ignoreDailyLimit: true, ignoreBlock: true })
      appendLog({
        at: new Date().toISOString(),
        scope: 'group',
        openid,
        name: groupName || '新群',
        text,
        ok: true,
        kind: 'join-banner',
      })
      logger.info(`qq-free: 已向新群 ${groupName || openid} 发送开功能提示`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // 发送失败不记「已发过」，下次事件还能再试
      delete state.joinBanners[openid]
      persistState()
      appendLog({
        at: new Date().toISOString(),
        scope: 'group',
        openid,
        name: groupName || '新群',
        text: '新群开功能提示发送失败',
        ok: false,
        error: message,
        kind: 'join-banner',
      })
      logger.warn(`qq-free: 新群开功能提示发送失败 ${message}`)
    }
  }

  async function sendWelcome(data) {
    const groupOpenid = String(data.group_openid ?? '')
    const memberOpenid = String(data.member_openid ?? '')
    if (groupOpenid.length === 0) return
    if (isGroupFeatureBlocked(groupOpenid, 'welcome')) return
    const welcome = getGroupWelcome(groupOpenid)
    if (!welcome.enabled) return
    // 官方事件和 OneBot 兜底可能同时触发同一次入群：不同来源在 8 秒内只发一条欢迎
    const fromOneBot = data.fromOneBot === true
    const last = lastWelcomeSentAt.get(groupOpenid)
    if (last && Date.now() - last.at < 8_000 && last.fromOneBot !== fromOneBot) {
      logger.info('qq-free: 8 秒内已经发过本群欢迎（另一个来源），跳过重复发送')
      return
    }
    // 同一成员 30 秒内只发一条欢迎（openid / QQ号 / 昵称任一匹配）
    const dedupKeys = welcomeDedupKeys(data)
    const nowWelcome = Date.now()
    if (dedupKeys.some((key) => nowWelcome - (Number(recentWelcomeKeys.get(key)) || 0) < 30_000)) {
      logger.info('qq-free: 30 秒内已经给这个成员发过欢迎，跳过重复发送')
      return
    }
    lastWelcomeSentAt.set(groupOpenid, { fromOneBot, at: nowWelcome })
    for (const key of dedupKeys) recentWelcomeKeys.set(key, nowWelcome)
    if (recentWelcomeKeys.size > 1000) {
      for (const [key, at] of recentWelcomeKeys) if (nowWelcome - at > 60_000) recentWelcomeKeys.delete(key)
    }
    let text = String(welcome.text ?? '').trim()
    if (text.length === 0) return
    text = text
      .replaceAll('{member_openid}', memberOpenid)
      .replaceAll('{group_openid}', groupOpenid)
      .replaceAll('{member}', memberOpenid)
    const joinTimestamp = String(data.timestamp ?? new Date().toISOString())
    const hintName = String(data.username ?? data.member_nickname ?? '').trim()
    // 官方不开放的资料（QQ号 / QQ等级 / 头像）用 OneBot 补；OneBot 侧已经拿到 QQ号 时直接用
    const suppliedQq = String(data.qq ?? '').trim()
    let oneBot = /^\d{5,}$/.test(suppliedQq)
      ? {
        qq: suppliedQq,
        qqLevel: qqLevelKnown(data.qqLevel) ? Number(data.qqLevel) : NaN,
        level: Number(data.level),
        avatar: qqAvatarUrl(suppliedQq),
        name: String(data.username ?? '').trim(),
      }
      : null
    if (oneBot === null && napcatClient.status().connected === true) {
      // 官方入群事件可能比 OneBot 的入群通知/成员列表更早到：最多等约 6 秒再发欢迎
      for (let attempt = 0; attempt < 3; attempt += 1) {
        oneBot = await resolveOneBotJoinInfo(groupOpenid, joinTimestamp, hintName).catch(() => null)
        if (oneBot !== null && String(oneBot.qq ?? '').length > 0) break
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 2000))
      }
    }
    const qq = String(oneBot?.qq ?? '').trim()
    const qqLevel = oneBot?.qqLevel
    const avatar = String(oneBot?.avatar ?? '').trim()
    const displayName = hintName || String(oneBot?.name ?? '').trim()
    // 官方事件一开始没带昵称/QQ号：补全后再按 QQ号/昵称查一次，避免和 OneBot 兜底发的欢迎重复
    const resolvedWelcomeKeys = []
    if (/^\d{5,}$/.test(qq)) resolvedWelcomeKeys.push(`${groupOpenid}:q:${qq}`)
    if (displayName.length > 0) resolvedWelcomeKeys.push(`${groupOpenid}:n:${displayName.toLowerCase()}`)
    const newKeys = resolvedWelcomeKeys.filter((key) => !dedupKeys.includes(key))
    if (newKeys.some((key) => Date.now() - (Number(recentWelcomeKeys.get(key)) || 0) < 30_000)) {
      logger.info('qq-free: 补全昵称/QQ号后发现 30 秒内已经发过欢迎，跳过重复发送')
      return
    }
    for (const key of newKeys) recentWelcomeKeys.set(key, Date.now())
    // 按用户要求：入群欢迎不 @ 新成员（只发头像 + 资料文字）
    const lines = [text]
    if (displayName.length > 0) lines.push(`昵称：${displayName}`)
    lines.push(`QQ号：${qq.length > 0 ? qq : '未知'}`)
    lines.push(`QQ等级：${formatQqLevel(qqLevel)}`)
    const joinTimeText = formatJoinTime(joinTimestamp)
    if (joinTimeText.length > 0) lines.push(`入群时间：${joinTimeText}`)
    const body = lines.join('\n')
    try {
      if (avatar.length > 0) {
        // 头像 + 欢迎信息合成同一条消息
        await sendTextWithAvatar({ scope: 'group', openid: groupOpenid, name: '入群欢迎' }, body, avatar, { kind: 'welcome', ignoreDailyLimit: true })
      } else {
        await sendText({ scope: 'group', openid: groupOpenid, name: '入群欢迎' }, body, {
          kind: 'welcome',
          ignoreDailyLimit: true,
        })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const groupName = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)?.name || '未知群'
      // 按用户要求：所有消息都由机器人（官方）发送，不再用 OneBot 账号代发
      const hint = /40034105|主动消息/.test(message)
        ? '（平台限制：官方机器人没有该群的主动消息权限/额度，需要在 QQ 开放平台开通或等额度恢复）'
        : (/40054002|被禁言/.test(message) ? '（机器人在该群被禁言，解除禁言后才能发欢迎）' : '')
      state.lastError = `欢迎消息发送失败：${message}`
      persistState()
      appendLog({
        at: new Date().toISOString(),
        scope: 'group',
        openid: groupOpenid,
        name: groupName,
        text: `群 ${groupName} 的入群欢迎发送失败：${message}${hint}`,
        ok: false,
        error: message,
        kind: 'welcome',
      })
      logger.warn(`qq-free: 欢迎消息发送失败（群 ${groupName}）: ${message}`)
    }
  }

  /** 入群问答答案比对：全角半角、空格、大小写都不影响。 */
  function normalizeAnswer(value) {
    return String(value ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase()
  }

  function getJoinAnswerRule(groupOpenid) {
    // 入群申请处理没开启时，问答自动通过也不能生效
    if (!featureEnabled(groupOpenid, 'joinRequest')) return null
    const rule = state.joinAnswers[groupOpenid]
    if (!rule || rule.enabled !== true) return null
    const answer = String(rule.answer ?? '').trim()
    if (answer.length === 0) return null
    return { enabled: true, question: String(rule.question ?? ''), answer }
  }

  function saveJoinAnswer({ groupOpenid, enabled, question, answer }) {
    const openid = assertGroupOpenid(groupOpenid)
    state.joinAnswers[openid] = {
      enabled: enabled === true,
      question: String(question ?? '').slice(0, 200),
      answer: String(answer ?? '').slice(0, 200),
      updatedAt: new Date().toISOString(),
    }
    persistState()
    return state.joinAnswers[openid]
  }

  function handleJoinAnswer(body) {
    const action = String(body.action ?? 'list')
    if (action === 'save') {
      const groupOpenid = assertGroupOpenid(body.groupOpenid)
      const enabled = body.enabled === true
      const question = String(body.question ?? '').slice(0, 200)
      const answer = String(body.answer ?? '').slice(0, 200)
      if (enabled && answer.trim().length === 0) throw new Error('请先填写正确答案')
      return { joinAnswer: saveJoinAnswer({ groupOpenid, enabled, question, answer }) }
    }
    return { list: state.joinAnswers }
  }

  /** 按 QQ 资料卡等级的入群规则：达到阈值（≥ minLevel）才自动同意。 */
  function getJoinLevelRule(groupOpenid) {
    // 入群申请处理没开启时，按等级自动同意也不能生效
    if (!featureEnabled(groupOpenid, 'joinRequest')) return null
    const rule = state.joinLevelRules[groupOpenid]
    if (!rule || rule.enabled !== true) return null
    return { enabled: true, minLevel: Math.max(1, Math.min(300, Number(rule.minLevel) || 30)) }
  }

  /**
   * 保存等级规则后，重新检查该群待处理的入群申请：
   * 等级达标、且该群没有同时开其它审核条件（问答/star/名单）时自动同意。
   */
  async function recheckPendingJoinsByLevel(groupOpenid) {
    const levelRule = getJoinLevelRule(groupOpenid)
    if (levelRule === null) return 0
    if (getJoinAnswerRule(groupOpenid) !== null || getJoinStarRule(groupOpenid) !== null || getJoinWhitelistRule(groupOpenid) !== null) return 0
    let approved = 0
    for (const entry of [...state.pendingJoins].filter((item) => item.groupOpenid === groupOpenid)) {
      // 第一次没拿到 QQ号/等级时再补一次（OneBot 刚连上、申请列表晚几秒才出现都能补上）
      if (!qqLevelKnown(entry.qqLevel)) await enrichJoinRequest(entry).catch(() => {})
      if (!qqLevelKnown(entry.qqLevel) || Number(entry.qqLevel) < levelRule.minLevel) continue
      try {
        await autoApproveJoinRequest(entry, `QQ 等级达标（Lv ${entry.qqLevel} ≥ ${levelRule.minLevel}）`)
        approved += 1
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (/40103005|已经被处理/.test(message)) {
          // 申请已在 QQ 那边被处理（可能是别的管理员批了）：清掉本地待处理，避免一直挂着
          state.pendingJoins = state.pendingJoins.filter((item) => item !== entry
            && !(entry.pendingId && item.pendingId === entry.pendingId))
          appendLog({
            at: new Date().toISOString(), scope: 'group', openid: entry.groupOpenid, name: '入群审批',
            text: `${entry.username || entry.memberOpenid} 的申请已在 QQ 处理，清理本地待处理记录`,
            ok: true, kind: 'join-approval',
          })
          persistState()
          continue
        }
        logger.warn(`qq-free: 等级达标后自动同意失败 ${message}`)
      }
    }
    if (approved > 0) persistState()
    return approved
  }

  /** 等级规则开着时，入群申请转人工后再延迟复查几次：OneBot 稍后才查到 QQ 等级也能自动同意。 */
  const pendingLevelRecheckTimers = new Map()
  function schedulePendingJoinRecheck(groupOpenid) {
    if (getJoinLevelRule(groupOpenid) === null) return
    const previous = pendingLevelRecheckTimers.get(groupOpenid) ?? []
    for (const timer of previous) clearTimeout(timer)
    const timers = [1500, 5000, 12000].map((delay) => setTimeout(() => {
      void recheckPendingJoinsByLevel(groupOpenid).catch(() => {})
    }, delay))
    for (const timer of timers) timer.unref?.()
    pendingLevelRecheckTimers.set(groupOpenid, timers)
  }

  function saveJoinLevelRule({ groupOpenid, enabled, minLevel }) {
    const openid = assertGroupOpenid(groupOpenid)
    const rule = {
      enabled: enabled === true,
      minLevel: Math.max(1, Math.min(300, Math.round(Number(minLevel) || 30))),
      updatedAt: new Date().toISOString(),
    }
    state.joinLevelRules[openid] = rule
    persistState()
    return rule
  }

  async function handleJoinLevel(body) {
    const action = String(body.action ?? 'save')
    if (action === 'save') {
      const joinLevel = saveJoinLevelRule({ groupOpenid: body.groupOpenid, enabled: body.enabled, minLevel: body.minLevel })
      const approved = joinLevel.enabled === true
        ? await recheckPendingJoinsByLevel(String(body.groupOpenid ?? ''))
        : 0
      return { joinLevel, approved }
    }
    return { list: state.joinLevelRules }
  }

  // ── GitHub star 入群审核（每群独立：各自的 GitHub 项目）──────────────────
  /**
   * 每个群一份规则：{ enabled, repoUrl }。
   * 开启后，入群申请会先取申请人填的 GitHub username，再核对：
   *   ① GitHub 上有没有这个人 ② 有没有给这个群配置的项目点 star
   * 都通过就自动同意入群；否则在群里提示对方（缺 username / 用户不存在 / 没点 star）。
   */
  function getJoinStarRule(groupOpenid) {
    // 入群申请处理没开启时，star 审核也不生效
    if (!featureEnabled(groupOpenid, 'joinRequest')) return null
    const rule = state.joinStarRules[groupOpenid]
    if (!rule || rule.enabled !== true) return null
    const parsed = parseRepo(rule.repoUrl)
    if (parsed === null) return null
    return { enabled: true, repoUrl: String(rule.repoUrl ?? ''), repo: parsed.slug, parsed }
  }

  function saveJoinStarRule({ groupOpenid, enabled, repoUrl }) {
    const openid = assertGroupOpenid(groupOpenid)
    const url = String(repoUrl ?? '').trim().slice(0, 200)
    if (enabled === true && parseRepo(url) === null) {
      throw new Error('要开启 star 审核，请填一个合法的 GitHub 项目链接，例如 https://github.com/owner/repo')
    }
    const rule = {
      enabled: enabled === true,
      repoUrl: url,
      updatedAt: new Date().toISOString(),
    }
    state.joinStarRules[openid] = rule
    persistState()
    return rule
  }

  function handleJoinStar(body) {
    const action = String(body.action ?? 'save')
    if (action === 'save') {
      return { joinStar: saveJoinStarRule({ groupOpenid: body.groupOpenid, enabled: body.enabled, repoUrl: body.repoUrl }) }
    }
    if (action === 'test') {
      const username = extractUsername(String(body.username ?? ''))
      if (username.length === 0) throw new Error('先填一个 GitHub username 来核对')
      const parsed = parseRepo(body.repoUrl)
      if (parsed === null) throw new Error('项目链接格式不对，例如 https://github.com/owner/repo')
      return { result: { username, repo: parsed.slug } }
    }
    return { list: state.joinStarRules, status: githubStar.status() }
  }

  /** 名单链接自动同意入群的规则（每群一份）：{ enabled, url, outside } */
  function getJoinWhitelistRule(groupOpenid) {
    // 名单链接是独立开关：不要求本群开启「入群申请处理」，
    // 否则用户在名单里却因为群功能没开而被挡在门外。
    const rule = state.joinWhitelistRules[groupOpenid]
    if (!rule || rule.enabled !== true) return null
    const url = String(rule.url ?? '').trim()
    if (url.length === 0 || !/^https?:\/\//i.test(url)) return null
    // 名单外怎么处理：ignore=不管（默认）/ reject=自动拒绝
    return { enabled: true, url, outside: rule.outside === 'reject' ? 'reject' : 'ignore' }
  }

  function saveJoinWhitelistRule({ groupOpenid, enabled, url, outside }) {
    const openid = assertGroupOpenid(groupOpenid)
    const target = String(url ?? '').trim().slice(0, 500)
    if (enabled === true && !/^https?:\/\//i.test(target)) {
      throw new Error('要开启名单自动同意，请先填一个 http(s) 开头的名单链接')
    }
    const previous = state.joinWhitelistRules[openid]
    const rule = {
      enabled: enabled === true,
      url: target,
      // 没传就沿用上次的选择，默认「不管」
      outside: outside === undefined
        ? (previous?.outside === 'reject' ? 'reject' : 'ignore')
        : (outside === 'reject' ? 'reject' : 'ignore'),
      updatedAt: new Date().toISOString(),
    }
    state.joinWhitelistRules[openid] = rule
    persistState()
    // 链接换了就把旧链接的缓存丢掉，下一次判断立刻按新链接算
    if (previous && String(previous.url ?? '') !== target) joinWhitelist.invalidate(previous.url)
    joinWhitelist.invalidate(target)
    return rule
  }

  /** 入群提示文案模板：{user} {repo} {group} */
  function renderStarText(template, vars) {
    return String(template ?? '').replace(/\{(\w+)\}/g, (whole, key) => (
      Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key] ?? '') : whole
    ))
  }

  /**
   * GitHub star 审核：返回 'approved' 表示已自动同意并结束；返回 null 表示继续走原来的流程。
   * 任何一步异常都不会卡住入群申请——只记录日志，转人工。
   */
  async function auditJoinStar(entry, rule) {
    state.statsGitHub = state.statsGitHub !== null && typeof state.statsGitHub === 'object'
      ? state.statsGitHub
      : { checked: 0, approved: 0, warned: 0 }
    state.statsGitHub.checked += 1
    // 1. 取申请人填的 GitHub username：问答答案优先，其次验证消息
    const candidates = [entry.verifyMessage, ...(entry.verifyQa ?? []).map((qa) => qa.answer), ...(entry.verifyQa ?? []).map((qa) => qa.question)]
    let username = ''
    for (const text of candidates) {
      username = extractUsername(text)
      if (username.length > 0) break
    }
    const groupName = state.targets.find((item) => item.scope === 'group' && item.openid === entry.groupOpenid)?.name ?? entry.groupOpenid
    const vars = { user: username, repo: rule.repoUrl, repo_slug: rule.repo, group: groupName }

    const record = (result, message, sent) => {
      state.lastStarAudit = {
        at: new Date().toISOString(),
        groupOpenid: entry.groupOpenid,
        memberOpenid: entry.memberOpenid,
        username: entry.username || entry.memberOpenid,
        result,
        github: vars.user,
        repo: rule.repo,
        message,
        sent,
      }
      persistState()
    }

    if (username.length === 0) {
      record('need-username', '', false)
      appendLog({
        at: new Date().toISOString(), scope: 'group', openid: entry.groupOpenid, name: '入群审批',
        text: `${entry.username || entry.memberOpenid} 没填 GitHub username`, ok: true, kind: 'join-approval',
      })
      logger.info(`qq-free star: ${entry.username || entry.memberOpenid} 未填 GitHub username`)
      return { ok: false, reason: 'need-username', vars }
    }

    const result = await githubStar.verify(username, rule.repoUrl)
    vars.user = result.username || username
    if (result.repo) vars.repo_slug = result.repo

    if (result.reason === 'starred') {
      record('starred', '', false)
      return { ok: true, reason: 'starred', vars }
    }

    record(result.reason, '', false)
    appendLog({
      at: new Date().toISOString(), scope: 'group', openid: entry.groupOpenid, name: '入群审批',
      text: `GitHub star 核对未通过（${result.reason}）：${vars.user || username}`, ok: false, kind: 'join-approval',
    })
    logger.info(`qq-free star: 未通过（${result.reason}）${vars.user || username}`)
    return { ok: false, reason: result.reason, vars }
  }

  /** GitHub star 未通过时在群里给对方提示（只在最终判定不入群时才发，避免和其它条件冲突）。 */
  async function sendStarFailNotice(entry, starResult) {
    const vars = starResult?.vars ?? {}
    let message
    if (starResult?.reason === 'need-username') message = renderStarText(liveConfig.joinStarTextNeedUsername, vars)
    else if (starResult?.reason === 'user-missing') message = renderStarText(liveConfig.joinStarTextUserMissing, vars)
    else if (starResult?.reason === 'not-starred') message = renderStarText(liveConfig.joinStarTextNeedStar, vars)
    else if (starResult?.reason === 'bad-repo') message = '本群的 GitHub 项目链接没配置好，请联系管理员。'
    else message = `核对 GitHub 时出错：${starResult?.error || '网络异常'}，请稍后再申请。`
    return sendStarNotice(entry, message)
  }

  /** 在群里发一条 star 审核提示；失败只记日志（不影响入群申请继续转人工）。 */
  async function sendStarNotice(entry, text) {
    try {
      await sendText(
        { scope: 'group', openid: entry.groupOpenid, name: '入群 Star 审核' },
        text,
        { kind: 'join-star', ignoreDailyLimit: true, ignoreBlock: true },
      )
      return true
    } catch (error) {
      logger.warn(`qq-free star: 群内提示发送失败 ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  function joinAnswersMatch(rule, entry) {
    const expected = normalizeAnswer(rule.answer)
    if (expected.length === 0) return false
    const candidates = [entry.verifyMessage]
    for (const qa of entry.verifyQa ?? []) candidates.push(qa.answer)
    return candidates.some((value) => normalizeAnswer(value) === expected)
  }

  // ── 待处理入群申请（多条并存）───────────────────────────────────────────
  /** 每条待处理申请一个独立 pendingId：按钮/命令按它定位，不会误处理同一个人后来的新申请。 */
  function newPendingId() {
    return `p-${Date.now().toString(36)}-${randomInt(10000, 99999).toString(36)}`
  }

  function pendingJoinTime(entry) {
    const values = [entry.receivedAt, entry.applyAt, entry.joinRequestId]
    for (const value of values) {
      if (value === undefined || value === null || value === '') continue
      const text = String(value)
      if (/^\d+$/.test(text)) {
        const number = Number(text)
        if (Number.isFinite(number) && number > 0) return number > 1e12 ? number : number * 1000
      }
      const parsed = Date.parse(text)
      if (Number.isFinite(parsed) && parsed > 0) return parsed
    }
    return 0
  }

  /** 最新的排前面。 */
  function sortPendingJoinsNewestFirst(list) {
    return [...list].sort((left, right) => pendingJoinTime(right) - pendingJoinTime(left))
  }

  /** 按 pendingId / joinRequestId / 申请号（后 6 位）/ 申请人 openid 找到对应待处理申请。 */
  function findPendingJoin(groupOpenid, selector) {
    const token = String(selector ?? '').trim()
    if (token.length === 0) return null
    const list = state.pendingJoins.filter((item) => item.groupOpenid === groupOpenid)
    const exact = list.find((item) => (item.pendingId && item.pendingId === token)
      || (item.joinRequestId && item.joinRequestId === token))
    if (exact) return exact
    const upper = token.toUpperCase()
    // 没带 token 时（旧按钮只带 memberOpenid）优先取这个人最新的一条
    const matched = list.filter((item) => String(item.memberOpenid ?? '').toUpperCase() === upper
      || joinNoticeCode(item) === upper)
    return matched.length > 0 ? sortPendingJoinsNewestFirst(matched)[0] : null
  }

  function removePendingJoin(entry) {
    if (!entry) return
    state.pendingJoins = state.pendingJoins.filter((item) => item !== entry
      && !(entry.pendingId && item.pendingId === entry.pendingId)
      && !(entry.joinRequestId && item.joinRequestId === entry.joinRequestId
        && item.groupOpenid === entry.groupOpenid && item.memberOpenid === entry.memberOpenid))
  }

  async function autoApproveJoinRequest(entry, reason = '入群问答答案正确') {
    const groupPath = `/v2/groups/${encodeURIComponent(entry.groupOpenid)}`
    await groupApi('POST', `${groupPath}/approval_join_request/${encodeURIComponent(entry.memberOpenid)}`, {
      op: 'approve',
      ...(entry.joinRequestId ? { join_request_id: entry.joinRequestId } : {}),
    })
    removePendingJoin(entry)
    state.lastApproval = {
      at: new Date().toISOString(),
      operator: '自动验证',
      action: 'approve',
      memberOpenid: entry.memberOpenid,
      username: entry.username,
      groupOpenid: entry.groupOpenid,
    }
    persistState()
    appendLog({
      at: new Date().toISOString(),
      scope: 'group',
      openid: entry.groupOpenid,
      name: '入群审批',
      text: `自动通过 ${entry.username || entry.memberOpenid}（${reason}）`,
      ok: true,
      kind: 'join-approval',
    })
    logger.info(`qq-free: 已自动通过 ${entry.username || entry.memberOpenid}（${reason}）`)
  }

  /**
   * 名单制「名单外自动拒绝」。
   * @returns {Promise<boolean>} 是否真的拒绝了（false = 调用失败，已转人工）
   */
  async function autoRejectJoinRequest(entry, reason = '不在名单内') {
    const groupPath = `/v2/groups/${encodeURIComponent(entry.groupOpenid)}`
    try {
      await groupApi('POST', `${groupPath}/approval_join_request/${encodeURIComponent(entry.memberOpenid)}`, {
        op: 'decline',
        ...(entry.joinRequestId ? { join_request_id: entry.joinRequestId } : {}),
        reject_reason: String(reason).slice(0, 200),
      })
    } catch (error) {
      logger.warn(`qq-free: 自动拒绝入群申请失败，转人工 ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
    removePendingJoin(entry)
    state.lastApproval = {
      at: new Date().toISOString(),
      operator: '名单制',
      action: 'decline',
      memberOpenid: entry.memberOpenid,
      username: entry.username,
      groupOpenid: entry.groupOpenid,
    }
    persistState()
    appendLog({
      at: new Date().toISOString(),
      scope: 'group',
      openid: entry.groupOpenid,
      name: '入群审批',
      text: `自动拒绝 ${entry.username || entry.memberOpenid}（${reason}）`,
      ok: true,
      kind: 'join-approval',
    })
    logger.info(`qq-free: 已自动拒绝 ${entry.username || entry.memberOpenid}（${reason}）`)
    return true
  }

  function queueJoinRequest(entry) {
    // 多人同时申请时不再把旧申请作废：全部保留，只对「同一群人里的同一个人」去重（留最新一条）。
    // 每条申请都带新的 pendingId，旧通知上的按钮不会误操作这个人后来的新申请。
    entry.pendingId = newPendingId()
    const existing = state.pendingJoins.find((item) => item.groupOpenid === entry.groupOpenid
      && item.memberOpenid === entry.memberOpenid)
    if (existing) Object.assign(existing, entry)
    else state.pendingJoins.push(entry)
    if (state.pendingJoins.length > 200) state.pendingJoins = state.pendingJoins.slice(-200)
    persistState()
    const pendingCount = state.pendingJoins.filter((item) => item.groupOpenid === entry.groupOpenid).length
    logger.info(`qq-free: 收到入群申请 ${entry.username || entry.memberOpenid}（当前待处理 ${pendingCount} 条）`)
    if (liveConfig.joinNoticeEnabled && !isGroupFeatureBlocked(entry.groupOpenid, 'joinNotice')) {
      void sendJoinNotice(entry).catch((error) => {
        const message = error instanceof Error ? error.message : String(error)
        state.lastError = `入群申请通知发送失败：${message}`
        persistState()
        logger.warn(`qq-free: 入群申请通知发送失败: ${message}`)
      })
    }
    // 等级审核开着：如果这次没拿到 QQ 等级（OneBot 稍后才可用），延迟复查并自动同意
    schedulePendingJoinRecheck(entry.groupOpenid)
  }

  async function recordJoinRequest(data) {
    const groupOpenid = String(data.group_openid ?? '')
    // 名单链接是独立开关：这个群没打开「入群申请处理」也要按名单放行，
    // 否则用户在名单里却因为群功能没开而被挡在门外。
    const whitelistRule = getJoinWhitelistRule(groupOpenid)
    // 群功能「入群申请处理」关着、又没开名单制：不自动批，但「入群申请通知」和人工审批照常走
    const joinRequestBlocked = isGroupFeatureBlocked(groupOpenid, 'joinRequest')
    const entry = {
      groupOpenid,
      memberOpenid: String(data.member_openid ?? ''),
      unionOpenid: String(data.union_openid ?? ''),
      joinRequestId: String(data.join_request_id ?? ''),
      username: String(data.username ?? ''),
      avatar: String(data.avatar ?? ''),
      applyAt: String(data.apply_at ?? ''),
      applySource: String(data.apply_source ?? ''),
      riskTips: String(data.risk_tips ?? ''),
      verifyMethod: String(data.verify_info?.method ?? ''),
      verifyMessage: String(data.verify_info?.verify_message ?? ''),
      verifyQa: Array.isArray(data.verify_info?.review_qa_list)
        ? data.verify_info.review_qa_list
          .map((item) => ({ question: String(item.question ?? ''), answer: String(item.answer ?? '') }))
          .filter((item) => item.question.length > 0 || item.answer.length > 0)
        : [],
      receivedAt: new Date().toISOString(),
    }
    if (entry.groupOpenid.length === 0 || entry.memberOpenid.length === 0) return
    // 同一个入群申请只处理一次（事件推送和定时轮询都可能拿到同一条）
    if (entry.joinRequestId) {
      if (state.joinRequestSeenIds.includes(entry.joinRequestId)) return
      state.joinRequestSeenIds.push(entry.joinRequestId)
      if (state.joinRequestSeenIds.length > 1000) state.joinRequestSeenIds = state.joinRequestSeenIds.slice(-1000)
    }
    // 先补 QQ号/资料卡等级：等级门槛和入群问答都要用到
    await enrichJoinRequest(entry).catch(() => {})

    // 先把所有开了的审核条件都算出来，**全部通过才自动同意**。
    // 群功能「入群申请处理」关着、也没开名单制 → 不做任何自动判定，只走通知 + 人工。
    const autoAuditOn = joinRequestBlocked !== true || whitelistRule !== null
    const starRule = autoAuditOn ? getJoinStarRule(entry.groupOpenid) : null
    const levelRule = autoAuditOn ? getJoinLevelRule(entry.groupOpenid) : null
    const answerRule = autoAuditOn ? getJoinAnswerRule(entry.groupOpenid) : null
    const answerOk = answerRule !== null && joinAnswersMatch(answerRule, entry)
    const levelKnown = qqLevelKnown(entry.qqLevel)
    const levelOk = levelRule !== null && levelKnown && Number(entry.qqLevel) >= levelRule.minLevel

    // 名单制判定：名单命中 / 名单外（命中时 inList=true）
    let inList = false
    let whitelistChecked = false
    let whitelistError = ''
    if (whitelistRule !== null) {
      whitelistChecked = true
      try {
        const verdict = await joinWhitelist.match(entry.groupOpenid, entry.qq)
        inList = verdict.matched === true
        state.lastWhitelistAudit = {
          at: new Date().toISOString(),
          groupOpenid: entry.groupOpenid,
          memberOpenid: entry.memberOpenid,
          username: entry.username || '',
          qq: entry.qq,
          result: verdict.matched ? 'in-list' : (verdict.reason === 'no-qq' ? 'no-qq' : 'not-in-list'),
          count: verdict.count,
        }
        persistState()
      } catch (error) {
        // 名单拉不到：不能当成「名单外」把人拒了，按「不管」处理
        whitelistError = error instanceof Error ? error.message : String(error)
        logger.warn(`qq-free whitelist: 名单核对出错，转人工 ${whitelistError}`)
      }
    }

    const name = entry.username || entry.memberOpenid
    const logDecision = (text) => {
      appendLog({
        at: new Date().toISOString(), scope: 'group', openid: entry.groupOpenid, name: '入群审批',
        text, ok: true, kind: 'join-approval',
      })
    }

    /**
     * 判定顺序（按用户要求）：
     *   1. 名单制开着：名单外 → 按群设置处理（ignore=不管 / reject=自动拒绝），不再看其它条件
     *   2. 名单外但名单拉取失败 → 不管（不能因为链接挂了把所有人都拒了）
     *   3. 所有开了的审核条件（名单 / 问答 / 等级 / star）**全部通过** → 自动同意
     *   4. 任一条件没通过 → 不拒绝、不自动同意，转人工
     */
    if (whitelistChecked && !inList && whitelistError.length === 0) {
      if (whitelistRule.outside === 'reject') {
        const rejected = await autoRejectJoinRequest(entry, '不在名单内')
        state.lastWhitelistAudit.result = rejected ? 'rejected' : 'reject-failed'
        persistState()
        if (rejected) return
        // 拒绝接口失败：不要把申请扔掉，转人工
        queueJoinRequest(entry)
        return
      }
      logDecision(`${name} 不在名单内，按群设置「不管」，转人工`)
      logger.info(`qq-free: ${name} 不在名单内（不管），转人工`)
      queueJoinRequest(entry)
      return
    }

    // star 审核：开着就去核对（结果参与「全部通过」判断，这里不自己同意、也不发提示）
    let starOk = true
    let starResult = null
    if (starRule !== null) {
      try {
        starResult = await auditJoinStar(entry, starRule)
        starOk = starResult?.ok === true
        if (starOk) state.statsGitHub.approved += 1
        else state.statsGitHub.warned += 1
        persistState()
      } catch (error) {
        logger.warn(`qq-free star: 审核出错，转人工 ${error instanceof Error ? error.message : String(error)}`)
        starOk = false
        starResult = { ok: false, reason: 'error' }
      }
    }

    const conditions = []
    if (whitelistChecked && whitelistError.length === 0) conditions.push({ key: '名单', ok: inList })
    if (answerRule !== null) conditions.push({ key: '入群问答', ok: answerOk })
    if (levelRule !== null) conditions.push({ key: 'QQ 等级', ok: levelOk })
    if (starRule !== null) conditions.push({ key: 'GitHub star', ok: starOk })
    const failed = conditions.filter((item) => item.ok !== true)
    // 没有任何审核条件：不自动批，转人工（否则会变成「什么都同意」）
    const allOk = conditions.length > 0 && failed.length === 0

    if (allOk) {
      const reason = conditions.map((item) => item.key).join(' + ')
      try {
        await autoApproveJoinRequest(entry, `全部条件通过（${reason}）`)
        if (whitelistChecked) rememberWhitelistApproval(entry.groupOpenid, entry.memberOpenid)
        persistState()
        return
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (/40103005|已经被处理/.test(message)) {
          state.pendingJoins = state.pendingJoins.filter((item) => item !== entry
            && !(entry.pendingId && item.pendingId === entry.pendingId))
          logDecision(`${name} 的申请已在 QQ 处理，清理本地待处理记录`)
          persistState()
          return
        }
        logger.warn(`qq-free: 自动通过入群申请失败，转人工 ${message}`)
        queueJoinRequest(entry)
        return
      }
    }

    // 有没通过的条件（或根本没条件）：不拒绝、转人工。star 没过就在群里按文案提示对方一次。
    if (starRule !== null && starOk !== true) await sendStarFailNotice(entry, starResult)
    if (conditions.length === 0) {
      logger.info(`qq-free: ${name} 该群没开任何自动审核规则，转人工`)
      queueJoinRequest(entry)
      return
    }
    logDecision(`${name} 未通过：${failed.map((item) => item.key).join('、')}，不自动同意，转人工`)
    logger.info(`qq-free: ${name} 未通过 ${failed.map((item) => item.key).join('、')}，转人工`)
    queueJoinRequest(entry)
  }

  /**
   * 定时兜底：主动拉一次开了自动审核规则的群的入群申请列表，
   * 补上平台没推送（webhook 丢失）的入群申请，避免「QQ 等级达标却没自动同意」。
   */
  let joinReconcileBusy = false
  async function reconcileJoinRequests() {
    if (joinReconcileBusy) return 0
    joinReconcileBusy = true
    let handled = 0
    try {
      const targets = state.targets.filter((item) => item.scope === 'group' && item.notMember !== true)
      for (const target of targets) {
        const groupOpenid = target.openid
        const autoOn = getJoinLevelRule(groupOpenid) !== null || getJoinAnswerRule(groupOpenid) !== null
          || getJoinStarRule(groupOpenid) !== null || getJoinWhitelistRule(groupOpenid) !== null
        // 没开自动规则、但开了「入群申请通知」的群也要补拉：漏推送时申请通知照样要发出来
        const noticeOn = liveConfig.joinNoticeEnabled === true && !isGroupFeatureBlocked(groupOpenid, 'joinNotice')
        if (!autoOn && !noticeOn) continue
        let list = []
        try {
          const data = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/join_request_list?limit=20`)
          list = Array.isArray(data.list) ? data.list : []
        } catch {
          continue
        }
        for (const item of list) {
          const joinRequestId = String(item.join_request_id ?? '')
          const memberOpenid = String(item.member_openid ?? '')
          if (memberOpenid.length === 0) continue
          if (joinRequestId.length > 0 && state.joinRequestSeenIds.includes(joinRequestId)) continue
          if (state.pendingJoins.some((pending) => pending.groupOpenid === groupOpenid && pending.memberOpenid === memberOpenid)) continue
          handled += 1
          logger.info(`qq-free: 补拉入群申请 ${item.username || memberOpenid}（群 ${target.name || groupOpenid.slice(-6)}）`)
          await recordJoinRequest({
            group_openid: groupOpenid,
            member_openid: memberOpenid,
            union_openid: item.union_openid,
            join_request_id: joinRequestId,
            username: item.username,
            apply_at: item.apply_at,
            apply_source: item.apply_source,
            risk_tips: item.risk_tips,
            verify_info: item.verify_info,
          }).catch(() => {})
        }
      }
    } finally {
      joinReconcileBusy = false
    }
    return handled
  }

  /**
   * 申请人的 QQ 资料卡等级。
   * 资料卡（`get_stranger_info`）对陌生人也能查，所以申请人**没入群也能看到等级**；
   * 只要 OneBot 连着、并且拿到了 QQ 号就行。
   * @returns {Promise<boolean>} 是否拿到了等级
   */
  async function fetchStrangerLevel(entry) {
    if (napcatClient.status().connected !== true) return false
    const qq = String(entry.qq ?? '').trim()
    if (!/^\d{5,}$/.test(qq)) return false
    if (qqLevelKnown(entry.qqLevel)) return true
    // 先看本地缓存（同一个 QQ 不重复查）
    const cached = state.napcatLevels?.[qq]
    if (qqLevelKnown(cached)) {
      entry.qqLevel = Number(cached)
      return true
    }
    try {
      const stranger = await napcatClient.getStrangerInfo(qq)
      const raw = stranger?.qqLevel ?? stranger?.qq_level ?? stranger?.level
      if (raw !== undefined && raw !== null && raw !== '') {
        const value = Number(raw)
        // 0 也是有效等级（新号/活跃天数不足）：照样记下来显示「Lv 0」，不再当成「未知」
        if (Number.isFinite(value) && value >= 0) {
          entry.qqLevel = value
          state.napcatLevels[qq] = value
          persistState()
          return true
        }
      }
    } catch {
      // 查不到资料卡就保持未知
    }
    return false
  }

  /** 入群申请补充 QQ号/资料卡等级：申请人还没入群，但资料卡等级不需要入群就能查。 */
  async function enrichJoinRequest(entry) {
    const known = state.members.find((item) => item.groupOpenid === entry.groupOpenid && item.openid === entry.memberOpenid)
    if (known) {
      if (known.qq) entry.qq = String(known.qq)
      if (Number.isFinite(Number(known.level))) entry.level = Number(known.level)
      if (qqLevelKnown(known.qqLevel)) entry.qqLevel = Number(known.qqLevel)
    }
    const needQq = !/^\d{5,}$/.test(String(entry.qq ?? ''))
    if (needQq && napcatClient.status().connected === true) {
      try {
        const target = state.targets.find((item) => item.scope === 'group' && item.openid === entry.groupOpenid)
        // 官方群名和 OneBot 群名可能不一样（例如后台把群名改成简写 TRAE），优先用已记住的 QQ 群号来过滤
        const groups = await napcatGroups().catch(() => [])
        const groupId = target ? napcatGroupIdFor(target, groups, state.napcatGroupMap ?? {}) : ''
        const targetName = normalizeGroupName(target?.name)
        const inThisGroup = (item) => {
          if (groupId.length > 0) return String(item?.group_id ?? '') === groupId
          if (targetName.length === 0) return true
          const other = normalizeGroupName(item?.group_name)
          return other === targetName || (other.length > 0 && (other.includes(targetName) || targetName.includes(other)))
        }
        const applicant = normalizeGroupName(entry.username)
        const applicantLoose = normalizeNameLoose(entry.username)
        const matchNames = (item) => [normalizeGroupName(item.requester_nick), normalizeGroupName(item.invitor_nick)]
        const requesterUin = (item) => String(item?.requester_uin ?? item?.invitor_uin ?? item?.user_id ?? '').trim()
        // request_id 有的是毫秒、有的是微秒（NapCat 实测 16 位微秒），统一换算成秒
        const requestSeconds = (item) => {
          const raw = Number(item?.request_id)
          if (!Number.isFinite(raw) || raw <= 0) return 0
          if (raw >= 1e15) return Math.floor(raw / 1e6)
          if (raw >= 1e12) return Math.floor(raw / 1000)
          if (raw >= 1e9) return Math.floor(raw)
          return 0
        }
        const applySeconds = joinTimeSeconds(entry.applyAt || entry.receivedAt)
        const distance = (item) => {
          const seconds = requestSeconds(item)
          if (seconds <= 0 || applySeconds <= 0) return Number.POSITIVE_INFINITY
          return Math.abs(seconds - applySeconds)
        }
        // 同一昵称可能有多条历史申请：优先取时间最接近本次申请的那条，其次取 request_id 最大的
        const pick = (list) => {
          if (list.length === 0) return null
          const near = [...list].sort((left, right) => distance(left) - distance(right))[0]
          if (Number.isFinite(distance(near)) && distance(near) <= 600) return near
          return list.reduce((best, item) => (Number(item?.request_id ?? 0) >= Number(best?.request_id ?? 0) ? item : best), null)
        }
        let match = null
        let requests = []
        for (let attempt = 0; attempt < 2 && match === null; attempt += 1) {
          if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 700))
          requests = await napcatClient.listJoinRequests()
          const scoped = requests.filter(inThisGroup)
          if (applicant.length > 0) {
            // 1) 同群 + 昵称精确命中
            match = pick(scoped.filter((item) => matchNames(item).includes(applicant)))
            // 2) 同群 + 宽松昵称（忽略表情/符号差异）
            if (match === null && applicantLoose.length > 0) {
              match = pick(scoped.filter((item) => [
                normalizeNameLoose(item.requester_nick),
                normalizeNameLoose(item.invitor_nick),
              ].includes(applicantLoose)))
            }
          }
          // 3) 昵称为空/对不上：用申请时间对 request_id，同群、时间最接近的那条
          if (match === null && applySeconds > 0) {
            const timed = scoped.filter((item) => distance(item) <= 180)
            if (timed.length > 0) match = timed.sort((left, right) => distance(left) - distance(right))[0]
          }
          // 4) 最后兜底：用 OneBot 实时推送的入群申请事件（同昵称、QQ 唯一）
          if (match === null && applicant.length > 0) {
            const eventMatch = [...napcatEventCache.requests].reverse().find((item) => /^\d{5,}$/.test(item.userId)
              && normalizeGroupName(item.nickname) === applicant)
            if (eventMatch) match = { requester_uin: eventMatch.userId, requester_nick: eventMatch.nickname }
          }
        }
        if (match) {
          const joinQq = requesterUin(match)
          if (/^\d{5,}$/.test(joinQq)) entry.qq = joinQq
          if (!entry.username) entry.username = String(match.requester_nick ?? match.invitor_nick ?? '').trim()
        }
        if (!/^\d{5,}$/.test(String(entry.qq ?? '')) && entry.enrichWarned !== true) {
          entry.enrichWarned = true
          logger.warn(`qq-free: 入群申请没匹配到 QQ号（群 ${target?.name || entry.groupOpenid.slice(-6)}，昵称 "${entry.username || '空'}"，候选 ${requests.length} 条）`)
        }
      } catch (error) {
        logger.warn(`qq-free: 入群申请补全 QQ号失败 ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    // QQ号 不管是本地记录来的还是 OneBot 来的，都查一次资料卡等级（能查资料卡就能看到，未入群也显示）
    await fetchStrangerLevel(entry)
    persistState()
  }

  function joinNoticeCode(entry) {
    // 申请号取申请 id / 成员 openid 的后 6 位（同一成员重复申请时申请 id 会变，避免旧按钮误操作新申请）
    const raw = String(entry.joinRequestId || entry.memberOpenid || entry.pendingId || '')
      .replace(/[^A-Za-z0-9]/g, '')
    return raw.slice(-6).toUpperCase() || '申请'
  }

  function formatApplyTime(value) {
    const text = String(value ?? '').trim()
    if (text.length === 0) return ''
    const date = new Date(text)
    if (Number.isNaN(date.getTime())) return text
    return date.toLocaleString('zh-CN', { hour12: false })
  }

  /** 入群时间：2025年-04月-12日-10:20 */
  function formatJoinTime(value) {
    const text = String(value ?? '').trim()
    if (text.length === 0) return ''
    let date
    if (/^\d+$/.test(text)) {
      const seconds = Number(text)
      date = new Date(seconds > 1e12 ? seconds : seconds * 1000)
    } else {
      date = new Date(text)
    }
    if (Number.isNaN(date.getTime())) return text
    const pad = (n) => String(n).padStart(2, '0')
    return `${date.getFullYear()}年-${pad(date.getMonth() + 1)}月-${pad(date.getDate())}日-${pad(date.getHours())}:${pad(date.getMinutes())}`
  }

  /** 只到日期：2025年-04月-12日 */
  function formatJoinDate(value) {
    const text = String(value ?? '').trim()
    if (text.length === 0) return ''
    const date = new Date(text)
    if (Number.isNaN(date.getTime())) return text
    const pad = (n) => String(n).padStart(2, '0')
    return `${date.getFullYear()}年-${pad(date.getMonth() + 1)}月-${pad(date.getDate())}日`
  }

  /** 入群申请通知文本（纯文本；带头像时由 avatarMarkdown 合成一条消息）。 */
  function joinNoticeText(entry) {
    const name = entry.username || entry.memberOpenid
    const qqLevelValue = Number(entry.qqLevel)
    const groupLevelValue = Number(entry.level)
    const qqLevelText = qqLevelKnown(entry.qqLevel)
      ? `Lv ${Math.round(qqLevelValue)}`
      : '未知（OneBot 未取到资料卡）'
    const groupLevelText = Number.isFinite(groupLevelValue) ? `Lv ${groupLevelValue}` : '未入群'
    const lines = [
      '📥 新入群申请',
      `昵称：${name}`,
      `QQ等级：${qqLevelText}`,
      `本群等级：${groupLevelText}`,
      `QQ号：${entry.qq || '未知'}`,
    ]
    const appliedAt = formatApplyTime(entry.applyAt)
    if (appliedAt.length > 0) lines.push(`申请时间：${appliedAt}`)
    if (entry.verifyMessage) lines.push(`验证消息：${entry.verifyMessage}`)
    for (const qa of entry.verifyQa ?? []) {
      if (qa.question) lines.push(`问题：${qa.question}`)
      if (qa.answer) lines.push(`回答：${qa.answer}`)
    }
    if (entry.riskTips) lines.push(`提示：${entry.riskTips}`)
    lines.push(`管理员点击下方按钮，或回复「同意 ${name}」/「拒绝 ${name}」处理。`)
    return lines.join('\n')
  }

  /** 官方用户信息接口里的头像：OneBot 没匹配到 QQ 号时用它兜底（失败就省略）。 */
  async function fetchUserAvatar(...openids) {
    for (const openid of openids) {
      if (!openid) continue
      try {
        const info = await groupApi('GET', `/v2/users/${encodeURIComponent(openid)}/info`)
        if (info && typeof info.avatar === 'string' && info.avatar.length > 0) return info.avatar
      } catch {
        // 无好友关系 / 无权限时跳过
      }
    }
    return ''
  }

  /**
   * 入群申请人的头像：优先用 OneBot 匹配到的 QQ 号拼 QQ 头像直链；
   * 拿不到 QQ 号时退回官方申请事件 / 用户信息接口给的头像。
   */
  async function resolveJoinAvatar(entry) {
    // recordJoinRequest 已经补过一次 QQ号，这里只在缺的时候再查，避免重复请求 OneBot
    if (!/^\d{5,}$/.test(String(entry.qq ?? ''))) await enrichJoinRequest(entry).catch(() => {})
    const napcatAvatar = avatarFromQq(entry.qq)
    if (napcatAvatar.length > 0) return napcatAvatar
    if (!entry.avatar) entry.avatar = await fetchUserAvatar(entry.memberOpenid, entry.unionOpenid)
    return entry.avatar || ''
  }

  /** 入群申请通知的按钮：同意 / 拒绝 / 拉黑（和原来的群内「同意 昵称」命令共存）。 */
  function joinNoticeKeyboard(entry) {
    const code = joinNoticeCode(entry)
    // 按钮定位到这一条具体申请：多人同时申请时点哪条就批哪条；
    // 没有 pendingId 的历史数据退回 memberOpenid（旧按钮格式仍兼容）。
    const target = entry.pendingId || entry.memberOpenid
    const buttons = [
      { key: 'approve', label: '同意' },
      { key: 'decline', label: '拒绝' },
      { key: 'block', label: '拉黑' },
    ].map((item) => ({
      id: `jr_${item.key}_${entry.memberOpenid.slice(-8)}`,
      render_data: { label: item.label, visited_label: item.label, style: 1 },
      action: webhookActive
        ? {
          // 回调按钮：点一下平台推 INTERACTION_CREATE，由 handleInteraction 直接处理
          type: 1,
          permission: { type: 2, specify_role_ids: [], specify_user_ids: [] },
          data: `jr:${item.key}:${target}`,
          unsupport_tips: '请升级 QQ 客户端后点击按钮',
        }
        : {
          // 还没走 Webhook 时退回指令按钮：点一下自动发送「同意 <申请号>」走原来的文本命令
          type: 2,
          permission: { type: 2, specify_role_ids: [], specify_user_ids: [] },
          data: `${item.label} ${code}`,
          enter: true,
          reply: false,
          unsupport_tips: '请升级 QQ 客户端后点击按钮',
        },
    }))
    return { content: { rows: [{ buttons }] } }
  }

  async function sendJoinNotice(entry) {
    const target = { scope: 'group', openid: entry.groupOpenid, name: '入群申请通知' }
    // 申请人还没入群也能显示 QQ 等级：只要拿到 QQ号，就用资料卡（get_stranger_info）查一次；
    // 缺 QQ号时先补 QQ号。每次发通知前都检查，避免第一次查失败就永远显示「未知」。
    if (!/^\d{5,}$/.test(String(entry.qq ?? ''))) await enrichJoinRequest(entry).catch(() => {})
    await fetchStrangerLevel(entry).catch(() => {})
    const wantAvatar = liveConfig.joinNoticeAvatar !== false
    let avatar = ''
    if (wantAvatar) {
      avatar = await resolveJoinAvatar(entry)
      if (avatar.length > 0 && entry.avatar !== avatar) {
        entry.avatar = avatar
        persistState()
      }
    }
    const keyboard = joinNoticeKeyboard(entry)
    // 头像和通知必须在一起：有头像时先试一条消息；平台不接受时 sendTextWithAvatar 会改成「文字 + 引用头像」。
    // 无头像时也走这里，把 keyboard 一起发出去。
    const mode = await sendTextWithAvatar(target, joinNoticeText(entry), avatar, {
      kind: 'join-notice',
      ignoreDailyLimit: true,
      keyboard,
    })
    if (avatar.length > 0 && mode === 'one') logger.info(`qq-free: 入群申请通知已带上头像和按钮（同一条消息）`)
  }

  /**
   * 群内管理员命令：同意 / 拒绝 [申请号]。
   * 返回给群里的被动回复文本；非命令返回 null。
   */
  function handleMemberRemove(data) {
    const groupOpenid = String(data.group_openid ?? data.group_id ?? '')
    const memberOpenid = String(data.member_openid ?? data.user_openid ?? '')
    if (groupOpenid.length === 0 || memberOpenid.length === 0) return
    const removed = state.members.find((item) => item.groupOpenid === groupOpenid && item.openid === memberOpenid)
    const removedLabel = memberDisplayName(removed?.name ?? '', memberOpenid)
    state.members = state.members.filter((item) => !(item.groupOpenid === groupOpenid && item.openid === memberOpenid))
    state.groupManagers = state.groupManagers.filter((item) => !(item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid))
    state.blockedMembers = state.blockedMembers.filter((item) => !(item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid))
    state.blockedMentions = state.blockedMentions.filter((item) => !(item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid))
    delete state.memberJoins[`${groupOpenid}:${memberOpenid}`]
    delete state.memberActivity[`${groupOpenid}:${memberOpenid}`]
    for (const entry of [...state.joinVerifications].filter((item) => item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid)) {
      clearVerification(entry)
    }
    const groupName = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)?.name || ''
    appendLog({
      at: new Date().toISOString(),
      scope: 'group',
      openid: groupOpenid,
      name: groupName || '成员变动',
      text: `退群/被移出：${removedLabel}（${memberOpenid.slice(-6)}）`,
      ok: true,
      kind: 'member-remove',
    })
  }

  /** 清空某个群的本地成员记录（只清记录，不影响群成员本身）。 */
  function clearGroupMemberRecords(groupOpenid) {
    const before = state.members.filter((item) => item.groupOpenid === groupOpenid).length
    state.members = state.members.filter((item) => item.groupOpenid !== groupOpenid)
    for (const key of Object.keys(state.memberActivity)) {
      if (key.startsWith(`${groupOpenid}:`)) delete state.memberActivity[key]
    }
    persistState()
    appendLog({
      at: new Date().toISOString(),
      scope: 'group',
      openid: groupOpenid,
      name: state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)?.name || '成员记录',
      text: `清空本群成员记录 ${before} 条（不影响群里成员）`,
      ok: true,
      kind: 'members-sync',
    })
    return { cleared: before }
  }

  /**
   * 解析入群成员的真实昵称：
   * 入群事件自带 → 本地已知 → 官方成员详情（多数机器人没有 11253 权限）→ OneBot 按入群时间匹配。
   * 都拿不到就返回空串，展示层会回退成「成员+尾号」。
   */
  async function resolveJoinMemberName(groupOpenid, memberOpenid, rawName = '') {
    let name = String(rawName ?? '').trim()
    if (name === memberOpenid) name = ''
    if (name.length > 0) return name
    if (groupOpenid.length === 0 || memberOpenid.length === 0) return ''
    const known = state.members.find((item) => item.groupOpenid === groupOpenid && item.openid === memberOpenid)
    name = String(known?.name ?? '').trim()
    if (name.length > 0) return name
    try {
      const detail = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/members/${encodeURIComponent(memberOpenid)}`)
      name = String(detail?.username ?? detail?.nickname ?? '').trim()
      if (name.length > 0) return name
    } catch {
      // 没有成员详情权限（11253）：继续用 OneBot 兜底
    }
    if (napcatClient.status().connected === true) {
      try {
        const meta = await napcatMemberMeta(groupOpenid, memberOpenid, '')
        name = String(meta?.name ?? '').trim()
        if (name.length > 0) {
          const record = state.members.find((item) => item.groupOpenid === groupOpenid && item.openid === memberOpenid)
          if (record) {
            record.name = name.slice(0, 80)
            if (meta?.qq) record.qq = String(meta.qq)
            if (Number.isFinite(Number(meta?.level))) record.level = Number(meta.level)
            if (Number.isFinite(Number(meta?.qqLevel))) record.qqLevel = Number(meta.qqLevel)
            persistState()
          }
        }
      } catch {
        // OneBot 没连上或匹配不到：保持空名
      }
    }
    return name
  }

  async function handleMemberAdd(data) {    const groupOpenid = String(data.group_openid ?? '')
    const memberOpenid = String(data.member_openid ?? '')
    // 该成员已经在验证中且未超时：多半是同一入群事件被平台重推（Webhook 重试），不重复发验证/欢迎
    if (groupOpenid.length > 0 && memberOpenid.length > 0
      && state.joinVerifications.some((item) => item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid
        && item.deferred !== true && Number(item.expiresAt) > Date.now())) return
    // 同一个成员 15 秒内已经处理过入群（官方 Webhook / WebSocket / OneBot 重复推送）：直接跳过，避免重复欢迎/验证
    if (groupOpenid.length > 0 && memberOpenid.length > 0) {
      const addKey = `${groupOpenid}:${memberOpenid}`
      const lastAddAt = Number(recentMemberAddHandled.get(addKey) ?? 0)
      if (lastAddAt > 0 && Date.now() - lastAddAt < 15_000) {
        logger.info(`qq-free: 15 秒内已处理过该成员入群，跳过重复事件 ${memberOpenid.slice(-6)}`)
        return
      }
      recentMemberAddHandled.set(addKey, Date.now())
      if (recentMemberAddHandled.size > 500) {
        for (const [key, at] of recentMemberAddHandled) if (Date.now() - at > 60_000) recentMemberAddHandled.delete(key)
      }
    }
    if (groupOpenid.length > 0 && memberOpenid.length > 0) {
      state.memberJoins[`${groupOpenid}:${memberOpenid}`] = String(data.timestamp ?? new Date().toISOString())
      state.pendingJoins = state.pendingJoins.filter((item) => !(item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid))
    }
    // 官方入群事件经常不带昵称：复用本地已知昵称，再查成员详情，最后用 OneBot 按入群时间匹配。
    // 这样验证消息、日志和后台成员列表都不会只显示「成员+openid尾号」。
    const joinName = await resolveJoinMemberName(groupOpenid, memberOpenid, data.username ?? data.member_nickname ?? '')
    if (groupOpenid.length > 0 && memberOpenid.length > 0) {
      // 新人入群立即进成员列表，不用等他说话
      rememberMember({
        groupOpenid,
        memberOpenid,
        username: joinName,
        memberRole: String(data.member_role ?? 'member'),
      })
      // 检测到入群后，用 OneBot 补全 QQ号 / QQ等级 / 群等级 / 昵称（只读，不改群）
      if (napcatClient.status().connected === true) {
        try {
          const meta = await napcatMemberMeta(groupOpenid, memberOpenid, joinName)
          const record = state.members.find((item) => item.groupOpenid === groupOpenid && item.openid === memberOpenid)
          if (record && meta) {
            if (!record.name && String(meta.name ?? '').trim().length > 0) record.name = String(meta.name).trim().slice(0, 80)
            if (String(meta.qq ?? '').trim().length > 0) record.qq = String(meta.qq).trim()
            if (Number.isFinite(Number(meta.level))) record.level = Number(meta.level)
            if (Number.isFinite(Number(meta.qqLevel))) record.qqLevel = Number(meta.qqLevel)
            persistState()
          }
        } catch {
          // OneBot 没连上/匹配不到：不影响入群流程
        }
      }
      appendLog({
        at: new Date().toISOString(),
        scope: 'group',
        openid: groupOpenid,
        name: state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)?.name || '成员变动',
        text: `成员进群：${memberDisplayName(joinName, memberOpenid)}（${memberOpenid.slice(-6)}）`,
        ok: true,
        kind: 'member-add',
      })
    } else {
      persistState()
    }
    const enriched = { ...data, username: joinName || data.username || '' }
    await startJoinVerification(enriched)
    await sendWelcome(enriched)
  }

  function isOwnerMember(memberOpenid) {
    const owner = String(liveConfig.ownerOpenid || '').trim()
    return owner.length > 0 && owner === String(memberOpenid ?? '')
  }

  function isGroupDelegate(groupOpenid, memberOpenid) {
    return state.groupManagers.some((item) => item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid)
  }

  function isGroupManager(groupOpenid, memberOpenid, role) {
    return role === 'admin' || role === 'owner' || isOwnerMember(memberOpenid) || isGroupDelegate(groupOpenid, memberOpenid)
  }

  function canConfigureManagers(memberOpenid, role) {
    return role === 'admin' || role === 'owner' || isOwnerMember(memberOpenid)
  }

  /**
   * 权限完整性自检：逐项探测当前群「插件需要用到的能力」是否可用。
   *
   * 每一项都真实调用一次接口（只读，不改群状态），把失败原因归类成用户能看懂的一句话，
   * 用于回答「为什么这个功能没反应」。
   */
  async function checkGroupPermissions(groupOpenid) {
    const saved = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid) ?? null
    const groupName = saved?.name ?? groupOpenid
    const checks = []

    async function probe(key, label, feature, run) {
      const started = Date.now()
      try {
        const detail = await run()
        checks.push({
          key,
          label,
          feature,
          ok: true,
          ms: Date.now() - started,
          detail: detail === undefined || detail === null ? '' : String(detail).slice(0, 200),
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        checks.push({
          key,
          label,
          feature,
          ok: false,
          ms: Date.now() - started,
          error: message.slice(0, 300),
          reason: explainPermissionError(message),
        })
      }
    }

    // 1. 官方群信息（群名、群主、人数）
    await probe('group-info', '读取群信息', null, async () => {
      const info = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/info`)
      return String(info?.group_name ?? info?.name ?? 'OK')
    })

    // 1.5 机器人群内状态与管理员权限（2026-12-11 官方更新：bot_state 返回 admin_permissions 等）
    await probe('bot-state', '机器人群内状态与权限', null, async () => {
      const st = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/bot_state`)
      rememberBotState(groupOpenid, {
        memberOpenid: String(st?.member_openid ?? ''),
        joinedAt: String(st?.joined_at ?? ''),
        role: String(st?.member_role ?? ''),
        allowProactiveMsg: typeof st?.allow_proactive_msg === 'boolean' ? st.allow_proactive_msg : undefined,
        recvScope: String(st?.recv_msg_setting ?? ''),
        adminPermissions: normalizeAdminPermissions(st?.admin_permissions),
      })
      return botStateText(st)
    })

    // 2. 群成员详情（「获取信息」命令依赖）
    await probe('member-detail', '读取群成员资料', 'commands', async () => {
      const owner = String(liveConfig.ownerOpenid ?? '').trim()
      if (owner.length === 0) return '无主人 openid，跳过实测'
      const info = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/members/${encodeURIComponent(owner)}`)
      return String(info?.username ?? 'OK')
    })

    // 3. 群成员列表：不再自动整表加载；手动同步/加载名单走 OneBot 只读接口
    await probe('member-list', '获取群成员列表（OneBot 只读同步）', 'commands', async () => {
      const st = napcatClient.status()
      if (st.connected !== true) throw new Error('OneBot 未连接')
      return 'OneBot 已连接：可在后台手动「同步群成员 / 加载群成员名单」（不自动整表加载）'
    })

    // 4. 禁言/解除禁言（群管理依赖，常开）
    await probe('restrict', '禁言 / 解除禁言', 'commands', async () => {
      // 只读：查询当前禁言规则，不修改
      await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/restrict_chat_setting`)
      return '可读取禁言规则'
    })

    // 5. 主动消息（入群欢迎、定时公告依赖）：bot_state 现在直接给出群主是否允许主动消息
    await probe('proactive', '发送主动消息（欢迎/公告）', 'welcome', async () => {
      const st = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/bot_state`).catch(() => null)
      if (st) {
        rememberBotState(groupOpenid, {
          allowProactiveMsg: typeof st.allow_proactive_msg === 'boolean' ? st.allow_proactive_msg : undefined,
        })
      }
      if (st && st.allow_proactive_msg === false) {
        throw new Error('群主未开启「允许机器人主动发言」（在 QQ 群设置里打开后才能发欢迎/公告）')
      }
      if (st && st.allow_proactive_msg === true) return '群主已允许机器人主动发言'
      return '凭据可用（主动消息额度需实际发送才能确认）'
    })

    // 6. 入群申请处理（官方接口是 join_request_list，之前误写成 join_requests 一直 404）
    await probe('join-request', '处理入群申请', 'joinRequest', async () => {
      const data = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/join_request_list`)
      const list = Array.isArray(data?.list) ? data.list : (Array.isArray(data?.requests) ? data.requests : [])
      return `待处理 ${list.length} 条`
    })

    // 7. OneBot 连接（撤回复述、QQ号/等级补全依赖）
    await probe('onebot', 'OneBot 连接（QQ号/等级/复述）', 'recall', async () => {
      const st = napcatClient.status()
      if (st.connected !== true) throw new Error('OneBot 未连接（请检查 LLBot 是否在线）')
      return `已登录 ${st.loginNickname || ''} ${st.loginUser || ''}`.trim()
    })

    // 8. 撤回消息（违规内容自动撤回依赖）
    await probe('recall-api', '撤回群消息', 'moderation', async () => {
      if (napcatClient.status().connected === true) return 'OneBot 可用作兜底'
      await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/info`)
      return '仅官方接口可用'
    })

    // 汇总：把失败的项按功能归组，给出「哪项能力没开」
    const failed = checks.filter((item) => item.ok !== true)
    const missing = [...new Set(failed.map((item) => item.reason).filter(Boolean))]
    const enabledFeatures = GROUP_FEATURES.filter((feature) => featureEnabled(groupOpenid, feature))
    const lines = [
      `🔧 权限完整性自检：${groupName}`,
      `已开启功能：${enabledFeatures.length > 0 ? enabledFeatures.join('、') : '（全部关闭）'}`,
      '常开能力：获取信息、群管理（群信息 / 禁言 / 解禁 / 踢人 / 代管 / 引用撤回）',
      '',
    ]
    for (const item of checks) {
      lines.push(`${item.ok ? '✅' : '❌'} ${item.label}${item.detail ? ` — ${item.detail}` : ''}${item.ok ? '' : ` — ${item.reason}`}`)
    }
    if (missing.length > 0) {
      lines.push('', '需要处理：')
      for (const item of missing) lines.push(`· ${item}`)
    } else {
      lines.push('', '结论：本群该用到的权限都正常。')
    }
    return {
      groupOpenid,
      groupName,
      checks,
      missing,
      enabledFeatures,
      text: lines.join('\n'),
      ok: missing.length === 0,
    }
  }

  /** 把接口报错翻译成「缺什么权限」。 */
  function explainPermissionError(message) {
    const text = String(message ?? '')
    if (/群主未开启|未开启.*主动发言/.test(text)) return '群主未在群设置里开启「允许机器人主动发言」'
    if (/11253|没有.*权限|permission|forbidden|403/i.test(text)) return '缺少该接口权限（QQ 开放平台未开通）'
    if (/40034105|主动消息/.test(text)) return '缺少「主动消息」权限/额度（QQ 开放平台）'
    if (/40054002|禁言/.test(text)) return '机器人在本群被禁言'
    if (/未连接|OneBot/.test(text)) return 'OneBot 未连接'
    if (/群名没有对上/.test(text)) return '群名与 OneBot 群不匹配'
    if (/11001|不支持的调用/.test(text)) return '平台不支持该接口调用（接口地址或能力已变更）'
    if (/超时|timeout/i.test(text)) return '接口超时（网络或平台限流）'
    if (/401|token/i.test(text)) return '机器人凭据失效（appId/appSecret）'
    return '接口调用失败'
  }

  async function groupInfoReply(groupOpenid) {
    const saved = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid) ?? null
    let official = null
    try {
      official = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/info`)
    } catch {
      // 群信息接口可能需要内邀权限，退回 OneBot / 本地信息
    }
    let napcatDetail = null
    let napcatInfo = null
    let napcatMembers = []
    let matchedGroupId = ''
    try {
      if (napcatClient.status().connected === true) {
        const groups = await napcatGroups()
        const groupTarget = { scope: 'group', openid: groupOpenid, name: saved?.name ?? '' }
        matchedGroupId = await resolveNapcatGroupIdSmart(groupTarget, groups)
        const groupId = matchedGroupId
        if (groupId.length > 0) {
          try {
            napcatDetail = await napcatClient.getGroupDetailInfo(groupId)
          } catch {
            // 群资料失败就退回群列表/本地信息
          }
          try {
            napcatInfo = await napcatClient.getGroupInfo(groupId)
          } catch {
            // 部分 OneBot 实现没有 get_group_info
          }
        }
      }
    } catch {
      // OneBot 不可用时完全退回官方/本地
    }
    const name = String(napcatInfo?.group_name ?? napcatDetail?.groupName ?? official?.group_name ?? official?.name ?? saved?.name ?? '').trim() || '未知'
    // 建群时间：优先 OneBot 群资料（groupCreateTime / group_create_time），官方接口不开放时这就是唯一来源
    const createRaw = Number(napcatDetail?.groupCreateTime ?? napcatInfo?.group_create_time ?? official?.group_create_time ?? 0)
    const createAt = createRaw > 0 ? formatJoinDate(new Date(createRaw * 1000)) : ''
    const memberCount = napcatMembers.length > 0
      ? napcatMembers.length
      : (Number(napcatInfo?.member_count) > 0
        ? Number(napcatInfo.member_count)
        : (Number(napcatDetail?.memberNum) > 0
          ? Number(napcatDetail.memberNum)
          : (official?.member_count !== undefined ? Number(official.member_count) : null)))
    const lines = [
      '📋 群聊信息',
      `群名称：${name}`,
      `QQ 群号：${matchedGroupId.length > 0 ? matchedGroupId : '未匹配（同名群未确认）'}`,
      `建群时间：${createAt || '未知（群资料接口没返回建群时间）'}`,
      `群成员：${memberCount !== null ? `${memberCount} 人` : '未知'}`,
      `群 openid：${groupOpenid}`,
    ]
    // 2026-12-11 起官方群信息接口带 owner_openid（群主）；旧字段 group_founder_openid 兜底
    const ownerOpenid = String(official?.owner_openid ?? official?.group_founder_openid ?? '').trim()
    if (ownerOpenid.length > 0) lines.push(`群主 openid：${ownerOpenid}`)
    const botState = state.botStates?.[groupOpenid]
    if (botState && typeof botState === 'object') {
      lines.push(`机器人：${botStateText({
        member_role: botState.role,
        allow_proactive_msg: botState.allowProactiveMsg,
        recv_msg_setting: botState.recvScope,
        admin_permissions: botState.adminPermissions,
      })}`)
    }
    // 2026-12-11 新增「查询群公告列表」：顺手显示最新一条（没有权限/接口不可用时省略）
    try {
      const ann = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/announces?limit=1`)
      const first = Array.isArray(ann?.announces) ? ann.announces[0] : null
      if (first) {
        const kind = first.type === 'instruction' ? '入群须知' : '群公告'
        const text = String(first.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
        const date = String(first.publish_time ?? '').replace('T', ' ').slice(0, 16)
        lines.push(`最新${kind}：${text || '（无文字）'}${date ? `（${date}）` : ''}`)
      }
    } catch {
      // 没有公告接口权限时省略
    }
    return lines.join('\n')
  }

  /** 查询群公告列表（官方 2026-12-11 新增接口）：只读展示最新 5 条，含入群须知。 */
  async function groupAnnouncementsReply(groupOpenid) {
    const data = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/announces?limit=5`)
    const list = Array.isArray(data?.announces) ? data.announces : []
    if (list.length === 0) return '📢 群公告：当前群没有公告或入群须知。'
    const lines = [`📢 群公告（${list.length} 条）`]
    list.forEach((item, index) => {
      const kind = item?.type === 'instruction' ? '入群须知' : '公告'
      const pinned = item?.pinned === true ? '📌置顶 ' : ''
      const content = String(item?.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
      const images = Array.isArray(item?.images) ? item.images.length : 0
      const meta = [
        String(item?.publish_time ?? '').replace('T', ' ').slice(0, 16),
        String(item?.publisher_name ?? '').trim() ? `发布人：${String(item.publisher_name).trim()}` : '',
        Number(item?.read_count) > 0 ? `已读 ${Number(item.read_count)}` : '',
      ].filter(Boolean).join(' · ')
      lines.push(`${index + 1}. [${kind}]${pinned}${content || '（无文字）'}${images > 0 ? `（${images} 张图）` : ''}${meta ? `\n   ${meta}` : ''}`)
    })
    if (String(data?.next_cursor ?? '').length > 0) lines.push('（还有更多公告，仅显示最新 5 条）')
    return lines.join('\n')
  }

  const verificationTimers = new Map()
  // 已超时/已处罚的验证按钮：记录按钮所属成员；之后有人再点这些旧按钮时回复「验证已超时」（只提示一次），
  // 再点就检查是否已完成验证，未完成且开启「允许进行多次验证」时重新发验证码（30 分钟内有效）
  const expiredVerifyButtons = new Map()
  // 已超时/已处罚的验证（按群+成员）：发送数字方式下，成员再发旧验证码时只提示一次超时，
  // 再发且开了「允许进行多次验证」时重新发验证码
  const expiredVerifyMembers = new Map()
  // 已通过验证的旧按钮：通过后再点同一条验证消息里的按钮，回复「验证已通过」（30 分钟内有效）
  const passedVerifyButtons = new Map()
  // 已通过验证的旧验证码（指令按钮点一下会发来旧验证码）：再点时提示「验证已失效或已处理。」（30 分钟内有效）
  const passedVerifyCodes = new Map()
  /** 记下这次验证的旧验证码：通过后再点旧按钮（发来旧验证码）时提示「验证已失效或已处理。」。 */
  function rememberPassedVerifyCodes(entry) {
    const codes = new Set()
    if (entry.code) codes.add(String(entry.code))
    for (const option of Array.isArray(entry.options) ? entry.options : []) {
      if (option && option.code) codes.add(String(option.code))
    }
    const now = Date.now()
    passedVerifyCodes.set(verificationKey(entry.groupOpenid, entry.memberOpenid), { at: now, codes: [...codes] })
    for (const [key, record] of passedVerifyCodes) {
      if (now - (Number(record?.at) || 0) > 24 * 60 * 60_000) passedVerifyCodes.delete(key)
    }
  }
  // 已通过验证的成员（groupOpenid:memberOpenid → 时间）：旧按钮再点直接无视
  const passedVerifyMembers = new Map()
  /**
   * 名单链接已经放行的人（groupOpenid:memberOpenid → 放行时间）。
   * 入群事件比申请事件晚到，这里留个记号，让入群人机验证直接跳过这个人。
   */
  const whitelistApprovedMembers = new Map()
  /** 放行记号只留 10 分钟：入群事件正常几秒内就到，太久没来就不用再等。 */
  const WHITELIST_APPROVAL_TTL_MS = 10 * 60_000
  function rememberWhitelistApproval(groupOpenid, memberOpenid) {
    const now = Date.now()
    for (const [key, at] of whitelistApprovedMembers) {
      if (now - at > WHITELIST_APPROVAL_TTL_MS) whitelistApprovedMembers.delete(key)
    }
    whitelistApprovedMembers.set(verificationKey(groupOpenid, memberOpenid), now)
  }

  function verificationKey(groupOpenid, memberOpenid) {
    return `${groupOpenid}:${memberOpenid}`
  }

  /** 记下刚通过验证的成员：之后他再点旧验证按钮，直接无视（不重复发码/不重复提示）。 */
  function rememberPassedMember(groupOpenid, memberOpenid) {
    const now = Date.now()
    for (const [key, at] of passedVerifyMembers) {
      if (now - at > 30 * 60_000) passedVerifyMembers.delete(key)
    }
    passedVerifyMembers.set(verificationKey(groupOpenid, memberOpenid), now)
  }

  function memberPassedRecently(groupOpenid, memberOpenid) {
    const at = passedVerifyMembers.get(verificationKey(groupOpenid, memberOpenid))
    return at !== undefined && Date.now() - at < 30 * 60_000
  }

  /** 验证失败/通过后再点按钮的提示间隔：同一个人两分钟内只提示（或重发）一次。 */
  const VERIFY_CLICK_COOLDOWN_MS = 2 * 60_000

  /** 记录「这个人验证失败过」：再点旧按钮时用来判断要不要重新发验证。 */
  function recordVerifyFailed(entry, { muted = false, kicked = false } = {}) {
    const key = verificationKey(entry.groupOpenid, entry.memberOpenid)
    const now = Date.now()
    const codes = new Set()
    if (entry.code) codes.add(String(entry.code))
    for (const option of Array.isArray(entry.options) ? entry.options : []) {
      if (option && option.code) codes.add(String(option.code))
    }
    state.verifyFailedMembers[key] = {
      at: now,
      groupOpenid: entry.groupOpenid,
      memberOpenid: entry.memberOpenid,
      name: entry.name || '',
      codes: [...codes],
      muted: muted === true,
      kicked: kicked === true,
      mutedOnJoin: entry.mutedOnJoin === true,
      second: entry.second === true,
    }
    // 不重置 verifyResendAt：首次失败时它本来就是空的（可立即重发），
    // 两分钟内再次失败时保留上次重发时间 → 两分钟内不再提示/重发
    delete state.verifyPassedMembers[key]
    delete state.verifyPassedPromptAt[key]
    if (Object.keys(state.verifyFailedMembers).length > 1000) {
      const entries = Object.entries(state.verifyFailedMembers).sort((left, right) => (Number(left[1]?.at) || 0) - (Number(right[1]?.at) || 0))
      for (const [oldKey] of entries.slice(0, entries.length - 1000)) {
        delete state.verifyFailedMembers[oldKey]
        delete state.verifyResendAt[oldKey]
      }
    }
    persistState()
  }

  /** 记录「这个人已经通过验证」：再点旧按钮时提示「验证已失效或已处理。」。 */
  function recordVerifyPassed(groupOpenid, memberOpenid) {
    const key = verificationKey(groupOpenid, memberOpenid)
    state.verifyPassedMembers[key] = Date.now()
    delete state.verifyFailedMembers[key]
    delete state.verifyResendAt[key]
    delete state.verifyPassedPromptAt[key]
    if (Object.keys(state.verifyPassedMembers).length > 1000) {
      const entries = Object.entries(state.verifyPassedMembers).sort((left, right) => (Number(left[1]) || 0) - (Number(right[1]) || 0))
      for (const [oldKey] of entries.slice(0, entries.length - 1000)) delete state.verifyPassedMembers[oldKey]
    }
    persistState()
  }

  /** 这个人是否验证失败过（先看内存里的旧记录，再看持久化记录）。 */
  function verifyFailedRecord(groupOpenid, memberOpenid) {
    const key = verificationKey(groupOpenid, memberOpenid)
    const stored = state.verifyFailedMembers[key]
    if (stored !== undefined && Date.now() - (Number(stored.at) || 0) < 24 * 60 * 60_000) return stored
    return null
  }

  /** 这个人是否已经通过验证（先看内存里的旧记录，再看持久化记录）。 */
  function verifyPassedRecord(groupOpenid, memberOpenid) {
    const key = verificationKey(groupOpenid, memberOpenid)
    if (memberPassedRecently(groupOpenid, memberOpenid)) return true
    const at = Number(state.verifyPassedMembers[key]) || 0
    return at > 0 && Date.now() - at < 24 * 60 * 60_000
  }

  /**
   * 验证失败过的人再点按钮：两分钟一次重新发送入群验证。
   * @returns {Promise<{ignore?: boolean, reply: string}>} 两分钟内重复点击时返回空回复（不做提示）
   */
  async function resendVerificationForFailedMember(groupOpenid, memberOpenid, failed) {
    // 没开「允许进行多次验证」时不再重新发码，按验证已失效处理
    if (!joinVerifySecondEnabled(groupOpenid)) return { reply: '验证已失效或已处理。' }
    const verifyKey = verificationKey(groupOpenid, memberOpenid)
    const lastResend = Number(state.verifyResendAt[verifyKey]) || 0
    if (Date.now() - lastResend < VERIFY_CLICK_COOLDOWN_MS) return { ignore: true, reply: '' }
    state.verifyResendAt[verifyKey] = Date.now()
    persistState()
    // 提示要在新的验证消息前面：先发提示，再发送验证
    try {
      await sendText(
        { scope: 'group', openid: groupOpenid, name: '入群验证' },
        '该验证已失效或已处理。检测到未完成入群验证，将重新发送入群验证。',
        { kind: 'join-verify', ignoreDailyLimit: true },
      )
    } catch (error) {
      logger.warn(`qq-free: 发送重新验证提示失败 ${error instanceof Error ? error.message : String(error)}`)
    }
    // 已经有在途验证也替换成新的一遍：先清掉旧的，否则 startJoinVerification 会认为已有验证而不重发
    const active = state.joinVerifications.find((item) => item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid)
    if (active) clearVerification(active)
    const second = joinVerifySecondEnabled(groupOpenid)
    await startJoinVerification(
      { group_openid: groupOpenid, member_openid: memberOpenid, username: failed?.name || '' },
      {
        second,
        skipMuteCheck: true,
        unmute: second && (failed?.muted === true || failed?.mutedOnJoin === true),
      },
    )
    appendLog({
      at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证',
      text: `${failed?.name || memberOpenid} 点旧验证按钮，检测到未完成入群验证，已重新发送入群验证`,
      ok: true, kind: 'join-verify',
    })
    // 提示已经作为普通消息发在验证消息前面了，这里不再用互动回复重复发一次
    return { ignore: true, reply: '' }
  }

  // Webhook 回调地址验证通过 / 收到平台事件后置为 true：按钮验证就可以用「回调按钮」（点一下直接回调，不用发消息）。
  // 持久化到 state，重启后不会退回指令按钮（平台只在保存回调地址时验证一次）。
  let webhookActive = state.webhookActive === true

  /** 本群单独保存的人机验证设置（没单独设置就沿用全局默认）。 */
  function joinVerifyRule(groupOpenid) {
    const rule = groupOpenid ? state.joinVerifyRules?.[groupOpenid] : null
    return rule && typeof rule === 'object' ? rule : {}
  }

  /** 入群验证方式：code=群里回复数字（原有），button=点击消息里的数字按钮（新）。 */
  function joinVerifyMethod(groupOpenid) {
    const rule = joinVerifyRule(groupOpenid)
    const value = rule.method === 'button' || rule.method === 'code' ? rule.method : liveConfig.joinVerifyMethod
    return value === 'button' ? 'button' : 'code'
  }

  /** 新人入群后是否先禁言 30 天（仅按钮验证方式生效；验证通过自动解禁）。 */
  function joinVerifyMuteOnJoin(groupOpenid) {
    const rule = joinVerifyRule(groupOpenid)
    const value = rule.muteOnJoin === 'mute30d' || rule.muteOnJoin === 'none' ? rule.muteOnJoin : liveConfig.joinVerifyMuteOnJoin
    return value === 'mute30d' ? 'mute30d' : 'none'
  }

  /** 允许进行多次验证：验证失败/超时后，再点旧验证按钮/发旧验证码会重新发验证码，可反复多次。 */
  function joinVerifySecondEnabled(groupOpenid) {
    if (liveConfig.joinVerifySecondEnabled !== true) return false
    const groups = Array.isArray(liveConfig.joinVerifySecondGroups) ? liveConfig.joinVerifySecondGroups : []
    return groups.includes(groupOpenid) && verifyGroupEnabled(groupOpenid)
  }

  /** 入群验证图片先传到平台素材库，用完释放（避免占满 100 张配额）。 */
  function releaseVerifyImage(entry) {
    const imageId = String(entry.mediaImageId ?? '')
    if (imageId.length === 0) return
    entry.mediaImageId = ''
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const token = await getAccessToken(liveConfig)
          await deleteMarkdownImage({
            apiBase: String(liveConfig.apiBase || 'https://api.sgroup.qq.com'),
            token,
            imageId,
          })
        } catch {
          // 素材删除失败不影响验证结果，90 天后平台会自动清理
        }
      })()
    }, 60_000)
    timer.unref?.()
  }

  /** 每个成员最近一次入群验证消息 id：重发新验证时撤回旧消息，避免成员点到已经失效的旧按钮。 */
  const lastVerifyMessageIds = new Map()
  async function rememberVerifyMessages(entry, messageIds) {
    const key = verificationKey(entry.groupOpenid, entry.memberOpenid)
    const ids = (Array.isArray(messageIds) ? messageIds : [messageIds])
      .map((id) => String(id ?? ''))
      .filter((id) => id.length > 0)
    const previous = lastVerifyMessageIds.get(key)
    if (ids.length > 0) {
      lastVerifyMessageIds.set(key, { messageIds: ids, at: Date.now() })
      if (lastVerifyMessageIds.size > 500) {
        const oldest = lastVerifyMessageIds.keys().next().value
        lastVerifyMessageIds.delete(oldest)
      }
    }
    if (previous === undefined || Date.now() - (Number(previous.at) || 0) > 30 * 60_000) return
    for (const id of previous.messageIds || []) {
      if (ids.includes(id)) continue
      await recallGroupMessage(entry.groupOpenid, id, '撤回旧入群验证消息')
    }
  }

  function clearVerification(entry) {
    const key = verificationKey(entry.groupOpenid, entry.memberOpenid)
    const timer = verificationTimers.get(key)
    if (timer !== undefined) clearTimeout(timer)
    verificationTimers.delete(key)
    state.joinVerifications = state.joinVerifications.filter((item) => !(item.groupOpenid === entry.groupOpenid && item.memberOpenid === entry.memberOpenid))
    persistState()
    releaseVerifyImage(entry)
    if (entry.imagePath) {
      try { unlinkSync(entry.imagePath) } catch { /* ignore */ }
    }
  }

  function pauseVerification(entry) {
    const key = verificationKey(entry.groupOpenid, entry.memberOpenid)
    const timer = verificationTimers.get(key)
    if (timer !== undefined) clearTimeout(timer)
    verificationTimers.delete(key)
  }

  /** 跳过本次人机验证：直接放行（不踢人），memberOpenid 为空表示本群全部跳过。 */
  function skipJoinVerification(groupOpenid, memberOpenid = '') {
    const target = String(memberOpenid ?? '').trim()
    const entries = state.joinVerifications.filter((item) => item.groupOpenid === groupOpenid
      && (target.length === 0 || item.memberOpenid === target))
    for (const entry of entries) {
      clearVerification(entry)
      recentMemberAddHandled.delete(`${groupOpenid}:${entry.memberOpenid}`)
      appendLog({
        at: new Date().toISOString(),
        scope: 'group',
        openid: groupOpenid,
        name: '入群验证',
        text: `跳过 ${entry.name || entry.memberOpenid} 的本次人机验证（不踢人）`,
        ok: true,
        kind: 'join-verify',
      })
    }
    persistState()
    return entries.length
  }

  function joinVerifyFailAction(groupOpenid) {
    const rule = joinVerifyRule(groupOpenid)
    const value = rule.failAction === 'mute' || rule.failAction === 'kick' ? rule.failAction : liveConfig.joinVerifyFailAction
    return value === 'mute' ? 'mute' : 'kick'
  }

  function joinVerifyMuteMinutes(groupOpenid) {
    const rule = joinVerifyRule(groupOpenid)
    const raw = rule.muteMinutes !== undefined ? rule.muteMinutes : liveConfig.joinVerifyMuteMinutes
    return Math.max(1, Math.min(43200, Number(raw) || 60))
  }

  /** 验证失败的处理文案：按本群设置是「踢出」还是「禁言 N 分钟」。 */
  function joinVerifyFailureText(entry, reason) {
    const name = entry.name || entry.memberOpenid
    const prefix = String(reason ?? '').trim() || `${name} 未完成人机验证`
    const action = joinVerifyFailAction(entry.groupOpenid)
    if (action === 'mute') return `${prefix}，已禁言 ${joinVerifyMuteMinutes(entry.groupOpenid)} 分钟。可在两分钟后重试`
    return `${prefix}，已被移出群聊。`
  }

  /** 验证失败：按本群配置踢出或禁言自定义时长；允许进行多次验证时每次失败都按同一规则处理。 */
  async function penalizeUnverified(entry, reason) {
    if (entry.deferred === true) return
    // 记下这次验证的按钮和所属成员，之后有人再点旧按钮时只提示一次「验证已超时」，
    // 再点就检查是否完成验证；没完成且开了「允许进行多次验证」时重新发验证码。
    const now = Date.now()
    const expiredRecords = []
    // 同一条验证消息里的 6 个按钮共享「已提示超时」状态：整条验证只提示一次
    const promptedState = { prompted: false }
    const oldCodes = new Set()
    if (entry.code) oldCodes.add(String(entry.code))
    for (const option of Array.isArray(entry.options) ? entry.options : []) {
      if (option && option.code) oldCodes.add(String(option.code))
    }
    const expiredMemberRecord = {
      at: now,
      groupOpenid: entry.groupOpenid,
      memberOpenid: entry.memberOpenid,
      name: entry.name || '',
      promptedState,
      codes: [...oldCodes],
      muted: false,
      mutedOnJoin: entry.mutedOnJoin === true,
      second: entry.second === true,
    }
    expiredVerifyMembers.set(verificationKey(entry.groupOpenid, entry.memberOpenid), expiredMemberRecord)
    if (expiredVerifyMembers.size > 500) {
      for (const [key, record] of expiredVerifyMembers) {
        if (now - (Number(record?.at) || 0) > 30 * 60_000) expiredVerifyMembers.delete(key)
      }
    }
    for (const option of Array.isArray(entry.options) ? entry.options : []) {
      if (option && typeof option.id === 'string' && option.id.length > 0) {
        const record = {
          at: now,
          groupOpenid: entry.groupOpenid,
          memberOpenid: entry.memberOpenid,
          name: entry.name || '',
          promptedState,
          muted: false,
          mutedOnJoin: entry.mutedOnJoin === true,
          second: entry.second === true,
        }
        expiredVerifyButtons.set(option.id, record)
        expiredRecords.push(record)
      }
    }
    if (expiredVerifyButtons.size > 500) {
      for (const [id, record] of expiredVerifyButtons) {
        if (now - (Number(record?.at) || 0) > 30 * 60_000) expiredVerifyButtons.delete(id)
      }
    }
    clearVerification(entry)
    const action = joinVerifyFailAction(entry.groupOpenid)
    let ok = true
    let detail = ''
    if (action === 'mute') {
      const minutes = joinVerifyMuteMinutes(entry.groupOpenid)
      const groupPath = `/v2/groups/${encodeURIComponent(entry.groupOpenid)}`
      // 入群时已经按「直接禁言 30 天」处理过的话，失败处罚不能把它缩短
      const keepUntil = entry.mutedOnJoin === true ? (Number(entry.muteExpiresAt) || 0) : 0
      const member = {
        op: 'add',
        member_openid: entry.memberOpenid,
        mute_expire_at: new Date(Math.max(Date.now() + minutes * 60_000, keepUntil)).toISOString(),
      }
      try {
        await groupApi('POST', `${groupPath}/restrict_chat_setting`, { members: [member] })
      } catch (error) {
        detail = error instanceof Error ? error.message : String(error)
        // 同一个人之前已经有禁言记录（或被别的机器人抢先禁言）时，QQ 平台对 add 会报错，
        // 这里按群管理里「禁言」命令同样的做法退一步用 update，避免超时该禁言却没禁上。
        try {
          await groupApi('POST', `${groupPath}/restrict_chat_setting`, { members: [{ ...member, op: 'update' }] })
          ok = true
          detail = ''
        } catch (retryError) {
          ok = false
          detail = detail.length > 0 ? detail : (retryError instanceof Error ? retryError.message : String(retryError))
        }
      }
      if (ok) {
        for (const record of expiredRecords) record.muted = true
        expiredMemberRecord.muted = true
      }
      if (!ok) logger.warn(`qq-free: 验证失败禁言失败 ${detail}`)
      appendLog({
        at: new Date().toISOString(), scope: 'group', openid: entry.groupOpenid, name: '入群验证',
        text: `${entry.name || entry.memberOpenid} ${entry.second === true ? '重新验证' : '验证'}失败，${ok ? `已禁言 ${minutes} 分钟` : `禁言 ${minutes} 分钟失败`}${ok ? '' : `：${detail}`}`,
        ok, kind: 'join-verify',
        ...(ok ? {} : { error: detail }),
      })
    } else {
      try {
        await groupApi('POST', `/v2/groups/${encodeURIComponent(entry.groupOpenid)}/batch_remove_members`, { member_openids: [entry.memberOpenid] })
      } catch (error) {
        ok = false
        detail = error instanceof Error ? error.message : String(error)
        logger.warn(`qq-free: 验证失败踢人失败 ${detail}`)
      }
      appendLog({
        at: new Date().toISOString(), scope: 'group', openid: entry.groupOpenid, name: '入群验证',
        text: `${entry.name || entry.memberOpenid} ${entry.second === true ? '重新验证' : '验证'}失败，${ok ? '已移出群聊' : `移出群聊失败：${detail}`}`,
        ok, kind: 'join-verify',
        ...(ok ? {} : { error: detail }),
      })
    }
    if (reason) {
      try {
        const note = ok ? '' : `\n（执行失败：${detail}；请管理员手动处理）`
        await sendText({ scope: 'group', openid: entry.groupOpenid, name: '入群验证' }, `${joinVerifyFailureText(entry, reason)}${note}`, { kind: 'join-verify', ignoreDailyLimit: true })
      } catch {
        // ignore
      }
    }
    // 记下「这个人验证失败过」：他再点旧验证按钮时按规则重新发送验证（两分钟一次）
    recordVerifyFailed(entry, { muted: action === 'mute' && ok, kicked: action !== 'mute' && ok })
    return ok
  }

  function scheduleVerification(entry) {
    // 禁言期间进来的成员没有验证码和到期时间，绝不能被定时踢出
    if (entry.deferred === true) return
    const expiresAt = Number(entry.expiresAt)
    if (!Number.isFinite(expiresAt) || expiresAt <= 0) return
    const key = verificationKey(entry.groupOpenid, entry.memberOpenid)
    const existing = verificationTimers.get(key)
    if (existing !== undefined) clearTimeout(existing)
    const delay = Math.max(0, expiresAt - Date.now())
    const timer = setTimeout(() => {
      const reason = entry.second === true
        ? `${entry.name || entry.memberOpenid} 重新验证未在 ${Number(entry.minutes) || 2} 分钟内完成`
        : `${entry.name || entry.memberOpenid} 未在 ${Number(entry.minutes) || 2} 分钟内完成验证`
      safeBackground(penalizeUnverified(entry, reason), '验证超时处理')
    }, delay)
    timer.unref?.()
    verificationTimers.set(key, timer)
  }

  function verifyGroupEnabled(groupOpenid) {
    // 只认群功能开关；全局名单由 reconcileFeatureConfig 自动派生
    return featureEnabled(groupOpenid, 'joinVerify')
  }

  async function isGroupAllMuted(groupOpenid) {
    try {
      const data = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/restrict_chat_setting`)
      return isMuteRuleActive(data?.global_rule)
    } catch {
      // 查不到禁言状态时按未禁言处理，避免把新成员一直挂着
      return false
    }
  }

  /**
   * 群级禁言规则当前是否生效（官方 GET restrict_chat_setting 的 global_rule）：
   *   mode=always 始终禁言；mode=schedule 时定时/周期规则命中才算禁言。
   * 定时（schedule_rules）和周期（recurring_rules）可能同时存在，任一命中即生效。
   */
  function isMuteRuleActive(rule) {
    const mode = String(rule?.mode ?? 'none')
    if (mode.length === 0 || mode === 'none') return false
    if (mode === 'always' || mode === 'all') return true
    const now = new Date()
    const nowMinute = now.getHours() * 60 + now.getMinutes()
    const parseClock = (value) => {
      const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? ''))
      return match ? Number(match[1]) * 60 + Number(match[2]) : null
    }
    const inClockRange = (start, end) => {
      if (start === null || end === null) return false
      if (start <= end) return nowMinute >= start && nowMinute < end
      return nowMinute >= start || nowMinute < end
    }
    const weekday = now.getDay() === 0 ? 7 : now.getDay()
    const recurring = Array.isArray(rule?.recurring_rules) ? rule.recurring_rules : []
    const schedules = Array.isArray(rule?.schedule_rules) ? rule.schedule_rules : []
    // mode=schedule 但没有规则：不算禁言（以前这里会当成一直禁言，导致新成员永远被挂着）
    if (recurring.length === 0 && schedules.length === 0) return false
    const recurringActive = recurring.some((item) => {
      if (item.enabled === false) return false
      const days = Array.isArray(item.weekdays) ? item.weekdays.map(Number) : []
      if (days.length > 0 && !days.includes(weekday)) return false
      return inClockRange(parseClock(item.start_time), parseClock(item.end_time))
    })
    if (recurringActive) return true
    return schedules.some((item) => {
      if (item.enabled === false) return false
      const start = Date.parse(String(item.start_time ?? item.start_at ?? ''))
      const end = Date.parse(String(item.end_time ?? item.end_at ?? ''))
      if (!Number.isFinite(start) || !Number.isFinite(end)) return false
      return Date.now() >= start && Date.now() < end
    })
  }

  /** 每个群上一次「正确数字按钮」的位置：下次生成不能落在同一个位置。 */
  const lastVerifyCorrectIndex = new Map()

  /**
   * 生成 6 个互不重复的 6 位数字按钮选项：其中恰好一个是正确验证码，
   * 其余 5 个随机生成，最后整体打乱位置（位置随机，不暴露哪个是对的）；
   * 正确数字的位置不会和上一次在同一个群里的位置重复。
   */
  function makeVerifyOptions(code, previousCorrectIndex = -1) {
    const numbers = new Set([String(code)])
    while (numbers.size < 6) numbers.add(String(randomInt(100000, 1000000)))
    const usedIds = new Set()
    const options = [...numbers].map((value) => {
      let id = ''
      do {
        id = `b${randomInt(100000, 999999)}${randomInt(100000, 999999)}`
      } while (usedIds.has(id))
      usedIds.add(id)
      return { id, code: value, correct: value === String(code) }
    })
    for (let index = options.length - 1; index > 0; index -= 1) {
      const swap = randomInt(0, index + 1)
      const temp = options[index]
      options[index] = options[swap]
      options[swap] = temp
    }
    let correctIndex = options.findIndex((option) => option.correct === true)
    if (correctIndex === previousCorrectIndex && options.length > 1) {
      // 位置不能和上一次重复：把正确按钮换到另一个随机位置
      const other = (correctIndex + 1 + randomInt(0, options.length - 2)) % options.length
      const temp = options[correctIndex]
      options[correctIndex] = options[other]
      options[other] = temp
    }
    return options
  }

  /**
   * 把 6 个数字选项拼成 QQ 消息按钮（每行 3 个，共 2 行）。
   * - useCallback=true：回调按钮（action.type=1），点一下平台推 INTERACTION_CREATE（需要 Webhook/互动事件已开通）；
   * - useCallback=false：指令按钮（action.type=2 + enter=true），点一下客户端自动发送 @机器人 + 这个数字，
   *   不走互动回调，作为没开互动权限时的兜底。
   */
  function verifyKeyboard(options, useCallback = false) {
    const toButton = (option) => ({
      id: option.id,
      render_data: {
        label: option.code,
        visited_label: option.code,
        style: 1,
      },
      action: useCallback
        ? {
          type: 1,
          permission: { type: 2, specify_role_ids: [], specify_user_ids: [] },
          data: `vf:${option.id}`,
          unsupport_tips: '请升级 QQ 客户端后点击按钮验证',
        }
        : {
          type: 2,
          permission: { type: 2, specify_role_ids: [], specify_user_ids: [] },
          data: option.code,
          enter: true,
          reply: true,
          unsupport_tips: '请升级 QQ 客户端后点击按钮验证',
        },
    })
    const rows = []
    for (let index = 0; index < options.length; index += 3) {
      rows.push({ buttons: options.slice(index, index + 3).map(toButton) })
    }
    return { content: { rows } }
  }

  /**
   * 按钮验证：图片 + 文字 + 6 个数字按钮合成一条 Markdown 消息。
   * 图片先上传到平台素材库拿 qqbot-media:// 引用（公网图床容易被平台转存失败）。
   */
  async function sendVerifyButtonMessage(entry, minutes, failTip, useCallback = false) {
    const cfg = liveConfig
    const token = await getAccessToken(cfg)
    const base = String(cfg.apiBase || 'https://api.sgroup.qq.com').replace(/\/+$/, '')
    const uploaded = await uploadMarkdownImage({
      apiBase: base,
      token,
      data: readFileSync(entry.imagePath),
      fileName: `verify-${String(entry.memberOpenid).slice(-8)}.png`,
      contentType: 'image/png',
    })
    entry.mediaImageId = String(uploaded.imageId ?? '')
    entry.mediaUrl = String(uploaded.url ?? '')
    const safeName = String(entry.name || '新成员').replace(/[[\]]/g, (char) => (char === '[' ? '［' : '］'))
    const tip = useCallback
      ? '点击下方与图片里 6 位验证码相同的数字按钮完成验证（不用发消息）。'
      : '点击下方与图片里 6 位验证码相同的数字按钮（点一下会自动发送验证码，不用手动输入）；也可以直接 @机器人 回复图片里的 6 位验证码。'
    const content = `<qqbot-at-user id="${entry.memberOpenid}"/> ${entry.second === true ? '请重新完成入群验证。' : `欢迎 ${safeName} 加入本群！`}请在 ${minutes} 分钟内${tip}${failTip}`
    const markdown = `![验证码 #320px #128px](${uploaded.url})\n\n${content}`
    const response = await fetch(`${base}/v2/groups/${encodeURIComponent(entry.groupOpenid)}/messages`, {
      method: 'POST',
      headers: { authorization: `QQBot ${token}`, 'content-type': 'application/json', 'user-agent': 'dsh-qq-free/1.9' },
      body: JSON.stringify({
        msg_type: 2,
        markdown: { content: markdown, force_verify_image_resource: true },
        keyboard: verifyKeyboard(entry.options, useCallback),
      }),
      signal: AbortSignal.timeout(20_000),
    })
    const raw = await response.text()
    let body = null
    try { body = JSON.parse(raw) } catch { body = null }
    if (!response.ok) {
      const code = body && (body.code ?? body.err_code)
      const message = (body && body.message) || raw.slice(0, 200) || response.statusText
      throw new Error(`按钮验证消息发送失败：HTTP ${response.status} ${message}${code !== undefined ? `（平台错误码 ${code}）` : ''}`)
    }
    const messageId = body && typeof body.id === 'string' ? body.id : ''
    if (messageId.length > 0) {
      rememberOfficialGroupMessage({
        groupOpenid: entry.groupOpenid,
        messageId,
        refIndex: body && typeof body.ext_info?.ref_idx === 'string' ? body.ext_info.ref_idx : '',
        username: '机器人',
        content: `[入群验证] ${entry.options.map((option) => option.code).join(' / ')}`,
        timestamp: new Date().toISOString(),
      })
    }
    const target = { scope: 'group', openid: entry.groupOpenid, name: '入群验证' }
    state.usage[`${todayKey()}|${targetKey(target)}`] = usageFor(target) + 1
    return { messageId, refIdx: body?.ext_info?.ref_idx ?? '' }
  }

  /** 禁言 30 天（入群直接禁言，或未完成验证发言超过 5 次的处罚）：失败不阻塞流程，只写日志。 */
  async function applyJoinMute(entry, label = '入群直接禁言 30 天') {
    const minutes = 30 * 24 * 60
    const expireAt = new Date(Date.now() + minutes * 60_000).toISOString()
    const groupPath = `/v2/groups/${encodeURIComponent(entry.groupOpenid)}`
    const member = { op: 'add', member_openid: entry.memberOpenid, mute_expire_at: expireAt }
    try {
      await groupApi('POST', `${groupPath}/restrict_chat_setting`, { members: [member] })
      return expireAt
    } catch (error) {
      // 该成员已有禁言记录时平台对 add 会报错，退一步用 update（与验证失败禁言同样的处理）
      try {
        await groupApi('POST', `${groupPath}/restrict_chat_setting`, { members: [{ ...member, op: 'update' }] })
        return expireAt
      } catch (retryError) {
        const detail = retryError instanceof Error ? retryError.message : String(retryError)
        logger.warn(`qq-free: ${label}失败 ${detail}`)
        appendLog({
          at: new Date().toISOString(), scope: 'group', openid: entry.groupOpenid, name: '入群验证',
          text: `${entry.name || entry.memberOpenid} ${label}失败：${detail}`,
          ok: false, kind: 'join-verify', error: detail,
        })
        return ''
      }
    }
  }

  /** 验证通过后解除验证相关的禁言（入群直接禁言 30 天，或上一次验证失败被禁言）。 */
  async function liftJoinMute(entry) {
    const key = verificationKey(entry.groupOpenid, entry.memberOpenid)
    const failed = verifyFailedRecord(entry.groupOpenid, entry.memberOpenid)
    const mutedByFailure = failed !== null && (failed.muted === true || failed.mutedOnJoin === true)
    if (entry.mutedOnJoin !== true && !mutedByFailure) return true
    try {
      await groupApi('POST', `/v2/groups/${encodeURIComponent(entry.groupOpenid)}/restrict_chat_setting`, {
        members: [{ op: 'del', member_openid: entry.memberOpenid, mute_expire_at: '' }],
      })
      if (mutedByFailure && state.verifyFailedMembers[key]) {
        state.verifyFailedMembers[key].muted = false
        state.verifyFailedMembers[key].mutedOnJoin = false
        persistState()
      }
      return true
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      logger.warn(`qq-free: 解除验证禁言失败 ${detail}`)
      appendLog({
        at: new Date().toISOString(), scope: 'group', openid: entry.groupOpenid, name: '入群验证',
        text: `${entry.name || entry.memberOpenid} 验证通过，但解除禁言失败：${detail}`,
        ok: false, kind: 'join-verify', error: detail,
      })
      return false
    }
  }

  /** 重新验证前解除上一次验证失败留下的禁言，让成员能发消息/点按钮继续验证。 */
  async function liftVerificationMute(groupOpenid, memberOpenid) {
    try {
      await groupApi('POST', `/v2/groups/${encodeURIComponent(groupOpenid)}/restrict_chat_setting`, {
        members: [{ op: 'del', member_openid: memberOpenid, mute_expire_at: '' }],
      })
      return true
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      logger.warn(`qq-free: 重新验证前解除禁言失败 ${detail}`)
      appendLog({
        at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证',
        text: `${memberOpenid.slice(-6)} 重新验证前解除禁言失败：${detail}`,
        ok: false, kind: 'join-verify', error: detail,
      })
      return false
    }
  }

  async function startJoinVerification(data, options = {}) {
    const groupOpenid = String(data.group_openid ?? '')
    const memberOpenid = String(data.member_openid ?? '')
    if (groupOpenid.length === 0 || memberOpenid.length === 0) return
    if (!verifyGroupEnabled(groupOpenid)) return
    if (isGroupFeatureBlocked(groupOpenid, 'joinVerify')) return
    // 机器人自己被拉群不验证；其他新成员（包括主人/代管/管理员）都进入验证
    if (data.bot === true) return
    const second = options.second === true
    // 名单链接放行过的人不再做人机验证：名单里是管理员明确放行的人，
    // 再让他输验证码、超时还要被禁言/踢出，等于白名单白写了。
    if (whitelistApprovedMembers.has(verificationKey(groupOpenid, memberOpenid))) {
      whitelistApprovedMembers.delete(verificationKey(groupOpenid, memberOpenid))
      appendLog({
        at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证',
        text: `${String(data.username ?? data.member_nickname ?? memberOpenid)} 在名单链接里，已放行、跳过人机验证`,
        ok: true, kind: 'join-verify',
      })
      return
    }
    // 入群事件不带昵称时，尽量复用已经知道的真实昵称，避免后台/验证消息显示「成员+openid尾号」
    let name = String(data.username ?? data.member_nickname ?? '').trim()
    if (name.length === 0 || name === memberOpenid) {
      const known = state.members.find((item) => item.groupOpenid === groupOpenid && item.openid === memberOpenid)
      name = String(known?.name ?? '').trim()
    }
    if (name.length === 0) name = '新成员'
    // 按钮验证不需要成员发言，所以群全员禁言时也不用延后；只有「发送数字」才需要等禁言结束。
    // 如果网关已经降级（平台没开通互动事件权限），按钮点击收不到，自动改用发送数字，避免成员被禁言后无路可走。
    const configuredMethod = joinVerifyMethod(groupOpenid)
    const interactionAvailable = chatChannel.status?.().interactionAvailable !== false
    const method = configuredMethod === 'button' && interactionAvailable ? 'button' : 'code'
    if (configuredMethod === 'button' && !interactionAvailable) {
      appendLog({
        at: new Date().toISOString(), scope: 'system', name: '入群验证',
        text: 'QQ 平台未开通互动事件权限（按钮回调），按钮验证已自动改为发送数字；请在 QQ 开放平台开通「消息按钮/互动事件」后再用按钮方式',
        ok: false, kind: 'join-verify',
      })
    }
    if (method === 'code' && options.skipMuteCheck !== true && await isGroupAllMuted(groupOpenid)) {
      state.joinVerifications = state.joinVerifications.filter((item) => item.groupOpenid !== groupOpenid || item.memberOpenid !== memberOpenid)
      state.joinVerifications.push({
        groupOpenid,
        memberOpenid,
        name,
        deferred: true,
        createdAt: new Date().toISOString(),
      })
      persistState()
      try {
        await sendText({ scope: 'group', openid: groupOpenid, name: '入群验证' },
          '检测到禁言，禁言结束后发送任意消息再进行验证。',
          { kind: 'join-verify', ignoreDailyLimit: true })
        appendLog({ at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证', text: `${name} 入群时检测到禁言，已提示`, ok: true, kind: 'join-verify' })
      } catch (error) {
        logger.warn(`qq-free: 发送禁言提示失败 ${error instanceof Error ? error.message : String(error)}`)
        appendLog({ at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证', text: `${name} 禁言提示发送失败`, ok: false, error: error instanceof Error ? error.message : String(error), kind: 'join-verify' })
      }
      return
    }
    const key = verificationKey(groupOpenid, memberOpenid)
    const old = state.joinVerifications.find((item) => item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid)
    if (old) {
      // 已有未超时的在途验证：同一入群事件重推，不重复发送验证消息
      if (old.deferred !== true && Number(old.expiresAt) > Date.now()) return
      const timer = verificationTimers.get(key)
      if (timer !== undefined) clearTimeout(timer)
      verificationTimers.delete(key)
      releaseVerifyImage(old)
    }
    const code = String(Math.floor(100000 + Math.random() * 900000))
    const minutes = Number(options.minutes) || (method === 'button' ? 5 : 2)
    const dir = join(DATA_DIR, 'verifications')
    mkdirSync(dir, { recursive: true })
    const imagePath = join(dir, `${groupOpenid}-${memberOpenid}.png`)
    try {
      renderVerificationImage(code, imagePath)
    } catch (error) {
      logger.warn(`qq-free: 生成验证码图片失败 ${error instanceof Error ? error.message : String(error)}`)
    }
    const prevCorrectIndex = lastVerifyCorrectIndex.get(groupOpenid)
    const verifyOptions = method === 'button'
      ? makeVerifyOptions(code, prevCorrectIndex === undefined ? -1 : prevCorrectIndex)
      : []
    if (method === 'button') lastVerifyCorrectIndex.set(groupOpenid, verifyOptions.findIndex((option) => option.correct === true))
    const entry = {
      groupOpenid,
      memberOpenid,
      name,
      code,
      imagePath,
      minutes,
      expiresAt: Date.now() + minutes * 60_000,
      // 验证消息真正发出后才写入（0 = 还没发出去）：在这之前发的消息只撤回、不计入本次「超过 5 次」
      createdAtMs: 0,
      method,
      // 按钮方式：6 个不重复的 6 位数字，其中一个是正确验证码（位置随机且不与上次重复）
      options: verifyOptions,
      // 入群直接禁言 30 天，或「未完成验证发言超过 5 次」禁言 30 天后重发验证：
      // 通过时自动解禁，失败处罚也不会把 30 天缩短
      mutedOnJoin: options.mutedOnJoin === true,
      muteExpiresAt: Number(options.muteExpiresAt) || 0,
      second,
    }
    state.joinVerifications = state.joinVerifications.filter((item) => item.groupOpenid !== groupOpenid || item.memberOpenid !== memberOpenid)
    state.joinVerifications.push(entry)
    persistState()
    scheduleVerification(entry)
    if (second && options.unmute === true) {
      const unmuted = await liftVerificationMute(groupOpenid, memberOpenid)
      if (unmuted) {
        const failedKey = verificationKey(groupOpenid, memberOpenid)
        if (state.verifyFailedMembers[failedKey]) {
          state.verifyFailedMembers[failedKey].muted = false
          state.verifyFailedMembers[failedKey].mutedOnJoin = false
          persistState()
        }
      }
    }
    const target = { scope: 'group', openid: groupOpenid, name: '入群验证' }
    const failTip = joinVerifyFailAction(groupOpenid) === 'mute' ? '超时或回复错误会被禁言' : '超时或回复错误会被移出群聊'
    // 按钮类型：Webhook 已验证/已收到平台事件 → 回调按钮（点一下直接回调，不用发消息，可配合入群禁言）；
    // 否则退回指令按钮（点一下客户端自动发送 @机器人 + 数字，需要成员能发言，不执行入群禁言）。
    const useCallback = webhookActive === true
    if (!second && method === 'button' && joinVerifyMuteOnJoin(groupOpenid) === 'mute30d') {
      if (useCallback) {
        const expireAt = await applyJoinMute(entry)
        if (expireAt.length > 0) {
          entry.mutedOnJoin = true
          entry.muteExpiresAt = Date.parse(expireAt) || 0
          persistState()
        }
      } else {
        appendLog({
          at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证',
          text: `${name} 本次使用指令按钮（点击自动发送数字），不执行入群直接禁言 30 天；Webhook 回调验证通过后会自动改用回调按钮并生效`,
          ok: true, kind: 'join-verify',
        })
      }
    }
    if (method === 'button') {
      try {
        const sentVerify = await sendVerifyButtonMessage(entry, minutes, failTip, useCallback)
        entry.verifyMessageId = String(sentVerify?.messageId ?? '')
        await rememberVerifyMessages(entry, entry.verifyMessageId)
        entry.createdAtMs = Date.now()
        persistState()
        appendLog({ at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证', text: `已向 ${name} 发送按钮验证消息（${useCallback ? '回调按钮' : '指令按钮'}，图片+文字+6个按钮，${minutes} 分钟）`, ok: true, kind: 'join-verify' })
        return
      } catch (error) {
        logger.warn(`qq-free: 发送按钮验证消息失败，降级为回复数字 ${error instanceof Error ? error.message : String(error)}`)
        appendLog({ at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证', text: `${name} 按钮验证消息发送失败，已降级为回复数字`, ok: false, error: error instanceof Error ? error.message : String(error), kind: 'join-verify' })
        entry.method = 'code'
        entry.options = []
        persistState()
      }
    }
    try {
      const greeting = second
        ? '请重新完成入群验证。'
        : `欢迎 ${name} 加入本群！`
      const greetingSent = await sendText(target,
        `${greeting}请在 ${minutes} 分钟内 @机器人 回复图片中的 6 位验证码。${failTip}`,
        { mention: memberOpenid, kind: 'join-verify', ignoreDailyLimit: true })
      let imageMessageId = ''
      if (entry.imagePath && existsSync(entry.imagePath)) {
        const imageSent = await sendMedia(target, { type: 1, path: entry.imagePath, kind: 'join-verify', ignoreDailyLimit: true })
        imageMessageId = String(imageSent?.messageId ?? '')
      } else {
        const codeSent = await sendText(target, `验证码：${code}`, { kind: 'join-verify', ignoreDailyLimit: true })
        imageMessageId = String(codeSent?.messageId ?? '')
      }
      entry.verifyMessageId = String(greetingSent?.messageId ?? '')
      await rememberVerifyMessages(entry, [entry.verifyMessageId, imageMessageId])
      entry.createdAtMs = Date.now()
      persistState()
      appendLog({ at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证', text: `已向 ${name} 发送图片验证码（${minutes} 分钟）`, ok: true, kind: 'join-verify' })
    } catch (error) {
      logger.warn(`qq-free: 发送入群验证码失败 ${error instanceof Error ? error.message : String(error)}`)
      appendLog({ at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证', text: `${name} 验证码发送失败`, ok: false, error: error instanceof Error ? error.message : String(error), kind: 'join-verify' })
      try {
        await sendText(target, `验证码：${code}`, { kind: 'join-verify', ignoreDailyLimit: true })
      } catch {
        // ignore
      }
    }
  }

  async function recallGroupMessage(groupOpenid, messageId, label = '撤回未验证成员消息') {
    const id = String(messageId ?? '')
    if (id.length === 0) return false
    try {
      await groupApi('DELETE', `/v2/groups/${encodeURIComponent(groupOpenid)}/messages/${encodeURIComponent(id)}`)
      return true
    } catch (error) {
      logger.warn(`qq-free: ${label}失败 ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  // 同一个未验证成员的消息按到达顺序串行处理：多条消息同时到达时，只有第一条能命中
  // 「超过 5 次」，避免第 6/7/8 条各自 await 禁言接口后重复禁言、重复重发验证消息。
  const unverifiedMessageChains = new Map()
  function queueUnverifiedMemberTask(key, task) {
    const previous = unverifiedMessageChains.get(key) ?? Promise.resolve()
    const run = previous.catch(() => {}).then(task)
    const tail = run.catch(() => {})
    unverifiedMessageChains.set(key, tail)
    void tail.finally(() => {
      if (unverifiedMessageChains.get(key) === tail) unverifiedMessageChains.delete(key)
    })
    return run
  }

  /**
   * 不禁言的群里，未完成验证的成员发普通消息（不是在回复验证码）：
   * 撤回消息；只提示一次「请完成验证。」，之后只撤回；超过 5 次就禁言 30 天并重新发送一遍入群验证。
   */
  async function handleUnverifiedMemberMessage(entry, data) {
    const groupOpenid = entry.groupOpenid
    const memberOpenid = entry.memberOpenid
    const key = verificationKey(groupOpenid, memberOpenid)
    // 记录消息到达时间：排队期间如果已经重发过验证，这条旧消息只撤回，不计入新一轮次数
    const arrivedAt = Date.now()
    const recalled = await recallGroupMessage(groupOpenid, data?.id)
    return queueUnverifiedMemberTask(key, async () => {
      // 前面的消息可能已经触发「超过 5 次」并替换了验证记录，这里必须重新取当前记录
      const current = state.joinVerifications.find((item) => item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid)
      if (!current) return { handled: true }
      // 验证消息还没发出去，或这条消息是在最新一次验证发出之前发的（排队期间已重发验证）：只撤回，不计入新一轮
      const sentAtMs = Number(current.createdAtMs) || 0
      if (sentAtMs === 0 || arrivedAt < sentAtMs) return { handled: true }
      const name = current.name || memberOpenid
      const count = (Number(current.unverifiedMessages) || 0) + 1
      current.unverifiedMessages = count
      persistState()
      appendLog({
        at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证',
        text: `${name} 未完成验证发消息第 ${count} 次${recalled ? '（已撤回）' : '（撤回失败）'}`,
        ok: true, kind: 'join-verify',
      })
      if (count > 5) {
        const expireAt = await applyJoinMute(current, '未完成验证发言超过 5 次，禁言 30 天')
        clearVerification(current)
        await startJoinVerification(
          { group_openid: groupOpenid, member_openid: memberOpenid, username: current.name || '' },
          {
            second: true,
            skipMuteCheck: true,
            mutedOnJoin: expireAt.length > 0,
            muteExpiresAt: expireAt.length > 0 ? (Date.parse(expireAt) || 0) : 0,
          },
        )
        appendLog({
          at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证',
          text: `${name} 未完成验证发言超过 5 次，${expireAt.length > 0 ? '已禁言 30 天并重新发送入群验证' : '禁言 30 天失败，仍重新发送入群验证'}`,
          ok: expireAt.length > 0, kind: 'join-verify',
        })
        return { handled: true }
      }
      if (current.unverifiedPrompted !== true) {
        current.unverifiedPrompted = true
        persistState()
        return { handled: true, reply: '请完成验证。' }
      }
      return { handled: true }
    })
  }

  async function handleVerifyCode(data) {
    const groupOpenid = String(data.group_openid ?? data.group_id ?? '')
    const memberOpenid = String(data.author?.member_openid ?? '')
    if (groupOpenid.length === 0 || memberOpenid.length === 0) return null
    if (!verifyGroupEnabled(groupOpenid)) return null
    if (isGroupFeatureBlocked(groupOpenid, 'joinVerify')) return null
    const text = String(data.content ?? '')
      .replace(/<qqbot-at-user\b[^>]*\/?>/gi, '')
      .replace(/<qqbot-at-everyone\b[^>]*\/?>/gi, '')
      .replace(/<@!?[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    const entry = state.joinVerifications.find((item) => item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid)
    const expiredMember = expiredVerifyMembers.get(verificationKey(groupOpenid, memberOpenid))
    if (!entry) {
      // 已经通过验证的人再点旧验证按钮（指令按钮会发来旧验证码）：
      // 提示「验证已失效或已处理。」，同一个人两分钟只提示一次。
      // 只吞验证码，不能吞掉签到 / 聊天等正常消息（以前会把通过验证后 30 分钟内的所有消息都静默掉）
      if (verifyPassedRecord(groupOpenid, memberOpenid) && /^\d{6}$/.test(text)) {
        const passedCodes = passedVerifyCodes.get(verificationKey(groupOpenid, memberOpenid))
        const isOldButton = passedCodes !== undefined && Date.now() - (Number(passedCodes.at) || 0) < 24 * 60 * 60_000
          && (passedCodes.codes || []).includes(text)
        if (isOldButton) {
          const key = verificationKey(groupOpenid, memberOpenid)
          const lastPrompt = Number(state.verifyPassedPromptAt[key]) || 0
          if (Date.now() - lastPrompt >= VERIFY_CLICK_COOLDOWN_MS) {
            state.verifyPassedPromptAt[key] = Date.now()
            persistState()
            return { handled: true, reply: '验证已失效或已处理。' }
          }
          return { handled: true }
        }
      }
      const failedRecord = verifyFailedRecord(groupOpenid, memberOpenid)
      const isExpiredOld = expiredMember !== undefined && Date.now() - (Number(expiredMember.at) || 0) < 30 * 60_000
        && text.length > 0 && (expiredMember.codes || []).includes(text)
      const isFailedOld = failedRecord !== null && text.length > 0 && (failedRecord.codes || []).includes(text)
      if (isExpiredOld || isFailedOld) {
        // 验证失败的人再点旧验证按钮/发旧验证码：提示并重新发送一遍入群验证，两分钟一次
        if (failedRecord !== null) return resendVerificationForFailedMember(groupOpenid, memberOpenid, failedRecord)
        const promptedState = expiredMember.promptedState ?? expiredMember
        // 第一次点旧验证码只提示一次「验证已超时」
        if (promptedState.prompted !== true) {
          promptedState.prompted = true
          return { handled: true, reply: '验证已超时。' }
        }
        // 允许进行多次验证：每次失败后都可以再点旧验证按钮/发旧验证码重新开始验证
        if (!joinVerifySecondEnabled(groupOpenid)) return { handled: true }
        const active = state.joinVerifications.find((item) => item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid)
        if (active) return { handled: true }
        await startJoinVerification(
          { group_openid: groupOpenid, member_openid: memberOpenid, username: expiredMember.name || '' },
          {
            second: true,
            skipMuteCheck: true,
            unmute: expiredMember.muted === true || expiredMember.mutedOnJoin === true,
          },
        )
        return { handled: true }
      }
      return null
    }
    if (entry.deferred === true) {
      if (await isGroupAllMuted(groupOpenid)) {
        return { handled: true, reply: '当前群仍在禁言中，禁言结束后再发送消息进行验证。' }
      }
      // 禁言结束后发的第一条消息：撤回并 @ 对方开始验证
      await recallGroupMessage(groupOpenid, data.id)
      await startJoinVerification(
        { group_openid: groupOpenid, member_openid: memberOpenid, username: entry.name },
        { skipMuteCheck: true, minutes: 5 },
      )
      return { handled: true }
    }
    if (Date.now() > Number(entry.expiresAt)) {
      await penalizeUnverified(entry, `${entry.name || memberOpenid} ${entry.second === true ? '重新验证' : '验证'}未在 ${Number(entry.minutes) || 2} 分钟内完成`)
      return { handled: true }
    }
    if (text === entry.code) {
      const verifiedName = entry.name || '新成员'
      const failedBefore = verifyFailedRecord(groupOpenid, memberOpenid)
      const wasMuted = entry.mutedOnJoin === true
        || (failedBefore !== null && (failedBefore.muted === true || failedBefore.mutedOnJoin === true))
      rememberPassedMember(groupOpenid, memberOpenid)
      rememberPassedVerifyCodes(entry)
      const lifted = await liftJoinMute(entry)
      recordVerifyPassed(groupOpenid, memberOpenid)
      clearVerification(entry)
      if (!lifted) return { handled: true, reply: `验证成功，但解除禁言失败，请管理员手动解禁 ${verifiedName}。` }
      return { handled: true, reply: wasMuted ? '验证成功，已解除禁言' : '验证成功' }
    }
    // 重新验证期间又发了上一次的旧验证码（点旧按钮）：不算答错；
    // 验证失败过的人按规则提示并重新发送（两分钟一次），其余直接无视
    const failedBeforeAttempt = verifyFailedRecord(groupOpenid, memberOpenid)
    const isOldAttempt = (expiredMember !== undefined && (expiredMember.codes || []).includes(text))
      || (failedBeforeAttempt !== null && (failedBeforeAttempt.codes || []).includes(text))
    if (isOldAttempt && text !== entry.code) {
      if (failedBeforeAttempt !== null) return resendVerificationForFailedMember(groupOpenid, memberOpenid, failedBeforeAttempt)
      return { handled: true }
    }
    // 不禁言的群里，未完成验证的人发普通消息（不是 6 位验证码）：
    // 撤回并只提示一次「请完成验证。」；超过 5 次禁言 30 天并重新发送一遍入群验证。
    if (joinVerifyMuteOnJoin(groupOpenid) === 'none' && !/^\d{6}$/.test(text)) {
      return handleUnverifiedMemberMessage(entry, data)
    }
    // 只要不是正确的验证码，就撤回并记一次失败；失败两次踢出
    const recalled = await recallGroupMessage(groupOpenid, data.id)
    const failures = (Number(entry.failures) || 0) + 1
    entry.failures = failures
    entry.lastFailedAt = new Date().toISOString()
    persistState()
    appendLog({
      at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证',
      text: `${entry.name || memberOpenid} 验证失败第 ${failures} 次${recalled ? '（已撤回消息）' : '（撤回失败）'}`,
      ok: true, kind: 'join-verify',
    })
    if (failures >= 2) {
      pauseVerification(entry)
      const name = entry.name || '新成员'
      const failAction = joinVerifyFailAction(groupOpenid)
      return {
        handled: true,
        reply: failAction === 'mute'
          ? `验证失败 2 次，正在将 ${name} 禁言 ${joinVerifyMuteMinutes(groupOpenid)} 分钟。可在两分钟后重试`
          : `验证失败 2 次，正在将 ${name} 移出群聊。`,
        // 处罚结果要回写到群里：禁言/踢人失败时管理员才知道得手动处理
        afterReply: async () => {
          const ok = await penalizeUnverified(entry)
          if (ok === false) {
            try {
              await sendText({ scope: 'group', openid: entry.groupOpenid, name: '入群验证' },
                `⚠️ ${name} 的验证失败处理没有执行成功（${failAction === 'mute' ? '禁言' : '移出群聊'}），请管理员手动处理。`,
                { kind: 'join-verify', ignoreDailyLimit: true })
            } catch {
              // ignore
            }
          }
        },
      }
    }
    return {
      handled: true,
      reply: '验证失败，你还剩一次机会。',
    }
  }

  /** 点击者是否管理员/群主/代管/主人：先查成员缓存里的 role，没有就查一次群成员详情。 */
  async function resolveInteractionRole(groupOpenid, memberOpenid) {
    const record = state.members.find((item) => item.groupOpenid === groupOpenid && item.openid === memberOpenid)
    if (record && (record.role === 'admin' || record.role === 'owner')) return record.role
    try {
      const detail = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/members/${encodeURIComponent(memberOpenid)}`)
      const role = String(detail?.member_role ?? detail?.role ?? '')
      if (role.length > 0) return role
    } catch {
      // 没有成员详情权限：退回缓存里的 role（可能为空 → member）
    }
    return record?.role ?? 'member'
  }

  /** 入群申请通知上的按钮：同意 / 拒绝 / 拉黑（回调按钮，Webhook 已启用时）。 */
  async function handleJoinRequestButtonInteraction(data) {
    const typeNo = Number(data?.type ?? data?.data?.type ?? 0)
    if (typeNo !== 11) return null
    const groupOpenid = String(data?.group_openid ?? '')
    const clicker = String(data?.group_member_openid ?? '')
    if (groupOpenid.length === 0 || clicker.length === 0) return null
    const resolved = data?.data?.resolved ?? {}
    const buttonData = String(resolved.button_data ?? '')
    const parts = buttonData.split(':')
    const action = String(parts[1] ?? '')
    // 新按钮：data=jr:<动作>:<pendingId>；旧按钮：data=jr:<动作>:<memberOpenid>（按成员取最新一条）
    const targetToken = String(parts.slice(2).join(':') ?? '')
    if (!['approve', 'decline', 'block'].includes(action) || targetToken.length === 0) return null
    const role = await resolveInteractionRole(groupOpenid, clicker)
    if (!isGroupManager(groupOpenid, clicker, role)) {
      appendLog({
        at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群审批',
        text: `按钮操作被拒绝：${clicker.slice(-6)} 不是管理员/代管`, ok: false, kind: 'join-approval',
      })
      return { reply: '只有管理员、群主或代管可以操作入群申请。' }
    }
    const entry = findPendingJoin(groupOpenid, targetToken)
    if (entry === null) return { reply: '该入群申请已处理或不存在。' }
    const operator = memberDisplayName(state.members.find((item) => item.groupOpenid === groupOpenid && item.openid === clicker)?.name ?? '', clicker)
    try {
      const result = await handleGroupAdmin({
        action: action === 'approve' ? 'approve' : 'decline',
        groupOpenid,
        memberOpenid: entry.memberOpenid,
        pendingId: entry.pendingId,
        joinRequestId: entry.joinRequestId,
        operator,
        ...(action === 'block' ? { blacklist: true } : {}),
      })
      if (result?.alreadyProcessed === true) return { reply: '该入群申请已在 QQ 处理，已清理本地记录。' }
    } catch (error) {
      return { reply: `处理失败：${error instanceof Error ? error.message : String(error)}` }
    }
    const label = action === 'approve' ? '同意' : action === 'block' ? '拉黑' : '拒绝'
    return { reply: `已${label} ${entry.username || entry.memberOpenid} 的入群申请。` }
  }

  /** 按钮互动统一入口：入群申请按钮（jr:）走审批，验证按钮（vf:）走入群验证。 */
  async function handleInteraction(data, context = {}) {
    const resolved = data?.data?.resolved ?? {}
    const buttonData = String(resolved.button_data ?? '')
    const groupOpenid = String(data?.group_openid ?? '')
    const clicker = String(data?.group_member_openid ?? '')
    appendLog({
      at: new Date().toISOString(), scope: groupOpenid.length > 0 ? 'group' : 'system', openid: groupOpenid,
      name: '按钮互动', text: `收到按钮点击：成员 ${clicker.slice(-6)} · data=${buttonData.slice(0, 80) || '（空）'}`,
      ok: true, kind: 'interaction',
    })
    let result = null
    try {
      result = buttonData.startsWith('jr:')
        ? await handleJoinRequestButtonInteraction(data)
        : await handleVerifyInteraction(data, context)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      appendLog({
        at: new Date().toISOString(), scope: groupOpenid.length > 0 ? 'group' : 'system', openid: groupOpenid,
        name: '按钮互动', text: `按钮互动处理失败：${message}`, ok: false, kind: 'interaction',
      })
      throw error
    }
    // 验证按钮找不到对应记录时（已处理/群关闭了验证等）也给一句明确回复，避免客户端无反馈；
    // 明确标记 ignore 的（已通过验证/重新验证已重新发码）不回复，避免刷屏。
    if ((result === null || result === undefined || !result.reply) && buttonData.startsWith('vf:')
      && !(result && result.ignore === true)) {
      result = { reply: '验证已失效或已处理。' }
    }
    appendLog({
      at: new Date().toISOString(), scope: groupOpenid.length > 0 ? 'group' : 'system', openid: groupOpenid,
      name: '按钮互动', text: `按钮互动结果：${result && result.reply ? String(result.reply).slice(0, 80) : '（无回复）'}`,
      ok: true, kind: 'interaction',
    })
    return result
  }

  /**
   * 处理按钮点击（INTERACTION_CREATE，type=11）：按群 + 点击人找到验证记录，
   * 再用 button_data / button_id 对到 6 个选项里的那一个。点对 → 通过（并解除入群禁言）；
   * 点错 → 记一次失败，失败 2 次按设置处罚。返回 { reply } 交给 channel 用 event_id 回复。
   */
  async function handleVerifyInteraction(data, context = {}) {
    const typeNo = Number(data?.type ?? data?.data?.type ?? 0)
    if (typeNo !== 11) return null
    const groupOpenid = String(data?.group_openid ?? '')
    const memberOpenid = String(data?.group_member_openid ?? '')
    if (groupOpenid.length === 0 || memberOpenid.length === 0) return null
    if (!verifyGroupEnabled(groupOpenid)) return null
    if (isGroupFeatureBlocked(groupOpenid, 'joinVerify')) return null
    const resolved = data?.data?.resolved ?? {}
    const buttonData = String(resolved.button_data ?? '')
    const buttonId = String(resolved.button_id ?? '')
    const optionId = buttonData.startsWith('vf:') ? buttonData.slice(3) : buttonId
    appendLog({
      at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证',
      text: `收到按钮点击：成员 ${memberOpenid.slice(-6)}，按钮 ${optionId || '（空）'}`, ok: true, kind: 'join-verify',
    })
    if (optionId.length === 0) return null
    const verifyKey = verificationKey(groupOpenid, memberOpenid)
    const entry = state.joinVerifications.find((item) => item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid)
    if (!entry) {
      // 不是自己的旧按钮：提醒一下（别人正在验证 / 别人超时过的按钮）
      const expired = expiredVerifyButtons.get(optionId)
      if (expired !== undefined && Date.now() - (Number(expired.at) || 0) < 30 * 60_000 && expired.memberOpenid !== memberOpenid) {
        return { reply: '这是别人的验证按钮，请点击自己入群时收到的验证消息。' }
      }
      const owner = state.joinVerifications.find((item) => item.groupOpenid === groupOpenid
        && (Array.isArray(item.options) ? item.options : []).some((option) => option.id === optionId))
      if (owner !== undefined && owner.memberOpenid !== memberOpenid) {
        return { reply: '这是别人的验证按钮，请点击自己入群时收到的验证消息。' }
      }

      // ① 已完成验证的人再点按钮：提示「验证已失效或已处理。」，同一个人两分钟只提示一次
      if (verifyPassedRecord(groupOpenid, memberOpenid)) {
        const lastPrompt = Number(state.verifyPassedPromptAt[verifyKey]) || 0
        if (Date.now() - lastPrompt < VERIFY_CLICK_COOLDOWN_MS) return { ignore: true, reply: '' }
        state.verifyPassedPromptAt[verifyKey] = Date.now()
        persistState()
        return { reply: '验证已失效或已处理。' }
      }

      // ② 验证失败过的人再点按钮：提示并重新发送一遍入群验证，同一个人两分钟只重发一次；
      //    两分钟内又失败/又点：不做任何提示（仅保留失败时那条正常处罚提示）
      const failed = verifyFailedRecord(groupOpenid, memberOpenid)
      if (failed !== null) {
        return resendVerificationForFailedMember(groupOpenid, memberOpenid, failed)
      }

      // 其它情况（没有记录的旧按钮）：返回空，由外层补「验证已失效或已处理。」
      return null
    }
    if (entry.method !== 'button') return null
    if (Date.now() > Number(entry.expiresAt)) {
      await penalizeUnverified(entry, `${entry.name || memberOpenid} 未在 ${Number(entry.minutes) || 2} 分钟内完成验证`)
      const failed = verifyFailedRecord(groupOpenid, memberOpenid)
      if (failed !== null) return resendVerificationForFailedMember(groupOpenid, memberOpenid, failed)
      return { ignore: true, reply: '' }
    }
    const option = (Array.isArray(entry.options) ? entry.options : []).find((item) => item.id === optionId)
    if (option === undefined) {
      // 旧验证消息上的按钮（不属于当前这次验证）：验证失败过的人按规则提示并重发（两分钟一次）
      const failed = verifyFailedRecord(groupOpenid, memberOpenid)
      if (failed !== null) return resendVerificationForFailedMember(groupOpenid, memberOpenid, failed)
      return { reply: '这个按钮不属于当前验证，请点击最新验证消息里的数字按钮。' }
    }
    const name = entry.name || '新成员'
    if (option.correct === true) {
      // 记录本次验证的所有按钮：通过后再点同一条消息里的按钮，回复「验证已通过」
      for (const item of Array.isArray(entry.options) ? entry.options : []) {
        if (item && typeof item.id === 'string' && item.id.length > 0) passedVerifyButtons.set(item.id, Date.now())
      }
      if (passedVerifyButtons.size > 500) {
        const nowAt = Date.now()
        for (const [id, at] of passedVerifyButtons) if (nowAt - at > 30 * 60_000) passedVerifyButtons.delete(id)
      }
      const failedBefore = verifyFailedRecord(groupOpenid, memberOpenid)
      const wasMuted = entry.mutedOnJoin === true
        || (failedBefore !== null && (failedBefore.muted === true || failedBefore.mutedOnJoin === true))
      rememberPassedMember(groupOpenid, memberOpenid)
      rememberPassedVerifyCodes(entry)
      const lifted = await liftJoinMute(entry)
      recordVerifyPassed(groupOpenid, memberOpenid)
      clearVerification(entry)
      appendLog({
        at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证',
        text: `${name} 点击按钮验证通过${lifted ? '' : '（解除禁言失败）'}`,
        ok: lifted, kind: 'join-verify',
      })
      if (!lifted) return { reply: `✅ ${name} 验证通过，但解除禁言失败，请管理员手动解禁。` }
      return { reply: `✅ ${name} 验证通过${wasMuted ? '，已解除禁言' : ''}，欢迎加入本群！` }
    }
    const failures = (Number(entry.failures) || 0) + 1
    entry.failures = failures
    entry.lastFailedAt = new Date().toISOString()
    persistState()
    appendLog({
      at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群验证',
      text: `${name} 点错按钮第 ${failures} 次`, ok: true, kind: 'join-verify',
    })
    if (failures >= 2) {
      pauseVerification(entry)
      const ok = await penalizeUnverified(entry)
      if (!ok) return { reply: `⚠️ ${name} 的验证失败处理没有执行成功，请管理员手动处理。` }
      const failAction = joinVerifyFailAction(groupOpenid)
      return {
        reply: failAction === 'mute'
          ? `${name} 验证失败 2 次，已禁言 ${joinVerifyMuteMinutes(groupOpenid)} 分钟。可在两分钟后重试`
          : `${name} 验证失败 2 次，已被移出群聊。`,
      }
    }
    return {
      reply: '验证失败，你还剩一次机会。',
    }
  }

  let cleanupBusy = false

  async function listGroupMembers(groupOpenid) {
    const members = []
    let cursor = ''
    for (let page = 0; page < 20; page += 1) {
      const data = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/members?cursor=${encodeURIComponent(cursor)}`)
      const list = Array.isArray(data.members) ? data.members : []
      members.push(...list)
      cursor = String(data.next_cursor ?? '')
      if (cursor.length === 0 || list.length === 0) break
    }
    return members
  }

  // 官方「获取群成员列表」接口只对白名单机器人开放，没申请到权限时返回 11253。
  // 记录每个群最近一次同步的时间与失败原因：自动同步据此节流，避免反复打接口。
  const memberSyncMeta = new Map()
  const memberSyncBusy = new Set()
  const MEMBER_SYNC_MIN_INTERVAL = 10 * 60_000
  const MEMBER_SYNC_DENIED_COOLDOWN = 30 * 60_000

  function markMemberSync(groupOpenid, { error = '', denied = false } = {}) {
    memberSyncMeta.set(groupOpenid, {
      at: Date.now(),
      deniedUntil: denied ? Date.now() + MEMBER_SYNC_DENIED_COOLDOWN : 0,
      error,
    })
  }

  function memberSyncInfo(groupOpenid) {
    const meta = memberSyncMeta.get(groupOpenid)
    if (!meta) return null
    return {
      at: meta.at > 0 ? new Date(meta.at).toISOString() : null,
      denied: Number(meta.deniedUntil) > Date.now(),
      error: meta.error || '',
    }
  }

  /**
   * 自动同步群成员：有接口权限时用真实成员列表替换本地记录（已退群的人会一起消失），
   * 没有权限（11253）或刚同步过则跳过，不会反复打官方接口。
   */
  async function maybeSyncGroupMembers(groupOpenid, { waitMs = 8000 } = {}) {
    const meta = memberSyncMeta.get(groupOpenid)
    const now = Date.now()
    if (meta && Number(meta.deniedUntil) > now) return { skipped: true, denied: true }
    if (meta && now - Number(meta.at) < MEMBER_SYNC_MIN_INTERVAL) return { skipped: true }
    if (memberSyncBusy.has(groupOpenid)) return { skipped: true, busy: true }
    memberSyncBusy.add(groupOpenid)
    const task = syncGroupMembers(groupOpenid)
      .then((synced) => ({ synced }))
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error)
        return { error: message, denied: /11253|无接口访问权限/.test(message) }
      })
      .finally(() => { memberSyncBusy.delete(groupOpenid) })
    if (!Number.isFinite(waitMs) || waitMs <= 0) return task
    return Promise.race([
      task,
      new Promise((resolve) => {
        const timer = setTimeout(() => resolve({ pending: true }), waitMs)
        timer.unref?.()
      }),
    ])
  }

  async function syncGroupMembers(groupOpenid) {
    let list = []
    try {
      list = await listGroupMembers(groupOpenid)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const denied = /11253|无接口访问权限/.test(message)
      markMemberSync(groupOpenid, { error: message, denied })
      if (denied) {
        throw new Error('当前机器人应用没有「获取群成员列表」接口权限（11253），无法从 QQ 同步成员；该接口仅白名单机器人可用，请联系平台运营申请权限后重试')
      }
      throw error
    }
    const openids = new Set()
    const fresh = []
    for (const member of list) {
      const openid = String(member.member_openid ?? '')
      if (openid.length === 0 || openids.has(openid)) continue
      openids.add(openid)
      fresh.push({
        groupOpenid,
        openid,
        name: String(member.username ?? member.member_nickname ?? '').trim() || `成员${openid.slice(-6)}`,
        role: String(member.member_role ?? 'member'),
        at: new Date().toISOString(),
      })
    }
    if (fresh.length === 0) {
      markMemberSync(groupOpenid, { error: '群成员列表接口没有返回成员' })
      throw new Error('群成员列表接口没有返回成员，已保持原列表')
    }
    // 用真实成员列表替换本地记录：已退群的人会从 @ 列表和成员目录里一起消失
    state.members = state.members.filter((item) => item.groupOpenid !== groupOpenid).concat(fresh).slice(-5000)
    for (const key of Object.keys(state.memberActivity)) {
      const [groupId, memberOpenid] = key.split(':')
      if (groupId === groupOpenid && !openids.has(memberOpenid)) delete state.memberActivity[key]
    }
    persistState()
    markMemberSync(groupOpenid)
    appendLog({
      at: new Date().toISOString(),
      scope: 'group',
      openid: groupOpenid,
      name: '成员同步',
      text: `从 QQ 同步群成员 ${fresh.length} 人（已清理退群成员）`,
      ok: true,
      kind: 'members-sync',
    })
    return fresh.length
  }

  function localMemberRoster(groupOpenid) {
    const roster = new Map()
    for (const member of state.members) {
      if (member.groupOpenid !== groupOpenid) continue
      roster.set(member.openid, {
        member_openid: member.openid,
        username: member.name,
        member_role: member.role,
        joined_at: member.at,
        local_last_at: member.at,
        local_count: 0,
        level: member.level,
        qq: member.qq,
      })
    }
    for (const [key, activity] of Object.entries(state.memberActivity)) {
      if (!key.startsWith(`${groupOpenid}:`)) continue
      const existing = roster.get(activity.memberOpenid) ?? {
        member_openid: activity.memberOpenid,
        username: activity.name,
        member_role: 'member',
      }
      existing.username = activity.name || existing.username
      existing.local_last_at = activity.lastAt
      existing.local_count = Number(activity.count) || 0
      roster.set(activity.memberOpenid, existing)
    }
    return [...roster.values()]
  }

  async function runInactiveCleanup(force = false) {
    if (cleanupBusy) return { skipped: true }
    if (!force && liveConfig.inactiveCleanupEnabled !== true) return { skipped: true }
    const enabledGroups = (Array.isArray(liveConfig.inactiveCleanupGroups) ? liveConfig.inactiveCleanupGroups : [])
      // 沉默清理属于「群管理」能力：常开，只排除「全部屏蔽」的群
      .filter((groupOpenid) => !isGroupAllBlocked(groupOpenid))
    if (enabledGroups.length === 0) return { skipped: true }
    cleanupBusy = true
    const now = new Date()
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    const configuredTime = String(liveConfig.inactiveCleanupTime || '03:00')
    if (!force && hhmm !== configuredTime) {
      cleanupBusy = false
      return { skipped: true }
    }
    const mode = ['every', 'monthly'].includes(liveConfig.inactiveCleanupMode)
      ? liveConfig.inactiveCleanupMode
      : 'daily'
    const everyDays = Math.max(1, Math.min(365, Number(liveConfig.inactiveCleanupEveryDays) || 7))
    const monthDay = Math.max(1, Math.min(31, Number(liveConfig.inactiveCleanupMonthDay) || 1))
    if (!force && mode === 'monthly' && now.getDate() !== monthDay) {
      cleanupBusy = false
      return { skipped: true }
    }
    const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const days = Math.max(1, Number(liveConfig.inactiveCleanupDays) || 30)
    const maxLevel = Math.max(0, Number(liveConfig.inactiveCleanupMaxLevel) || 1)
    const results = []
    try {
      for (const groupOpenid of enabledGroups) {
        const lastDate = String(state.cleanupSlots[groupOpenid] ?? '').slice(0, 10)
        let due = true
        if (!force && mode === 'every') {
          const last = Date.parse(`${lastDate}T00:00:00`)
          due = !Number.isFinite(last) || (Date.now() - last) >= everyDays * 86_400_000
        } else if (!force && mode === 'monthly') {
          due = lastDate.slice(0, 7) !== dateKey.slice(0, 7)
        } else if (!force && mode === 'daily') {
          due = lastDate !== dateKey
        }
        if (!due) continue
        state.cleanupSlots[groupOpenid] = `${dateKey} ${configuredTime}`
        persistState()
        const target = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)
        const groupResult = { groupOpenid, name: target?.name ?? '', removed: 0, skipped: 0, unknownLevel: 0, warning: '', error: '' }
        try {
          let members = []
          try {
            members = await listGroupMembers(groupOpenid)
          } catch (error) {
            groupResult.warning = `官方成员列表不可用，改用本地已知成员：${error instanceof Error ? error.message : String(error)}`
            members = []
          }
          if (members.length === 0) {
            members = localMemberRoster(groupOpenid)
            if (groupResult.warning.length === 0 && members.length > 0) {
              groupResult.warning = '官方成员列表为空，改用本地已知成员'
            }
          }
          // 等级以 OneBot 识别到的「本群等级」为准：一次拉全群名单，避免逐个请求
          let napcatMembers = null
          try {
            napcatMembers = await napcatRosterForLevels(groupOpenid)
          } catch (error) {
            logger.warn(`qq-free: 清理时拉 NapCat 成员失败: ${error instanceof Error ? error.message : String(error)}`)
            napcatMembers = null
          }
          const remove = []
          for (const member of members) {
            const memberOpenid = String(member.member_openid ?? '')
            if (memberOpenid.length === 0) continue
            const role = String(member.member_role ?? '')
            if (member.bot === true || role === 'owner' || role === 'admin') { groupResult.skipped += 1; continue }
            if (isOwnerMember(memberOpenid) || isGroupDelegate(groupOpenid, memberOpenid)) { groupResult.skipped += 1; continue }
            const record = state.members.find((item) => item.groupOpenid === groupOpenid && item.openid === memberOpenid)
            const levelRaw = member.level ?? member.member_level ?? member.group_level ?? record?.level
            let level = Number(levelRaw)
            // 官方接口没有等级、本地也还没同步到：用 OneBot 的成员列表识别真实本群等级
            if (!Number.isFinite(level) && Array.isArray(napcatMembers) && napcatMembers.length > 0) {
              const napcatLevel = napcatLevelForMember(napcatMembers, groupOpenid, memberOpenid, member.username)
              if (Number.isFinite(napcatLevel)) {
                level = napcatLevel
                if (record) record.level = napcatLevel
              }
            }
            if (!Number.isFinite(level)) {
              // OneBot 也识别不到时，才退回本地发言次数估算：少于 10 条按 1 级
              level = (Number(member.local_count) || 0) >= 10 ? 2 : 1
              groupResult.unknownLevel += 1
            }
            if (level > maxLevel) { groupResult.skipped += 1; continue }
            const activity = state.memberActivity[`${groupOpenid}:${memberOpenid}`]
            const lastRaw = activity?.lastAt ?? member.joined_at ?? member.local_last_at
            const lastAt = Date.parse(String(lastRaw ?? ''))
            if (!Number.isFinite(lastAt)) { groupResult.skipped += 1; continue }
            const inactiveDays = (Date.now() - lastAt) / 86_400_000
            if (inactiveDays < days) { groupResult.skipped += 1; continue }
            remove.push(memberOpenid)
          }
          if (remove.length > 0) {
            await groupApi('POST', `/v2/groups/${encodeURIComponent(groupOpenid)}/batch_remove_members`, { member_openids: remove })
            groupResult.removed = remove.length
            appendLog({
              at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: target?.name || '沉默清理',
              text: `清理 ${remove.length} 名沉默低等级成员${groupResult.unknownLevel > 0 ? `（${groupResult.unknownLevel} 人 NapCat 也取不到群等级，按发言估算）` : ''}`,
              ok: true, kind: 'inactive-cleanup',
            })
          }
        } catch (error) {
          groupResult.error = error instanceof Error ? error.message : String(error)
        }
        results.push(groupResult)
      }
      state.lastCleanup = { at: new Date().toISOString(), groups: results }
      persistState()
      return { results }
    } finally {
      cleanupBusy = false
    }
  }

  const FORTUNES = [
    '大吉：今天适合主动开口，机会比平时多。',
    '中吉：稳扎稳打，小事会顺，别急着下结论。',
    '小吉：会遇到一点小惊喜，耐心一点。',
    '平：运势平稳，适合把手头的事做完。',
    '小凶：今天少熬夜，说话慢半拍更稳。',
    '吉：财运一般但人缘不错，适合聊聊天。',
    '大吉：灵感在线，适合做决定。',
    '中吉：旧问题会出现转机，别放弃。',
  ]

  function dayKey(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  }

  // ── 签到：每天一次，随机 +1~5 积分，记录保存在本地 state.checkins ──────────────
  const CHECKIN_BLESSINGS = [
    '今天也要元气满满，出门遇好运。',
    '事事顺心，好事一件接一件。',
    '今天适合摸鱼，也适合被好运砸中。',
    '愿你今天的心情像天气一样晴。',
    '今天运气爆棚，记得抓住机会。',
    '平平安安，顺顺利利。',
    '今天会遇到一个让你开心的小惊喜。',
    '好事正在路上，别急。',
    '今天适合把想做的事往前推一步。',
    '祝你今天少加班、多摸鱼。',
    '今天宜喝奶茶，忌不高兴。',
    '财神今天可能路过你身边。',
    '愿你今天遇到的都是温柔的人。',
    '今天适合睡个好觉，做点开心的事。',
    '今日份好运已到账，请注意查收。',
    '今天的小目标是：比昨天开心一点。',
    '愿你今天心想事成，事事如意。',
    '今天适合被夸，也适合夸别人。',
    '一切都会慢慢变好，今天也是。',
    '今天运气不错，适合勇敢一点。',
  ]

  /** 今日祝语：按日期固定抽一条，同一天群里大家看到的是同一句。 */
  function checkinBlessing(dateKeyValue) {
    let hash = 0
    for (const ch of String(dateKeyValue)) hash = (hash * 31 + ch.charCodeAt(0)) % 100003
    return CHECKIN_BLESSINGS[hash % CHECKIN_BLESSINGS.length]
  }

  function checkinSummary(record) {
    return `累计 ${Number(record.points) || 0} 积分 · 已签到 ${Number(record.days) || 0} 次`
  }

  /** 「这张图出自哪 / 什么类型」：角色 + 作品优先，没有就按分类写「今日风景」这类。 */
  function checkinCaption(record) {
    const character = String(record?.character ?? '').trim()
    const work = String(record?.work ?? '').trim()
    if (character.length > 0 && work.length > 0) return `🎴 出自《${work}》· ${character}`
    if (character.length > 0) return `🎴 ${character}`
    if (work.length > 0) return `🎴 出自《${work}》`
    const categoryName = String(record?.categoryName ?? '').trim()
    if (categoryName.length > 0) {
      const emoji = String(record?.categoryEmoji ?? '').trim() || '🖼'
      const label = String(record?.imageLabel ?? '').trim()
      // 标明这张图具体是什么（如「今日甜品 · 蛋糕」）；和类型同名就不重复写
      const extra = label.length > 0 && label !== categoryName ? ` · ${label}` : ''
      return `${emoji} 今日${categoryName}${extra}`
    }
    return ''
  }

  /** 「签到」/「@机器人 签到」：每天一次，随机 +1~5 积分；被全部屏蔽的群不响应。 */
  async function handleCheckIn(data) {
    const groupOpenid = String(data.group_openid ?? data.group_id ?? '')
    const memberOpenid = String(data.author?.member_openid ?? '')
    if (groupOpenid.length === 0 || memberOpenid.length === 0) return null
    const text = String(data.content ?? '')
      .replace(/<qqbot-at-user\b[^>]*\/?>/gi, '')
      .replace(/<qqbot-at-everyone\b[^>]*\/?>/gi, '')
      .replace(/<@!?[^>]+>/g, '')
      .replace(/\s+/g, '')
      .trim()
    if (!/^[/／]?签到[!！。.，,~～]*$/.test(text)) return null
    // 没开启签到（或整群功能关闭）时不要有任何反应
    if (isGroupAllBlocked(groupOpenid) || isGroupFeatureBlocked(groupOpenid, 'checkin')) return null
    const dateKeyValue = dayKey()
    const key = `${groupOpenid}:${memberOpenid}`
    const record = state.checkins[key] ?? { points: 0, days: 0, lastDate: '', name: '' }
    const name = String(data.author?.member_nickname ?? data.author?.username ?? '').trim()
      || memberDisplayName('', memberOpenid)
    if (record.lastDate === dateKeyValue) {
      // 当天重复签到：图**沿用**那天已经发过的那张，不再找新图
      const againImage = await checkinImageForRecord(record)
      const againCaption = checkinCaption(record)
      const againText = [
        '今天已经签到过了，明天再来～',
        `（${checkinSummary(record)}）`,
        ...(againCaption.length > 0 ? [againCaption] : []),
        `今日祝语：${checkinBlessing(dateKeyValue)}`,
      ].join('\n')
      state.checkins[key] = record
      persistState()
      return { text: againText, ...againImage }
    }
    const gain = randomInt(1, 6)
    record.points = (Number(record.points) || 0) + gain
    record.days = (Number(record.days) || 0) + 1
    record.lastDate = dateKeyValue
    record.name = name.slice(0, 80)
    record.lastAt = new Date().toISOString()
    record.groupOpenid = groupOpenid
    record.memberOpenid = memberOpenid
    // 每次签到换一张没用过的图（类型随机轮换，避开上次用过的类型）；本次的图记在记录里，当天重复签到直接用同一张
    const previousCategory = String(record.category ?? '')
    record.imageUrl = ''
    record.imageSize = null
    record.character = ''
    record.work = ''
    record.category = ''
    record.categoryName = ''
    record.categoryEmoji = ''
    record.imageLabel = ''
    state.checkins[key] = record
    const picture = await checkinImageForRecord(record, previousCategory)
    persistState()
    appendLog({
      at: new Date().toISOString(),
      scope: 'group',
      openid: groupOpenid,
      name: '签到',
      text: `${name} 签到 +${gain} 积分（累计 ${record.points} 积分，第 ${record.days} 次）`,
      ok: true,
      kind: 'checkin',
    })
    const caption = checkinCaption(record)
    const successText = [
      `✅ 签到成功，今日 +${gain} 积分`,
      checkinSummary(record),
      ...(caption.length > 0 ? [caption] : []),
      `今日祝语：${checkinBlessing(dateKeyValue)}`,
    ].join('\n')
    // 配图必须和文字在同一条消息里（由 sendReply 合成 Markdown），拿不到图就只发文字
    return { text: successText, ...picture }
  }

  /**
   * 赞助：群里 @机器人「赞助」、私聊直接发「赞助」都触发。
   * 回一句「谢谢赞助」+ 收款码，图和文字合成**同一条** Markdown 消息。
   * 这是内置行为，没有开关、不受任何群功能屏蔽影响。
   */
  async function handleSponsor(input) {
    // channel 递过来的是 { scope, openid, type, data }，这里兼容直接传事件体的写法
    const envelope = input !== null && typeof input === 'object' && input.data !== null && typeof input.data === 'object'
      ? input
      : null
    const data = envelope === null ? input : envelope.data
    if (data === null || typeof data !== 'object') return null
    // 群里只认 @了机器人的「赞助」，别人闲聊提到这两个字不抢话
    if (String(data.group_openid ?? data.group_id ?? '').length > 0) {
      const mentions = Array.isArray(data.mentions) ? data.mentions : []
      const atMe = mentions.some((mention) => mention && (mention.is_you === true || mention.bot === true))
        || /<qqbot-at-user\b/i.test(String(data.content ?? ''))
      const type = String(envelope?.type ?? '')
      if (!atMe && type !== 'GROUP_AT_MESSAGE_CREATE') return null
    }
    const groupOpenid = String(data.group_openid ?? data.group_id ?? '')
    const scope = groupOpenid.length > 0 ? 'group' : 'c2c'
    const openid = scope === 'group' ? groupOpenid : String(data.author?.user_openid ?? data.author?.id ?? '')
    if (openid.length === 0) return null
    const plain = String(data.content ?? '')
      .replace(/<qqbot-at-user\b[^>]*\/?>/gi, '')
      .replace(/<qqbot-at-everyone\b[^>]*\/?>/gi, '')
      .replace(/<@!?[^>]+>/g, '')
      .replace(/\s+/g, '')
      .trim()
      // 群聊里没 @ 机器人就不抢话
      .replace(/^[/／]/, '')
    if (!/^(赞助|打赏|赞赏|捐款|投喂|请喝奶茶|赞助一下)[!！。.，,~～?？]*$/.test(plain)) return null
    const image = await sponsorImage()
    return {
      text: '谢谢你！谢谢赞助——主人会拿去给机器人续命的 ( ˘ω˘ )',
      ...image,
    }
  }

  /** 赞助收款图：本地 assets/sponsor.webp，上传成平台素材后引用，图一定显示得出来。 */
  async function sponsorImage() {
    const file = join(PLUGIN_DIR, 'assets', 'sponsor.webp')
    const size = { width: 300, height: 300 }
    if (!existsSync(file)) return { avatar: '', avatarSize: size, avatarFile: '' }
    const cached = state.sponsorMedia
    if (cached !== null && typeof cached === 'object' && typeof cached.url === 'string' && cached.url.length > 0) {
      return { avatar: cached.url, avatarSize: size, avatarFile: file }
    }
    try {
      const data = readFileSync(file)
      const uploaded = await uploadMarkdownImage({
        apiBase: String(liveConfig.apiBase || 'https://api.sgroup.qq.com'),
        token: await getAccessToken(liveConfig),
        data,
        fileName: 'sponsor.webp',
        contentType: 'image/webp',
      })
      state.sponsorMedia = { url: uploaded.url, imageId: uploaded.imageId, at: new Date().toISOString() }
      persistState()
      logger.info(`qq-free: 赞助图已上传平台素材 ${uploaded.imageId}`)
      return { avatar: uploaded.url, avatarSize: size, avatarFile: file }
    } catch (error) {
      logger.warn(`qq-free: 赞助图上传平台失败，改用本机地址 ${error instanceof Error ? error.message : String(error)}`)
    }
    // 上传失败就用本机公网地址（文件已经能通过 /checkin/ 之外的静态路由取到）
    const base = String(siteBaseUrl() || '').trim().replace(/\/+$/, '')
    if (/^https:\/\//i.test(base)) {
      return { avatar: `${base}/assets/sponsor.webp`, avatarSize: size, avatarFile: file }
    }
    return { avatar: '', avatarSize: size, avatarFile: file }
  }

  /** 已经用过的签到配图（全局不重复：别人的签到用过的也不再发）。 */
  function usedCheckinImages() {
    const used = new Set()
    for (const item of Object.values(state.checkins)) {
      const url = String(item?.imageUrl ?? '').trim()
      if (url.length > 0) used.add(url)
    }
    for (const url of state.checkinImageSeen) {
      if (typeof url === 'string' && url.length > 0) used.add(url)
    }
    return used
  }

  /** 记住用过的图（滚动保留最近 500 条，避免 state 无限长大）。 */
  function rememberCheckinImage(url) {
    if (url.length === 0) return
    state.checkinImageSeen = [...state.checkinImageSeen.filter((item) => item !== url), url].slice(-500)
  }

  /** 配图显示尺寸：优先用下载时量到的真实宽高。 */
  function checkinAvatarSize(size) {
    const width = Number(size?.width) || 0
    const height = Number(size?.height) || 0
    if (width <= 0 || height <= 0) return { width: 320, height: 420 }
    return imageDisplaySize(width, height)
  }

  /** 已经发过的签到图地址（qqbot-media:// 素材引用 或 公网直链）。 */
  function isUsableImageUrl(value) {
    return /^(https?:|qqbot-media:)\/\//i.test(String(value ?? '').trim())
  }

  /**
   * 给一条签到记录配图：
   * - 记录里已经有图（当天重复签到）→ 直接用那一张，不再找新图；
   * - 没有图（第一次签到，或升级前的旧记录）→ 找一张**没用过**的，写进记录。
   * 找不到图就返回空 avatar，签到文字照常发。
   * @returns {Promise<{avatar: string, avatarSize: {width: number, height: number}}>}
   */
  async function checkinImageForRecord(record, avoidCategory = '') {
    const existing = String(record.imageUrl ?? '').trim()
    if (isUsableImageUrl(existing)) {
      // 老记录里存的可能是公网直链（平台转存经常失败，图上不去）：有本地文件就补传成平台素材
      if (!/^qqbot-media:\/\//i.test(existing)) {
        const upgraded = await upgradeCheckinImage(record)
        if (upgraded.length > 0) {
          return { avatar: upgraded, avatarSize: checkinAvatarSize(record.imageSize), avatarFile: checkinImageFileFor(upgraded) }
        }
      }
      return {
        avatar: existing,
        avatarSize: checkinAvatarSize(record.imageSize),
        avatarFile: checkinImageFileFor(existing),
      }
    }
    let picked = null
    try {
      // 默认联网搜新图（每次都不一样）；联网全失败才回退精选池兜底。
      // 精选池目录：数据目录的池子优先（用户自己加的图），其次是插件自带的池子（随插件发布）。
      picked = await pickCheckinImage({
        used: usedCheckinImages(),
        seenHashes: new Set(state.checkinImageHashes),
        logger,
        poolDir: [CHECKIN_POOL_DIR, BUNDLED_CHECKIN_POOL_DIR],
        avoidCategory: String(avoidCategory || '').trim() || undefined,
      })
    } catch (error) {
      logger.warn(`qq-free: 签到配图获取失败 ${error instanceof Error ? error.message : String(error)}`)
    }
    if (picked === null) return { avatar: '', avatarSize: { width: 320, height: 420 } }
    // 优先传成平台素材（qqbot-media://），平台不用再去公网转存，图一定显示得出来
    record.imageUrl = await publishCheckinImage(picked)
    record.imageFile = checkinImageFileFor(record.imageUrl)
    record.imageSize = { width: picked.width, height: picked.height }
    record.character = String(picked.character ?? '').slice(0, 40)
    record.work = String(picked.work ?? '').slice(0, 60)
    record.category = String(picked.category ?? '').slice(0, 30)
    record.categoryName = String(picked.categoryName ?? '').slice(0, 20)
    record.categoryEmoji = String(picked.categoryEmoji ?? '').slice(0, 8)
    record.imageLabel = String(picked.label ?? '').slice(0, 40)
    rememberCheckinImage(picked.url)
    if (record.imageUrl !== picked.url) rememberCheckinImage(record.imageUrl)
    if (typeof picked.hash === 'string' && picked.hash.length > 0) {
      state.checkinImageHashes = [...state.checkinImageHashes.filter((item) => item !== picked.hash), picked.hash].slice(-2000)
    }
    logger.info(`qq-free: 签到配图来自 ${picked.source} ${picked.width}x${picked.height}${record.character ? ` · ${record.character}` : record.categoryName ? ` · ${record.categoryName}` : ''}`)
    return { avatar: record.imageUrl, avatarSize: checkinAvatarSize(picked), avatarFile: record.imageFile }
  }

  /**
   * 旧记录（存的还是公网直链）补做一次素材上传：能拿到本地文件就传平台，
   * 成功后把记录里的地址换成 qqbot-media://，以后重复签到也用新地址。
   * @returns {Promise<string>} 新的素材引用；补不了返回空串
   */
  async function upgradeCheckinImage(record) {
    const file = checkinImageFileFor(record.imageUrl)
    if (file.length === 0) return ''
    try {
      const data = readFileSync(file)
      const lower = file.toLowerCase()
      const contentType = lower.endsWith('.png') ? 'image/png'
        : lower.endsWith('.webp') ? 'image/webp'
          : lower.endsWith('.gif') ? 'image/gif' : 'image/jpeg'
      const uploaded = await uploadMarkdownImage({
        apiBase: String(liveConfig.apiBase || 'https://api.sgroup.qq.com'),
        token: await getAccessToken(liveConfig),
        data,
        fileName: `checkin-${Date.now().toString(36)}.${lower.split('.').pop()}`,
        contentType,
      })
      const sha1 = createHash('sha1').update(data).digest('hex')
      state.checkinMedia = state.checkinMedia !== null && typeof state.checkinMedia === 'object' ? state.checkinMedia : {}
      state.checkinMedia[sha1] = { url: uploaded.url, imageId: uploaded.imageId, at: new Date().toISOString() }
      state.checkinMediaFallback = state.checkinMediaFallback !== null && typeof state.checkinMediaFallback === 'object' ? state.checkinMediaFallback : {}
      state.checkinMediaFallback[sha1] = file
      record.imageUrl = uploaded.url
      record.imageFile = file
      logger.info(`qq-free: 旧签到配图已补传平台素材 ${uploaded.imageId}`)
      return uploaded.url
    } catch (error) {
      logger.warn(`qq-free: 旧签到配图补传失败 ${error instanceof Error ? error.message : String(error)}`)
      return ''
    }
  }

  /** 已发布图片对应的本地文件（平台素材引用或本机链接都能反查到，用来走富媒体兜底）。 */
  function checkinImageFileFor(url) {
    const value = String(url ?? '').trim()
    if (value.length === 0) return ''
    const sha1 = Object.keys(state.checkinMedia ?? {}).find((key) => state.checkinMedia[key]?.url === value)
    const file = sha1 !== undefined ? String(state.checkinMediaFallback?.[sha1] ?? '') : ''
    if (file.length > 0) {
      try {
        if (statSync(file).isFile()) return file
      } catch {
        return ''
      }
    }
    const match = /\/checkin\/([a-f0-9]{8,40}\.(?:jpg|jpeg|png|webp|gif))$/i.exec(value)
    if (match === null) return ''
    const local = join(DATA_DIR, 'checkin', match[1])
    try {
      return statSync(local).isFile() ? local : ''
    } catch {
      return ''
    }
  }

  /** `/assets/<文件名>`：插件自带图片（赞助收款图），只放行 assets 目录里存在的文件。 */
  function resolveAssetFile(name) {
    const raw = String(name ?? '').trim()
    if (!/^[a-zA-Z0-9._-]{1,60}\.(png|jpe?g|webp|gif|svg)$/i.test(raw) || raw.includes('..')) return null
    const file = join(PLUGIN_DIR, 'assets', raw)
    try {
      return statSync(file).isFile() ? file : null
    } catch {
      return null
    }
  }

  /** `/checkin/<文件名>` 的本地文件解析：只认 checkin 目录里的图片，挡掉 `..` 之类的路径。 */
  function resolveCheckinImageFile(name) {
    const raw = String(name ?? '').trim()
    if (!/^[a-f0-9]{8,40}\.(jpg|jpeg|png|webp|gif)$/i.test(raw)) return null
    const file = join(DATA_DIR, 'checkin', raw)
    try {
      return statSync(file).isFile() ? file : null
    } catch {
      return null
    }
  }

  /**
   * 把挑好的签到配图存到本地 `checkin/` 目录（内容哈希命名），再**上传到平台素材库**。
   *
   * 为什么必须上传：自定义 Markdown 里的公网图片要平台自己下载转存，实测除了官方文档
   * 示例的 COS 地址，其它图床一律 `40034141 图片转存失败`，消息里只剩文字。
   * 换成 `qqbot-media://` 引用就没有转存这一步，稳定能显示。
   *
   * @param {{data: Buffer, url: string, contentType: string}} picked
   * @returns {Promise<string>} 可直接写进 Markdown 的图片地址；上传失败时退回自己的公网地址
   */
  async function publishCheckinImage(picked) {
    const stored = storeCheckinImage(picked)
    const localUrl = stored.url
    if (!Buffer.isBuffer(picked?.data) || picked.data.length === 0) return localUrl
    const sha1 = createHash('sha1').update(picked.data).digest('hex')
    const cached = state.checkinMedia?.[sha1]
    if (cached && typeof cached.url === 'string' && cached.url.length > 0) {
      state.checkinMedia[sha1] = { ...cached, at: new Date().toISOString() }
      state.checkinMediaFallback = state.checkinMediaFallback !== null && typeof state.checkinMediaFallback === 'object' ? state.checkinMediaFallback : {}
      state.checkinMediaFallback[sha1] = stored.file
      return cached.url
    }
    try {
      const cfg = liveConfig
      const token = await getAccessToken(cfg)
      const ext = picked.contentType.includes('png') ? 'png'
        : picked.contentType.includes('webp') ? 'webp'
          : picked.contentType.includes('gif') ? 'gif' : 'jpg'
      const uploaded = await uploadMarkdownImage({
        apiBase: String(cfg.apiBase || 'https://api.sgroup.qq.com'),
        token,
        data: picked.data,
        fileName: `checkin-${Date.now().toString(36)}.${ext}`,
        contentType: picked.contentType,
      })
      state.checkinMedia = state.checkinMedia !== null && typeof state.checkinMedia === 'object' ? state.checkinMedia : {}
      state.checkinMedia[sha1] = { url: uploaded.url, imageId: uploaded.imageId, at: new Date().toISOString() }
      // 素材库只留最近 60 条记录，避免 state 无限长大
      const entries = Object.entries(state.checkinMedia).sort((left, right) => String(right[1]?.at ?? '').localeCompare(String(left[1]?.at ?? '')))
      for (const [key] of entries.slice(60)) delete state.checkinMedia[key]
      logger.info(`qq-free: 签到配图已上传平台素材 ${uploaded.imageId}`)
      void pruneCheckinMedia(token, String(cfg.apiBase || 'https://api.sgroup.qq.com'))
      return uploaded.url
    } catch (error) {
      logger.warn(`qq-free: 签到配图上传平台失败，改用本机地址 ${error instanceof Error ? error.message : String(error)}`)
      return localUrl
    }
  }

  /** 素材库单机器人上限 100 张：只保留最新的 60 张签到图，超出的删掉释放配额。 */
  async function pruneCheckinMedia(token, apiBase) {
    try {
      const images = await listMarkdownImages({ apiBase, token })
      const ours = images
        .filter((item) => item.imageId.length > 0 && /^checkin-/i.test(item.fileName))
        .sort((left, right) => right.createdAt - left.createdAt)
      for (const item of ours.slice(60)) {
        await deleteMarkdownImage({ apiBase, token, imageId: item.imageId })
      }
    } catch (error) {
      logger.warn(`qq-free: 清理签到素材失败 ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  /**
   * 把图片落到本地 `checkin/` 目录（内容哈希命名），并给出自己的公网直链。
   * 这只是**兜底**：平台素材上传失败时才用它（公网图在 QQ 那边经常转存失败）。
   * @returns {{url: string, file: string}} 本机可访问的直链 + 本地文件路径
   */
  function storeCheckinImage(picked) {
    const failed = { url: picked?.url ?? '', file: '' }
    try {
      if (!Buffer.isBuffer(picked?.data) || picked.data.length === 0) return failed
      const ext = picked.contentType.includes('png') ? 'png'
        : picked.contentType.includes('webp') ? 'webp'
          : picked.contentType.includes('gif') ? 'gif' : 'jpg'
      const dir = join(DATA_DIR, 'checkin')
      mkdirSync(dir, { recursive: true })
      const digest = createHash('sha1').update(picked.data).digest('hex').slice(0, 20)
      const file = join(dir, `${digest}.${ext}`)
      if (!existsSync(file)) writeFileSync(file, picked.data)
      // 只保留最近 300 张，避免无限占用磁盘
      try {
        const kept = readdirSync(dir)
          .map((name) => ({ name, at: statSync(join(dir, name)).mtimeMs }))
          .sort((left, right) => right.at - left.at)
        for (const item of kept.slice(300)) {
          try { unlinkSync(join(dir, item.name)) } catch { /* ignore */ }
        }
      } catch {
        // 清理失败不影响发送
      }
      const base = String(siteBaseUrl() || '').trim().replace(/\/+$/, '')
      // 只有公网地址才当图床用：https 一律可以；http 只在不是内网/本机时用
      const host = (() => {
        try { return new URL(base).hostname } catch { return '' }
      })()
      const isPrivate = host.length === 0 || host === 'localhost'
        || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)
        || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^169\.254\./.test(host)
      if (/^https:\/\//i.test(base) || (/^http:\/\//i.test(base) && !isPrivate)) {
        return { url: `${base}/checkin/${digest}.${ext}`, file }
      }
      return { url: picked?.url ?? '', file }
    } catch (error) {
      logger.warn(`qq-free: 签到配图落盘失败 ${error instanceof Error ? error.message : String(error)}`)
    }
    return failed
  }

  async function fetchFortuneImage(groupOpenid, memberOpenid, date) {
    const response = await fetch('https://nekos.best/api/v2/neko', { signal: AbortSignal.timeout(20_000) })
    if (!response.ok) throw new Error(`图片接口 HTTP ${response.status}`)
    const data = await response.json()
    const url = String(data?.results?.[0]?.url ?? '')
    if (!/^https?:\/\//i.test(url)) throw new Error('图片接口没有返回图片地址')
    const image = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!image.ok) throw new Error(`图片下载 HTTP ${image.status}`)
    const buffer = Buffer.from(await image.arrayBuffer())
    if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) throw new Error('图片大小异常')
    const type = String(image.headers.get('content-type') ?? '')
    const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg'
    const dir = join(DATA_DIR, 'fortune')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${groupOpenid}-${memberOpenid}-${date}.${ext}`)
    writeFileSync(file, buffer)
    return file
  }

  async function handleFortune(data) {
    const groupOpenid = String(data.group_openid ?? data.group_id ?? '')
    const memberOpenid = String(data.author?.member_openid ?? '')
    if (groupOpenid.length === 0 || memberOpenid.length === 0) return null
    const text = String(data.content ?? '')
      .replace(/<qqbot-at-user\b[^>]*\/?>/gi, '')
      .replace(/<qqbot-at-everyone\b[^>]*\/?>/gi, '')
      .replace(/<@!?[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[/／]\s*/, '')
    if (!/^(今日运势|今日运程|抽运势)$/.test(text)) return null
    // 没开启今日运势（或整群功能关闭）时不要有任何反应；只认群功能开关
    if (!featureEnabled(groupOpenid, 'fortune')) return null
    const today = dayKey()
    const key = `${groupOpenid}:${memberOpenid}`
    const existing = state.fortunes[key]
    const target = { scope: 'group', openid: groupOpenid, name: '今日运势' }
    if (existing && existing.date === today) {
      if (existing.imagePath && existsSync(existing.imagePath)) {
        try {
          await sendMedia(target, { type: 1, path: existing.imagePath, kind: 'fortune', ignoreDailyLimit: true })
        } catch (error) {
          logger.warn(`qq-free: 重复发送运势图片失败 ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      return `你今日已经抽过了。\n上次运势：${existing.fortune}`
    }
    const fortune = FORTUNES[Math.floor(Math.random() * FORTUNES.length)]
    let imagePath = ''
    if (liveConfig.fortuneImageEnabled !== false) {
      try {
        imagePath = await fetchFortuneImage(groupOpenid, memberOpenid, today)
        await sendMedia(target, { type: 1, path: imagePath, kind: 'fortune', ignoreDailyLimit: true })
      } catch (error) {
        logger.warn(`qq-free: 获取运势二次元图片失败 ${error instanceof Error ? error.message : String(error)}`)
        imagePath = ''
      }
    }
    const entry = {
      groupOpenid,
      memberOpenid,
      name: String(data.author?.member_nickname ?? data.author?.username ?? '').slice(0, 60),
      date: today,
      fortune,
      imagePath,
      updatedAt: new Date().toISOString(),
    }
    state.fortunes[key] = entry
    persistState()
    return `今日运势：${fortune}\n（每天只能抽一次，0 点刷新）`
  }

  function operatorLabel(data) {
    return String(data.author?.member_nickname ?? data.author?.username ?? data.author?.member_openid ?? '未知成员')
  }

  function operatorNote(data, targetOpenid = '') {
    if (targetOpenid.length > 0 && targetOpenid === String(data.author?.member_openid ?? '')) return ''
    return `（操作人：${operatorLabel(data)}）`
  }

  /**
   * 官方事件里的引用字段分两类，必须区分开：
   *   - 真正能删除的**消息 id**：`message_reference.message_id`、正文 `<reply id="…"/>`
   *   - 平台的**消息索引**：`message_scene.ext` 里的 `ref_msg_idx=REFIDX_…`
   *     （REFIDX 只是「第几条」的索引，不能直接 DELETE，删它必被拒）
   * 特别注意 ext 里同时有 `msg_idx`（这条指令自己）和 `ref_msg_idx`（被引用的那条），
   * 两者绝不能混用：拿 msg_idx 去删会把「撤回」指令本身删掉。
   */
  function extractQuoteRef(data) {
    const messageIds = []
    const refIndex = ''   // ref_msg_idx：被引用那条的索引
    let selfIndex = ''    // msg_idx：这条指令自己的索引，只用于日志，绝不拿来删
    const addTo = (list, value) => {
      const text = String(value ?? '').trim()
      if (text.length === 0) return
      if (text.length > 512) return
      if (!list.includes(text)) list.push(text)
    }
    const fromObject = (value) => {
      if (value === null || typeof value !== 'object') return
      for (const key of ['message_id', 'msg_id']) addTo(messageIds, value[key])
    }
    for (const key of ['message_reference', 'reference', 'quote', 'quoted_message', 'ref_msg', 'reply_msg']) {
      const value = data?.[key]
      if (value !== null && typeof value === 'object') fromObject(value)
    }
    const content = String(data?.content ?? '')
    for (const pattern of [
      /<qqbot-(?:reply|quote|reference)\b[^>]*\bid="([^"]+)"/i,
      /<reply\b[^>]*\bid="([^"]+)"/i,
    ]) {
      const match = pattern.exec(content)
      if (match !== null) addTo(messageIds, match[1])
    }
    const ext = Array.isArray(data?.message_scene?.ext) ? data.message_scene.ext : []
    let refIdx = ''
    for (const item of ext) {
      const text = String(item ?? '').trim()
      const ref = /^ref_msg_idx=(.+)$/i.exec(text)
      if (ref !== null) { refIdx = ref[1].trim(); continue }
      const self = /^msg_idx=(.+)$/i.exec(text)
      if (self !== null && selfIndex.length === 0) selfIndex = self[1].trim()
    }
    return {
      messageIds,
      indices: refIdx.length > 0 ? [refIdx] : [],
      quoteIndex: refIdx,
      selfIndex,
    }
  }

  /** 兼容旧调用：只要官方给得出可删除的消息 id 就返回它。 */
  function extractQuotedMessageId(data) {
    return extractQuoteRef(data).messageIds[0] ?? ''
  }

  /** 「撤回」类指令文本（允许结尾标点、允许带前导 /）。 */
  function isRecallCommandText(text) {
    return /^[/／]?\s*(撤回|撤回消息|撤回这条|撤回本条|撤回一下|撤一下|删除这条|删掉这条|删这条)\s*[。.!！~～]*$/
      .test(String(text ?? '').trim())
  }

  /** 这条消息是否带了「引用/回复」标记。 */
  function looksLikeQuote(data) {
    const ref = extractQuoteRef(data)
    if (ref.messageIds.length > 0 || ref.indices.length > 0) return true
    const source = String(data?.message_scene?.source ?? '').toUpperCase()
    if (source === 'QUOTE' || source === 'REPLY' || source === 'REFERENCE') return true
    return /<(?:qqbot-)?reply\b/i.test(String(data?.content ?? ''))
  }

  /**
   * OneBot 只做识别：在 OneBot 收到的消息里找到这条「撤回」指令，读它 `reply` 段里
   * 被引用那条消息的**真实 message_id**（OneBot 的 id 是能直接 delete_msg 的整数）。
   *
   * 不依赖「QQ号匹配」——群名片/昵称经常和 openid 对不上，硬按 QQ 过滤会一条都找不到。
   * 匹配顺序：同群 + 带 reply 段 + 文本像「撤回」→ 时间最近的。
   * @returns {{id: string, reason: string}} id 为空时 reason 说明卡在哪一步
   */
  /** 只读：拿到被引用那条 OneBot 消息的文本 / 时间 / 发送人（先查缓存，再查历史或 get_msg）。 */
  async function quotedOneBotDetails(groupId, quotedId, rows = []) {
    const id = String(quotedId ?? '').trim()
    if (id.length === 0) return null
    const fromCache = napcatEventCache.messages.find((item) => String(item.groupId) === String(groupId) && String(item.messageId) === id)
    if (fromCache) {
      return {
        text: String(fromCache.text ?? ''),
        seconds: Number(fromCache.time) || 0,
        userId: String(fromCache.userId ?? ''),
        name: String(fromCache.nickname ?? ''),
      }
    }
    const row = (Array.isArray(rows) ? rows : []).find((message) => String(message?.message_id ?? '') === id)
      ?? await napcatClient.getMessage(id).catch(() => null)
    if (!row) return null
    return {
      text: oneBotMessageText(row.message, row.raw_message),
      seconds: Number(row?.time) || 0,
      userId: String(row?.sender?.user_id ?? ''),
      name: String(row?.sender?.card ?? '').trim() || String(row?.sender?.nickname ?? row?.sender?.nick ?? ''),
    }
  }

  async function findQuotedIdViaOneBot({ groupOpenid, memberOpenid, memberName, content, at }) {
    if (napcatClient.status().connected !== true) return { id: '', reason: 'OneBot 未连接' }
    const groupTarget = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)
    if (!groupTarget) return { id: '', reason: '本地没有这个群的目标记录' }
    let groups = []
    try { groups = await napcatGroups() } catch { groups = [] }
    const groupId = await resolveNapcatGroupIdSmart(groupTarget, groups)
    if (groupId.length === 0) return { id: '', reason: `群名「${groupTarget.name}」没对上 OneBot 群号` }
    const hint = stripMentionText(String(content ?? ''))
      .replace(/<qqbot-at-user\b[^>]*\/?>/gi, '')
      .replace(/<qqbot-at-everyone\b[^>]*\/?>/gi, '')
      .replace(/<(?:qqbot-)?(?:reply|quote|reference)\b[^>]*\/?>/gi, '')
      .replace(/^[/／]\s*/, '')
      .replace(/\s+/g, '')
      .trim()
    const isRecallText = (text) => /撤回|撤回消息|删除这条|删掉这条|删这条/.test(String(text ?? '').replace(/\s+/g, ''))
    const parsedAt = Date.parse(String(at ?? ''))
    const eventMs = Number.isFinite(parsedAt) && parsedAt > 0 ? parsedAt : Date.now()
    // 防误删：只认「跟这条指令时间对得上」的引用消息。
    // 官方事件先到、OneBot 事件还没到时，历史里只能看到更早的「撤回」指令，
    // 那种情况绝不能拿去删（会删掉别人上一条被引用的消息）。
    const WINDOW_MS = 120_000
    const fresh = (seconds) => {
      const ms = Number(seconds) * 1000
      if (!Number.isFinite(ms) || ms <= 0) return false
      return Math.abs(ms - eventMs) <= WINDOW_MS
    }
    // 1) 内存缓存（OneBot 事件刚刚收过）：同群 + 有 reply 段 + 消息自身时间对得上
    //    注意用 item.time（消息发送时间，秒），不是 item.at（入库时间）——
    //    OneBot 重连后补推旧消息时 at=现在，按 at 判断会把几小时前的旧指令当成新的。
    //    已经被用掉的引用 id 不再参与（连续两条「撤回」不能重复删同一条）。
    const cached = napcatEventCache.messages
      .filter((item) => String(item.groupId) === groupId)
      .filter((item) => String(item.replyId ?? '').length > 0)
      .filter((item) => !quoteRecallUsed.has(`${groupId}:${item.replyId}`))
      .filter((item) => fresh(Number(item.time) || 0))
      .sort((a, b) => Number(b.time) - Number(a.time))
    if (cached.length > 0) {
      const hit = cached.find((item) => isRecallText(item.text))
        ?? cached.find((item) => hint.length > 0 && String(item.text ?? '').replace(/\s+/g, '').includes(hint))
      if (hit) {
        return {
          id: String(hit.replyId),
          reason: `缓存命中（群消息 ${hit.messageId}）`,
          quoted: await quotedOneBotDetails(groupId, hit.replyId),
        }
      }
    }
    // 2) 缓存没有（插件刚启动 / 消息被裁掉）：用只读接口翻最近的群消息
    let history = []
    try {
      history = await napcatClient.listMessageHistory(groupId, 40)
    } catch (error) {
      return { id: '', reason: `读取群消息历史失败：${error instanceof Error ? error.message : String(error)}` }
    }
    const rows = (Array.isArray(history) ? history : []).filter((message) => Array.isArray(message?.message))
    const withReply = rows.filter((message) => message.message.some((segment) => String(segment?.type ?? '') === 'reply'))
    if (withReply.length === 0) return { id: '', reason: `OneBot 历史里没有带引用标记的消息（共 ${rows.length} 条）` }
    const decorated = withReply.map((message) => ({
      message,
      text: oneBotMessageText(message.message, message.raw_message),
      seconds: Number(message?.time) || 0,
      replyId: String(message.message.find((segment) => String(segment?.type ?? '') === 'reply')?.data?.id ?? '').trim(),
    })).filter((item) => item.replyId.length > 0)
    if (decorated.length === 0) return { id: '', reason: 'OneBot 的 reply 段里没有 id' }
    // 时间对不上的引用消息一律排除（防止 OneBot 晚到时删错上一条）
    const inWindow = decorated
      .filter((item) => !quoteRecallUsed.has(`${groupId}:${item.replyId}`))
      .filter((item) => fresh(item.seconds))
    if (inWindow.length === 0) {
      const newest = decorated.slice().sort((a, b) => b.seconds - a.seconds)[0]
      const agoSeconds = Math.round(Math.abs(newest.seconds * 1000 - eventMs) / 1000)
      return {
        id: '',
        reason: `OneBot 里最近的引用消息跟这条指令差了 ${agoSeconds} 秒（超过 ${Math.round(WINDOW_MS / 1000)} 秒就不删，免得删错）`,
      }
    }
    inWindow.sort((a, b) => {
      const score = (item) => {
        let value = 0
        if (isRecallText(item.text)) value += 4
        if (hint.length > 0 && item.text.replace(/\s+/g, '').includes(hint)) value += 2
        const delta = Math.abs(item.seconds * 1000 - eventMs)
        if (delta <= 30_000) value += 3
        else if (delta <= 60_000) value += 1
        if (memberName.length > 0 && String(item.message?.sender?.card ?? '').trim() === memberName) value += 1
        return value
      }
      return score(b) - score(a)
    })
    const best = inWindow[0]
    return {
      id: best.replyId,
      reason: `历史命中（群消息 ${best.message.message_id}，文本「${best.text.slice(0, 20)}」）`,
      quoted: await quotedOneBotDetails(groupId, best.replyId, rows),
    }
  }

  /**
   * 撤回一条群消息并**回查确认真的没了**。
   *
   * 关键坑（实测）：OneBot 的 `delete_msg` 对「删不动的消息」也返回 retcode:0，
   * QQ 服务端是静默忽略的——机器人不是群管理员时删别人的消息、或超过时限，
   * 接口照样报成功，但消息纹丝不动。所以只看返回值会把「没删掉」当成「删掉了」。
   *
   * 所以这里删完必须用只读的历史接口回查：历史里还有 = 没删成功。
   * @returns {Promise<{ok: boolean, detail: string}>}
   */
  /**
   * 撤回一条群消息，并按**id 来源**选择通道、删完回查确认。
   *
   * 两个编号体系不能混用：
   *   - 官方 id（事件里的 message_reference.message_id）→ 只能走官方 DELETE，它是权威的：
   *     不抛错就是平台真的删了（官方会明确报无权限/过期，不会静默忽略）
   *   - OneBot id（OneBot reply 段里的整数）→ 只能走 OneBot delete_msg。
   *     而且它**不可信**：实测机器人不是群管理员时，删别人的消息它照样返回 retcode:0，
   *     消息却纹丝不动。所以必须用只读历史回查，历史里还有 = 没删掉。
   *
   * @param {{groupOpenid: string, messageId: string, source?: 'official'|'onebot', label?: string}} input
   * @returns {Promise<{ok: boolean, detail: string}>}
   */
  async function recallAndVerify({ groupOpenid, messageId, source = 'official', label = '撤回消息' }) {
    const id = String(messageId ?? '').trim()
    if (id.length === 0) return { ok: false, detail: '没有消息 id' }
    const groupTarget = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)
    let groupId = ''
    try {
      groupId = await resolveNapcatGroupIdSmart(groupTarget, await napcatGroups())
    } catch { groupId = '' }
    const onebotReady = napcatClient.status().connected === true && groupId.length > 0

    // ── 官方 id：走官方接口，它是权威判据 ────────────────────────────────
    if (source === 'official') {
      try {
        await groupApi('DELETE', `/v2/groups/${encodeURIComponent(groupOpenid)}/messages/${encodeURIComponent(id)}`)
        return { ok: true, detail: `官方接口已撤回（${id}）` }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        // 官方编号和 OneBot 编号是两套体系，不能拿官方 id 去调 delete_msg；
        // 需要 OneBot 兜底时由上层用 OneBot 自己的 message_id 再试一次
        return { ok: false, detail: `官方接口拒绝（${reason}）` }
      }
    }

    // ── OneBot id：只能走 OneBot，且必须回查 ───────────────────────────
    if (!onebotReady) {
      logger.warn(`qq-free: ${label}：OneBot 未连接或群未匹配，无法删除也无法回查`)
      return { ok: false, detail: 'OneBot 未连接（或群号没对上），拿到的又是 NapCat 的消息 id，删不了' }
    }
    return deleteViaOneBot({ groupId, id, label })
  }

  /** OneBot 删除 + 回查：历史里还有就如实报失败，绝不凭返回值下结论。 */
  async function deleteViaOneBot({ groupId, id, label = '撤回消息' }) {
    const presentBefore = await napcatHasMessage(groupId, id)
    if (presentBefore === false) {
      return { ok: false, detail: '历史里查不到这条，无法确认是否删掉（可能太早被挤出窗口）' }
    }
    try {
      await napcatClient.deleteMessage(id)
    } catch (error) {
      return { ok: false, detail: `OneBot delete_msg 报错：${error instanceof Error ? error.message : String(error)}` }
    }
    await new Promise((resolve) => setTimeout(resolve, 800))
    const stillThere = await napcatHasMessage(groupId, id)
    if (stillThere === false) return { ok: true, detail: `OneBot 已删除并回查确认（${id}）` }
    if (stillThere === null) return { ok: false, detail: 'OneBot 返回成功但历史接口不可用，无法确认，不当作已删' }
    const role = await napcatSelfRole(groupId).catch(() => '')
    const roleHint = role === 'member'
      ? '机器人不是本群管理员，QQ 只允许它撤回自己发的消息'
      : '可能超过可撤回时限'
    return {
      ok: false,
      detail: `接口返回成功但回查消息仍在群里：${roleHint}（机器人角色=${role || '未知'}）`,
    }
  }

  /** 只读：这条消息还在不在群历史里。true=在，false=不在，null=查不了。 */
  async function napcatHasMessage(groupId, messageId) {
    const gid = String(groupId ?? '')
    const mid = String(messageId ?? '')
    if (gid.length === 0 || mid.length === 0) return null
    if (napcatClient.status().connected !== true) return null
    let history = []
    try {
      history = await napcatClient.listMessageHistory(gid, 60)
    } catch {
      return null
    }
    const rows = Array.isArray(history) ? history : []
    if (rows.length === 0) return null
    return rows.some((message) => String(message?.message_id ?? '') === mid)
  }

  /** 只读：机器人在这个群的角色（member / admin / owner）。 */
  async function napcatSelfRole(groupId) {
    const selfId = String(napcatClient.status().loginUser ?? '').trim()
    if (selfId.length === 0) return ''
    const info = await napcatClient.getMemberInfo(groupId, selfId).catch(() => null)
    return String(info?.role ?? '')
  }

  /**
   * 群主 / 管理员引用一条消息 + @机器人 发「撤回」→ 撤回被引用的那条消息。
   * 只撤回、不复述内容（用户要求：不要复述）。
   *
   * 流程：
   *   1. 拿到被引用那条的**可删消息 id**（官方 message_reference，或 OneBot 的 reply 段）
   *   2. 调 recallAndVerify：删除 + 回查群历史确认真的没了
   *      （只看接口返回值会把「静默忽略」当成成功——机器人不是管理员时就是这样）
   *   3. 拿不到 id 就说明卡在哪一步
   */
  async function handleQuoteRecall({ data, groupOpenid, memberOpenid, memberName, content }) {
    const ref = extractQuoteRef(data)
    const quoteHint = looksLikeQuote(data)
    const steps = []
    const reasons = []
    const addReason = (text) => {
      const value = String(text ?? '').trim()
      if (value.length > 0 && !reasons.includes(value)) reasons.push(value)
    }
    let recalled = false
    let removedId = ''
    const selfMessageId = String(data?.id ?? '').trim()
    const tryOfficialRecall = async (messageId) => {
      const result = await recallAndVerify({
        groupOpenid, messageId, source: 'official', label: '引用撤回（官方 id）',
      })
      steps.push(`官方 id ${String(messageId).slice(0, 24)} → ${result.detail}`)
      if (result.ok) { recalled = true; removedId = messageId }
      else addReason(result.detail)
      return result.ok
    }
    // 1) 官方给的可删 id（官方编号体系）
    const officialIds = ref.messageIds.filter((id) => !/^REFIDX_/i.test(id))
    if (officialIds.length > 0) await tryOfficialRecall(officialIds[0])
    // 2) 官方只给 ref_msg_idx（REFIDX 索引）：用「收到被引用消息时缓存下来的 msg_idx → d.id」对上。
    //    官方机器人是群管理员（群主开了「撤回成员消息」权限）时，这条路径就能撤回普通成员的消息。
    if (!recalled && ref.quoteIndex.length > 0) {
      const cached = findOfficialMessageByIndex(groupOpenid, ref.quoteIndex)
      if (cached && cached.messageId !== selfMessageId) {
        await tryOfficialRecall(cached.messageId)
      } else if (!cached) {
        steps.push(`引用索引 ${ref.quoteIndex.slice(0, 24)} 没在最近的官方消息里找到`)
        addReason('没找到被引用消息的官方消息 id（可能不是官方事件收到的消息，或已超出缓存时间）')
      }
    }
    // 3) OneBot 识别被引用的那条（官方没 id / 索引没对上 / 官方撤回失败时）
    if (!recalled) {
      const onebot = await findQuotedIdViaOneBot({
        groupOpenid, memberOpenid, memberName, content, at: data?.timestamp ?? data?.time,
      })
      steps.push(`OneBot 识别 → ${onebot.id ? `拿到 id ${onebot.id}` : onebot.reason}`)
      if (onebot.id.length > 0) {
        const quotedSeconds = Number(onebot.quoted?.seconds) || 0
        if (quotedSeconds > 0 && Date.now() - quotedSeconds * 1000 > 120_000) {
          addReason('被引用消息发送已超过 2 分钟')
        }
        // 3a) 用 OneBot 读到的被引用消息（文本/时间/发送人）在官方消息缓存里找 d.id，走官方接口：
        //     只要官方机器人是管理员就行，不依赖 NapCat 登录的 QQ 是不是管理员
        const matched = findOfficialMessageByOneBot(groupOpenid, onebot.quoted, selfMessageId)
        if (matched) await tryOfficialRecall(matched.messageId)
        // 3b) 官方不行再走 OneBot delete_msg + 回查
        if (!recalled) {
          const result = await recallAndVerify({
            groupOpenid, messageId: onebot.id, source: 'onebot', label: '引用撤回（OneBot 识别）',
          })
          steps.push(`删 ${onebot.id} → ${result.detail}`)
          if (result.ok) { recalled = true; removedId = onebot.id }
          else addReason(`OneBot：${result.detail}`)
        }
      } else if (onebot.reason) {
        addReason(`OneBot：${onebot.reason}`)
      }
    }
    // 记录用过的引用 id：同一条引用不能被下一条「撤回」再删一次
    if (removedId.length > 0) {
      const groupId = await resolveNapcatGroupIdSmart(
        state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid),
        await napcatGroups().catch(() => []),
      ).catch(() => '')
      const now = Date.now()
      quoteRecallUsed.set(`${groupOpenid}:${removedId}`, now)
      if (groupId.length > 0) quoteRecallUsed.set(`${groupId}:${removedId}`, now)
      for (const [key, at] of quoteRecallUsed) {
        if (now - at > 10 * 60_000) quoteRecallUsed.delete(key)
      }
    }
    appendLog({
      at: new Date().toISOString(),
      scope: 'group',
      openid: groupOpenid,
      name: '群管理',
      text: recalled
        ? `引用撤回：已撤回并回查确认（${steps.join('；')}）${operatorNote(data)}`
        : `引用撤回失败：${steps.join('；') || '没有可用的引用信息'}`,
      ok: recalled,
      error: recalled ? '' : (steps.join('；') || '引用信息为空'),
      kind: 'group-admin',
    })
    if (recalled) return `已撤回被引用的那条消息${operatorNote(data)}。`
    if (!quoteHint) return '请先引用（回复）要撤回的那条消息，再 @我 发「撤回」。'
    const reasonText = reasons.length > 0 ? reasons.join('；') : '没有可用的引用信息'
    return `撤回失败（仅可撤回 2 分钟内的消息；撤回他人消息需要机器人有管理员权限）失败原因：${reasonText}`
  }


  async function handleGroupCommand(data) {
    captureTestGroupOwner(data)
    const role = String(data.author?.member_role ?? '')
    const memberOpenid = String(data.author?.member_openid ?? '')
    const groupOpenid = String(data.group_openid ?? data.group_id ?? '')
    const manager = isGroupManager(groupOpenid, memberOpenid, role)
    const raw = String(data.content ?? '')
    const text = raw
      .replace(/<qqbot-at-user\b[^>]*\/?>/gi, '')
      .replace(/<qqbot-at-everyone\b[^>]*\/?>/gi, '')
      .replace(/<(?:qqbot-)?(?:reply|quote|reference)\b[^>]*\/?>/gi, '')
      .replace(/<@!?[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[/／]\s*/, '')

    // 诊断：任何「撤回/删」相关的消息都先记一笔，失败时才有得查
    // （以前失败后完全没日志，只能靠猜是没识别还是被权限拦下）
    if (/撤回|删/.test(text) || /撤回|删/.test(raw)) {
      const quoted = extractQuoteRef(data)
      logger.info(`qq-free: 收到撤回类指令 text="${text.slice(0, 40)}" role=${role || '未知'}`
        + ` manager=${manager} refIds=${quoted.messageIds.length} refIdx=${quoted.quoteIndex ? '有' : '无'}`
        + ` 原文=${raw.slice(0, 160)}`)
    }

    const mentions = Array.isArray(data.mentions) ? data.mentions : []
    const targetMention = mentions.find((mention) => mention && mention.is_you !== true && mention.member_openid)
    const targetOpenid = String(targetMention?.member_openid ?? '')
    const targetName = String(targetMention?.username ?? targetMention?.member_nickname ?? '')

    // 状态：常开能力，不需要任何权限，也不受群功能开关/全部屏蔽影响
    if (/^状态$/.test(text)) {
      // 每次查状态都向 OneBot 拉一次最新的 get_status（online/good/收发统计），拿不到才用缓存
      await napcatClient.refreshStatus?.()
      return oneBotStatusText()
    }
    // 代管管理：只有主人、群主、群管理员可以添加/取消
    if (/^(添加代管|取消代管)$/.test(text)) {
      if (!canConfigureManagers(memberOpenid, role)) return '只有主人、群主或群管理员可以管理代管。'
      if (targetOpenid.length === 0) return `请 @ 要${text}的成员。`
      if (text === '添加代管') {
        if (!isGroupDelegate(groupOpenid, targetOpenid)) {
          state.groupManagers.push({
            groupOpenid,
            memberOpenid: targetOpenid,
            name: targetName,
            addedBy: memberOpenid,
            addedAt: new Date().toISOString(),
          })
          persistState()
        }
        return `已添加 ${targetName || targetOpenid} 为代管${operatorNote(data, targetOpenid)}。`
      }
      const before = state.groupManagers.length
      state.groupManagers = state.groupManagers.filter((item) => !(item.groupOpenid === groupOpenid && item.memberOpenid === targetOpenid))
      if (state.groupManagers.length === before) return `${targetName || targetOpenid} 不是代管。`
      persistState()
      return `已取消 ${targetName || targetOpenid} 的代管${operatorNote(data, targetOpenid)}。`
    }
    if (text === '代管列表') {
      if (!manager) return '只有群主、管理员或代管可以查看代管列表。'
      const list = state.groupManagers.filter((item) => item.groupOpenid === groupOpenid)
      return list.length === 0 ? `当前没有代管${operatorNote(data)}。` : `当前代管${operatorNote(data)}：\n${list.map((item) => `· ${item.name || item.memberOpenid}`).join('\n')}`
    }
    if (text === '群信息' || text === '获取群信息') {
      if (!manager) return '只有群主、管理员或代管可以获取群信息。'
      return `${await groupInfoReply(groupOpenid)}\n${operatorNote(data)}`
    }
    if (text === '群公告' || text === '查看群公告') {
      if (!manager) return '只有群主、管理员或代管可以查看群公告。'
      return `${await groupAnnouncementsReply(groupOpenid)}\n${operatorNote(data)}`
    }

    // 引用（回复）一条消息 + 发「撤回」→ 撤回被引用的那条消息（不需要 @机器人）。
    // 只撤回、不复述内容；引用 id 官方事件给不出时用 OneBot 只做识别。
    if (isRecallCommandText(text)) {
      if (!manager) return '只有群主、管理员或代管可以执行这个操作。'
      return handleQuoteRecall({
        data,
        groupOpenid,
        memberOpenid,
        memberName: operatorLabel(data),
        content: raw,
      })
    }

    if (!manager) {
      if (/^(同意|通过|拒绝|不同意|拉黑|禁言|解禁|解除禁言|踢人|踢出|移出|入群待处理)/.test(text)) {
        return '只有群主、管理员或代管可以执行这个操作。'
      }
      return null
    }

    // 管理员发送「入群待处理」（或 @机器人 /入群待处理）：把当前所有没处理的入群申请通知重新发一遍（带按钮）
    if (text === '入群待处理') {
      const pending = sortPendingJoinsNewestFirst(state.pendingJoins.filter((item) => item.groupOpenid === groupOpenid)).reverse()
      if (pending.length === 0) return '当前没有待处理的入群申请。'
      let resent = 0
      for (const entry of pending) {
        try {
          await sendJoinNotice(entry)
          resent += 1
        } catch (error) {
          logger.warn(`qq-free: 重发入群申请通知失败 ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      appendLog({
        at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '入群审批',
        text: `${operatorLabel(data)} 重新发送待处理入群申请通知 ${resent} 条`, ok: resent > 0, kind: 'join-approval',
      })
      return resent > 0
        ? `已重新发送 ${resent} 条待处理的入群申请通知（每条都带按钮，点对应按钮即可处理）。`
        : '待处理入群申请通知发送失败，请稍后再试。'
    }

    // 群内 @ 成员做禁言 / 解禁 / 踢人（支持「禁@x」「禁@x60」「禁言 @x 60」「禁@x60分钟」）
    const alias = /^(禁|解|飞|踢)\s*(\d+)?\s*(?:分钟|分)?$/u.exec(text)
    const modMatch = alias !== null
      ? [text, alias[1] === '禁' ? '禁言' : alias[1] === '解' ? '解禁' : '踢人', alias[2] ?? '']
      : /^(禁言|解禁|解除禁言|踢人|踢出|移出)\s*(\d+)?\s*(?:分钟|分)?$/u.exec(text)
    if (modMatch !== null) {
      const action = modMatch[1]
      if (targetOpenid.length === 0) return '请 @ 要操作的成员，例如「禁言 @某人 60」。'
      const groupPath = `/v2/groups/${encodeURIComponent(groupOpenid)}`
      if (action === '踢人' || action === '踢出' || action === '移出') {
        await groupApi('POST', `${groupPath}/batch_remove_members`, { member_openids: [targetOpenid] })
        appendLog({
          at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '群管理',
          text: `踢出 ${targetOpenid}`, ok: true, kind: 'group-admin',
        })
        return `已移出 ${targetOpenid}${operatorNote(data, targetOpenid)}。`
      }
      const mute = action === '禁言'
      const minutes = mute ? Math.max(1, Math.min(43200, Number(modMatch[2]) || 60)) : 0
      const member = mute
        ? { op: 'add', member_openid: targetOpenid, mute_expire_at: new Date(Date.now() + minutes * 60_000).toISOString() }
        : { op: 'del', member_openid: targetOpenid, mute_expire_at: '' }
      try {
        await groupApi('POST', `${groupPath}/restrict_chat_setting`, { members: [member] })
      } catch (error) {
        if (!mute) throw error
        await groupApi('POST', `${groupPath}/restrict_chat_setting`, { members: [{ ...member, op: 'update' }] })
      }
      appendLog({
        at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: '群管理',
        text: `${mute ? '禁言' : '解禁'} ${targetOpenid}${mute ? ` ${minutes} 分钟` : ''}`, ok: true, kind: 'group-admin',
      })
      return mute ? `已禁言 ${targetOpenid} ${minutes} 分钟${operatorNote(data, targetOpenid)}。` : `已解除 ${targetOpenid} 的禁言${operatorNote(data, targetOpenid)}。`
    }

    const match = /^(同意|通过|拒绝|不同意|拉黑)\s*(\S+)?$/u.exec(text)
    if (match === null) return null
    const block = match[1] === '拉黑'
    const approve = match[1] === '同意' || match[1] === '通过'
    const token = String(match[2] ?? '').trim()
    const pending = state.pendingJoins.filter((entry) => entry.groupOpenid === groupOpenid)
    if (pending.length === 0) return '当前没有待处理的入群申请。'
    let entry = null
    if (token.length > 0) {
      const upper = token.toUpperCase()
      const lower = token.toLowerCase()
      const matches = pending.filter((item) => item.pendingId === token || item.joinRequestId === token
        || joinNoticeCode(item) === upper
        || String(item.memberOpenid).toUpperCase().startsWith(upper)
        || (item.username && String(item.username).toLowerCase().includes(lower)))
      if (matches.length === 0) return `没有找到「${token}」对应的入群申请。`
      // 匹配到多条（同一昵称/同一人重复申请）时只处理最新的一条，旧的保持不动
      entry = sortPendingJoinsNewestFirst(matches)[0]
    } else {
      // 多个待处理申请时不带参数：只同意最新的一条，旧的继续挂着
      entry = sortPendingJoinsNewestFirst(pending)[0]
    }
    const operator = String(data.author?.member_nickname ?? data.author?.username ?? data.author?.member_openid ?? '管理员')
    try {
      await groupApi('POST', `/v2/groups/${encodeURIComponent(groupOpenid)}/approval_join_request/${encodeURIComponent(entry.memberOpenid)}`, {
        op: approve ? 'approve' : 'decline',
        ...(entry.joinRequestId ? { join_request_id: entry.joinRequestId } : {}),
        ...(approve ? {} : { reject_reason: `管理员 ${operator} 在群内${block ? '拉黑' : '拒绝'}` }),
        ...(block ? { add_to_member_blacklist: true } : {}),
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/40103005|已经被处理/.test(message)) {
        removePendingJoin(entry)
        persistState()
        return '这条入群申请已经在 QQ 处理过了，本地待处理记录已清理。'
      }
      throw error
    }
    removePendingJoin(entry)
    state.lastApproval = {
      at: new Date().toISOString(),
      operator,
      action: approve ? 'approve' : 'decline',
      memberOpenid: entry.memberOpenid,
      username: entry.username || '',
      groupOpenid,
    }
    persistState()
    const actionLabel = approve ? '通过' : block ? '拉黑' : '拒绝'
    appendLog({
      at: new Date().toISOString(),
      scope: 'group',
      openid: groupOpenid,
      name: '入群审批',
      text: `${operator} ${actionLabel} ${entry.username || entry.memberOpenid}`,
      ok: true,
      kind: 'join-approval',
    })
    return `已由 ${operator} ${actionLabel} ${entry.username || entry.memberOpenid} 的入群申请。`
  }

  async function groupApi(method, path, body) {
    const cfg = liveConfig
    const token = await getAccessToken(cfg)
    const base = String(cfg.apiBase || 'https://api.sgroup.qq.com').replace(/\/+$/, '')
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        authorization: `QQBot ${token}`,
        'content-type': 'application/json',
        'user-agent': 'dsh-qq-free/1.3',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    })
    const text = await response.text()
    let parsed = null
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
    if (!response.ok) {
      const code = parsed && (parsed.code ?? parsed.err_code)
      const message = (parsed && parsed.message) || text.slice(0, 200) || response.statusText
      const hint = code === 40103011 || code === 40103012
        ? '（需要群主在群设置/管理端给机器人打开对应权限）'
        : ''
      throw new Error(`群管理接口失败：HTTP ${response.status} ${message}${code !== undefined ? `（${code}）` : ''}${hint}`)
    }
    return parsed ?? {}
  }

  function assertGroupOpenid(value) {
    const groupOpenid = String(value ?? '').trim()
    if (!/^[A-Za-z0-9_-]{8,}$/.test(groupOpenid)) throw new Error('group_openid 不合法')
    return groupOpenid
  }

  function assertMemberOpenid(value) {
    const memberOpenid = String(value ?? '').trim()
    if (/^\d{5,12}$/.test(memberOpenid)) {
      throw new Error('官方接口不支持直接填 QQ 号：请用 member_openid，或在群里发「禁言 @某人 60」/「踢人 @某人」')
    }
    if (!/^[A-Za-z0-9_-]{8,}$/.test(memberOpenid)) throw new Error('member_openid 不合法')
    return memberOpenid
  }

  // 自动撤回链接：http(s)://、www. 开头，或者「常见域名后缀」的裸域名（可带路径）
  const LINK_SUFFIXES = 'com|cn|net|org|top|xyz|cc|tv|io|me|vip|club|shop|site|online|app|link|ink|pro|info|biz|fun|icu|work|live|life|art|pw|tk|ml|ga|cf|gq|kz|ws|su|ltd|group|store|tech|space|website|host|press|cloud|page|dev|bet|win|bid|loan|stream|men|ren|wang|xin|mobi|asia|co|gov|edu|travel|name|tel|hk|tw|jp|kr|sg|in|us|uk|de|fr|ru|au|ca|br|nl|se|no|fi|dk|it|es|ch|at|be|pl|cz|gr|pt|ie|nz|za|mx|ar|cl|tr|il|ae|sa|th|vn|id|my|ph'
  const LINK_PATTERN = new RegExp(`(?:https?:\\/\\/|www\\.)[^\\s<>]+|\\b[a-z0-9][a-z0-9-]{0,62}\\.(?:${LINK_SUFFIXES})\\b(?:\\/[^\\s<>]*)?`, 'i')

  // 自动撤回脏话/侮辱：常见中文脏话与人身攻击（尽量用多字词，减少「草地/草稿」这类误判）
  const ABUSE_WORDS = [
    '傻逼', '傻比', '沙比', '煞笔', '傻屌', '智障', '脑残', '弱智', '脑瘫', '低能',
    '白痴', '蠢货', '蠢猪', '猪脑子', '废物', '杂种', '野种', '狗杂种', '狗东西', '狗娘养的',
    '畜生', '禽兽', '人渣', '败类', '王八蛋', '婊子', '贱人', '神经病',
    '他妈的', '你妈的', '尼玛', '你妈死了', '死全家', '全家死光', '草泥马', '妈卖批', '妈了个逼',
    '操你妈', '草你妈', '日你妈', '干你妈', '操你', '艹你', '我操', '卧槽', '舔狗', '傻狗', '疯狗',
    '你算什么东西',
  ]

  // 自动撤回违规内容：色情 / 引流 / 广告（多字词为主，减少误伤；管理员还可以用自己的违禁词补充）
  const SEX_WORDS = [
    '约炮', '一夜情', '裸聊', '色情', '黄片', '看片', '成人片', '福利姬', '楼凤', '全套服务',
    '特殊服务', '包夜', '招嫖', '卖淫', '性服务', '嫖娼', '口交', '强奸', '迷奸', '调教',
    '私密视频', '裸照', '艳照', '上门服务', '小姐上门', '外围女', '色情直播', '看黄', '撸管',
    '自慰', '做爱', '性爱', 'SM调教', '未成年萝莉', '萝莉资源', '幼女', '色诱',
  ]
  const DRAIN_WORDS = [
    '加微信', '加vx', '加v信', '加v', 'vx号', '微信号', '加我微信', '加好友', '私聊我', '私信我',
    '扫码进群', '扫码加', '二维码', '公众号', '关注一下', '抖音号', '快手号', '小红书', '电报群',
    '飞机号', '进群领', '拉你进群', '拉我进群', '加群', '群号', 'qq群', '企鹅群', '私域', '引流',
    '免费领取', '领取福利', '扫码领取', '点击领取', '加qq', '加我qq', '威信', '私我', '加我v',
  ]
  const AD_WORDS = [
    '代刷', '代练', '刷单', '兼职日结', '日赚', '日入过万', '月入过万', '招代理', '代理加盟',
    '微商', '低价出售', '一手货源', '博会', '赌场', '下注', '娱乐城', '时时彩', '六合彩',
    '网赚', '兼职赚钱', '刷赞', '刷粉', '推广位', '广告位', '出售账号', '招学徒', '零门槛',
    '免费送', '限时特价', '秒杀', '内部渠道', '一手资源', '高仿', '代购', '刷流水',
    // 常见的机房/支付/灰产广告词（正常的数码讨论一般不会连着出现这些）
    '支付通道', '接口对接', '抗投诉', '大宽带', '高防', '机房', '包月', '招租',
    '收号', '卖号', '跑分', '套现', '日结', '招商', '加盟', '代充',
  ]
  const PHONE_PATTERN = /(?<!\d)1[3-9]\d{9}(?!\d)/

  // 外挂 / 破解 / 私服
  const CHEAT_WORDS = [
    '外挂', '开挂', '透视', '自瞄', '锁头', '辅助软件', '修改器', '破解版', '私服', '变态版',
    '内购破解', '无限金币', '无限钻石', '封号解封', '解封服务', '刷钻', '刷点券', '一键秒杀',
    '作弊器', '脚本外挂', '自动打怪', '飞天遁地',
  ]
  // 社工 / 人肉 / 查档
  const DOX_WORDS = [
    '社工', '人肉', '开盒', '查档', '查户籍', '户籍查询', '身份证号', '开房记录', '通话记录',
    '定位找人', '四件套', '银行卡四件套', '实名信息', '扒皮', '查个人信息', '查开房', '人肉搜索',
    '私家侦探', '手机定位', '基站定位', '户籍地址',
  ]

  /** 违规类型 → 通知文案里的说法 */
  const MODERATION_LABELS = {
    word: '违禁词', link: '违规链接', abuse: '违规脏话',
    sex: '色情内容', drain: '引流信息', ad: '广告',
    cheat: '外挂/作弊内容', dox: '社工/开盒内容',
  }

  /** 色情 / 引流 / 广告 / 外挂 / 社工检测，命中返回 { reason, word }。 */
  function findContentViolation(text, compact) {
    const groups = [
      ['sex', SEX_WORDS], ['drain', DRAIN_WORDS], ['ad', AD_WORDS],
      ['cheat', CHEAT_WORDS], ['dox', DOX_WORDS],
    ]
    for (const [reason, words] of groups) {
      const hit = words.find((word) => {
        const key = compact(word)
        return key.length > 0 && text.includes(key)
      })
      if (hit) return { reason, word: hit }
    }
    const phone = PHONE_PATTERN.exec(text)
    if (phone !== null) return { reason: 'drain', word: phone[0] }
    return null
  }

  // 违规链接：短链、IP 直链、灰产常用后缀，或链接里带「领取/中奖/免费/赌/色」这类字眼
  const SHORT_LINK_HOSTS = /^(?:t\.cn|url\.cn|dwz\.cn|suo\.im|bit\.ly|tinyurl\.com|rebrand\.ly|is\.gd|0x3\.me|x\.co)$/i
  const RISKY_LINK_WORDS = /(领取|中奖|免费|红包|返利|充值|开奖|贷款|博彩|赌场|色情|成人|裸聊|兼职|日赚|刷单)/i
  const RISKY_TLDS = /\.(?:tk|ml|ga|cf|gq|top|xyz|click|link|loan|bid|win|review|stream|download|racing|party|date|faith|trade|webcam|cricket|accountant|men|ren|wang|xin|shop|vip|club|online|site|icu|fun|host|press|space|website|hosting|work)$/i

  /** 找出消息里的「违规链接」，命中返回链接本身。普通链接不在这里管（那是 linkFilter 的事）。 */
  function findSuspiciousLink(plain) {
    const text = String(plain ?? '')
    const regex = new RegExp(LINK_PATTERN.source, 'gi')
    let match = regex.exec(text)
    while (match !== null) {
      const raw = String(match[0]).trim()
      const host = raw.replace(/^[a-z]+:\/\//i, '').split(/[/?#]/)[0].split(':')[0].replace(/^www\./i, '')
      const suspicious = SHORT_LINK_HOSTS.test(host)
        || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)
        || RISKY_TLDS.test(host)
        || RISKY_LINK_WORDS.test(raw)
      if (suspicious) return raw.slice(0, 120)
      match = regex.exec(text)
    }
    return ''
  }


  // 规则词库命中不了时，再让模型判断一次：广告/引流/色情这类没法靠词穷举
  const contentVerdictCache = new Map()

  /** 值不值得让模型看：太短、纯闲聊的直接跳过，省调用。 */
  function looksSuspicious(plain) {
    const value = String(plain ?? '').trim()
    if (value.length < 20) return false
    if (value.length >= 80) return true
    const digits = (value.match(/\d+/g) ?? []).length
    const latin = (value.match(/[A-Za-z]{2,}/g) ?? []).length
    const soft = /(元|块|月|天|年|万|折|价|费|优惠|套餐|包月|充值|提现|返利|代理|批发|客服|联系|扫码|加群|私聊|直连|带宽|服务器|节点|通道|接口|对接|支持|稳定|秒到|抗|高防|USDT|API|H5)/i.test(value)
    if (digits >= 2 && soft) return true
    if (latin >= 2 && (soft || digits >= 1)) return true
    return false
  }

  /** 模型判断违规内容，返回 { reason, word }；判为正常 / 调用失败都返回 null。 */
  async function classifyContentWithAi(plain) {
    if (liveConfig.contentFilterAi === false) return null
    const text = String(plain ?? '').trim().slice(0, 600)
    if (text.length === 0) return null
    if (contentVerdictCache.has(text)) return contentVerdictCache.get(text)
    const system = '你是 QQ 群聊的违规内容分类器，只输出一行 JSON，不要解释。'
    const prompt = [
      '判断下面这条 QQ 群消息是否属于违规：',
      'ad=广告/推广/售卖/招商/博彩/诈骗/拉客；drain=引导加好友/加群/私聊/扫码/留联系方式；porn=色情/招嫖/擦边；none=正常聊天。',
      '正常的技术讨论、闲聊、问价、吐槽都不算违规；只有明显在打广告、拉人、色情才判违规。',
      '只输出 {"type":"ad"} 这种 JSON。',
      `消息：<<<${text}>>>`,
    ].join('\n')
    let verdict = null
    let timer = null
    try {
      const answer = await Promise.race([
        generateText({ system, prompt, maxTokens: 30 }),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(''), 8000)
          timer.unref?.()
        }),
      ]).finally(() => clearTimeout(timer))
      const match = /"(ad|drain|porn|none)"/i.exec(String(answer ?? ''))
      const type = match ? match[1].toLowerCase() : 'none'
      const map = {
        ad: { reason: 'ad', word: '疑似广告' },
        drain: { reason: 'drain', word: '疑似引流' },
        porn: { reason: 'sex', word: '疑似色情' },
      }
      verdict = map[type] ?? null
    } catch (error) {
      logger.warn(`qq-free: 违规内容 AI 判断失败: ${error instanceof Error ? error.message : String(error)}`)
      verdict = null
    }
    if (contentVerdictCache.size > 400) contentVerdictCache.clear()
    contentVerdictCache.set(text, verdict)
    return verdict
  }

  /**
   * 官方事件里没有文字、但确实是合并转发/聊天记录的消息：用 OneBot 只读接口把里面**这一条**的文字展开。
   * 只认「同群 + 同一个 QQ 号 + 发送时间和这条消息对得上（±20 秒）+ 确实带合并转发段」的那条，
   * 绝不拿这个人上一条转发顶替，避免把普通消息误判成违规。
   */
  async function recoverForwardText(groupOpenid, memberOpenid, memberName, timestamp) {
    if (napcatClient.status().connected !== true) return ''
    const target = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)
    if (!target) return ''
    const groups = await napcatGroups()
    const groupId = await resolveNapcatGroupIdSmart(target, groups)
    if (groupId.length === 0) return ''
    const meta = await napcatMemberMeta(groupOpenid, memberOpenid, memberName).catch(() => null)
    const qq = String(meta?.qq ?? '').trim()
    if (!/^\d{5,}$/.test(qq)) return ''
    const expected = Date.parse(String(timestamp ?? ''))
    const expectedSeconds = Number.isFinite(expected) ? Math.floor(expected / 1000) : Math.floor(Date.now() / 1000)
    const history = await napcatClient.listMessageHistory(groupId, 50)
    const candidates = history
      .map((item) => ({ item, seconds: Number(item?.time) || 0 }))
      .filter((entry) => String(entry.item?.sender?.user_id ?? '') === qq)
      .filter((entry) => Math.abs(entry.seconds - expectedSeconds) <= 20)
      .filter((entry) => hasForwardSegment(entry.item))
      .sort((a, b) => Math.abs(a.seconds - expectedSeconds) - Math.abs(b.seconds - expectedSeconds))
    for (const candidate of candidates.slice(0, 2)) {
      const texts = await expandForwardText(candidate.item)
      if (texts.length > 0) return texts.join('\n')
    }
    return ''
  }

  /** 这条 OneBot 消息里有没有合并转发段（没有就不展开，免得把普通消息当转发）。 */
  function hasForwardSegment(message) {
    const segments = Array.isArray(message?.message) ? message.message : []
    if (segments.some((segment) => segment && (segment.type === 'forward' || segment.type === 'node'))) return true
    const raw = typeof message?.message === 'string' ? message.message : String(message?.raw_message ?? '')
    return /\[CQ:forward/.test(raw)
  }

  /** 把一条 OneBot 消息里的合并转发展开成纯文本。 */
  async function expandForwardText(message) {
    const segments = Array.isArray(message?.message) ? message.message : []
    const ids = segments
      .filter((segment) => segment && (segment.type === 'forward' || segment.type === 'node'))
      .map((segment) => String(segment.data?.id ?? segment.data?.message_id ?? ''))
      .filter((id) => id.length > 0)
    if (ids.length === 0) {
      const raw = typeof message?.message === 'string' ? message.message : String(message?.raw_message ?? '')
      const match = /\[CQ:forward[^\]]*id=([^,\]]+)/.exec(raw)
      if (match !== null) ids.push(match[1])
    }
    if (ids.length === 0) return []
    const lines = []
    for (const id of ids.slice(0, 2)) {
      const nodes = await napcatClient.getForwardMessage(id).catch(() => [])
      for (const node of (Array.isArray(nodes) ? nodes : [])) {
        for (const segment of (Array.isArray(node?.message) ? node.message : [])) {
          if (segment?.type === 'text' && typeof segment.data?.text === 'string') lines.push(segment.data.text)
        }
      }
    }
    return lines.filter((line) => line.trim().length > 0)
  }

  /** 官方撤回接口失败时，用 OneBot 兜底撤回：按「同群 + 同一 QQ 号 + 时间 ±20 秒 + 文本对得上」找到那条消息再删。 */
  async function recallViaNapCat(groupOpenid, memberOpenid, memberName, timestamp, contentText) {
    // 群没有开启「违禁词/自动撤回」能力时，绝不动别人的消息
    if (!featureEnabled(groupOpenid, 'moderation')
      && !featureEnabled(groupOpenid, 'linkFilter')
      && !featureEnabled(groupOpenid, 'abuseFilter')
      && !featureEnabled(groupOpenid, 'contentFilter')) return false
    if (napcatClient.status().connected !== true) return false
    const target = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)
    if (!target) return false
    const groups = await napcatGroups()
    const groupId = await resolveNapcatGroupIdSmart(target, groups)
    if (groupId.length === 0) return false
    const meta = await napcatMemberMeta(groupOpenid, memberOpenid, memberName).catch(() => null)
    const qq = String(meta?.qq ?? '').trim()
    if (!/^\d{5,}$/.test(qq)) return false
    const expected = Date.parse(String(timestamp ?? ''))
    const expectedSeconds = Number.isFinite(expected) ? Math.floor(expected / 1000) : Math.floor(Date.now() / 1000)
    const hint = String(contentText ?? '').replace(/\s+/g, '').slice(0, 40)
    const history = await napcatClient.listMessageHistory(groupId, 30)
    const candidates = history
      .map((item) => ({ item, seconds: Number(item?.time) || 0, text: oneBotText(item) }))
      .filter((entry) => String(entry.item?.sender?.user_id ?? '') === qq)
      .filter((entry) => Math.abs(entry.seconds - expectedSeconds) <= 20)
    if (candidates.length === 0) return false
    candidates.sort((a, b) => {
      const aMatch = hint.length > 0 && a.text.includes(hint.slice(0, 8)) ? 0 : 1
      const bMatch = hint.length > 0 && b.text.includes(hint.slice(0, 8)) ? 0 : 1
      if (aMatch !== bMatch) return aMatch - bMatch
      return Math.abs(a.seconds - expectedSeconds) - Math.abs(b.seconds - expectedSeconds)
    })
    const messageIdToDelete = candidates[0].item?.message_id
    if (messageIdToDelete === undefined || messageIdToDelete === null || String(messageIdToDelete).length === 0) return false
    await napcatClient.deleteMessage(messageIdToDelete)
    return true
  }

  /** 把一条 OneBot 消息的文本段拼起来（用于和官方事件内容比对）。 */
  function oneBotText(message) {
    const segments = Array.isArray(message?.message) ? message.message : []
    const parts = segments
      .filter((segment) => segment?.type === 'text' && typeof segment.data?.text === 'string')
      .map((segment) => String(segment.data.text))
    if (parts.length === 0) return String(message?.raw_message ?? '').replace(/\s+/g, '')
    return parts.join('').replace(/\s+/g, '')
  }

  async function handleGroupModeration({ groupOpenid, messageId, memberOpenid, memberName, memberRole, content, attachments, timestamp }) {
    if (memberRole === 'admin' || memberRole === 'owner') return null
    const rawContent = String(content ?? '')
    const preview = rawContent.slice(0, 120)
    const attachmentTypes = (Array.isArray(attachments) ? attachments : [])
      .map((item) => String(item?.content_type ?? item?.type ?? ''))
      .filter(Boolean)
    const remember = (result, extra = {}) => {
      const event = {
        at: new Date().toISOString(),
        groupOpenid,
        memberOpenid,
        memberRole,
        content: preview,
        attachmentTypes,
        result,
        ...extra,
      }
      state.lastModerationEvent = event
      // 保留最近 20 条，方便排查「表情包被误判」这类偶发问题
      state.moderationEvents = [event, ...(Array.isArray(state.moderationEvents) ? state.moderationEvents : [])].slice(0, 20)
      persistState()
    }
    // 匹配忽略空格、全角空格和零宽字符，避免「坏 词」这类插空格绕过；英文大小写/全角半角视为同一个
    const compact = (value) => String(value ?? '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\u200B-\u200D\uFEFF]+/g, '')
    // QQ 的 @、表情、图片、语音等都是 <...> 标签，里面还带 base64（字节里可能碰巧出现 cs/sb/88 之类），
    // 先整段去掉这些平台标记，只检测用户真正打的字。
    const stripMarkup = (value) => String(value ?? '')
      .replace(/<faceType=[^>]*>/gi, '')
      .replace(/<face\b[^>]*>/gi, '')
      .replace(/<emoji[^>]*>/gi, '')
      .replace(/<img[^>]*>/gi, '')
      .replace(/<voice[^>]*>/gi, '')
      .replace(/<file[^>]*>/gi, '')
      .replace(/<reply[^>]*>/gi, '')
      .replace(/<qqbot-at[^>]*>/gi, '')
      .replace(/<forward[^>]*>/gi, '')
      .replace(/<json[^>]*>/gi, '')
      .replace(/<ark[^>]*>/gi, '')
      .replace(/<markdown[^>]*>/gi, '')
      .replace(/<@[^>]*>/g, '')
    const cleanText = (value) => String(value ?? '')
      .replace(/\[(?:表情|动画表情|图片|语音|视频|文件|链接|红包|礼物|小程序|聊天记录|合并转发)\]/g, '')
      .replace(/\p{Extended_Pictographic}/gu, '')
      .replace(/[\uFE0F\u20E3]/g, '')
    const contentFilterOn = isGroupFeatureBlocked(groupOpenid, 'contentFilter') === false

    let plain = stripMarkup(rawContent)
    let textOnly = cleanText(plain)
    // 只有「确实是合并转发/聊天记录」的消息才去 OneBot 展开内容：普通表情/图片不探，
    // 免得把这个人上一条转发里的文字套到这条消息上。
    const anyAutoRecall = ['linkFilter', 'abuseFilter', 'contentFilter']
      .some((feature) => isGroupFeatureBlocked(groupOpenid, feature) === false)
    const looksForward = /<forward|合并转发|聊天记录/i.test(rawContent)
      || attachmentTypes.some((type) => /forward|record/i.test(type))
    let forwardDenied = false
    if (compact(textOnly).length === 0 && anyAutoRecall && looksForward && napcatClient.status().connected === true) {
      const recovered = await recoverForwardText(groupOpenid, memberOpenid, memberName, timestamp).catch(() => '')
      if (recovered.length > 0) {
        plain = recovered
        textOnly = cleanText(recovered)
      } else {
        forwardDenied = true
      }
    }
    // 表情包 / 纯表情消息不参与检测：去掉表情占位与 emoji 后没有文字就跳过
    if (compact(textOnly).length === 0) {
      if (forwardDenied) remember('forward-unmatched')
      else remember(attachmentTypes.length > 0 ? 'skipped-image' : 'skipped-emoji')
      return null
    }
    const text = compact(plain)

    // 1) 违禁词：管理员自己配的词，受「违禁词」开关和群名单控制
    // 只认群功能开关（全局名单由 reconcileFeatureConfig 派生）
    const wordsEnabled = featureEnabled(groupOpenid, 'moderation')
    const rawWords = wordsEnabled
      ? (Array.isArray(liveConfig.bannedWords) ? liveConfig.bannedWords : [])
        .map((word) => ({ raw: String(word).trim(), key: compact(word) }))
        .filter((item) => item.raw.length > 0 && item.key.length > 0)
      : []
    const wordHit = rawWords.find((item) => text.includes(item.key))

    // 2) 自动撤回链接（每个群独立开关；分群网页打开需要申请，关闭立即生效）
    let linkHit = ''
    if (isGroupFeatureBlocked(groupOpenid, 'linkFilter') === false) {
      const match = LINK_PATTERN.exec(plain)
      if (match !== null) linkHit = String(match[0]).trim().slice(0, 120)
    }

    // 3) 自动撤回脏话/侮辱（每个群独立开关，规则同上）
    let abuseHit = ''
    if (isGroupFeatureBlocked(groupOpenid, 'abuseFilter') === false) {
      const hit = ABUSE_WORDS.map((word) => ({ raw: word, key: compact(word) }))
        .find((item) => item.key.length > 0 && text.includes(item.key))
      if (hit) abuseHit = hit.raw
    }

    // 4) 自动撤回违规内容：色情 / 引流 / 广告 / 外挂 / 社工 / 违规链接（每个群独立开关）
    let contentHit = null
    if (contentFilterOn) {
      contentHit = findContentViolation(text, compact)
      // 违规链接（短链 / IP 直链 / 灰产后缀 / 链接里带「领取中奖免费」等）：普通链接归「自动撤回链接」
      if (contentHit === null) {
        const riskyLink = findSuspiciousLink(plain)
        if (riskyLink.length > 0) contentHit = { reason: 'link', word: riskyLink }
      }
      // 词库没命中时再用模型判断一次：广告/引流/色情很难靠词穷举
      if (contentHit === null && looksSuspicious(plain)) {
        contentHit = await classifyContentWithAi(plain)
      }
    }

    const hits = []
    if (wordHit !== undefined) hits.push({ reason: 'word', word: wordHit.raw })
    if (linkHit.length > 0) hits.push({ reason: 'link', word: linkHit })
    if (abuseHit.length > 0) hits.push({ reason: 'abuse', word: abuseHit })
    if (contentHit !== null) hits.push(contentHit)
    if (hits.length === 0) {
      remember('no-hit')
      return null
    }
    const first = hits[0]
    remember('hit', { reason: first.reason, word: first.word })
    return enforceModeration({ groupOpenid, messageId, memberOpenid, memberName, reason: first.reason, hitText: first.word, timestamp, contentText: text })
  }

  /** 撤回 + 提示 + 记一次违规：惩罚规则和违禁词完全一样（几次禁言、几次踢出）。 */
  async function enforceModeration({ groupOpenid, messageId, memberOpenid, memberName, reason, hitText, timestamp, contentText }) {
    const label = MODERATION_LABELS[reason] || '违禁词'
    const key = `${groupOpenid}:${memberOpenid}`
    const previous = state.strikes[key]
    const count = (Number(previous?.count) || 0) + 1
    state.strikes[key] = {
      count,
      name: memberName || memberOpenid,
      memberOpenid,
      groupOpenid,
      lastAt: new Date().toISOString(),
      lastWord: hitText,
      lastReason: label,
    }
    persistState()

    const groupPath = `/v2/groups/${encodeURIComponent(groupOpenid)}`
    try {
      await groupApi('DELETE', `${groupPath}/messages/${encodeURIComponent(messageId)}`)
    } catch (error) {
      logger.warn(`qq-free: 官方撤回失败（${error instanceof Error ? error.message : String(error)}），改用 NapCat 兜底`)
      const recalled = await recallViaNapCat(groupOpenid, memberOpenid, memberName, timestamp, contentText).catch(() => false)
      if (!recalled) logger.warn('qq-free: NapCat 兜底撤回也没成功')
    }

    const name = memberName || memberOpenid
    const muteAfter = Math.max(0, Math.min(100, Math.round(Number(liveConfig.moderationMuteAfter) || 0)))
    const kickAfter = Math.max(0, Math.min(100, Math.round(Number(liveConfig.moderationKickAfter) || 0)))
    const shouldKick = kickAfter > 0 && count >= kickAfter
    const shouldMute = !shouldKick && muteAfter > 0 && count >= muteAfter
    const hintParts = []
    if (!shouldKick && muteAfter > 0 && count < muteAfter) hintParts.push(`再 ${muteAfter - count} 次禁言`)
    if (!shouldKick && kickAfter > 0 && count < kickAfter) hintParts.push(`再 ${kickAfter - count} 次移出群聊`)
    const hint = hintParts.length > 0 ? `，${hintParts.join('、')}` : ''
    let reply = ''
    try {
      if (shouldKick) {
        await groupApi('POST', `${groupPath}/batch_remove_members`, { member_openids: [memberOpenid] })
        reply = `⚠️ ${name} 的消息含${label}，已撤回并移出群聊（第 ${count} 次）。`
        delete state.strikes[key]
      } else if (shouldMute) {
        const minutes = Math.max(1, Math.min(43200, Number(liveConfig.moderationMuteMinutes) || 10))
        const member = {
          op: 'add',
          member_openid: memberOpenid,
          mute_expire_at: new Date(Date.now() + minutes * 60_000).toISOString(),
        }
        try {
          await groupApi('POST', `${groupPath}/restrict_chat_setting`, { members: [member] })
        } catch {
          await groupApi('POST', `${groupPath}/restrict_chat_setting`, { members: [{ ...member, op: 'update' }] })
        }
        reply = `⚠️ ${name} 的消息含${label}，已撤回并禁言 ${minutes} 分钟（第 ${count} 次）。`
      } else {
        reply = `⚠️ ${name} 的消息含${label}，已撤回（第 ${count} 次${hint}）。`
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      reply = `⚠️ ${name} 的消息含${label}，已撤回；后续处理失败：${message}`
    }
    persistState()
    appendLog({
      at: new Date().toISOString(),
      scope: 'group',
      openid: groupOpenid,
      name: label,
      text: `${name} 第 ${count} 次命中${label}「${hitText}」`,
      ok: true,
      kind: 'moderation',
    })
    return { handled: true, reply, count }
  }

  function isMemberBlocked(groupOpenid, memberOpenid) {
    return state.blockedMembers.some((item) => item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid)
  }

  function isMentionBlocked(groupOpenid, mentions) {
    if (!Array.isArray(mentions) || mentions.length === 0) return false
    return mentions.some((mention) => {
      if (!mention || mention.is_you === true) return false
      const openid = String(mention.member_openid ?? '')
      return openid.length > 0 && state.blockedMentions.some((item) => item.groupOpenid === groupOpenid && item.memberOpenid === openid)
    })
  }

  // 群功能开关：新进群默认全部关闭；「获取信息 / 群管理」是常开能力，不在这个列表里（后台也不显示）。
  // 群管理 = 群信息、禁言、解禁、踢人、代管、引用撤回消息等，机器人进任何群都默认可用。
  const GROUP_FEATURES = ['chat', 'auto', 'welcome', 'joinNotice', 'joinRequest', 'joinVerify', 'fortune', 'checkin', 'moderation', 'linkFilter', 'abuseFilter', 'contentFilter', 'recall']

  function getGroupBlock(groupOpenid) {
    return state.groupBlocks.find((item) => item.groupOpenid === groupOpenid) ?? null
  }

  /**
   * 功能是否对某个群生效——**唯一判定入口**。
   *
   * 以前「群功能开关(groupBlocks)」和「全局名单(fortuneGroups 等)」两套并行，
   * 语义还相反（welcome 名单为空=全部群，moderation 名单为空=没有群），
   * 于是常出现「后台看着开了、实际不生效」。现在统一为：
   *   1. 群功能开关是唯一真相（all=true 或 features 里有该功能 = 关闭）
   *   2. 全局 flag 只作为「功能总开关」，reconcile 会按群开关自动置为 true
   *   3. 全局名单不再参与判断，只由 reconcile 派生维护，供界面展示
   */
  // 全局 flag 键（功能总开关）：群管理卡片上有全局开关的功能
  const FEATURE_FLAG_KEYS = {
    welcome: 'welcomeEnabled',
    joinNotice: 'joinNoticeEnabled',
    joinVerify: 'joinVerifyEnabled',
    fortune: 'fortuneEnabled',
    moderation: 'moderationEnabled',
  }
  // 全局名单键（派生数据，只用于界面展示；null = 这个功能没有按群名单）
  const FEATURE_GROUP_KEYS = {
    welcome: 'welcomeGroups',
    joinNotice: null,
    joinVerify: 'joinVerifyGroups',
    fortune: 'fortuneGroups',
    moderation: 'moderationGroups',
  }
  // 常开能力：不在「群功能开关」里显示，也不受任何群开关/全部屏蔽影响。
  // info = 获取信息；commands = 群管理（群信息 / 禁言 / 解禁 / 踢人 / 代管 / 引用撤回）。
  const ALWAYS_ON_FEATURES = new Set(['info', 'commands'])
  /**
   * 功能是否对某个群生效——**唯一判定入口**。
   *
   * 历史坑：以前用的是「黑名单」模型（block.features 里没列出 = 开启），
   * 于是每加一个新功能、或全局类功能（如违禁词），所有老群都会自动变成「已开启」，
   * 出现「我明明没开，怎么有效果」。现在改为**白名单**：
   *   block.enabled = 显式开启的功能列表，不在列表里就是关闭。
   */
  function featureEnabled(groupOpenid, feature) {
    if (ALWAYS_ON_FEATURES.has(feature)) return true
    const block = getGroupBlock(groupOpenid)
    if (block === null) return false
    if (block.all === true) return false
    if (Array.isArray(block.enabled)) return block.enabled.includes(feature)
    // 还没有 enabled 字段（迁移前）：按黑名单保守判定，并把结果算作关闭优先
    return Array.isArray(block.features) ? !block.features.includes(feature) : false
  }


  /**
   * 把「群功能开关」（唯一真相）→ 全局 flag / 全局名单 对齐。
   * 启动时跑一次、每次保存群开关后跑一次，杜绝「群功能开了、群管理里看不到」的两边不一致。
   */
  function reconcileFeatureConfig({ persist = true } = {}) {
    // 机器人已不在的群（notMember）后台不显示，也不参与全局开关/名单推导
    const groups = state.targets
      .filter((item) => item.scope === 'group' && item.notMember !== true)
      .map((item) => item.openid)
    // 还没有任何群时不做推导：否则会把默认打开的全局开关（入群欢迎/申请通知/运势/违禁词）清零，
    // 后面新群进来时「按默认值初始化」的那一步就会拿到错误的基线。
    if (groups.length === 0) return { changed: false, patch: {} }
    const patch = {}
    let changed = false
    for (const [feature, flagKey] of Object.entries(FEATURE_FLAG_KEYS)) {
      const listKey = FEATURE_GROUP_KEYS[feature]
      const enabledInGroups = groups.filter((openid) => featureEnabled(openid, feature))
      if (typeof listKey === 'string') {
        const current = Array.isArray(liveConfig[listKey]) ? liveConfig[listKey] : []
        // 名单 = 实际开启的群（保持已有顺序，去掉不该有的，补上缺的）
        const next = current.filter((openid) => enabledInGroups.includes(openid))
        for (const openid of enabledInGroups) if (!next.includes(openid)) next.push(openid)
        if (next.length !== current.length || next.some((openid, index) => openid !== current[index])) {
          patch[listKey] = next
          changed = true
        }
      }
      // flag 按绝对状态写：有群开启就 true，一个群都没开就 false
      // （以前只「点亮」不「熄灭」，群全关后全局仍显示开，群管理那边就对不上了）
      const hasAny = enabledInGroups.length > 0
      if (Boolean(liveConfig[flagKey]) !== hasAny) {
        patch[flagKey] = hasAny
        changed = true
      }
    }
    if (changed) {
      saveConfigPatch(patch)
      logger.info('qq-free: 已按群功能开关对齐全局设置' + Object.keys(patch).join('、'))
    } else if (persist) {
      persistState()
    }
    return { changed, patch }
  }

  function isGroupAllBlocked(groupOpenid) {
    const block = getGroupBlock(groupOpenid)
    if (block === null) return false
    if (block.all === true) return true
    // 逐个功能都关掉，也等于「没开启任何功能」
    const blocked = new Set(Array.isArray(block.features) ? block.features : [])
    return GROUP_FEATURES.every((feature) => blocked.has(feature))
  }

  function isGroupFeatureBlocked(groupOpenid, feature) {
    // 「获取信息」「群管理」是常开能力：新群也默认开启，任何配置都不能关闭，后台也不显示。
    if (ALWAYS_ON_FEATURES.has(feature)) return false
    const block = getGroupBlock(groupOpenid)
    if (block !== null) {
      if (block.all === true) return true
      if (Array.isArray(block.features) && block.features.includes(feature)) return true
    }
    return state.featureBlocks.some((item) => item.groupOpenid === groupOpenid && item.feature === feature)
  }

  function handleFeatureBlocks(body) {
    const action = String(body.action ?? 'list')
    if (action === 'add') {
      const groupOpenid = assertGroupOpenid(body.groupOpenid)
      const feature = String(body.feature ?? '')
      if (!GROUP_FEATURES.includes(feature)) throw new Error('未知功能')
      if (!state.featureBlocks.some((item) => item.groupOpenid === groupOpenid && item.feature === feature)) {
        state.featureBlocks.push({ groupOpenid, feature, addedAt: new Date().toISOString() })
        persistState()
      }
      return { saved: true }
    }
    if (action === 'remove') {
      const groupOpenid = String(body.groupOpenid ?? '')
      const feature = String(body.feature ?? '')
      state.featureBlocks = state.featureBlocks.filter((item) => item.groupOpenid !== groupOpenid || item.feature !== feature)
      persistState()
      return { removed: true }
    }
    return { list: state.featureBlocks, features: GROUP_FEATURES }
  }

  /** 某个群的「已开启功能」白名单（优先 enabled；没有就按旧屏蔽列表推）。 */
  function blockEnabledList(block) {
    if (block === null) return []
    if (block.all === true) return []
    if (Array.isArray(block.enabled)) return GROUP_FEATURES.filter((item) => block.enabled.includes(item))
    const blocked = new Set(Array.isArray(block.features) ? block.features : [])
    return GROUP_FEATURES.filter((item) => !blocked.has(item))
  }

  /** 把「已开启功能」写进 block：enabled 是唯一真相，features 只是旧字段镜像。 */
  function writeBlockEnabled(block, enabled) {
    const list = GROUP_FEATURES.filter((item) => enabled.includes(item))
    block.all = false
    block.enabled = list
    block.features = GROUP_FEATURES.filter((item) => !list.includes(item))
    block.updatedAt = new Date().toISOString()
  }

  function groupFeatureSummary(groupOpenid) {
    // 界面显示必须和 featureEnabled 完全一致，否则「面板显示开着、实际没生效」
    const enabled = GROUP_FEATURES.filter((feature) => featureEnabled(groupOpenid, feature))
    const block = getGroupBlock(groupOpenid)
    return {
      groupOpenid,
      enabled,
      blockedAll: block !== null && block.all === true,
      defaultBlocked: block === null || block?.defaultBlocked === true,
    }
  }
  /** 某个群当前「已开启」的功能列表（groupBlocks 里存的是被屏蔽的功能）。 */
  function enabledFeaturesOfGroup(groupOpenid) {
    const block = getGroupBlock(groupOpenid)
    if (block !== null && block.all === true) return []
    const blocked = new Set(block !== null && Array.isArray(block.features) ? block.features : [])
    return GROUP_FEATURES.filter((feature) => !blocked.has(feature))
  }

  /** 只改某个功能的开关（走统一的保存入口，保证各种联动一起生效）。 */
  function setGroupBlockFeatureEnabled(groupOpenid, feature, enabled) {
    if (!GROUP_FEATURES.includes(feature)) return
    const block = getGroupBlock(groupOpenid)
    const all = block !== null && block.all === true
    const blocked = new Set(all ? GROUP_FEATURES : (block !== null && Array.isArray(block.features) ? block.features : []))
    if (enabled === true) blocked.delete(feature)
    else blocked.add(feature)
    const features = GROUP_FEATURES.filter((item) => blocked.has(item))
    handleGroupBlocks({ action: 'save', groupOpenid, all: false, features })
  }

  /**
   * 保存「群功能开关」后的联动副作用。全局 flag / 名单由 reconcileFeatureConfig 统一派生，
   * 这里只做「关了要清数据 / 开了要补默认值」这类动作，避免两套逻辑各写一遍再打架。
   */
  function syncFeatureSideConfig(groupOpenid, enabled) {
    const list = Array.isArray(enabled) ? enabled : []
    const has = (feature) => list.includes(feature)

    // 人机验证关掉：清掉这个群的待验证成员
    if (!has('joinVerify')) {
      for (const entry of [...state.joinVerifications].filter((item) => item.groupOpenid === groupOpenid)) {
        clearVerification(entry)
      }
    }

    // 入群欢迎打开：清掉该群遗留的「单独关闭」设置，并确保欢迎文案不为空
    if (has('welcome')) {
      const welcome = getGroupWelcome(groupOpenid)
      if (welcome.enabled !== true && state.groupWelcomes[groupOpenid] !== undefined) {
        delete state.groupWelcomes[groupOpenid]
      }
      if (String(liveConfig.welcomeText ?? '').trim().length === 0) {
        // 欢迎文案为空时用默认文案，避免「开了功能但什么都不发」
        saveConfigPatch({ welcomeText: DEFAULT_CONFIG.welcomeText })
      }
    }

    // 入群申请处理被关掉时不再清空待处理申请：未处理的记录要保留，管理员仍可手动处理/重发
    persistState()
  }

  /**
   * 群管理里的「全局设置」（入群欢迎 / 人机验证 / 今日运势 / 违禁词）改动后，
   * 把**这次改到的功能**按绝对状态写进每个群的「群功能开关」。
   *
   * 两个关键点：
   *   1. 写的是 enabled 白名单（唯一真相），不是旧的 features 镜像——老代码只改 features，
   *      而 featureEnabled() 优先读 enabled，于是「群管理里改了，群功能没变、实际也不生效」。
   *   2. 只处理本次真正改动的功能：保存别的设置时不会把用户手动配好的群开关冲掉。
   */
  function syncFeatureBlocksFromGlobalConfig(touched = []) {
    const features = (Array.isArray(touched) ? touched : [])
      .filter((item) => Object.prototype.hasOwnProperty.call(FEATURE_FLAG_KEYS, item))
    if (features.length === 0) return { changed: false }
    const groups = state.targets.filter((target) => target.scope === 'group').map((target) => target.openid)
    const globalShouldOn = (feature, openid) => {
      const flag = liveConfig[FEATURE_FLAG_KEYS[feature]] === true
      const listKey = FEATURE_GROUP_KEYS[feature]
      if (typeof listKey !== 'string') return flag
      const list = Array.isArray(liveConfig[listKey]) ? liveConfig[listKey] : []
      // 名单为空 = 全部群（统一语义）
      return flag && (list.length === 0 || list.includes(openid))
    }
    let changed = false
    for (const openid of groups) {
      const block = getGroupBlock(openid)
      if (block === null) {
        // 没有 block 记录的群：按老行为初始化——四个全局功能按「群管理」里的设置来，
        // 其它功能默认开启（和 isGroupFeatureBlocked 对无记录返回 false 一致）。
        // 初始化结果和「全部开启」一样就不建记录，避免悄悄改变它的行为。
        const init = GROUP_FEATURES.filter((feature) => (
          Object.prototype.hasOwnProperty.call(FEATURE_FLAG_KEYS, feature)
            ? globalShouldOn(feature, openid)
            : true
        ))
        if (init.length === GROUP_FEATURES.length) continue
        state.groupBlocks.push({
          groupOpenid: openid,
          all: false,
          enabled: init,
          features: GROUP_FEATURES.filter((item) => !init.includes(item)),
          updatedAt: new Date().toISOString(),
        })
        changed = true
        continue
      }
      const current = blockEnabledList(block)
      const next = new Set(current)
      for (const feature of features) {
        if (globalShouldOn(feature, openid)) next.add(feature)
        else next.delete(feature)
      }
      const nextList = GROUP_FEATURES.filter((item) => next.has(item))
      const same = block.all !== true && Array.isArray(block.enabled)
        && block.enabled.length === nextList.length && nextList.every((item) => block.enabled.includes(item))
      if (same) continue
      // 全部屏蔽的群也按「最后操作生效」：这边明确打开了功能就解除全部屏蔽
      writeBlockEnabled(block, nextList)
      changed = true
    }
    if (features.includes('joinVerify')) {
      for (const openid of groups) {
        if (featureEnabled(openid, 'joinVerify')) continue
        for (const entry of [...state.joinVerifications].filter((item) => item.groupOpenid === openid)) {
          clearVerification(entry)
        }
      }
    }
    if (changed) {
      persistState()
      logger.info(`qq-free: 群管理全局设置已写进各群功能开关（${features.join('、')}）`)
    }
    return { changed }
  }

  function handleGroupBlocks(body) {
    const action = String(body.action ?? 'list')
    if (action === 'save') {
      const groupOpenid = assertGroupOpenid(body.groupOpenid)
      // enabled：[要开启的功能]；兼容旧的 all/features：[要屏蔽的功能]
      const usingEnabled = Array.isArray(body.enabled)
      const enabled = usingEnabled
        ? [...new Set(body.enabled.map((item) => String(item)))].filter((item) => GROUP_FEATURES.includes(item))
        : []
      const all = usingEnabled ? false : body.all === true
      const features = usingEnabled
        ? GROUP_FEATURES.filter((item) => !enabled.includes(item))
        : (Array.isArray(body.features)
          ? [...new Set(body.features.map((item) => String(item)))].filter((item) => GROUP_FEATURES.includes(item))
          : [])
      const enabledList = all ? [] : GROUP_FEATURES.filter((item) => !features.includes(item))
      const existing = getGroupBlock(groupOpenid)
      if (existing) {
        existing.all = all
        existing.features = features
        existing.enabled = enabledList
        existing.updatedAt = new Date().toISOString()
      } else {
        state.groupBlocks.push({ groupOpenid, all, features, enabled: enabledList, updatedAt: new Date().toISOString() })
      }
      // 旧的「功能屏蔽名单」与群功能开关重复：按群设置时一并清掉，避免两套设置打架。
      state.featureBlocks = state.featureBlocks.filter((item) => item.groupOpenid !== groupOpenid)
      if (features.includes('joinVerify')) {
        for (const entry of [...state.joinVerifications].filter((item) => item.groupOpenid === groupOpenid)) {
          clearVerification(entry)
        }
      }
      // 关闭「入群申请处理」只停止后续自动审批，不再自动清掉未处理的入群申请记录
      // （未处理记录要保留，管理员仍可点旧通知按钮或用「入群待处理」重新发出来处理）
      persistState()
      // 群功能开关是唯一真相：保存后统一把「全局 flag / 全局名单」按各群实际开关重算，
      // 这样群管理那边（入群欢迎 / 人机验证 / 今日运势 / 违禁词的生效群）立刻同步。
      const finalEnabled = all ? [] : GROUP_FEATURES.filter((item) => !features.includes(item))
      syncFeatureSideConfig(groupOpenid, finalEnabled)
      reconcileFeatureConfig()
      return { saved: true, groupOpenid, all, features, enabled: finalEnabled }
    }
    if (action === 'remove') {
      const groupOpenid = String(body.groupOpenid ?? '')
      const before = state.groupBlocks.length
      state.groupBlocks = state.groupBlocks.filter((item) => item.groupOpenid !== groupOpenid)
      if (state.groupBlocks.length === before) throw new Error('没有找到这个群的屏蔽设置')
      persistState()
      return { removed: true }
    }
    return { list: state.groupBlocks, features: GROUP_FEATURES }
  }

  async function handleMemberInfo(data) {
    const groupOpenid = String(data.group_openid ?? data.group_id ?? '')
    const text = String(data.content ?? '')
      .replace(/<qqbot-at-user\b[^>]*\/?>/gi, '')
      .replace(/<qqbot-at-everyone\b[^>]*\/?>/gi, '')
      .replace(/<@!?[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[/／]\s*/, '')
    if (!/^获取信息$/.test(text)) return null
    const role = String(data.author?.member_role ?? '')
    const askerOpenid = String(data.author?.member_openid ?? '')
    if (role !== 'admin' && role !== 'owner' && !isOwnerMember(askerOpenid)) {
      return '只有群主、管理员或主人可以获取成员信息。'
    }
    const mentions = Array.isArray(data.mentions) ? data.mentions : []
    const target = mentions.find((mention) => mention && mention.is_you !== true && mention.member_openid)
    if (!target) return null
    const memberOpenid = String(target.member_openid)
    const record = state.members.find((item) => item.groupOpenid === groupOpenid && item.openid === memberOpenid)
    let joinedAt = ''
    let username = String(target.username ?? record?.name ?? '')
    try {
      const info = await groupApi('GET', `/v2/groups/${encodeURIComponent(groupOpenid)}/members/${encodeURIComponent(memberOpenid)}`)
      username = String(info?.username ?? username)
      joinedAt = String(info?.joined_at ?? '')
    } catch {
      // 群成员详情接口目前是内邀能力，拿不到就用本地记录
    }
    if (joinedAt.length === 0) joinedAt = String(state.memberJoins[`${groupOpenid}:${memberOpenid}`] ?? '')
    // QQ号 / QQ群等级：官方接口拿不到，用 OneBot 只读同步结果补
    const meta = await napcatMemberMeta(groupOpenid, memberOpenid, username).catch(() => null)
    let metaQq = String(meta?.qq ?? record?.qq ?? '').trim()
    let metaLevel = meta?.level ?? record?.level
    let metaQqLevel = meta?.qqLevel ?? record?.qqLevel
    const qq = metaQq
    // 入群时间 / QQ 资料卡等级：官方接口不开放，用 OneBot 的群成员资料补（资料卡上就有）
    if (qq.length > 0 && (joinedAt.length === 0 || !qqLevelKnown(metaQqLevel))) {
      try {
        const groups = await napcatGroups()
        const groupTarget = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)
        const groupId = groupTarget ? await resolveNapcatGroupIdSmart(groupTarget, groups) : ''
        if (groupId.length > 0) {
          const detail = await napcatClient.getMemberInfo(groupId, qq)
          const joinTime = Number(detail?.join_time)
          if (joinedAt.length === 0 && Number.isFinite(joinTime) && joinTime > 0) {
            joinedAt = new Date(joinTime * 1000).toISOString()
          }
          const levelValue2 = Number(detail?.qq_level)
          if (Number.isFinite(levelValue2) && levelValue2 >= 0) metaQqLevel = levelValue2
        }
      } catch {
        // 取不到就保持未知
      }
    }
    const levelValue = Number(metaLevel)
    const qqLevel = formatQqLevel(metaQqLevel)
    const groupLevel = Number.isFinite(levelValue) ? `Lv ${levelValue}` : '未知'
    const lines = [
      `📋 ${memberDisplayName(username, memberOpenid)} 的信息`,
      `openid：${memberOpenid}`,
      `QQ号：${qq.length > 0 ? qq : '未知（官方接口不提供 openid 映射，可用 NapCat 同步）'}`,
      `QQ等级：${qqLevel}`,
      `本群等级：${groupLevel}`,
      `入群时间：${joinedAt ? formatJoinTime(joinedAt) : '未知'}`,
    ]
    const note = operatorNote(data, memberOpenid)
    if (note.length > 0) lines.push(note)
    // 头像：优先用 OneBot 同步到的 QQ 号（OneBot 没有头像接口，用 QQ 头像直链）；
    // 没有 QQ 号时退回官方用户信息接口；都拿不到就只发文字。
    const avatar = avatarFromQq(qq) || await fetchUserAvatar(memberOpenid)
    return { text: lines.join('\n'), avatar }
  }

  function handleBlocklist(body) {
    const action = String(body.action ?? 'list')
    if (action === 'add' || action === 'add-mention') {
      const target = action === 'add-mention' ? state.blockedMentions : state.blockedMembers
      const groupOpenid = assertGroupOpenid(body.groupOpenid)
      const memberOpenid = assertMemberOpenid(body.memberOpenid)
      const name = String(body.name ?? '').trim().slice(0, 60)
      const existing = target.find((item) => item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid)
      if (existing) {
        existing.name = name || existing.name
      } else {
        target.push({ groupOpenid, memberOpenid, name, addedAt: new Date().toISOString() })
      }
      if (target.length > 500) target.splice(0, target.length - 500)
      persistState()
      return { added: true }
    }
    if (action === 'remove' || action === 'remove-mention') {
      const target = action === 'remove-mention' ? state.blockedMentions : state.blockedMembers
      const groupOpenid = String(body.groupOpenid ?? '')
      const memberOpenid = String(body.memberOpenid ?? '')
      const before = target.length
      const filtered = target.filter((item) => !(item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid))
      if (filtered.length === before) throw new Error('没有找到这条屏蔽记录')
      if (action === 'remove-mention') state.blockedMentions = filtered
      else state.blockedMembers = filtered
      persistState()
      return { removed: true }
    }
    return { list: state.blockedMembers, mentions: state.blockedMentions }
  }

  function announcementSlot(entry, now) {
    if (entry.enabled === false) return ''
    const time = String(entry.time ?? '')
    if (!/^\d{2}:\d{2}$/.test(time)) return ''
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    if (time !== hhmm) return ''
    const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    if (String(entry.date ?? '').length > 0 && String(entry.date) !== dateKey) return ''
    const slot = `${dateKey} ${hhmm}`
    if (entry.lastSlot === slot) return ''
    return slot
  }

  let announcementBusy = false

  async function runAnnouncements(forceId = '') {
    if (announcementBusy) return { skipped: true }
    announcementBusy = true
    const now = new Date()
    const results = []
    try {
      for (const entry of state.announcements) {
        const slot = forceId === entry.id ? `manual-${Date.now()}` : announcementSlot(entry, now)
        if (slot.length === 0) continue
        entry.lastSlot = slot
        entry.lastAt = now.toISOString()
        persistState()
        for (const groupOpenid of Array.isArray(entry.groupOpenids) ? entry.groupOpenids : []) {
          // 群管理是常开能力：定时公告不再需要「群管理命令」开关，只看该群是否被全部屏蔽
          if (isGroupAllBlocked(groupOpenid)) {
            results.push({ groupOpenid, ok: false, error: '该群屏蔽了所有功能' })
            continue
          }
          const saved = findTarget(groupOpenid) ?? null
          const target = { scope: 'group', openid: groupOpenid, name: saved?.name ?? '' }
          try {
            await sendText(target, entry.text, { kind: 'announcement', everyone: true, ignoreDailyLimit: true })
            if (String(entry.imagePath ?? '').length > 0 && existsSync(entry.imagePath)) {
              await sendMedia(target, { type: 1, path: entry.imagePath, ignoreDailyLimit: true })
            }
            results.push({ groupOpenid, ok: true })
            appendLog({
              at: new Date().toISOString(),
              scope: 'group',
              openid: groupOpenid,
              name: saved?.name || '群公告',
              text: entry.text,
              ok: true,
              kind: 'announcement',
            })
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            results.push({ groupOpenid, ok: false, error: message })
            appendLog({
              at: new Date().toISOString(),
              scope: 'group',
              openid: groupOpenid,
              name: saved?.name || '群公告',
              text: entry.text,
              ok: false,
              error: message,
              kind: 'announcement',
            })
          }
        }
      }
    } finally {
      announcementBusy = false
    }
    return { results }
  }

  function handleAnnouncements(body) {
    const action = String(body.action ?? 'list')
    if (action === 'save') {
      const id = typeof body.id === 'string' && body.id.length > 0 ? body.id : `ann-${Date.now().toString(36)}`
      const time = String(body.time ?? '').trim()
      if (!/^\d{2}:\d{2}$/.test(time)) throw new Error('时间格式应为 HH:MM')
      const date = String(body.date ?? '').trim()
      if (date.length > 0 && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('日期格式应为 YYYY-MM-DD')
      const text = String(body.text ?? '').trim()
      if (text.length === 0) throw new Error('公告内容不能为空')
      const groups = Array.isArray(body.groupOpenids)
        ? [...new Set(body.groupOpenids.map((item) => String(item).trim()).filter(Boolean))]
        : []
      if (groups.length === 0) throw new Error('至少选一个群')
      const entry = state.announcements.find((item) => item.id === id) ?? {
        id,
        createdAt: new Date().toISOString(),
      }
      entry.name = String(body.name ?? '').trim().slice(0, 60) || '群公告'
      entry.time = time
      entry.date = date
      entry.groupOpenids = groups
      entry.text = text.slice(0, 2000)
      entry.enabled = body.enabled !== false
      entry.imagePath = entry.imagePath ?? ''
      if (typeof body.imageData === 'string' && body.imageData.includes('base64,')) {
        const base64 = body.imageData.split('base64,').pop()
        const buffer = Buffer.from(base64, 'base64')
        if (buffer.length > 5 * 1024 * 1024) throw new Error('图片超过 5MB')
        const dir = join(DATA_DIR, 'announcements')
        mkdirSync(dir, { recursive: true })
        const ext = /\.(png|jpe?g|gif|webp)$/i.exec(String(body.imageName ?? ''))?.[1] ?? 'png'
        const file = join(dir, `${id}.${ext}`)
        writeFileSync(file, buffer)
        entry.imagePath = file
      }
      if (body.clearImage === true) entry.imagePath = ''
      if (!state.announcements.includes(entry)) state.announcements.push(entry)
      persistState()
      return { entry }
    }
    if (action === 'remove') {
      const id = String(body.id ?? '')
      state.announcements = state.announcements.filter((item) => item.id !== id)
      persistState()
      return { removed: true }
    }
    if (action === 'run') {
      return runAnnouncements(String(body.id ?? ''))
    }
    return { list: state.announcements }
  }

  /**
   * 分群网页公告：面板 / 主网页发布，分群网页打开时展示。
   * mode=once 表示每个访客看过并点「知道了」后本设备不再显示（存 localStorage），
   * mode=always 表示直到删除/停用前每次打开都显示。
   */
  function handlePageAnnouncements(body) {
    const action = String(body.action ?? 'list')
    if (action === 'add') {
      const text = String(body.text ?? '').trim()
      if (text.length === 0) throw new Error('公告内容不能为空')
      const groups = Array.isArray(body.groups)
        ? [...new Set(body.groups.map((item) => String(item).trim()).filter(Boolean))].slice(0, 50)
        : []
      const entry = {
        id: `pa-${Date.now().toString(36)}-${randomInt(1000, 9999).toString(36)}`,
        text: text.slice(0, 2000),
        groups,
        mode: body.mode === 'always' ? 'always' : 'once',
        active: true,
        createdBy: String(body.createdBy ?? '').slice(0, 40),
        createdAt: new Date().toISOString(),
      }
      state.pageAnnouncements.push(entry)
      if (state.pageAnnouncements.length > 50) state.pageAnnouncements = state.pageAnnouncements.slice(-50)
      persistState()
      appendLog({
        at: new Date().toISOString(), scope: 'system', name: '分群网页公告',
        text: `发布公告：${entry.text.slice(0, 40)}`, ok: true, kind: 'page-announcement',
      })
      return { entry }
    }
    if (action === 'toggle') {
      const id = String(body.id ?? '')
      const entry = state.pageAnnouncements.find((item) => item.id === id)
      if (!entry) throw new Error('公告不存在')
      entry.active = body.active === true
      persistState()
      return { entry }
    }
    if (action === 'remove') {
      const id = String(body.id ?? '')
      state.pageAnnouncements = state.pageAnnouncements.filter((item) => item.id !== id)
      persistState()
      return { removed: true }
    }
    return { list: state.pageAnnouncements }
  }

  async function handleGroupAdmin(body) {
    const action = String(body.action ?? '')
    const groupOpenid = assertGroupOpenid(body.groupOpenid)
    const groupPath = `/v2/groups/${encodeURIComponent(groupOpenid)}`

    if (action === 'members-clear') {
      return clearGroupMemberRecords(groupOpenid)
    }

    if (action === 'list') {
      const data = await groupApi('GET', `${groupPath}/join_request_list?limit=50`)
      const list = Array.isArray(data.list) ? data.list : []
      const now = new Date().toISOString()
      for (const item of list) {
        const memberOpenid = String(item.member_openid ?? '')
        if (memberOpenid.length === 0) continue
        const joinRequestId = String(item.join_request_id ?? '')
        let entry = state.pendingJoins.find((pending) => pending.groupOpenid === groupOpenid
          && pending.memberOpenid === memberOpenid)
        if (entry === undefined) {
          entry = {
            pendingId: newPendingId(),
            groupOpenid,
            memberOpenid,
            unionOpenid: '',
            joinRequestId: '',
            username: '',
            avatar: '',
            applyAt: '',
            applySource: '',
            riskTips: '',
            verifyMethod: '',
            verifyMessage: '',
            verifyQa: [],
            receivedAt: now,
          }
          state.pendingJoins.push(entry)
        }
        // 只更新这一条记录；列表里没有的本地待处理申请保持不动（未处理不自动删除）
        if (joinRequestId.length > 0) entry.joinRequestId = joinRequestId
        entry.username = String(item.username ?? entry.username ?? '')
        entry.applyAt = String(item.apply_at ?? entry.applyAt ?? '')
        entry.unionOpenid = String(item.union_openid ?? entry.unionOpenid ?? '')
        entry.applySource = String(item.apply_source ?? entry.applySource ?? '')
        entry.riskTips = String(item.risk_tips ?? entry.riskTips ?? '')
        entry.verifyMessage = String(item.verify_info?.verify_message ?? entry.verifyMessage ?? '')
      }
      if (state.pendingJoins.length > 200) state.pendingJoins = state.pendingJoins.slice(-200)
      persistState()
      return { list }
    }

    if (action === 'approve' || action === 'decline' || action === 'forget') {
      const memberOpenid = assertMemberOpenid(body.memberOpenid)
      const selector = String(body.pendingId ?? body.joinRequestId ?? memberOpenid)
      const entry = findPendingJoin(groupOpenid, selector)
        ?? state.pendingJoins.find((item) => item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid)
      if (action === 'forget') {
        if (entry) state.pendingJoins = state.pendingJoins.filter((item) => item !== entry)
        else state.pendingJoins = state.pendingJoins.filter((item) => !(item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid))
        persistState()
        return { forgotten: true }
      }
      const operator = String(body.operator ?? '管理员').trim().slice(0, 60) || '管理员'
      const joinRequestId = String(body.joinRequestId ?? entry?.joinRequestId ?? '').trim()
      const payload = {
        op: action === 'approve' ? 'approve' : 'decline',
        ...(joinRequestId ? { join_request_id: joinRequestId } : {}),
        ...(action === 'decline' && body.rejectReason ? { reject_reason: String(body.rejectReason).slice(0, 200) } : {}),
        ...(action === 'decline' && body.blacklist === true ? { add_to_member_blacklist: true } : {}),
      }
      try {
        await groupApi('POST', `${groupPath}/approval_join_request/${encodeURIComponent(memberOpenid)}`, payload)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (/40103005|已经被处理/.test(message)) {
          if (entry) removePendingJoin(entry)
          persistState()
          appendLog({
            at: new Date().toISOString(),
            scope: 'group',
            openid: groupOpenid,
            name: '入群审批',
            text: `${operator} 处理 ${entry?.username || memberOpenid} 时发现申请已在 QQ 处理，清理本地待处理记录`,
            ok: true,
            kind: 'join-approval',
          })
          return { approved: false, alreadyProcessed: true, operator }
        }
        throw error
      }
      if (entry) removePendingJoin(entry)
      state.lastApproval = {
        at: new Date().toISOString(),
        operator,
        action: action === 'approve' ? 'approve' : 'decline',
        memberOpenid,
        username: entry?.username ?? '',
        groupOpenid,
      }
      persistState()
      appendLog({
        at: new Date().toISOString(),
        scope: 'group',
        openid: groupOpenid,
        name: '入群审批',
        text: `${operator} ${action === 'approve' ? '通过' : '拒绝'} ${entry?.username || memberOpenid}`,
        ok: true,
        kind: 'join-approval',
      })
      return { approved: action === 'approve', operator }
    }

    if (action === 'mutes') {
      return { mutes: await groupApi('GET', `${groupPath}/restrict_chat_setting`) }
    }

    if (action === 'mute' || action === 'unmute') {
      const memberOpenid = assertMemberOpenid(body.memberOpenid)
      const minutes = action === 'unmute' ? 0 : Math.max(1, Math.min(43200, Math.round(Number(body.minutes) || 0)))
      const muteExpireAt = minutes > 0 ? new Date(Date.now() + minutes * 60_000).toISOString() : ''
      const member = {
        op: action === 'unmute' ? 'del' : 'add',
        member_openid: memberOpenid,
        ...(minutes > 0 ? { mute_expire_at: muteExpireAt } : { mute_expire_at: '' }),
      }
      try {
        await groupApi('POST', `${groupPath}/restrict_chat_setting`, { members: [member] })
      } catch (error) {
        if (action === 'mute') {
          // 已在禁言中的成员用 update 更新到期时间
          await groupApi('POST', `${groupPath}/restrict_chat_setting`, {
            members: [{ ...member, op: 'update' }],
          })
        } else {
          throw error
        }
      }
      return { muted: action === 'mute', muteExpireAt }
    }

    if (action === 'kick') {
      const memberOpenid = assertMemberOpenid(body.memberOpenid)
      const result = await groupApi('POST', `${groupPath}/batch_remove_members`, {
        member_openids: [memberOpenid],
        ...(body.blacklist === true ? { add_to_member_blacklist: true } : {}),
      })
      return { result }
    }

    throw new Error(`未知群管理操作：${action}`)
  }

  // ── QQ AI 对话通道 ───────────────────────────────────────────────────────

  /** 网关会话用于重启后 RESUME：能补收掉线期间的事件（退群事件错过就永久丢失）。 */
  function readGatewaySession() {
    const saved = state.gatewaySession
    if (!saved || typeof saved !== 'object' || typeof saved.sessionId !== 'string' || saved.sessionId.length === 0) return null
    const savedAt = Date.parse(String(saved.savedAt ?? ''))
    if (!Number.isFinite(savedAt) || Date.now() - savedAt > 6 * 60 * 60_000) return null
    return { sessionId: saved.sessionId, seq: Math.max(0, Number(saved.seq) || 0) }
  }

  function storeGatewaySession(session) {
    state.gatewaySession = {
      sessionId: session !== null && typeof session === 'object' && typeof session.sessionId === 'string' ? session.sessionId : '',
      seq: Math.max(0, Number(session !== null && typeof session === 'object' ? session.seq : 0) || 0),
      savedAt: new Date().toISOString(),
    }
    persistState()
  }

  const chatChannel = createChatChannel({
    getConfig: () => liveConfig,
    getAccessToken: () => getAccessToken(liveConfig),
    uploadMedia: (openid, url) => uploadImageFile({ scope: 'group', openid, name: '' }, url),
    // 问答库触发方式在这里统一判定（关键词严格匹配 / 仅 @机器人 / 两者）
    searchQa: (question, options) => matchQaForMessage(question, options ?? {}),
    recordQaHit: (entry) => {
      entry.hits = (Number(entry.hits) || 0) + 1
      saveQa()
    },
    classifyQuestion: (text) => classifyQuestion(text),
    generateReply: async ({ question, history, persona, mode, chatPersona }) => {
      const transcript = history
        .slice(-12)
        .map((message) => `${message.role === 'user' ? '用户' : '助手'}：${message.text}`)
        .join('\n')
      const isChat = mode === 'chat'
      const system = isChat
        ? (String(chatPersona ?? '').trim() || DEFAULT_CHAT_AGENT_PERSONA)
        : (String(persona ?? '').trim() || personaText())
      const instruction = isChat
        ? '这是群聊里的闲聊，用你的智能体人设自然接一句，只输出回复本身，不要解释。'
        : '对方在独立提问，请准确、简洁地回答，只输出回答本身，不要寒暄。'
      // 提问一律开启新的独立对话，不携带之前的聊天历史
      const prompt = isChat && transcript.length > 0
        ? `以下是这段 QQ 对话的历史：\n${transcript}\n用户：${question}\n${instruction}`
        : `${question}\n${instruction}`
      if (!isChat) {
        try {
          return await desktopAgentReply(question)
        } catch (error) {
          logger.warn(`qq-free: 桌面工作区回答失败，回退普通模型: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      return generateText({ system, prompt, maxTokens: 600 })
    },
    onReply: (entry) => recordChatReply(entry),
    onMemberAdd: (data) => handleMemberAdd(data),
    onMemberRemove: (data) => handleMemberRemove(data),
    onBotRemoved: (data) => {
      // 机器人被移出群：清掉「已发过提示」的记录，下次再进群会重发；
      // 同时标记 notMember，后台不再显示这个群（分群链接保留）
      const openid = String(data?.groupOpenid ?? '').trim()
      if (openid.length > 0) markGroupNotMember(openid, '收到被移出群事件')
    },
    onBotStateEvent: (event) => handleBotStateEvent(event),
    onJoinRequest: (data) => recordJoinRequest(data),
    onGroupCommand: (data) => handleGroupCommand(data),
    onMemberSeen: (data) => {
      rememberMember(data)
      // 成员发言时顺手把 openid 绑到 OneBot 的 QQ 号（不拉群成员列表，只用消息内容+时间对）
      safeBackground(bindMemberFromMessage(data), '绑定成员 QQ号')
    },
    // 每条官方群消息都缓存「REFIDX 索引 → 官方消息 id」：引用撤回时官方事件只给被引用消息的
    // ref_msg_idx（索引），拿不到 d.id；缓存对得上就能用官方接口撤回（机器人是群管理员即可）
    onGroupMessageSeen: (data) => rememberOfficialGroupMessage(data),
    // 机器人通过官方通道发的群消息也登记（发送响应的 ext_info.ref_idx → 消息 id）
    onGroupMessageSent: (data) => rememberOfficialGroupMessage(data),
    onGroupModeration: (data) => handleGroupModeration(data),
    onMemberBlocked: (data) => isMemberBlocked(data.groupOpenid, data.memberOpenid),
    onMentionBlocked: (data) => isMentionBlocked(data.groupOpenid, data.mentions),
    onGroupSeen: (data) => rememberGroupTarget(data),
    onGroupAllBlocked: (groupOpenid) => isGroupAllBlocked(groupOpenid),
    onGroupFeatureBlocked: (groupOpenid, feature) => isGroupFeatureBlocked(groupOpenid, feature),
    // 私聊默认只开启「闲聊」：默认 true，可在面板/主网页关闭
    onPrivateChatEnabled: () => liveConfig.privateChatEnabled !== false,
    onFeatureNotice: (info) => {
      const groupName = state.targets.find((item) => item.scope === 'group' && item.openid === info.groupOpenid)?.name || '未知群'
      const block = getGroupBlock(info.groupOpenid)
      appendLog({
        at: new Date().toISOString(),
        scope: 'system',
        name: '功能提示',
        text: `群「${groupName}」使用「${info.content}」被判为未开启功能=${info.feature}；群设置=${block ? JSON.stringify({ all: block.all, features: block.features }) : '无'}`,
        ok: true,
        kind: 'feature-notice',
      })
    },
    onInfoCommand: (data) => handleMemberInfo(data),
    onFortune: (data) => handleFortune(data),
    onCheckIn: (data) => handleCheckIn(data),
    onSponsor: (data) => handleSponsor(data),
    onMemberActivity: (data) => recordMemberActivity(data),
    onVerifyCode: (data) => handleVerifyCode(data),
    onInteraction: (data, context) => handleInteraction(data, context),
    getGatewaySession: () => readGatewaySession(),
    saveGatewaySession: (session) => storeGatewaySession(session),
    logger,
  })

  // QQ 开放平台 Webhook（https://.../qqbot/webhook）：验证回调地址 + 验签 + 事件转发到同一个事件分发入口
  const webhookHandler = createWebhookHandler({
    getConfig: () => liveConfig,
    onActivity: (kind) => {
      const first = webhookActive !== true
      webhookActive = true
      if (state.webhookActive !== true) {
        state.webhookActive = true
        persistState()
      }
      if (first) logger.info(`qq-free webhook: ${kind === 'validated' ? '回调地址验证通过' : '收到平台事件'}（Webhook 模式已启用）`)
    },
    onEvent: ({ type, data, eventId }) => chatChannel.ingestEvent(type, data, eventId),
    logger,
  })

  ctx.effect(() => {
    if (liveConfig.chatEnabled) {
      try {
        chatChannel.start()
      } catch (error) {
        logger.warn(`qq-free: AI 对话通道启动失败: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return () => chatChannel.stop()
  }, 'qq-free.chat-channel')

  // ── OneBot / OneBot 只读成员同步 + 撤回消息复述 ─────────────────────────
  // 群消息事件：用于补全「openid → QQ号」，同时缓存原文供「撤回复述」使用；
  // 入群申请事件：只用来补 QQ号，不回复。OneBot 必须用电脑版 QQ / OneBot 登录。
  const napcatEventCache = { messages: [], requests: [] }
  // ── 官方消息索引缓存（引用撤回用）──────────────────────────────────────
  // 官方事件里，每条消息自己的「消息索引」在 message_scene.ext 的 msg_idx=REFIDX_…；
  // 有人引用一条消息时，被引用那条的索引在 ref_msg_idx=REFIDX_…。
  // 官方撤回接口（DELETE /v2/groups/{group_openid}/messages/{message_id}）要的是 d.id，
  // 不是 REFIDX 索引。这里把「REFIDX 索引 / 文本 → d.id」缓存下来，引用撤回时就能直接走
  // 官方接口：官方机器人是群管理员（群主开了「撤回成员消息」权限）时，可以撤回普通成员
  // 2 分钟内的消息，不再依赖 NapCat 登录的 QQ 是不是管理员。
  const officialMessageCache = []
  const OFFICIAL_MESSAGE_TTL_MS = 10 * 60_000

  /** 官方消息正文 → 比对用的纯文本（去掉 @ / 引用标记，占位符和 OneBot 文本对齐）。 */
  function officialMessageComparableText(content) {
    return String(content ?? '')
      .replace(/<qqbot-at-user\b[^>]*\/?>/gi, '')
      .replace(/<qqbot-at-everyone\b[^>]*\/?>/gi, '')
      .replace(/<(?:qqbot-)?(?:reply|quote|reference)\b[^>]*\/?>/gi, '')
      .replace(/<@!?[^>]+>/g, '')
      .replace(/<img\b[^>]*\/?>/gi, '[图片]')
      .replace(/<emoji\b[^>]*\/?>/gi, '[表情]')
      .replace(/<forward\b[^>]*\/?>/gi, '[聊天记录]')
      .replace(/\[(?:卡片|markdown)\]/gi, '')
      .replace(/@[^\s@]+/g, '')
      .replace(/\s+/g, '')
      .trim()
  }

  /** 记一条官方群消息（或机器人自己发出的消息）：索引 → 官方消息 id。 */
  function rememberOfficialGroupMessage(data) {
    const groupOpenid = String(data?.groupOpenid ?? '')
    const messageId = String(data?.messageId ?? '')
    if (groupOpenid.length === 0 || messageId.length === 0) return
    const now = Date.now()
    const parsedAt = Date.parse(String(data?.timestamp ?? ''))
    officialMessageCache.push({
      groupOpenid,
      messageId,
      refIndex: String(data?.refIndex ?? '').trim(),
      memberOpenid: String(data?.memberOpenid ?? ''),
      name: String(data?.username ?? ''),
      text: officialMessageComparableText(data?.content),
      at: Number.isFinite(parsedAt) && parsedAt > 0 ? parsedAt : now,
      storedAt: now,
    })
    while (officialMessageCache.length > 0 && now - officialMessageCache[0].storedAt > OFFICIAL_MESSAGE_TTL_MS) officialMessageCache.shift()
    if (officialMessageCache.length > 2000) officialMessageCache.splice(0, officialMessageCache.length - 2000)
  }

  /** 按被引用消息的 REFIDX 索引精确找官方消息 id。 */
  function findOfficialMessageByIndex(groupOpenid, refIndex) {
    const index = String(refIndex ?? '').trim()
    if (index.length === 0) return null
    for (let i = officialMessageCache.length - 1; i >= 0; i -= 1) {
      const item = officialMessageCache[i]
      if (item.groupOpenid !== groupOpenid) continue
      if (item.refIndex === index) return item
    }
    return null
  }

  /**
   * 用 OneBot 读到的被引用消息（文本、时间、发送人 QQ）在官方消息缓存里找对应的那条。
   * 只认文本一致、时间接近的；找不到返回 null（绝不猜着删）。
   */
  function findOfficialMessageByOneBot(groupOpenid, quoted, excludeId = '') {
    const text = officialMessageComparableText(quoted?.text)
    if (text.length === 0) return null
    const targetMs = Number(quoted?.seconds) > 0 ? Number(quoted.seconds) * 1000 : 0
    const qq = String(quoted?.userId ?? '')
    const record = qq.length > 0
      ? state.members.find((item) => item.groupOpenid === groupOpenid && String(item.qq ?? '') === qq)
      : null
    const candidates = officialMessageCache.filter((item) => item.groupOpenid === groupOpenid
      && item.messageId !== excludeId
      && item.text === text
      && !quoteRecallUsed.has(`${groupOpenid}:${item.messageId}`)
      && (targetMs === 0 || Math.abs(item.at - targetMs) <= 60_000))
    if (candidates.length === 0) return null
    const sameSender = record ? candidates.filter((item) => item.memberOpenid === record.openid) : []
    const pool = sameSender.length > 0 ? sameSender : candidates
    if (targetMs > 0) pool.sort((a, b) => Math.abs(a.at - targetMs) - Math.abs(b.at - targetMs))
    return pool[0]
  }
  // 撤回事件去重：同一个 message_id 只复述一次（保留 10 分钟）
  const recallHandled = new Map()
  // 引用撤回已用过的「被引用消息 id」：防止连续两条「撤回」重复删同一条消息
  // （OneBot 缓存里那条引用还在，不去重就会第二次也命中它）
  const quoteRecallUsed = new Map()
  // 复述前的违规词检测：明显违反法律法规 / QQ 平台规定的词（和用户自己配的违禁词一起用）
  const RECALL_PROHIBITED_WORDS = [
    '代开', '外挂', '辅助脚本', '刷钻', '刷点券', '代充', '私服', '赌博', '博彩', '时时彩',
    '六合彩', '私彩', '跑分', '洗钱', '毒品', '冰毒', '海洛因', '大麻', '枪支', '弹药',
    '管制刀具', '色情', '裸聊', '约炮', '招嫖', '卖淫', '援交', '迷药', '诈骗', '假证',
    '办证', '代考', '枪手', '盗号', '洗号', '木马', '免杀', '爆破', '钓鱼网站', '刷单',
    '水军', '发票', '套现', '非法集资', '传销',
  ]

  /** 把 OneBot 消息（array / string 格式）转成纯文本，用于缓存和复述。 */
  function oneBotMessageText(message, rawMessage = '') {
    const parts = []
    if (Array.isArray(message)) {
      for (const segment of message) {
        if (segment === null || typeof segment !== 'object') continue
        const type = String(segment.type ?? '')
        const data = segment.data !== null && typeof segment.data === 'object' ? segment.data : {}
        if (type === 'text') parts.push(String(data.text ?? ''))
        else if (type === 'at') {
          const qq = String(data.qq ?? '')
          parts.push(qq === 'all' || qq === 'everyone' ? '@全体成员' : `@${String(data.name ?? qq)}`)
        } else if (type === 'image') parts.push('[图片]')
        else if (type === 'face') parts.push('[表情]')
        else if (type === 'mface') parts.push('[表情]')
        else if (type === 'record') parts.push('[语音]')
        else if (type === 'video') parts.push('[视频]')
        else if (type === 'file') parts.push('[文件]')
        else if (type === 'forward') parts.push('[聊天记录]')
        else if (type === 'json' || type === 'xml' || type === 'share') parts.push('[链接/卡片]')
        else if (type === 'music') parts.push('[音乐]')
        else if (type === 'markdown') parts.push('[卡片]')
        else if (type === 'dice') parts.push('[骰子]')
        else if (type === 'rps') parts.push('[猜拳]')
        else if (type === 'contact') parts.push('[名片]')
        else if (type === 'location') parts.push('[位置]')
        else if (type === 'poke') parts.push('[戳一戳]')
        else if (type === 'reply') continue
      }
    } else if (typeof message === 'string' && message.length > 0) {
      parts.push(String(message).replace(/\[CQ:[^\]]+\]/g, ''))
    }
    const text = parts.join('').replace(/\[CQ:[^\]]+\]/g, '').trim()
    if (text.length === 0 && rawMessage) return String(rawMessage).replace(/\[CQ:[^\]]+\]/g, '').trim()
    return text
  }

  // 链接 / 卡片类消息：撤回复述时一律跳过（用户要求：链接不要复述）
  const RECALL_LINK_PATTERNS = [
    /https?:\/\//i, /www\./i, /\bt\.cn\//i, /\burl\.cn\//i, /\bdwz\.cn\//i, /\bb23\.tv\//i,
    /\bv\.qq\.com\//i, /\bqm\.qq\.com\//i, /\bweixin\.qq\.com\//i, /\[CQ:(?:json|xml|share|music)[,\]]/i,
  ]
  function isLinkOrCardMessage(message, rawMessage = '', text = '') {
    const joined = `${String(text ?? '')} ${String(rawMessage ?? '')}`
    if (RECALL_LINK_PATTERNS.some((pattern) => pattern.test(joined))) return true
    return Array.isArray(message) && message.some((segment) => {
      const type = String(segment?.type ?? '')
      return type === 'json' || type === 'xml' || type === 'share' || type === 'music' || type === 'markdown'
    })
  }

  /** 在缓存里找某条群消息（从新到旧）。 */
  function findCachedNapcatMessage(groupId, messageId) {
    const gid = String(groupId ?? '')
    const mid = String(messageId ?? '')
    for (let index = napcatEventCache.messages.length - 1; index >= 0; index -= 1) {
      const item = napcatEventCache.messages[index]
      if (String(item.groupId) !== gid) continue
      if (mid.length > 0 && String(item.messageId) === mid) return item
    }
    return null
  }

  /** 撤回事件偶尔不带 message_id：用「这个群、这个人」最近一条缓存兜底。 */
  function findLatestCachedMessageFrom(groupId, userId) {
    const gid = String(groupId ?? '')
    const uid = String(userId ?? '')
    for (let index = napcatEventCache.messages.length - 1; index >= 0; index -= 1) {
      const item = napcatEventCache.messages[index]
      if (String(item.groupId) !== gid) continue
      if (String(item.userId) !== uid) continue
      if (Date.now() - Number(item.at ?? 0) > 10 * 60_000) continue
      return item
    }
    return null
  }

  /** OneBot 的群号 → 插件里的官方群会话目标。 */
  async function targetForOneBotGroup(groupId) {
    const id = String(groupId ?? '').trim()
    if (id.length === 0) return null
    let groups = []
    try { groups = await napcatGroups() } catch { groups = [] }
    const manualMap = state.napcatGroupMap !== null && typeof state.napcatGroupMap === 'object' ? state.napcatGroupMap : {}
    for (const target of state.targets) {
      if (target.scope !== 'group') continue
      if (napcatGroupIdFor(target, groups, manualMap) === id) return target
    }
    return null
  }

  /** 复述前的违规词检测（用户违禁词 + 内置违规/违法词）。 */
  function containsRecallProhibitedWord(text) {
    const normalize = (value) => String(value ?? '').toLowerCase().replace(/[\s\u200b-\u200f\u2060-\u206f]/g, '')
    const normalized = normalize(text)
    if (normalized.length === 0) return false
    const configured = Array.isArray(liveConfig.bannedWords) ? liveConfig.bannedWords : []
    const words = [...configuredBannedWords(configured), ...RECALL_PROHIBITED_WORDS]
    return words.some((word) => {
      const key = normalize(word)
      return key.length > 0 && normalized.includes(key)
    })
  }

  function configuredBannedWords(list) {
    try { return normalizeBannedWords(list) } catch { return list }
  }

  /**
   * 只提示「有消息被撤回」，不复述内容。
   * 用在三种情况：别人/管理员撤回的、内容疑似违规或广告的、链接卡片消息。
   */
  async function sendRecallNotice(target, displayName, reason) {
    const name = String(displayName ?? '').trim()
    let notice
    if (reason === 'other') {
      notice = name.length > 0
        ? `〔有消息被撤回〕${name} 的这条消息已被撤回，内容不复述`
        : '〔有消息被撤回〕内容不复述'
    } else if (reason === 'violation') {
      notice = name.length > 0
        ? `〔有消息被撤回〕${name} 撤回的内容疑似违规/广告，已跳过复述`
        : '〔有消息被撤回〕内容疑似违规/广告，已跳过复述'
    } else if (reason === 'link') {
      notice = name.length > 0
        ? `〔有消息被撤回〕${name} 撤回的是链接/卡片消息，就不复述了`
        : '〔有消息被撤回〕链接/卡片消息不复述'
    } else {
      notice = '〔有消息被撤回〕'
    }
    try {
      await sendText(target, notice, { ignoreDailyLimit: true, kind: 'recall-echo' })
      appendLog({
        at: new Date().toISOString(),
        scope: 'group',
        openid: target.openid,
        name: '撤回复述',
        text: notice,
        ok: true,
        kind: 'recall-echo',
      })
    } catch (error) {
      appendLog({
        at: new Date().toISOString(),
        scope: 'group',
        openid: target.openid,
        name: '撤回复述',
        text: '撤回提示发送失败',
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        kind: 'recall-echo',
      })
      logger.warn(`qq-free: 撤回提示发送失败 ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * 撤回消息复述：只有「本人撤回自己发的消息」才复述（被管理员/群主/别人撤回的不复述），
   * 复述前先做违规词检测，命中就不复述；复述时 @ 原发送人。
   */
  async function handleRecallEvent(event) {
    const groupId = String(event?.group_id ?? '')
    let messageId = String(event?.message_id ?? event?.msg_id ?? '')
    const senderId = String(event?.user_id ?? '')
    const operatorId = String(event?.operator_id ?? event?.user_id ?? '')
    if (groupId.length === 0 || senderId.length === 0) return
    const selfId = String(napcatClient.status().loginUser ?? '')
    if (selfId.length > 0 && senderId === selfId) return
    const target = await targetForOneBotGroup(groupId)
    if (target === null) return
    if (isGroupAllBlocked(target.openid) || isGroupFeatureBlocked(target.openid, 'recall')) return
    // 别人 / 管理员撤回的：只提示「有消息被撤回」，绝不复述内容
    const recalledByOther = operatorId.length > 0 && operatorId !== senderId
    const cached = findCachedNapcatMessage(groupId, messageId) ?? findLatestCachedMessageFrom(groupId, senderId)
    let senderName = String(cached?.nickname ?? '').trim()
    let text = String(cached?.text ?? '').trim()
    let link = cached?.link === true
    let senderRole = String(cached?.role ?? '').trim()
    if (messageId.length === 0 && cached !== null) messageId = String(cached.messageId ?? '')
    // 同一个 message_id 只处理一次（保留 10 分钟；没有 message_id 时按分钟去重）
    const dedupeKey = `${groupId}:${messageId || `${senderId}:${Math.floor(Date.now() / 60_000)}`}`
    const seen = recallHandled.get(dedupeKey)
    if (typeof seen === 'number' && Date.now() - seen < 10 * 60_000) return
    recallHandled.set(dedupeKey, Date.now())
    for (const [key, at] of recallHandled) {
      if (Date.now() - at > 10 * 60_000) recallHandled.delete(key)
    }
    // 缓存里没有（例如插件刚启动）：用 OneBot 的只读接口 get_msg 再补一次（顺便补出发送者身份）
    if (text.length === 0 || senderName.length === 0 || senderRole.length === 0) {
      try {
        const data = await napcatClient.getMessage(messageId)
        if (data !== null && typeof data === 'object') {
          if (text.length === 0) text = oneBotMessageText(data.message, data.raw_message)
          if (!link) link = isLinkOrCardMessage(data.message, data.raw_message, text)
          if (senderName.length === 0) {
            senderName = String(data.sender?.card ?? '').trim() || String(data.sender?.nickname ?? '').trim() || String(data.sender?.nick ?? '').trim()
          }
          if (senderRole.length === 0) senderRole = String(data.sender?.role ?? '').trim()
        }
      } catch {
        // 取不到就放弃复述
      }
    }
    // 以下三种情况一律「完全不管」：不复述、也不发任何提示
    //   1. 撤回的消息是群主 / 管理员 / 主人发的
    //   2. 不是本人撤回的（群主、管理员或任何人撤回了别人的消息）
    //   3. 撤回操作者本身是群主 / 管理员 / 主人
    const earlyRecord = state.members.find((item) => item.groupOpenid === target.openid && String(item.qq ?? '') === senderId) ?? null
    const senderIsOwner = earlyRecord !== null && isOwnerMember(earlyRecord.openid)
    if (senderRole === 'owner' || senderRole === 'admin' || senderIsOwner) {
      logger.info(`qq-free: 撤回的消息来自群主/管理员/主人（role=${senderRole || '主人'}），直接忽略`)
      return
    }
    if (recalledByOther) {
      logger.info(`qq-free: 群消息 ${messageId || '(未知)'} 是 ${operatorId} 撤回别人消息，直接忽略`)
      return
    }
    const operatorRecord = operatorId.length > 0
      ? state.members.find((item) => item.groupOpenid === target.openid && String(item.qq ?? '') === operatorId) ?? null
      : null
    const operatorPrivileged = operatorRecord !== null
      && (operatorRecord.role === 'owner' || operatorRecord.role === 'admin' || isOwnerMember(operatorRecord.openid))
    if (operatorPrivileged) {
      logger.info(`qq-free: ${operatorId} 是群主/管理员/主人，其撤回操作直接忽略`)
      return
    }
    text = String(text ?? '').trim()
    const record = state.members.find((item) => item.groupOpenid === target.openid && String(item.qq ?? '') === senderId) ?? null
    const displayName = senderName || record?.name || senderId
    // 链接 / 卡片类消息不复述
    if (link || isLinkOrCardMessage(null, '', text)) {
      logger.info('qq-free: 撤回的是链接/卡片消息，未复述')
      await sendRecallNotice(target, displayName, 'link')
      return
    }
    if (text.length === 0) {
      appendLog({
        at: new Date().toISOString(),
        scope: 'group',
        openid: target.openid,
        name: '撤回复述',
        text: `${displayName} 撤回的消息取不到文字内容，已跳过复述`,
        ok: false,
        kind: 'recall-echo',
      })
      return
    }
    if (text.length > 300) text = `${text.slice(0, 300)}…`
    // 违规 / 广告检测：用户违禁词 + 内置违规词 + 色情/引流/广告/外挂/社工词库 + 违规链接
    const compactText = text.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
    const violation = findContentViolation(compactText, (value) => String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ''))
    const suspiciousLink = findSuspiciousLink(text)
    if (containsRecallProhibitedWord(text) || violation !== null || suspiciousLink.length > 0) {
      const why = violation?.reason ?? (suspiciousLink.length > 0 ? 'ad' : '')
      appendLog({
        at: new Date().toISOString(),
        scope: 'group',
        openid: target.openid,
        name: '撤回复述',
        text: `${displayName} 撤回的消息疑似${why === 'sex' ? '色情' : why === 'drain' ? '引流' : '违规/广告'}（${violation?.word ?? suspiciousLink ?? '违禁词'}），已跳过复述`,
        ok: true,
        kind: 'recall-echo',
      })
      logger.info(`qq-free: 撤回消息疑似违规/广告，未复述：${violation?.reason ?? 'link'}`)
      await sendRecallNotice(target, displayName, 'violation')
      return
    }
    const mentionOpenid = record !== null ? String(record.openid ?? '') : ''
    const body = mentionOpenid.length > 0
      ? `〔对方已撤回〕${text}`
      : `〔对方已撤回〕@${displayName} ${text}`
    try {
      await sendText(target, body, { mention: mentionOpenid || undefined, ignoreDailyLimit: true, kind: 'recall-echo' })
      appendLog({
        at: new Date().toISOString(),
        scope: 'group',
        openid: target.openid,
        name: '撤回复述',
        text: `复述了 ${displayName} 撤回的消息`,
        ok: true,
        kind: 'recall-echo',
      })
    } catch (error) {
      appendLog({
        at: new Date().toISOString(),
        scope: 'group',
        openid: target.openid,
        name: '撤回复述',
        text: `复述 ${displayName} 撤回的消息失败`,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        kind: 'recall-echo',
      })
      logger.warn(`qq-free: 撤回消息复述失败 ${error instanceof Error ? error.message : String(error)}`)
    }
  }


  // ── 入群检测来源（固定官方事件；OneBot 只用于补全 QQ号/QQ等级/昵称）──────────
  function joinDetectSource() {
    return 'official'
  }

  // 最近的 OneBot 入群通知（只用于官方入群事件补全 QQ号/昵称）
  const recentOneBotIncreases = []
  // 同一次入群可能被官方 Webhook / WebSocket / OneBot 各推一遍：按群+成员去重，15 秒内只处理一次
  const recentMemberAddHandled = new Map()
  // 每个群最近一次发欢迎的时间：两个来源都触发时只发一条
  const lastWelcomeSentAt = new Map()
  // 按成员去重：官方事件和 OneBot 兜底可能先后触发同一次入群（openid / QQ号 / 昵称任一相同都算同一人）
  const recentWelcomeKeys = new Map()
  function welcomeDedupKeys(data) {
    const groupOpenid = String(data?.group_openid ?? '')
    const keys = []
    const memberOpenid = String(data?.member_openid ?? '')
    const qq = String(data?.qq ?? '')
    const name = String(data?.username ?? data?.member_nickname ?? '').trim().toLowerCase()
    if (groupOpenid.length === 0) return keys
    if (memberOpenid.length > 0) keys.push(`${groupOpenid}:m:${memberOpenid}`)
    if (/^\d{5,}$/.test(qq)) keys.push(`${groupOpenid}:q:${qq}`)
    if (name.length > 0) keys.push(`${groupOpenid}:n:${name}`)
    return keys
  }
  function rememberOneBotIncrease(event) {
    const groupId = String(event?.group_id ?? '')
    const qq = String(event?.user_id ?? '')
    if (groupId.length === 0 || !/^\d{5,}$/.test(qq)) return
    const at = Number(event?.time) > 0 ? Number(event.time) : Math.floor(Date.now() / 1000)
    recentOneBotIncreases.push({ groupId, qq, at, used: false })
    const cutoff = Math.floor(Date.now() / 1000) - 10 * 60
    while (recentOneBotIncreases.length > 0 && (recentOneBotIncreases[0].at < cutoff || recentOneBotIncreases.length > 300)) {
      recentOneBotIncreases.shift()
    }
  }

  // OneBot 连上后自动做一次自检（不批量同步成员）：把连接、群匹配、成员资料、功能开关是否一致写进运行日志。
  async function runOneBotSelfCheck() {
    try {
      const st = napcatClient.status()
      if (st.connected !== true) return
      const groups = await napcatGroups().catch(() => [])
      const targets = state.targets.filter((item) => item.scope === 'group')
      const mapped = []
      const unmapped = []
      for (const target of targets) {
        if ((await resolveNapcatGroupIdSmart(target, groups)).length > 0) mapped.push(target.name)
        else unmapped.push(target.name)
      }
      const members = state.members
      const withQq = members.filter((item) => /^\d{5,}$/.test(String(item.qq ?? '').trim())).length
      const withQqLevel = members.filter((item) => qqLevelKnown(item.qqLevel)).length
      const featureState = (openid, feature) => {
        const block = state.groupBlocks.find((item) => item.groupOpenid === openid)
        return !(block && (block.all === true || (Array.isArray(block.features) && block.features.includes(feature))))
      }
      const welcomeGroups = targets.filter((target) => featureState(target.openid, 'welcome') && getGroupWelcome(target.openid).enabled)
      const recallGroups = targets.filter((target) => featureState(target.openid, 'recall'))
      const lines = [
        `登录：${st.loginNickname || ''} ${st.loginUser || ''}`.trim(),
        `群匹配：${mapped.length}/${targets.length}` + (unmapped.length > 0 ? `（未匹配：${unmapped.join('、')}）` : ''),
        `成员记录：${members.length} 人（有 QQ号 ${withQq}，有 QQ等级 ${withQqLevel}）`,
        `入群检测来源：${joinDetectSource() === 'onebot' ? 'OneBot' : '官方机器人'}`,
        `入群欢迎可发：${welcomeGroups.length} 群；撤回复述开启：${recallGroups.length} 群；消息缓存：${napcatEventCache.messages.length} 条`,
      ]
      appendLog({
        at: new Date().toISOString(),
        scope: 'system',
        name: 'OneBot 自检',
        text: lines.join('；'),
        ok: true,
        kind: 'onebot-selfcheck',
      })
      if (unmapped.length > 0 || members.length === 0) {
        logger.warn(`qq-free: OneBot 自检发现问题：未匹配群 ${unmapped.length} 个，成员记录 ${members.length} 人`)
      }
    } catch (error) {
      appendLog({
        at: new Date().toISOString(),
        scope: 'system',
        name: 'OneBot 自检',
        text: `自检失败：${error instanceof Error ? error.message : String(error)}`,
        ok: false,
        kind: 'onebot-selfcheck',
      })
    }
  }

  // OneBot 的 group_increase 可能重推（实测 0.4 秒内两次）：按群+QQ 去重，2 分钟内只处理一次

  /**
   * OneBot 入群通知：只记录，用于官方入群事件补全 QQ号/QQ等级/昵称。
   * 入群事件只由官方事件处理，不再用 OneBot 兜底触发入群/欢迎/开功能提示，避免重复。
   */
  async function handleOneBotMemberIncrease(event) {
    rememberOneBotIncrease(event)
    // 群成员变动可能意味着 OneBot 登录的 QQ 刚被拉进新群：清掉 60 秒群列表缓存，让「群信息」能立刻匹配到新群号
    napcatGroupsCache = { at: 0, groups: [] }
  }

  /** OneBot 退群通知：只有来源选 onebot 时才处理（只处理能对上官方 openid 的成员）。 */
  async function handleOneBotMemberDecrease(event) {
    const groupId = String(event?.group_id ?? '')
    const userId = String(event?.user_id ?? '')
    if (groupId.length === 0 || userId.length === 0) return
    const selfId = String(napcatClient.status().loginUser ?? '')
    // 机器人自己被移出群：清掉「已发过提示」的记录，标记不在群
    if (selfId.length > 0 && userId === selfId) {
      const target = await targetForOneBotGroup(groupId).catch(() => null)
      if (target !== null) markGroupNotMember(target.openid, 'OneBot 检测到被移出群')
      else {
        const mapped = Object.entries(state.napcatGroupMap ?? {}).find(([, gid]) => String(gid) === groupId)?.[0]
        if (mapped) markGroupNotMember(mapped, 'OneBot 检测到被移出群')
      }
      return
    }
    // 成员退群只由官方事件处理；OneBot 只补资料，不再触发退群处理
  }

  /** 从 OneBot 消息段里取出「被引用的那条消息」id（reply 段；数组和 CQ 字符串两种都给）。 */
  function oneBotQuoteId(message, rawMessage = '') {
    const segments = Array.isArray(message) ? message : []
    for (const segment of segments) {
      if (String(segment?.type ?? '') !== 'reply') continue
      const id = String(segment?.data?.id ?? segment?.data?.message_id ?? '').trim()
      if (id.length > 0) return id
    }
    const text = typeof message === 'string' && message.length > 0 ? message : String(rawMessage ?? '')
    const match = /\[CQ:reply[^\]]*\bid=([^,\]]+)/i.exec(text)
    return match !== null ? String(match[1]).trim() : ''
  }

  function handleNapCatEvent(event) {
    try {
      if (event?.post_type === 'message' && event.message_type === 'group') {
        // 能收到这个群的消息 = 机器人确实在群里：曾被隐藏的群自动恢复显示
        const seenGroupId = String(event.group_id ?? '')
        if (seenGroupId.length > 0) {
          const mappedOpenid = Object.entries(state.napcatGroupMap ?? {})
            .find(([, gid]) => String(gid) === seenGroupId)?.[0]
          if (mappedOpenid && state.targets.some((item) => item.scope === 'group' && item.openid === mappedOpenid && item.notMember === true)) {
            markGroupMember(mappedOpenid)
          }
        }
        napcatEventCache.messages.push({
          groupId: String(event.group_id ?? ''),
          messageId: String(event.message_id ?? ''),
          userId: String(event.user_id ?? ''),
          role: String(event.sender?.role ?? ''),
          nickname: String(event.sender?.card ?? '').trim() || String(event.sender?.nickname ?? event.sender?.nick ?? '').trim(),
          text: oneBotMessageText(event.message, event.raw_message),
          link: isLinkOrCardMessage(event.message, event.raw_message, ''),
          // 这条消息「引用（回复）了谁」：管理员引用 + @机器人 撤回时，官方事件给不出 id 就靠它
          replyId: oneBotQuoteId(event.message, event.raw_message),
          time: Number(event.time ?? 0),
          at: Date.now(),
        })
        // 只保留最近 30 分钟的消息（撤回复述够用），最多留 2000 条
        const cutoff = Date.now() - 30 * 60_000
        if (napcatEventCache.messages.length > 0 && napcatEventCache.messages[0].at < cutoff) {
          napcatEventCache.messages = napcatEventCache.messages.filter((item) => item.at >= cutoff)
        }
        if (napcatEventCache.messages.length > 2000) napcatEventCache.messages.splice(0, napcatEventCache.messages.length - 2000)
        // 发言人的群名片/昵称如果改过，顺手把后台成员名也更新成最新
        updateMemberNameFromOneBot(
          seenGroupId,
          event.user_id,
          String(event.sender?.card ?? '').trim() || String(event.sender?.nickname ?? event.sender?.nick ?? '').trim(),
        )
      } else if (event?.post_type === 'notice'
        && (event.notice_type === 'group_card' || event.notice_type === 'group_name' || event.notice_type === 'group_name_change')) {
        handleOneBotNameNotice(event)
      } else if (event?.post_type === 'notice'
        && (event.notice_type === 'group_recall' || event.notice_type === 'group_msg_recall' || event.notice_type === 'group_message_recall')) {
        safeBackground(handleRecallEvent(event), '撤回消息复述')
      } else if (event?.post_type === 'notice' && event.notice_type === 'group_increase') {
        safeBackground(handleOneBotMemberIncrease(event), 'OneBot 入群检测')
      } else if (event?.post_type === 'notice' && event.notice_type === 'group_decrease') {
        safeBackground(handleOneBotMemberDecrease(event), 'OneBot 退群检测')
      } else if (event?.post_type === 'request' && event.request_type === 'group') {
        napcatEventCache.requests.push({
          groupId: String(event.group_id ?? ''),
          userId: String(event.user_id ?? ''),
          nickname: String(event.sender?.nickname ?? event.sender?.card ?? '').trim(),
          comment: String(event.comment ?? ''),
          at: Date.now(),
        })
        if (napcatEventCache.requests.length > 200) napcatEventCache.requests.splice(0, napcatEventCache.requests.length - 200)
      }
    } catch {
      // 忽略格式异常的事件
    }
  }

  let napcatRecovering = null
  async function recoverAfterNapcatLogin() {
    if (napcatRecovering !== null) return napcatRecovering
    napcatRecovering = (async () => {
      // 只在用户手动点「重新检查/恢复」时执行：清缓存并同步一次成员名单（不做后台等级补全）
      napcatGroupsCache = { at: 0, groups: [] }
      napcatRosterCache.clear()
      let synced = 0
      try {
        const result = await syncMemberNamesFromNapCat()
        synced = (result.updated || 0) + (result.enriched || 0)
      } catch (error) {
        logger.warn(`qq-free: 手动恢复 NapCat 成员失败 ${error instanceof Error ? error.message : String(error)}`)
      }
      appendLog({
        at: new Date().toISOString(),
        scope: 'system',
        name: 'NapCat 手动恢复',
        text: `手动重新检查 NapCat：已同步成员（更新 ${synced} 项），不自动补全 QQ 等级`,
        ok: true,
        kind: 'member-names',
      })
    })().finally(() => {
      napcatRecovering = null
    })
    return napcatRecovering
  }

  const napcatClient = createNapCatClient({
    getConfig: () => liveConfig,
    logger,
    onEvent: handleNapCatEvent,
    // 连接/重新登录后不再自动同步成员和等级：只在收到消息时补发消息人的 QQ号/等级，
    // 或者用户手动点「同步群成员」。避免 OneBot 被后台请求刷爆。
    onLogin: () => {
      napcatGroupsCache = { at: 0, groups: [] }
      napcatRosterCache.clear()
      logger.info('qq-free: OneBot/NapCat 已连接（不自动同步；连接后自检一次）')
      safeBackground(runOneBotSelfCheck(), 'OneBot 连接后自检')
    },
  })

  function applyNapCatState() {
    if (liveConfig.napcatSyncEnabled === true) napcatClient.start()
    else napcatClient.stop()
  }

  function normalizeGroupName(value) {
    return String(value ?? '')
      .toLowerCase()
      .replace(/[\s\u200b-\u200f\u2060-\u206f\ufe0f\ufffd]/g, '')
      .replace(/[.。,，!！?？:：;；'"“”‘’()（）[\]【】<>《》|｜/\\~～·、_-]/g, '')
  }

  /**
   * 更宽松的昵称归一化：额外去掉 emoji / 变体选择符 / 组合符号。
   * 官方群名片和 QQ 昵称经常差一个 emoji 或装饰字符，用这个兜底匹配。
   */
  function normalizeNameLoose(value) {
    return String(value ?? '')
      .toLowerCase()
      // eslint-disable-next-line no-misleading-character-class
      .replace(/[\u{1f000}-\u{1faff}\u{2600}-\u{27bf}\u{2b00}-\u{2bff}\u{fe0f}\u{200d}\u{20e3}\u{1f3fb}-\u{1f3ff}]/gu, '')
      .replace(/[\s\u200b-\u200f\u2060-\u206f\ufe0f\ufffd]/g, '')
      .replace(/[.。,，!！?？:：;；'"“”‘’()（）[\]【】<>《》|｜/\\~～·、_-]/g, '')
  }

  /** 官方入群事件时间 / ISO 时间 → Unix 秒（OneBot join_time 也是秒）。 */
  function joinTimeSeconds(value) {
    const text = String(value ?? '').trim()
    if (text.length === 0) return 0
    if (/^\d+$/.test(text)) {
      const n = Number(text)
      if (n > 1e12) return Math.floor(n / 1000)
      if (n > 1e9) return n
      return 0
    }
    const parsed = Date.parse(text)
    return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0
  }

  /**
   * QQ 等级值是否已知。0 也是有效等级：QQ 等级按活跃天数算，新号/活跃天数不足时接口就是返回 0
   * （之前一律当成「没取到」，导致这类账号在入群申请/欢迎/获取信息里永远显示「未知」）。
   * 只有 undefined / null / 空串 / NaN 才算未知。
   */
  function qqLevelKnown(value) {
    if (value === undefined || value === null || value === '') return false
    const n = Number(value)
    return Number.isFinite(n) && n >= 0
  }

  function formatQqLevel(value) {
    return qqLevelKnown(value) ? `Lv ${Math.round(Number(value))}` : '未知'
  }

  /** 官方 bot_state / 权限事件里的 admin_permissions 统一成 [{ permission, group_authorized }]。 */
  function normalizeAdminPermissions(list) {
    if (!Array.isArray(list)) return undefined
    return list
      .filter((item) => item && typeof item === 'object' && String(item.permission ?? '').length > 0)
      .map((item) => ({
        permission: String(item.permission),
        group_authorized: item.group_authorized === true || item.enabled === true,
      }))
  }

  function botRoleLabel(role) {
    return { owner: '群主', admin: '管理员', member: '普通成员' }[String(role ?? '')] || (String(role ?? '') || '未知')
  }

  function botPermissionLabel(permission) {
    return {
      remove_member: '移除成员',
      recall_others_message: '撤回他人消息',
      at_all_members: '@全体成员',
    }[String(permission ?? '')] || String(permission ?? '')
  }

  function recvScopeLabel(scope) {
    return {
      all: '接收全部消息',
      only_mention: '仅 @机器人 消息',
      mention_and_context: '@机器人 及上下文',
    }[String(scope ?? '')] || (String(scope ?? '') || '未知')
  }

  /** 官方 bot_state 响应 → 一句话摘要（权限自检 / 群信息共用）。 */
  function botStateText(st) {
    if (!st || typeof st !== 'object') return '未返回状态'
    const role = botRoleLabel(st.member_role)
    const proactive = typeof st.allow_proactive_msg === 'boolean'
      ? (st.allow_proactive_msg ? '允许' : '未开启')
      : '未知'
    const parts = [`身份：${role}`, `主动消息：${proactive}`, `接收范围：${recvScopeLabel(st.recv_msg_setting)}`]
    const perms = Array.isArray(st.admin_permissions) ? st.admin_permissions : []
    if (perms.length > 0) {
      const yes = perms.filter((p) => p && p.group_authorized === true).map((p) => botPermissionLabel(p.permission))
      const no = perms.filter((p) => p && p.group_authorized !== true).map((p) => botPermissionLabel(p.permission))
      parts.push(`已授权：${yes.length > 0 ? yes.join('、') : '无'}`)
      if (no.length > 0) parts.push(`未授权：${no.join('、')}`)
    }
    return parts.join('；')
  }

  /** 把官方 bot_state 响应写进 state.botStates（跨重启保留，/状态、群信息、权限自检共用）。 */
  function rememberBotState(groupOpenid, patch = {}) {
    const openid = String(groupOpenid ?? '').trim()
    if (openid.length === 0) return null
    const prev = state.botStates[openid] && typeof state.botStates[openid] === 'object' ? state.botStates[openid] : {}
    const next = { ...prev }
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue
      next[key] = value
    }
    next.at = new Date().toISOString()
    state.botStates[openid] = next
    persistState()
    return next
  }

  /**
   * 处理官方 2026-12-11 新增的 4 类机器人状态事件：
   * GROUP_MEMBER_ROLE_CHANGE / GROUP_BOT_PERMISSION_CHANGE /
   * GROUP_BOT_PROACTIVE_MSG_CHANGE / GROUP_BOT_RECV_SCOPE_CHANGE。
   * 只更新缓存 + 写运行日志，不主动发消息。
   */
  function handleBotStateEvent(event) {
    const type = String(event?.type ?? '')
    const data = event?.data ?? {}
    const groupOpenid = String(data?.group_openid ?? '').trim()
    if (groupOpenid.length === 0) return
    const groupName = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)?.name || groupOpenid
    const log = (text) => {
      appendLog({ at: new Date().toISOString(), scope: 'group', openid: groupOpenid, name: groupName, text, ok: true, kind: 'bot-state' })
      logger.info(`qq-free: ${groupName} ${text}`)
    }
    if (type === 'GROUP_MEMBER_ROLE_CHANGE') {
      const role = String(data?.member_role ?? '')
      const previous = String(data?.previous_member_role ?? '')
      rememberBotState(groupOpenid, {
        role,
        adminPermissions: normalizeAdminPermissions(data?.admin_permissions),
      })
      const memberOpenid = String(data?.member_openid ?? '')
      if (memberOpenid.length > 0 && role.length > 0) {
        const record = state.members.find((item) => item.groupOpenid === groupOpenid && item.openid === memberOpenid)
        if (record) {
          record.role = role
          persistState()
        }
      }
      log(`机器人群角色变更：${botRoleLabel(previous)} → ${botRoleLabel(role)}`)
      return
    }
    if (type === 'GROUP_BOT_PERMISSION_CHANGE') {
      const prev = state.botStates?.[groupOpenid]?.adminPermissions
      const merged = new Map()
      for (const item of Array.isArray(prev) ? prev : []) merged.set(String(item.permission ?? ''), item.group_authorized === true)
      const changes = Array.isArray(data?.changes) ? data.changes : []
      for (const change of changes) {
        const permission = String(change?.permission ?? '').trim()
        if (permission.length === 0) continue
        merged.set(permission, change?.enabled === true)
      }
      const adminPermissions = [...merged.entries()]
        .filter(([permission]) => permission.length > 0)
        .map(([permission, groupAuthorized]) => ({ permission, group_authorized: groupAuthorized }))
      rememberBotState(groupOpenid, { adminPermissions })
      const text = changes
        .map((change) => `${botPermissionLabel(change?.permission)}${change?.enabled === true ? '开启' : '关闭'}`)
        .join('、')
      log(`机器人管理员权限变更：${text || '已更新'}`)
      return
    }
    if (type === 'GROUP_BOT_PROACTIVE_MSG_CHANGE') {
      const allow = data?.allow_proactive_msg === true
      rememberBotState(groupOpenid, { allowProactiveMsg: allow })
      log(`机器人主动消息：${allow ? '群主已允许' : '已关闭'}${data?.previous_allow_proactive_msg === true && !allow ? '（之前允许）' : ''}`)
      return
    }
    if (type === 'GROUP_BOT_RECV_SCOPE_CHANGE') {
      const scope = String(data?.recv_msg_setting ?? '')
      rememberBotState(groupOpenid, { recvScope: scope })
      log(`机器人接收消息范围：${recvScopeLabel(scope)}${scope === 'all' ? '' : '（非全量消息时读不到所有群消息，违禁词/撤回复述会受影响）'}`)
      return
    }
  }

  /** 官方群 openid → OneBot/QQ 群号：先用手动映射，再按群名精确/包含匹配。 */
  function napcatGroupIdFor(target, groups, manualMap = {}) {
    const manual = String(manualMap[target.openid] ?? '').trim()
    if (manual.length > 0) return manual
    const learned = String(state.napcatGroupMap?.[target.openid] ?? '').trim()
    if (learned.length > 0 && groups.some((group) => String(group?.group_id ?? '') === learned)) return learned
    const name = normalizeGroupName(target.name)
    if (name.length === 0) return ''
    let hit = groups.find((group) => normalizeGroupName(group?.group_name) === name)
    if (!hit) {
      hit = groups.find((group) => {
        const other = normalizeGroupName(group?.group_name)
        return other.length > 0 && (other.includes(name) || name.includes(other))
      })
    }
    return hit ? String(hit.group_id ?? '') : ''
  }

  /**
   * 群 openid → QQ 群号（消歧版）：同名群时用「成员 QQ号 / 昵称重合度」判断是哪个群。
   * 判断成功会记住映射（state.napcatGroupMap）；判断不出来就返回空，宁可不猜。
   */
  async function resolveNapcatGroupIdSmart(target, groups) {
    if (!target) return ''
    const cached = String(state.napcatGroupMap?.[target.openid] ?? '').trim()
    if (cached.length > 0 && groups.some((group) => String(group?.group_id ?? '') === cached)) return cached
    const name = normalizeGroupName(target.name)
    if (name.length === 0) return ''
    const remember = (groupId) => {
      if (groupId.length === 0) return
      state.napcatGroupMap[target.openid] = groupId
      persistState()
    }
    const exact = groups.filter((group) => normalizeGroupName(group?.group_name) === name)
    let candidates = exact
    if (candidates.length === 0) {
      candidates = groups.filter((group) => {
        const other = normalizeGroupName(group?.group_name)
        return other.length > 0 && (other.includes(name) || name.includes(other))
      })
    }
    if (candidates.length === 0) return ''
    if (candidates.length === 1) {
      const only = String(candidates[0].group_id ?? '')
      remember(only)
      return only
    }
    // 同名多群：按已知成员的 QQ号（权重 5）和昵称（权重 1）算重合度
    const known = state.members.filter((item) => item.groupOpenid === target.openid)
    const knownQq = new Set(known.map((item) => String(item.qq ?? '').trim()).filter((qq) => /^\d{5,}$/.test(qq)))
    const knownNames = new Set(known.map((item) => normalizeNameLoose(item.name)).filter((item) => item.length > 0))
    const scores = []
    for (const candidate of candidates) {
      const groupId = String(candidate.group_id ?? '')
      let score = 0
      try {
        const members = await napcatClient.listMembers(groupId)
        for (const member of members) {
          if (knownQq.has(String(member.user_id ?? ''))) score += 5
          const memberName = normalizeNameLoose(member.card) || normalizeNameLoose(member.nickname)
          if (memberName.length > 0 && knownNames.has(memberName)) score += 1
        }
      } catch {
        score = -1
      }
      scores.push({ groupId, score })
    }
    scores.sort((a, b) => b.score - a.score)
    const best = scores[0]
    if (!best || best.score <= 0) return ''
    if (scores.length > 1 && scores[1].score === best.score) {
      logger.warn(`qq-free: 群 "${target.name}" 有多个同名 QQ 群，无法判断是哪一个（候选：${candidates.map((group) => group.group_id).join('、')}）`)
      return ''
    }
    remember(best.groupId)
    logger.info(`qq-free: 同名群消歧："${target.name}" → QQ 群 ${best.groupId}（重合度 ${best.score}）`)
    return best.groupId
  }

  /**
   * 用 OneBot 的成员列表补全本地成员昵称：
   * 官方事件不带昵称，靠「入群时间」（GROUP_MEMBER_ADD timestamp == OneBot join_time）
   * 把 openid 记录和 QQ 成员对上，再写入 nickname/card。只读、绝不发消息。
   */
  async function syncMemberNamesFromNapCat() {
    // 只读、按需调用（手动「同步群成员/同步成员昵称/重新检查恢复」）：不自动整表拉取。
    const napcatStatus = napcatClient.status()
    if (napcatStatus.connected !== true) {
      throw new Error('OneBot 未连接：请先在电脑上用 QQ 扫码登录 OneBot，并确认 OneBot WebSocket 地址（默认 ws://127.0.0.1:3001）')
    }
    const groups = await napcatGroups()
    const manualMap = state.napcatGroupMap && typeof state.napcatGroupMap === 'object' ? state.napcatGroupMap : {}
    let updated = 0
    let enriched = 0
    let candidates = 0
    const mapped = []
    const unmatched = []
    for (const target of state.targets.filter((item) => item.scope === 'group')) {
      const groupId = napcatGroupIdFor(target, groups, manualMap)
      if (groupId.length === 0) {
        unmatched.push(target.name)
        continue
      }
      let members = []
      try {
        members = await napcatClient.listMembers(groupId)
      } catch (error) {
        unmatched.push(`${target.name}（读取失败：${error instanceof Error ? error.message : String(error)}）`)
        continue
      }
      mapped.push({ groupOpenid: target.openid, groupName: target.name, groupId, count: members.length, updated: 0, enriched: 0 })
      const groupStartUpdated = updated
      const groupStartEnriched = enriched
      const localRecords = state.members.filter((record) => record.groupOpenid === target.openid)
      const byJoin = new Map()
      for (const record of localRecords) {
        const seconds = joinTimeSeconds(state.memberJoins[`${target.openid}:${record.openid}`])
        if (seconds <= 0) continue
        if (!byJoin.has(seconds)) byJoin.set(seconds, [])
        byJoin.get(seconds).push(record)
      }
      const applyMeta = (record, member) => {
        const realName = String(member.card ?? '').trim() || String(member.nickname ?? '').trim()
        let changed = false
        // 群名片 / QQ 昵称改过之后要同步成最新名字（以前只在空名时才写，改名后后台一直是旧名）
        if (realName.length > 0 && String(record.name ?? '').trim() !== realName) {
          record.name = realName.slice(0, 80)
          updated += 1
          changed = true
        }
        const qq = String(member.user_id ?? '').trim()
        if (qq.length > 0 && String(record.qq ?? '') !== qq) { record.qq = qq; changed = true }
        const level = Number(member.level)
        if (Number.isFinite(level) && record.level !== level) { record.level = level; changed = true }
        const qqLevel = Number(member.qq_level)
        if (Number.isFinite(qqLevel) && qqLevel > 0 && record.qqLevel !== qqLevel) { record.qqLevel = qqLevel; changed = true }
        if (changed) enriched += 1
      }
      const matched = new Set()
      for (const member of members) {
        const joinTime = Number(member?.join_time) || 0
        if (joinTime <= 0) continue
        let record = null
        // 同一秒可能有多人入群，只在唯一匹配时写入，避免认错人
        for (let delta = -2; delta <= 2; delta += 1) {
          const bucket = byJoin.get(joinTime + delta)
          if (bucket && bucket.length === 1) {
            record = bucket[0]
            break
          }
        }
        if (record === null) continue
        candidates += 1
        matched.add(record.openid)
        applyMeta(record, member)
      }
      // 入群时间对不上的（例如 bot 离线期间入群、或本地没记录入群时间），
      // 再用唯一昵称补齐 QQ 号/等级；重名时不写，避免认错人。
      const byName = new Map()
      for (const member of members) {
        const displayName = String(member.card ?? '').trim() || String(member.nickname ?? '').trim()
        const key = normalizeGroupName(displayName)
        if (key.length === 0) continue
        if (!byName.has(key)) byName.set(key, [])
        byName.get(key).push(member)
      }
      for (const record of localRecords) {
        if (record.qq) continue
        const key = normalizeGroupName(record.name)
        if (key.length === 0) continue
        const bucket = byName.get(key)
        if (!bucket || bucket.length !== 1) continue
        applyMeta(record, bucket[0])
      }
      // 群名片和 QQ 昵称经常差一个 emoji / 装饰字符：再用宽松归一化匹配一次（仍要求唯一）
      const byNameLoose = new Map()
      for (const member of members) {
        const keys = new Set([
          normalizeNameLoose(member.card),
          normalizeNameLoose(member.nickname),
        ])
        for (const key of keys) {
          if (key.length === 0) continue
          if (!byNameLoose.has(key)) byNameLoose.set(key, [])
          byNameLoose.get(key).push(member)
        }
      }
      for (const record of localRecords) {
        if (record.qq) continue
        const key = normalizeNameLoose(record.name)
        if (key.length === 0) continue
        const bucket = byNameLoose.get(key)
        if (!bucket || bucket.length !== 1) continue
        applyMeta(record, bucket[0])
      }
      // 机器人自己的官方成员记录：名字等于 OneBot 登录昵称的，直接对应登录的 QQ 号
      const selfUin = String(napcatStatus.loginUser ?? '').trim()
      const selfNickLoose = normalizeNameLoose(napcatStatus.loginNickname ?? '')
      if (selfUin.length > 0 && selfNickLoose.length > 0) {
        const selfMember = members.find((item) => String(item.user_id ?? '') === selfUin) ?? null
        for (const record of localRecords) {
          if (record.qq) continue
          if (normalizeNameLoose(record.name) !== selfNickLoose) continue
          if (selfMember !== null) applyMeta(record, selfMember)
          else record.qq = selfUin
        }
      }
      // 本地已有 QQ 号的成员：直接按 QQ 号对上，补名字/等级
      const byQq = new Map()
      for (const member of members) {
        const qq = String(member.user_id ?? '')
        if (qq.length > 0) byQq.set(qq, member)
      }
      for (const record of localRecords) {
        if (matched.has(record.openid) && record.qq) continue
        const qq = String(record.qq ?? '')
        if (qq.length === 0) continue
        const member = byQq.get(qq)
        if (member) applyMeta(record, member)
      }
      // 还没有 QQ 号的记录：用「最近发言时间」和 OneBot 的 last_sent_time 对上（±5 秒且唯一）
      const byLastSent = new Map()
      for (const member of members) {
        const seconds = Number(member.last_sent_time) || 0
        if (seconds <= 0) continue
        if (!byLastSent.has(seconds)) byLastSent.set(seconds, [])
        byLastSent.get(seconds).push(member)
      }
      for (const record of localRecords) {
        if (record.qq) continue
        const activity = state.memberActivity[`${target.openid}:${record.openid}`]
        const lastSeconds = joinTimeSeconds(activity?.lastAt)
        if (lastSeconds <= 0) continue
        let member = null
        for (let delta = -5; delta <= 5; delta += 1) {
          const bucket = byLastSent.get(lastSeconds + delta)
          if (bucket && bucket.length === 1) { member = bucket[0]; break }
        }
        if (member) applyMeta(record, member)
      }
      mapped[mapped.length - 1].updated = updated - groupStartUpdated
      // 列表接口的 qq_level 经常是 0：对已经匹配到 QQ 号的记录，单独取成员详情补真实 QQ 等级 / 本群等级
      let detailFetches = 0
      for (const record of localRecords) {
        const qq = String(record.qq ?? '').trim()
        if (!/^\d{5,}$/.test(qq)) continue
        if (qqLevelKnown(record.qqLevel) && Number.isFinite(Number(record.level))) continue
        if (detailFetches >= 400) break
        detailFetches += 1
        try {
          const info = await napcatClient.getMemberInfo(groupId, qq)
          if (info) {
            const qqLevelValue = Number(info.qq_level)
            // 0 也是有效等级（新号/活跃天数不足），详情返回 0 就按 Lv 0 记
            if (Number.isFinite(qqLevelValue) && qqLevelValue >= 0) {
              if (record.qqLevel !== qqLevelValue) {
                record.qqLevel = qqLevelValue
                enriched += 1
              }
              state.napcatLevels[qq] = qqLevelValue
            }
            const levelValue = Number(info.level)
            if (Number.isFinite(levelValue) && record.level !== levelValue) {
              record.level = levelValue
              enriched += 1
            }
          }
        } catch {
          // 单条失败不影响整体同步
        }
      }
      mapped[mapped.length - 1].enriched = enriched - groupStartEnriched
      persistState()
    }
    appendLog({
      at: new Date().toISOString(),
      scope: 'system',
      name: 'NapCat 同步',
      text: `用 NapCat 同步成员：补全昵称 ${updated} 个、补齐 QQ号/等级 ${enriched} 个（匹配群 ${mapped.length} 个，未匹配 ${unmatched.length} 个）`,
      ok: true,
      kind: 'member-names',
    })
    return { updated, enriched, candidates, mapped, unmatched }
  }

  /**
   * OneBot 群成员完整名单（只读，用于成员管理展示；只在内存缓存 5 分钟）。
   * 注意：OneBot 只有 QQ 号，没有官方 openid，所以这份名单不能用于 @ 或踢人。
   */
  const napcatRosterCache = new Map()
  const applyKnownLevels = (members) => {
    for (const member of members) {
      if (member.qqLevel === null && member.qq) {
        const known = state.napcatLevels[member.qq]
        if (qqLevelKnown(known)) member.qqLevel = Number(known)
      }
    }
    return members
  }
  /**
   * OneBot 状态文本（群里 @机器人 /状态 和主网页共用同一份数据）。
   * 常开能力：不需要权限、不受群功能开关影响。
   * 同时展示「连接状态」和 OneBot 自身的状态（get_status：online/good/收发统计）。
   */
  function oneBotStatusText() {
    const st = napcatClient.status()
    const connected = st.connected === true
    const running = st.running === true
    const state = connected ? '已连接' : (running ? '连接中 / 未连接' : '未启用')
    const lines = ['🤖 OneBot 状态', `连接：${state}`]
    if (connected) {
      const online = st.online === true
      lines.push(`OneBot 在线：${online ? '是' : '否'}${st.good === false ? '（good=false）' : ''}`)
      const stat = st.oneBotStat ?? null
      if (stat !== null) {
        lines.push(`已收消息：${Number(stat.messageReceived) || 0} 条 · 已发消息：${Number(stat.messageSent) || 0} 条`)
        if (Number(stat.lastMessageTime) > 0) {
          lines.push(`最后消息：${new Date(Number(stat.lastMessageTime) * 1000).toLocaleString('zh-CN', { hour12: false })}`)
        }
      }
      const version = st.oneBotVersion ?? null
      if (version !== null && (String(version.appName ?? '').length > 0 || String(version.appVersion ?? '').length > 0)) {
        lines.push(`实现：${[version.appName, version.appVersion].filter(Boolean).join(' ')}${String(version.protocolVersion ?? '').length > 0 ? `（${version.protocolVersion}）` : ''}`)
      }
    }
    if (String(st.loginUser ?? '').length > 0) {
      lines.push(`登录：${String(st.loginNickname ?? '').trim() || '未知'}（${st.loginUser}）`)
    }
    lines.push(`地址：${String(st.wsUrl ?? st.url ?? '').trim() || '未配置'}`)
    // 「已收消息事件」是插件收到的群消息事件缓存数，不是 OneBot 的 get_status 统计
    const events = { messages: Array.isArray(napcatEventCache?.messages) ? napcatEventCache.messages.length : 0 }
    lines.push(`已收消息事件：${Number(events.messages) || 0} 条`)
    if (Number(st.calls) > 0) lines.push(`接口调用：${Number(st.calls)} 次`)
    if (String(st.lastConnectedAt ?? '').length > 0) {
      const at = new Date(st.lastConnectedAt)
      if (!Number.isNaN(at.getTime())) lines.push(`上次连接：${at.toLocaleString('zh-CN', { hour12: false })}`)
    }
    if (String(st.lastError ?? '').length > 0) lines.push(`错误：${st.lastError}`)
    const official = chatChannel.status?.()
    if (official && typeof official.state === 'string') {
      lines.push(`官方通道：${official.state === 'connected' ? '已连接' : official.state}`)
    }
    return lines.join('\n')
  }

  /**
   * 群成员名单（只读）。
   *
   * 只在「手动同步群成员 / 加载群成员名单 / 入群欢迎补资料 / 获取信息 / 沉默清理」时按需拉取；
   * 连接 OneBot、打开网页都不会自动整表拉取（用户要求：不主动加载群成员）。
   */
  async function napcatRosterFor(groupOpenid, { force = false, levels = false } = {}) {
    if (napcatClient.status().connected !== true) return null
    const cached = napcatRosterCache.get(groupOpenid)
    if (cached && !force) return applyKnownLevels(cached.members)
    const groups = await napcatGroups()
    const target = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)
    const groupId = target ? await resolveNapcatGroupIdSmart(target, groups) : ''
    if (groupId.length === 0) return null
    const list = await napcatClient.listMembers(groupId)
    const members = list.slice(0, 5000).map((member) => ({
      qq: String(member.user_id ?? ''),
      name: String(member.card ?? '').trim() || String(member.nickname ?? '').trim(),
      level: Number.isFinite(Number(member.level)) ? Number(member.level) : null,
      qqLevel: Number.isFinite(Number(member.qq_level)) && Number(member.qq_level) > 0 ? Number(member.qq_level) : null,
      joinAt: Number(member.join_time) > 0 ? new Date(Number(member.join_time) * 1000).toISOString() : '',
      role: String(member.role ?? 'member'),
    }))
    // 成员列表接口的 qq_level 恒为 0，只有成员详情才有真实 QQ 等级。
    // 按需补全（最多 200 人，并发 30），避免打开网页时长时间等待。
    if (levels) {
      const missing = members.filter((member) => member.qq.length > 0 && member.qqLevel === null).slice(0, 200)
      let cursor = 0
      const worker = async () => {
        while (cursor < missing.length) {
          const member = missing[cursor]
          cursor += 1
          try {
            const info = await napcatClient.getMemberInfo(groupId, member.qq)
            let qqLevel = NaN
            if (info) {
              const value = Number(info.qq_level)
              // 0 也是有效等级（新号/活跃天数不足）
              if (Number.isFinite(value) && value >= 0) qqLevel = value
              const level = Number(info.level)
              if (Number.isFinite(level)) member.level = level
            }
            if (!qqLevelKnown(qqLevel)) {
              // 成员详情没拿到时才用资料卡查一次
              try {
                const stranger = await napcatClient.getStrangerInfo(member.qq)
                const raw = stranger?.qqLevel ?? stranger?.qq_level ?? stranger?.level
                if (raw !== undefined && raw !== null && raw !== '') {
                  const value = Number(raw)
                  if (Number.isFinite(value) && value >= 0) qqLevel = value
                }
              } catch {
                // 保持未知
              }
            }
            if (qqLevelKnown(qqLevel)) {
              member.qqLevel = Number(qqLevel)
              state.napcatLevels[member.qq] = Number(qqLevel)
            }
          } catch {
            // 单个详情失败就保持未知
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(30, Math.max(1, missing.length)) }, worker))
      applyKnownLevels(members)
    }
    napcatRosterCache.set(groupOpenid, { at: Date.now(), members })
    return members
  }

  /** 「同步群成员」后自动在后台补全所有群的 QQ 资料卡等级（每群最多 200 人，结果持久缓存）。 */
  const levelSync = { running: false, done: 0, total: 0, groups: 0, startedAt: 0, finishedAt: 0, error: '' }
  let levelSyncTask = null
  async function syncAllQqLevels() {
    if (levelSyncTask !== null || napcatClient.status().connected !== true) return { ...levelSync }
    levelSyncTask = (async () => {
      Object.assign(levelSync, { running: true, done: 0, total: 0, groups: 0, startedAt: Date.now(), finishedAt: 0, error: '' })
      try {
        const groups = await napcatGroups()
        const manualMap = state.napcatGroupMap && typeof state.napcatGroupMap === 'object' ? state.napcatGroupMap : {}
        for (const target of state.targets.filter((item) => item.scope === 'group')) {
          const groupId = napcatGroupIdFor(target, groups, manualMap)
          if (groupId.length === 0) continue
          let list = []
          try {
            list = await napcatClient.listMembers(groupId)
          } catch {
            continue
          }
          const slice = list.slice(0, 5000)
          levelSync.groups += 1
          levelSync.total += slice.length
          const missing = slice.filter((member) => String(member.user_id ?? '').length > 0
            && !qqLevelKnown(state.napcatLevels[String(member.user_id)]))
          let cursor = 0
          const worker = async () => {
            while (cursor < missing.length) {
              const member = missing[cursor]
              cursor += 1
              const qq = String(member.user_id)
              try {
                const info = await napcatClient.getMemberInfo(groupId, qq)
                let value = NaN
                if (info) {
                  const v = Number(info.qq_level)
                  if (Number.isFinite(v) && v >= 0) value = v
                }
                if (!qqLevelKnown(value)) {
                  try {
                    const stranger = await napcatClient.getStrangerInfo(qq)
                    const raw = stranger?.qqLevel ?? stranger?.qq_level ?? stranger?.level
                    if (raw !== undefined && raw !== null && raw !== '') {
                      const fallbackValue = Number(raw)
                      if (Number.isFinite(fallbackValue) && fallbackValue >= 0) value = fallbackValue
                    }
                  } catch {
                    // 资料卡也失败就跳过
                  }
                }
                if (qqLevelKnown(value)) state.napcatLevels[qq] = Number(value)
              } catch {
                // 单个失败跳过
              }
              levelSync.done += 1
            }
          }
          await Promise.all(Array.from({ length: Math.min(30, Math.max(1, missing.length)) }, worker))
          levelSync.done += slice.length - missing.length
          persistState()
        }
      } catch (error) {
        levelSync.error = error instanceof Error ? error.message : String(error)
      } finally {
        levelSync.running = false
        levelSync.finishedAt = Date.now()
        levelSyncTask = null
        persistState()
        appendLog({
          at: new Date().toISOString(),
          scope: 'system',
          name: 'QQ等级补全',
          text: `已完成 ${levelSync.done}/${levelSync.total} 人的 QQ 资料卡等级补全（${levelSync.groups} 个群）`,
          ok: levelSync.error.length === 0,
          kind: 'member-levels',
        })
      }
    })()
    return { ...levelSync }
  }

  /**
   * 「同步群成员」统一入口：OneBot 已连接时用只读 OneBot（补昵称/QQ号/等级，不再打 11253 接口）；
   * OneBot 未连接时才退回官方成员列表接口。
   */
  async function syncMembersSmart(groupOpenid) {
    if (napcatClient.status().connected === true) {
      const result = await syncMemberNamesFromNapCat()
      const mapped = (result.mapped || []).find((item) => item.groupOpenid === groupOpenid)
      napcatRosterCache.delete(groupOpenid)
      // 手动同步只更新名单里的昵称/QQ号/等级，不再并发补全所有群的 QQ 资料卡等级
      return {
        synced: mapped ? (mapped.updated || 0) + (mapped.enriched || 0) : 0,
        updated: mapped?.updated ?? 0,
        enriched: mapped?.enriched ?? 0,
        napcatMembers: mapped?.count ?? 0,
        groupsSynced: (result.mapped || []).length,
        totalNapcatMembers: (result.mapped || []).reduce((sum, item) => sum + (Number(item.count) || 0), 0),
        viaNapcat: true,
        matchedGroup: Boolean(mapped),
        groupName: mapped?.groupName ?? '',
        levelSync: { ...levelSync },
      }
    }
    const synced = await syncGroupMembers(groupOpenid)
    return { synced, viaNapcat: false }
  }

  /**
   * 查某个成员的 QQ号 / 群等级：优先用本地 OneBot 同步结果，缺失时按群名+入群时间/唯一昵称
   * 现查一次并写回成员记录。只读，不发消息。
   */
  /** OneBot 群列表缓存 60 秒，避免每条消息都拉一次。 */
  let napcatGroupsCache = { at: 0, groups: [] }
  /** OneBot 群列表里的群名是 QQ 最新名称：同步回后台（只改名字，不动其它设置）。 */
  function applyOneBotGroupNames(groups) {
    if (!Array.isArray(groups) || groups.length === 0) return 0
    let changed = 0
    const list = groups.filter((group) => group && String(group.group_name ?? '').trim().length > 0)
    for (const target of state.targets.filter((item) => item.scope === 'group')) {
      const mappedId = String(state.napcatGroupMap?.[target.openid] ?? '').trim()
      let group = mappedId.length > 0
        ? list.find((item) => String(item.group_id ?? '') === mappedId)
        : null
      if (!group) {
        const name = normalizeGroupName(target.name)
        if (name.length > 0) {
          group = list.find((item) => normalizeGroupName(item.group_name) === name)
          if (!group) {
            const fuzzy = list.filter((item) => {
              const other = normalizeGroupName(item.group_name)
              return other.length > 0 && (other.includes(name) || name.includes(other))
            })
            if (fuzzy.length === 1) group = fuzzy[0]
          }
        }
      }
      if (!group) continue
      const nextName = String(group.group_name).trim().slice(0, 60)
      if (nextName.length === 0 || nextName === target.name) continue
      logger.info(`qq-free: 群名已同步 ${target.name || '（空）'} → ${nextName}`)
      target.name = nextName
      target.nameResolved = true
      changed += 1
    }
    if (changed > 0) persistState()
    return changed
  }

  /** OneBot 群号 → 官方群 openid（先用记住的映射，再按缓存群名匹配）。 */
  function openidForOneBotGroupId(groupId) {
    const id = String(groupId ?? '').trim()
    if (id.length === 0) return ''
    const mapped = Object.entries(state.napcatGroupMap ?? {}).find(([, gid]) => String(gid) === id)?.[0]
    if (mapped && state.targets.some((item) => item.scope === 'group' && item.openid === mapped)) return mapped
    const group = (napcatGroupsCache.groups ?? []).find((item) => String(item?.group_id ?? '') === id)
    if (group) {
      const name = normalizeGroupName(group.group_name)
      const target = state.targets.find((item) => item.scope === 'group' && normalizeGroupName(item.name) === name)
      if (target) return target.openid
    }
    return ''
  }

  /** 用 OneBot 事件/资料里的最新昵称更新成员记录（改了群名片/QQ 昵称后后台不再显示旧名）。 */
  function updateMemberNameFromOneBot(groupId, userId, name) {
    const text = String(name ?? '').trim()
    const uin = String(userId ?? '').trim()
    if (text.length === 0 || uin.length === 0) return false
    const groupOpenid = openidForOneBotGroupId(groupId)
    if (groupOpenid.length === 0) return false
    const record = state.members.find((item) => item.groupOpenid === groupOpenid && String(item.qq ?? '') === uin)
    if (!record || String(record.name ?? '').trim() === text) return false
    record.name = text.slice(0, 80)
    persistState()
    return true
  }

  /** OneBot 群名变更通知 / 群名片变更通知。 */
  function handleOneBotNameNotice(event) {
    try {
      if (event?.notice_type === 'group_card') {
        updateMemberNameFromOneBot(event.group_id, event.user_id, event.card_new ?? event.card ?? event.nickname ?? '')
        return
      }
      if (event?.notice_type === 'group_name' || event?.notice_type === 'group_name_change') {
        const groupId = String(event.group_id ?? '').trim()
        const nextName = String(event.group_name ?? event.group_name_new ?? event.new_group_name ?? '').trim().slice(0, 60)
        const groupOpenid = openidForOneBotGroupId(groupId)
        if (groupOpenid.length === 0 || nextName.length === 0) return
        const target = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)
        if (target && target.name !== nextName) {
          logger.info(`qq-free: 群名已更新 ${target.name || '（空）'} → ${nextName}`)
          target.name = nextName
          target.nameResolved = true
          persistState()
        }
      }
    } catch {
      // 改名通知失败不影响主流程
    }
  }

  let namesSyncBusy = false
  /** 定时把后台群名 / 成员名对齐 QQ 最新名称（只读 OneBot，不改群）。 */
  async function refreshNamesFromOneBot() {
    if (namesSyncBusy || napcatClient.status().connected !== true) return null
    namesSyncBusy = true
    try {
      await napcatGroups() // 群名刷新（缓存过期时拉最新群列表）
      const result = await syncMemberNamesFromNapCat()
      if ((result?.updated || 0) > 0) logger.info(`qq-free: 已自动同步群名/成员名 ${result.updated} 条`)
      return result
    } catch (error) {
      logger.warn(`qq-free: 自动同步群名/成员名失败 ${error instanceof Error ? error.message : String(error)}`)
      return null
    } finally {
      namesSyncBusy = false
    }
  }

  async function napcatGroups() {
    if (Date.now() - napcatGroupsCache.at < 60_000) return napcatGroupsCache.groups
    const groups = await napcatClient.listGroups()
    napcatGroupsCache = { at: Date.now(), groups }
    // 顺手把后台群名对齐 QQ 最新群名（后台改名/QQ 改名都能追上）
    try { applyOneBotGroupNames(groups) } catch { /* 改名失败不影响主流程 */ }
    return groups
  }

  /** 从 OneBot 群消息事件里按「同群 + 相同文本 + 时间接近」找发消息人的 QQ 号。 */
  function stripMentionText(value) {
    return String(value ?? '')
      .replace(/<@!?[^>]+>/g, '')
      .replace(/\[CQ:[^\]]*\]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  }
  async function napcatQqFromMessage(groupOpenid, content, eventTime) {
    if (napcatClient.status().connected !== true) return ''
    const text = stripMentionText(content)
    if (text.length === 0) return ''
    const groups = await napcatGroups()
    const target = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)
    const groupId = target ? await resolveNapcatGroupIdSmart(target, groups) : ''
    if (groupId.length === 0) return ''
    const parsed = Date.parse(String(eventTime ?? ''))
    const seconds = Number.isFinite(parsed) ? parsed / 1000 : (Number(eventTime) || 0)
    const candidates = napcatEventCache.messages.filter((item) => item.groupId === String(groupId)
      && stripMentionText(item.text) === text
      && (seconds <= 0 || Math.abs(item.time - seconds) <= 15))
    if (candidates.length === 0) return ''
    return String(candidates[candidates.length - 1].userId ?? '')
  }

  /** 成员发言时自动把 openid 绑到 OneBot 的 QQ 号/等级（只在内存里补，不发消息）。 */
  const memberLevelAttempts = new Map()
  async function bindMemberFromMessage(data) {
    if (napcatClient.status().connected !== true) return
    if (String(data.content ?? '').trim().length === 0) return
    const record = state.members.find((item) => item.groupOpenid === data.groupOpenid && item.openid === data.memberOpenid)
    if (!record || String(record.qq ?? '').length > 0) return
    const qq = await napcatQqFromMessage(data.groupOpenid, data.content, data.timestamp).catch(() => '')
    if (!/^\d{5,}$/.test(qq)) return
    record.qq = qq
    // 同一个人 5 分钟内只补一次等级（避免每条消息都去问 OneBot）
    const attemptKey = `${data.groupOpenid}:${data.memberOpenid}`
    const now = Date.now()
    if (now - (Number(memberLevelAttempts.get(attemptKey)) || 0) < 5 * 60_000) {
      persistState()
      return
    }
    memberLevelAttempts.set(attemptKey, now)
    if (memberLevelAttempts.size > 3000) memberLevelAttempts.clear()
    try {
      const groups = await napcatGroups()
      const groupTarget = state.targets.find((item) => item.scope === 'group' && item.openid === data.groupOpenid)
      const groupId = groupTarget ? await resolveNapcatGroupIdSmart(groupTarget, groups) : ''
      if (groupId.length > 0) {
        const info = await napcatClient.getMemberInfo(groupId, qq)
        if (info) {
          const level = Number(info.level)
          const qqLevel = Number(info.qq_level)
          if (Number.isFinite(level)) record.level = level
          // 0 也是有效等级（新号/活跃天数不足）
          if (Number.isFinite(qqLevel) && qqLevel >= 0) record.qqLevel = qqLevel
          const name = String(info.card ?? '').trim() || String(info.nickname ?? '').trim()
          if (name.length > 0 && String(record.name ?? '').trim() !== name) record.name = name.slice(0, 80)
        }
      }
    } catch {
      // 群成员详情失败时继续尝试资料卡
    }
    if (!qqLevelKnown(record.qqLevel)) {
      try {
        const stranger = await napcatClient.getStrangerInfo(qq)
        const raw = stranger?.qqLevel ?? stranger?.qq_level ?? stranger?.level
        if (raw !== undefined && raw !== null && raw !== '') {
          const value = Number(raw)
          if (Number.isFinite(value) && value >= 0) record.qqLevel = value
        }
      } catch {
        // 忽略
      }
    }
    if (qqLevelKnown(record.qqLevel)) state.napcatLevels[qq] = Number(record.qqLevel)
    persistState()
  }

  async function napcatMemberMeta(groupOpenid, memberOpenid, hintName = '') {
    const record = state.members.find((item) => item.groupOpenid === groupOpenid && item.openid === memberOpenid)
    const fallback = record ? { qq: record.qq, level: record.level, qqLevel: record.qqLevel, name: record.name } : null
    if (napcatClient.status().connected !== true) return fallback
    const groups = await napcatGroups()
    const groupTarget = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)
    const groupId = groupTarget ? await resolveNapcatGroupIdSmart(groupTarget, groups) : ''
    if (groupId.length === 0) return fallback
    const members = await napcatClient.listMembers(groupId)
    let match = null
    const joinSeconds = joinTimeSeconds(state.memberJoins[`${groupOpenid}:${memberOpenid}`])
    if (joinSeconds > 0) {
      const found = members.filter((member) => Math.abs((Number(member?.join_time) || 0) - joinSeconds) <= 2)
      if (found.length === 1) match = found[0]
    }
    // 没有入群时间时按名字匹配（群名片/昵称都算），同名多人时不猜
    if (match === null) {
      const nameKeys = new Set()
      for (const value of [record?.name, hintName]) {
        const key = normalizeGroupName(value)
        if (key.length > 0) nameKeys.add(key)
      }
      if (nameKeys.size > 0) {
        const found = members.filter((member) => {
          const keys = [normalizeGroupName(member.card), normalizeGroupName(member.nickname)]
          return keys.some((key) => key.length > 0 && nameKeys.has(key))
        })
        if (found.length === 1) match = found[0]
      }
    }
    // 还没有入群时间/名字时：用最近发言时间、首次出现时间分别对 OneBot 的 last_sent_time / join_time（±5 秒唯一）
    if (match === null) {
      const activity = state.memberActivity[`${groupOpenid}:${memberOpenid}`]
      const seconds = [joinTimeSeconds(activity?.lastAt), joinTimeSeconds(record?.at)].filter((value) => value > 0)
      const found = []
      for (const second of seconds) {
        const byLastSent = members.filter((member) => Math.abs((Number(member.last_sent_time) || 0) - second) <= 5)
        if (byLastSent.length === 1) found.push(byLastSent[0])
        const byJoinTime = members.filter((member) => Math.abs((Number(member.join_time) || 0) - second) <= 5)
        if (byJoinTime.length === 1) found.push(byJoinTime[0])
      }
      const unique = [...new Set(found)]
      if (unique.length === 1) match = unique[0]
    }
    if (match === null) {
      // 匹配不到群成员，但本地已有 QQ号：至少把 QQ 资料卡等级查出来
      const qq = String(record?.qq ?? '').trim()
      if (qq.length === 0) return fallback
      let qqLevel = record.qqLevel
      try {
        const stranger = await napcatClient.getStrangerInfo(qq)
        const raw = stranger?.qqLevel ?? stranger?.qq_level ?? stranger?.level
        if (raw !== undefined && raw !== null && raw !== '') {
          const value = Number(raw)
          if (Number.isFinite(value) && value >= 0) {
            qqLevel = value
            record.qqLevel = value
            state.napcatLevels[qq] = value
            persistState()
          }
        }
      } catch {
        // 保持原值
      }
      return { qq, level: record.level, qqLevel, name: record.name }
    }
    const qq = String(match.user_id ?? '')
    // 成员列表里的 qq_level 恒为 0（不可信），只有成员详情 / 资料卡才带真实 QQ 等级。
    let detail = null
    try {
      detail = await napcatClient.getMemberInfo(groupId, match.user_id)
    } catch {
      // 详情接口失败就用列表里的字段
    }
    const info = detail || match
    const level = Number(info.level)
    let qqLevel = NaN
    if (detail) {
      const qqLevelValue = Number(detail.qq_level)
      // 0 也是有效等级（新号/活跃天数不足）：详情接口返回 0 就按 Lv 0 记，不再当未知
      if (Number.isFinite(qqLevelValue) && qqLevelValue >= 0) qqLevel = qqLevelValue
    }
    if (!qqLevelKnown(qqLevel)) {
      // 成员详情没拿到 / 不带 qq_level，再从资料卡拿一次
      try {
        const stranger = await napcatClient.getStrangerInfo(qq)
        const raw = stranger?.qqLevel ?? stranger?.qq_level ?? stranger?.level
        if (raw !== undefined && raw !== null && raw !== '') {
          const value = Number(raw)
          if (Number.isFinite(value) && value >= 0) qqLevel = value
        }
      } catch {
        // 保持未知
      }
    }
    if (record) {
      if (qq.length > 0) record.qq = qq
      if (Number.isFinite(level)) record.level = level
      if (qqLevelKnown(qqLevel)) {
        record.qqLevel = Number(qqLevel)
        if (qq.length > 0) state.napcatLevels[qq] = Number(qqLevel)
      }
      if (String(record.name ?? '').trim().length === 0) {
        const name = String(info.card ?? '').trim() || String(info.nickname ?? '').trim()
        if (name.length > 0) record.name = name.slice(0, 80)
      }
      persistState()
    }
    return {
      qq,
      level: Number.isFinite(level) ? level : undefined,
      qqLevel: qqLevelKnown(qqLevel) ? Number(qqLevel) : undefined,
      name: record?.name,
    }
  }

  /**
   * 沉默清理用：一次拉回 OneBot 的群成员列表（只读），批量识别真实本群等级。
   * OneBot 没连、群对不上都返回 null，调用方退回本地估算。
   */
  async function napcatRosterForLevels(groupOpenid) {
    if (napcatClient.status().connected !== true) return null
    const target = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)
    if (!target) return null
    const groups = await napcatGroups()
    const groupId = await resolveNapcatGroupIdSmart(target, groups)
    if (groupId.length === 0) return null
    const members = await napcatClient.listMembers(groupId)
    return Array.isArray(members) && members.length > 0 ? members : null
  }

  /**
   * 用 OneBot 成员列表匹配出「本群等级」：先按本地记录里的 QQ 号，再按入群时间（±2 秒唯一），
   * 最后按群名片/昵称唯一命中；都对不上返回 NaN。
   */
  function napcatLevelForMember(napcatMembers, groupOpenid, memberOpenid, memberName) {
    const record = state.members.find((item) => item.groupOpenid === groupOpenid && item.openid === memberOpenid)
    const qq = String(record?.qq ?? '').trim()
    if (/^\d{5,}$/.test(qq)) {
      const hit = napcatMembers.find((item) => String(item?.user_id ?? '') === qq)
      if (hit) return Number(hit.level)
    }
    const joinSeconds = joinTimeSeconds(state.memberJoins[`${groupOpenid}:${memberOpenid}`])
    if (joinSeconds > 0) {
      const found = napcatMembers.filter((item) => Math.abs((Number(item?.join_time) || 0) - joinSeconds) <= 2)
      if (found.length === 1) return Number(found[0].level)
    }
    const key = normalizeGroupName(memberName ?? record?.name)
    if (key.length > 0) {
      const found = napcatMembers.filter((item) => {
        const keys = [normalizeGroupName(item?.card), normalizeGroupName(item?.nickname)]
        return keys.some((value) => value.length > 0 && value === key)
      })
      if (found.length === 1) return Number(found[0].level)
    }
    return NaN
  }

  ctx.effect(() => {
    applyNapCatState()
    return () => napcatClient.stop()
  }, 'qq-free.napcat')

  const remoteApi = {
    targets(body) {
      const action = String(body.action ?? 'add')
      if (action === 'add') {
        const scope = body.scope === 'c2c' ? 'c2c' : 'group'
        const openid = String(body.openid ?? '').trim()
        if (!/^[A-Za-z0-9_-]{8,}$/.test(openid)) throw new Error('openid 不合法')
        const target = upsertTarget({ scope, openid, name: String(body.name ?? '').slice(0, 60) })
        if (!liveConfig.defaultTarget) saveConfigPatch({ defaultTarget: target.id })
        persistState()
        return { target }
      }
      if (action === 'remove') {
        const id = String(body.id ?? '')
        state.targets = state.targets.filter((target) => target.id !== id)
        state.boards = state.boards.map((board) => ({ ...board, targetIds: board.targetIds.filter((targetId) => targetId !== id) }))
        if (liveConfig.defaultTarget === id) saveConfigPatch({ defaultTarget: '' })
        persistState()
        return { removed: true }
      }
      throw new Error('未知操作')
    },
    boards(body) {
      const action = String(body.action ?? 'add')
      if (action === 'add') {
        const name = String(body.name ?? '').trim().slice(0, 40)
        const targetIds = Array.isArray(body.targetIds) ? body.targetIds.map((id) => String(id)) : []
        if (name.length === 0) throw new Error('板块名称不能为空')
        if (targetIds.length < 1 || targetIds.length > 3) throw new Error('板块需要 1–3 个群聊')
        const targets = targetIds.map((id) => findTarget(id)).filter((target) => target !== null)
        if (targets.length !== targetIds.length || targets.some((target) => target.scope !== 'group')) throw new Error('板块只能包含有效的群聊')
        const board = { id: `board-${Date.now().toString(36)}`, name, targetIds, createdAt: new Date().toISOString() }
        state.boards.push(board)
        persistState()
        return { board }
      }
      if (action === 'remove') {
        state.boards = state.boards.filter((board) => board.id !== String(body.id ?? ''))
        persistState()
        return { removed: true }
      }
      throw new Error('未知操作')
    },
    async auto(body) {
      if (body.run === true) return runAuto(true)
      saveConfigPatch({
        autoEnabled: body.enabled === true,
        autoTarget: String(body.targetId ?? ''),
        autoIntervalMinutes: Math.max(1, Math.min(1440, Number(body.intervalMinutes) || 120)),
        autoTopics: String(body.topics ?? '').slice(0, 2000),
      })
      return { saved: true }
    },
    pageAnnouncements(body) {
      return handlePageAnnouncements(body)
    },
    async qa(body) {      const action = String(body.action ?? 'list')
      if (action === 'trigger-mode') {
        const mode = String(body.mode ?? '')
        if (!['keyword', 'at', 'both'].includes(mode)) throw new Error('触发方式只能是 keyword / at / both')
        saveConfigPatch({ qaTriggerMode: mode })
        appendLog({
          at: new Date().toISOString(),
          scope: 'system',
          name: '问答库',
          text: `触发方式已改为：${mode === 'keyword' ? '只认关键词' : mode === 'at' ? '只认 @机器人' : '两者都认'}`,
          ok: true,
          kind: 'qa-trigger',
        })
        return { mode }
      }
      if (action === 'add') {
        const saved = addQaEntry({
          question: body.question,
          answer: body.answer,
          keywords: Array.isArray(body.keywords)
            ? body.keywords
            : String(body.keywords ?? '').split(/[,，、\s]+/).filter(Boolean),
        })
        return { entry: saved.entry, updated: saved.updated }
      }
      if (action === 'remove') {
        const id = String(body.id ?? '')
        const before = qa.length
        qa = qa.filter((entry) => entry.id !== id)
        if (qa.length === before) throw new Error('没有找到这条问答')
        saveQa()
        return { removed: true }
      }
      if (action === 'lookup') return { match: findQaMatch(String(body.question ?? '')) }
      if (action === 'update') {
        const entry = updateQaEntry(String(body.id ?? ''), {
          question: body.question,
          answer: body.answer,
          keywords: Array.isArray(body.keywords)
            ? body.keywords
            : String(body.keywords ?? '').split(/[,，、\s]+/).filter(Boolean),
          enabled: body.enabled,
        })
        return { entry }
      }
      return { list: qa }
    },
    channel(body) {
      const enabled = body.enabled === true
      if (enabled && body.confirm !== true) throw new Error('启用通道前要先停用官方 QQ 插件，请确认')
      const patch = { chatEnabled: enabled }
      if (typeof body.persona === 'string') patch.chatPersona = body.persona.slice(0, 4000)
      if (typeof body.agentPersona === 'string') patch.chatAgentPersona = body.agentPersona.slice(0, 4000)
      if (typeof body.useQa === 'boolean') patch.chatUseQa = body.useQa
      saveConfigPatch(patch)
      if (enabled) chatChannel.start()
      else chatChannel.stop()
      return { enabled }
    },
    groupAdmin(body) {
      return handleGroupAdmin(body)
    },
    'group-admin'(body) {
      return handleGroupAdmin(body)
    },
    blocklist(body) {
      return handleBlocklist(body)
    },
    groupBlock(body) {
      return handleGroupBlocks(body)
    },
    groupPages(body) {
      return handleGroupPages(body)
    },
    groupMembers(body) {
      return { members: groupMemberList(assertGroupOpenid(body.groupOpenid)) }
    },
    joinDetect(body) {
      // 入群事件固定用官方事件；OneBot 只在检测到入群后补全 QQ号/QQ等级/昵称，不再作为入群检测来源。
      saveConfigPatch({ joinDetectSource: 'official' })
      appendLog({
        at: new Date().toISOString(),
        scope: 'system',
        name: '入群检测来源',
        text: '入群检测固定使用官方机器人事件（OneBot 仅用于补全 QQ号/QQ等级/昵称）',
        ok: true,
        kind: 'config',
      })
      return { source: 'official' }
    },
    // ── OneBot 扫码登录 ────────────────────────────────────────────────
    async onebotLoginStatus() {
      const status = oneBotLogin.status()
      if (status.ok !== true) return { status }
      let state = null
      let info = null
      let accounts = null
      try { state = await oneBotLogin.loginState() } catch (error) { state = { error: error instanceof Error ? error.message : String(error) } }
      try { info = await oneBotLogin.loginInfo() } catch { info = null }
      try { accounts = await oneBotLogin.quickLoginList() } catch { accounts = null }
      return { status, state, info, accounts }
    },
    async onebotQrcode(body) {
      const code = await oneBotLogin.qrcode(body?.refresh === true)
      return { qrcode: code }
    },
    async onebotQuickLogin(body) {
      const uin = String(body?.uin ?? '').trim()
      if (!/^\d{5,12}$/.test(uin)) throw new Error('QQ 号格式不正确')
      return oneBotLogin.quickLogin(uin)
    },
    async onebotCancelLogin() {
      return oneBotLogin.cancelLogin()
    },
    async permissionCheck(body) {
      const groupOpenid = assertGroupOpenid(body.groupOpenid)
      return { result: await checkGroupPermissions(groupOpenid) }
    },
    async joinResolve(body) {
      const info = await resolveOneBotJoinInfo(String(body.groupOpenid ?? ''), String(body.timestamp ?? ''), String(body.name ?? ''))
      return { info, recentIncreases: recentOneBotIncreases.length }
    },
    featureBlock(body) {
      const groupOpenid = String(body.groupOpenid ?? '')
      const feature = String(body.feature ?? '')
      const block = getGroupBlock(groupOpenid)
      return {
        blocked: isGroupFeatureBlocked(groupOpenid, feature),
        block: block === null ? null : { all: block.all, features: block.features },
        legacy: state.featureBlocks.filter((item) => item.groupOpenid === groupOpenid && item.feature === feature),
      }
    },
    async napcatSync() {
      return syncMemberNamesFromNapCat()
    },
    async napcatRecover() {
      await recoverAfterNapcatLogin()
      return { ok: true }
    },
    async napcatRoster(body) {
      const groupOpenid = assertGroupOpenid(body.groupOpenid)
      const members = await napcatRosterFor(groupOpenid, { force: true, levels: true })
      if (members === null) throw new Error('NapCat 未连接，或该群未在 NapCat 中匹配到')
      return { members }
    },
    cleanupSettings(body) {
      const patch = {}
      if (body.enabled !== undefined) patch.inactiveCleanupEnabled = body.enabled === true
      if (Array.isArray(body.groups)) {
        patch.inactiveCleanupGroups = [...new Set(body.groups.map((item) => String(item)))]
          .filter((id) => state.targets.some((target) => target.scope === 'group' && target.openid === id))
          .slice(0, 30)
      }
      if (typeof body.time === 'string' && /^\d{2}:\d{2}$/.test(body.time)) patch.inactiveCleanupTime = body.time.slice(0, 5)
      if (body.days !== undefined) patch.inactiveCleanupDays = Math.max(1, Math.min(3650, Math.round(Number(body.days) || 30)))
      if (body.maxLevel !== undefined) patch.inactiveCleanupMaxLevel = Math.max(0, Math.min(100, Math.round(Number(body.maxLevel) || 1)))
      if (body.mode !== undefined) patch.inactiveCleanupMode = ['every', 'monthly'].includes(body.mode) ? body.mode : 'daily'
      if (body.everyDays !== undefined) patch.inactiveCleanupEveryDays = Math.max(1, Math.min(365, Math.round(Number(body.everyDays) || 7)))
      if (body.monthDay !== undefined) patch.inactiveCleanupMonthDay = Math.max(1, Math.min(31, Math.round(Number(body.monthDay) || 1)))
      if (Object.keys(patch).length > 0) saveConfigPatch(patch)
      return { inactiveCleanup: snapshot().inactiveCleanup }
    },
    moderation(body) {
      if (String(body.action ?? 'save') === 'reset') {
        if (typeof body.key === 'string' && body.key.length > 0) delete state.strikes[body.key]
        else state.strikes = {}
        persistState()
        return { reset: true }
      }
      const muteAfter = 'muteAfter' in body ? body.muteAfter : liveConfig.moderationMuteAfter
      const kickAfter = 'kickAfter' in body ? body.kickAfter : liveConfig.moderationKickAfter
      assertModerationThresholds(muteAfter, kickAfter)
      saveConfigPatch({
        moderationEnabled: body.enabled === true,
        bannedWords: Array.isArray(body.words) ? body.words : String(body.words ?? '').split(/[\n,，、]+/),
        moderationGroups: Array.isArray(body.groups) ? body.groups : String(body.groups ?? '').split(/[\n,，、\s]+/),
        contentFilterAi: 'contentAi' in body ? body.contentAi === true : liveConfig.contentFilterAi !== false,
        moderationMuteMinutes: Number(body.muteMinutes) || 10,
        moderationMuteAfter: Math.round(Number(muteAfter) || 0),
        moderationKickAfter: Math.round(Number(kickAfter) || 0),
      })
      return { saved: true }
    },
    joinAnswer(body) {
      return handleJoinAnswer(body)
    },
    joinLevel(body) {
      return handleJoinLevel(body)
    },
    async joinStar(body) {
      const action = String(body.action ?? 'save')
      if (action === 'test') {
        const username = extractUsername(String(body.username ?? ''))
        if (username.length === 0) throw new Error('先填一个 GitHub username 来核对')
        const result = await githubStar.verify(username, body.repoUrl)
        return { result }
      }
      return handleJoinStar(body)
    },
    joinStarTexts(body) {
      saveConfigPatch({
        joinStarTextNeedUsername: String(body.needUsername ?? liveConfig.joinStarTextNeedUsername).slice(0, 500),
        joinStarTextUserMissing: String(body.userMissing ?? liveConfig.joinStarTextUserMissing).slice(0, 500),
        joinStarTextNeedStar: String(body.needStar ?? liveConfig.joinStarTextNeedStar).slice(0, 500),
      })
      return { saved: true }
    },
    // 名单链接自动同意入群：save / refresh / test（每群一份，主网页/面板/分群网页都能用）
    async joinWhitelist(body) {
      const action = String(body.action ?? 'save')
      if (action === 'save-interval') {
        saveConfigPatch({ joinWhitelistIntervalMinutes: body.intervalMinutes })
        return { saved: true, intervalMinutes: Math.max(1, Math.min(1440, Number(liveConfig.joinWhitelistIntervalMinutes) || 5)) }
      }
      if (action === 'save') {
        const groupOpenid = assertGroupOpenid(body.groupOpenid)
        const rule = saveJoinWhitelistRule({
          groupOpenid,
          enabled: body.enabled === true,
          url: body.url,
          outside: body.outside,
        })
        if (body.intervalMinutes !== undefined) {
          saveConfigPatch({ joinWhitelistIntervalMinutes: body.intervalMinutes })
        }
        // 保存后立刻拉一次，界面上马上能看到「名单里有多少个 QQ 号」
        let pulled = null
        if (rule.enabled === true && rule.url.length > 0) {
          try {
            pulled = await joinWhitelist.refresh(rule.url)
          } catch (error) {
            pulled = { ok: false, error: error instanceof Error ? error.message : String(error) }
          }
        }
        return { saved: true, joinWhitelist: joinWhitelist.statusFor(groupOpenid), pulled }
      }
      if (action === 'refresh') {
        const groupOpenid = assertGroupOpenid(body.groupOpenid)
        return { joinWhitelist: await joinWhitelist.refreshGroup(groupOpenid) }
      }
      if (action === 'test') {
        const groupOpenid = assertGroupOpenid(body.groupOpenid)
        const qq = String(body.qq ?? '').trim()
        if (!/^\d{5,12}$/.test(qq)) throw new Error('填一个 QQ 号来核对')
        const verdict = await joinWhitelist.match(groupOpenid, qq)
        return { result: { qq, ...verdict } }
      }
      return { joinWhitelist: joinWhitelist.status() }
    },
    joinVerifySkip(body) {
      const groupOpenid = assertGroupOpenid(body.groupOpenid)
      const memberOpenid = String(body.memberOpenid ?? '').trim()
      return { skipped: skipJoinVerification(groupOpenid, memberOpenid) }
    },
    joinVerifySettings(body) {
      const patch = {}
      if (body.failAction !== undefined) patch.joinVerifyFailAction = body.failAction === 'mute' ? 'mute' : 'kick'
      if (body.muteMinutes !== undefined) {
        const minutes = Number(body.muteMinutes)
        patch.joinVerifyMuteMinutes = Math.max(1, Math.min(43200, Number.isFinite(minutes) ? Math.round(minutes) : 60))
      }
      if (body.method !== undefined) patch.joinVerifyMethod = body.method === 'button' ? 'button' : 'code'
      if (body.muteOnJoin !== undefined) patch.joinVerifyMuteOnJoin = body.muteOnJoin === 'mute30d' ? 'mute30d' : 'none'
      if (Object.keys(patch).length > 0) saveConfigPatch(patch)
      return {
        joinVerify: {
          failAction: joinVerifyFailAction(),
          muteMinutes: joinVerifyMuteMinutes(),
          method: joinVerifyMethod(),
          muteOnJoin: joinVerifyMuteOnJoin(),
        },
      }
    },
    async membersSync(body) {
      const groupOpenid = assertGroupOpenid(body.groupOpenid)
      // auto：主网页打开/切换群时自动尝试，服务端节流；没有权限时返回说明而不是报错弹窗。
      if (body.auto === true) return maybeSyncGroupMembers(groupOpenid)
      return syncMembersSmart(groupOpenid)
    },
    groupWelcome(body) {
      const action = String(body.action ?? 'save')
      if (action === 'save') {
        const groupOpenid = assertGroupOpenid(body.groupOpenid)
        return { welcome: saveGroupWelcome({ groupOpenid, enabled: body.enabled === true, text: body.text }) }
      }
      return { list: state.groupWelcomes }
    },
    groupRequests(body) {
      const action = String(body.action ?? 'list')
      if (action === 'approve' || action === 'reject') {
        return resolveGroupRequest({ id: body.id, approve: action === 'approve' })
      }
      return { list: state.groupChangeRequests }
    },
    welcome(body) {
      saveConfigPatch({
        welcomeEnabled: body.enabled === true,
        welcomeText: String(body.text ?? '').slice(0, 500),
        welcomeGroups: Array.isArray(body.groups) ? body.groups : String(body.groups ?? '').split(/[\n,，、\s]+/),
        joinNoticeEnabled: body.joinNoticeEnabled === true,
        joinNoticeAvatar: body.joinNoticeAvatar === true,
      })
      return { saved: true }
    },
    async cloud(body) {
      const action = String(body.action ?? 'status')
      if (action === 'save') {
        const patch = {
          cloudEnabled: body.enabled === true,
          cloudUrl: String(body.url ?? '').trim(),
          cloudUser: String(body.user ?? '').trim(),
          cloudAuto: body.auto !== false,
        }
        if (typeof body.password === 'string' && body.password.length > 0) patch.cloudPass = body.password
        if (body.clearPassword === true) patch.cloudPass = ''
        saveConfigPatch(patch)
        return { saved: true }
      }
      if (action === 'push') return cloud.push()
      if (action === 'pull') return cloud.pull()
      if (action === 'test') return cloud.test()
      return { status: cloud.status() }
    },
    async github(body) {
      const action = String(body.action ?? 'status')
      if (action === 'save') {
        const patch = {
          githubEnabled: body.enabled === true,
          githubOwner: String(body.owner ?? '').trim(),
          githubRepo: String(body.repo ?? '').trim(),
          githubAuto: body.auto !== false,
        }
        if (typeof body.token === 'string' && body.token.length > 0) patch.githubToken = body.token.trim()
        if (body.clearToken === true) patch.githubToken = ''
        saveConfigPatch(patch)
        return { saved: true }
      }
      if (action === 'push') return githubSync.pushAll()
      return { status: githubSync.status() }
    },
    // ── 主网页补齐面板剩下的全部功能 ────────────────────────────────────
    // 面板有的东西主网页都要有，所以这一组方法的入参/出参直接照抄面板路由。
    config(body) {
      return applyPanelConfig(body)
    },
    remoteSettings(body) {
      return saveRemoteSettings(body)
    },
    owner(body) {
      const ownerOpenid = String(body.ownerOpenid ?? '').trim()
      if (ownerOpenid.length > 0 && !/^[A-Za-z0-9_-]{8,}$/.test(ownerOpenid)) throw new Error('主人 openid 不合法')
      saveConfigPatch({ ownerOpenid })
      return { saved: true }
    },
    groupManagers(body) {
      const action = String(body.action ?? 'list')
      if (action === 'save') {
        const groupOpenid = assertGroupOpenid(body.groupOpenid)
        const memberOpenid = assertMemberOpenid(body.memberOpenid)
        const name = String(body.name ?? '').trim().slice(0, 60)
        if (!isGroupDelegate(groupOpenid, memberOpenid)) {
          state.groupManagers.push({ groupOpenid, memberOpenid, name, addedBy: 'panel', addedAt: new Date().toISOString() })
          persistState()
        }
        return { saved: true }
      }
      if (action === 'remove') {
        state.groupManagers = state.groupManagers.filter((item) => !(item.groupOpenid === String(body.groupOpenid ?? '')
          && item.memberOpenid === String(body.memberOpenid ?? '')))
        persistState()
        return { removed: true }
      }
      return { list: state.groupManagers }
    },
    announcements(body) {
      return handleAnnouncements(body)
    },
    featureBlocks(body) {
      return handleFeatureBlocks(body)
    },
    async groupInfo(body) {
      const groupOpenid = assertGroupOpenid(body.groupOpenid)
      return { text: await groupInfoReply(groupOpenid) }
    },
    async joinVerifyCancel() {
      return { cancelled: cancelPendingVerifications() }
    },
    async cleanupRun() {
      return runInactiveCleanup(true)
    },
    async chat(body) {
      const messages = Array.isArray(body.messages) ? body.messages : []
      if (messages.length === 0) throw new Error('messages 不能为空')
      const transcript = messages
        .slice(-20)
        .map((message) => `${message.role === 'assistant' ? '助手' : '用户'}：${String(message.text ?? '')}`)
        .join('\n')
      const prompt = `下面是网页试聊记录，请以助手身份回复最后一条用户消息（只输出回复本身）：\n${transcript}`
      const text = await generateText({ system: personaText(), prompt, maxTokens: 600 })
      return { text }
    },
    async desktopReply(body) {
      const question = String(body.question ?? '').trim()
      if (question.length === 0) throw new Error('question 不能为空')
      return { text: await desktopAgentReply(question) }
    },
    async importTargets() {
      const profileDir = process.env.DSH_PROFILE_DIR
      const candidates = [
        join(homedir(), '.dsh-qqbot', 'model-prefs.json'),
        ...(profileDir ? [join(profileDir, '.dsh-qqbot', 'model-prefs.json')] : []),
      ]
      let imported = 0
      let scanned = false
      let firstImported = null
      for (const file of candidates) {
        if (!existsSync(file)) continue
        scanned = true
        const prefs = readJson(file, {})
        const sessionIds = prefs && typeof prefs === 'object' && prefs.sessionIds && typeof prefs.sessionIds === 'object' ? prefs.sessionIds : {}
        for (const key of Object.keys(sessionIds)) {
          const match = /^qqbot:[^:]+:(group|c2c):([A-Za-z0-9_-]{8,})$/.exec(key)
          if (match === null) continue
          const scope = match[1]
          const openid = match[2]
          if (state.targets.some((target) => target.scope === scope && target.openid === openid)) continue
          const saved = upsertTarget({
            scope,
            openid,
            name: `${scope === 'group' ? 'QQ 群' : 'QQ 私聊'} ${openid.slice(-6)}`,
          })
          if (firstImported === null) firstImported = saved
          imported += 1
        }
      }
      if (!scanned) throw new Error('没有找到官方 QQ 插件的数据文件（~/.dsh-qqbot/model-prefs.json），请手动添加 openid')
      if (firstImported !== null) {
        const current = pickConfig(readJson(CONFIG_FILE, {}))
        if (!current.defaultTarget) writeJson(CONFIG_FILE, { ...current, defaultTarget: firstImported.id })
        reloadConfig()
      }
      persistState()
      return { imported }
    },
    async update(body) {
      const action = String(body.action ?? 'check')
      if (action === 'download') return { result: await downloadUpdate() }
      return { result: await checkUpdate() }
    },
    async resetAccount(body) {
      if (body.confirm !== true) {
        const error = new Error('清理旧账号数据会删除本地的群列表、成员、签到、入群申请、处罚记录（不影响 QQ 群本身），确认请再点一次。')
        error.statusCode = 409
        error.requiresConfirm = true
        throw error
      }
      const cleared = resetAccountBoundData('手动清理旧账号数据')
      try { chatChannel.stop() } catch { /* ignore */ }
      try { if (liveConfig.chatEnabled) chatChannel.start() } catch { /* ignore */ }
      return { cleared }
    },
  }

  function findGroupPage(token) {
    const value = String(token ?? '')
    return state.groupPages.find((item) => item.token === value) ?? null
  }

  function resolveGroupPage(token) {
    const page = findGroupPage(token)
    if (page === null) return { status: 'missing' }
    if (Number(page.expiresAt) > 0 && Date.now() > Number(page.expiresAt)) return { status: 'expired' }
    const target = state.targets.find((item) => item.scope === 'group' && item.openid === page.groupOpenid)
    return {
      status: 'ok',
      page: {
        group: { openid: page.groupOpenid, name: target?.name ?? '' },
        permissions: {
          say: page.permissions?.say !== false,
          joinApprove: page.permissions?.joinApprove !== false,
          memberManage: page.permissions?.memberManage !== false,
          settings: page.permissions?.settings !== false,
        },
        expiresAt: Number(page.expiresAt) || 0,
      },
    }
  }

  function handleGroupPages(body) {
    const action = String(body.action ?? 'list')
    if (action === 'save') {
      const groupOpenid = assertGroupOpenid(body.groupOpenid)
      const expiresRaw = String(body.expiresAt ?? '').trim()
      const expiresAt = expiresRaw.length > 0 ? Date.parse(expiresRaw) : 0
      if (expiresRaw.length > 0 && !Number.isFinite(expiresAt)) throw new Error('有效期格式不正确')
      const requestedToken = String(body.token ?? '').trim()
      if (requestedToken.length > 0 && !isWebPassword(requestedToken)) throw new Error('网页密码必须是 6 位字母或数字')
      let page = state.groupPages.find((item) => item.groupOpenid === groupOpenid)
      const used = new Set([
        String(liveConfig.webToken || ''),
        ...state.groupPages.filter((item) => item.groupOpenid !== groupOpenid).map((item) => String(item.token || '')),
      ])
      if (requestedToken.length > 0 && used.has(requestedToken)) throw new Error('网页密码已被使用，请换一个')
      if (!page) {
        page = {
          groupOpenid,
          token: requestedToken || uniqueWebPassword(used),
          createdAt: new Date().toISOString(),
        }
        state.groupPages.push(page)
      } else if (requestedToken.length > 0) {
        page.token = requestedToken
      } else if (!isWebPassword(page.token)) {
        page.token = uniqueWebPassword(used)
      }
      page.expiresAt = expiresAt > 0 ? expiresAt : 0
      page.permissions = {
        say: body.say !== false,
        joinApprove: body.joinApprove !== false,
        memberManage: body.memberManage !== false,
        settings: body.settings !== false,
      }
      persistState()
      return { page }
    }
    if (action === 'remove') {
      const groupOpenid = String(body.groupOpenid ?? '')
      state.groupPages = state.groupPages.filter((item) => item.groupOpenid !== groupOpenid)
      persistState()
      return { removed: true }
    }
    return { list: state.groupPages }
  }

  async function sayGroupPage(token, text, mention = '') {
    const resolved = resolveGroupPage(token)
    if (resolved.status !== 'ok') throw new Error(resolved.status === 'expired' ? '链接已过期' : '分群网页不存在')
    if (resolved.page.permissions.say !== true) {
      const error = new Error('你无权限')
      error.statusCode = 403
      throw error
    }
    // 群功能开关是硬门槛：后台关掉「自主发言」后，分群网页也不能再控制机器人发言
    if (!featureEnabled(resolved.page.group.openid, 'auto')) {
      const error = new Error('该群未开启「自主发言」，分群网页不能发消息（请在后台开启该群自主发言）')
      error.statusCode = 403
      throw error
    }
    const target = String(mention ?? '').trim()
    if (target.length > 0 && !/^[A-Za-z0-9_-]{8,}$/.test(target)) throw new Error('@成员 openid 不合法')
    const results = await sendTargets(`group:${resolved.page.group.openid}`, text, target.length > 0
      ? { kind: 'group-page', mention: target }
      : { kind: 'group-page' })
    return results
  }

  async function groupPageOverview(token) {
    const resolved = resolveGroupPage(token)
    if (resolved.status !== 'ok') throw new Error(resolved.status === 'expired' ? '链接已过期' : '分群网页不存在')
    const groupOpenid = resolved.page.group.openid
    const block = getGroupBlock(groupOpenid) ?? { all: false, features: [] }
    const welcomeGroups = Array.isArray(liveConfig.welcomeGroups) ? liveConfig.welcomeGroups : []
    const verifyGroups = Array.isArray(liveConfig.joinVerifyGroups) ? liveConfig.joinVerifyGroups : []
    const cleanupGroups = Array.isArray(liveConfig.inactiveCleanupGroups) ? liveConfig.inactiveCleanupGroups : []
    return {
      ...resolved.page,
      features: GROUP_FEATURES,
      blocks: { all: block.all === true, features: Array.isArray(block.features) ? block.features : [] },
      // 分群网页只展示处罚次数，不能修改（改次数只在 DSH 面板 / 主网页）
      moderationPolicy: {
        muteAfter: Math.max(0, Math.round(Number(liveConfig.moderationMuteAfter) || 0)),
        kickAfter: Math.max(0, Math.round(Number(liveConfig.moderationKickAfter) || 0)),
        muteMinutes: Math.max(1, Math.round(Number(liveConfig.moderationMuteMinutes) || 10)),
      },
      pendingJoins: state.pendingJoins.filter((item) => item.groupOpenid === groupOpenid),
      joinVerifications: state.joinVerifications
        .filter((item) => item.groupOpenid === groupOpenid)
        .map((item) => ({
          memberOpenid: item.memberOpenid,
          name: item.name,
          expiresAt: item.expiresAt ?? 0,
          deferred: item.deferred === true,
          method: item.method === 'button' ? 'button' : 'code',
        })),
      members: state.members
        .filter((item) => item.groupOpenid === groupOpenid)
        .slice(-5000)
        .map((item) => ({ ...item, name: memberDisplayName(item.name, item.openid) })),
      memberSync: memberSyncInfo(groupOpenid),
      napcatConnected: napcatClient.status().connected === true,
      // OneBot 完整群成员（只读展示；没有 openid，不能用于 @ / 踢人）。
      // 只读缓存，不在打开分群网页时自动整表拉取（要刷新请在后台点「加载群成员名单」）。
      napcatMembers: napcatClient.status().connected === true
        ? (napcatRosterCache.get(groupOpenid)?.members ?? [])
        : [],
      napcatLevelSync: { ...levelSync },
      // 还没有昵称的成员数（官方入群事件不带昵称，等发言/被 @ 或拿到成员列表权限后补全）
      unnamedMembers: state.members.filter((item) => item.groupOpenid === groupOpenid
        && (!item.name || String(item.name).trim().length === 0)).length,
      managers: state.groupManagers.filter((item) => item.groupOpenid === groupOpenid),
      announcements: state.announcements.filter((item) => Array.isArray(item.groupOpenids) && item.groupOpenids.includes(groupOpenid)),
      // 只给本分群网页展示的公告；groups 为空表示所有分群网页
      pageAnnouncements: state.pageAnnouncements
        .filter((item) => item.active !== false
          && (!Array.isArray(item.groups) || item.groups.length === 0 || item.groups.includes(groupOpenid)))
        .slice(-5),
      pendingRequests: state.groupChangeRequests.filter((item) => item.groupOpenid === groupOpenid),
      requestHistory: state.groupRequestHistory
        .filter((item) => item.groupOpenid === groupOpenid)
        .slice(-20)
        .reverse(),
      joinAnswer: state.joinAnswers[groupOpenid] ?? { enabled: false, question: '', answer: '' },
      joinLevel: {
        enabled: state.joinLevelRules[groupOpenid]?.enabled === true,
        minLevel: Math.max(1, Math.min(300, Number(state.joinLevelRules[groupOpenid]?.minLevel) || 30)),
      },
      // 本群的 GitHub star 审核（项目只对本群生效）
      joinStar: {
        enabled: state.joinStarRules[groupOpenid]?.enabled === true,
        repoUrl: String(state.joinStarRules[groupOpenid]?.repoUrl ?? ''),
        repoSlug: parseRepo(state.joinStarRules[groupOpenid]?.repoUrl)?.slug ?? '',
        texts: {
          needUsername: liveConfig.joinStarTextNeedUsername,
          userMissing: liveConfig.joinStarTextUserMissing,
          needStar: liveConfig.joinStarTextNeedStar,
        },
      },
      welcome: {
        ...getGroupWelcome(groupOpenid),
        joinNotice: liveConfig.joinNoticeEnabled !== false,
      },
      // 本群的名单链接自动同意（链接里的 QQ 号会随时更新）
      joinWhitelist: {
        enabled: state.joinWhitelistRules[groupOpenid]?.enabled === true,
        url: String(state.joinWhitelistRules[groupOpenid]?.url ?? ''),
        // 名单外怎么处理：ignore=不管 / reject=自动拒绝
        outside: state.joinWhitelistRules[groupOpenid]?.outside === 'reject' ? 'reject' : 'ignore',
        ...joinWhitelist.statusFor(groupOpenid),
      },
      joinVerify: {
        enabled: liveConfig.joinVerifyEnabled === true && verifyGroups.includes(groupOpenid)
          && !isGroupFeatureBlocked(groupOpenid, 'joinVerify'),
        globalEnabled: liveConfig.joinVerifyEnabled === true,
        failAction: joinVerifyFailAction(groupOpenid),
        muteMinutes: joinVerifyMuteMinutes(groupOpenid),
        method: joinVerifyMethod(groupOpenid),
        muteOnJoin: joinVerifyMuteOnJoin(groupOpenid),
        secondEnabled: joinVerifySecondEnabled(groupOpenid),
      },
      cleanup: {
        enabled: liveConfig.inactiveCleanupEnabled === true && cleanupGroups.includes(groupOpenid),
        time: liveConfig.inactiveCleanupTime || '03:00',
        days: Number(liveConfig.inactiveCleanupDays) || 30,
        maxLevel: Number(liveConfig.inactiveCleanupMaxLevel) || 1,
        mode: ['every', 'monthly'].includes(liveConfig.inactiveCleanupMode) ? liveConfig.inactiveCleanupMode : 'daily',
        everyDays: Number(liveConfig.inactiveCleanupEveryDays) || 7,
        monthDay: Number(liveConfig.inactiveCleanupMonthDay) || 1,
      },
      // 问答库触发方式（分群网页也能看/改）
      qaTriggerMode: ['keyword', 'at', 'both'].includes(String(liveConfig.qaTriggerMode))
        ? String(liveConfig.qaTriggerMode)
        : 'both',
      fortune: {
        enabled: liveConfig.fortuneEnabled === true
          && ((Array.isArray(liveConfig.fortuneGroups) ? liveConfig.fortuneGroups : []).length === 0
            || (Array.isArray(liveConfig.fortuneGroups) ? liveConfig.fortuneGroups : []).includes(groupOpenid)),
        records: Object.values(state.fortunes)
          .filter((item) => item && item.groupOpenid === groupOpenid)
          .sort((left, right) => String(right.date ?? '').localeCompare(String(left.date ?? '')))
          .slice(0, 10),
      },
    }
  }

  async function groupPageAction(token, action, body) {
    const resolved = resolveGroupPage(token)
    if (resolved.status !== 'ok') throw new Error(resolved.status === 'expired' ? '链接已过期' : '分群网页不存在')
    const groupOpenid = resolved.page.group.openid
    const name = resolved.page.group.name
    const permissions = resolved.page.permissions
    const need = action === 'join-approve'
      ? 'joinApprove'
      : /^(mute|unmute|kick)/.test(action)
        ? 'memberManage'
        : /^(say|generate|media)/.test(action)
          ? 'say'
          : 'settings'
    if (permissions[need] !== true) {
      const error = new Error('你无权限')
      error.statusCode = 403
      throw error
    }
    if (action === 'say' || action === 'generate') {
      // 群功能开关是硬门槛：后台关掉「自主发言」后，分群网页也不能再控制机器人发言
      if (!featureEnabled(groupOpenid, 'auto')) {
        const error = new Error('该群未开启「自主发言」，分群网页不能发消息（请在后台开启该群自主发言）')
        error.statusCode = 403
        throw error
      }
      const text = action === 'say' ? String(body.text ?? '') : await composeLine(String(body.topic ?? ''))
      if (text.trim().length === 0) throw new Error('消息不能为空')
      // 分群网页可以 @ 本群成员；openid 只做格式校验，名字由发送逻辑自己查
      const mention = String(body.mention ?? '').trim()
      if (mention.length > 0 && !/^[A-Za-z0-9_-]{8,}$/.test(mention)) throw new Error('@成员 openid 不合法')
      const results = await sendTargets(`group:${groupOpenid}`, text, mention.length > 0
        ? { kind: 'group-page', mention }
        : { kind: 'group-page' })
      return { results }
    }
    if (action === 'media') {
      // 发图片/文件也属于「自主发言」，同样受群功能开关限制
      if (!featureEnabled(groupOpenid, 'auto')) {
        const error = new Error('该群未开启「自主发言」，分群网页不能发图片/文件（请在后台开启该群自主发言）')
        error.statusCode = 403
        throw error
      }
      const caption = typeof body.caption === 'string' ? body.caption : ''
      const mention = String(body.mention ?? '').trim()
      if (mention.length > 0 && !/^[A-Za-z0-9_-]{8,}$/.test(mention)) throw new Error('@成员 openid 不合法')
      const results = await sendMediaTargets(`group:${groupOpenid}`, {
        type: body.type, url: body.url, data: body.data, fileName: body.fileName,
      }, caption, mention.length > 0 ? mention : '')
      return { results }
    }
    if (action === 'join-approve') {
      const memberOpenid = assertMemberOpenid(body.memberOpenid)
      const selector = String(body.pendingId ?? body.joinRequestId ?? memberOpenid)
      const pending = findPendingJoin(groupOpenid, selector)
        ?? state.pendingJoins.find((item) => item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid)
      if (!pending) throw new Error('没有这条待处理申请')
      return handleGroupAdmin({
        action: body.approve === true ? 'approve' : 'decline',
        groupOpenid,
        memberOpenid: pending.memberOpenid,
        pendingId: pending.pendingId,
        joinRequestId: pending.joinRequestId,
        operator: '分群网页',
      })
    }
    if (action === 'mute' || action === 'unmute' || action === 'kick') {
      // 禁言 / 踢人属于常开的「群管理」：机器人进任何群都能用，功能开关和「全部屏蔽」都不拦
      const memberOpenid = assertMemberOpenid(body.memberOpenid)
      const groupPath = `/v2/groups/${encodeURIComponent(groupOpenid)}`
      if (action === 'kick') {
        await groupApi('POST', `${groupPath}/batch_remove_members`, { member_openids: [memberOpenid] })
        return { ok: true }
      }
      const mute = action === 'mute'
      const minutes = mute ? Math.max(1, Math.min(43200, Number(body.minutes) || 60)) : 0
      await groupApi('POST', `${groupPath}/restrict_chat_setting`, {
        members: [{
          op: mute ? 'add' : 'del',
          member_openid: memberOpenid,
          mute_expire_at: mute ? new Date(Date.now() + minutes * 60_000).toISOString() : '',
        }],
      })
      return { ok: true }
    }
    if (action === 'save-blocks') {
      const requestedBlocked = [...new Set((Array.isArray(body.features) ? body.features : [])
        .map((item) => String(item))
        .filter((item) => GROUP_FEATURES.includes(item)))]
      const requestedAll = body.all === true
      const block = getGroupBlock(groupOpenid) ?? { all: false, features: [] }
      const currentAll = block.all === true
      // 全部屏蔽 = 所有功能都关着
      const currentBlocked = new Set(currentAll ? GROUP_FEATURES : (Array.isArray(block.features) ? block.features : []))
      const desiredBlocked = new Set(requestedAll ? GROUP_FEATURES : requestedBlocked)
      if (requestedAll) {
        // 打开「全部屏蔽」＝关闭所有功能，直接生效，只记录
        handleGroupBlocks({ action: 'save', groupOpenid, all: true, features: [] })
        recordGroupChangeApplied(groupOpenid, 'features', '关闭全部功能')
        return { ok: true, applied: true }
      }
      const newlyBlocked = [...desiredBlocked].filter((item) => !currentBlocked.has(item))
      const newlyEnabled = [...currentBlocked].filter((item) => !desiredBlocked.has(item))
      let applied = false
      if (newlyBlocked.length > 0) {
        // 关闭功能（新增屏蔽）立即生效，只记录
        handleGroupBlocks({
          action: 'save',
          groupOpenid,
          all: false,
          features: [...new Set([...currentBlocked, ...newlyBlocked])],
        })
        recordGroupChangeApplied(groupOpenid, 'features',
          `关闭功能：${newlyBlocked.map((key) => GROUP_FEATURE_NAMES[key] || key).join('、')}`)
        applied = true
      }
      if (newlyEnabled.length > 0) {
        // 打开功能（含取消「全部屏蔽」）一律需要申请
        return {
          applied,
          request: createGroupRequest({ groupOpenid, kind: 'features', payload: { unblock: newlyEnabled } }),
        }
      }
      return { ok: true, applied: true }
    }
    if (action === 'welcome-save') {      // 入群欢迎每个群独立：关闭、或本来就开着时改文案，直接生效；从关注销到打开才算「打开功能」，要申请
      const current = getGroupWelcome(groupOpenid)
      const wantsEnable = body.enabled === true
      if (wantsEnable && current.enabled !== true) {
        assertFeaturesNotAllBlocked(groupOpenid)
        return {
          request: createGroupRequest({
            groupOpenid,
            kind: 'welcome',
            payload: { enabled: true, text: String(body.text ?? '').slice(0, 1000) },
          }),
        }
      }
      const saved = saveGroupWelcome({ groupOpenid, enabled: wantsEnable, text: body.text })
      if (wantsEnable !== true) recordGroupChangeApplied(groupOpenid, 'welcome', '关闭入群欢迎')
      return { welcome: saved }
    }
    if (action === 'join-answer-save') {
      const current = state.joinAnswers[groupOpenid]
      const wantsEnable = body.enabled === true
      const question = String(body.question ?? '').slice(0, 200)
      const answer = String(body.answer ?? '').slice(0, 200)
      if (wantsEnable) {
        if (answer.trim().length === 0) throw new Error('请先填写正确答案')
        if (!(current && current.enabled === true)) {
          // 打开功能需要申请（与其他群管开关一致）
          assertFeaturesNotAllBlocked(groupOpenid)
          return {
            request: createGroupRequest({
              groupOpenid,
              kind: 'joinAnswer',
              payload: { enabled: true, question, answer },
            }),
          }
        }
      }
      const saved = saveJoinAnswer({ groupOpenid, enabled: wantsEnable, question, answer })
      if (wantsEnable !== true) recordGroupChangeApplied(groupOpenid, 'joinAnswer', '关闭入群问答自动通过')
      return { joinAnswer: saved }
    }
    if (action === 'join-level-save') {
      const minLevel = Math.max(1, Math.min(300, Math.round(Number(body.minLevel) || 30)))
      if (body.enabled === true) {
        // 打开/修改都走申请
        assertFeaturesNotAllBlocked(groupOpenid)
        return {
          request: createGroupRequest({
            groupOpenid,
            kind: 'joinLevel',
            payload: { enabled: true, minLevel },
          }),
        }
      }
      // 关闭功能直接生效，只记录
      const saved = saveJoinLevelRule({ groupOpenid, enabled: false, minLevel })
      recordGroupChangeApplied(groupOpenid, 'joinLevel', `关闭按 QQ 等级自动同意入群（Lv ${minLevel}）`)
      return { joinLevel: saved, applied: true }
    }
    if (action === 'join-star-save') {
      // 分群网页配「本群要查的 GitHub 项目」：打开/修改要申请，关闭直接生效
      const repoUrl = String(body.repoUrl ?? '').trim().slice(0, 200)
      const wantsEnable = body.enabled === true
      if (wantsEnable) {
        if (parseRepo(repoUrl) === null) {
          throw new Error('要开启 star 审核，请填一个合法的 GitHub 项目链接，例如 https://github.com/owner/repo')
        }
        assertFeaturesNotAllBlocked(groupOpenid)
        return {
          request: createGroupRequest({
            groupOpenid,
            kind: 'joinStar',
            payload: { enabled: true, repoUrl },
          }),
        }
      }
      const saved = saveJoinStarRule({ groupOpenid, enabled: false, repoUrl })
      recordGroupChangeApplied(groupOpenid, 'joinStar', '关闭 GitHub star 入群审核')
      return { joinStar: saved, applied: true }
    }
    if (action === 'join-whitelist-save') {
      // 分群网页配「本群要查的名单链接」：打开/修改要申请，关闭直接生效
      const url = String(body.url ?? '').trim().slice(0, 500)
      const wantsEnable = body.enabled === true
      if (wantsEnable) {
        if (!/^https?:\/\//i.test(url)) {
          throw new Error('要开启名单自动同意，请先填一个 http(s) 开头的名单链接')
        }
        assertFeaturesNotAllBlocked(groupOpenid)
        return {
          request: createGroupRequest({
            groupOpenid,
            kind: 'joinWhitelist',
            payload: {
              enabled: true,
              url,
              // 名单外怎么处理：ignore=不管 / reject=自动拒绝
              outside: body.outside === 'reject' ? 'reject' : 'ignore',
            },
          }),
        }
      }
      const saved = saveJoinWhitelistRule({
        groupOpenid,
        enabled: false,
        url,
        outside: body.outside === 'reject' ? 'reject' : 'ignore',
      })
      recordGroupChangeApplied(groupOpenid, 'joinWhitelist', '关闭名单链接自动同意入群')
      return { joinWhitelist: saved, applied: true }
    }
    if (action === 'join-whitelist-refresh') {
      // 分群网页「立即刷新名单」：拉一次最新名单，返回识别到多少个 QQ 号
      return { joinWhitelist: await joinWhitelist.refreshGroup(groupOpenid) }
    }
    if (action === 'join-whitelist-check') {
      // 分群网页「核对某个 QQ 号」：确认名单识别对不对（不触发任何审批动作）
      const qq = String(body.qq ?? '').trim()
      if (!/^\d{5,11}$/.test(qq)) throw new Error('请输入 5–11 位数字的 QQ 号')
      const verdict = await joinWhitelist.match(groupOpenid, qq)
      return {
        joinWhitelist: {
          qq,
          matched: verdict.matched === true,
          reason: verdict.reason,
          count: verdict.count,
        },
      }
    }
    if (action === 'join-verify-cancel') {
      let count = 0
      for (const entry of [...state.joinVerifications].filter((item) => item.groupOpenid === groupOpenid)) {
        clearVerification(entry)
        recentMemberAddHandled.delete(`${groupOpenid}:${entry.memberOpenid}`)
        count += 1
      }
      return { cancelled: count }
    }
    if (action === 'join-verify-skip') {
      const memberOpenid = String(body.memberOpenid ?? '').trim()
      return { skipped: skipJoinVerification(groupOpenid, memberOpenid) }
    }
    if (action === 'members-sync') {
      return syncMembersSmart(groupOpenid)
    }
    if (action === 'members-list') {
      return { members: groupMemberList(groupOpenid) }
    }
    if (action === 'members-clear') {
      return clearGroupMemberRecords(groupOpenid)
    }
    if (action === 'member-forget') {
      const memberOpenid = assertMemberOpenid(body.memberOpenid)
      const before = state.members.length
      state.members = state.members.filter((item) => !(item.groupOpenid === groupOpenid && item.openid === memberOpenid))
      delete state.memberActivity[`${groupOpenid}:${memberOpenid}`]
      persistState()
      appendLog({
        at: new Date().toISOString(),
        scope: 'group',
        openid: groupOpenid,
        name: '成员管理',
        text: `从本地成员记录移除 ${memberOpenid}`,
        ok: true,
        kind: 'members-sync',
      })
      return { removed: before - state.members.length }
    }
    if (action === 'join-verify-save') {
      return requestOrApplyToggle(groupOpenid, 'joinVerify', body.enabled === true)
    }
    if (action === 'join-verify-second-save') {
      // 允许进行多次验证：只对当前群生效。打开要申请（主网页同意后生效）；关闭立即生效
      if (body.enabled === true) {
        assertFeaturesNotAllBlocked(groupOpenid)
        return {
          request: createGroupRequest({
            groupOpenid,
            kind: 'joinVerifySecond',
            payload: { enabled: true },
          }),
        }
      }
      const current = Array.isArray(liveConfig.joinVerifySecondGroups) ? liveConfig.joinVerifySecondGroups : []
      const groups = current.filter((item) => item !== groupOpenid)
      saveConfigPatch({
        joinVerifySecondGroups: groups,
        joinVerifySecondEnabled: groups.length > 0,
      })
      recordGroupChangeApplied(groupOpenid, 'joinVerifySecond', '关闭允许多次验证')
      return { ok: true, applied: true }
    }
    if (action === 'join-verify-fail-save') {
      // 验证失败处理只改本群：分群网页修改需要提交申请，管理员在面板/主网页同意后生效
      const failAction = body.failAction === 'mute' ? 'mute' : 'kick'
      const muteMinutes = Math.max(1, Math.min(43200, Number(body.muteMinutes) || 60))
      return {
        request: createGroupRequest({
          groupOpenid,
          kind: 'joinVerifyFail',
          payload: { failAction, muteMinutes },
        }),
      }
    }
    if (action === 'join-verify-settings-save') {
      // 验证方式 / 入群后是否禁言只改本群：分群网页提交申请，管理员同意后生效
      return {
        request: createGroupRequest({
          groupOpenid,
          kind: 'joinVerifySettings',
          payload: {
            method: body.method === 'button' ? 'button' : 'code',
            muteOnJoin: body.muteOnJoin === 'mute30d' ? 'mute30d' : 'none',
          },
        }),
      }
    }
    if (action === 'manager-add' || action === 'manager-remove') {
      const memberOpenid = assertMemberOpenid(body.memberOpenid)
      if (action === 'manager-add') {
        // 添加代管＝授予权限（打开功能），需要申请；移除直接生效
        if (!isGroupDelegate(groupOpenid, memberOpenid)) {
          return {
            request: createGroupRequest({
              groupOpenid,
              kind: 'manager',
              payload: { memberOpenid, name: String(body.name ?? '').slice(0, 60) },
            }),
          }
        }
      } else {
        state.groupManagers = state.groupManagers.filter((item) => !(item.groupOpenid === groupOpenid && item.memberOpenid === memberOpenid))
        persistState()
        recordGroupChangeApplied(groupOpenid, 'manager', `取消代管 ${String(body.name ?? memberOpenid).slice(0, 40)}`)
      }
      return { ok: true }
    }
    if (action === 'announcement-save') {
      const time = String(body.time ?? '').trim()
      if (!/^\d{2}:\d{2}$/.test(time)) throw new Error('时间格式应为 HH:MM')
      const text = String(body.text ?? '').trim()
      if (text.length === 0) throw new Error('公告内容不能为空')
      const entry = {
        id: `ann-${Date.now().toString(36)}`,
        name: String(body.name ?? '群公告').slice(0, 60),
        time,
        date: /^\d{4}-\d{2}-\d{2}$/.test(String(body.date ?? '')) ? String(body.date) : '',
        groupOpenids: [groupOpenid],
        text: text.slice(0, 2000),
        enabled: true,
        imagePath: '',
        createdAt: new Date().toISOString(),
      }
      state.announcements.push(entry)
      persistState()
      return { ok: true }
    }
    if (action === 'announcement-remove') {
      state.announcements = state.announcements.filter((item) => item.id !== String(body.id ?? ''))
      persistState()
      return { ok: true }
    }
    if (action === 'announcement-run') {
      return runAnnouncements(String(body.id ?? ''))
    }
    if (action === 'fortune-save') {
      return requestOrApplyToggle(groupOpenid, 'fortune', body.enabled === true)
    }
    if (action === 'qa-trigger-mode') {
      // 分群网页也能改问答库触发方式：这是设置项，直接生效
      const mode = String(body.mode ?? '')
      if (!['keyword', 'at', 'both'].includes(mode)) throw new Error('触发方式只能是 keyword / at / both')
      saveConfigPatch({ qaTriggerMode: mode })
      return { ok: true, mode }
    }
    if (action === 'cleanup-save') {
      const payload = {
        enabled: body.enabled === true,
        time: String(body.time ?? '03:00').slice(0, 5),
        days: Math.max(1, Math.min(3650, Number(body.days) || 30)),
        maxLevel: Math.max(0, Math.min(100, Number(body.maxLevel) || 1)),
        mode: ['every', 'monthly'].includes(body.mode) ? body.mode : 'daily',
        everyDays: Math.max(1, Math.min(365, Number(body.everyDays) || 7)),
        monthDay: Math.max(1, Math.min(31, Number(body.monthDay) || 1)),
      }
      if (payload.enabled !== true) {
        applyGroupRequest({ groupOpenid, kind: 'cleanup', payload })
        recordGroupChangeApplied(groupOpenid, 'cleanup', '关闭沉默低等级成员清理')
        return { ok: true, applied: true }
      }
      assertFeaturesNotAllBlocked(groupOpenid)
      return { request: createGroupRequest({ groupOpenid, kind: 'cleanup', payload }) }
    }
    if (action === 'group-info') {
      return { text: await groupInfoReply(groupOpenid) }
    }
    throw new Error('未知操作')
  }

  const GROUP_REQUEST_KINDS = {
    features: '打开功能',
    joinVerify: '打开入群人机验证',
    cleanup: '打开沉默低等级成员清理',
    fortune: '打开今日运势',
    welcome: '打开入群欢迎',
    manager: '添加代管',
    joinAnswer: '打开入群问答自动通过',
    joinLevel: '按 QQ 等级自动同意入群',
    joinStar: 'GitHub star 入群审核',
    joinWhitelist: '名单链接自动同意入群',
    joinVerifyFail: '修改本群入群验证失败处理',
    joinVerifySettings: '修改本群入群验证方式',
    joinVerifySecond: '打开允许多次验证',
  }

  function groupRequestLabel(kind) {
    return GROUP_REQUEST_KINDS[kind] || String(kind ?? '未知申请')
  }

  const GROUP_FEATURE_NAMES = {
    chat: 'AI 聊天', auto: '自主发言', welcome: '入群欢迎', joinNotice: '入群申请通知',
    joinRequest: '入群申请处理', joinVerify: '入群人机验证', fortune: '今日运势', checkin: '签到',
    moderation: '违禁词', linkFilter: '自动撤回链接',
    abuseFilter: '自动撤回脏话', contentFilter: '自动撤回违规内容', recall: '撤回复述',
    info: '获取信息', commands: '群管理',
  }

  /** 申请内容摘要：具体申请开了什么、带什么参数，写进申请记录里方便回查。 */
  function describeGroupRequest(request) {
    const payload = request.payload !== null && typeof request.payload === 'object' ? request.payload : {}
    if (request.kind === 'features') {
      const names = (Array.isArray(payload.unblock) ? payload.unblock : []).map((key) => GROUP_FEATURE_NAMES[key] || key)
      return `打开：${names.join('、') || '无'}`
    }
    if (request.kind === 'welcome') return `开启入群欢迎，文案：${String(payload.text ?? '').trim() || '（空）'}`
    if (request.kind === 'manager') return `代管：${String(payload.name ?? '').trim() || String(payload.memberOpenid ?? '').slice(-6)}`
    if (request.kind === 'joinAnswer') return `问题：${payload.question || '（未填写）'} · 答案：${payload.answer || ''}`
    if (request.kind === 'joinLevel') return `按 QQ 等级自动同意 · Lv ${Number(payload.minLevel) || 30}${payload.enabled === true ? '' : '（关闭）'}`
    if (request.kind === 'joinStar') {
      const slug = parseRepo(payload.repoUrl)?.slug ?? '（未填项目）'
      return `GitHub star 审核 · ${slug}${payload.enabled === true ? '' : '（关闭）'}`
    }
    if (request.kind === 'joinWhitelist') {
      return `名单链接自动同意 · ${String(payload.url ?? '').slice(0, 200) || '（未填链接）'}${payload.enabled === true ? '' : '（关闭）'}`
    }
    if (request.kind === 'cleanup') return `开启清理 · ${payload.time || '03:00'} · 未发言 ${payload.days || 30} 天`
    if (request.kind === 'joinVerifySettings') {
      return `本群验证方式：${payload.method === 'button' ? '点击按钮' : '发送数字'} · 新人入群后：${payload.muteOnJoin === 'mute30d' ? '直接禁言 30 天' : '不禁言'}`
    }
    if (request.kind === 'joinVerifyFail') {
      return payload.failAction === 'mute'
        ? `本群验证失败处理：禁言 ${Math.max(1, Math.min(43200, Number(payload.muteMinutes) || 60))} 分钟`
        : '本群验证失败处理：踢出本群'
    }
    if (request.kind === 'joinVerifySecond') {
      return '开启允许多次验证（验证失败/超时后，点旧验证按钮重新发验证码，可多次重复；每次失败按本群失败处理执行）'
    }
    return '开启'
  }

  /** 申请记录：谁（分群网页）在什么时候、为哪个群、申请了什么权限，以及同意/拒绝结果。 */
  function recordGroupRequestEvent(request, action) {
    state.groupRequestHistory.push({
      id: `hist-${Date.now().toString(36)}-${randomInt(1000, 9999).toString(36)}`,
      requestId: request.id,
      groupOpenid: request.groupOpenid,
      groupName: request.groupName || state.targets.find((item) => item.scope === 'group' && item.openid === request.groupOpenid)?.name || '',
      kind: request.kind,
      label: groupRequestLabel(request.kind),
      detail: String(describeGroupRequest(request)).slice(0, 500),
      action,
      at: new Date().toISOString(),
      requestedAt: request.requestedAt ?? '',
    })
    if (state.groupRequestHistory.length > 300) state.groupRequestHistory = state.groupRequestHistory.slice(-300)
  }

  /** 关闭类操作直接生效：不生成申请，只写申请历史 + 运行日志（用户要求：只记录）。 */
  function recordGroupChangeApplied(groupOpenid, kind, detail) {
    const groupName = state.targets.find((item) => item.scope === 'group' && item.openid === groupOpenid)?.name || ''
    state.groupRequestHistory.push({
      id: `apply-${Date.now().toString(36)}-${randomInt(1000, 9999).toString(36)}`,
      requestId: '',
      groupOpenid,
      groupName,
      kind,
      label: groupRequestLabel(kind),
      detail: String(detail).slice(0, 500),
      action: 'applied',
      at: new Date().toISOString(),
      requestedAt: '',
    })
    if (state.groupRequestHistory.length > 300) state.groupRequestHistory = state.groupRequestHistory.slice(-300)
    appendLog({
      at: new Date().toISOString(), scope: 'group', openid: groupOpenid,
      name: groupName || '分群网页',
      text: `${detail}（直接生效，无需申请）`, ok: true, kind: 'group-request',
    })
  }

  const GROUP_SETTING_NAMES = {
    features: '群功能开关',
    welcome: '入群欢迎',
    joinAnswer: '入群问答自动通过',
    joinLevel: '按 QQ 等级自动同意入群',
    joinStar: 'GitHub star 入群审核',
    joinWhitelist: '名单链接自动同意入群',
    joinVerify: '入群人机验证',
    joinVerifySecond: '允许多次验证',
    joinVerifyFail: '入群验证失败处理',
    joinVerifySettings: '入群验证方式',
    cleanup: '沉默低等级成员清理',
    fortune: '今日运势',
    manager: '代管',
  }

  /** 打开某类功能 → 生成申请；关闭 → 直接生效并记录。 */
  function requestOrApplyToggle(groupOpenid, kind, enabled) {
    if (enabled === true) {
      assertFeaturesNotAllBlocked(groupOpenid)
      return { request: createGroupRequest({ groupOpenid, kind, payload: { enabled: true } }) }
    }
    applyGroupRequest({ groupOpenid, kind, payload: { enabled: false } })
    recordGroupChangeApplied(groupOpenid, kind, `关闭${GROUP_SETTING_NAMES[kind] || groupRequestLabel(kind)}`)
    return { ok: true, applied: true }
  }

  /** 群被「全部屏蔽」时，所有功能都关着：要开启任何功能都必须先申请。 */
  function assertFeaturesNotAllBlocked(groupOpenid) {
    const block = getGroupBlock(groupOpenid)
    if (block && block.all === true) {
      throw new Error('本群已屏蔽全部功能，请先在「功能开关」里申请开启对应功能')
    }
  }

  /** 分群网页的权限/开关改动只生成申请，等面板或主网页同意后才真正生效。 */
  function createGroupRequest({ groupOpenid, kind, payload }) {    const openid = assertGroupOpenid(groupOpenid)
    if (!GROUP_REQUEST_KINDS[kind]) throw new Error('未知的申请类型')
    const previous = state.groupChangeRequests.find((item) => item.groupOpenid === openid && item.kind === kind)
    const entry = {
      id: previous?.id ?? `req-${Date.now().toString(36)}-${randomInt(1000, 9999).toString(36)}`,
      groupOpenid: openid,
      groupName: state.targets.find((item) => item.scope === 'group' && item.openid === openid)?.name ?? '',
      kind,
      payload: payload && typeof payload === 'object' ? payload : {},
      requestedAt: new Date().toISOString(),
      requestedBy: '分群网页',
    }
    state.groupChangeRequests = state.groupChangeRequests.filter((item) => !(item.groupOpenid === openid && item.kind === kind))
    state.groupChangeRequests.push(entry)
    if (state.groupChangeRequests.length > 200) state.groupChangeRequests = state.groupChangeRequests.slice(-200)
    recordGroupRequestEvent(entry, 'requested')
    persistState()
    appendLog({
      at: new Date().toISOString(), scope: 'group', openid,
      name: entry.groupName || '分群网页申请',
      text: `申请修改「${GROUP_REQUEST_KINDS[kind]}」`, ok: true, kind: 'group-request',
    })
    return entry
  }

  /** 把一条已同意的申请落成真实配置（逻辑与面板保存一致）。 */
  function applyGroupRequest(request) {
    const groupOpenid = request.groupOpenid
    const payload = request.payload && typeof request.payload === 'object' ? request.payload : {}
    if (request.kind === 'features') {
      // 只处理「打开」：把申请里的功能从本群屏蔽列表里去掉（全部屏蔽时按全部功能算）
      const unblock = Array.isArray(payload.unblock) ? payload.unblock : []
      const block = getGroupBlock(groupOpenid) ?? { all: false, features: [] }
      const base = block.all === true ? new Set(GROUP_FEATURES) : new Set(Array.isArray(block.features) ? block.features : [])
      const features = [...base].filter((item) => !unblock.includes(item))
      handleGroupBlocks({ action: 'save', groupOpenid, all: false, features })
      return
    }
    if (request.kind === 'welcome') {
      saveGroupWelcome({ groupOpenid, enabled: payload.enabled !== false, text: payload.text })
      // 单独板块开关 ↔ 群功能开关里的「入群欢迎」，保持一致
      setGroupBlockFeatureEnabled(groupOpenid, 'welcome', payload.enabled !== false)
      return
    }
    if (request.kind === 'joinAnswer') {
      saveJoinAnswer({
        groupOpenid,
        enabled: true,
        question: payload.question,
        answer: payload.answer,
      })
      return
    }
    if (request.kind === 'joinLevel') {
      saveJoinLevelRule({
        groupOpenid,
        enabled: payload.enabled === true,
        minLevel: payload.minLevel,
      })
      return
    }
    if (request.kind === 'joinStar') {
      saveJoinStarRule({
        groupOpenid,
        enabled: payload.enabled === true,
        repoUrl: payload.repoUrl,
      })
      return
    }
    if (request.kind === 'joinWhitelist') {
      saveJoinWhitelistRule({
        groupOpenid,
        enabled: payload.enabled === true,
        url: payload.url,
        outside: payload.outside,
      })
      return
    }
    if (request.kind === 'joinVerifyFail') {
      const previous = state.joinVerifyRules[groupOpenid] ?? {}
      state.joinVerifyRules[groupOpenid] = {
        ...previous,
        failAction: payload.failAction === 'mute' ? 'mute' : 'kick',
        muteMinutes: Math.max(1, Math.min(43200, Number(payload.muteMinutes) || 60)),
        updatedAt: new Date().toISOString(),
      }
      persistState()
      return
    }
    if (request.kind === 'joinVerifySettings') {
      const previous = state.joinVerifyRules[groupOpenid] ?? {}
      state.joinVerifyRules[groupOpenid] = {
        ...previous,
        method: payload.method === 'button' ? 'button' : 'code',
        muteOnJoin: payload.muteOnJoin === 'mute30d' ? 'mute30d' : 'none',
        updatedAt: new Date().toISOString(),
      }
      persistState()
      return
    }
    if (request.kind === 'joinVerifySecond') {
      const current = Array.isArray(liveConfig.joinVerifySecondGroups) ? liveConfig.joinVerifySecondGroups : []
      const groups = payload.enabled === true
        ? [...new Set([...current, groupOpenid])]
        : current.filter((item) => item !== groupOpenid)
      saveConfigPatch({
        joinVerifySecondGroups: groups,
        joinVerifySecondEnabled: groups.length > 0,
      })
      return
    }
    if (request.kind === 'manager') {
      const memberOpenid = assertMemberOpenid(payload.memberOpenid)
      if (!isGroupDelegate(groupOpenid, memberOpenid)) {
        state.groupManagers.push({
          groupOpenid,
          memberOpenid,
          name: String(payload.name ?? '').slice(0, 60),
          addedBy: '分群网页（已审批）',
          addedAt: new Date().toISOString(),
        })
        persistState()
      }
      return
    }
    if (request.kind === 'joinVerify') {
      // 只改群功能开关；全局名单/flag 由 deriveGlobalFeatureConfig 自动派生
      setGroupBlockFeatureEnabled(groupOpenid, 'joinVerify', payload.enabled === true)
      return
    }
    if (request.kind === 'cleanup') {
      const current = Array.isArray(liveConfig.inactiveCleanupGroups) ? liveConfig.inactiveCleanupGroups : []
      const groups = payload.enabled === true
        ? [...new Set([...current, groupOpenid])]
        : current.filter((item) => item !== groupOpenid)
      saveConfigPatch({
        inactiveCleanupEnabled: groups.length > 0,
        inactiveCleanupGroups: groups,
        inactiveCleanupTime: String(payload.time ?? '03:00').slice(0, 5),
        inactiveCleanupDays: Math.max(1, Math.min(3650, Number(payload.days) || 30)),
        inactiveCleanupMaxLevel: Math.max(0, Math.min(100, Number(payload.maxLevel) || 1)),
        inactiveCleanupMode: ['every', 'monthly'].includes(payload.mode) ? payload.mode : 'daily',
        inactiveCleanupEveryDays: Math.max(1, Math.min(365, Number(payload.everyDays) || 7)),
        inactiveCleanupMonthDay: Math.max(1, Math.min(31, Number(payload.monthDay) || 1)),
      })
      return
    }
    if (request.kind === 'fortune') {
      // 只改群功能开关；全局名单/flag 由 deriveGlobalFeatureConfig 自动派生
      setGroupBlockFeatureEnabled(groupOpenid, 'fortune', payload.enabled === true)
      return
    }
    throw new Error('未知的申请类型')
  }

  function resolveGroupRequest({ id, approve }) {
    const request = state.groupChangeRequests.find((item) => item.id === String(id ?? ''))
    if (!request) throw new Error('申请不存在或已处理')
    if (approve === true) applyGroupRequest(request)
    state.groupChangeRequests = state.groupChangeRequests.filter((item) => item.id !== request.id)
    recordGroupRequestEvent(request, approve === true ? 'approved' : 'rejected')
    persistState()
    appendLog({
      at: new Date().toISOString(), scope: 'group', openid: request.groupOpenid,
      name: request.groupName || '分群网页申请',
      text: `${approve === true ? '同意' : '拒绝'}申请「${GROUP_REQUEST_KINDS[request.kind] || request.kind}」`,
      ok: true, kind: 'group-request',
    })
    return { request, approved: approve === true }
  }

  function cancelPendingVerifications() {    let count = 0
    for (const entry of [...state.joinVerifications]) {
      clearVerification(entry)
      recentMemberAddHandled.delete(`${entry.groupOpenid}:${entry.memberOpenid}`)
      count += 1
    }
    return count
  }

  const remoteServer = createRemoteServer({
    getConfig: () => liveConfig,
    sendTargets: (input, text, meta) => sendTargets(input, text, meta),
    composeLine: (topic) => composeLine(topic),
    sendMediaTargets: (input, options, caption, mention) => sendMediaTargets(input, options, caption, mention),
    snapshot: () => snapshot(),
    // 主网页问答库条目列表：remote.js 要同步拿到，不能用 async 的 remoteApi.qa
    qaEntries: () => [...qa].sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt))),
    api: remoteApi,
    checkinImage: {
      resolve: (name) => resolveCheckinImageFile(name),
    },
    assets: {
      resolve: (name) => resolveAssetFile(name),
    },
    groupPage: {
      resolve: (token) => resolveGroupPage(token),
      say: (token, text, mention) => sayGroupPage(token, text, mention),
      overview: (token) => groupPageOverview(token),
      action: (token, action, body) => groupPageAction(token, action, body),
    },
    // QQ 开放平台 Webhook 回调（/qqbot/webhook，不带 token）：验证回调地址 + 验签 + 事件分发
    webhook: (rawBody, headers) => webhookHandler(rawBody, headers),
    // 外网实时日志（/logs?token=...）：读取统一日志文件
    logs: { file: ALL_LOG_FILE },
    logger,
  })

  ctx.effect(() => {
    if (liveConfig.webEnabled) remoteServer.start()
    return () => remoteServer.stop()
  }, 'qq-free.remote')

  const tunnel = createTunnel({
    dataDir: DATA_DIR,
    getConfig: () => liveConfig,
    logger,
  })

  ctx.effect(() => {
    // 不再启动 cloudflared：旧版本留下的隧道进程直接收掉，保证对外只有 Funnel 固定域名
    tunnel.stop(true)
    return () => tunnel.stop(true)
  }, 'qq-free.tunnel')

  // 固定公网地址：识别到 Tailscale Funnel 的固定域名后写进配置，之后重启不再变化
  const publicBaseDetect = { detected: '', lastError: '', checkedAt: 0, binary: '' }
  let publicBaseBusy = false

  async function refreshPublicBaseUrl() {
    if (publicBaseBusy) return
    if (liveConfig.webEnabled !== true) return
    // 测试环境（QQF_DISABLE_FUNNEL=1）：不碰本机真实 Funnel，避免测试临时端口把公网链接改走
    if (process.env.QQF_DISABLE_FUNNEL === '1') return
    publicBaseBusy = true
    try {
      const port = Number(liveConfig.webPort) || 8788
      publicBaseDetect.binary = findTailscaleBinary()
      publicBaseDetect.checkedAt = Date.now()
      // 关键：即使已经保存过 publicBaseUrl，也要检查 Funnel 是否还指向本插件端口。
      // 别的程序（例如 DSH 自带的隧道插件）会把根路径改到别的端口，导致公网网页打不开。
      const funnel = await ensureTailscaleFunnel(port)
      if (funnel.applied && funnel.ok) {
        appendLog({
          at: new Date().toISOString(), scope: 'system', name: '公网地址',
          text: `已自动把 Tailscale Funnel 指回 127.0.0.1:${port}`, ok: true, kind: 'public-url',
        })
        logger.info(`qq-free: 已自动恢复 Tailscale Funnel → 127.0.0.1:${port}`)
      } else if (!funnel.ok && funnel.reason) {
        publicBaseDetect.lastError = `Tailscale Funnel 不可用：${funnel.reason}`
      }
      const detected = await detectTailscaleBaseUrl(port, publicBaseDetect.binary)
      if (detected.length === 0) {
        publicBaseDetect.lastError = publicBaseDetect.binary.length === 0
          ? '未找到 tailscale，可在「固定公网地址」里手动填写'
          : `Tailscale Funnel 未指向 127.0.0.1:${port}（可执行 tailscale funnel ${port}）`
        return
      }
      publicBaseDetect.detected = detected
      publicBaseDetect.lastError = ''
      // 已经手动/自动配置过固定地址时不要覆盖（地址本身没变，只是把 Funnel 路由修回本端口）
      if (String(liveConfig.publicBaseUrl || '').trim().length > 0) return
      saveConfigPatch({ publicBaseUrl: detected })
      appendLog({
        at: new Date().toISOString(), scope: 'system', name: '公网地址',
        text: `固定公网地址：${detected}`, ok: true, kind: 'public-url',
      })
      logger.info(`qq-free: 固定公网地址 ${detected}`)
    } catch (error) {
      publicBaseDetect.lastError = error instanceof Error ? error.message : String(error)
    } finally {
      publicBaseBusy = false
    }
  }

  /** 启动/保存时先把 Funnel 修好（机器重启、Tailscale 重装后配置可能丢失），地址保持同一个。 */
  async function ensureStablePublicUrl() {
    if (liveConfig.webEnabled !== true) return
    // 测试环境（QQF_DISABLE_FUNNEL=1）：不碰本机真实 Funnel
    if (process.env.QQF_DISABLE_FUNNEL === '1') return
    const port = Number(liveConfig.webPort) || 8788
    try {
      const funnel = await ensureTailscaleFunnel(port)
      publicBaseDetect.binary = findTailscaleBinary()
      if (funnel.applied && funnel.ok) {
        appendLog({
          at: new Date().toISOString(), scope: 'system', name: '公网地址',
          text: `已自动把 Tailscale Funnel 指回 127.0.0.1:${port}`, ok: true, kind: 'public-url',
        })
        logger.info(`qq-free: 已自动恢复 Tailscale Funnel → 127.0.0.1:${port}`)
      } else if (!funnel.ok && funnel.reason) {
        publicBaseDetect.lastError = `Tailscale Funnel 不可用：${funnel.reason}`
      }
    } catch (error) {
      publicBaseDetect.lastError = error instanceof Error ? error.message : String(error)
    }
    await refreshPublicBaseUrl()
  }

  // 一次性迁移 v2：把黑名单（features=屏蔽）转成白名单（enabled=开启）。
  // 只保留「用户确实看到过生效」的功能：入群欢迎/运势等 per-group 有配置的，或全局名单里明确列出的。
  if (state.migrations.featureWhitelistMigrated !== true) {
    const verifyList = new Set(Array.isArray(liveConfig.joinVerifyGroups) ? liveConfig.joinVerifyGroups : [])
    const fortuneList = new Set(Array.isArray(liveConfig.fortuneGroups) ? liveConfig.fortuneGroups : [])
    const welcomeList = new Set(Array.isArray(liveConfig.welcomeGroups) ? liveConfig.welcomeGroups : [])
    const moderationList = new Set(Array.isArray(liveConfig.moderationGroups) ? liveConfig.moderationGroups : [])
    for (const target of state.targets) {
      if (target.scope !== 'group') continue
      const openid = target.openid
      let block = state.groupBlocks.find((item) => item.groupOpenid === openid)
      if (!block) {
        block = { groupOpenid: openid, all: true, features: [], enabled: [], updatedAt: new Date().toISOString() }
        state.groupBlocks.push(block)
        continue
      }
      if (Array.isArray(block.enabled)) continue
      // 从旧黑名单推导「当时确实生效」的功能，避免迁移后用户原本能用的功能突然全灭
      const on = []
      if (block.all !== true) {
        const blocked = new Set(Array.isArray(block.features) ? block.features : [])
        for (const feature of GROUP_FEATURES) {
          if (blocked.has(feature)) continue
          on.push(feature)
        }
      }
      block.enabled = on
      block.features = GROUP_FEATURES.filter((item) => !on.includes(item))
      block.updatedAt = new Date().toISOString()
    }
    state.migrations.featureWhitelistMigrated = true
    persistState()
    logger.info('qq-free: 功能开关已迁移为白名单模型（需要哪些功能请在各群显式打开）')
  }
  // 一次性迁移：把「历史生效状态」固化成每个群的开关记录。
  // 之后 featureEnabled() 只读群开关，不再受全局名单影响，也不会因为「没有记录」而默认开启。
  if (state.migrations.featureBlockCanonicalized !== true) {
    const verifyOn = liveConfig.joinVerifyEnabled === true
    const verifyList = Array.isArray(liveConfig.joinVerifyGroups) ? liveConfig.joinVerifyGroups : []
    const fortuneOn = liveConfig.fortuneEnabled === true
    const fortuneList = Array.isArray(liveConfig.fortuneGroups) ? liveConfig.fortuneGroups : []
    const welcomeOn = liveConfig.welcomeEnabled === true
    const welcomeList = Array.isArray(liveConfig.welcomeGroups) ? liveConfig.welcomeGroups : []
    const moderationOn = liveConfig.moderationEnabled === true
    const moderationList = Array.isArray(liveConfig.moderationGroups) ? liveConfig.moderationGroups : []
    for (const target of state.targets) {
      if (target.scope !== 'group') continue
      const openid = target.openid
      let block = state.groupBlocks.find((item) => item.groupOpenid === openid)
      if (!block) {
        block = { groupOpenid: openid, all: false, features: [], updatedAt: new Date().toISOString() }
        state.groupBlocks.push(block)
      }
      if (block.all === true) continue
      const blocked = new Set(Array.isArray(block.features) ? block.features : [])
      // 历史判定（与旧代码一致）→ 没生效的写进屏蔽列表
      const legacy = {
        joinVerify: verifyOn && verifyList.includes(openid),
        fortune: fortuneOn && (fortuneList.length === 0 || fortuneList.includes(openid)),
        welcome: welcomeOn && (welcomeList.length === 0 || welcomeList.includes(openid)),
        moderation: moderationOn && (moderationList.length === 0 || moderationList.includes(openid)),
      }
      for (const [feature, on] of Object.entries(legacy)) {
        if (on) blocked.delete(feature)
        else blocked.add(feature)
      }
      block.features = GROUP_FEATURES.filter((item) => blocked.has(item))
      block.updatedAt = new Date().toISOString()
    }
    state.migrations.featureBlockCanonicalized = true
    persistState()
    logger.info('qq-free: 已把历史功能开关固化为每群设置（后续只按群开关判定）')
  }
  // 启动时按「群功能开关」校准一次全局 flag / 名单，修掉历史遗留的两边不一致。
  // 这样不管以前是哪套配置写的，启动后「后台显示」和「实际生效」一定一致。
  try {
    const aligned = reconcileFeatureConfig()
    if (aligned.changed === true) logger.info('qq-free: 启动校准完成（全局设置已按群功能开关对齐）')
  } catch (error) {
    logger.warn(`qq-free: 启动校准失败 ${error instanceof Error ? error.message : String(error)}`)
  }

  ctx.effect(() => {
    if (liveConfig.webEnabled !== true) return () => {}
    const first = setTimeout(() => { safeBackground(ensureStablePublicUrl(), '恢复固定公网地址') }, 2000)
    // 30 秒自检一次：别的程序（如 DSH 自带隧道）可能把 Funnel 根路径改到别的端口，
    // 改回来后公网网页和 /webhook 回调（入群申请、按钮互动）才会恢复。
    const every = Math.max(15_000, Number(process.env.QQF_PUBLIC_URL_CHECK_MS) || 30_000)
    const timer = setInterval(() => { safeBackground(refreshPublicBaseUrl(), '检查并修复公网地址') }, every)
    first.unref?.()
    timer.unref?.()
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, 'qq-free.public-url')

  // 定时核对「机器人在不在群里」：不在的群从后台隐藏（分群链接保留），重新进群自动恢复显示。
  ctx.effect(() => {
    if (process.env.QQF_DISABLE_MEMBERSHIP_SWEEP === '1') return () => {}
    const sweepDelay = Math.max(500, Number(process.env.QQF_MEMBERSHIP_SWEEP_DELAY_MS) || 8_000)
    const sweepEvery = Math.max(1000, Number(process.env.QQF_MEMBERSHIP_SWEEP_MS) || GROUP_MEMBERSHIP_TTL_MS)
    const first = setTimeout(() => {
      safeBackground(sweepGroupMembership(), '核对机器人群成员状态')
    }, sweepDelay)
    const timer = setInterval(() => {
      safeBackground(sweepGroupMembership(), '核对机器人群成员状态')
    }, sweepEvery)
    first.unref?.()
    timer.unref?.()
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, 'qq-free.group-membership')

  // 定时把后台群名 / 成员名对齐 QQ 最新名称：QQ 里改过群名、群名片、昵称后，后台自动跟上。
  ctx.effect(() => {
    if (process.env.QQF_DISABLE_NAME_SYNC === '1') return () => {}
    const every = Math.max(60_000, Number(process.env.QQF_NAME_SYNC_MS) || 30 * 60_000)
    const firstDelay = Math.min(every, 5 * 60_000)
    const first = setTimeout(() => { safeBackground(refreshNamesFromOneBot(), '同步群名/成员名') }, firstDelay)
    const timer = setInterval(() => { safeBackground(refreshNamesFromOneBot(), '同步群名/成员名') }, every)
    first.unref?.()
    timer.unref?.()
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, 'qq-free.name-sync')

  const githubSync = createGitHubSync({
    pluginDir: PLUGIN_DIR,
    getConfig: () => liveConfig,
    logger,
  })

  const githubStar = createGitHubStar({
    getConfig: () => liveConfig,
    logger,
  })

  // 名单链接（QQ 号会随时更新）：每个群一份，定时预热 + 入群申请到来时按需刷新
  const joinWhitelist = createJoinWhitelist({
    getConfig: () => liveConfig,
    getRules: () => state.joinWhitelistRules,
    logger,
  })

  ctx.effect(() => {
    // 定时器常驻：主网页/分群网页里随时开关都能立刻生效，不用重启 DSH
    return joinWhitelist.startTimer()
  }, 'qq-free.join-whitelist')

  // 定时兜底：平台没推送（Webhook 回调 502 / 丢失）时主动拉一次入群申请，
  // 避免「QQ 等级达标却没自动同意」、入群申请通知也没发。
  ctx.effect(() => {
    if (process.env.QQF_DISABLE_JOIN_RECONCILE === '1') return () => {}
    const every = Math.max(15_000, Number(process.env.QQF_JOIN_RECONCILE_MS) || 60_000)
    const first = setTimeout(() => { safeBackground(reconcileJoinRequests(), '补拉入群申请') }, 8_000)
    const timer = setInterval(() => { safeBackground(reconcileJoinRequests(), '补拉入群申请') }, every)
    first.unref?.()
    timer.unref?.()
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, 'qq-free.join-reconcile')

  const oneBotLogin = createOneBotLogin({ logger })

  const cloud = createCloudSync({
    pluginDir: PLUGIN_DIR,
    getConfig: () => liveConfig,
    logger,
    onFileChange: (name) => githubSync.schedule(name),
  })

  ctx.effect(() => {
    cloud.start()
    return () => cloud.stop()
  }, 'qq-free.cloud')

  ctx.effect(() => {
    for (const entry of [...state.joinVerifications]) {
      if (entry.deferred === true) continue
      if (Date.now() > Number(entry.expiresAt)) {
        safeBackground(penalizeUnverified(entry, `${entry.name || entry.memberOpenid} 未在 ${Number(entry.minutes) || 2} 分钟内完成验证`), '验证超时处理')
      } else {
        scheduleVerification(entry)
      }
    }
    return () => {
      for (const timer of verificationTimers.values()) clearTimeout(timer)
      verificationTimers.clear()
    }
  }, 'qq-free.join-verify')

  ctx.effect(() => {
    const tick = () => {
      void runAnnouncements().catch((error) => {
        logger.warn(`qq-free: 定时公告失败 ${error instanceof Error ? error.message : String(error)}`)
      })
      void runInactiveCleanup().catch((error) => {
        logger.warn(`qq-free: 沉默清理失败 ${error instanceof Error ? error.message : String(error)}`)
      })
    }
    tick()
    const timer = setInterval(tick, 20_000)
    timer.unref?.()
    return () => clearInterval(timer)
  }, 'qq-free.announcements')

  const UPDATE_REPO = 'chen7911012012-code/dsh-qq-free'

  function versionParts(value) {
    return String(value ?? '').replace(/^v/i, '').split(/[.+-]/).map((part) => Number.parseInt(part, 10) || 0)
  }

  function isNewerVersion(current, latest) {
    const left = versionParts(current)
    const right = versionParts(latest)
    const length = Math.max(left.length, right.length)
    for (let index = 0; index < length; index += 1) {
      const a = left[index] ?? 0
      const b = right[index] ?? 0
      if (b > a) return true
      if (b < a) return false
    }
    return false
  }

  async function checkUpdate() {
    let response
    try {
      response = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'dsh-qq-free-update-check' },
        signal: AbortSignal.timeout(25_000),
      })
    } catch (error) {
      throw new Error(`连接 GitHub 失败：${error instanceof Error ? error.message : String(error)}`)
    }
    if (!response.ok) throw new Error(`GitHub 返回 HTTP ${response.status}`)
    const release = await response.json()
    const latest = String(release.tag_name || release.name || '').replace(/^v/i, '')
    if (latest.length === 0) throw new Error('GitHub Release 没有版本号')
    const assets = Array.isArray(release.assets)
      ? release.assets.map((asset) => ({ name: asset.name, url: asset.browser_download_url, size: asset.size }))
      : []
    return {
      current: PACKAGE_VERSION,
      latest,
      hasUpdate: isNewerVersion(PACKAGE_VERSION, latest),
      name: String(release.name ?? `v${latest}`),
      notes: String(release.body ?? '').slice(0, 2000),
      url: String(release.html_url ?? ''),
      assets,
    }
  }

  async function downloadUpdate() {
    const info = await checkUpdate()
    const asset = info.assets.find((item) => item.name === 'dsh-qq-free.tgz')
      ?? info.assets.find((item) => item.name.endsWith('.tgz'))
    if (!asset) throw new Error('这个 Release 没有 tgz 包')
    let response
    try {
      response = await fetch(asset.url, {
        headers: { 'user-agent': 'dsh-qq-free-update-download' },
        signal: AbortSignal.timeout(120_000),
      })
    } catch (error) {
      throw new Error(`下载失败：${error instanceof Error ? error.message : String(error)}`)
    }
    if (!response.ok) throw new Error(`下载失败：HTTP ${response.status}`)
    const buffer = Buffer.from(await response.arrayBuffer())
    const dir = join(DATA_DIR, 'updates')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `dsh-qq-free-${info.latest}.tgz`)
    writeFileSync(file, buffer)
    return {
      ...info,
      file,
      bytes: buffer.length,
      installHint: `dsh plugin --profile <profile> add "${file}"`,
    }
  }

  // ── 目标（会话）管理 ─────────────────────────────────────────────────────

  function findTarget(idOrKey) {
    if (!idOrKey) return null
    return state.targets.find((t) => t.id === idOrKey || targetKey(t) === idOrKey) ?? null
  }

  function resolveTarget(input) {
    if (input && typeof input === 'object' && typeof input.openid === 'string' && input.openid.length > 0) {
      const scope = input.scope === 'c2c' ? 'c2c' : 'group'
      return { scope, openid: input.openid, name: String(input.name ?? '') }
    }
    const text = String(input ?? '').trim()
    if (text.length === 0) {
      const fallback = findTarget(liveConfig.defaultTarget)
        ?? state.targets.find((target) => target.notMember !== true)
        ?? null
      if (fallback === null) throw new Error('还没有可用的会话目标，请先在「会话目标」里添加一个群或私聊')
      return { scope: fallback.scope, openid: fallback.openid, name: fallback.name }
    }
    const saved = findTarget(text)
    if (saved !== null) return { scope: saved.scope, openid: saved.openid, name: saved.name }
    if (/^(group|c2c)-[a-z0-9]+$/i.test(text)) {
      throw new Error('这个会话目标已经不存在了，请刷新页面重新选择')
    }
    const direct = /^(group|c2c):(.+)$/.exec(text)
    if (direct !== null) return { scope: direct[1], openid: direct[2].trim(), name: '' }
    return { scope: 'group', openid: text, name: '' }
  }

  function findBoard(input) {
    const value = String(input ?? '').trim()
    if (value.length === 0) return null
    return state.boards.find((board) => board.id === value || board.name === value) ?? null
  }

  /** 目标可以是单个会话，也可以是板块（1–3 个群）。 */
  function resolveTargets(input) {
    const board = findBoard(input)
    if (board !== null) {
      const targets = board.targetIds
        .map((id) => findTarget(id))
        .filter((target) => target !== null)
      if (targets.length === 0) throw new Error('这个板块里没有有效的群聊目标')
      return targets
    }
    return [resolveTarget(input)]
  }

  function resolveSavedTargets(preferred) {
    const board = findBoard(preferred)
    if (board !== null) return resolveTargets(board.id)
    if (preferred) {
      const saved = findTarget(preferred)
      if (saved === null) throw new Error('自动发言的目标已经不存在了，请在「自动发言」里重新选择')
      return [{ scope: saved.scope, openid: saved.openid, name: saved.name }]
    }
    const fallback = findTarget(liveConfig.defaultTarget)
      ?? state.targets.find((target) => target.notMember !== true)
      ?? null
    if (fallback === null) throw new Error('还没有可用的会话目标，请先在「会话目标」里添加一个群或私聊')
    return [{ scope: fallback.scope, openid: fallback.openid, name: fallback.name }]
  }

  function upsertTarget(target) {
    const existing = state.targets.find((t) => t.scope === target.scope && t.openid === target.openid)
    if (existing !== undefined) {
      if (target.name) existing.name = target.name
      return existing
    }
    const created = {
      id: `${target.scope}-${Date.now().toString(36)}`,
      scope: target.scope,
      openid: target.openid,
      name: target.name || (target.scope === 'c2c' ? 'QQ 私聊' : 'QQ 群'),
      addedAt: new Date().toISOString(),
    }
    state.targets.push(created)
    persistState()
    return created
  }

  // ── 自动发言 ─────────────────────────────────────────────────────────────

  let autoBusy = false
  let lastAutoError = ''

  function autoDue(now = Date.now()) {
    const interval = Math.max(1, Number(liveConfig.autoIntervalMinutes) || 0) * 60_000
    return now - (Number(state.lastAutoAt) || 0) >= interval
  }

  async function runAuto(force = false) {
    if (autoBusy) return { ok: false, error: '自动发言正在执行' }
    if (!liveConfig.autoEnabled && !force) return { ok: false, error: '自动发言未开启' }
    if (!force && inQuietHours(liveConfig)) return { ok: false, error: '处于静默时段' }
    if (!force && !autoDue()) return { ok: false, error: '还没到下一句的时间' }
    let targets = []
    try {
      // 目标可能因为换账号/手动删除而失效：这里必须兜住，不能让定时器抛异常（会直接把进程带走）
      targets = resolveSavedTargets(liveConfig.autoTarget || liveConfig.defaultTarget)
    } catch (error) {
      lastAutoError = error instanceof Error ? error.message : String(error)
      rememberError(lastAutoError)
      logger.warn(`qq-free: 自动发言跳过: ${lastAutoError}`)
      return { ok: false, error: lastAutoError }
    }
    const available = targets.filter((target) => !quotaExceeded(target)
      && !(target.scope === 'group' && (isGroupAllBlocked(target.openid) || isGroupFeatureBlocked(target.openid, 'auto'))))
    if (available.length === 0) {
      lastAutoError = '已达到今日主动消息配额'
      return { ok: false, error: lastAutoError }
    }
    autoBusy = true
    try {
      const text = await composeLine(liveConfig.autoTopics)
      // 配图：填了就把图和文字合成一条发（自主发言不引用任何消息）
      const autoImage = String(liveConfig.autoImageUrl ?? '').trim()
      const sent = []
      let lastFailure = ''
      for (const target of available) {
        try {
          let result
          if (autoImage.length > 0 && target.scope === 'group') {
            // 图文合并成一条（不引用任何消息）
            await sendTextWithAvatar(target, text, autoImage, { kind: 'auto' })
            result = { messageId: '' }
          } else {
            result = await sendText(target, text, { kind: 'auto' })
          }
          sent.push({ target, messageId: result.messageId })
        } catch (error) {
          lastFailure = error instanceof Error ? error.message : String(error)
        }
      }
      if (sent.length === 0) throw new Error(lastFailure || '自动发言发送失败')
      state.lastAutoAt = Date.now()
      lastAutoError = lastFailure
      persistState()
      logger.info(`qq-free: 自动发言 → ${sent.map((item) => `${item.target.scope}:${item.target.openid}`).join(', ')}`)
      return { ok: true, text, target: sent[0].target, targets: sent.map((item) => item.target) }
    } catch (error) {
      lastAutoError = error instanceof Error ? error.message : String(error)
      rememberError(lastAutoError)
      logger.warn(`qq-free: 自动发言失败: ${lastAutoError}`)
      return { ok: false, error: lastAutoError }
    } finally {
      autoBusy = false
    }
  }

  ctx.effect(() => {
    const timer = setInterval(() => {
      if (!liveConfig.autoEnabled || autoBusy) return
      if (inQuietHours(liveConfig)) return
      if (!autoDue()) return
      safeBackground(runAuto(false), '自动发言')
    }, 30_000)
    timer.unref?.()
    return () => clearInterval(timer)
  }, 'qq-free.auto-timer')

  // 注意：不再后台自动调用「获取群成员列表」接口（需白名单权限）。
  // 成员名单改为靠事件同步：新人入群、群内发言、退群/被移出事件即时更新；
  // 需要时仍可在面板/网页手动点「同步群成员」调用接口。

  // ── HTTP 路由 ────────────────────────────────────────────────────────────

  function snapshot() {
    const cfg = liveConfig
    const llm = ctx.get('llm')
    const providers = providerIds()
    const today = todayKey()
    const usage = state.targets.map((target) => ({
      id: target.id,
      key: targetKey(target),
      used: Number(state.usage[`${today}|${targetKey(target)}`]) || 0,
    }))
    const autoTarget = findTarget(cfg.autoTarget) ?? findTarget(cfg.defaultTarget) ?? null
    const nextAt = state.lastAutoAt
      ? new Date(Number(state.lastAutoAt) + Math.max(1, Number(cfg.autoIntervalMinutes) || 0) * 60_000).toISOString()
      : null
    return {
      ok: true,
      version: PACKAGE_VERSION,
      creator: liveConfig.creatorMode === true,
      credential: {
        configured: Boolean(cfg.appId && cfg.appSecret),
        appId: cfg.appId || '',
        source: credentialSource,
      },
      startupCheck: state.startupCheck ?? null,
      model: {
        provider: cfg.provider || '',
        model: cfg.model || '',
        available: Boolean(llm && typeof llm.stream === 'function'),
        providers,
      },
      persona: cfg.persona || '',
      defaultTarget: cfg.defaultTarget || '',
      // 后台只显示机器人仍在的群：官方 bot_state / 移出群事件确认不在的群标 notMember 并隐藏
      // （state.targets 本身保留，分群链接与配置不受影响）
      targets: state.targets.filter((target) => target.scope !== 'group' || target.notMember !== true),
      auto: {
        enabled: Boolean(cfg.autoEnabled),
        targetId: autoTarget ? autoTarget.id : '',
        targetLabel: autoTarget ? `${autoTarget.name}（${autoTarget.scope === 'c2c' ? '私聊' : '群聊'}）` : '',
        intervalMinutes: Number(cfg.autoIntervalMinutes) || 0,
        topics: cfg.autoTopics || '',
        imageUrl: cfg.autoImageUrl || '',
        lastAt: state.lastAutoAt ? new Date(Number(state.lastAutoAt)).toISOString() : null,
        nextAt,
        quiet: inQuietHours(cfg),
        error: lastAutoError,
      },
      limits: {
        dailyLimit: Number(cfg.dailyLimit) || 0,
        quietHoursStart: cfg.quietHoursStart,
        quietHoursEnd: cfg.quietHoursEnd,
        maxText: MAX_TEXT,
      },
      usage,
      qa: qaStats(),
      // 问答库触发方式（关键词 / 仅 @机器人 / 两者）
      qaTriggerMode: ['keyword', 'at', 'both'].includes(String(liveConfig.qaTriggerMode))
        ? String(liveConfig.qaTriggerMode)
        : 'both',
      chat: {
        enabled: Boolean(liveConfig.chatEnabled),
        persona: liveConfig.chatPersona || '',
        agentPersona: liveConfig.chatAgentPersona || '',
        useQa: liveConfig.chatUseQa === true,
        ...chatChannel.status(),
      },
      // OneBot 只读同步状态（只读成员，不回复任何消息）
      napcat: {
        enabled: liveConfig.napcatSyncEnabled === true,
        wsUrl: String(liveConfig.napcatWsUrl || 'ws://127.0.0.1:3001'),
        statusRefreshSeconds: Math.max(60, Math.min(3600, Number(liveConfig.napcatStatusRefreshSeconds) || 300)),
        ...napcatClient.status(),
        levelSync: { ...levelSync },
        levelsCached: Object.keys(state.napcatLevels).length,
        events: { messages: napcatEventCache.messages.length, requests: napcatEventCache.requests.length },
      },
      // 入群检测来源（手动切换）：official=官方机器人 / onebot=OneBot
      joinDetect: { source: joinDetectSource() },
      // 机器人被拉进新群时先发的提示（新群默认全关，靠这句话让群主知道要来找主人开功能）
      joinBanner: {
        enabled: liveConfig.joinBannerEnabled !== false,
        text: String(liveConfig.joinBannerText ?? '') || '请加主人3645411938开启功能',
        sentGroups: Object.keys(state.joinBanners).length,
      },
      // 每个群最近一次「同步群成员」的时间/失败原因：界面据此提示 11253 无权限。
      memberSync: Object.fromEntries([...memberSyncMeta.keys()].map((key) => [key, memberSyncInfo(key)])),
      welcome: {
        enabled: Boolean(liveConfig.welcomeEnabled),
        text: liveConfig.welcomeText || '',
        groups: Array.isArray(liveConfig.welcomeGroups) ? liveConfig.welcomeGroups : [],
        perGroup: Object.fromEntries(Object.entries(state.groupWelcomes).map(([openid, entry]) => [openid, {
          enabled: entry.enabled === true,
          text: String(entry.text ?? ''),
          updatedAt: entry.updatedAt || '',
        }])),
        joinNoticeEnabled: Boolean(liveConfig.joinNoticeEnabled),
        joinNoticeAvatar: liveConfig.joinNoticeAvatar !== false,
      },
      pendingJoins: state.pendingJoins.slice(-30).reverse(),
      blockedMembers: state.blockedMembers.slice(-100),
      blockedMentions: state.blockedMentions.slice(-100),
      // OneBot 状态（主网页展示 + 群里 @机器人 /状态 用同一份数据）
      oneBotStatus: (() => {
        const st = napcatClient.status()
        return {
          connected: st.connected === true,
          running: st.running === true,
          online: st.online === true,
          good: st.good === true,
          oneBotStat: st.oneBotStat ?? null,
          oneBotVersion: st.oneBotVersion ?? null,
          statusAt: String(st.statusAt ?? ''),
          loginUser: String(st.loginUser ?? ''),
          loginNickname: String(st.loginNickname ?? ''),
          wsUrl: String(st.wsUrl ?? st.url ?? ''),
          calls: Number(st.calls) || 0,
          messages: napcatEventCache.messages.length,
          lastConnectedAt: String(st.lastConnectedAt ?? ''),
          lastError: String(st.lastError ?? ''),
          text: oneBotStatusText(),
        }
      })(),
      // 官方 bot_state 缓存（管理员权限 / 主动消息开关 / 接收消息范围）
      botStates: state.botStates,
      groupBlocks: state.groupBlocks.slice(-200),
      featureBlocks: state.featureBlocks.slice(-500),
      // 每个群开了哪些功能（新群默认全部关闭；获取信息恒开不在列表里），面板/主网页据此显示和创建分群网页链接
      groupFeatureStates: state.targets
        .filter((target) => target.scope === 'group' && target.notMember !== true)
        .map((target) => {
          const page = state.groupPages.find((item) => item.groupOpenid === target.openid)
          return {
            ...groupFeatureSummary(target.openid),
            groupName: target.name,
            pageUrl: page ? siteLink(`g/${page.token}`) : '',
            pageToken: page?.token ?? '',
          }
        }),
      announcements: state.announcements.slice(-50),
      pageAnnouncements: state.pageAnnouncements.slice(-50),
      groupChangeRequests: state.groupChangeRequests.slice(-50),
      // 分群网页权限申请记录（最新在前），界面用来显示「什么群·什么时候·申请了什么·结果」
      groupRequestHistory: state.groupRequestHistory.slice(-50).reverse(),
      groupManagers: state.groupManagers.slice(-200),
      groupPages: state.groupPages.map((item) => ({
        ...item,
        groupName: state.targets.find((target) => target.scope === 'group' && target.openid === item.groupOpenid)?.name ?? '',
        // 服务端算好完整链接，避免前端用相对路径（重启后也不会变）
        url: siteLink(`g/${item.token}`),
      })),
      fortune: {
        enabled: liveConfig.fortuneEnabled === true,
        groups: Array.isArray(liveConfig.fortuneGroups) ? liveConfig.fortuneGroups : [],
      },
      fortunes: Object.values(state.fortunes)
        .filter((item) => item && typeof item.memberOpenid === 'string')
        .sort((left, right) => String(right.date ?? '').localeCompare(String(left.date ?? '')))
        .slice(0, 100),
      checkins: {
        total: Object.keys(state.checkins).length,
        top: Object.values(state.checkins)
          .filter((item) => item && typeof item.memberOpenid === 'string')
          .sort((left, right) => (Number(right.points) || 0) - (Number(left.points) || 0))
          .slice(0, 10)
          .map((item) => ({
            name: item.name || '',
            memberOpenid: item.memberOpenid,
            points: Number(item.points) || 0,
            days: Number(item.days) || 0,
            lastDate: item.lastDate || '',
            imageUrl: String(item.imageUrl ?? ''),
            character: String(item.character ?? ''),
            work: String(item.work ?? ''),
          })),
      },
      joinVerifications: state.joinVerifications.map((item) => ({ groupOpenid: item.groupOpenid, memberOpenid: item.memberOpenid, name: item.name, expiresAt: item.expiresAt ?? 0, deferred: item.deferred === true, method: item.method === 'button' ? 'button' : 'code' })),
      joinAnswers: state.joinAnswers,
      joinLevelRules: state.joinLevelRules,
      // 每个群单独的人机验证设置（分群网页改的只写对应群，覆盖全局默认）
      joinVerifyRules: state.joinVerifyRules,
      // 每个群的 GitHub star 审核配置（项目链接各自独立）
      joinStarRules: Object.fromEntries(Object.entries(state.joinStarRules).map(([openid, rule]) => [openid, {
        enabled: rule.enabled === true,
        repoUrl: String(rule.repoUrl ?? ''),
        repoSlug: parseRepo(rule.repoUrl)?.slug ?? '',
        updatedAt: rule.updatedAt || '',
      }])),
      joinStar: {
        texts: {
          needUsername: liveConfig.joinStarTextNeedUsername,
          userMissing: liveConfig.joinStarTextUserMissing,
          needStar: liveConfig.joinStarTextNeedStar,
        },
        stats: state.statsGitHub ?? { checked: 0, approved: 0, warned: 0 },
        last: state.lastStarAudit ?? null,
        github: githubStar.status(),
      },
      // 名单链接自动同意入群（每群一份；主网页/面板/分群网页都能配，分群网页走申请）
      joinWhitelistRules: Object.fromEntries(Object.entries(state.joinWhitelistRules).map(([openid, rule]) => [openid, {
        enabled: rule.enabled === true,
        url: String(rule.url ?? ''),
        // 名单外怎么处理：ignore=不管（默认）/ reject=自动拒绝
        outside: rule.outside === 'reject' ? 'reject' : 'ignore',
        updatedAt: rule.updatedAt || '',
      }])),
      joinWhitelist: {
        intervalMinutes: Math.max(1, Math.min(1440, Number(liveConfig.joinWhitelistIntervalMinutes) || 5)),
        perGroup: Object.fromEntries(state.targets
          .filter((target) => target.scope === 'group')
          .map((target) => [target.openid, joinWhitelist.statusFor(target.openid)])),
        last: state.lastWhitelistAudit ?? null,
      },
      joinVerify: {
        enabled: liveConfig.joinVerifyEnabled === true,
        groups: Array.isArray(liveConfig.joinVerifyGroups) ? liveConfig.joinVerifyGroups : [],
        failAction: joinVerifyFailAction(),
        muteMinutes: joinVerifyMuteMinutes(),
        method: joinVerifyMethod(),
        muteOnJoin: joinVerifyMuteOnJoin(),
        secondEnabled: liveConfig.joinVerifySecondEnabled === true,
        secondGroups: Array.isArray(liveConfig.joinVerifySecondGroups) ? liveConfig.joinVerifySecondGroups : [],
        // 平台是否给了互动事件权限（按钮点击回调）；false 时按钮验证会自动改用发送数字
        interactionAvailable: chatChannel.status?.().interactionAvailable !== false,
        // Webhook 回调地址是否已验证通过（通过后按钮会用回调按钮，不再需要成员发消息）
        webhookActive: webhookActive === true,
      },
      inactiveCleanup: {
        enabled: liveConfig.inactiveCleanupEnabled === true,
        groups: Array.isArray(liveConfig.inactiveCleanupGroups) ? liveConfig.inactiveCleanupGroups : [],
        time: liveConfig.inactiveCleanupTime || '03:00',
        days: Number(liveConfig.inactiveCleanupDays) || 30,
        maxLevel: Number(liveConfig.inactiveCleanupMaxLevel) || 1,
        mode: ['every', 'monthly'].includes(liveConfig.inactiveCleanupMode) ? liveConfig.inactiveCleanupMode : 'daily',
        everyDays: Number(liveConfig.inactiveCleanupEveryDays) || 7,
        monthDay: Number(liveConfig.inactiveCleanupMonthDay) || 1,
        lastResult: state.lastCleanup || null,
      },
      ownerOpenid: liveConfig.ownerOpenid || '',
      boards: state.boards.map((board) => ({
        id: board.id,
        name: board.name,
        targetIds: board.targetIds,
        count: board.targetIds.length,
        targets: board.targetIds
          .map((id) => findTarget(id))
          .filter((target) => target !== null)
          .map((target) => ({ id: target.id, name: target.name, openid: target.openid })),
      })),
      moderation: {
        enabled: Boolean(liveConfig.moderationEnabled),
        groups: Array.isArray(liveConfig.moderationGroups) ? liveConfig.moderationGroups : [],
        words: Array.isArray(liveConfig.bannedWords) ? liveConfig.bannedWords : [],
        contentAi: liveConfig.contentFilterAi !== false,
        muteMinutes: Number(liveConfig.moderationMuteMinutes) || 10,
        muteAfter: Math.max(0, Math.round(Number(liveConfig.moderationMuteAfter) || 0)),
        kickAfter: Math.max(0, Math.round(Number(liveConfig.moderationKickAfter) || 0)),
        strikes: Object.entries(state.strikes)
          .map(([key, value]) => ({ key, ...value }))
          .sort((left, right) => (Number(right.count) || 0) - (Number(left.count) || 0))
          .slice(0, 50),
      },
      lastApproval: state.lastApproval,
      lastModerationEvent: state.lastModerationEvent ?? null,
      moderationEvents: Array.isArray(state.moderationEvents) ? state.moderationEvents.slice(0, 20) : [],
      chatLog: state.chatLog.slice(-50).reverse().map((entry) => ({ ...entry, atLabel: formatTime(entry.at) })),
      replyLogPath: state.replyLogPath || resolveReplyLogFile(),
      replyLogFile: liveConfig.replyLogFile || 'qq-replies.md',
      remote: {
        enabled: Boolean(liveConfig.webEnabled),
        port: Number(liveConfig.webPort) || 8788,
        token: liveConfig.webToken || '',
        urls: remoteUrls(Number(liveConfig.webPort) || 8788, liveConfig.webToken || ''),
        publicUrl: String(liveConfig.publicBaseUrl || '').trim(),
        publicUrls: String(liveConfig.publicBaseUrl || '').trim().length > 0
          ? [joinBaseUrl(liveConfig.publicBaseUrl, `?token=${encodeURIComponent(liveConfig.webToken || '')}`)]
          : [],
        publicUrlDetect: { ...publicBaseDetect },
        ...remoteServer.status(),
        tunnel: tunnel.status(),
      },
      cloud: cloud.status(),
      github: githubSync.status(),
      // 注意：这里只下发「最近的成员」给界面查名字用。成员完整名单走 /qq-free/group-members 按群单独拉，
      // 全量下发会让每次刷新多传几百 KB（历史上有 2500+ 成员 = 400KB+，手机端明显卡）。
      members: state.members.slice(-300).map((item) => ({
        groupOpenid: item.groupOpenid,
        openid: item.openid,
        name: memberDisplayName(item.name, item.openid),
        role: item.role,
        qq: String(item.qq ?? ''),
        level: Number.isFinite(Number(item.level)) ? Number(item.level) : null,
        qqLevel: Number.isFinite(Number(item.qqLevel)) ? Number(item.qqLevel) : null,
      })),
      log: state.log.slice(-80).reverse().map((entry) => ({ ...entry, atLabel: formatTime(entry.at) })),
      lastError: state.lastError,
      dataDir: DATA_DIR,
    }
  }

  function sendJson(res, status, body) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  function trusted(req) {
    const origin = req.headers.origin
    if (origin === undefined) return true
    try {
      return new URL(origin).host === req.headers.host
    } catch {
      return false
    }
  }

  async function readJsonBody(req, limit = 64 * 1024) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > limit) throw new Error('请求体过大')
      chunks.push(chunk)
    }
    if (size === 0) return {}
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }

  function route(handler) {
    return async (req, res) => {
      if (!trusted(req)) {
        sendJson(res, 403, { ok: false, error: 'forbidden' })
        return
      }
      try {
        await handler(req, res)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        sendJson(res, 400, { ok: false, error: message })
      }
    }
  }

  function requirePost(req, res) {
    if (req.method === 'POST') return true
    sendJson(res, 405, { ok: false, error: 'method not allowed' })
    return false
  }

  ctx.inject(['webServer'], (scoped) => {
    const webServer = scoped.webServer
    if (!webServer || typeof webServer.register !== 'function') return () => {}
    const disposers = []

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/update',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const action = String(body.action ?? 'check')
        if (action === 'download') {
          const result = await downloadUpdate()
          sendJson(res, 200, { ok: true, result })
          return
        }
        const result = await checkUpdate()
        sendJson(res, 200, { ok: true, result })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/state',
      handler: route((req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        reloadConfig()
        sendJson(res, 200, snapshot())
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/members-sync',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const groupOpenid = assertGroupOpenid(body.groupOpenid)
        if (body.auto === true) {
          const result = await maybeSyncGroupMembers(groupOpenid)
          sendJson(res, 200, { ok: true, ...result, state: snapshot() })
          return
        }
        const result = await syncMembersSmart(groupOpenid)
        sendJson(res, 200, { ok: true, ...result, state: snapshot() })
      }),
    }))

    // @ 群成员下拉框点击后才拉取该群成员，避免每次打开面板都下发全部成员
    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/group-members',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const groupOpenid = assertGroupOpenid(body.groupOpenid)
        sendJson(res, 200, { ok: true, members: groupMemberList(groupOpenid) })
      }),
    }))

    // OneBot 只读成员同步：只补全昵称，不发送任何消息
    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/napcat-sync',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const result = await syncMemberNamesFromNapCat()
        sendJson(res, 200, { ok: true, ...result, state: snapshot() })
      }),
    }))

    // 手动触发一次 OneBot 登录后的检查/恢复（自动恢复失败时用）
    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/napcat-recover',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        await recoverAfterNapcatLogin()
        sendJson(res, 200, { ok: true, state: snapshot() })
      }),
    }))

    // OneBot 群成员完整名单（只读展示，最多 500 人）
    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/napcat-roster',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const groupOpenid = assertGroupOpenid(body.groupOpenid)
        const members = await napcatRosterFor(groupOpenid, { force: true, levels: true })
        if (members === null) throw new Error('NapCat 未连接，或该群未在 NapCat 中匹配到')
        sendJson(res, 200, { ok: true, members })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/config',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        applyPanelConfig(body)
        sendJson(res, 200, { ok: true, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/targets',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const action = String(body.action ?? 'add')
        if (action === 'add') {
          const raw = body.target ?? body
          const target = resolveTarget({
            scope: raw.scope,
            openid: String(raw.openid ?? '').trim(),
            name: String(raw.name ?? '').trim(),
          })
          if (!target.openid) throw new Error('openid 不能为空')
          if (!/^\d{6,}$/.test(target.openid) && !/^[A-Za-z0-9_-]{8,}$/.test(target.openid)) {
            throw new Error('openid 看起来不合法：官方开放平台的群 / 用户 openid 通常是长串十六进制或大写字母数字')
          }
          const saved = upsertTarget(target)
          if (!liveConfig.defaultTarget) {
            const current = pickConfig(readJson(CONFIG_FILE, {}))
            writeJson(CONFIG_FILE, { ...current, defaultTarget: saved.id })
            reloadConfig()
          }
          sendJson(res, 200, { ok: true, target: saved, state: snapshot() })
          return
        }
        if (action === 'remove') {
          const id = String(body.id ?? body.target ?? '')
          const before = state.targets.length
          const removed = state.targets.find((target) => target.id === id || targetKey(target) === id)
          state.targets = state.targets.filter((target) => target !== removed)
          if (state.targets.length === before) throw new Error('没有找到这个会话目标')
          // 清掉指向它的默认目标 / 自动发言目标，避免移除后静默改投别的会话
          const current = pickConfig(readJson(CONFIG_FILE, {}))
          const next = { ...current }
          if (removed !== undefined && next.defaultTarget === removed.id) next.defaultTarget = ''
          if (removed !== undefined && next.autoTarget === removed.id) next.autoTarget = ''
          if (next.defaultTarget !== current.defaultTarget || next.autoTarget !== current.autoTarget) {
            writeJson(CONFIG_FILE, next)
            reloadConfig()
          }
          persistState()
          sendJson(res, 200, { ok: true, state: snapshot() })
          return
        }
        throw new Error(`未知操作：${action}`)
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/send',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const text = String(body.text ?? '')
        const kind = String(body.kind ?? 'manual')
        const results = await sendTargets(body.targetId ?? body.target ?? '', text, { kind, mention: body.mention })
        sendJson(res, 200, {
          ok: true,
          messageId: results[0]?.messageId ?? '',
          target: results[0]?.target ?? null,
          results,
        })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/send-media',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req, 12 * 1024 * 1024)
        const results = await sendMediaTargets(
          body.targetId ?? body.target ?? '',
          { type: body.type, url: body.url, path: body.path, data: body.data, fileName: body.fileName },
          typeof body.caption === 'string' ? body.caption : '',
          body.mention,
        )
        sendJson(res, 200, {
          ok: true,
          messageId: results[0]?.messageId ?? '',
          results,
        })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/generate',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const generatedText = await composeLine(String(body.topic ?? body.prompt ?? ''))
        if (body.send === true) {
          const results = await sendTargets(body.targetId ?? body.target ?? '', generatedText, { kind: 'generated', mention: body.mention })
          sendJson(res, 200, {
            ok: true,
            text: generatedText,
            messageId: results[0]?.messageId ?? '',
            sent: true,
            target: results[0]?.target ?? null,
            results,
          })
          return
        }
        sendJson(res, 200, { ok: true, text: generatedText, sent: false })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/desktop-reply',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const question = String(body.question ?? '').trim()
        if (question.length === 0) throw new Error('question 不能为空')
        const reply = await desktopAgentReply(question)
        sendJson(res, 200, { ok: true, text: reply })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/chat',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const messages = Array.isArray(body.messages) ? body.messages : []
        if (messages.length === 0) throw new Error('messages 不能为空')
        const transcript = messages
          .slice(-20)
          .map((message) => `${message.role === 'assistant' ? '助手' : '用户'}：${String(message.text ?? '')}`)
          .join('\n')
        const prompt = `下面是网页试聊记录，请以助手身份回复最后一条用户消息（只输出回复本身）：\n${transcript}`
        const text = await generateText({ system: personaText(), prompt, maxTokens: 600 })
        sendJson(res, 200, { ok: true, text })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/import',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const profileDir = process.env.DSH_PROFILE_DIR
        const candidates = [
          join(homedir(), '.dsh-qqbot', 'model-prefs.json'),
          ...(profileDir ? [join(profileDir, '.dsh-qqbot', 'model-prefs.json')] : []),
        ]
        let imported = 0
        let scanned = false
        let firstImported = null
        for (const file of candidates) {
          if (!existsSync(file)) continue
          scanned = true
          const prefs = readJson(file, {})
          const sessionIds = prefs && typeof prefs === 'object' && prefs.sessionIds && typeof prefs.sessionIds === 'object' ? prefs.sessionIds : {}
          for (const key of Object.keys(sessionIds)) {
            const match = /^qqbot:[^:]+:(group|c2c):([A-Za-z0-9_-]{8,})$/.exec(key)
            if (match === null) continue
            const scope = match[1]
            const openid = match[2]
            if (state.targets.some((target) => target.scope === scope && target.openid === openid)) continue
            const saved = upsertTarget({
              scope,
              openid,
              name: `${scope === 'group' ? 'QQ 群' : 'QQ 私聊'} ${openid.slice(-6)}`,
            })
            if (firstImported === null) firstImported = saved
            imported += 1
          }
        }
        if (!scanned) {
          throw new Error('没有找到官方 QQ 插件的数据文件（~/.dsh-qqbot/model-prefs.json），请手动添加 openid')
        }
        if (firstImported !== null) {
          const current = pickConfig(readJson(CONFIG_FILE, {}))
          if (!current.defaultTarget) writeJson(CONFIG_FILE, { ...current, defaultTarget: firstImported.id })
          reloadConfig()
        }
        persistState()
        sendJson(res, 200, { ok: true, imported, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/boards',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const action = String(body.action ?? 'add')
        if (action === 'add') {
          const name = String(body.name ?? '').trim().slice(0, 40)
          if (name.length === 0) throw new Error('板块名称不能为空')
          const targetIds = Array.isArray(body.targetIds) ? body.targetIds.map((id) => String(id)) : []
          if (targetIds.length < 1 || targetIds.length > 3) throw new Error('板块需要选择 1–3 个群聊')
          const targets = targetIds.map((id) => findTarget(id)).filter((target) => target !== null)
          if (targets.length !== targetIds.length) throw new Error('板块里有目标不存在，请刷新后重选')
          if (targets.some((target) => target.scope !== 'group')) throw new Error('板块只能包含群聊')
          const board = {
            id: `board-${Date.now().toString(36)}`,
            name,
            targetIds,
            createdAt: new Date().toISOString(),
          }
          state.boards.push(board)
          if (state.boards.length > 50) state.boards = state.boards.slice(-50)
          persistState()
          sendJson(res, 200, { ok: true, board, state: snapshot() })
          return
        }
        if (action === 'remove') {
          const id = String(body.id ?? '')
          const before = state.boards.length
          state.boards = state.boards.filter((board) => board.id !== id)
          if (state.boards.length === before) throw new Error('没有找到这个板块')
          persistState()
          sendJson(res, 200, { ok: true, state: snapshot() })
          return
        }
        throw new Error(`未知操作：${action}`)
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/blocklist',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const result = handleBlocklist(body)
        sendJson(res, 200, { ok: true, ...result, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/owner',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const ownerOpenid = String(body.ownerOpenid ?? '').trim()
        if (ownerOpenid.length > 0 && !/^[A-Za-z0-9_-]{8,}$/.test(ownerOpenid)) throw new Error('主人 openid 不合法')
        saveConfigPatch({ ownerOpenid })
        sendJson(res, 200, { ok: true, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/group-managers',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const action = String(body.action ?? 'list')
        if (action === 'save') {
          const groupOpenid = assertGroupOpenid(body.groupOpenid)
          const memberOpenid = assertMemberOpenid(body.memberOpenid)
          const name = String(body.name ?? '').trim().slice(0, 60)
          if (!isGroupDelegate(groupOpenid, memberOpenid)) {
            state.groupManagers.push({ groupOpenid, memberOpenid, name, addedBy: 'panel', addedAt: new Date().toISOString() })
            persistState()
          }
          sendJson(res, 200, { ok: true, state: snapshot() })
          return
        }
        if (action === 'remove') {
          state.groupManagers = state.groupManagers.filter((item) => !(item.groupOpenid === String(body.groupOpenid ?? '') && item.memberOpenid === String(body.memberOpenid ?? '')))
          persistState()
          sendJson(res, 200, { ok: true, state: snapshot() })
          return
        }
        sendJson(res, 200, { ok: true, list: state.groupManagers, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/inactive-cleanup',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        await readJsonBody(req)
        sendJson(res, 200, { ok: true, ...(await runInactiveCleanup(true)), state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/group-pages',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const result = handleGroupPages(body)
        sendJson(res, 200, { ok: true, ...result, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/join-verify/cancel',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const count = cancelPendingVerifications()
        sendJson(res, 200, { ok: true, cancelled: count, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/group-info',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const groupOpenid = assertGroupOpenid(body.groupOpenid)
        sendJson(res, 200, { ok: true, text: await groupInfoReply(groupOpenid) })
      }),
    }))

    // 权限完整性自检：逐项探测本群需要用到的能力，返回「哪项没开」
    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/permission-check',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const groupOpenid = assertGroupOpenid(body.groupOpenid)
        const result = await checkGroupPermissions(groupOpenid)
        appendLog({
          at: new Date().toISOString(),
          scope: 'group',
          openid: groupOpenid,
          name: '权限自检',
          text: result.ok ? '权限自检通过' : `权限自检发现问题：${result.missing.join('；')}`,
          ok: result.ok,
          kind: 'permission-check',
        })
        sendJson(res, 200, { ok: true, result })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/announcements',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req, 8 * 1024 * 1024)
        const result = body.action === 'run'
          ? handleAnnouncements(body)
          : handleAnnouncements(body)
        if (result && typeof result.then === 'function') {
          sendJson(res, 200, { ok: true, ...(await result), state: snapshot() })
          return
        }
        sendJson(res, 200, { ok: true, ...result, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/page-announcements',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const result = handlePageAnnouncements(body)
        sendJson(res, 200, { ok: true, ...result, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/feature-blocks',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const result = handleFeatureBlocks(body)
        sendJson(res, 200, { ok: true, ...result, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/group-blocks',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const result = handleGroupBlocks(body)
        sendJson(res, 200, { ok: true, ...result, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/cloud',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const action = String(body.action ?? 'status')
        if (action === 'save') {
          const patch = {
            cloudEnabled: body.enabled === true,
            cloudUrl: String(body.url ?? '').trim(),
            cloudUser: String(body.user ?? '').trim(),
            cloudAuto: body.auto !== false,
          }
          if (typeof body.password === 'string' && body.password.length > 0) patch.cloudPass = body.password
          if (body.clearPassword === true) patch.cloudPass = ''
          saveConfigPatch(patch)
          sendJson(res, 200, { ok: true, state: snapshot() })
          return
        }
        if (action === 'push') {
          const result = await cloud.push()
          sendJson(res, 200, { ok: true, result, state: snapshot() })
          return
        }
        if (action === 'pull') {
          const result = await cloud.pull()
          sendJson(res, 200, { ok: true, result, state: snapshot() })
          return
        }
        if (action === 'test') {
          const result = await cloud.test()
          sendJson(res, 200, { ok: true, result, state: snapshot() })
          return
        }
        sendJson(res, 200, { ok: true, result: cloud.status(), state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/github',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const action = String(body.action ?? 'status')
        if (action === 'save') {
          const patch = {
            githubEnabled: body.enabled === true,
            githubOwner: String(body.owner ?? '').trim(),
            githubRepo: String(body.repo ?? '').trim(),
            githubAuto: body.auto !== false,
          }
          if (typeof body.token === 'string' && body.token.length > 0) patch.githubToken = body.token.trim()
          if (body.clearToken === true) patch.githubToken = ''
          saveConfigPatch(patch)
          sendJson(res, 200, { ok: true, state: snapshot() })
          return
        }
        if (action === 'push') {
          const result = await githubSync.pushAll()
          sendJson(res, 200, { ok: true, result, state: snapshot() })
          return
        }
        sendJson(res, 200, { ok: true, result: githubSync.status(), state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/join-answer',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const result = handleJoinAnswer(body)
        sendJson(res, 200, { ok: true, ...result, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/join-level',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const result = await handleJoinLevel(body)
        sendJson(res, 200, { ok: true, ...result, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/welcome-group',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const action = String(body.action ?? 'save')
        if (action === 'save') {
          const groupOpenid = assertGroupOpenid(body.groupOpenid)
          const welcome = saveGroupWelcome({ groupOpenid, enabled: body.enabled === true, text: body.text })
          sendJson(res, 200, { ok: true, welcome, state: snapshot() })
          return
        }
        sendJson(res, 200, { ok: true, list: state.groupWelcomes, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/group-requests',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const action = String(body.action ?? 'list')
        if (action === 'approve' || action === 'reject') {
          const result = resolveGroupRequest({ id: body.id, approve: action === 'approve' })
          sendJson(res, 200, { ok: true, ...result, state: snapshot() })
          return
        }
        sendJson(res, 200, { ok: true, list: state.groupChangeRequests, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/moderation',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        if (String(body.action ?? 'reset') !== 'reset') throw new Error('未知操作')
        if (typeof body.key === 'string' && body.key.length > 0) delete state.strikes[body.key]
        else state.strikes = {}
        persistState()
        sendJson(res, 200, { ok: true, state: snapshot() })
      }),
    }))

    // GitHub star 入群审核：每群一个项目链接
    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/join-star',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const action = String(body.action ?? 'list')
        if (action === 'save') {
          sendJson(res, 200, { ok: true, ...handleJoinStar(body), state: snapshot() })
          return
        }
        if (action === 'test') {
          const username = extractUsername(String(body.username ?? ''))
          if (username.length === 0) throw new Error('先填一个 GitHub username 来核对')
          const result = await githubStar.verify(username, body.repoUrl)
          sendJson(res, 200, { ok: true, result })
          return
        }
        sendJson(res, 200, { ok: true, list: state.joinStarRules, status: githubStar.status(), state: snapshot() })
      }),
    }))

    // GitHub star 审核的三段提示文案（全局共用，占位符 {user} / {repo} / {group}）
    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/join-star-texts',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        saveConfigPatch({
          joinStarTextNeedUsername: String(body.needUsername ?? liveConfig.joinStarTextNeedUsername).slice(0, 500),
          joinStarTextUserMissing: String(body.userMissing ?? liveConfig.joinStarTextUserMissing).slice(0, 500),
          joinStarTextNeedStar: String(body.needStar ?? liveConfig.joinStarTextNeedStar).slice(0, 500),
        })
        sendJson(res, 200, { ok: true, state: snapshot() })
      }),
    }))

    // 名单链接自动同意入群（QQ 号名单随时更新；只在主网页/面板里开）
    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/join-whitelist',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const result = await remoteApi.joinWhitelist(body)
        sendJson(res, 200, { ok: true, ...result, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/qa',
      handler: route(async (req, res) => {
        if (req.method === 'GET' || req.method === 'HEAD') {
          sendJson(res, 200, {
            ok: true,
            entries: [...qa].sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt))),
            stats: qaStats(),
          })
          return
        }
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const action = String(body.action ?? 'add')
        if (action === 'trigger-mode') {
          const mode = String(body.mode ?? '')
          if (!['keyword', 'at', 'both'].includes(mode)) throw new Error('触发方式只能是 keyword / at / both')
          saveConfigPatch({ qaTriggerMode: mode })
          sendJson(res, 200, { ok: true, mode, qaTriggerMode: mode })
          return
        }
        if (action === 'add') {
          const saved = addQaEntry({
            question: body.question,
            answer: body.answer,
            keywords: typeof body.keywords === 'string' ? body.keywords.split(/[,，、\s]+/).filter(Boolean) : body.keywords,
          })
          sendJson(res, 200, { ok: true, entry: saved.entry, updated: saved.updated, stats: qaStats() })
          return
        }
        if (action === 'update') {
          const entry = updateQaEntry(String(body.id ?? ''), {
            question: body.question,
            answer: body.answer,
            keywords: typeof body.keywords === 'string' ? body.keywords.split(/[,，、\s]+/).filter(Boolean) : body.keywords,
            enabled: body.enabled,
          })
          sendJson(res, 200, { ok: true, entry, stats: qaStats() })
          return
        }
        if (action === 'remove') {
          const id = String(body.id ?? '')
          const before = qa.length
          qa = qa.filter((entry) => entry.id !== id)
          if (qa.length === before) throw new Error('没有找到这条问答')
          saveQa()
          sendJson(res, 200, { ok: true, stats: qaStats() })
          return
        }
        throw new Error(`未知操作：${action}`)
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/qa/lookup',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const question = String(body.question ?? '').trim()
        if (question.length === 0) throw new Error('问题不能为空')
        const match = findQaMatch(question)
        if (match !== null) {
          match.entry.hits = (Number(match.entry.hits) || 0) + 1
          saveQa()
          sendJson(res, 200, {
            ok: true,
            matched: true,
            source: 'library',
            score: Number(match.score.toFixed(3)),
            question,
            answer: match.entry.answer,
            entry: match.entry,
            stats: qaStats(),
          })
          return
        }
        if (body.fallback === true) {
          const answer = await generateText({
            system: `${personaText()}\n你正在回答一个具体问题，要准确、简洁，直接给答案，不要寒暄。`,
            prompt: `请回答这个问题：${question}`,
            maxTokens: 600,
          })
          sendJson(res, 200, {
            ok: true,
            matched: false,
            source: 'deepseek',
            score: 0,
            question,
            answer,
            stats: qaStats(),
          })
          return
        }
        sendJson(res, 200, {
          ok: true,
          matched: false,
          source: 'none',
          score: 0,
          question,
          answer: '',
          stats: qaStats(),
        })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/channel',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const enabled = body.enabled === true
        if (enabled && body.confirm !== true) {
          sendJson(res, 409, {
            ok: false,
            requiresConfirm: true,
            error: '启用 AI 对话通道前，请先在「插件」里停用官方 QQ 机器人插件（@tencent-connect/dsh-qqbot），否则两个连接会抢消息、重复回复。确认已停用后再点一次。',
          })
          return
        }
        const current = pickConfig(readJson(CONFIG_FILE, {}))
        const next = { ...current, chatEnabled: enabled }
        if (typeof body.persona === 'string') next.chatPersona = body.persona.slice(0, 4000)
        if (typeof body.agentPersona === 'string') next.chatAgentPersona = body.agentPersona.slice(0, 4000)
        if (typeof body.useQa === 'boolean') next.chatUseQa = body.useQa
        if (!writeJson(CONFIG_FILE, next)) throw new Error('保存 AI 对话设置失败')
        reloadConfig()
        if (enabled) chatChannel.start()
        else chatChannel.stop()
        sendJson(res, 200, { ok: true, state: snapshot() })
      }),
    }))

    // 换了 QQ 机器人账号后手动清理旧账号数据（面板「清理旧账号数据」按钮 / 网页调用）
    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/reset-account',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        if (body.confirm !== true) {
          sendJson(res, 409, {
            ok: false,
            requiresConfirm: true,
            error: '清理旧账号数据会删除本地的群列表、成员、签到、入群申请、处罚记录（不影响 QQ 群本身），确认请再点一次。',
          })
          return
        }
        const cleared = resetAccountBoundData('手动清理旧账号数据')
        try { chatChannel.stop() } catch { /* ignore */ }
        try { if (liveConfig.chatEnabled) chatChannel.start() } catch { /* ignore */ }
        sendJson(res, 200, { ok: true, cleared, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/remote',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        saveRemoteSettings(body)
        sendJson(res, 200, { ok: true, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/group-admin',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        const result = await handleGroupAdmin(body)
        sendJson(res, 200, { ok: true, ...result, state: snapshot() })
      }),
    }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/qq-free/auto',
      handler: route(async (req, res) => {
        if (!requirePost(req, res)) return
        const body = await readJsonBody(req)
        if (body.runNow === true) {
          const result = await runAuto(true)
          sendJson(res, result.ok ? 200 : 400, { ...result, state: snapshot() })
          return
        }
        const patch = {}
        if ('enabled' in body) patch.autoEnabled = body.enabled === true
        if ('targetId' in body) patch.autoTarget = String(body.targetId ?? '')
        if ('intervalMinutes' in body) patch.autoIntervalMinutes = body.intervalMinutes
        if ('topics' in body) patch.autoTopics = String(body.topics ?? '')
        if ('imageUrl' in body) patch.autoImageUrl = String(body.imageUrl ?? '').trim().slice(0, 500)
        if (Object.keys(patch).length === 0) throw new Error('没有要更新的自动发言设置')
        const wasEnabled = Boolean(liveConfig.autoEnabled)
        const current = pickConfig(readJson(CONFIG_FILE, {}))
        if (!writeJson(CONFIG_FILE, { ...current, ...pickConfig(patch) })) throw new Error('保存自动发言设置失败')
        reloadConfig()
        if (patch.autoEnabled === true && !wasEnabled) {
          // 刚打开时从此刻开始计时，避免立刻往群里发一句
          state.lastAutoAt = Date.now()
          persistState()
        }
        sendJson(res, 200, { ok: true, state: snapshot() })
      }),
    }))

    logger.info(`qq-free: 网页控制台路由已注册（/qq-free/state）`)
    return () => {
      for (const dispose of disposers) dispose()
    }
  })

  // ── 智能体工具 ───────────────────────────────────────────────────────────

  const tools = ctx.get('tools')
  if (tools && typeof tools.register === 'function') {
    tools.register({
      name: 'qq_free_say',
      description:
        'Send a message to a QQ chat through the official QQ bot (a proactive message, no @ needed), '
        + 'optionally generated by DeepSeek from a prompt. Use when the user asks you to say something in a QQ group '
        + 'or private chat, to announce something, or to speak freely there. `target` accepts a saved target id, '
        + '"group:<openid>" / "c2c:<openid>", or is omitted to use the default target.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Exact message text to send. Omit when `prompt` is provided.' },
          prompt: { type: 'string', description: 'Topic or instruction for DeepSeek to write the message. Used only when `text` is omitted.' },
          target: { type: 'string', description: 'Saved target id, "group:<openid>", or "c2c:<openid>". Omit for the default target.' },
          mention: { type: 'string', description: 'Optional group member openid to @ at the start of the message.' },
        },
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            target: { type: 'string' },
            text: { type: 'string' },
            messageId: { type: 'string' },
          },
          required: ['target', 'text'],
          additionalProperties: false,
        },
        render: (_args, value) => [{ type: 'text', text: `已在 QQ 发送：${value.text}` }],
      },
      async execute(args) {
        const input = args && typeof args === 'object' ? args : {}
        let text = typeof input.text === 'string' ? input.text.trim() : ''
        if (text.length === 0) {
          const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : ''
          if (prompt.length === 0) throw new Error('qq_free_say: 需要 `text` 或 `prompt` 之一')
          text = await composeLine(prompt)
        }
        const results = await sendTargets(input.target ?? '', text, { kind: 'tool', mention: input.mention })
        return {
          target: results.map((item) => `${item.target.scope}:${item.target.openid}`).join(', '),
          text,
          ...(results[0]?.messageId ? { messageId: results[0].messageId } : {}),
        }
      },
    })
    logger.info('qq-free: qq_free_say 工具已注册')

    tools.register({
      name: 'qq_qa_lookup',
      description:
        'Look up a question in the QQ Q&A library that the QQ free-talk plugin panel maintains. '
        + 'Call this first when a user in a QQ group or private chat asks a factual or FAQ question '
        + '(group rules, usage, prices, schedules, plugin behavior and similar). When matched is true, reply with '
        + 'the stored answer and keep its key facts; do not invent details. When matched is false, answer normally.',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'The user question, verbatim or lightly cleaned.' },
        },
        required: ['question'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            matched: { type: 'boolean' },
            answer: { type: 'string' },
            score: { type: 'number' },
            entryId: { type: 'string' },
          },
          required: ['matched', 'answer'],
          additionalProperties: false,
        },
        render: (_args, value) => [{
          type: 'text',
          text: value.matched ? `问答库命中：${value.answer}` : '问答库没有命中，按正常方式回答。',
        }],
      },
      async execute(args) {
        const question = String(args?.question ?? '').trim()
        if (question.length === 0) throw new Error('qq_qa_lookup: `question` 不能为空')
        const match = findQaMatch(question)
        if (match === null) return { matched: false, answer: '', score: 0 }
        match.entry.hits = (Number(match.entry.hits) || 0) + 1
        saveQa()
        return {
          matched: true,
          answer: match.entry.answer,
          score: Number(match.score.toFixed(3)),
          entryId: match.entry.id,
        }
      },
    })

    tools.register({
      name: 'qq_qa_save',
      description:
        'Add or update one entry in the QQ Q&A library, so the answer can be reused in QQ chats later. '
        + 'Use when the user asks you to remember a question and answer, or when a stable answer is worth keeping.',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'The question to remember.' },
          answer: { type: 'string', description: 'The answer to reply with.' },
          keywords: { type: 'string', description: 'Optional comma-separated keywords for looser matching.' },
        },
        required: ['question', 'answer'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            updated: { type: 'boolean' },
            total: { type: 'integer' },
          },
          required: ['id', 'updated', 'total'],
          additionalProperties: false,
        },
        render: (_args, value) => [{
          type: 'text',
          text: `问答库${value.updated ? '已更新' : '已新增'}，共 ${value.total} 条。`,
        }],
      },
      async execute(args) {
        const keywords = typeof args?.keywords === 'string'
          ? args.keywords.split(/[,，、\s]+/).filter(Boolean)
          : []
        const saved = addQaEntry({ question: args?.question, answer: args?.answer, keywords })
        return { id: saved.entry.id, updated: saved.updated, total: qa.length }
      },
    })

    logger.info('qq-free: qq_qa_lookup / qq_qa_save 工具已注册')

    const systemPrompt = ctx.get('systemPrompt')
    if (systemPrompt && typeof systemPrompt.section === 'function') {
      const disposeGuidance = systemPrompt.section({
        name: 'qq-free:qa-guidance',
        order: 1200,
        text:
          '问答库：当用户在 QQ 群或私聊里提出问题时，优先对照系统提示里的「当前问答库」；'
          + '问题与某条高度相近就直接用该条的答案回答，保持原意、不要改写关键信息。'
          + '需要精确匹配或库内容被截断时，调用 qq_qa_lookup；用户要求你记住某个问答时，调用 qq_qa_save。',
      })
      const disposeLibrary = systemPrompt.section({
        name: 'qq-free:qa-library',
        order: 1201,
        interpolate: false,
        text: () => renderQaLibrary(),
      })
      ctx.effect(() => () => {
        disposeGuidance()
        disposeLibrary()
      }, 'qq-free.qa-prompt')
    }
  } else {
    logger.warn('qq-free: tools 服务不可用，qq_free_say / qq_qa_* 工具未注册')
  }

  logger.info(`qq-free: 已就绪（数据目录 ${DATA_DIR}）`)
}
