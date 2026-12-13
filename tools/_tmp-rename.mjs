import { readFileSync, writeFileSync } from 'node:fs'

// 把「面向用户的文案」里的 NapCat 换成 OneBot。
// 只改字符串字面量里的显示文字，不动变量名 / 配置键 / 文件名（否则会破坏已有配置与导入）。
const files = ['client.js', 'remote-page.js', 'group-page.js', 'napcat.js']

// 需要保留的标识符（出现在字符串里但属于代码契约，不能改）
const KEEP = [
  'napcatSyncEnabled',
  'napcatWsUrl',
  'napcatGroups',
  'napcatSync',
  'napcatRoster',
  'napcatRecover',
  'napcatLevels',
  'napcatGroupMap',
  'napcatLevelSync',
  'napcatMembers',
  'napcatConnected',
  'napcatStatus',
  'napcatNotice',
  'napcatEnabled',
  'napcatSave',
  'napcatSyncBtn',
  'napcatRecoverBtn',
  'napcat.js',
]

for (const file of files) {
  const before = readFileSync(file, 'utf8')
  let after = before
  // 先把需要保留的片段临时打标，替换完再还原
  const marks = []
  for (const keep of KEEP) {
    const token = `\u0000KEEP${marks.length}\u0000`
    if (after.includes(keep)) {
      marks.push([token, keep])
      after = after.split(keep).join(token)
    }
  }
  after = after.replaceAll('NapCat', 'OneBot')
  for (const [token, keep] of marks) after = after.split(token).join(keep)
  if (after !== before) {
    writeFileSync(file, after, 'utf8')
    console.log(`${file}: replaced (${(before.match(/NapCat/g) || []).length} -> ${(after.match(/NapCat/g) || []).length})`)
  } else {
    console.log(`${file}: unchanged`)
  }
}
