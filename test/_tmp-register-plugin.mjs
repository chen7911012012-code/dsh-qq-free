import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const file = 'C:/Users/Administrator/OneBotAlt/LuckyLillia/bin/llbot/data/instances/default/plugins.json'
const data = JSON.parse(readFileSync(file, 'utf8'))
const name = '@luckylillia-dev/plugin-webqq-official'
const exists = data.entries.some((e) => e.name === name)
if (!exists) {
  data.entries.push({ id: 'webqq-official-01', name })
  if (!Array.isArray(data.trusted)) data.trusted = []
  if (!data.trusted.includes(name)) data.trusted.push(name)
  writeFileSync(file, JSON.stringify(data, null, 2), 'utf8')
  console.log('added')
} else {
  console.log('already present')
}
const check = JSON.parse(readFileSync(file, 'utf8'))
console.log('entries=' + check.entries.length)
console.log('trusted=' + check.trusted.length)
console.log('hasWebqqOfficial=' + check.entries.some((e) => e.name === name))
