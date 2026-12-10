/**
 * 远程控制台页面（手机/外网）。所有请求都带 Bearer token。
 * 只使用浏览器原生 API，不依赖任何构建工具。
 */
export const REMOTE_PAGE = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>QQ机器人控制台</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.5 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
    background: #101319; color: #e8ecf4; padding: 14px 12px 50px; }
  .wrap { max-width: 620px; margin: 0 auto; display: flex; flex-direction: column; gap: 12px; }
  h1 { font-size: 18px; margin: 0; }
  .sub { color: #8a93a6; font-size: 12px; margin: 4px 0 0; }
  .card { background: #171c25; border: 1px solid #262d3a; border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 9px; }
  label { font-size: 12px; color: #9aa4b8; display: flex; flex-direction: column; gap: 5px; }
  input, select, textarea, button { font: inherit; }
  input, select, textarea { width: 100%; background: #0f131a; color: #e8ecf4; border: 1px solid #2c3544; border-radius: 9px; padding: 8px 9px; outline: none; }
  textarea { min-height: 70px; resize: vertical; }
  input:focus, select:focus, textarea:focus { border-color: #4d6bfe; }
  button { border: 0; border-radius: 9px; padding: 9px 12px; background: #4d6bfe; color: #fff; font-weight: 600; cursor: pointer; }
  button:disabled { opacity: .5; }
  button.ghost { background: #232b3a; color: #cdd6e6; font-weight: 500; }
  button.danger { background: #b33232; }
  button.sm { padding: 5px 9px; font-size: 12px; }
  .row { display: flex; gap: 7px; flex-wrap: wrap; align-items: center; }
  .row > * { flex: 1 1 130px; min-width: 0; }
  .row > button, .row > .badge { flex: 0 0 auto; }
  .badge { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 12px; border: 1px solid #2c3544; color: #9aa4b8; }
  .badge.on { color: #4ade80; border-color: #2f6b46; }
  .muted { color: #8a93a6; font-size: 12px; }
  .mono { font-family: ui-monospace, Consolas, monospace; font-size: 11px; color: #8a93a6; word-break: break-all; }
  .notice { font-size: 13px; padding: 8px 10px; border-radius: 9px; border: 1px solid #2c3544; color: #cdd6e6; }
  .notice.err { color: #fca5a5; border-color: #7f2d2d; }
  .notice.ok { color: #86efac; border-color: #2f6b46; }
  .hidden { display: none !important; }
  .tabs { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; }
  .tab { flex: 0 0 auto; background: #171c25; border: 1px solid #262d3a; color: #9aa4b8; font-weight: 500; padding: 7px 12px; }
  .tab.on { background: #26324a; color: #fff; border-color: #3d527d; }
  .pane { display: flex; flex-direction: column; gap: 12px; }
  .list { display: flex; flex-direction: column; gap: 7px; max-height: 300px; overflow: auto; }
  .item { border: 1px solid #262d3a; border-radius: 9px; padding: 8px 9px; display: flex; gap: 7px; align-items: flex-start; }
  .item-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .item-actions { flex: 0 0 auto; display: flex; gap: 5px; flex-wrap: wrap; }
  .q { font-size: 13px; color: #dfe6f3; }
  .a { font-size: 13px; color: #a9b6cc; white-space: pre-wrap; }
  .empty { color: #8a93a6; font-size: 12px; margin: 2px 0; }
</style>
</head>
<body>
<div class="wrap">
  <div>
    <h1>QQ机器人控制台</h1>
    <p class="sub">发送 · 自动发言 · 问答 · 管理 · 设置（手机可用）</p>
  </div>

  <div class="card" id="loginCard">
    <label>访问 token
      <input id="tokenInput" type="password" placeholder="控制台口令，或分群网页的 token" autocomplete="off">
    </label>
    <button id="loginBtn">进入</button>
    <div class="muted">输入分群网页的 token（面板「分群网页」里那个 6 位口令），会直接跳到对应的分群网页。</div>
    <div class="notice hidden" id="loginNotice"></div>
  </div>

  <div id="app" class="hidden" style="display:flex;flex-direction:column;gap:12px">
    <div class="card">
      <div class="row">
        <span class="badge" id="statusBadge">连接中…</span>
        <button class="ghost" id="refreshBtn">刷新</button>
        <button class="ghost" id="logoutBtn">退出</button>
      </div>
      <div class="muted" id="statusText"></div>
    </div>

    <div class="tabs">
      <button class="tab on" data-tab="send">发送</button>
      <button class="tab" data-tab="auto">自动</button>
      <button class="tab" data-tab="qa">问答</button>
      <button class="tab" data-tab="manage">管理</button>
      <button class="tab" data-tab="settings">设置</button>
    </div>

    <div class="pane" id="pane-send">
      <div class="card">
        <label>发送目标
          <select id="target"></select>
        </label>
        <label>@ 群成员（仅单选群聊时有效）
          <select id="mention"><option value="">不 @ 成员</option></select>
        </label>
        <div class="row">
          <input id="mentionSearch" placeholder="搜索成员名字…">
          <button class="ghost sm" id="memberSync">同步群成员</button>
          <button class="ghost sm" id="memberClear">清空成员记录</button>
        </div>
        <p class="muted" id="memberSource"></p>
        <div class="row">
          <button class="ghost sm" id="memberRosterLoad">加载 NapCat 群成员名单</button>
        </div>
        <div id="memberRoster"></div>
        <textarea id="text" placeholder="想让它说什么？"></textarea>
        <div class="row">
          <button id="sendBtn">发送到 QQ</button>
          <button class="ghost" id="genBtn">让 DeepSeek 写一句</button>
        </div>
        <div class="notice hidden" id="sendNotice"></div>
      </div>

      <div class="card">
        <label>从本地选择图片 / 表情包 / 视频 / 语音 / 文件（≤5MB）
          <input id="mediaFile" type="file" accept="image/*,video/*,audio/*,*/*">
        </label>
        <div class="muted" id="mediaHint">未选择文件</div>
        <label>说明文字（可选）
          <input id="mediaCaption" placeholder="会单独发一条">
        </label>
        <button id="mediaBtn">发送媒体</button>
      </div>

      <div class="card">
        <strong style="font-size:14px">最近发送</strong>
        <div class="list" id="log"></div>
      </div>
    </div>

    <div class="pane hidden" id="pane-auto">
      <div class="card">
        <label class="row"><input type="checkbox" id="autoEnabled" style="flex:0 0 auto"> <span>启用自动发言</span></label>
        <label>目标（可选板块）
          <select id="autoTarget"></select>
        </label>
        <label>间隔（分钟）
          <input id="autoInterval" type="number" min="1" max="1440">
        </label>
        <label>话题（可选）
          <textarea id="autoTopics" placeholder="想让它围绕什么聊"></textarea>
        </label>
        <div class="row">
          <button id="autoSave">保存自动发言</button>
          <button class="ghost" id="autoNow">现在就来一句</button>
        </div>
        <div class="notice hidden" id="autoNotice"></div>
      </div>
    </div>

    <div class="pane hidden" id="pane-qa">
      <div class="card">
        <strong style="font-size:14px">问答库触发方式</strong>
        <div class="muted">决定群里的消息什么时候会用问答库回答。</div>
        <div class="row">
          <select id="qaTriggerMode" class="grow">
            <option value="keyword">只认关键词（必须整句命中问题或关键词）</option>
            <option value="at">只认 @机器人 时的提问</option>
            <option value="both">两者都认（@机器人宽松匹配，未 @ 只认关键词）</option>
          </select>
          <button id="qaTriggerSave">保存</button>
        </div>
        <div class="notice hidden" id="qaTriggerNotice"></div>
      </div>
      <div class="card">
        <strong style="font-size:14px">问答库</strong>
        <div class="list" id="qaList"></div>
        <div class="row" style="margin-top:6px">
          <button class="sm ghost" id="qaRefresh">刷新</button>
        </div>
      </div>
      <div class="card">
        <label>问题<input id="qaQuestion" placeholder="群友会怎么问"></label>
        <label>答案<textarea id="qaAnswer" placeholder="命中后直接回复的内容"></textarea></label>
        <label>关键词（可选，逗号分隔）<input id="qaKeywords"></label>
        <button id="qaAdd">添加问答</button>
        <div class="notice hidden" id="qaNotice"></div>
      </div>
    </div>

    <div class="pane hidden" id="pane-manage">
      <div class="card">
        <div class="row">
          <label>操作人<input id="operatorName" value="管理员"></label>
          <button class="sm ghost" id="joinsRefresh">刷新入群申请</button>
        </div>
        <div class="list" id="joinList"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">今日运势记录（全部同步）</strong>
        <div class="list" id="fortuneList"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">群成员操作</strong>
        <label>成员 openid<input id="memberOpenid" placeholder="member_openid"></label>
        <label>禁言分钟<input id="muteMinutes" type="number" min="1" max="43200" value="10"></label>
        <div class="row">
          <button id="muteBtn">禁言</button>
          <button class="ghost" id="unmuteBtn">解除禁言</button>
          <button class="danger" id="kickBtn">踢出</button>
        </div>
        <div class="notice hidden" id="memberNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">屏蔽成员</strong>
        <label>群聊
          <select id="blockGroup"></select>
        </label>
        <label>成员 openid<input id="blockMember" placeholder="member_openid"></label>
        <label>备注（可选）<input id="blockName"></label>
        <button id="blockAdd">屏蔽该成员</button>
        <div class="list" id="blockList"></div>
        <div class="notice hidden" id="blockNotice"></div>
        <div class="muted">屏蔽 @ 某人（消息里 @ 到他就整条忽略）</div>
        <label>被 @ 的成员 openid<input id="mentionMember" placeholder="member_openid"></label>
        <label>备注（可选）<input id="mentionName"></label>
        <button id="mentionAdd">屏蔽 @</button>
        <div class="list" id="mentionList"></div>
        <div class="notice hidden" id="mentionNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">违禁词与处罚</strong>
        <label class="row"><input type="checkbox" id="modEnabled" style="flex:0 0 auto"> <span>启用违禁词检测</span></label>
        <label class="row"><input type="checkbox" id="modContentAi" style="flex:0 0 auto"> <span>违规内容用模型辅助判断（词库没命中时再判一次，广告/引流/色情更准）</span></label>
        <label>违禁词（每行一个）<textarea id="modWords"></textarea></label>
        <label>生效群 group_openid（每行一个）<textarea id="modGroups"></textarea></label>
        <label>违规几次后禁言（0=不禁言）<input id="modMuteAfter" type="number" min="0" max="100"></label>
        <label>禁言时长（分钟）<input id="modMute" type="number" min="1" max="43200"></label>
        <label>违规几次后踢出（0=不踢）<input id="modKickAfter" type="number" min="0" max="100"></label>
        <div class="muted">踢出次数必须大于禁言次数；这两个次数只能在 DSH 面板和主网页设置，分群网页只显示。下面的「群功能开关」里还有「自动撤回链接」「自动撤回脏话」，处罚次数与这里共用。</div>
        <button id="modSave">保存违禁词设置</button>
        <div class="notice hidden" id="modNotice"></div>
        <div class="muted">违规次数</div>
        <div class="list" id="strikeList"></div>
        <button class="sm ghost" id="strikesReset">全部重置</button>
      </div>
    </div>

    <div class="pane hidden" id="pane-settings">
      <div class="card">
        <strong style="font-size:14px">AI 对话通道</strong>
        <label class="row"><input type="checkbox" id="chatEnabled" style="flex:0 0 auto"> <span>启用通道（需先停用官方 QQ 插件）</span></label>
        <label>对话人设（提问时）<textarea id="chatPersona"></textarea></label>
        <label>闲聊智能体人设（非提问时）<textarea id="chatAgentPersona"></textarea></label>
        <label class="row"><input type="checkbox" id="chatUseQa" style="flex:0 0 auto"> <span>优先使用问答库（命中即用库答案，未命中走 DeepSeek）</span></label>
        <button id="chatSave">保存对话设置</button>
        <div class="notice hidden" id="chatNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">入群欢迎 / 申请通知</strong>
        <label class="row"><input type="checkbox" id="welcomeEnabled" style="flex:0 0 auto"> <span>启用入群欢迎</span></label>
        <label>欢迎语<input id="welcomeText"></label>
        <label>欢迎生效群（每行一个，留空全部）<textarea id="welcomeGroups"></textarea></label>
        <label class="row"><input type="checkbox" id="joinNoticeEnabled" style="flex:0 0 auto"> <span>发送入群申请通知</span></label>
        <label class="row"><input type="checkbox" id="joinNoticeAvatar" style="flex:0 0 auto"> <span>通知带申请头像</span></label>
        <button id="welcomeSave">保存全局默认</button>
        <div class="notice hidden" id="welcomeNotice"></div>
        <div class="muted" style="margin-top:8px">每个群单独设置（分群网页也能改自己群的；不单独设置的群沿用上面的全局默认）</div>
        <div class="list" id="welcomeGroupsList"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">分群网页申请</strong>
        <div class="muted">分群网页改「功能开关 / 人机验证 / 沉默清理 / 今日运势」会先提交申请，这里同意后才生效。</div>
        <div class="list" id="groupRequestsList"></div>
        <div class="muted" style="margin-top:10px">最近申请记录（哪个群、什么时候、申请了什么权限、处理结果）</div>
        <div class="list" id="groupRequestHistory"></div>
        <div class="notice hidden" id="requestNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">群功能开关</strong>
        <div class="muted">新进群默认全部功能关闭；「获取信息」始终开启、不可关闭。勾选保存即开启（这里直接生效，分群网页里开启需要提交申请）。</div>
        <label>选择群聊<select id="featureGroup"></select></label>
        <div id="featureChecks" class="list"></div>
        <div class="muted">常开：获取信息（群主/管理员在群里 @某人 获取信息）</div>
        <div class="row">
          <button id="featureSave">保存该群功能</button>
          <button class="sm danger" id="featureAllOff">关闭全部功能</button>
        </div>
        <div class="notice hidden" id="featureNotice"></div>
        <div class="muted" style="margin-top:10px">各群已开启功能 / 分群网页链接</div>
        <div class="list" id="groupFeatureList"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">入群问答自动通过</strong>
        <div class="muted">入群申请里填写的答案与这里的答案一致就直接同意，不用人工审批；比较时忽略空格、大小写、全角半角。</div>
        <div class="list" id="joinAnswerList"></div>
        <div class="notice hidden" id="joinAnswerNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">按 QQ 等级自动同意入群</strong>
        <div class="muted">申请人 QQ 资料卡等级 ≥ 设置值才自动同意（每群独立）；如果该群同时开了入群问答自动通过，还必须答案正确。QQ 等级由 NapCat 同步。分群网页修改需要申请。</div>
        <div class="list" id="joinLevelList"></div>
        <div class="notice hidden" id="joinLevelNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">GitHub star 入群审核（每群独立）</strong>
        <div class="muted">开启后：入群申请里填的 GitHub username 必须真实存在、且已给本群项目点 star，才自动同意入群；没填 / 查无此人 / 没 star 会在群里提示对方。每个群的项目分开配，互不混。分群网页修改需要申请。</div>
        <div class="list" id="joinStarList"></div>
        <div class="split"></div>
        <div class="muted">入群提示文案：{user}=GitHub用户名，{repo}=项目链接，{group}=群名</div>
        <input id="starNeedUser" placeholder="没填 GitHub username 时的提示">
        <input id="starUserMissing" placeholder="GitHub 上找不到用户时的提示">
        <input id="starNeedStar" placeholder="没给项目点 star 时的提示">
        <div class="row" style="margin-top:8px"><button id="starTextsSave">保存提示文案</button></div>
        <div class="notice hidden" id="joinStarNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">入群验证失败处理</strong>
        <div class="muted">验证失败（超时或错误 2 次）后：踢出本群，或禁言自定义时长。全局生效；分群网页修改需要申请。</div>
        <div class="row">
          <select id="jvFailAction">
            <option value="kick">1. 踢出本群</option>
            <option value="mute">2. 禁言（自定义时长）</option>
          </select>
          <input id="jvFailMinutes" type="number" min="1" max="43200" placeholder="分钟">
          <button id="jvFailSave">保存</button>
        </div>
        <div class="notice hidden" id="jvFailNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">入群检测来源（仅主网页 / 面板可切换）</strong>
        <div class="muted">新成员入群、退群事件从哪边识别：官方机器人事件，或 OneBot 事件。官方机器人不需要管理员权限就能识别新成员入群，推荐用官方；选了哪边就只用哪边，不会自动切换。分群网页不能改。</div>
        <div class="row">
          <select id="joinDetectSource" class="grow">
            <option value="official">官方机器人事件</option>
            <option value="onebot">OneBot 事件</option>
          </select>
          <button id="joinDetectSave">保存</button>
        </div>
        <div class="notice hidden" id="joinDetectNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">NapCat 成员同步（只读）</strong>
        <div class="muted">用电脑版 QQ 扫码登录 NapCat 后，只读取群成员昵称补全成员名单，不回复任何消息。</div>
        <div class="muted" id="napcatStatus">状态：加载中…</div>
        <button id="napcatSyncBtn">用 NapCat 同步成员昵称</button>
        <div class="notice hidden" id="napcatNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">OneBot 扫码登录</strong>
        <div class="muted" id="onebotLoginStatus">状态：加载中…</div>
        <div id="onebotQrBox" style="margin:8px 0;display:none">
          <img id="onebotQrImg" alt="登录二维码" style="width:200px;height:200px;background:#fff;border-radius:8px">
          <div class="muted" id="onebotQrHint"></div>
        </div>
        <div class="row">
          <button id="onebotQrBtn">获取登录二维码</button>
          <button class="ghost" id="onebotRefreshBtn">刷新二维码</button>
        </div>
        <div class="muted" id="onebotQuickList" style="margin-top:8px"></div>
        <div class="notice hidden" id="onebotLoginNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">权限完整性自检</strong>
        <div class="muted">自动测试本群需要的能力（读群信息、成员资料、成员列表、禁言、入群申请、OneBot 连接）是否可用，并告诉你缺什么权限。</div>
        <button id="permCheckBtn">测试本群权限</button>
        <pre id="permCheckResult" class="muted" style="white-space:pre-wrap;margin:8px 0 0"></pre>
        <div class="notice hidden" id="permCheckNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">沉默低等级成员清理</strong>
        <div class="muted">清理长时间未发言、且 QQ 群等级 ≤ 阈值的成员；等级优先用 NapCat 同步到的真实等级。分群网页修改需要提交申请。</div>
        <label class="row"><input type="checkbox" id="clEnabled" style="flex:0 0 auto"> <span>启用清理</span></label>
        <div class="muted">生效群（可多选）</div>
        <div id="clGroups" class="list"></div>
        <div class="row">
          <select id="clMode">
            <option value="daily">每天</option>
            <option value="every">每隔几天</option>
            <option value="monthly">每月固定日期</option>
          </select>
          <input id="clTime" type="time">
          <input id="clEveryDays" type="number" min="1" max="365" placeholder="隔几天">
          <input id="clMonthDay" type="number" min="1" max="31" placeholder="每月几号">
        </div>
        <div class="row">
          <input id="clDays" type="number" min="1" max="3650" placeholder="未发言天数">
          <input id="clMaxLevel" type="number" min="0" max="100" placeholder="清理等级 ≤">
          <button id="clSave">保存清理设置</button>
        </div>
        <div class="notice hidden" id="clNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">正在人机验证的新成员</strong>
        <div class="muted">跳过本次 = 直接放行，不踢人；「整群跳过」会放行该群所有正在验证的人。</div>
        <div class="list" id="verifyList"></div>
        <div class="notice hidden" id="verifyNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">会话目标</strong>
        <div class="row">
          <select id="targetScope"><option value="group">群聊</option><option value="c2c">私聊</option></select>
          <input id="targetOpenid" placeholder="group_openid / user_openid">
        </div>
        <input id="targetName" placeholder="备注名（可选）">
        <button id="targetAdd">添加目标</button>
        <div class="list" id="targetList"></div>
        <div class="notice hidden" id="targetNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">群板块（1–3 个群）</strong>
        <input id="boardName" placeholder="板块名">
        <div id="boardGroups" class="list"></div>
        <button id="boardAdd">添加板块</button>
        <div class="list" id="boardList"></div>
        <div class="notice hidden" id="boardNotice"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">分群网页公告</strong>
        <label>公告内容<textarea id="paText" placeholder="只显示在分群网页顶部，不会发到 QQ 群"></textarea></label>
        <label>显示方式
          <select id="paMode">
            <option value="once">仅显示一次（点「知道了」下次不显示）</option>
            <option value="always">每次都显示</option>
          </select>
        </label>
        <div class="muted">不选群 = 所有分群网页都显示</div>
        <div id="paGroups" class="list"></div>
        <button id="paPublish">发布公告</button>
        <div class="notice hidden" id="paNotice"></div>
        <div class="list" id="paList"></div>
      </div>

      <div class="card">
        <strong style="font-size:14px">远程信息</strong>
        <div class="muted" id="remoteInfo"></div>
      </div>
    </div>
  </div>
</div>

<script>
(function () {
  var token = localStorage.getItem('qqf_remote_token') || ''
  var state = null
  var mediaFile = null
  var boardPick = []
  var paPick = []
  var wgEdit = {}
  var jaEdit = {}
  var jlEdit = {}
  var jsEdit = {}
  var $ = function (id) { return document.getElementById(id) }
  // 昵称/群名来自群成员，直接拼进 innerHTML 会被当成标签，统一转义
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    })
  }
  // 成员显示名：没有昵称（或旧数据把 openid 当昵称）时退回「成员<尾号>」
  function memberLabel(name, openid) {
    var label = String(name || '').trim()
    var id = String(openid || '')
    if (label.length > 0 && label !== id) return label
    return id.length >= 6 ? '成员' + id.slice(-6) : '成员'
  }
  // 群功能开关：不含获取信息、群管理（两者始终开启，不可关闭，也不在这里显示）
  var FEATURE_LABELS = {
    chat: 'AI 聊天', auto: '自主发言', welcome: '入群欢迎', joinNotice: '入群申请通知',
    joinRequest: '入群申请处理', joinVerify: '入群人机验证', fortune: '今日运势',
    moderation: '违禁词', linkFilter: '自动撤回链接', abuseFilter: '自动撤回脏话', contentFilter: '自动撤回违规内容', recall: '撤回复述', checkin: '签到',
  }
  function headers() { return { 'authorization': 'Bearer ' + token, 'content-type': 'application/json' } }
  function notice(el, text, kind) { el.className = 'notice' + (kind ? ' ' + kind : ''); el.textContent = text; el.classList.remove('hidden') }
  function showLogin(message) { $('app').classList.add('hidden'); $('loginCard').classList.remove('hidden'); if (message) notice($('loginNotice'), message, 'err') }
  function showApp() { $('loginCard').classList.add('hidden'); $('app').classList.remove('hidden') }
  // 输进来的 token 也可能是分群网页的口令：问一句 /gapi/state，是就跳到对应的分群网页
  // 返回 'group'（已跳转）/ 'expired'（分群网页过期）/ ''（不是分群网页 token）
  async function jumpToGroupPage(value) {
    try {
      var res = await fetch('gapi/state?token=' + encodeURIComponent(value), { cache: 'no-store' })
      var data = await res.json()
      if (res.ok && data && data.ok === true && data.group) {
        location.replace('g/' + encodeURIComponent(value))
        return 'group'
      }
      if (res.status === 410) return 'expired'
    } catch (error) { /* 不是分群网页 token，按控制台口令继续 */ }
    return ''
  }

  async function request(path, options) {
    var res = await fetch(path, options || { headers: headers(), cache: 'no-store' })
    if (res.status === 401) {
      // token 失效：清掉本机旧 token 回到登录卡片，别把英文 unauthorized 抛给用户
      localStorage.removeItem('qqf_remote_token')
      token = ''
      showLogin('token 不正确或已失效，请重新输入')
      throw new Error('token 不正确或已失效，请重新输入')
    }
    var data = await res.json()
    if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
    return data
  }
  async function post(path, body) {
    var data = await request(path, { method: 'POST', headers: headers(), body: JSON.stringify(body || {}) })
    if (data.state) state = data.state
    render()
    return data
  }
  async function loadState(silent) {
    try {
      state = await request('/api/state')
      render()
      if (!silent) showApp()
    } catch (err) { if (!silent) showLogin(err.message || String(err)) }
  }

  function option(select, value, text) { var o = document.createElement('option'); o.value = value; o.textContent = text; select.appendChild(o) }

  function render() {
    if (!state) return
    var badge = $('statusBadge')
    badge.textContent = state.chat.state === 'connected' ? '通道已连接' : state.chat.enabled ? '通道未连接' : '通道未启用'
    badge.className = 'badge' + (state.chat.state === 'connected' ? ' on' : '')
    $('statusText').textContent = '收到 ' + state.chat.messages + ' 条 · 回复 ' + state.chat.replies + ' 条' + (state.chat.lastError ? ' · ' + state.chat.lastError : '')

    var targets = $('target')
    var keepTarget = targets.value
    targets.innerHTML = ''
    state.targets.forEach(function (t) { option(targets, t.id, t.name + ' · ' + (t.scope === 'group' ? '群聊' : '私聊')) })
    ;(state.boards || []).forEach(function (b) { option(targets, b.id, '板块：' + b.name + '（' + b.count + ' 群）') })
    if (keepTarget) targets.value = keepTarget
    if (!targets.value && state.targets[0]) targets.value = state.targets[0].id

    renderMentionOptions()

    var autoTarget = $('autoTarget')
    var keepAuto = autoTarget.value
    autoTarget.innerHTML = ''
    state.targets.forEach(function (t) { option(autoTarget, t.id, t.name) })
    ;(state.boards || []).forEach(function (b) { option(autoTarget, b.id, '板块：' + b.name) })
    if (state.auto && state.auto.targetId) autoTarget.value = state.auto.targetId
    else if (keepAuto) autoTarget.value = keepAuto

    if (state.auto) {
      $('autoEnabled').checked = state.auto.enabled === true
      $('autoInterval').value = state.auto.intervalMinutes || 120
      $('autoTopics').value = state.auto.topics || ''
    }

    var log = $('log'); log.innerHTML = ''
    ;(state.log || []).slice(0, 20).forEach(function (e) {
      var div = document.createElement('div'); div.className = 'item'
      var main = document.createElement('div'); main.className = 'item-main'
      var meta = document.createElement('div'); meta.className = 'mono'; meta.textContent = (e.atLabel || '') + ' · ' + (e.name || '') + ' · ' + (e.kind || '')
      var text = document.createElement('div'); text.className = 'a'; text.textContent = e.text || ''
      main.appendChild(meta); main.appendChild(text); div.appendChild(main); log.appendChild(div)
    })

    var qaList = $('qaList'); qaList.innerHTML = ''
    // 问答库触发方式回显
    if ($('qaTriggerMode') && state.qaTriggerMode) {
      if (document.activeElement !== $('qaTriggerMode')) $('qaTriggerMode').value = state.qaTriggerMode
    }
    ;(Array.isArray(state.qa) ? state.qa : []).slice(0, 50).forEach(function (item) {
      var div = document.createElement('div'); div.className = 'item'
      var main = document.createElement('div'); main.className = 'item-main'
      var q = document.createElement('div'); q.className = 'q'; q.textContent = '问：' + item.question
      var a = document.createElement('div'); a.className = 'a'; a.textContent = '答：' + item.answer
      main.appendChild(q); main.appendChild(a)
      var actions = document.createElement('div'); actions.className = 'item-actions'
      var del = document.createElement('button'); del.className = 'sm danger'; del.textContent = '删除'
      del.onclick = function () { post('/api/qa', { action: 'remove', id: item.id }).then(function () { notice($('qaNotice'), '已删除', 'ok') }).catch(function (e) { notice($('qaNotice'), e.message, 'err') }) }
      actions.appendChild(del); div.appendChild(main); div.appendChild(actions); qaList.appendChild(div)
    })

    var joins = $('joinList'); joins.innerHTML = ''
    var fortuneList = $('fortuneList'); fortuneList.innerHTML = ''
    ;(state.fortunes || []).slice(0, 20).forEach(function (entry) {
      var div = document.createElement('div'); div.className = 'item'
      var main = document.createElement('div'); main.className = 'item-main'
      var name = document.createElement('div'); name.className = 'q'; name.textContent = (memberLabel(entry.name, entry.memberOpenid)) + ' · ' + (entry.date || '')
      var fortune = document.createElement('div'); fortune.className = 'a'; fortune.textContent = entry.fortune || ''
      main.appendChild(name); main.appendChild(fortune); div.appendChild(main); fortuneList.appendChild(div)
    })
    ;(state.pendingJoins || []).forEach(function (entry) {
      var memberId = entry.member_openid || entry.memberOpenid || ''
      var groupId = entry.group_openid || entry.groupOpenid || ''
      var applyAt = entry.apply_at || entry.applyAt || ''
      var div = document.createElement('div'); div.className = 'item'
      var main = document.createElement('div'); main.className = 'item-main'
      var name = document.createElement('div'); name.className = 'q'; name.textContent = memberLabel(entry.username, memberId)
      var meta1 = document.createElement('div'); meta1.className = 'mono'; meta1.textContent = '成员 openid：' + memberId
      var meta2 = document.createElement('div'); meta2.className = 'mono'; meta2.textContent = applyAt ? '申请时间：' + applyAt : ''
      main.appendChild(name); main.appendChild(meta1); if (meta2.textContent) main.appendChild(meta2)
      var actions = document.createElement('div'); actions.className = 'item-actions'
      function decide(op) {
        post('/api/group-admin', { action: op, groupOpenid: groupId, memberOpenid: memberId, joinRequestId: entry.join_request_id || entry.joinRequestId || '', operator: $('operatorName').value.trim() || '管理员' })
          .then(function () { notice($('modNotice'), '已处理', 'ok') }).catch(function (e) { notice($('modNotice'), e.message, 'err') })
      }
      var ok = document.createElement('button'); ok.className = 'sm'; ok.textContent = '通过'; ok.onclick = function () { decide('approve') }
      var no = document.createElement('button'); no.className = 'sm danger'; no.textContent = '拒绝'; no.onclick = function () { decide('decline') }
      var rm = document.createElement('button'); rm.className = 'sm ghost'; rm.textContent = '移除'
      rm.onclick = function () { post('/api/group-admin', { action: 'forget', groupOpenid: groupId, memberOpenid: memberId }).then(function () { notice($('modNotice'), '已移除', 'ok') }).catch(function (e) { notice($('modNotice'), e.message, 'err') }) }
      actions.appendChild(ok); actions.appendChild(no); actions.appendChild(rm)
      div.appendChild(main); div.appendChild(actions); joins.appendChild(div)
    })

    if (state.moderation) {
      $('modEnabled').checked = state.moderation.enabled === true
      $('modContentAi').checked = state.moderation.contentAi !== false
      $('modWords').value = (state.moderation.words || []).join('\n')
      $('modGroups').value = (state.moderation.groups || []).join('\n')
      $('modMute').value = state.moderation.muteMinutes || 10
      $('modMuteAfter').value = state.moderation.muteAfter ?? 2
      $('modKickAfter').value = state.moderation.kickAfter ?? 3
      var strikes = $('strikeList'); strikes.innerHTML = ''
      ;(state.moderation.strikes || []).forEach(function (s) {
        var div = document.createElement('div'); div.className = 'item'
        var main = document.createElement('div'); main.className = 'item-main'
        var q = document.createElement('div'); q.className = 'q'; q.textContent = (s.name || s.memberOpenid) + ' · ' + s.count + ' 次'
        var meta = document.createElement('div'); meta.className = 'mono'; meta.textContent = s.key + ' · ' + (s.lastWord || '')
        main.appendChild(q); main.appendChild(meta)
        var actions = document.createElement('div'); actions.className = 'item-actions'
        var reset = document.createElement('button'); reset.className = 'sm ghost'; reset.textContent = '重置'
        reset.onclick = function () { post('/api/moderation', { action: 'reset', key: s.key }).then(function () { notice($('modNotice'), '已重置', 'ok') }).catch(function (e) { notice($('modNotice'), e.message, 'err') }) }
        actions.appendChild(reset); div.appendChild(main); div.appendChild(actions); strikes.appendChild(div)
      })
    }

    $('chatEnabled').checked = state.chat.enabled === true
    $('chatPersona').value = state.chat.persona || ''
    $('chatAgentPersona').value = state.chat.agentPersona || ''
    $('chatUseQa').checked = state.chat.useQa !== false
    if (state.welcome) {
      $('welcomeEnabled').checked = state.welcome.enabled === true
      $('welcomeText').value = state.welcome.text || ''
      $('welcomeGroups').value = (state.welcome.groups || []).join('\n')
      $('joinNoticeEnabled').checked = state.welcome.joinNoticeEnabled === true
      $('joinNoticeAvatar').checked = state.welcome.joinNoticeAvatar === true

      var welcomeList = $('welcomeGroupsList'); welcomeList.innerHTML = ''
      ;(state.targets || []).filter(function (t) { return t.scope === 'group' }).forEach(function (t) {
        var per = state.welcome.perGroup && state.welcome.perGroup[t.openid]
        var draft = wgEdit[t.openid] || {
          enabled: per ? per.enabled === true : state.welcome.enabled === true,
          text: per ? String(per.text || '') : String(state.welcome.text || ''),
        }
        wgEdit[t.openid] = draft
        var div = document.createElement('div'); div.className = 'item'
        var main = document.createElement('div'); main.className = 'item-main'
        var q = document.createElement('div'); q.className = 'q'; q.textContent = t.name + (per ? '' : ' · 未单独设置（沿用全局）')
        var row = document.createElement('label'); row.className = 'row'
        var cb = document.createElement('input'); cb.type = 'checkbox'; cb.style.flex = '0 0 auto'; cb.checked = draft.enabled === true
        cb.onchange = function () { draft.enabled = cb.checked }
        var span = document.createElement('span'); span.textContent = '启用本群欢迎'
        row.appendChild(cb); row.appendChild(span)
        var input = document.createElement('input'); input.value = draft.text
        input.placeholder = '本群欢迎语'
        input.oninput = function () { draft.text = input.value }
        var actions = document.createElement('div'); actions.className = 'item-actions'
        var save = document.createElement('button'); save.className = 'sm'; save.textContent = '保存本群'
        save.onclick = function () {
          post('/api/groupWelcome', { action: 'save', groupOpenid: t.openid, enabled: draft.enabled === true, text: draft.text || '' })
            .then(function () { notice($('welcomeNotice'), '已保存「' + t.name + '」的欢迎设置', 'ok') })
            .catch(function (e) { notice($('welcomeNotice'), e.message, 'err') })
        }
        actions.appendChild(save)
        main.appendChild(q); main.appendChild(row); main.appendChild(input)
        div.appendChild(main); div.appendChild(actions); welcomeList.appendChild(div)
      })
    }

    var requestList = $('groupRequestsList'); requestList.innerHTML = ''
    var jaList = $('joinAnswerList'); jaList.innerHTML = ''
    ;(state.targets || []).filter(function (t) { return t.scope === 'group' }).forEach(function (t) {
      var rule = (state.joinAnswers || {})[t.openid]
      var draft = jaEdit[t.openid] || {
        enabled: rule ? rule.enabled === true : false,
        question: rule ? String(rule.question || '') : '',
        answer: rule ? String(rule.answer || '') : '',
      }
      jaEdit[t.openid] = draft
      var div = document.createElement('div'); div.className = 'item'
      var main = document.createElement('div'); main.className = 'item-main'
      var q = document.createElement('div'); q.className = 'q'; q.textContent = t.name + (rule && rule.enabled ? ' · 已开启' : '')
      var row = document.createElement('label'); row.className = 'row'
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.style.flex = '0 0 auto'; cb.checked = draft.enabled === true
      cb.onchange = function () { draft.enabled = cb.checked }
      var span = document.createElement('span'); span.textContent = '启用自动通过'
      row.appendChild(cb); row.appendChild(span)
      var question = document.createElement('input'); question.value = draft.question
      question.placeholder = '问题（仅展示，例如：入群暗号是什么）'
      question.oninput = function () { draft.question = question.value }
      var answer = document.createElement('input'); answer.value = draft.answer
      answer.placeholder = '正确答案（必填）'
      answer.oninput = function () { draft.answer = answer.value }
      var actions = document.createElement('div'); actions.className = 'item-actions'
      var save = document.createElement('button'); save.className = 'sm'; save.textContent = '保存本群'
      save.onclick = function () {
        post('/api/joinAnswer', { action: 'save', groupOpenid: t.openid, enabled: draft.enabled === true, question: draft.question || '', answer: draft.answer || '' })
          .then(function () { notice($('joinAnswerNotice'), '已保存「' + t.name + '」的入群问答', 'ok') })
          .catch(function (e) { notice($('joinAnswerNotice'), e.message, 'err') })
      }
      actions.appendChild(save)
      main.appendChild(q); main.appendChild(row); main.appendChild(question); main.appendChild(answer)
      div.appendChild(main); div.appendChild(actions); jaList.appendChild(div)
    })

    var jlList = $('joinLevelList'); jlList.innerHTML = ''
    ;(state.targets || []).filter(function (t) { return t.scope === 'group' }).forEach(function (t) {
      var rule = (state.joinLevelRules || {})[t.openid]
      var draft = jlEdit[t.openid] || {
        enabled: rule ? rule.enabled === true : false,
        minLevel: rule ? (Number(rule.minLevel) || 30) : 30,
      }
      jlEdit[t.openid] = draft
      var div = document.createElement('div'); div.className = 'item'
      var main = document.createElement('div'); main.className = 'item-main'
      var q = document.createElement('div'); q.className = 'q'; q.textContent = t.name + (rule && rule.enabled ? ' · 已开启 Lv ' + (Number(rule.minLevel) || 30) : '')
      var row = document.createElement('label'); row.className = 'row'
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.style.flex = '0 0 auto'; cb.checked = draft.enabled === true
      cb.onchange = function () { draft.enabled = cb.checked }
      var span = document.createElement('span'); span.textContent = '启用等级自动同意'
      var level = document.createElement('input'); level.type = 'number'; level.min = '1'; level.max = '300'
      level.value = draft.minLevel; level.style.maxWidth = '110px'
      level.oninput = function () { draft.minLevel = Number(level.value) || 30 }
      row.appendChild(cb); row.appendChild(span); row.appendChild(level)
      var actions = document.createElement('div'); actions.className = 'item-actions'
      var save = document.createElement('button'); save.className = 'sm'; save.textContent = '保存本群'
      save.onclick = function () {
        post('/api/joinLevel', { action: 'save', groupOpenid: t.openid, enabled: draft.enabled === true, minLevel: Number(draft.minLevel) || 30 })
          .then(function () { notice($('joinLevelNotice'), '已保存「' + t.name + '」的等级自动同意设置', 'ok'); loadState(true) })
          .catch(function (e) { notice($('joinLevelNotice'), e.message, 'err') })
      }
      actions.appendChild(save)
      main.appendChild(q); main.appendChild(row)
      div.appendChild(main); div.appendChild(actions); jlList.appendChild(div)
    })

    // GitHub star 入群审核：每群独立项目链接
    var jsList = $('joinStarList')
    if (jsList) {
      jsList.innerHTML = ''
      ;(state.targets || []).filter(function (t) { return t.scope === 'group' }).forEach(function (t) {
        var rule = (state.joinStarRules || {})[t.openid]
        var draft = jsEdit[t.openid] || {
          enabled: rule ? rule.enabled === true : false,
          repoUrl: rule ? String(rule.repoUrl || '') : '',
        }
        jsEdit[t.openid] = draft
        var div = document.createElement('div'); div.className = 'item'
        var main = document.createElement('div'); main.className = 'item-main'
        var q = document.createElement('div'); q.className = 'q'
        q.textContent = t.name + (rule && rule.enabled ? ' · ' + (rule.repoSlug || '已开启') : '')
        var row = document.createElement('label'); row.className = 'row'
        var cb = document.createElement('input'); cb.type = 'checkbox'; cb.style.flex = '0 0 auto'; cb.checked = draft.enabled === true
        cb.onchange = function () { draft.enabled = cb.checked }
        var span = document.createElement('span'); span.textContent = '启用本群 star 审核'
        row.appendChild(cb); row.appendChild(span)
        var repo = document.createElement('input'); repo.value = draft.repoUrl
        repo.placeholder = 'https://github.com/owner/repo'
        repo.oninput = function () { draft.repoUrl = repo.value }
        var actions = document.createElement('div'); actions.className = 'item-actions'
        var save = document.createElement('button'); save.className = 'sm'; save.textContent = '保存本群'
        save.onclick = function () {
          post('/api/joinStar', { action: 'save', groupOpenid: t.openid, enabled: draft.enabled === true, repoUrl: draft.repoUrl || '' })
            .then(function () { notice($('joinStarNotice'), '已保存「' + t.name + '」的 star 审核', 'ok'); loadState(true) })
            .catch(function (e) { notice($('joinStarNotice'), e.message, 'err') })
        }
        actions.appendChild(save)
        main.appendChild(q); main.appendChild(row); main.appendChild(repo)
        div.appendChild(main); div.appendChild(actions); jsList.appendChild(div)
      })
      var starTexts = (state.joinStar && state.joinStar.texts) || {}
      if (document.activeElement !== $('starNeedUser')) $('starNeedUser').value = starTexts.needUsername || ''
      if (document.activeElement !== $('starUserMissing')) $('starUserMissing').value = starTexts.userMissing || ''
      if (document.activeElement !== $('starNeedStar')) $('starNeedStar').value = starTexts.needStar || ''
    }

    var featureNames = {
      chat: 'AI 聊天', auto: '自主发言', welcome: '入群欢迎', joinNotice: '入群申请通知',
      joinRequest: '入群申请处理', joinVerify: '入群人机验证', fortune: '今日运势',
      commands: '群管理', moderation: '违禁词', linkFilter: '自动撤回链接',
      abuseFilter: '自动撤回脏话', contentFilter: '自动撤回违规内容', recall: '撤回复述', checkin: '签到', info: '获取信息',
    }
    ;(state.groupChangeRequests || []).forEach(function (req) {
      var kindLabel = { features: '打开功能', joinVerify: '打开入群人机验证', joinVerifyFail: '修改入群验证失败处理', cleanup: '打开沉默清理', fortune: '打开今日运势', welcome: '打开入群欢迎', manager: '添加代管', joinAnswer: '打开入群问答自动通过', joinLevel: '按 QQ 等级自动同意入群' }[req.kind] || '未知申请'
      var target = (state.targets || []).filter(function (t) { return t.openid === req.groupOpenid })[0]
      var groupName = req.groupName || (target && target.name) || '未知群'
      var memberName = '该成员'
      if (req.kind === 'manager') {
        if (req.payload && req.payload.name) memberName = req.payload.name
        else {
          var member = (state.members || []).filter(function (m) { return m.openid === (req.payload && req.payload.memberOpenid) })[0]
          if (member && member.name) memberName = member.name
        }
      }
      var detail = req.kind === 'features'
        ? '打开：' + (((req.payload && req.payload.unblock) || []).map(function (key) { return featureNames[key] || key }).join('、') || '无')
        : req.kind === 'welcome'
          ? '开启入群欢迎，文案：' + ((req.payload && req.payload.text) || '（空）')
          : req.kind === 'manager'
            ? '代管：' + memberName + '（' + String((req.payload && req.payload.memberOpenid) || '').slice(-6) + '）'
            : req.kind === 'joinAnswer'
              ? '问题：' + ((req.payload && req.payload.question) || '（未填写）') + ' · 答案：' + ((req.payload && req.payload.answer) || '')
              : req.kind === 'joinLevel'
              ? '按 QQ 等级自动同意 · Lv ' + ((req.payload && req.payload.minLevel) || 30)
              : req.kind === 'cleanup'
              ? '开启清理 · ' + ((req.payload && req.payload.time) || '03:00') + ' · 未发言 ' + ((req.payload && req.payload.days) || 30) + ' 天'
              : req.kind === 'joinVerifyFail'
                ? ((req.payload && req.payload.failAction) === 'mute'
                  ? '验证失败改为禁言 ' + ((req.payload && req.payload.muteMinutes) || 60) + ' 分钟'
                  : '验证失败改为踢出本群')
              : '开启'
      var div = document.createElement('div'); div.className = 'item'
      var main = document.createElement('div'); main.className = 'item-main'
      var q = document.createElement('div'); q.className = 'q'
      q.textContent = groupName + ' · ' + kindLabel + ' · ' + new Date(req.requestedAt).toLocaleString('zh-CN', { hour12: false })
      var meta = document.createElement('div'); meta.className = 'muted'; meta.textContent = detail
      main.appendChild(q); main.appendChild(meta)
      var actions = document.createElement('div'); actions.className = 'item-actions'
      var ok = document.createElement('button'); ok.className = 'sm'; ok.textContent = '同意'
      ok.onclick = function () { post('/api/groupRequests', { action: 'approve', id: req.id }).then(function () { notice($('requestNotice'), '已同意，设置已生效', 'ok'); loadState(true) }).catch(function (e) { notice($('requestNotice'), e.message, 'err') }) }
      var no = document.createElement('button'); no.className = 'sm danger'; no.textContent = '拒绝'
      no.onclick = function () { post('/api/groupRequests', { action: 'reject', id: req.id }).then(function () { notice($('requestNotice'), '已拒绝', 'ok'); loadState(true) }).catch(function (e) { notice($('requestNotice'), e.message, 'err') }) }
      actions.appendChild(ok); actions.appendChild(no); div.appendChild(main); div.appendChild(actions); requestList.appendChild(div)
    })
    if ((state.groupChangeRequests || []).length === 0) {
      var empty = document.createElement('div'); empty.className = 'muted'; empty.textContent = '没有待处理的申请'
      requestList.appendChild(empty)
    }

    // 申请记录：什么群、什么时候、申请了什么权限、处理结果
    var historyList = $('groupRequestHistory')
    if (historyList) {
      historyList.innerHTML = ''
      var history = (state.groupRequestHistory || []).slice(0, 12)
      if (history.length === 0) {
        var historyEmpty = document.createElement('div'); historyEmpty.className = 'muted'; historyEmpty.textContent = '还没有申请记录'
        historyList.appendChild(historyEmpty)
      } else {
        history.forEach(function (evt) {
          var div = document.createElement('div'); div.className = 'item'
          var main = document.createElement('div'); main.className = 'item-main'
          var q = document.createElement('div'); q.className = 'q'
          var status = evt.action === 'approved' ? '已同意' : evt.action === 'rejected' ? '已拒绝' : '待处理'
          q.textContent = (evt.groupName || '未知群') + ' · ' + (evt.label || evt.kind) + ' · ' + status
          var meta = document.createElement('div'); meta.className = 'muted'
          meta.textContent = new Date(evt.at).toLocaleString('zh-CN', { hour12: false }) + (evt.detail ? ' · ' + evt.detail : '')
          main.appendChild(q); main.appendChild(meta); div.appendChild(main); historyList.appendChild(div)
        })
      }
    }

    renderGroupFeatures()

    var targetList = $('targetList'); targetList.innerHTML = ''
    state.targets.forEach(function (t) {
      var div = document.createElement('div'); div.className = 'item'
      var main = document.createElement('div'); main.className = 'item-main'
      var q = document.createElement('div'); q.className = 'q'; q.textContent = t.name + ' · ' + (t.scope === 'group' ? '群聊' : '私聊')
      var meta = document.createElement('div'); meta.className = 'mono'; meta.textContent = t.id + ' · ' + t.openid
      main.appendChild(q); main.appendChild(meta)
      var actions = document.createElement('div'); actions.className = 'item-actions'
      var del = document.createElement('button'); del.className = 'sm danger'; del.textContent = '删除'
      del.onclick = function () { post('/api/targets', { action: 'remove', id: t.id }).then(function () { notice($('targetNotice'), '已删除', 'ok') }).catch(function (e) { notice($('targetNotice'), e.message, 'err') }) }
      actions.appendChild(del); div.appendChild(main); div.appendChild(actions); targetList.appendChild(div)
    })

    var mentionList = $('mentionList'); mentionList.innerHTML = ''
    ;(state.blockedMentions || []).forEach(function (entry) {
      var div = document.createElement('div'); div.className = 'item'
      var main = document.createElement('div'); main.className = 'item-main'
      var q = document.createElement('div'); q.className = 'q'; q.textContent = memberLabel(entry.name, entry.memberOpenid)
      var meta = document.createElement('div'); meta.className = 'mono'; meta.textContent = entry.groupOpenid + ' · ' + entry.memberOpenid
      main.appendChild(q); main.appendChild(meta)
      var actions = document.createElement('div'); actions.className = 'item-actions'
      var del = document.createElement('button'); del.className = 'sm danger'; del.textContent = '取消'
      del.onclick = function () { post('/api/blocklist', { action: 'remove-mention', groupOpenid: entry.groupOpenid, memberOpenid: entry.memberOpenid }).then(function () { notice($('mentionNotice'), '已取消', 'ok') }).catch(function (e) { notice($('mentionNotice'), e.message, 'err') }) }
      actions.appendChild(del); div.appendChild(main); div.appendChild(actions); mentionList.appendChild(div)
    })

    var blockGroup = $('blockGroup')
    var keepBlockGroup = blockGroup.value
    blockGroup.innerHTML = ''
    state.targets.filter(function (t) { return t.scope === 'group' }).forEach(function (t) { option(blockGroup, t.openid, t.name) })
    if (keepBlockGroup) blockGroup.value = keepBlockGroup

    var blockList = $('blockList'); blockList.innerHTML = ''
    ;(state.blockedMembers || []).forEach(function (entry) {
      var div = document.createElement('div'); div.className = 'item'
      var main = document.createElement('div'); main.className = 'item-main'
      var q = document.createElement('div'); q.className = 'q'; q.textContent = memberLabel(entry.name, entry.memberOpenid)
      var meta = document.createElement('div'); meta.className = 'mono'; meta.textContent = entry.groupOpenid + ' · ' + entry.memberOpenid
      main.appendChild(q); main.appendChild(meta)
      var actions = document.createElement('div'); actions.className = 'item-actions'
      var del = document.createElement('button'); del.className = 'sm danger'; del.textContent = '取消'
      del.onclick = function () { post('/api/blocklist', { action: 'remove', groupOpenid: entry.groupOpenid, memberOpenid: entry.memberOpenid }).then(function () { notice($('blockNotice'), '已取消', 'ok') }).catch(function (e) { notice($('blockNotice'), e.message, 'err') }) }
      actions.appendChild(del); div.appendChild(main); div.appendChild(actions); blockList.appendChild(div)
    })

    var boardGroups = $('boardGroups'); boardGroups.innerHTML = ''
    state.targets.filter(function (t) { return t.scope === 'group' }).forEach(function (t) {
      var label = document.createElement('label'); label.className = 'row'
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.style.flex = '0 0 auto'; cb.checked = boardPick.indexOf(t.id) >= 0
      cb.onchange = function () {
        var i = boardPick.indexOf(t.id)
        if (i >= 0) boardPick.splice(i, 1)
        else if (boardPick.length < 3) boardPick.push(t.id)
        render()
      }
      var span = document.createElement('span'); span.textContent = t.name + '（' + t.openid.slice(-6) + '）'
      label.appendChild(cb); label.appendChild(span); boardGroups.appendChild(label)
    })

    var boardList = $('boardList'); boardList.innerHTML = ''
    ;(state.boards || []).forEach(function (b) {
      var div = document.createElement('div'); div.className = 'item'
      var main = document.createElement('div'); main.className = 'item-main'
      var q = document.createElement('div'); q.className = 'q'; q.textContent = b.name + ' · ' + b.count + ' 个群'
      var meta = document.createElement('div'); meta.className = 'mono'; meta.textContent = b.targets.map(function (t) { return t.name }).join(' / ')
      main.appendChild(q); main.appendChild(meta)
      var actions = document.createElement('div'); actions.className = 'item-actions'
      var del = document.createElement('button'); del.className = 'sm danger'; del.textContent = '删除'
      del.onclick = function () { post('/api/boards', { action: 'remove', id: b.id }).then(function () { notice($('boardNotice'), '已删除', 'ok') }).catch(function (e) { notice($('boardNotice'), e.message, 'err') }) }
      actions.appendChild(del); div.appendChild(main); div.appendChild(actions); boardList.appendChild(div)
    })

    $('remoteInfo').textContent = '远程服务：' + (state.remote ? (state.remote.running ? '运行中 · 端口 ' + state.remote.port : '未运行') : '未知') + ' · 回复日志：' + (state.replyLogPath || '')

    var paGroups = $('paGroups'); paGroups.innerHTML = ''
    state.targets.filter(function (t) { return t.scope === 'group' }).forEach(function (t) {
      var label = document.createElement('label'); label.className = 'row'
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.style.flex = '0 0 auto'; cb.checked = paPick.indexOf(t.openid) >= 0
      cb.onchange = function () {
        var i = paPick.indexOf(t.openid)
        if (i >= 0) paPick.splice(i, 1)
        else paPick.push(t.openid)
        render()
      }
      var span = document.createElement('span'); span.textContent = t.name
      label.appendChild(cb); label.appendChild(span); paGroups.appendChild(label)
    })

    var paList = $('paList'); paList.innerHTML = ''
    var pageAnns = (state.pageAnnouncements || []).slice().reverse()
    pageAnns.forEach(function (a) {
      var div = document.createElement('div'); div.className = 'item'
      var main = document.createElement('div'); main.className = 'item-main'
      var q = document.createElement('div'); q.className = 'q'
      q.textContent = (a.mode === 'always' ? '每次都显示' : '仅显示一次') + (a.active === false ? '（已停用）' : '') + ' · ' + new Date(a.createdAt).toLocaleString('zh-CN', { hour12: false })
      var meta = document.createElement('div'); meta.className = 'mono'
      meta.textContent = (a.groups && a.groups.length > 0)
        ? a.groups.map(function (openid) { var t = state.targets.filter(function (x) { return x.openid === openid })[0]; return t ? t.name : openid }).join(' / ')
        : '所有分群网页'
      var body = document.createElement('div'); body.className = 'muted'; body.textContent = a.text
      main.appendChild(q); main.appendChild(meta); main.appendChild(body)
      var actions = document.createElement('div'); actions.className = 'item-actions'
      var toggle = document.createElement('button'); toggle.className = 'sm ghost'; toggle.textContent = a.active === false ? '启用' : '停用'
      toggle.onclick = function () { post('/api/pageAnnouncements', { action: 'toggle', id: a.id, active: a.active === false }).then(function () { notice($('paNotice'), '已更新', 'ok') }).catch(function (e) { notice($('paNotice'), e.message, 'err') }) }
      var del = document.createElement('button'); del.className = 'sm danger'; del.textContent = '删除'
      del.onclick = function () { post('/api/pageAnnouncements', { action: 'remove', id: a.id }).then(function () { notice($('paNotice'), '已删除', 'ok') }).catch(function (e) { notice($('paNotice'), e.message, 'err') }) }
      actions.appendChild(toggle); actions.appendChild(del); div.appendChild(main); div.appendChild(actions); paList.appendChild(div)
    })

    // 入群验证失败处理（全局）
    if (state.joinVerify) {
      if (document.activeElement !== $('jvFailAction')) $('jvFailAction').value = state.joinVerify.failAction === 'mute' ? 'mute' : 'kick'
      if (document.activeElement !== $('jvFailMinutes')) $('jvFailMinutes').value = Number(state.joinVerify.muteMinutes) || 60
    }
    // NapCat 只读同步状态
    if ($('napcatStatus')) {
      var nc = state.napcat || {}
      $('napcatStatus').textContent = '状态：' + (nc.connected === true ? '已连接' : (nc.running === true ? '连接中/未连接' : '未启用'))
        + (nc.loginNickname ? ' · 登录：' + nc.loginNickname : '')
        + (nc.lastError ? ' · ' + nc.lastError : '')
      $('napcatSyncBtn').disabled = nc.connected !== true
    }
    // 入群检测来源（手动切换）
    if ($('joinDetectSource')) {
      var jd = (state.joinDetect && state.joinDetect.source) || 'official'
      if (document.activeElement !== $('joinDetectSource')) $('joinDetectSource').value = jd
    }

    // 沉默低等级成员清理设置
    if ($('clGroups')) {
      var cl = state.inactiveCleanup || {}
      var groupTargets = (state.targets || []).filter(function (t) { return t.scope === 'group' })
      var clg = $('clGroups')
      var signature = groupTargets.map(function (t) { return t.id }).join(',')
      var enabledGroups = Array.isArray(cl.groups) ? cl.groups : []
      if (clg.dataset.built !== signature) {
        clg.innerHTML = ''
        groupTargets.forEach(function (t) {
          var label = document.createElement('label'); label.className = 'row'
          var cb = document.createElement('input'); cb.type = 'checkbox'; cb.dataset.clGroup = t.openid
          var span = document.createElement('span'); span.textContent = t.name
          label.appendChild(cb); label.appendChild(span); clg.appendChild(label)
        })
        clg.dataset.built = signature
      }
      clg.querySelectorAll('input[data-cl-group]').forEach(function (cb) {
        if (document.activeElement !== cb) cb.checked = enabledGroups.indexOf(cb.dataset.clGroup) >= 0
      })
      if (document.activeElement !== $('clEnabled')) $('clEnabled').checked = cl.enabled === true
      if (document.activeElement !== $('clMode')) $('clMode').value = cl.mode || 'daily'
      if (document.activeElement !== $('clTime')) $('clTime').value = cl.time || '03:00'
      if (document.activeElement !== $('clEveryDays')) $('clEveryDays').value = cl.everyDays || 7
      if (document.activeElement !== $('clMonthDay')) $('clMonthDay').value = cl.monthDay || 1
      if (document.activeElement !== $('clDays')) $('clDays').value = cl.days || 30
      if (document.activeElement !== $('clMaxLevel')) $('clMaxLevel').value = cl.maxLevel ?? 1
    }

    var verifyList = $('verifyList'); verifyList.innerHTML = ''
    var verifications = state.joinVerifications || []
    if (verifications.length === 0) {
      var verifyEmpty = document.createElement('div'); verifyEmpty.className = 'muted'
      verifyEmpty.textContent = '当前没有正在验证的新成员'
      verifyList.appendChild(verifyEmpty)
    }
    var seenGroups = {}
    verifications.forEach(function (v) {
      if (seenGroups[v.groupOpenid]) return
      seenGroups[v.groupOpenid] = true
      var target = (state.targets || []).filter(function (x) { return x.openid === v.groupOpenid })[0]
      var members = verifications.filter(function (x) { return x.groupOpenid === v.groupOpenid })
      var head = document.createElement('div'); head.className = 'muted'
      head.textContent = (target ? target.name : v.groupOpenid) + ' · ' + members.length + ' 人'
      var skipAll = document.createElement('button'); skipAll.className = 'sm ghost'; skipAll.textContent = '整群跳过'
      skipAll.onclick = function () { skipVerify(v.groupOpenid, '') }
      verifyList.appendChild(head); verifyList.appendChild(skipAll)
      members.forEach(function (m) {
        var item = document.createElement('div'); item.className = 'item'
        var name = document.createElement('div'); name.className = 'item-main'
        name.textContent = (memberLabel(m.name, m.memberOpenid)) + (m.deferred === true ? ' · 禁言中，暂缓验证' : '')
        var btn = document.createElement('button'); btn.className = 'sm'; btn.textContent = '跳过本次'
        btn.onclick = function () { skipVerify(m.groupOpenid, m.memberOpenid) }
        item.appendChild(name); item.appendChild(btn); verifyList.appendChild(item)
      })
    })
  }

  function skipVerify(groupOpenid, memberOpenid) {
    post('/api/joinVerifySkip', { groupOpenid: groupOpenid, memberOpenid: memberOpenid })
      .then(function (result) { notice($('verifyNotice'), '已跳过 ' + ((result && result.skipped) || 0) + ' 人', 'ok'); loadState(false) })
      .catch(function (e) { notice($('verifyNotice'), e.message, 'err') })
  }

  // @ 成员下拉：点击后才拉取当前群的成员，支持按名字搜索
  var mentionMembers = {}
  var mentionLoading = {}
  var memberRoster = []

  function fmtJoinTime(value) {
    if (!value) return ''
    var d = new Date(value)
    if (isNaN(d.getTime())) return String(value)
    var p = function (n) { return String(n).padStart(2, '0') }
    return d.getFullYear() + '年-' + p(d.getMonth() + 1) + '月-' + p(d.getDate()) + '日-' + p(d.getHours()) + ':' + p(d.getMinutes())
  }

  function renderMemberRoster() {
    var el = $('memberRoster')
    if (!el) return
    if (!memberRoster.length) { el.innerHTML = ''; return }
    el.innerHTML = '<p class="muted">NapCat 群成员 ' + memberRoster.length + ' 人（只读，没有 openid，不能 @ / 踢人）</p>'
      + memberRoster.slice(0, 100).map(function (m) {
        return '<div class="row" style="border-bottom:1px solid var(--line,#eee);padding:4px 0">'
          + '<span style="flex:1">' + esc(m.name || ('QQ ' + m.qq)) + '</span>'
          + '<span class="muted">QQ ' + esc(m.qq || '未知') + ' · QQ等级 ' + (m.qqLevel ? 'Lv ' + esc(m.qqLevel) : '未知') + ' · 本群等级 ' + (m.level == null ? '未知' : 'Lv ' + esc(m.level))
          + (m.joinAt ? ' · 入群 ' + esc(fmtJoinTime(m.joinAt)) : '') + '</span></div>'
      }).join('')
  }

  function loadMemberRoster(groupOpenid) {
    if (!groupOpenid) return
    post('/api/napcatRoster', { groupOpenid })
      .then(function (result) { memberRoster = (result && result.members) || []; renderMemberRoster() })
      .catch(function (e) { notice($('sendNotice'), e.message, 'err') })
  }
  function renderMentionOptions() {
    var mention = $('mention')
    var keepMention = mention.value
    var targets = $('target')
    var selected = state.targets.filter(function (t) { return t.id === targets.value })[0]
    var keyword = String($('mentionSearch').value || '').trim().toLowerCase()
    var list = (selected && mentionMembers[selected.openid]) || []
    mention.innerHTML = '<option value="">' + (list.length > 0 ? '不 @ 成员' : '点击加载群成员…') + '</option>'
    var seen = {}
    list.forEach(function (m) {
      if (!m.openid || seen[m.openid]) return
      var label = m.name || ('成员' + String(m.openid).slice(-6))
      var extra = (m.qq ? ' · QQ ' + m.qq : '') + (m.level != null ? ' · 本群Lv ' + m.level : '')
      var haystack = (label + ' ' + (m.name || '') + ' ' + (m.qq || '') + ' ' + m.openid + ' ' + extra).toLowerCase()
      if (keyword.length > 0 && haystack.indexOf(keyword) < 0) return
      seen[m.openid] = true
      option(mention, m.openid, '@' + label + extra)
    })
    if (keepMention && seen[keepMention]) mention.value = keepMention
    renderMemberSource(selected)
  }

  // 点击 @ 下拉框时才向服务端拉取该群成员
  function loadMentionMembers() {
    var targets = $('target')
    var selected = state.targets.filter(function (t) { return t.id === targets.value })[0]
    if (!selected || selected.scope !== 'group') return
    if (mentionMembers[selected.openid] || mentionLoading[selected.openid]) return
    mentionLoading[selected.openid] = true
    post('/api/groupMembers', { groupOpenid: selected.openid })
      .then(function (result) {
        mentionMembers[selected.openid] = (result && result.members) || []
        renderMentionOptions()
      })
      .catch(function (e) { notice($('sendNotice'), e.message, 'err') })
      .finally(function () { mentionLoading[selected.openid] = false })
  }

  // 成员列表来源提示：没有「获取群成员列表」权限时如实说明，避免把发言记录当成在群成员
  function renderMemberSource(selected) {
    var el = $('memberSource')
    if (!el) return
    var meta = selected && selected.scope === 'group' ? (state.memberSync || {})[selected.openid] : null
    if (!selected || selected.scope !== 'group') { el.textContent = '选一个群聊后可以同步本群真实成员。'; return }
    if (state.napcat && state.napcat.connected === true) {
      el.textContent = '已连接 NapCat：点「同步群成员」会只读补全昵称/QQ号/等级，不再调用官方接口。'
      return
    }
    if (meta && meta.denied) {
      el.textContent = '本应用没有「获取群成员列表」接口权限（11253），列表来自发言与入群记录；启用 NapCat 可只读补全成员。'
      return
    }
    if (meta && meta.at) {
      el.textContent = '已同步 QQ 真实群成员（' + new Date(meta.at).toLocaleString('zh-CN', { hour12: false }) + '），已退群的人已自动清理。'
      return
    }
    el.textContent = '成员列表来自发言与入群记录；新人入群/退群会自动更新，点「同步群成员」可尝试从 QQ 拉取真实成员。'
  }

  // ── 群功能开关：新群默认全关（获取信息恒开），在这里勾选开启 ──────────────
  function currentFeatureGroup() {
    var select = $('featureGroup')
    if (!select || !state || !state.groupFeatureStates) return null
    return state.groupFeatureStates.filter(function (item) { return item.groupOpenid === select.value })[0] || null
  }

  function renderGroupFeatures() {
    var select = $('featureGroup')
    var checks = $('featureChecks')
    var listEl = $('groupFeatureList')
    if (!select || !checks || !listEl) return
    var groups = (state && state.groupFeatureStates) || []
    var keep = select.value
    select.innerHTML = ''
    groups.forEach(function (item) { option(select, item.groupOpenid, item.groupName || item.groupOpenid) })
    if (keep && groups.some(function (item) { return item.groupOpenid === keep })) select.value = keep
    var current = currentFeatureGroup()

    checks.innerHTML = ''
    checks.style.flexDirection = 'row'
    checks.style.flexWrap = 'wrap'
    if (!current) {
      var empty = document.createElement('div'); empty.className = 'muted'; empty.textContent = '还没有群聊目标'
      checks.appendChild(empty)
    } else {
      Object.keys(FEATURE_LABELS).forEach(function (key) {
        var label = document.createElement('label')
        label.style.flex = '0 0 auto'
        var input = document.createElement('input')
        input.type = 'checkbox'
        input.checked = (current.enabled || []).indexOf(key) >= 0
        var span = document.createElement('span'); span.textContent = FEATURE_LABELS[key]
        label.appendChild(input); label.appendChild(span)
        checks.appendChild(label)
      })
    }

    listEl.innerHTML = ''
    if (groups.length === 0) {
      var listEmpty = document.createElement('div'); listEmpty.className = 'muted'; listEmpty.textContent = '还没有群聊目标'
      listEl.appendChild(listEmpty)
    }
    groups.forEach(function (item) {
      var div = document.createElement('div'); div.className = 'item'
      var main = document.createElement('div'); main.className = 'item-main'
      var title = document.createElement('div'); title.className = 'q'
      title.textContent = item.groupName || item.groupOpenid
      var names = (item.enabled || []).map(function (key) { return FEATURE_LABELS[key] || key })
      var desc = document.createElement('div'); desc.className = 'muted'
      desc.textContent = names.length > 0 ? '已开启：' + names.join('、') : '全部功能关闭（获取信息 / 群管理可用）'
      main.appendChild(title); main.appendChild(desc)
      if (item.pageUrl) {
        var link = document.createElement('div'); link.className = 'mono'; link.textContent = item.pageUrl
        main.appendChild(link)
      }
      var actions = document.createElement('div'); actions.className = 'item-actions'
      var create = document.createElement('button'); create.className = 'sm'
      create.textContent = item.pageUrl ? '重新创建链接' : '创建链接'
      create.onclick = function () { createFeatureLink(item.groupOpenid) }
      actions.appendChild(create)
      if (item.pageUrl) {
        var copy = document.createElement('button'); copy.className = 'sm ghost'; copy.textContent = '复制链接'
        copy.onclick = function () { copyFeatureLink(item.pageUrl) }
        actions.appendChild(copy)
      }
      div.appendChild(main); div.appendChild(actions); listEl.appendChild(div)
    })
  }

  function readFeatureChecks() {
    var keys = Object.keys(FEATURE_LABELS)
    var labels = $('featureChecks').querySelectorAll('label')
    var result = []
    for (var i = 0; i < labels.length && i < keys.length; i += 1) {
      var input = labels[i].querySelector('input')
      if (input && input.checked) result.push(keys[i])
    }
    return result
  }

  async function saveGroupFeatures(enabled) {
    var current = currentFeatureGroup()
    if (!current) { notice($('featureNotice'), '先选一个群聊', 'err'); return }
    try {
      await post('/api/groupBlock', { action: 'save', groupOpenid: current.groupOpenid, enabled: enabled })
      notice($('featureNotice'), enabled.length > 0
        ? '已开启：' + enabled.map(function (key) { return FEATURE_LABELS[key] || key }).join('、')
        : '已关闭该群全部功能（获取信息仍可用）', 'ok')
    } catch (err) { notice($('featureNotice'), err.message, 'err') }
  }

  async function createFeatureLink(groupOpenid) {
    try {
      var result = await post('/api/groupPages', {
        action: 'save', groupOpenid, say: true, joinApprove: true, memberManage: true, settings: true,
      })
      var page = ((result.state && result.state.groupPages) || []).filter(function (item) { return item.groupOpenid === groupOpenid })[0]
      if (page && page.url) {
        try { await navigator.clipboard.writeText(page.url) } catch (e) { /* 复制失败不影响创建 */ }
        notice($('featureNotice'), '已创建分群网页链接（已复制）：' + page.url, 'ok')
      } else {
        notice($('featureNotice'), '分群网页链接已创建', 'ok')
      }
    } catch (err) { notice($('featureNotice'), err.message, 'err') }
  }

  function copyFeatureLink(url) {
    if (!navigator.clipboard || !navigator.clipboard.writeText) {
      notice($('featureNotice'), '当前浏览器不支持自动复制，请手动复制：' + url, 'err')
      return
    }
    navigator.clipboard.writeText(url).then(function () {
      notice($('featureNotice'), '链接已复制：' + url, 'ok')
    }, function () {
      notice($('featureNotice'), '复制失败，请手动复制链接', 'err')
    })
  }

  function syncMembers() {
    var targets = $('target')
    var selected = state.targets.filter(function (t) { return t.id === targets.value })[0]
    if (!selected || selected.scope !== 'group') { notice($('sendNotice'), '先在会话目标里选一个群聊', 'err'); return }    $('memberSync').disabled = true
    post('/api/membersSync', { groupOpenid: selected.openid })
      .then(function (result) {
        mentionMembers = {}
        mentionLoading = {}
        notice($('sendNotice'), result && result.viaNapcat
          ? '已同步全部 ' + (result.groupsSynced || 0) + ' 个群：NapCat 共 ' + (result.totalNapcatMembers || 0) + ' 人，本群 ' + (result.napcatMembers || 0) + ' 人，本次补全 ' + (result.synced || 0) + ' 项；QQ等级正在后台补全，稍后刷新名单可见' + (result.matchedGroup === false ? '（该群未在 NapCat 中匹配到）' : '')
          : '已同步群成员：' + ((result && result.synced) || 0) + ' 人', 'ok')
        loadMemberRoster(selected.openid)
        loadState(false)
      })
      .catch(function (e) { notice($('sendNotice'), e.message, 'err') })
      .finally(function () { $('memberSync').disabled = false })
  }

  // 只清空本地成员记录，不影响群成员；成员再发言会自动重新记录
  function clearMemberRecords() {
    var targets = $('target')
    var selected = state.targets.filter(function (t) { return t.id === targets.value })[0]
    if (!selected || selected.scope !== 'group') { notice($('sendNotice'), '先在会话目标里选一个群聊', 'err'); return }
    if (!confirm('只清空该群的本地成员记录（不踢人、不影响群成员），确定？')) return
    $('memberClear').disabled = true
    post('/api/groupAdmin', { action: 'members-clear', groupOpenid: selected.openid })
      .then(function (result) {
        mentionMembers = {}
        mentionLoading = {}
        notice($('sendNotice'), '已清空本群成员记录 ' + ((result && result.cleared) || 0) + ' 条', 'ok')
        loadState(true)
      })
      .catch(function (e) { notice($('sendNotice'), e.message, 'err') })
      .finally(function () { $('memberClear').disabled = false })
  }

  async function sendText() {
    var text = $('text').value.trim(); if (!text) return
    $('sendBtn').disabled = true
    $('text').readOnly = true
    try {
      await post('/api/send', { targetId: $('target').value, text: text, mention: $('mention').value })
      $('text').value = ''; notice($('sendNotice'), '已发送。', 'ok')
    } catch (e) { notice($('sendNotice'), e.message, 'err') } finally { $('sendBtn').disabled = false; $('text').readOnly = false }
  }
  async function generate() {
    $('genBtn').disabled = true
    try {
      var data = await post('/api/generate', { targetId: $('target').value, topic: $('text').value.trim(), mention: $('mention').value })
      $('text').value = data.text || ''; notice($('sendNotice'), 'DeepSeek 写好了，可直接发。', 'ok')
    } catch (e) { notice($('sendNotice'), e.message, 'err') } finally { $('genBtn').disabled = false }
  }
  async function sendMedia() {
    if (!mediaFile) { notice($('sendNotice'), '先选本地文件', 'err'); return }
    $('mediaBtn').disabled = true
    try {
      await post('/api/media', { targetId: $('target').value, type: mediaFile.type, data: mediaFile.data, fileName: mediaFile.name, caption: $('mediaCaption').value, mention: $('mention').value })
      mediaFile = null; $('mediaHint').textContent = '未选择文件'; $('mediaCaption').value = ''
      notice($('sendNotice'), '媒体已发送。', 'ok')
    } catch (e) { notice($('sendNotice'), e.message, 'err') } finally { $('mediaBtn').disabled = false }
  }

  // 图片先压缩再上传：手机原图几 MB，走公网隧道会很慢
  function compressImage(file, maxDim, quality, maxBytes) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file)
      var img = new Image()
      img.onload = function () {
        try {
          var scale = Math.min(1, maxDim / Math.max(img.width, img.height))
          var width = Math.max(1, Math.round(img.width * scale))
          var height = Math.max(1, Math.round(img.height * scale))
          var canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          var ctx = canvas.getContext('2d')
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, width, height)
          ctx.drawImage(img, 0, 0, width, height)
          var data = canvas.toDataURL('image/jpeg', quality)
          URL.revokeObjectURL(url)
          var size = Math.floor(data.length * 3 / 4)
          if (size > maxBytes && quality > 0.5) {
            resolve(compressImage(file, Math.round(maxDim * 0.8), 0.7, maxBytes))
            return
          }
          var base = String(file.name || 'image').replace(/\.[^.]*$/, '')
          resolve({ data: data, name: base + '.jpg', size: size, width: width, height: height })
        } catch (error) {
          URL.revokeObjectURL(url)
          resolve(null)
        }
      }
      img.onerror = function () { URL.revokeObjectURL(url); resolve(null) }
      img.src = url
    })
  }

  $('mediaFile').onchange = function (event) {
    var file = event.target.files && event.target.files[0]
    if (!file) return
    var mime = file.type || ''
    var type = mime.indexOf('image/') === 0 ? 1 : mime.indexOf('video/') === 0 ? 2 : mime.indexOf('audio/') === 0 ? 3 : 4
    if (type === 1) {
      if (file.size > 20 * 1024 * 1024) { notice($('sendNotice'), '图片太大（超过 20MB）', 'err'); event.target.value = ''; return }
      $('mediaHint').textContent = '正在压缩图片…'
      compressImage(file, 1600, 0.85, 1.6 * 1024 * 1024).then(function (compressed) {
        if (!compressed) {
          notice($('sendNotice'), '这个图片格式浏览器读不了，请换 JPG / PNG', 'err')
          $('mediaHint').textContent = '未选择文件'
          event.target.value = ''
          return
        }
        if (compressed.size > 5 * 1024 * 1024) {
          notice($('sendNotice'), '压缩后仍超过 5MB', 'err')
          $('mediaHint').textContent = '未选择文件'
          event.target.value = ''
          return
        }
        mediaFile = { name: compressed.name, type: 1, data: compressed.data }
        $('mediaHint').textContent = '已选：' + file.name
          + '（压缩后 ' + (compressed.size / 1024 / 1024).toFixed(2) + 'MB，' + compressed.width + '×' + compressed.height + '）'
        event.target.value = ''
      })
      return
    }
    if (file.size > 5 * 1024 * 1024) { notice($('sendNotice'), '文件超过 5MB', 'err'); event.target.value = ''; return }
    var reader = new FileReader()
    reader.onload = function () { mediaFile = { name: file.name, type: type, data: String(reader.result || '') }; $('mediaHint').textContent = '已选：' + file.name }
    reader.readAsDataURL(file)
  }

  $('loginBtn').onclick = async function () {
    var value = $('tokenInput').value.trim(); if (!value) return
    var kind = await jumpToGroupPage(value)
    if (kind === 'group') return
    if (kind === 'expired') { showLogin('这个分群网页链接已过期，请让管理员重新生成'); return }
    token = value
    localStorage.setItem('qqf_remote_token', token); loadState(false)
  }
  $('tokenInput').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') { event.preventDefault(); $('loginBtn').click() }
  })
  $('logoutBtn').onclick = function () { localStorage.removeItem('qqf_remote_token'); token = ''; showLogin('') }
  $('refreshBtn').onclick = function () { loadState(true) }
  $('sendBtn').onclick = sendText
  $('genBtn').onclick = generate
  $('mediaBtn').onclick = sendMedia
  $('target').onchange = function () { memberRoster = []; renderMemberRoster(); render() }
  $('mentionSearch').oninput = renderMentionOptions
  $('mentionSearch').onfocus = loadMentionMembers
  $('mention').onfocus = loadMentionMembers
  $('mention').onmousedown = loadMentionMembers
  $('memberSync').onclick = syncMembers
  $('memberClear').onclick = clearMemberRecords
  $('memberRosterLoad').onclick = function () {
    var targets = $('target')
    var selected = state.targets.filter(function (t) { return t.id === targets.value })[0]
    if (!selected || selected.scope !== 'group') { notice($('sendNotice'), '先在会话目标里选一个群聊', 'err'); return }
    loadMemberRoster(selected.openid)
  }
  $('featureGroup').onchange = renderGroupFeatures
  $('starTextsSave').onclick = function () {
    post('/api/joinStarTexts', {
      needUsername: $('starNeedUser').value,
      userMissing: $('starUserMissing').value,
      needStar: $('starNeedStar').value,
    })
      .then(function () { notice($('joinStarNotice'), '已保存入群 Star 提示文案', 'ok'); loadState(true) })
      .catch(function (e) { notice($('joinStarNotice'), e.message, 'err') })
  }
  $('jvFailSave').onclick = function () {
    post('/api/joinVerifySettings', {
      failAction: $('jvFailAction').value,
      muteMinutes: Number($('jvFailMinutes').value) || 60,
    })
      .then(function (result) {
        var info = (result && result.joinVerify) || {}
        notice($('jvFailNotice'), info.failAction === 'mute'
          ? '已保存：验证失败禁言 ' + info.muteMinutes + ' 分钟'
          : '已保存：验证失败踢出本群', 'ok')
        loadState(true)
      })
      .catch(function (e) { notice($('jvFailNotice'), e.message, 'err') })
  }
  $('clSave').onclick = function () {
    var groups = []
    document.querySelectorAll('#clGroups input[data-cl-group]').forEach(function (cb) {
      if (cb.checked) groups.push(cb.dataset.clGroup)
    })
    post('/api/cleanupSettings', {
      enabled: $('clEnabled').checked,
      groups: groups,
      mode: $('clMode').value,
      time: $('clTime').value || '03:00',
      everyDays: Number($('clEveryDays').value) || 7,
      monthDay: Number($('clMonthDay').value) || 1,
      days: Number($('clDays').value) || 30,
      maxLevel: Number($('clMaxLevel').value) || 1,
    })
      .then(function () {
        notice($('clNotice'), '清理设置已保存', 'ok')
        loadState(true)
      })
      .catch(function (e) { notice($('clNotice'), e.message, 'err') })
  }
  $('onebotQrBtn').onclick = function () { loadOnebotQr(false) }
  $('onebotRefreshBtn').onclick = function () { loadOnebotQr(true) }

  // ── OneBot 扫码登录 ──────────────────────────────────────────────────
  function renderOnebotLoginStatus(info) {
    var box = $('onebotLoginStatus')
    if (!box) return
    var status = (info && info.status) || {}
    if (status.ok !== true) {
      box.textContent = '状态：无法连接 LLBot（' + (status.error || '未知') + '）'
      return
    }
    var state = info.state || {}
    var detail = info.info || {}
    var parts = []
    parts.push(state.online === true ? '已登录' : ('未登录（' + (state.phase || 'unknown') + '）'))
    if (detail.nick || detail.uin) parts.push((detail.nick || '') + ' ' + (detail.uin || ''))
    if (status.port) parts.push('网关 ' + status.host + ':' + status.port + '/' + status.instance)
    box.textContent = '状态：' + parts.join(' · ')
    // 快捷登录账号
    var listBox = $('onebotQuickList')
    if (listBox) {
      var accounts = (info.accounts && info.accounts.accounts) || []
      if (accounts.length === 0) {
        listBox.textContent = ''
      } else {
        listBox.innerHTML = '可快捷登录：' + accounts.map(function (a) {
          return '<button class="sm ghost" data-quick-uin="' + a.uin + '">' + (a.nickName || a.uin) + '</button>'
        }).join(' ')
      }
    }
  }

  function loadOnebotLogin() {
    post('/api/onebotLoginStatus', {}).then(renderOnebotLoginStatus).catch(function (e) {
      var box = $('onebotLoginStatus'); if (box) box.textContent = '状态：读取失败（' + e.message + '）'
    })
  }

  function loadOnebotQr(refresh) {
    $('onebotQrBtn').disabled = true
    $('onebotRefreshBtn').disabled = true
    post('/api/onebotQrcode', { refresh: refresh === true })
      .then(function (result) {
        var qr = result && result.qrcode
        if (!qr || !qr.dataUrl) throw new Error('没有拿到二维码')
        $('onebotQrBox').style.display = 'block'
        $('onebotQrImg').src = qr.dataUrl
        $('onebotQrHint').textContent = '请用手机 QQ 扫码，' + (qr.expireSeconds || 120) + ' 秒内有效'
        notice($('onebotLoginNotice'), '二维码已生成', 'ok')
        loadOnebotLogin()
      })
      .catch(function (e) { notice($('onebotLoginNotice'), e.message, 'err') })
      .finally(function () { $('onebotQrBtn').disabled = false; $('onebotRefreshBtn').disabled = false })
  }

  if ($('onebotQuickList')) {
    $('onebotQuickList').onclick = function (event) {
      var btn = event.target.closest('[data-quick-uin]')
      if (!btn) return
      post('/api/onebotQuickLogin', { uin: btn.getAttribute('data-quick-uin') })
        .then(function () { notice($('onebotLoginNotice'), '已发起快捷登录，稍等几秒刷新状态', 'ok'); setTimeout(loadOnebotLogin, 3000) })
        .catch(function (e) { notice($('onebotLoginNotice'), e.message, 'err') })
    }
  }

  loadOnebotLogin()

  $('permCheckBtn').onclick = function () {
    var target = (state.targets || []).filter(function (t) { return t.scope === 'group' })[0]
    if (!target) { notice($('permCheckNotice'), '先添加一个群聊目标', 'err'); return }
    var groupOpenid = ($('featureGroup') && $('featureGroup').value) || target.openid
    $('permCheckBtn').disabled = true
    $('permCheckResult').textContent = '检测中…'
    post('/api/permissionCheck', { groupOpenid: groupOpenid })
      .then(function (result) {
        var info = (result && (result.result || result)) || {}
        $('permCheckResult').textContent = info.text || '（没有返回内容）'
        notice($('permCheckNotice'), info.ok ? '权限正常' : '发现问题，见下方清单', info.ok ? 'ok' : 'err')
      })
      .catch(function (e) { notice($('permCheckNotice'), e.message, 'err'); $('permCheckResult').textContent = '' })
      .finally(function () { $('permCheckBtn').disabled = false })
  }

  $('joinDetectSave').onclick = function () {    post('/api/joinDetect', { source: $('joinDetectSource').value })
      .then(function (result) {
        notice($('joinDetectNotice'), '已保存：' + (result && result.source === 'onebot' ? 'OneBot 事件' : '官方机器人事件'), 'ok')
        loadState(true)
      })
      .catch(function (e) { notice($('joinDetectNotice'), e.message, 'err') })
  }

  $('napcatSyncBtn').onclick = function () {    $('napcatSyncBtn').disabled = true
    post('/api/napcatSync', {})
      .then(function (result) {
        var unmatched = (result && result.unmatched) || []
        notice($('napcatNotice'), '已补全 ' + ((result && result.updated) || 0) + ' 个成员昵称'
          + (unmatched.length > 0 ? '（' + unmatched.length + ' 个群未匹配）' : ''), 'ok')
        loadState(true)
      })
      .catch(function (e) { notice($('napcatNotice'), e.message, 'err') })
      .finally(function () { $('napcatSyncBtn').disabled = false })
  }
  $('featureSave').onclick = function () { saveGroupFeatures(readFeatureChecks()) }
  $('featureAllOff').onclick = function () { saveGroupFeatures([]) }

  $('autoSave').onclick = function () {
    post('/api/auto', { enabled: $('autoEnabled').checked, targetId: $('autoTarget').value, intervalMinutes: Number($('autoInterval').value), topics: $('autoTopics').value })
      .then(function () { notice($('autoNotice'), '已保存', 'ok') }).catch(function (e) { notice($('autoNotice'), e.message, 'err') })
  }
  $('autoNow').onclick = function () {
    $('autoNow').disabled = true
    post('/api/auto', { run: true }).then(function (d) { notice($('autoNotice'), d.text ? '已发：' + d.text : '已触发', 'ok') })
      .catch(function (e) { notice($('autoNotice'), e.message, 'err') })
      .then(function () { $('autoNow').disabled = false })
  }
  $('qaAdd').onclick = function () {
    post('/api/qa', { action: 'add', question: $('qaQuestion').value, answer: $('qaAnswer').value, keywords: $('qaKeywords').value })
      .then(function () { $('qaQuestion').value = ''; $('qaAnswer').value = ''; $('qaKeywords').value = ''; notice($('qaNotice'), '已添加', 'ok') })
      .catch(function (e) { notice($('qaNotice'), e.message, 'err') })
  }
  $('qaRefresh').onclick = function () { loadState(true) }
  $('qaTriggerSave').onclick = function () {
    post('/api/qa', { action: 'trigger-mode', mode: $('qaTriggerMode').value })
      .then(function (result) {
        notice($('qaTriggerNotice'), '已保存：' + ({ keyword: '只认关键词', at: '只认 @机器人', both: '两者都认' }[$('qaTriggerMode').value] || ''), 'ok')
        loadState(true)
      })
      .catch(function (e) { notice($('qaTriggerNotice'), e.message, 'err') })
  }
  $('joinsRefresh').onclick = function () {
    post('/api/group-admin', { action: 'list', groupOpenid: (state.targets.filter(function (t) { return t.scope === 'group' })[0] || {}).openid || '' })
      .then(function () { notice($('modNotice'), '已刷新', 'ok') }).catch(function (e) { notice($('modNotice'), e.message, 'err') })
  }
  $('muteBtn').onclick = function () { memberAction('mute') }
  $('unmuteBtn').onclick = function () { memberAction('unmute') }
  $('kickBtn').onclick = function () { memberAction('kick') }
  function memberAction(action) {
    var group = (state.targets.filter(function (t) { return t.scope === 'group' })[0] || {}).openid
    post('/api/group-admin', { action: action, groupOpenid: group, memberOpenid: $('memberOpenid').value.trim(), minutes: Number($('muteMinutes').value) })
      .then(function () { notice($('memberNotice'), '已执行', 'ok') }).catch(function (e) { notice($('memberNotice'), e.message, 'err') })
  }
  $('modSave').onclick = function () {
    post('/api/moderation', {
      action: 'save',
      enabled: $('modEnabled').checked,
      words: $('modWords').value,
      groups: $('modGroups').value,
      contentAi: $('modContentAi').checked,
      muteMinutes: Number($('modMute').value),
      muteAfter: Number($('modMuteAfter').value),
      kickAfter: Number($('modKickAfter').value),
    })
      .then(function () { notice($('modNotice'), '已保存', 'ok') }).catch(function (e) { notice($('modNotice'), e.message, 'err') })
  }
  $('strikesReset').onclick = function () {
    post('/api/moderation', { action: 'reset' }).then(function () { notice($('modNotice'), '已重置', 'ok') }).catch(function (e) { notice($('modNotice'), e.message, 'err') })
  }
  $('chatSave').onclick = function () {
    post('/api/channel', { enabled: $('chatEnabled').checked, confirm: true, persona: $('chatPersona').value, agentPersona: $('chatAgentPersona').value, useQa: $('chatUseQa').checked })
      .then(function () { notice($('chatNotice'), '已保存', 'ok') }).catch(function (e) { notice($('chatNotice'), e.message, 'err') })
  }
  $('welcomeSave').onclick = function () {
    post('/api/welcome', { enabled: $('welcomeEnabled').checked, text: $('welcomeText').value, groups: $('welcomeGroups').value, joinNoticeEnabled: $('joinNoticeEnabled').checked, joinNoticeAvatar: $('joinNoticeAvatar').checked })
      .then(function () { notice($('welcomeNotice'), '已保存', 'ok') }).catch(function (e) { notice($('welcomeNotice'), e.message, 'err') })
  }
  $('blockAdd').onclick = function () {
    post('/api/blocklist', { action: 'add', groupOpenid: $('blockGroup').value, memberOpenid: $('blockMember').value.trim(), name: $('blockName').value.trim() })
      .then(function () { $('blockMember').value = ''; $('blockName').value = ''; notice($('blockNotice'), '已屏蔽', 'ok') })
      .catch(function (e) { notice($('blockNotice'), e.message, 'err') })
  }

  $('mentionAdd').onclick = function () {
    post('/api/blocklist', { action: 'add-mention', groupOpenid: $('blockGroup').value, memberOpenid: $('mentionMember').value.trim(), name: $('mentionName').value.trim() })
      .then(function () { $('mentionMember').value = ''; $('mentionName').value = ''; notice($('mentionNotice'), '已屏蔽 @', 'ok') })
      .catch(function (e) { notice($('mentionNotice'), e.message, 'err') })
  }

  $('targetAdd').onclick = function () {
    post('/api/targets', { action: 'add', scope: $('targetScope').value, openid: $('targetOpenid').value.trim(), name: $('targetName').value.trim() })
      .then(function () { $('targetOpenid').value = ''; $('targetName').value = ''; notice($('targetNotice'), '已添加', 'ok') })
      .catch(function (e) { notice($('targetNotice'), e.message, 'err') })
  }
  $('boardAdd').onclick = function () {
    post('/api/boards', { action: 'add', name: $('boardName').value.trim(), targetIds: boardPick.slice(0, 3) })
      .then(function () { $('boardName').value = ''; boardPick = []; notice($('boardNotice'), '已添加', 'ok') })
      .catch(function (e) { notice($('boardNotice'), e.message, 'err') })
  }

  $('paPublish').onclick = function () {
    var text = $('paText').value.trim()
    if (!text) { notice($('paNotice'), '公告内容不能为空', 'err'); return }
    post('/api/pageAnnouncements', { action: 'add', text: text, mode: $('paMode').value, groups: paPick.slice() })
      .then(function () { $('paText').value = ''; paPick = []; notice($('paNotice'), '已发布到分群网页', 'ok') })
      .catch(function (e) { notice($('paNotice'), e.message, 'err') })
  }

  document.querySelectorAll('.tab').forEach(function (btn) {
    btn.onclick = function () {
      document.querySelectorAll('.tab').forEach(function (b) { b.classList.toggle('on', b === btn) })
      ;['send', 'auto', 'qa', 'manage', 'settings'].forEach(function (name) {
        $('pane-' + name).classList.toggle('hidden', name !== btn.dataset.tab)
      })
    }
  })

  ;(async function boot() {
    var queryToken = new URLSearchParams(location.search).get('token')
    if (queryToken) token = queryToken
    if (!token) { showLogin(''); return }
    var kind = await jumpToGroupPage(token)
    if (kind === 'group') return
    if (kind === 'expired') { showLogin('这个分群网页链接已过期，请让管理员重新生成'); return }
    localStorage.setItem('qqf_remote_token', token)
    loadState(false)
  })()
})()
</script>
</body>
</html>`
