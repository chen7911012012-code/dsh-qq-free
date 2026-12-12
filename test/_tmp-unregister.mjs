import { readFileSync, writeFileSync } from 'node:fs'

const file = 'C:/Users/Administrator/OneBotAlt/LuckyLillia/bin/llbot/data/instances/default/plugins.json'
const data = JSON.parse(readFileSync(file, 'utf8'))
const name = '@luckylillia-dev/plugin-webqq-official'
const before = data.entries.length
data.entries = data.entries.filter((e) => e.name !== name)
if (Array.isArray(data.trusted)) data.trusted = data.trusted.filter((t) => t !== name)
writeFileSync(file, JSON.stringify(data, null, 2), 'utf8')
const check = JSON.parse(readFileSync(file, 'utf8'))
console.log('entries ' + before + ' -> ' + check.entries.length)
console.log('hasWebqqOfficial=' + check.entries.some((e) => e.name === name))
console.log('trusted=' + check.trusted.length)
