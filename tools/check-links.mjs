/**
 * 链接守卫：验证「当前真实配置」里的主网页 / 公网 / 分群链接与 .link-baseline.json 完全一致。
 *
 * 用户硬约束（2026-12-11）：任何代码改动、配置保存、重启 DSH 都不能让链接发生任何变化。
 * 本脚本只读真实 config.json / state.json，不修改任何文件。
 *
 * 用法：node tools/check-links.mjs
 * 退出码 0 = 全部一致；1 = 有链接变化（事故，需从备份恢复）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

function candidates() {
  const list = []
  if (process.env.QQ_FREE_DATA_DIR) list.push(process.env.QQ_FREE_DATA_DIR.trim())
  if (process.platform === 'win32' && existsSync('D:\\')) list.push('D:\\dsh-qq-free')
  if (process.env.DSH_HOME) list.push(join(process.env.DSH_HOME.trim(), 'qq-free'))
  if (process.env.DSH_PROFILE_DIR) list.push(join(process.env.DSH_PROFILE_DIR.trim(), '.qq-free'))
  list.push(join(homedir(), '.dsh', 'qq-free'))
  return [...new Set(list)]
}
// 真实数据固定在新数据目录（D 盘 / 环境变量）；旧目录只作为兜底。
let home = join(homedir(), '.dsh', 'qq-free')
for (const dir of candidates()) {
  if (existsSync(join(dir, 'config.json'))) {
    home = dir
    break
  }
}
const baselinePath = new URL('../.link-baseline.json', import.meta.url)

function snapshot(dir) {
  const cfg = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'))
  let state = {}
  try { state = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')) } catch { /* 没有 state 也能比主链接 */ }
  const pages = Array.isArray(state.groupPages) ? state.groupPages : []
  return {
    webToken: cfg.webToken || '',
    webPort: cfg.webPort || 0,
    publicBaseUrl: cfg.publicBaseUrl || '',
    groupPages: pages.map((p) => ({ groupOpenid: p.groupOpenid, token: p.token, expiresAt: p.expiresAt })).sort((a, b) => String(a.groupOpenid).localeCompare(String(b.groupOpenid))),
  }
}

function normalize(raw) {
  return {
    webToken: raw.webToken || '',
    webPort: raw.webPort || 0,
    publicBaseUrl: raw.publicBaseUrl || '',
    groupPages: (Array.isArray(raw.groupPages) ? raw.groupPages : [])
      .map((p) => ({ groupOpenid: p.groupOpenid, token: p.token, expiresAt: p.expiresAt }))
      .sort((a, b) => String(a.groupOpenid).localeCompare(String(b.groupOpenid))),
  }
}

const baseline = normalize(JSON.parse(readFileSync(baselinePath, 'utf8').replace(/^\uFEFF/, '')))
const current = snapshot(home)

let ok = true
function check(label, a, b) {
  if (a === b) {
    console.log(`  ok   ${label}`)
  } else {
    ok = false
    console.log(`  FAIL ${label}: 基准=${JSON.stringify(a)} 当前=${JSON.stringify(b)}`)
  }
}
console.log('链接基准检查（任何变动都是事故）')
check('主网页 token', baseline.webToken, current.webToken)
check('主网页端口', baseline.webPort, current.webPort)
check('公网固定域名', baseline.publicBaseUrl, current.publicBaseUrl)
check('分群网页数量', baseline.groupPages.length, current.groupPages.length)
baseline.groupPages.forEach((page) => {
  const now = current.groupPages.find((p) => p.groupOpenid === page.groupOpenid)
  check(`分群链接 ${page.groupOpenid.slice(-8)}`, page.token, now ? now.token : '(缺失)')
})

console.log(ok ? '\n✅ 所有链接与基准完全一致' : '\n❌ 有链接变化！请立刻从备份恢复 config.json / state.json')
process.exit(ok ? 0 : 1)
