import { readFileSync } from 'node:fs'

const s = readFileSync('C:/Users/Administrator/OneBotAlt/LuckyLillia/bin/llbot/llbot-manager.js', 'utf8')
const idx = s.indexOf('GATEWAY_AUTH_HEADER')
let i = 0
let count = 0
while (i < s.length && count < 6) {
  const at = s.indexOf('GATEWAY_AUTH_HEADER', i)
  if (at < 0) break
  console.log('--- @' + at)
  console.log(s.slice(Math.max(0, at - 400), at + 500))
  i = at + 20
  count += 1
}
