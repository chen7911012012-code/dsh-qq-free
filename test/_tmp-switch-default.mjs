import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const DATA = 'C:/Users/Administrator/OneBotAlt/LuckyLillia/bin/llbot/data'
const managerFile = join(DATA, 'manager.json')
const mgr = JSON.parse(readFileSync(managerFile, 'utf8'))

mgr.defaultInstance = 'default'
mgr.instances = { default: { autostart: true } }
writeFileSync(managerFile, JSON.stringify(mgr, null, 2), 'utf8')
console.log('manager.json -> ' + JSON.stringify({ defaultInstance: mgr.defaultInstance, instances: mgr.instances }))

// 删掉 3645411938 实例目录
const oldDir = join(DATA, 'instances', '3645411938')
if (existsSync(oldDir)) {
  rmSync(oldDir, { recursive: true, force: true })
  console.log('removed instance dir 3645411938')
} else {
  console.log('3645411938 dir already gone')
}

// 清掉它的 state 记录
const stateFile = join(DATA, 'state', 'instances', '3645411938.json')
if (existsSync(stateFile)) {
  rmSync(stateFile, { force: true })
  console.log('removed state record 3645411938.json')
}

console.log('remaining instances: ' + JSON.stringify(
  existsSync(join(DATA, 'instances')) ? require('node:fs').readdirSync(join(DATA, 'instances')) : []
))
