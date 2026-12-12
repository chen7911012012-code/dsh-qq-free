import { readFileSync } from 'node:fs'

const s = readFileSync('C:/Users/Administrator/OneBotAlt/LuckyLillia/bin/llbot/llbot-core.js', 'utf8')
console.log('bytes=' + s.length)
for (const kw of ['qq-official', 'qqOfficial', 'bots', 'platform']) {
  const i = s.indexOf(kw)
  console.log(kw + ' @' + i)
}
// 找 builtin:qq-official 的实现位置
const idx = s.indexOf('qq-official')
if (idx > 0) {
  console.log('=== qq-official 上下文 ===')
  console.log(s.slice(Math.max(0, idx - 1500), idx + 1500))
}
