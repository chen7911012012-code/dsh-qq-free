import { readFileSync, writeFileSync } from 'node:fs'

const root = 'C:/Users/Administrator/Desktop/deepseek/qq-free'
const pkg = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'))
const version = pkg.version
const built = JSON.parse(readFileSync(`${root}/publish/market/index.json`, 'utf8'))
const commit = process.argv[2] || ''

// 根目录的 market/index.json 是插件市场真正读取的索引：版本必须是当前版本，
// source 用 git（指向当前 main 的 commit），否则市场里永远显示旧版本。
const market = built
const entry = market.plugins[0]
entry.versions = [{
  version,
  publishTimestamp: Math.floor(Date.now() / 1000),
  source: { type: 'git', url: 'https://github.com/chen7911012012-code/dsh-qq-free', ...(commit ? { commit } : {}) },
  engines: {},
}]
entry.icon = 'https://cdn.jsdelivr.net/gh/chen7911012012-code/dsh-qq-free@main/icon.svg'
writeFileSync(`${root}/market/index.json`, `${JSON.stringify(market, null, 2)}\n`, 'utf8')
console.log('market/index.json ->', version, commit ? `commit ${commit.slice(0, 8)}` : '(no commit)')
