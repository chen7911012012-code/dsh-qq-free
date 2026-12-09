// 全量比对：本地插件目录（白名单范围）vs GitHub main 分支，列出所有不一致文件
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = 'C:/Users/Administrator/Desktop/deepseek/qq-free'
const config = JSON.parse(readFileSync('C:/Users/Administrator/.dsh/qq-free/config.json', 'utf8'))
const token = String(config.githubToken || '').trim()
const owner = config.githubOwner || 'chen7911012012-code'
const repo = config.githubRepo || 'dsh-qq-free'

const ROOT_FILES = [
  'index.js', 'channel.js', 'remote.js', 'remote-page.js', 'client.js', 'cloud.js', 'github.js', 'tunnel.js',
  'verification-image.js', 'group-page.js', 'napcat.js', 'public-url.js', 'onebot-login.js',
  'package.json', 'cordis.patch.yml', 'icon.svg', 'README.md', 'LICENSE', 'NOTICE.md', 'AUTHORS.md', 'CHANGELOG.md',
  'index.html', '.gitignore',
]
const ROOT_DIRS = ['docs', 'locale', 'tools', 'test', 'market', '.github']
const IGNORE = new Set(['node_modules', '.git', 'publish', '.DS_Store'])

const localFiles = []
for (const f of ROOT_FILES) {
  try { if (statSync(join(root, f)).isFile()) localFiles.push(f) } catch {}
}
function walk(dir, base) {
  let entries = []
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (IGNORE.has(entry.name)) continue
    const rel = base.length > 0 ? `${base}/${entry.name}` : entry.name
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, rel)
    else if (entry.isFile()) localFiles.push(rel)
  }
}
for (const d of ROOT_DIRS) walk(join(root, d), d)

async function remoteFile(path) {
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${encodeURI(path)}?ref=main`, {
    headers: { 'User-Agent': 'dsh-sync-check', Authorization: `Bearer ${token}` },
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
  const data = await res.json()
  if (Array.isArray(data)) return null
  return Buffer.from(data.content, 'base64').toString('utf8')
}

const normalize = (t) => t.replace(/\r\n/g, '\n')
const mismatched = []
const missing = []
let same = 0
for (const rel of localFiles) {
  const local = normalize(readFileSync(join(root, rel), 'utf8'))
  let remote
  try { remote = await remoteFile(rel) } catch (e) { mismatched.push(`${rel} (读取失败 ${e.message})`); continue }
  if (remote === null) { missing.push(rel); continue }
  if (normalize(remote) === local) same++
  else mismatched.push(`${rel} (local ${local.length}B / remote ${remote.length}B)`)
}

console.log(`本地文件总数: ${localFiles.length}`)
console.log(`一致: ${same}`)
console.log(`不一致: ${mismatched.length}`)
for (const m of mismatched) console.log('  ✗ ' + m)
console.log(`远端缺失: ${missing.length}`)
for (const m of missing) console.log('  ✗ ' + m)
