/**
 * 把当前本地插件源码同步到 GitHub（不依赖 git 命令，走 Contents API）。
 *
 * 用法：node tools/sync-github.mjs
 * 读取 <数据目录>/config.json 里的 githubOwner / githubRepo / githubToken，默认分支 main。
 * 每个有变化的文件一个 commit；没有变化的文件自动跳过。
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createGitHubSync } from '../github.js'

const here = dirname(fileURLToPath(import.meta.url))
const pluginDir = resolve(here, '..')

function dataDirCandidates() {
  const list = []
  // 新版本数据目录：环境变量 → D 盘 → 旧目录（profile / ~/.dsh）
  if (process.env.QQ_FREE_DATA_DIR) list.push(process.env.QQ_FREE_DATA_DIR.trim())
  if (process.platform === 'win32' && existsSync('D:\\')) list.push('D:\\dsh-qq-free')
  if (process.env.DSH_HOME) list.push(join(process.env.DSH_HOME.trim(), 'qq-free'))
  if (process.env.DSH_PROFILE_DIR) list.push(join(process.env.DSH_PROFILE_DIR.trim(), '.qq-free'))
  list.push(join(homedir(), '.dsh', 'qq-free'))
  return [...new Set(list)]
}

// 只接受「有 githubToken」的配置，避免被空配置挡住
let config = null
let configFile = ''
for (const dir of dataDirCandidates()) {
  try {
    const candidate = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'))
    if (String(candidate.githubToken || '').trim().length === 0) continue
    config = candidate
    configFile = join(dir, 'config.json')
    break
  } catch {
    // 换下一个候选目录
  }
}
if (config === null) {
  console.error(`读取配置失败：没有找到带 githubToken 的 config.json（找过 ${dataDirCandidates().join('、')}）`)
  process.exit(1)
}
console.log(`配置来源：${configFile}`)

const owner = String(config.githubOwner || '').trim()
const repo = String(config.githubRepo || '').trim()
const token = String(config.githubToken || '').trim()
if (!owner || !repo || !token) {
  console.error('没有配置 githubOwner / githubRepo / githubToken，无法同步')
  process.exit(1)
}

const sync = createGitHubSync({
  pluginDir,
  getConfig: () => ({ ...config, githubEnabled: true, githubOwner: owner, githubRepo: repo, githubToken: token }),
  logger: { info: (message) => console.log(message), warn: (message) => console.error(message) },
})

const result = await sync.pushAll()
console.log(`同步完成：${result.synced}/${result.total} 个文件有更新，仓库 ${owner}/${repo}`)
if (result.synced === 0) {
  console.log('（同步范围内的文件都和 GitHub 一致，没有新提交）')
}
// 说清楚「同步范围」：publish/ 下的打包产物（tgz/zip）按 .gitignore 不入库，
// 走 Releases 附件；market/index.json 才是插件市场读取的版本索引。
console.log('说明：本次同步的是插件源码 + market/index.json；')
console.log('      publish/*.tgz 等打包文件不入库，发布时上传到 GitHub Releases。')

