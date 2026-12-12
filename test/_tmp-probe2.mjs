import { readFileSync } from 'node:fs'

const s = readFileSync('C:/Users/Administrator/OneBotAlt/LuckyLillia/bin/llbot/llbot-core.js', 'utf8')
// 找 builtin:qq-official 插件注册处
const patterns = ['"builtin:qq-official"', "'builtin:qq-official'", 'qqOfficialPlugin', 'qq-official"']
for (const p of patterns) {
  const i = s.indexOf(p)
  console.log(p + ' @' + i)
  if (i > 0) console.log(s.slice(Math.max(0, i - 800), i + 800) + '\n=====\n')
}
