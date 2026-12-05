// 审计每个功能在各个入口是否真的检查了开关
import { readFileSync } from 'node:fs'

const root = 'C:/Users/Administrator/Desktop/deepseek/qq-free'
const files = ['index.js', 'channel.js']
const FEATURES = ['chat', 'auto', 'welcome', 'joinNotice', 'joinRequest', 'joinVerify', 'fortune', 'checkin', 'commands', 'moderation', 'linkFilter', 'abuseFilter', 'contentFilter', 'recall']

const sources = files.map((f) => ({ f, s: readFileSync(`${root}/${f}`, 'utf8') }))

for (const feature of FEATURES) {
  let count = 0
  const where = []
  for (const { f, s } of sources) {
    const patterns = [
      new RegExp(`featureEnabled\\([^)]*'${feature}'`, 'g'),
      new RegExp(`isGroupFeatureBlocked\\([^)]*'${feature}'`, 'g'),
      new RegExp(`'${feature}'\\)`, 'g'),
    ]
    for (const p of patterns) {
      const m = s.match(p)
      if (m) { count += m.length; where.push(`${f}×${m.length}`) }
    }
  }
  console.log(`${count > 0 ? '✓' : '✗'} ${feature.padEnd(14)} 判定点 ${count}  ${[...new Set(where)].join(' ')}`)
}
