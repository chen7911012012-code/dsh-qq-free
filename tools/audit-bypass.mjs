// 找所有「按群配置直接生效、但不检查群功能开关」的地方
import { readFileSync } from 'node:fs'
const s = readFileSync('C:/Users/Administrator/Desktop/deepseek/qq-free/index.js', 'utf8')
const lines = s.split('\n')

// 每个功能的 per-group 覆盖点
const spots = [
  ['groupWelcomes', 'welcome'],
  ['joinAnswers', 'joinRequest'],
  ['joinLevelRules', 'joinRequest'],
  ['groupAnnounce', 'commands'],
  ['inactiveCleanup', 'commands'],
]
for (const [key, feature] of spots) {
  console.log(`\n=== ${key} (应受 ${feature} 控制) ===`)
  lines.forEach((line, i) => {
    if (!line.includes(`state.${key}`) && !line.includes(`liveConfig.${key}`)) return
    // 往上找 20 行内有没有 featureEnabled / isGroupFeatureBlocked
    const from = Math.max(0, i - 20)
    const ctx = lines.slice(from, i + 1).join('\n')
    const gated = /featureEnabled\([^)]*'[a-zA-Z]+'|isGroupFeatureBlocked\([^)]*'[a-zA-Z]+'/.test(ctx)
    console.log(`${gated ? '✓' : '✗'} line ${i + 1}: ${line.trim().slice(0, 100)}`)
  })
}
