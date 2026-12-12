import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'

const file = 'C:/Users/Administrator/OneBotAlt/LuckyLillia/bin/llbot/data/instances/3645411938/plugins.json'
const backup = file + '.bak-' + Date.now()
copyFileSync(file, backup)
console.log('backup=' + backup)

const data = JSON.parse(readFileSync(file, 'utf8'))
const entry = data.entries.find((e) => e.name === '@luckylillia-dev/plugin-onebot11')
if (!entry) {
  console.log('ERROR: onebot11 entry missing')
  process.exit(1)
}
entry.disabled = false
entry.config = {
  connect: [
    {
      type: 'ws',
      host: '127.0.0.1',
      enable: true,
      port: 3002,
    },
  ],
}
if (!Array.isArray(data.trusted)) data.trusted = []
if (!data.trusted.includes('@luckylillia-dev/plugin-onebot11')) data.trusted.push('@luckylillia-dev/plugin-onebot11')
writeFileSync(file, JSON.stringify(data, null, 2), 'utf8')

const check = JSON.parse(readFileSync(file, 'utf8'))
const e2 = check.entries.find((e) => e.name === '@luckylillia-dev/plugin-onebot11')
console.log('onebot11 disabled=' + e2.disabled)
console.log('config=' + JSON.stringify(e2.config))
console.log('trusted=' + JSON.stringify(check.trusted))
