// 检查群公告 / 定时公告 / 清理等是否也会绕过群功能开关
import { readFileSync } from 'node:fs'
const s = readFileSync('C:/Users/Administrator/Desktop/deepseek/qq-free/index.js', 'utf8')
const lines = s.split('\n')

const checks = [
  ['公告发送', /runAnnouncements/, 'commands'],
  ['群公告创建', /pageAnnouncements/, 'commands'],
  ['沉默清理执行', /runInactiveCleanup/, 'commands'],
  ['删除违规消息', /deleteMessage|recallViaNapCat/, 'moderation'],
  ['自动发言', /runAutoTalk|autoTalk/, 'auto'],
  ['AI 对话', /handleMessage|generateReply/, 'chat'],
]

for (const [name, re, feature] of checks) {
  let found = false
  lines.forEach((line, i) => {
    if (!re.test(line)) return
    found = true
    const from = Math.max(0, i - 25)
    const ctx = lines.slice(from, i + 25).join('\n')
    const gated = new RegExp(`featureEnabled\\([^)]*'${feature}'|isGroupFeatureBlocked\\([^)]*'${feature}'`).test(ctx)
    console.log(`${gated ? '✓' : '✗'} ${name} (line ${i + 1}) 应受 ${feature} 控制`)
  })
  if (!found) console.log(`-  ${name}: 未找到（可能已改名）`)
}
