// 全面验证：每个功能在每个群，判定结果必须和群开关一致
import { readFileSync } from 'node:fs'

const st = JSON.parse(readFileSync('C:/Users/Administrator/.dsh/qq-free/state.json', 'utf8'))
const cfg = JSON.parse(readFileSync('C:/Users/Administrator/.dsh/qq-free/config.json', 'utf8'))

const GROUP_FEATURES = ['chat', 'auto', 'welcome', 'joinNotice', 'joinRequest', 'joinVerify', 'fortune', 'checkin', 'commands', 'moderation', 'linkFilter', 'abuseFilter', 'contentFilter', 'recall']
const FEATURE_FLAG_KEYS = { welcome: 'welcomeEnabled', joinVerify: 'joinVerifyEnabled', fortune: 'fortuneEnabled', moderation: 'moderationEnabled' }
const ALWAYS_ON = new Set(['info'])

function featureEnabled(openid, feature) {
  if (ALWAYS_ON.has(feature)) return true
  const block = (st.groupBlocks || []).find((x) => x.groupOpenid === openid) || null
  if (block === null) {
    if (cfg.defaultBlockNewGroups === true) return false
    const flagKey = FEATURE_FLAG_KEYS[feature]
    return flagKey === undefined ? true : cfg[flagKey] === true
  }
  if (block.all === true) return false
  return !(Array.isArray(block.features) && block.features.includes(feature))
}

const groups = (st.targets || []).filter((t) => t.scope === 'group')
let problems = 0
console.log('群名'.padEnd(26) + '｜已开启功能')
for (const g of groups) {
  const on = GROUP_FEATURES.filter((f) => featureEnabled(g.openid, f))
  console.log(g.name.padEnd(26) + '｜' + (on.length === 0 ? '（全部关闭）' : on.join(',')))
  // 校验：单群欢迎设置开着但功能关着 → 不应生效
  const w = (st.groupWelcomes || {})[g.openid]
  if (w && w.enabled === true && !featureEnabled(g.openid, 'welcome')) {
    console.log('   ✓ 单群欢迎配置存在但功能关闭 → 已正确屏蔽')
  }
}
// 检查有没有群缺少开关记录
for (const g of groups) {
  if (!(st.groupBlocks || []).some((x) => x.groupOpenid === g.openid)) {
    console.log('   ⚠ 无开关记录: ' + g.name + ' → 按 defaultBlockNewGroups=' + cfg.defaultBlockNewGroups + ' 判定')
    problems++
  }
}
console.log('\n结论: ' + (problems === 0 ? '所有群都有明确开关记录' : problems + ' 个群缺记录（已按策略兜底）'))
