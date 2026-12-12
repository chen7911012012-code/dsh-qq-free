import { mkdirSync, writeFileSync, existsSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'

const DATA = 'C:/Users/Administrator/OneBotAlt/LuckyLillia/bin/llbot/data'
const instances = join(DATA, 'instances')
const defDir = join(instances, 'default')

mkdirSync(defDir, { recursive: true })

// 原 default 实例的 plugins.json（1174293395，OneBot11 监听 3002）
const plugins = {
  version: 1,
  entries: [
    { id: '1605e396', name: 'builtin:webui' },
    { id: '715f0e38', name: 'builtin:dashboard' },
    { id: 'd327b4fa', name: 'builtin:logs' },
    { id: 'a89de923', name: 'builtin:satori', disabled: true },
    {
      id: '07a38a1c',
      name: 'builtin:qq-official',
      config: {
        appId: '1906597479',
        secret: 'Qk4Pk6SpCazOoEf6Y0TwQvQwT0Y7gGrS',
        type: 'public',
        intents: [
          'GROUP_AND_C2C_EVENT',
          'GROUP_MEMBER_EVENT',
          'INTERACTION',
          'MESSAGE_AUDIT',
          'PUBLIC_GUILD_MESSAGES',
          'GUILD_MESSAGES',
          'DIRECT_MESSAGE',
          'GUILDS',
          'GUILD_MEMBERS',
          'GUILD_MESSAGE_REACTIONS',
          'FORUMS_EVENT',
          'OPEN_FORUMS_EVENT',
          'AUDIO_ACTION',
          'AUDIO_OR_LIVE_CHANNEL_MEMBER',
        ],
        sandbox: true,
      },
      disabled: true,
    },
    { id: 'aebd1eea', name: 'builtin:commands' },
    { id: 'd9292c04', name: 'builtin:database' },
    { id: '95352203', name: 'builtin:market' },
    { id: '27bbb45c', name: 'builtin:proxy' },
    { id: 'd89cbe45', name: 'builtin:message-order' },
    {
      id: 'c0866fb8',
      name: '@luckylillia-dev/plugin-onebot11',
      config: { connect: [{ type: 'ws', host: '127.0.0.1', enable: true, port: 3002 }] },
    },
    { id: '00a64172', name: '@luckylillia-dev/plugin-nt-protocol', config: { autoLoginUin: '1174293395' } },
    { id: '66816b39', name: '@luckylillia-dev/plugin-repeat-mute' },
    { id: 'bd8d9bd7', name: '@luckylillia-dev/plugin-webqq' },
    { id: '8673438e', name: '@luckylillia-dev/plugin-poke-back' },
  ],
  trusted: [
    '@luckylillia-dev/plugin-onebot11',
    '@luckylillia-dev/plugin-nt-protocol',
    '@luckylillia-dev/plugin-webqq',
    '@luckylillia-dev/plugin-repeat-mute',
    '@luckylillia-dev/plugin-poke-back',
  ],
}

const settings = {
  webui: { enable: true, host: '127.0.0.1', port: 3080 },
  log: true,
  musicCardSignUrl: 'https://ss.xingzhige.com/music_card/card',
  msgCacheExpire: 120,
  ffmpeg: '',
  logLevel: 'info',
}

writeFileSync(join(defDir, 'plugins.json'), JSON.stringify(plugins, null, 2), 'utf8')
writeFileSync(join(defDir, 'settings.json'), JSON.stringify(settings, null, 2), 'utf8')
console.log('default instance rebuilt')
console.log('plugins=' + plugins.entries.length + ' trusted=' + plugins.trusted.length)
console.log('onebot11=' + JSON.stringify(plugins.entries.find((e) => e.name.includes('onebot11'))?.config))
console.log('nt-protocol uin=' + plugins.entries.find((e) => e.name.includes('nt-protocol'))?.config?.autoLoginUin)
