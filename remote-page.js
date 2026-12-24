/**
 * 远程控制台页面（主网页，手机/外网）。所有请求都带 Bearer token。
 *
 * 这里是「主网页」：功能必须和 DSH 面板完全一致——面板有的卡片，这里都要有。
 * 分群网页（group-page.js）是另一套精简界面，保持原样不动。
 *
 * 只使用浏览器原生 API，不依赖任何构建工具。
 */
export const REMOTE_PAGE = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>QQ机器人控制台</title>
<link rel="icon" href="data:,">
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.5 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
    background: #101319; color: #e8ecf4; padding: 14px 12px 50px; }
  .wrap { max-width: 760px; margin: 0 auto; display: flex; flex-direction: column; gap: 12px; }
  h1 { font-size: 18px; margin: 0; }
  h2 { font-size: 14px; margin: 0; }
  .sub { color: #8a93a6; font-size: 12px; margin: 4px 0 0; }
  .card { background: #171c25; border: 1px solid #262d3a; border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 9px; }
  .card-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .card-head strong { font-size: 14px; }
  label { font-size: 12px; color: #9aa4b8; display: flex; flex-direction: column; gap: 5px; }
  label.inline { flex-direction: row; align-items: center; gap: 7px; color: #cdd6e6; font-size: 13px; }
  label.inline input { width: auto; flex: 0 0 auto; }
  input, select, textarea, button { font: inherit; }
  input, select, textarea { width: 100%; background: #0f131a; color: #e8ecf4; border: 1px solid #2c3544; border-radius: 9px; padding: 8px 9px; outline: none; }
  textarea { min-height: 70px; resize: vertical; }
  input[type=checkbox] { width: auto; }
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
  .badge.off { color: #fca5a5; border-color: #7f2d2d; }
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
  .list { display: flex; flex-direction: column; gap: 7px; max-height: 340px; overflow: auto; }
  .item { border: 1px solid #262d3a; border-radius: 9px; padding: 8px 9px; display: flex; gap: 7px; align-items: flex-start; }
  .item-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .item-actions { flex: 0 0 auto; display: flex; gap: 5px; flex-wrap: wrap; }
  .q { font-size: 13px; color: #dfe6f3; }
  .a { font-size: 13px; color: #a9b6cc; white-space: pre-wrap; word-break: break-word; }
  .empty { color: #8a93a6; font-size: 12px; margin: 2px 0; }
  .split { height: 1px; background: #262d3a; margin: 2px 0; }
  .checks { display: flex; gap: 6px 14px; flex-wrap: wrap; }
  .checks label { flex-direction: row; align-items: center; gap: 6px; color: #cdd6e6; font-size: 13px; }
  pre { white-space: pre-wrap; word-break: break-word; margin: 0; }
</style>
</head>
<body>
<div class="wrap">
  <div>
    <h1>QQ机器人控制台</h1>
    <p class="sub">面板里的全部功能都在这里 · 手机可用</p>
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
      <div class="row" id="overviewBadges"></div>
      <div class="notice hidden" id="globalNotice"></div>
    </div>

    <div class="tabs" id="tabs">
      <button class="tab on" data-tab="overview">概览</button>
      <button class="tab" data-tab="send">发送</button>
      <button class="tab" data-tab="auto">自动</button>
      <button class="tab" data-tab="manage">群管理</button>
      <button class="tab" data-tab="features">群功能</button>
      <button class="tab" data-tab="settings">设置</button>
      <button class="tab" data-tab="logs">记录</button>
    </div>

    <!-- ───────────── 概览 ───────────── -->
    <div class="pane" id="pane-overview">
      <div class="card">
        <div class="card-head"><strong>运行状态</strong></div>
        <div class="list" id="overviewList"></div>
      </div>
      <div class="card">
        <div class="card-head"><strong>今日主动消息额度</strong></div>
        <div class="muted" id="limitHint"></div>
        <div class="list" id="usageList"></div>
      </div>
      <div class="card">
        <div class="card-head"><strong>启动校验</strong></div>
        <div class="muted" id="startupCheck"></div>
      </div>
    </div>

    <!-- ───────────── 发送 ───────────── -->
    <div class="pane hidden" id="pane-send">
      <div class="card">
        <div class="card-head"><strong>发一条（自由发言）</strong></div>
        <label>发送目标<select id="target"></select></label>
        <label>@ 群成员（仅单选群聊时有效）<select id="mention"><option value="">不 @ 成员</option></select></label>
        <div class="row">
          <input id="mentionSearch" placeholder="搜索成员名字 / QQ号 / 尾号…">
          <button class="ghost sm" id="memberSync">同步群成员</button>
        </div>
        <div class="row">
          <button class="ghost sm" id="memberClear">清空成员记录</button>
          <button class="ghost sm" id="memberRosterLoad">加载 OneBot 名单</button>
        </div>
        <p class="muted" id="memberSource"></p>
        <div id="memberRoster"></div>
        <textarea id="text" placeholder="想让它说什么？"></textarea>
        <div class="row">
          <button id="sendBtn">发送到 QQ</button>
          <button class="ghost" id="genBtn">让 DeepSeek 写一句</button>
        </div>
        <div class="notice hidden" id="sendNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>发送媒体</strong></div>
        <label>图片 / 表情包 / 视频 / 语音 / 文件（≤5MB）
          <input id="mediaFile" type="file" accept="image/*,video/*,audio/*,*/*">
        </label>
        <div class="muted" id="mediaHint">未选择文件</div>
        <label>说明文字（可选，会单独发一条）<input id="mediaCaption"></label>
        <button id="mediaBtn">发送媒体</button>
        <div class="notice hidden" id="mediaNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>最近发送</strong></div>
        <div class="list" id="log"></div>
      </div>
    </div>

    <!-- ───────────── 自动 ───────────── -->
    <div class="pane hidden" id="pane-auto">
      <div class="card">
        <div class="card-head"><strong>自动发言</strong></div>
        <label class="inline"><input type="checkbox" id="autoEnabled"> <span>启用自动发言</span></label>
        <label>目标（可选板块）<select id="autoTarget"></select></label>
        <label>间隔（分钟）<input id="autoInterval" type="number" min="1" max="1440"></label>
        <label>话题（可选）<textarea id="autoTopics" placeholder="想让它围绕什么聊"></textarea></label>
        <div class="row">
          <button id="autoSave">保存自动发言</button>
          <button class="ghost" id="autoNow">现在就来一句</button>
        </div>
        <div class="muted" id="autoHint"></div>
        <div class="notice hidden" id="autoNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>问答库触发方式</strong></div>
        <div class="muted">决定群里的消息什么时候会用问答库回答。</div>
        <div class="row">
          <select id="qaTriggerMode">
            <option value="keyword">只认关键词（必须整句命中问题或关键词）</option>
            <option value="at">只认 @机器人 时的提问</option>
            <option value="both">两者都认（@机器人宽松匹配，未 @ 只认关键词）</option>
          </select>
          <button id="qaTriggerSave">保存</button>
        </div>
        <div class="notice hidden" id="qaTriggerNotice"></div>
      </div>

      <div class="card">
        <div class="card-head">
          <strong>问答库</strong>
          <span class="muted" id="qaStats"></span>
        </div>
        <div class="list" id="qaList"></div>
        <div class="row" style="margin-top:6px">
          <button class="sm ghost" id="qaRefresh">刷新</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><strong>新增 / 编辑问答</strong></div>
        <label>问题<input id="qaQuestion" placeholder="群友会怎么问"></label>
        <label>答案<textarea id="qaAnswer" placeholder="命中后直接回复的内容"></textarea></label>
        <label>关键词（可选，逗号分隔）<input id="qaKeywords"></label>
        <div class="row">
          <button id="qaAdd">保存问答</button>
          <button class="ghost" id="qaCancelEdit">新建</button>
        </div>
        <div class="muted" id="qaEditHint"></div>
        <div class="notice hidden" id="qaNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>问答查找测试</strong></div>
        <div class="row">
          <input id="qaLookup" placeholder="输入一句群友可能说的话">
          <button id="qaLookupBtn">查库</button>
        </div>
        <div class="muted" id="qaLookupResult"></div>
      </div>
    </div>

    <!-- ───────────── 群管理 ───────────── -->
    <div class="pane hidden" id="pane-manage">
      <div class="card">
        <div class="card-head"><strong>入群申请</strong></div>
        <div class="row">
          <label>操作人<input id="operatorName" value="管理员"></label>
          <button class="sm ghost" id="joinsRefresh">刷新入群申请</button>
        </div>
        <div class="list" id="joinList"></div>
        <div class="notice hidden" id="joinNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>群成员操作</strong></div>
        <label>群聊<select id="memberGroup"></select></label>
        <label>成员 openid<input id="memberOpenid" placeholder="member_openid"></label>
        <div class="row">
          <label>禁言分钟<input id="muteMinutes" type="number" min="1" max="43200" value="10"></label>
          <button id="muteBtn">禁言</button>
          <button class="ghost" id="unmuteBtn">解禁</button>
          <button class="danger" id="kickBtn">踢出</button>
        </div>
        <div class="notice hidden" id="memberNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>入群欢迎 / 申请通知</strong></div>
        <label class="inline"><input type="checkbox" id="welcomeEnabled"> <span>启用入群欢迎</span></label>
        <label>欢迎语<input id="welcomeText"></label>
        <label>欢迎生效群（每行一个，留空全部）<textarea id="welcomeGroups"></textarea></label>
        <label class="inline"><input type="checkbox" id="joinNoticeEnabled"> <span>发送入群申请通知</span></label>
        <label class="inline"><input type="checkbox" id="joinNoticeAvatar"> <span>通知带申请头像</span></label>
        <button id="welcomeSave">保存全局默认</button>
        <div class="notice hidden" id="welcomeNotice"></div>
        <div class="split"></div>
        <div class="muted">每个群单独设置（不单独设置的群沿用上面的全局默认）</div>
        <div class="list" id="welcomeGroupsList"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>入群问答自动通过</strong></div>
        <div class="muted">申请里填的答案与这里的答案一致就直接同意，不用人工审批；比较时忽略空格、大小写、全角半角。</div>
        <div class="list" id="joinAnswerList"></div>
        <div class="notice hidden" id="joinAnswerNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>按 QQ 等级自动同意入群</strong></div>
        <div class="muted">申请人 QQ 资料卡等级 ≥ 设置值才自动同意（每群独立）；QQ 等级由 OneBot 同步。</div>
        <div class="list" id="joinLevelList"></div>
        <div class="notice hidden" id="joinLevelNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>GitHub star 入群审核（每群独立）</strong></div>
        <div class="muted">开启后：申请里的 GitHub username 必须真实存在、且已给本群项目点 star，才自动同意。分群网页修改需要申请。</div>
        <div class="list" id="joinStarList"></div>
        <div class="split"></div>
        <div class="muted">入群提示文案：{user}=GitHub用户名，{repo}=项目链接，{group}=群名</div>
        <input id="starNeedUser" placeholder="没填 GitHub username 时的提示">
        <input id="starUserMissing" placeholder="GitHub 上找不到用户时的提示">
        <input id="starNeedStar" placeholder="没给项目点 star 时的提示">
        <div class="row"><button id="starTextsSave">保存提示文案</button></div>
        <div class="notice hidden" id="joinStarNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>名单链接自动同意入群（每群独立）</strong></div>
        <div class="muted">填一个名单链接（里面放 QQ 号，随时更新）。申请人 QQ 号在名单里就自动同意入群；不在名单里按下面的「名单外」设置处理。开了多个审核（名单 / 问答 / 等级 / star）时，必须全部通过才会自动同意。每个群的链接分开配，不会混。</div>
        <div class="list" id="joinWhitelistList"></div>
        <div class="split"></div>
        <div class="row">
          <label>后台刷新间隔（分钟）<input id="wlInterval" type="number" min="1" max="1440"></label>
          <button id="wlIntervalSave">保存刷新间隔</button>
        </div>
        <div class="muted" id="wlStatus"></div>
        <div class="notice hidden" id="joinWhitelistNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>违禁词与处罚</strong></div>
        <label class="inline"><input type="checkbox" id="modEnabled"> <span>启用违禁词检测</span></label>
        <label class="inline"><input type="checkbox" id="modContentAi"> <span>违规内容用模型辅助判断</span></label>
        <label>违禁词（每行一个）<textarea id="modWords"></textarea></label>
        <div class="muted">生效群（不选 = 全部群）</div>
        <div class="checks" id="modGroups"></div>
        <div class="row">
          <label>违规几次后禁言（0=不）<input id="modMuteAfter" type="number" min="0" max="100"></label>
          <label>禁言时长（分钟）<input id="modMute" type="number" min="1" max="43200"></label>
          <label>违规几次后踢出（0=不）<input id="modKickAfter" type="number" min="0" max="100"></label>
        </div>
        <div class="muted">踢出次数必须大于禁言次数。处罚次数与「自动撤回链接 / 脏话 / 违规内容」共用。</div>
        <button id="modSave">保存违禁词设置</button>
        <div class="notice hidden" id="modNotice"></div>
        <div class="split"></div>
        <div class="muted">违规次数</div>
        <div class="list" id="strikeList"></div>
        <button class="sm ghost" id="strikesReset">全部重置</button>
      </div>

      <div class="card">
        <div class="card-head"><strong>屏蔽成员 / 屏蔽 @</strong></div>
        <label>群聊<select id="blockGroup"></select></label>
        <div class="row">
          <input id="blockMember" placeholder="member_openid">
          <input id="blockName" placeholder="备注（可选）">
          <button id="blockAdd">屏蔽成员</button>
        </div>
        <div class="list" id="blockList"></div>
        <div class="notice hidden" id="blockNotice"></div>
        <div class="split"></div>
        <div class="muted">屏蔽 @ 某人（消息里 @ 到他就整条忽略）</div>
        <div class="row">
          <input id="mentionMember" placeholder="member_openid">
          <input id="mentionName" placeholder="备注（可选）">
          <button id="mentionAdd">屏蔽 @</button>
        </div>
        <div class="list" id="mentionList"></div>
        <div class="notice hidden" id="mentionNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>主人与代管</strong></div>
        <label>主人 openid<input id="ownerOpenid" placeholder="主人 member_openid"></label>
        <button id="ownerSave">保存主人</button>
        <div class="split"></div>
        <label>群聊<select id="gmGroup"></select></label>
        <div class="row">
          <input id="gmMember" placeholder="代管 member_openid">
          <input id="gmName" placeholder="备注名">
          <button id="gmAdd">添加代管</button>
        </div>
        <div class="list" id="gmList"></div>
        <div class="notice hidden" id="ownerNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>入群人机验证</strong></div>
        <label class="inline"><input type="checkbox" id="jvEnabled"> <span>启用入群人机验证</span></label>
        <div class="muted">生效群（不选 = 全部群）</div>
        <div class="checks" id="jvGroups"></div>
        <div class="row">
          <select id="jvMethod">
            <option value="code">验证方式：发送数字（原方式）</option>
            <option value="button">验证方式：点击按钮（点一下自动发送数字）</option>
          </select>
        </div>
        <div class="row">
          <select id="jvMuteOnJoin">
            <option value="none">新人入群后：不禁言（原方式）</option>
            <option value="mute30d">新人入群后：直接禁言 30 天（验证通过自动解禁）</option>
          </select>
        </div>
        <div class="muted" id="jvMethodHint"></div>
        <div class="row">
          <select id="jvFailAction">
            <option value="kick">1. 验证失败踢出本群</option>
            <option value="mute">2. 验证失败禁言</option>
          </select>
          <label>禁言分钟<input id="jvFailMinutes" type="number" min="1" max="43200"></label>
        </div>
        <div class="row">
          <label class="inline"><input type="checkbox" id="jvSecondEnabled"> <span>启用「人机二次验证」</span></label>
        </div>
        <div class="muted">人机二次验证生效群（不选 = 全部群；第一次验证超时后，成员再点旧验证按钮会 @ 他重新发验证码，第二次验证失败直接踢出本群）</div>
        <div class="checks" id="jvSecondGroups"></div>
        <div class="row">
          <button id="jvFailSave">保存验证设置</button>
          <button class="ghost" id="jvCancel">取消全部待验证</button>
        </div>
        <div class="notice hidden" id="jvNotice"></div>
        <div class="split"></div>
        <div class="muted">正在人机验证的新成员（跳过本次 = 直接放行，不踢人）</div>
        <div class="list" id="verifyList"></div>
        <div class="notice hidden" id="verifyNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>沉默低等级成员清理</strong></div>
        <div class="muted">清理长时间未发言、且 QQ 群等级 ≤ 阈值的成员；等级优先用 OneBot 同步到的真实等级。</div>
        <label class="inline"><input type="checkbox" id="clEnabled"> <span>启用清理</span></label>
        <div class="muted">生效群（不选 = 全部群）</div>
        <div class="checks" id="clGroups"></div>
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
        <div class="row"><button class="ghost sm" id="clRun">立即检查一次</button></div>
        <div class="notice hidden" id="clNotice"></div>
        <div class="muted" id="clLast"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>入群检测来源</strong></div>
        <div class="muted">新成员入群、退群事件从哪边识别：官方机器人事件，或 OneBot 事件。选了哪边就只用哪边。</div>
        <div class="row">
          <select id="joinDetectSource">
            <option value="official">官方机器人事件</option>
            <option value="onebot">OneBot 事件</option>
          </select>
          <button id="joinDetectSave">保存</button>
        </div>
        <div class="notice hidden" id="joinDetectNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>权限完整性自检</strong></div>
        <div class="muted">逐项探测本群需要的能力（读群信息、成员资料、成员列表、禁言、入群申请、OneBot 连接），并告诉你缺什么权限。</div>
        <label>检测群聊<select id="permCheckGroup"></select></label>
        <button id="permCheckBtn">测试本群权限</button>
        <pre id="permCheckResult" class="muted"></pre>
        <div class="notice hidden" id="permCheckNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>群信息速查</strong></div>
        <div class="row">
          <select id="infoGroup"></select>
          <button id="infoBtn">获取群信息</button>
        </div>
        <pre id="infoResult" class="muted"></pre>
        <div class="notice hidden" id="infoNotice"></div>
      </div>
    </div>

    <!-- ───────────── 群功能 ───────────── -->
    <div class="pane hidden" id="pane-features">
      <div class="card">
        <div class="card-head"><strong>群功能开关</strong></div>
        <div class="muted">新进群默认全部功能关闭；「获取信息」「群管理」始终开启、不可关闭。这里保存即生效。</div>
        <label>选择群聊<select id="featureGroup"></select></label>
        <div class="checks" id="featureChecks"></div>
        <div class="row">
          <button id="featureSave">保存该群功能</button>
          <button class="sm danger" id="featureAllOff">关闭全部功能</button>
        </div>
        <div class="notice hidden" id="featureNotice"></div>
        <div class="split"></div>
        <div class="muted">各群已开启功能 / 分群网页链接</div>
        <div class="list" id="groupFeatureList"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>分群网页与权限</strong></div>
        <div class="muted">分群网页只操作一个群；口令 6 位字母数字，和主网页口令不能重复。</div>
        <label>群聊<select id="gpGroup"></select></label>
        <div class="row">
          <input id="gpToken" placeholder="自定义口令（留空自动生成，6 位）" maxlength="6">
          <input id="gpExpires" type="date">
        </div>
        <div class="checks">
          <label><input type="checkbox" id="gpSay" checked> 发言</label>
          <label><input type="checkbox" id="gpJoinApprove" checked> 入群审批</label>
          <label><input type="checkbox" id="gpMemberManage" checked> 成员管理</label>
          <label><input type="checkbox" id="gpSettings" checked> 群设置</label>
        </div>
        <div class="row">
          <button id="gpSave">创建 / 更新链接</button>
          <button class="ghost" id="gpCopy">复制链接</button>
          <button class="sm danger" id="gpRemove">删除</button>
        </div>
        <div class="mono" id="gpUrl"></div>
        <div class="notice hidden" id="gpNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>分群网页申请</strong></div>
        <div class="muted">分群网页改「功能开关 / 人机验证 / 沉默清理 / 今日运势」会先提交申请，这里同意后才生效。</div>
        <div class="list" id="groupRequestsList"></div>
        <div class="muted" style="margin-top:6px">最近申请记录</div>
        <div class="list" id="groupRequestHistory"></div>
        <div class="notice hidden" id="requestNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>群板块（一次发多个群）</strong></div>
        <input id="boardName" placeholder="板块名">
        <div class="checks" id="boardGroups"></div>
        <button id="boardAdd">添加板块</button>
        <div class="list" id="boardList"></div>
        <div class="notice hidden" id="boardNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>分群网页公告</strong></div>
        <label>公告内容<textarea id="paText" placeholder="只显示在分群网页顶部，不会发到 QQ 群"></textarea></label>
        <label>显示方式
          <select id="paMode">
            <option value="once">仅显示一次（点「知道了」下次不显示）</option>
            <option value="always">每次都显示</option>
          </select>
        </label>
        <div class="muted">不选群 = 所有分群网页都显示</div>
        <div class="checks" id="paGroups"></div>
        <button id="paPublish">发布公告</button>
        <div class="notice hidden" id="paNotice"></div>
        <div class="list" id="paList"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>定时群公告（@所有人）</strong></div>
        <div class="muted">@全体成员要求机器人是群管理员，每个群每天只能发 1 次；时间按本机时区，日期留空表示每天。</div>
        <input id="annName" placeholder="公告名称（可选）">
        <div class="checks" id="annGroups"></div>
        <div class="row">
          <input id="annDate" type="date">
          <input id="annTime" type="time" value="09:00">
        </div>
        <textarea id="annText" placeholder="要发的公告内容"></textarea>
        <label>图片（可选，≤5MB）<input id="annImage" type="file" accept="image/*"></label>
        <div class="row">
          <button id="annSave">保存公告</button>
          <button class="ghost" id="annCancel">新建</button>
        </div>
        <div class="muted" id="annEditHint"></div>
        <div class="notice hidden" id="annNotice"></div>
        <div class="list" id="annList"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>今日运势</strong></div>
        <label class="inline"><input type="checkbox" id="fortuneEnabled"> <span>启用今日运势</span></label>
        <div class="muted">生效群（不选 = 全部群）</div>
        <div class="checks" id="fortuneGroups"></div>
        <button id="fortuneSave">保存运势设置</button>
        <div class="notice hidden" id="fortuneNotice"></div>
        <div class="split"></div>
        <div class="muted">最近记录（最多 10 条）</div>
        <div class="list" id="fortuneList"></div>
      </div>
    </div>

    <!-- ───────────── 设置 ───────────── -->
    <div class="pane hidden" id="pane-settings">
      <div class="card">
        <div class="card-head"><strong>连接与模型</strong></div>
        <div class="row">
          <label>AppID<input id="cfgAppId" placeholder="例如 102757755"></label>
          <label>AppSecret<input id="cfgAppSecret" type="password" placeholder="留空表示不修改"></label>
        </div>
        <div class="row">
          <label>Provider<input id="cfgProvider" placeholder="deepseek-account"></label>
          <label>Model<input id="cfgModel" placeholder="deepseek-flash"></label>
        </div>
        <label>机器人人设（system prompt）<textarea id="cfgPersona"></textarea></label>
        <div class="row">
          <label>每个会话每日上限（0=不限）<input id="cfgDailyLimit" type="number" min="0" max="200"></label>
          <label>静默开始<input id="cfgQuietStart" type="time"></label>
          <label>静默结束<input id="cfgQuietEnd" type="time"></label>
        </div>
        <div class="row">
          <button id="cfgSave">保存设置</button>
          <button class="danger sm" id="resetAccountBtn">切换账号后清理旧数据</button>
        </div>
        <div class="muted" id="cfgHint"></div>
        <div class="notice hidden" id="cfgNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>QQ AI 对话（自带通道）</strong></div>
        <div class="muted">开启后由本插件直接连 QQ 网关：私聊和群里 @ 机器人的消息，先查问答库，再用 DeepSeek 回复。启用前必须先停用官方 QQ 机器人插件。</div>
        <div class="row">
          <span class="badge" id="chatBadge">未启用</span>
          <span class="muted" id="chatStats"></span>
        </div>
        <label>对话人设（提问时）<textarea id="chatPersona"></textarea></label>
        <label>闲聊智能体人设（非提问时）<textarea id="chatAgentPersona"></textarea></label>
        <label class="inline"><input type="checkbox" id="chatUseQa"> <span>优先使用问答库（命中即用库答案，未命中走 DeepSeek）</span></label>
        <div class="row">
          <button id="chatToggle">启用通道</button>
          <button class="ghost" id="chatSave">保存设置</button>
        </div>
        <div class="notice hidden" id="chatNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>远程发言网页</strong></div>
        <label class="inline"><input type="checkbox" id="remoteEnabled"> <span>启用远程网页</span></label>
        <div class="muted">🔒 下面的端口、token、公网地址是固定链接，创建后不会再变，也不允许修改或重新生成——否则所有书签和发给群友的链接都会失效。</div>
        <div class="row">
          <label>端口<input id="remotePort" type="text" readonly></label>
          <label>访问 token（6 位）<input id="remoteToken" type="text" readonly></label>
        </div>
        <label>固定公网地址（永久不变）<input id="remotePublicUrl" type="text" readonly></label>
        <div class="row">
          <button id="remoteSave">启用 / 停止远程网页</button>
        </div>
        <div class="muted" id="remoteStatus"></div>
        <div class="list" id="remoteUrls"></div>
        <div class="notice hidden" id="remoteNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>OneBot 成员同步（只读）</strong></div>
        <div class="muted">用电脑版 QQ 扫码登录 OneBot 后，只读取群成员昵称补全成员名单，不回复任何消息。</div>
        <label class="inline"><input type="checkbox" id="napcatEnabled"> <span>启用 OneBot 同步</span></label>
        <label>WebSocket 地址<input id="napcatWsUrl" placeholder="ws://127.0.0.1:3001"></label>
        <div class="row">
          <button id="napcatSave">保存</button>
          <button class="ghost" id="napcatSyncBtn">同步成员昵称</button>
          <button class="ghost" id="napcatRecoverBtn">重新检查 / 恢复</button>
        </div>
        <div class="muted" id="napcatStatus"></div>
        <div class="notice hidden" id="napcatNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>OneBot 扫码登录</strong></div>
        <div class="muted" id="onebotLoginStatus">状态：加载中…</div>
        <div id="onebotQrBox" style="display:none">
          <img id="onebotQrImg" alt="登录二维码" style="width:200px;height:200px;background:#fff;border-radius:8px">
          <div class="muted" id="onebotQrHint"></div>
        </div>
        <div class="row">
          <button id="onebotQrBtn">获取登录二维码</button>
          <button class="ghost" id="onebotRefreshBtn">刷新二维码</button>
        </div>
        <div class="muted" id="onebotQuickList"></div>
        <div class="notice hidden" id="onebotLoginNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>云端同步（WebDAV）</strong></div>
        <label class="inline"><input type="checkbox" id="cloudEnabled"> <span>启用云端同步</span></label>
        <label class="inline"><input type="checkbox" id="cloudAuto"> <span>改动后自动上传</span></label>
        <label>WebDAV 地址（文件夹）<input id="cloudUrl" placeholder="https://dav.jianguoyun.com/dav/qq-free"></label>
        <div class="row">
          <input id="cloudUser" placeholder="WebDAV 账号">
          <input id="cloudPass" type="password" placeholder="WebDAV 密码">
        </div>
        <div class="row">
          <button id="cloudSave">保存</button>
          <button class="ghost" id="cloudTest">测试连接</button>
          <button class="ghost" id="cloudPush">立即上传</button>
          <button class="ghost" id="cloudPull">从云端恢复</button>
        </div>
        <div class="muted" id="cloudStatus"></div>
        <div class="notice hidden" id="cloudNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>GitHub 直连同步</strong></div>
        <label class="inline"><input type="checkbox" id="ghEnabled"> <span>启用 GitHub 直连</span></label>
        <label class="inline"><input type="checkbox" id="ghAuto"> <span>改动后自动提交</span></label>
        <div class="row">
          <input id="ghOwner" placeholder="GitHub owner">
          <input id="ghRepo" placeholder="仓库名">
        </div>
        <input id="ghToken" type="password" placeholder="GitHub token（repo/contents 权限）">
        <div class="row">
          <button id="ghSave">保存</button>
          <button class="ghost" id="ghPush">全量同步</button>
        </div>
        <div class="muted" id="ghStatus"></div>
        <div class="notice hidden" id="ghNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>GitHub 更新</strong></div>
        <div class="muted" id="updateVersion"></div>
        <div class="row">
          <button id="updateCheck">检查更新</button>
          <button class="ghost" id="updateDownload">下载最新版</button>
        </div>
        <div id="updateInfo"></div>
        <div class="notice hidden" id="updateNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>会话目标</strong></div>
        <div class="muted">官方开放平台没有「列出群」接口，所以用 openid 记录目标；也可以从官方 QQ 插件已记录的会话里导入。</div>
        <div class="row">
          <select id="targetScope"><option value="group">群聊</option><option value="c2c">私聊</option></select>
          <input id="targetOpenid" placeholder="group_openid / user_openid">
        </div>
        <div class="row">
          <input id="targetName" placeholder="备注名（可选）">
          <button id="targetAdd">添加目标</button>
          <button class="ghost" id="targetImport">导入已知会话</button>
        </div>
        <div class="list" id="targetList"></div>
        <div class="notice hidden" id="targetNotice"></div>
      </div>

      <div class="card">
        <div class="card-head"><strong>远程信息</strong></div>
        <div class="muted" id="remoteInfo"></div>
      </div>
    </div>

    <!-- ───────────── 记录 ───────────── -->
    <div class="pane hidden" id="pane-logs">
      <div class="card">
        <div class="card-head"><strong>发送记录</strong></div>
        <div class="list" id="logList"></div>
      </div>
      <div class="card">
        <div class="card-head"><strong>QQ 对话记录</strong></div>
        <div class="list" id="chatLogList"></div>
      </div>
      <div class="card">
        <div class="card-head"><strong>DeepSeek 试聊</strong></div>
        <div class="list" id="chatBox"></div>
        <div class="row">
          <input id="chatInput" placeholder="问它一句试试">
          <button id="chatSend">发送</button>
          <button class="ghost" id="chatReset">清空</button>
        </div>
        <div class="notice hidden" id="tryChatNotice"></div>
      </div>
    </div>
  </div>
</div>

<script>
(function () {
  var token = localStorage.getItem('qqf_remote_token') || ''
  var state = null
  var mediaFile = null
  var memberRoster = []
  var mentionMembers = {}
  var mentionLoading = {}
  var tryChat = []
  var boardPick = []
  var paPick = []
  var annPick = []
  var annEditing = ''
  var annImage = null
  var qaEditingId = ''
  var wgEdit = {}
  var jaEdit = {}
  var jlEdit = {}
  var jsEdit = {}
  var jwEdit = {}

  var $ = function (id) { return document.getElementById(id) }

  // 昵称/群名来自群成员，直接拼进 innerHTML 会被当成标签，统一转义
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    })
  }
  function memberLabel(name, openid) {
    var label = String(name || '').trim()
    var id = String(openid || '')
    if (label.length > 0 && label !== id) return label
    return id.length >= 6 ? '成员' + id.slice(-6) : '成员'
  }
  function fmtTime(value) {
    if (!value) return ''
    var d = new Date(value)
    if (isNaN(d.getTime())) return String(value)
    return d.toLocaleString('zh-CN', { hour12: false })
  }
  // 群功能开关：不含获取信息、群管理（两者始终开启，不可关闭，也不在这里显示）
  var FEATURE_LABELS = {
    chat: 'AI 聊天', auto: '自主发言', welcome: '入群欢迎', joinNotice: '入群申请通知',
    joinRequest: '入群申请处理', joinVerify: '入群人机验证', fortune: '今日运势',
    moderation: '违禁词', linkFilter: '自动撤回链接', abuseFilter: '自动撤回脏话',
    contentFilter: '自动撤回违规内容', recall: '撤回复述', checkin: '签到',
  }
  var REQUEST_KIND_LABELS = {
    features: '打开功能', joinVerify: '打开入群人机验证', joinVerifyFail: '修改入群验证失败处理', joinVerifySettings: '修改入群验证方式', joinVerifySecond: '打开人机二次验证',
    cleanup: '打开沉默清理', fortune: '打开今日运势', welcome: '打开入群欢迎',
    manager: '添加代管', joinAnswer: '打开入群问答自动通过', joinLevel: '按 QQ 等级自动同意入群',
    joinStar: '开启 GitHub star 审核',
  }

  function headers() { return { 'authorization': 'Bearer ' + token, 'content-type': 'application/json' } }
  function notice(el, text, kind) {
    if (typeof el === 'string') el = $(el)
    if (!el) return
    el.className = 'notice' + (kind ? ' ' + kind : '')
    el.textContent = text
    el.classList.remove('hidden')
  }
  function showLogin(message) {
    $('app').classList.add('hidden')
    $('loginCard').classList.remove('hidden')
    if (message) notice($('loginNotice'), message, 'err')
  }
  function showApp() {
    $('loginCard').classList.add('hidden')
    $('app').classList.remove('hidden')
  }

  // 输进来的 token 也可能是分群网页的口令：问一句 /gapi/state，是就跳到对应的分群网页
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
      localStorage.removeItem('qqf_remote_token')
      token = ''
      showLogin('token 不正确或已失效，请重新输入')
      throw new Error('token 不正确或已失效，请重新输入')
    }
    var data = await res.json().catch(function () { return { ok: false, error: 'HTTP ' + res.status } })
    if (!res.ok || data.ok !== true) {
      var err = new Error(data.error || ('HTTP ' + res.status))
      err.requiresConfirm = data.requiresConfirm === true
      throw err
    }
    return data
  }
  async function post(path, body) {
    var data = await request(path, { method: 'POST', headers: headers(), body: JSON.stringify(body || {}) })
    // 只有真正的应用状态（带 targets 数组）才替换本地 state；
    // OneBot 登录状态接口的 state 是 LLBot 自己的登录状态，不能拿来覆盖页面状态。
    if (data.state && Array.isArray(data.state.targets)) state = data.state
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
  // 保存类动作的统一外壳：统一提示、统一错误。
  // post() 的响应里已经带回了最新状态并重新渲染，这里不再多发一次 /api/state
  // （以前每保存一次都要再传一遍整份状态，手机走公网时每次多等一个来回）。
  function act(path, body, noticeId, okText) {
    return post(path, body).then(function (result) {
      notice(noticeId, okText || '已保存', 'ok')
      return result
    }).catch(function (e) {
      notice(noticeId, e.message, 'err')
      throw e
    })
  }

  function option(select, value, text) {
    var o = document.createElement('option')
    o.value = value
    o.textContent = text
    select.appendChild(o)
  }
  function fillSelect(select, items, keep) {
    var value = keep === undefined ? select.value : keep
    select.innerHTML = ''
    items.forEach(function (item) { option(select, item.value, item.label) })
    if (value) select.value = value
  }
  function groupTargets() { return (state.targets || []).filter(function (t) { return t.scope === 'group' }) }
  function groupOptions() {
    return groupTargets().map(function (t) { return { value: t.openid, label: t.name + ' · ' + String(t.openid).slice(-6) } })
  }
  function groupName(openid) {
    var t = (state.targets || []).filter(function (x) { return x.openid === openid })[0]
    return t ? t.name : openid
  }
  function itemRow(title, lines, actions) {
    var div = document.createElement('div')
    div.className = 'item'
    var main = document.createElement('div')
    main.className = 'item-main'
    var q = document.createElement('div')
    q.className = 'q'
    q.textContent = title
    main.appendChild(q)
    ;(lines || []).forEach(function (line) {
      if (!line) return
      var d = document.createElement('div')
      d.className = 'a'
      d.textContent = line
      main.appendChild(d)
    })
    div.appendChild(main)
    if (actions && actions.length > 0) {
      var box = document.createElement('div')
      box.className = 'item-actions'
      actions.forEach(function (a) { box.appendChild(a) })
      div.appendChild(box)
    }
    return div
  }
  function btn(text, cls, onclick) {
    var b = document.createElement('button')
    b.className = cls || 'sm'
    b.textContent = text
    b.onclick = onclick
    return b
  }
  function empty(el, text) {
    el.innerHTML = ''
    var d = document.createElement('div')
    d.className = 'muted'
    d.textContent = text
    el.appendChild(d)
  }
  // 群多选（不选 = 全部群）
  function renderChecks(container, selected, dataAttr) {
    if (!container) return
    var groups = groupTargets()
    var signature = groups.map(function (t) { return t.openid }).join(',')
    var list = Array.isArray(selected) ? selected : []
    if (container.dataset.built !== signature) {
      container.innerHTML = ''
      groups.forEach(function (t) {
        var label = document.createElement('label')
        var cb = document.createElement('input')
        cb.type = 'checkbox'
        cb.setAttribute(dataAttr, t.openid)
        var span = document.createElement('span')
        span.textContent = t.name
        label.appendChild(cb)
        label.appendChild(span)
        container.appendChild(label)
      })
      container.dataset.built = signature
    }
    container.querySelectorAll('input[' + dataAttr + ']').forEach(function (cb) {
      if (document.activeElement !== cb) cb.checked = list.indexOf(cb.getAttribute(dataAttr)) >= 0
    })
  }
  function readChecks(container, dataAttr) {
    var out = []
    if (!container) return out
    container.querySelectorAll('input[' + dataAttr + ']').forEach(function (cb) {
      if (cb.checked) out.push(cb.getAttribute(dataAttr))
    })
    return out
  }

  // ── 渲染 ────────────────────────────────────────────────────────────────
  // 只渲染当前页签：7 个页签全量渲染一次要建 3000+ DOM 节点，
  // 手机 CPU 弱，打开页面先卡一下；切到哪个页签再渲染哪个。
  var activeTab = 'overview'
  function render() {
    if (!state) return
    renderHeader()
    if (activeTab === 'overview') renderOverview()
    else if (activeTab === 'send') renderSend()
    else if (activeTab === 'auto') { renderAuto(); renderQa() }
    else if (activeTab === 'manage') renderManage()
    else if (activeTab === 'features') renderFeatures()
    else if (activeTab === 'settings') renderSettings()
    else if (activeTab === 'logs') renderLogs()
  }

  function renderHeader() {
    var badge = $('statusBadge')
    var chat = state.chat || {}
    badge.textContent = chat.state === 'connected' ? '通道已连接' : (chat.enabled ? '通道未连接' : '通道未启用')
    badge.className = 'badge' + (chat.state === 'connected' ? ' on' : '')
    $('statusText').textContent = '版本 ' + (state.version || '未知')
      + ' · 收到 ' + (chat.messages || 0) + ' 条 · 回复 ' + (chat.replies || 0) + ' 条'
      + (chat.lastError ? ' · ' + chat.lastError : '')
    var row = $('overviewBadges')
    row.innerHTML = ''
    var items = [
      ['凭据 ' + ((state.credential && state.credential.configured) ? '已配置' : '未配置'), state.credential && state.credential.configured],
      ['模型 ' + ((state.model && state.model.model) || '未知'), state.model && state.model.available],
      ['远程网页 ' + ((state.remote && state.remote.running) ? '运行中' : '未运行'), state.remote && state.remote.running],
      ['目标 ' + ((state.targets || []).length), (state.targets || []).length > 0],
    ]
    items.forEach(function (item) {
      var b = document.createElement('span')
      b.className = 'badge' + (item[1] ? ' on' : ' off')
      b.textContent = item[0]
      row.appendChild(b)
    })
  }

  function renderOverview() {
    var list = $('overviewList')
    list.innerHTML = ''
    var rows = [
      ['版本', state.version || '未知'],
      ['数据目录', state.dataDir || ''],
      ['回复日志', state.replyLogPath || ''],
      ['AppID', (state.credential && state.credential.appId) || '未配置'],
      ['凭据来源', (state.credential && state.credential.source) || '无'],
      ['Provider / Model', ((state.model && state.model.provider) || '-') + ' / ' + ((state.model && state.model.model) || '-')],
      ['每日上限', (state.limits && state.limits.dailyLimit) === 0 ? '不限' : String((state.limits && state.limits.dailyLimit) || 0)],
      ['静默时段', ((state.limits && state.limits.quietHoursStart) || '-') + ' → ' + ((state.limits && state.limits.quietHoursEnd) || '-')],
      ['问答库', (state.qaStats ? state.qaStats.count + ' 条（启用 ' + state.qaStats.enabled + '）' : ((state.qa || []).length + ' 条'))],
      ['最近错误', state.lastError || '无'],
    ]
    rows.forEach(function (r) {
      list.appendChild(itemRow(r[0], [r[1] || '']))
    })

    var usage = $('usageList')
    usage.innerHTML = ''
    var usageRows = Array.isArray(state.usage) ? state.usage : []
    if (usageRows.length === 0) empty(usage, '还没有会话目标')
    usageRows.forEach(function (u) {
      var t = (state.targets || []).filter(function (x) { return x.id === u.id })[0]
      usage.appendChild(itemRow((t ? t.name : u.key) + ' · 今日已发 ' + (u.used || 0), []))
    })
    var limit = (state.limits && state.limits.dailyLimit) || 0
    $('limitHint').textContent = limit === 0
      ? '每日主动消息不限（平台配额仍然生效）'
      : '每个目标每日上限 ' + limit + ' 条；平台侧配额另算。'
    var check = state.startupCheck
    $('startupCheck').textContent = !check
      ? '还没有启动校验结果'
      : (check.genuine ? '正版校验通过' : '⚠ 正版校验未通过')
        + (check.version ? ' · 最新版 ' + check.version : '')
        + (check.error ? ' · ' + check.error : '')
  }

  function renderSend() {
    var targets = $('target')
    var keepTarget = targets.value
    var items = (state.targets || []).map(function (t) {
      return { value: t.id, label: t.name + ' · ' + (t.scope === 'group' ? '群聊' : '私聊') }
    })
    ;(state.boards || []).forEach(function (b) {
      items.push({ value: b.id, label: '板块：' + b.name + '（' + b.count + ' 群）' })
    })
    fillSelect(targets, items, keepTarget)
    if (!targets.value && items[0]) targets.value = items[0].value
    renderMentionOptions()
    var log = $('log')
    log.innerHTML = ''
    var entries = (state.log || []).slice(0, 20)
    if (entries.length === 0) empty(log, '还没有发送记录')
    entries.forEach(function (e) {
      log.appendChild(itemRow((e.atLabel || '') + ' · ' + (e.name || '') + ' · ' + (e.kind || ''), [e.text || '']))
    })
  }

  function selectedTarget() {
    var id = $('target').value
    return (state.targets || []).filter(function (t) { return t.id === id })[0] || null
  }
  function renderMentionOptions() {
    var mention = $('mention')
    var keepMention = mention.value
    var selected = selectedTarget()
    var keyword = String($('mentionSearch').value || '').trim().toLowerCase()
    var list = (selected && mentionMembers[selected.openid]) || []
    mention.innerHTML = ''
    option(mention, '', list.length > 0 ? '不 @ 成员' : '点击加载群成员…')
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
  function loadMentionMembers() {
    var selected = selectedTarget()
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
  function renderMemberSource(selected) {
    var el = $('memberSource')
    var meta = selected && selected.scope === 'group' ? (state.memberSync || {})[selected.openid] : null
    if (!selected || selected.scope !== 'group') { el.textContent = '选一个群聊后可以同步本群真实成员。'; return }
    if (state.napcat && state.napcat.connected === true) {
      el.textContent = '已连接 OneBot：点「同步群成员」会只读补全昵称/QQ号/等级，不再调用官方接口。'
      return
    }
    if (meta && meta.denied) {
      el.textContent = '本应用没有「获取群成员列表」接口权限（11253），列表来自发言与入群记录；启用 OneBot 可只读补全成员。'
      return
    }
    if (meta && meta.at) {
      el.textContent = '已同步 QQ 真实群成员（' + fmtTime(meta.at) + '），已退群的人已自动清理。'
      return
    }
    el.textContent = '成员列表来自发言与入群记录；新人入群/退群会自动更新，点「同步群成员」可尝试从 QQ 拉取真实成员。'
  }
  function renderMemberRoster() {
    var el = $('memberRoster')
    if (!memberRoster.length) { el.innerHTML = ''; return }
    el.innerHTML = '<p class="muted">OneBot 群成员 ' + memberRoster.length + ' 人（只读，没有 openid，不能 @ / 踢人）</p>'
      + memberRoster.slice(0, 100).map(function (m) {
        return '<div class="row" style="border-bottom:1px solid #262d3a;padding:4px 0">'
          + '<span style="flex:1">' + esc(m.name || ('QQ ' + m.qq)) + '</span>'
          + '<span class="muted">QQ ' + esc(m.qq || '未知')
          + ' · QQ等级 ' + (m.qqLevel != null ? 'Lv ' + esc(m.qqLevel) : '未知')
          + ' · 本群等级 ' + (m.level == null ? '未知' : 'Lv ' + esc(m.level))
          + '</span></div>'
      }).join('')
  }

  function renderAuto() {
    var autoTarget = $('autoTarget')
    var keepAuto = autoTarget.value
    var items = (state.targets || []).map(function (t) { return { value: t.id, label: t.name } })
    ;(state.boards || []).forEach(function (b) { items.push({ value: b.id, label: '板块：' + b.name }) })
    fillSelect(autoTarget, items, keepAuto)
    if (state.auto) {
      if (document.activeElement !== $('autoEnabled')) $('autoEnabled').checked = state.auto.enabled === true
      if (state.auto.targetId) autoTarget.value = state.auto.targetId
      if (document.activeElement !== $('autoInterval')) $('autoInterval').value = state.auto.intervalMinutes || 120
      if (document.activeElement !== $('autoTopics')) $('autoTopics').value = state.auto.topics || ''
      var parts = []
      if (state.auto.lastAt) parts.push('上次：' + fmtTime(state.auto.lastAt))
      if (state.auto.nextAt) parts.push('下次：' + fmtTime(state.auto.nextAt))
      if (state.auto.quiet) parts.push('处于静默时段')
      if (state.auto.targetLabel) parts.push('目标：' + state.auto.targetLabel)
      if (state.auto.error) parts.push('最近错误：' + state.auto.error)
      $('autoHint').textContent = parts.join(' · ') || '还没有发过'
    }
  }

  function renderQa() {
    if (document.activeElement !== $('qaTriggerMode') && state.qaTriggerMode) {
      $('qaTriggerMode').value = state.qaTriggerMode
    }
    var stats = state.qaStats
    $('qaStats').textContent = stats
      ? '共 ' + stats.count + ' 条 · 启用 ' + stats.enabled + ' · 命中 ' + stats.hits
      : ''
    var list = $('qaList')
    list.innerHTML = ''
    var entries = Array.isArray(state.qa) ? state.qa : []
    if (entries.length === 0) empty(list, '问答库是空的')
    entries.slice(0, 100).forEach(function (item) {
      var actions = [
        btn('编辑', 'sm ghost', function () {
          qaEditingId = item.id
          $('qaQuestion').value = item.question
          $('qaAnswer').value = item.answer
          $('qaKeywords').value = (item.keywords || []).join(', ')
          $('qaEditHint').textContent = '正在编辑：' + item.question
        }),
        btn('删除', 'sm danger', function () {
          act('/api/qa', { action: 'remove', id: item.id }, 'qaNotice', '已删除')
        }),
      ]
      list.appendChild(itemRow('问：' + item.question, [
        '答：' + item.answer,
        (item.keywords && item.keywords.length > 0 ? '关键词：' + item.keywords.join('、') : '') +
          (item.enabled === false ? ' · 已停用' : '') + ' · 命中 ' + (item.hits || 0),
      ], actions))
    })
    $('qaEditHint').textContent = qaEditingId ? '正在编辑：' + (entries.filter(function (x) { return x.id === qaEditingId })[0] || {}).question : '新问答（不填关键词就用问题原文匹配）'
  }

  function renderManage() {
    // 入群申请
    var joins = $('joinList')
    joins.innerHTML = ''
    var pending = state.pendingJoins || []
    if (pending.length === 0) empty(joins, '暂无待处理申请')
    pending.forEach(function (entry) {
      var memberId = entry.member_openid || entry.memberOpenid || ''
      var groupId = entry.group_openid || entry.groupOpenid || ''
      var actions = [
        btn('通过', 'sm', function () { decideJoin(entry, 'approve') }),
        btn('拒绝', 'sm danger', function () { decideJoin(entry, 'decline') }),
        btn('移除', 'sm ghost', function () {
          act('/api/group-admin', { action: 'forget', groupOpenid: groupId, memberOpenid: memberId }, 'joinNotice', '已移除')
        }),
      ]
      joins.appendChild(itemRow(memberLabel(entry.username, memberId), [
        '群：' + groupName(groupId),
        '成员 openid：' + memberId,
        (entry.apply_at || entry.applyAt ? '申请时间：' + (entry.apply_at || entry.applyAt) : '') +
          (entry.risk_tips ? ' · ' + entry.risk_tips : ''),
        entry.verify_message ? '验证消息：' + entry.verify_message : '',
      ], actions))
    })

    // 成员操作 / 屏蔽 / 代管 / 自检 / 群信息 的下拉
    var go = groupOptions()
    fillSelect($('memberGroup'), go)
    fillSelect($('blockGroup'), go)
    fillSelect($('gmGroup'), go)
    fillSelect($('permCheckGroup'), go)
    fillSelect($('infoGroup'), go)

    // 欢迎
    if (state.welcome) {
      if (document.activeElement !== $('welcomeEnabled')) $('welcomeEnabled').checked = state.welcome.enabled === true
      if (document.activeElement !== $('welcomeText')) $('welcomeText').value = state.welcome.text || ''
      if (document.activeElement !== $('welcomeGroups')) $('welcomeGroups').value = (state.welcome.groups || []).join('\n')
      if (document.activeElement !== $('joinNoticeEnabled')) $('joinNoticeEnabled').checked = state.welcome.joinNoticeEnabled === true
      if (document.activeElement !== $('joinNoticeAvatar')) $('joinNoticeAvatar').checked = state.welcome.joinNoticeAvatar === true
      var wl = $('welcomeGroupsList')
      wl.innerHTML = ''
      groupTargets().forEach(function (t) {
        var per = state.welcome.perGroup && state.welcome.perGroup[t.openid]
        var draft = wgEdit[t.openid] || {
          enabled: per ? per.enabled === true : state.welcome.enabled === true,
          text: per ? String(per.text || '') : String(state.welcome.text || ''),
        }
        wgEdit[t.openid] = draft
        var div = document.createElement('div')
        div.className = 'item'
        var main = document.createElement('div')
        main.className = 'item-main'
        var q = document.createElement('div')
        q.className = 'q'
        q.textContent = t.name + (per ? '' : ' · 未单独设置（沿用全局）')
        var row = document.createElement('label')
        row.className = 'inline'
        var cb = document.createElement('input')
        cb.type = 'checkbox'
        cb.checked = draft.enabled === true
        cb.onchange = function () { draft.enabled = cb.checked }
        var span = document.createElement('span')
        span.textContent = '启用本群欢迎'
        row.appendChild(cb)
        row.appendChild(span)
        var input = document.createElement('input')
        input.value = draft.text
        input.placeholder = '本群欢迎语'
        input.oninput = function () { draft.text = input.value }
        main.appendChild(q)
        main.appendChild(row)
        main.appendChild(input)
        div.appendChild(main)
        var actions = document.createElement('div')
        actions.className = 'item-actions'
        actions.appendChild(btn('保存本群', 'sm', function () {
          act('/api/groupWelcome', { action: 'save', groupOpenid: t.openid, enabled: draft.enabled === true, text: draft.text || '' }, 'welcomeNotice', '已保存「' + t.name + '」的欢迎设置')
        }))
        div.appendChild(actions)
        wl.appendChild(div)
      })
    }

    // 入群问答
    var jaList = $('joinAnswerList')
    jaList.innerHTML = ''
    groupTargets().forEach(function (t) {
      var rule = (state.joinAnswers || {})[t.openid]
      var draft = jaEdit[t.openid] || {
        enabled: rule ? rule.enabled === true : false,
        question: rule ? String(rule.question || '') : '',
        answer: rule ? String(rule.answer || '') : '',
      }
      jaEdit[t.openid] = draft
      var div = document.createElement('div')
      div.className = 'item'
      var main = document.createElement('div')
      main.className = 'item-main'
      var q = document.createElement('div')
      q.className = 'q'
      q.textContent = t.name + (rule && rule.enabled ? ' · 已开启' : '')
      var row = document.createElement('label')
      row.className = 'inline'
      var cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = draft.enabled === true
      cb.onchange = function () { draft.enabled = cb.checked }
      var span = document.createElement('span')
      span.textContent = '启用自动通过'
      row.appendChild(cb)
      row.appendChild(span)
      var question = document.createElement('input')
      question.value = draft.question
      question.placeholder = '问题（仅展示，例如：入群暗号是什么）'
      question.oninput = function () { draft.question = question.value }
      var answer = document.createElement('input')
      answer.value = draft.answer
      answer.placeholder = '正确答案（必填）'
      answer.oninput = function () { draft.answer = answer.value }
      main.appendChild(q)
      main.appendChild(row)
      main.appendChild(question)
      main.appendChild(answer)
      div.appendChild(main)
      var actions = document.createElement('div')
      actions.className = 'item-actions'
      actions.appendChild(btn('保存本群', 'sm', function () {
        act('/api/joinAnswer', { action: 'save', groupOpenid: t.openid, enabled: draft.enabled === true, question: draft.question || '', answer: draft.answer || '' }, 'joinAnswerNotice', '已保存「' + t.name + '」的入群问答')
      }))
      div.appendChild(actions)
      jaList.appendChild(div)
    })

    // 等级自动同意
    var jlList = $('joinLevelList')
    jlList.innerHTML = ''
    groupTargets().forEach(function (t) {
      var rule = (state.joinLevelRules || {})[t.openid]
      var draft = jlEdit[t.openid] || {
        enabled: rule ? rule.enabled === true : false,
        minLevel: rule ? (Number(rule.minLevel) || 30) : 30,
      }
      jlEdit[t.openid] = draft
      var div = document.createElement('div')
      div.className = 'item'
      var main = document.createElement('div')
      main.className = 'item-main'
      var q = document.createElement('div')
      q.className = 'q'
      q.textContent = t.name + (rule && rule.enabled ? ' · 已开启 Lv ' + (Number(rule.minLevel) || 30) : '')
      var row = document.createElement('label')
      row.className = 'inline'
      var cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = draft.enabled === true
      cb.onchange = function () { draft.enabled = cb.checked }
      var span = document.createElement('span')
      span.textContent = '启用等级自动同意'
      var level = document.createElement('input')
      level.type = 'number'
      level.min = '1'
      level.max = '300'
      level.value = draft.minLevel
      level.style.maxWidth = '110px'
      level.oninput = function () { draft.minLevel = Number(level.value) || 30 }
      row.appendChild(cb)
      row.appendChild(span)
      row.appendChild(level)
      main.appendChild(q)
      main.appendChild(row)
      div.appendChild(main)
      var actions = document.createElement('div')
      actions.className = 'item-actions'
      actions.appendChild(btn('保存本群', 'sm', function () {
        act('/api/joinLevel', { action: 'save', groupOpenid: t.openid, enabled: draft.enabled === true, minLevel: Number(draft.minLevel) || 30 }, 'joinLevelNotice', '已保存「' + t.name + '」的等级设置')
      }))
      div.appendChild(actions)
      jlList.appendChild(div)
    })

    // star 审核
    var jsList = $('joinStarList')
    jsList.innerHTML = ''
    groupTargets().forEach(function (t) {
      var rule = (state.joinStarRules || {})[t.openid]
      var draft = jsEdit[t.openid] || {
        enabled: rule ? rule.enabled === true : false,
        repoUrl: rule ? String(rule.repoUrl || '') : '',
      }
      jsEdit[t.openid] = draft
      var div = document.createElement('div')
      div.className = 'item'
      var main = document.createElement('div')
      main.className = 'item-main'
      var q = document.createElement('div')
      q.className = 'q'
      q.textContent = t.name + (rule && rule.enabled ? ' · ' + (rule.repoSlug || '已开启') : '')
      var row = document.createElement('label')
      row.className = 'inline'
      var cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = draft.enabled === true
      cb.onchange = function () { draft.enabled = cb.checked }
      var span = document.createElement('span')
      span.textContent = '启用本群 star 审核'
      row.appendChild(cb)
      row.appendChild(span)
      var repo = document.createElement('input')
      repo.value = draft.repoUrl
      repo.placeholder = 'https://github.com/owner/repo'
      repo.oninput = function () { draft.repoUrl = repo.value }
      main.appendChild(q)
      main.appendChild(row)
      main.appendChild(repo)
      div.appendChild(main)
      var actions = document.createElement('div')
      actions.className = 'item-actions'
      actions.appendChild(btn('保存本群', 'sm', function () {
        act('/api/joinStar', { action: 'save', groupOpenid: t.openid, enabled: draft.enabled === true, repoUrl: draft.repoUrl || '' }, 'joinStarNotice', '已保存「' + t.name + '」的 star 审核')
      }))
      div.appendChild(actions)
      jsList.appendChild(div)
    })
    var starTexts = (state.joinStar && state.joinStar.texts) || {}
    if (document.activeElement !== $('starNeedUser')) $('starNeedUser').value = starTexts.needUsername || ''
    if (document.activeElement !== $('starUserMissing')) $('starUserMissing').value = starTexts.userMissing || ''
    if (document.activeElement !== $('starNeedStar')) $('starNeedStar').value = starTexts.needStar || ''

    // 名单链接自动同意入群（每群独立）
    var jwList = $('joinWhitelistList')
    jwList.innerHTML = ''
    var jwInfo = state.joinWhitelist || {}
    groupTargets().forEach(function (t) {
      var rule = (state.joinWhitelistRules || {})[t.openid]
      var draft = jwEdit[t.openid] || {
        enabled: rule ? rule.enabled === true : false,
        url: rule ? String(rule.url || '') : '',
        outside: rule && rule.outside === 'reject' ? 'reject' : 'ignore',
      }
      jwEdit[t.openid] = draft
      var live = (jwInfo.perGroup || {})[t.openid] || {}
      var div = document.createElement('div')
      div.className = 'item'
      var main = document.createElement('div')
      main.className = 'item-main'
      var q = document.createElement('div')
      q.className = 'q'
      q.textContent = t.name + (rule && rule.enabled ? ' · 已开启' : '')
        + (live.enabled ? ' · 名单 ' + (Number(live.count) || 0) + ' 个' : '')
      var row = document.createElement('label')
      row.className = 'inline'
      var cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = draft.enabled === true
      cb.onchange = function () { draft.enabled = cb.checked }
      var span = document.createElement('span')
      span.textContent = '启用本群名单自动同意'
      row.appendChild(cb)
      row.appendChild(span)
      var url = document.createElement('input')
      url.value = draft.url
      url.placeholder = '名单链接，例如 https://example.com/qq-list.txt'
      url.oninput = function () { draft.url = url.value }
      // 名单外怎么处理：不管（默认）/ 自动拒绝
      var outsideRow = document.createElement('label')
      outsideRow.className = 'inline'
      var outsideSpan = document.createElement('span')
      outsideSpan.textContent = '名单外：'
      var outsideSel = document.createElement('select')
      ;[['ignore', '不管（转人工）'], ['reject', '自动拒绝']].forEach(function (pair) {
        var opt = document.createElement('option')
        opt.value = pair[0]
        opt.textContent = pair[1]
        outsideSel.appendChild(opt)
      })
      outsideSel.value = draft.outside === 'reject' ? 'reject' : 'ignore'
      outsideSel.onchange = function () { draft.outside = outsideSel.value }
      outsideRow.appendChild(outsideSpan)
      outsideRow.appendChild(outsideSel)
      main.appendChild(q)
      main.appendChild(row)
      main.appendChild(url)
      main.appendChild(outsideRow)
      if (live.error) {
        var err = document.createElement('div')
        err.className = 'a'
        err.textContent = '上次拉取错误：' + live.error
        main.appendChild(err)
      }
      div.appendChild(main)
      var actions = document.createElement('div')
      actions.className = 'item-actions'
      actions.appendChild(btn('保存本群', 'sm', function () {
        act('/api/joinWhitelist', {
          action: 'save',
          groupOpenid: t.openid,
          enabled: draft.enabled === true,
          url: draft.url || '',
          outside: draft.outside === 'reject' ? 'reject' : 'ignore',
        }, 'joinWhitelistNotice', '已保存「' + t.name + '」的名单设置')
      }))
      actions.appendChild(btn('刷新名单', 'sm ghost', function () {
        act('/api/joinWhitelist', { action: 'refresh', groupOpenid: t.openid }, 'joinWhitelistNotice', '已刷新「' + t.name + '」的名单')
      }))
      actions.appendChild(btn('核对', 'sm ghost', function () {
        var qq = window.prompt('输入要核对的 QQ 号')
        if (!qq) return
        act('/api/joinWhitelist', { action: 'test', groupOpenid: t.openid, qq: qq }, 'joinWhitelistNotice', '')
          .then(function (result) {
            var r = (result && result.result) || {}
            notice('joinWhitelistNotice', r.matched === true
              ? 'QQ ' + r.qq + ' 在「' + t.name + '」的名单里（共 ' + (r.count || 0) + ' 个）'
              : 'QQ ' + (r.qq || '') + ' 不在「' + t.name + '」的名单里（' + (r.reason === 'no-qq' ? 'QQ 号格式不对' : '共 ' + (r.count || 0) + ' 个') + '）', r.matched === true ? 'ok' : 'err')
          })
      }))
      div.appendChild(actions)
      jwList.appendChild(div)
    })
    if (document.activeElement !== $('wlInterval')) $('wlInterval').value = Number(jwInfo.intervalMinutes) || 5
    var wlLast = jwInfo.last
    $('wlStatus').textContent = '后台每隔 ' + (Number(jwInfo.intervalMinutes) || 5) + ' 分钟预热一次名单；每次入群申请都会拉最新名单。开了多个审核时，必须全部通过才会自动同意。'
      + (wlLast ? ' 最近一次：' + ({ approved: '已自动同意', rejected: '已自动拒绝', 'no-qq': '没拿到 QQ 号', 'in-list': '在名单内', 'not-in-list': '不在名单里' }[wlLast.result] || wlLast.result) + '（QQ ' + (wlLast.qq || '未知') + ' · ' + fmtTime(wlLast.at) + '）' : '')

    // 违禁词
    if (state.moderation) {
      if (document.activeElement !== $('modEnabled')) $('modEnabled').checked = state.moderation.enabled === true
      if (document.activeElement !== $('modContentAi')) $('modContentAi').checked = state.moderation.contentAi !== false
      if (document.activeElement !== $('modWords')) $('modWords').value = (state.moderation.words || []).join('\n')
      if (document.activeElement !== $('modMute')) $('modMute').value = state.moderation.muteMinutes || 10
      if (document.activeElement !== $('modMuteAfter')) $('modMuteAfter').value = state.moderation.muteAfter == null ? 2 : state.moderation.muteAfter
      if (document.activeElement !== $('modKickAfter')) $('modKickAfter').value = state.moderation.kickAfter == null ? 3 : state.moderation.kickAfter
      renderChecks($('modGroups'), state.moderation.groups || [], 'data-mod-group')
      var strikes = $('strikeList')
      strikes.innerHTML = ''
      var strikeRows = state.moderation.strikes || []
      if (strikeRows.length === 0) empty(strikes, '还没有违规记录')
      strikeRows.forEach(function (s) {
        strikes.appendChild(itemRow((s.name || s.memberOpenid) + ' · ' + s.count + ' 次', [s.key + (s.lastWord ? ' · ' + s.lastWord : '')], [
          btn('重置', 'sm ghost', function () {
            act('/api/moderation', { action: 'reset', key: s.key }, 'modNotice', '已重置')
          }),
        ]))
      })
    }

    // 屏蔽
    var blockList = $('blockList')
    blockList.innerHTML = ''
    var blocked = state.blockedMembers || []
    if (blocked.length === 0) empty(blockList, '没有屏蔽成员')
    blocked.forEach(function (entry) {
      blockList.appendChild(itemRow(memberLabel(entry.name, entry.memberOpenid), [
        groupName(entry.groupOpenid) + ' · ' + entry.memberOpenid,
      ], [
        btn('取消', 'sm danger', function () {
          act('/api/blocklist', { action: 'remove', groupOpenid: entry.groupOpenid, memberOpenid: entry.memberOpenid }, 'blockNotice', '已取消')
        }),
      ]))
    })
    var mentionList = $('mentionList')
    mentionList.innerHTML = ''
    var mentions = state.blockedMentions || []
    if (mentions.length === 0) empty(mentionList, '没有屏蔽 @')
    mentions.forEach(function (entry) {
      mentionList.appendChild(itemRow(memberLabel(entry.name, entry.memberOpenid), [
        groupName(entry.groupOpenid) + ' · ' + entry.memberOpenid,
      ], [
        btn('取消', 'sm danger', function () {
          act('/api/blocklist', { action: 'remove-mention', groupOpenid: entry.groupOpenid, memberOpenid: entry.memberOpenid }, 'mentionNotice', '已取消')
        }),
      ]))
    })

    // 主人 / 代管
    if (document.activeElement !== $('ownerOpenid')) $('ownerOpenid').value = state.ownerOpenid || ''
    var gmList = $('gmList')
    gmList.innerHTML = ''
    var managers = state.groupManagers || []
    if (managers.length === 0) empty(gmList, '还没有代管')
    managers.forEach(function (m) {
      gmList.appendChild(itemRow(memberLabel(m.name, m.memberOpenid), [
        groupName(m.groupOpenid) + ' · ' + m.memberOpenid,
      ], [
        btn('取消代管', 'sm danger', function () {
          act('/api/groupManagers', { action: 'remove', groupOpenid: m.groupOpenid, memberOpenid: m.memberOpenid }, 'ownerNotice', '已取消代管')
        }),
      ]))
    })

    // 人机验证
    if (state.joinVerify) {
      if (document.activeElement !== $('jvEnabled')) $('jvEnabled').checked = state.joinVerify.enabled === true
      renderChecks($('jvGroups'), state.joinVerify.groups || [], 'data-jv-group')
      if (document.activeElement !== $('jvFailAction')) $('jvFailAction').value = state.joinVerify.failAction === 'mute' ? 'mute' : 'kick'
      if (document.activeElement !== $('jvFailMinutes')) $('jvFailMinutes').value = Number(state.joinVerify.muteMinutes) || 60
      if (document.activeElement !== $('jvMethod')) $('jvMethod').value = state.joinVerify.method === 'button' ? 'button' : 'code'
      if (document.activeElement !== $('jvMuteOnJoin')) $('jvMuteOnJoin').value = state.joinVerify.muteOnJoin === 'mute30d' ? 'mute30d' : 'none'
      if ($('jvSecondEnabled') && document.activeElement !== $('jvSecondEnabled')) $('jvSecondEnabled').checked = state.joinVerify.secondEnabled === true
      if ($('jvSecondGroups')) renderChecks($('jvSecondGroups'), state.joinVerify.secondGroups || [], 'data-jv-second-group')
      $('jvMethodHint').textContent = state.joinVerify.method === 'button'
        ? '按钮方式：6 个不重复的 6 位数字按钮，其中一个是图片里的正确验证码，位置随机；点一下客户端自动发送 @机器人 + 该数字，不走互动回调。'
        : '发送数字：新成员 @机器人 回复图片里的 6 位验证码。两种方式都需要成员能发消息，目前都不会执行「入群直接禁言 30 天」。'
    }
    var verifyList = $('verifyList')
    verifyList.innerHTML = ''
    var verifications = state.joinVerifications || []
    if (verifications.length === 0) empty(verifyList, '当前没有正在验证的新成员')
    var seenGroups = {}
    verifications.forEach(function (v) {
      if (seenGroups[v.groupOpenid]) return
      seenGroups[v.groupOpenid] = true
      var members = verifications.filter(function (x) { return x.groupOpenid === v.groupOpenid })
      verifyList.appendChild(itemRow(groupName(v.groupOpenid) + ' · ' + members.length + ' 人', [], [
        btn('整群跳过', 'sm ghost', function () { skipVerify(v.groupOpenid, '') }),
      ]))
      members.forEach(function (m) {
        verifyList.appendChild(itemRow(memberLabel(m.name, m.memberOpenid) + (m.deferred === true ? ' · 禁言中，暂缓验证' : ''), [], [
          btn('跳过本次', 'sm', function () { skipVerify(m.groupOpenid, m.memberOpenid) }),
        ]))
      })
    })

    // 沉默清理
    var cl = state.inactiveCleanup || {}
    if (document.activeElement !== $('clEnabled')) $('clEnabled').checked = cl.enabled === true
    renderChecks($('clGroups'), cl.groups || [], 'data-cl-group')
    if (document.activeElement !== $('clMode')) $('clMode').value = cl.mode || 'daily'
    if (document.activeElement !== $('clTime')) $('clTime').value = cl.time || '03:00'
    if (document.activeElement !== $('clEveryDays')) $('clEveryDays').value = cl.everyDays || 7
    if (document.activeElement !== $('clMonthDay')) $('clMonthDay').value = cl.monthDay || 1
    if (document.activeElement !== $('clDays')) $('clDays').value = cl.days || 30
    if (document.activeElement !== $('clMaxLevel')) $('clMaxLevel').value = cl.maxLevel == null ? 1 : cl.maxLevel
    var last = cl.lastResult
    $('clLast').textContent = last
      ? '上次清理：' + fmtTime(last.at) + ' · 检查 ' + (last.checked || 0) + ' 人 · 移除 ' + (last.removed || 0) + ' 人'
        + (last.error ? ' · ' + last.error : '')
      : '还没有执行过清理'

    // 入群检测来源
    var jd = (state.joinDetect && state.joinDetect.source) || 'official'
    if (document.activeElement !== $('joinDetectSource')) $('joinDetectSource').value = jd
  }

  function skipVerify(groupOpenid, memberOpenid) {
    post('/api/joinVerifySkip', { groupOpenid: groupOpenid, memberOpenid: memberOpenid })
      .then(function (result) {
        notice($('verifyNotice'), '已跳过 ' + ((result && result.skipped) || 0) + ' 人', 'ok')
      })
      .catch(function (e) { notice($('verifyNotice'), e.message, 'err') })
  }

  function currentFeatureGroup() {
    var select = $('featureGroup')
    if (!select || !state || !state.groupFeatureStates) return null
    return state.groupFeatureStates.filter(function (item) { return item.groupOpenid === select.value })[0] || null
  }

  function renderFeatures() {
    // 群功能开关
    var select = $('featureGroup')
    var checks = $('featureChecks')
    var listEl = $('groupFeatureList')
    var groups = (state && state.groupFeatureStates) || []
    var keep = select.value
    select.innerHTML = ''
    groups.forEach(function (item) { option(select, item.groupOpenid, item.groupName || item.groupOpenid) })
    if (keep && groups.some(function (item) { return item.groupOpenid === keep })) select.value = keep
    var current = currentFeatureGroup()

    checks.innerHTML = ''
    if (!current) {
      var emptyDiv = document.createElement('div')
      emptyDiv.className = 'muted'
      emptyDiv.textContent = '还没有群聊目标'
      checks.appendChild(emptyDiv)
    } else {
      Object.keys(FEATURE_LABELS).forEach(function (key) {
        var label = document.createElement('label')
        var input = document.createElement('input')
        input.type = 'checkbox'
        input.checked = (current.enabled || []).indexOf(key) >= 0
        var span = document.createElement('span')
        span.textContent = FEATURE_LABELS[key]
        label.appendChild(input)
        label.appendChild(span)
        checks.appendChild(label)
      })
    }

    listEl.innerHTML = ''
    if (groups.length === 0) empty(listEl, '还没有群聊目标')
    groups.forEach(function (item) {
      var names = (item.enabled || []).map(function (key) { return FEATURE_LABELS[key] || key })
      var actions = [
        btn(item.pageUrl ? '重新创建链接' : '创建链接', 'sm', function () { createFeatureLink(item.groupOpenid) }),
      ]
      if (item.pageUrl) {
        actions.push(btn('复制链接', 'sm ghost', function () { copyText(item.pageUrl, 'featureNotice') }))
      }
      listEl.appendChild(itemRow(item.groupName || item.groupOpenid, [
        names.length > 0 ? '已开启：' + names.join('、') : '全部功能关闭（获取信息 / 群管理可用）',
        item.pageUrl || '',
      ], actions))
    })

    // 分群网页与权限
    var gpGroup = $('gpGroup')
    fillSelect(gpGroup, groupOptions())
    var page = (state.groupPages || []).filter(function (item) { return item.groupOpenid === gpGroup.value })[0]
    if (page) {
      if (document.activeElement !== $('gpToken')) $('gpToken').value = page.token || ''
      $('gpSay').checked = page.permissions ? page.permissions.say !== false : true
      $('gpJoinApprove').checked = page.permissions ? page.permissions.joinApprove !== false : true
      $('gpMemberManage').checked = page.permissions ? page.permissions.memberManage !== false : true
      $('gpSettings').checked = page.permissions ? page.permissions.settings !== false : true
      $('gpUrl').textContent = page.url || ''
    } else {
      $('gpUrl').textContent = '这个群还没有分群网页链接'
    }

    // 分群网页申请
    var requestList = $('groupRequestsList')
    requestList.innerHTML = ''
    var requests = state.groupChangeRequests || []
    if (requests.length === 0) empty(requestList, '没有待处理的申请')
    requests.forEach(function (req) {
      var kindLabel = REQUEST_KIND_LABELS[req.kind] || '未知申请'
      var detail = describeRequest(req)
      requestList.appendChild(itemRow(
        (req.groupName || groupName(req.groupOpenid)) + ' · ' + kindLabel + ' · ' + fmtTime(req.requestedAt),
        [detail],
        [
          btn('同意', 'sm', function () {
            act('/api/groupRequests', { action: 'approve', id: req.id }, 'requestNotice', '已同意，设置已生效')
          }),
          btn('拒绝', 'sm danger', function () {
            act('/api/groupRequests', { action: 'reject', id: req.id }, 'requestNotice', '已拒绝')
          }),
        ],
      ))
    })
    var historyList = $('groupRequestHistory')
    historyList.innerHTML = ''
    var history = (state.groupRequestHistory || []).slice(0, 12)
    if (history.length === 0) empty(historyList, '还没有申请记录')
    history.forEach(function (evt) {
      var status = evt.action === 'approved' ? '已同意' : (evt.action === 'rejected' ? '已拒绝' : '待处理')
      historyList.appendChild(itemRow((evt.groupName || '未知群') + ' · ' + (evt.label || evt.kind) + ' · ' + status, [
        fmtTime(evt.at) + (evt.detail ? ' · ' + evt.detail : ''),
      ]))
    })

    // 群板块
    var boardGroups = $('boardGroups')
    boardGroups.innerHTML = ''
    groupTargets().forEach(function (t) {
      var label = document.createElement('label')
      var cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = boardPick.indexOf(t.id) >= 0
      cb.onchange = function () {
        var i = boardPick.indexOf(t.id)
        if (i >= 0) boardPick.splice(i, 1)
        else if (boardPick.length < 3) boardPick.push(t.id)
        render()
      }
      var span = document.createElement('span')
      span.textContent = t.name
      label.appendChild(cb)
      label.appendChild(span)
      boardGroups.appendChild(label)
    })
    var boardList = $('boardList')
    boardList.innerHTML = ''
    var boards = state.boards || []
    if (boards.length === 0) empty(boardList, '还没有板块')
    boards.forEach(function (b) {
      boardList.appendChild(itemRow(b.name + ' · ' + b.count + ' 个群', [
        (b.targets || []).map(function (t) { return t.name }).join(' / '),
      ], [
        btn('删除', 'sm danger', function () {
          act('/api/boards', { action: 'remove', id: b.id }, 'boardNotice', '已删除')
        }),
      ]))
    })

    // 分群网页公告
    var paGroups = $('paGroups')
    paGroups.innerHTML = ''
    groupTargets().forEach(function (t) {
      var label = document.createElement('label')
      var cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = paPick.indexOf(t.openid) >= 0
      cb.onchange = function () {
        var i = paPick.indexOf(t.openid)
        if (i >= 0) paPick.splice(i, 1)
        else paPick.push(t.openid)
        render()
      }
      var span = document.createElement('span')
      span.textContent = t.name
      label.appendChild(cb)
      label.appendChild(span)
      paGroups.appendChild(label)
    })
    var paList = $('paList')
    paList.innerHTML = ''
    var pageAnns = (state.pageAnnouncements || []).slice().reverse()
    if (pageAnns.length === 0) empty(paList, '还没有分群网页公告')
    pageAnns.forEach(function (a) {
      var actions = [
        btn(a.active === false ? '启用' : '停用', 'sm ghost', function () {
          act('/api/pageAnnouncements', { action: 'toggle', id: a.id, active: a.active === false }, 'paNotice', '已更新')
        }),
        btn('删除', 'sm danger', function () {
          act('/api/pageAnnouncements', { action: 'remove', id: a.id }, 'paNotice', '已删除')
        }),
      ]
      paList.appendChild(itemRow(
        (a.mode === 'always' ? '每次都显示' : '仅显示一次') + (a.active === false ? '（已停用）' : '') + ' · ' + fmtTime(a.createdAt),
        [
          (a.groups && a.groups.length > 0) ? a.groups.map(function (id) { return groupName(id) }).join(' / ') : '所有分群网页',
          a.text,
        ],
        actions,
      ))
    })

    // 定时群公告
    var annGroups = $('annGroups')
    annGroups.innerHTML = ''
    groupTargets().forEach(function (t) {
      var label = document.createElement('label')
      var cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = annPick.indexOf(t.openid) >= 0
      cb.onchange = function () {
        var i = annPick.indexOf(t.openid)
        if (i >= 0) annPick.splice(i, 1)
        else annPick.push(t.openid)
        render()
      }
      var span = document.createElement('span')
      span.textContent = t.name
      label.appendChild(cb)
      label.appendChild(span)
      annGroups.appendChild(label)
    })
    $('annEditHint').textContent = annEditing ? '正在编辑公告：' + annEditing : '新公告（日期留空 = 每天）'
    var annList = $('annList')
    annList.innerHTML = ''
    var anns = state.announcements || []
    if (anns.length === 0) empty(annList, '还没有定时公告')
    anns.forEach(function (a) {
      var actions = [
        btn('编辑', 'sm ghost', function () {
          annEditing = a.id
          $('annName').value = a.name || ''
          $('annDate').value = a.date || ''
          $('annTime').value = a.time || '09:00'
          $('annText').value = a.text || ''
          annPick = (a.groupOpenids || []).slice()
          render()
        }),
        btn('立即发一次', 'sm', function () {
          post('/api/announcements', { action: 'run', id: a.id })
            .then(function (result) {
              var failed = (result.results || []).filter(function (item) { return item.ok !== true })
              notice($('annNotice'), failed.length > 0 ? '部分群发送失败：' + failed.length + ' 个' : '已发送', failed.length > 0 ? 'err' : 'ok')
            })
            .catch(function (e) { notice($('annNotice'), e.message, 'err') })
        }),
        btn('删除', 'sm danger', function () {
          act('/api/announcements', { action: 'remove', id: a.id }, 'annNotice', '已删除')
        }),
      ]
      annList.appendChild(itemRow(
        (a.name || '群公告') + ' · ' + (a.date || '每天') + ' ' + (a.time || '') + (a.enabled === false ? '（已停用）' : ''),
        [
          (a.groupOpenids || []).map(function (id) { return groupName(id) }).join(' / '),
          a.text,
          a.imagePath ? '带图片' : '',
        ],
        actions,
      ))
    })

    // 今日运势
    if (state.fortune) {
      if (document.activeElement !== $('fortuneEnabled')) $('fortuneEnabled').checked = state.fortune.enabled === true
      renderChecks($('fortuneGroups'), state.fortune.groups || [], 'data-fortune-group')
    }
    var fortuneList = $('fortuneList')
    fortuneList.innerHTML = ''
    var fortunes = (state.fortunes || []).slice(0, 10)
    if (fortunes.length === 0) empty(fortuneList, '还没有运势记录')
    fortunes.forEach(function (entry) {
      fortuneList.appendChild(itemRow(memberLabel(entry.name, entry.memberOpenid) + ' · ' + (entry.date || ''), [
        entry.fortune || '',
      ]))
    })
  }

  function describeRequest(req) {
    var p = req.payload || {}
    if (req.kind === 'features') {
      return '打开：' + ((p.unblock || []).map(function (key) { return FEATURE_LABELS[key] || key }).join('、') || '无')
    }
    if (req.kind === 'welcome') return '开启入群欢迎，文案：' + (p.text || '（空）')
    if (req.kind === 'manager') return '代管：' + (p.name || String(p.memberOpenid || '').slice(-6))
    if (req.kind === 'joinAnswer') return '问题：' + (p.question || '（未填写）') + ' · 答案：' + (p.answer || '')
    if (req.kind === 'joinLevel') return '按 QQ 等级自动同意 · Lv ' + (p.minLevel || 30) + (p.enabled === true ? '' : '（关闭）')
    if (req.kind === 'joinStar') return 'star 审核 · ' + (p.repoUrl || '') + (p.enabled === true ? '' : '（关闭）')
    if (req.kind === 'cleanup') return '开启清理 · ' + (p.time || '03:00') + ' · 未发言 ' + (p.days || 30) + ' 天'
    if (req.kind === 'joinVerifyFail') {
      return p.failAction === 'mute' ? '验证失败改为禁言 ' + (p.muteMinutes || 60) + ' 分钟' : '验证失败改为踢出本群'
    }
    if (req.kind === 'joinVerifySettings') {
      return '验证方式改为' + (p.method === 'button' ? '点击按钮' : '发送数字') + ' · 新人入群后' + (p.muteOnJoin === 'mute30d' ? '直接禁言 30 天' : '不禁言')
    }
    if (req.kind === 'joinVerifySecond') return '开启人机二次验证（第一次验证超时后，点旧验证按钮重新发验证码；第二次验证失败直接踢出本群）'
    return '开启'
  }

  function renderSettings() {
    // 连接与模型
    if (state.credential) {
      if (document.activeElement !== $('cfgAppId')) $('cfgAppId').value = state.credential.appId || ''
      $('cfgAppSecret').placeholder = state.credential.configured ? '已保存，留空表示不修改' : '在开放平台复制'
    }
    if (document.activeElement !== $('cfgProvider')) $('cfgProvider').value = (state.model && state.model.provider) || ''
    if (document.activeElement !== $('cfgModel')) $('cfgModel').value = (state.model && state.model.model) || ''
    if (document.activeElement !== $('cfgPersona')) $('cfgPersona').value = state.persona || ''
    if (state.limits) {
      if (document.activeElement !== $('cfgDailyLimit')) $('cfgDailyLimit').value = state.limits.dailyLimit || 0
      if (document.activeElement !== $('cfgQuietStart')) $('cfgQuietStart').value = state.limits.quietHoursStart || '23:00'
      if (document.activeElement !== $('cfgQuietEnd')) $('cfgQuietEnd').value = state.limits.quietHoursEnd || '08:00'
    }
    $('cfgHint').textContent = '凭据来源：' + ((state.credential && state.credential.source) || '无')
      + ' · 模型可用：' + ((state.model && state.model.available) ? '是' : '否')

    // 通道
    var chat = state.chat || {}
    var chatBadge = $('chatBadge')
    chatBadge.textContent = chat.state === 'connected' ? '已连接' : (chat.enabled ? '已启用未连接' : '未启用')
    chatBadge.className = 'badge' + (chat.state === 'connected' ? ' on' : ' off')
    $('chatStats').textContent = '收到 ' + (chat.messages || 0) + ' 条 · 回复 ' + (chat.replies || 0) + ' 条'
      + (chat.connectedAt ? ' · 连接于 ' + fmtTime(chat.connectedAt) : '')
    if (document.activeElement !== $('chatPersona')) $('chatPersona').value = chat.persona || ''
    if (document.activeElement !== $('chatAgentPersona')) $('chatAgentPersona').value = chat.agentPersona || ''
    if (document.activeElement !== $('chatUseQa')) $('chatUseQa').checked = chat.useQa !== false
    $('chatToggle').textContent = chat.enabled ? '停止通道' : '启用通道'

    // 远程网页
    if (state.remote) {
      if (document.activeElement !== $('remoteEnabled')) $('remoteEnabled').checked = state.remote.enabled === true
      if (document.activeElement !== $('remotePort')) $('remotePort').value = state.remote.port || 8788
      if (document.activeElement !== $('remoteToken')) $('remoteToken').value = state.remote.token || ''
      if (document.activeElement !== $('remotePublicUrl')) $('remotePublicUrl').value = state.remote.publicUrl || ''
      $('remoteStatus').textContent = (state.remote.running ? '运行中 · 端口 ' + state.remote.port : '未运行')
        + ' · 已处理请求 ' + (state.remote.requests || 0)
        + (state.remote.lastError ? ' · ' + state.remote.lastError : '')
      var urls = $('remoteUrls')
      urls.innerHTML = ''
      ;(state.remote.publicUrls || []).forEach(function (url) {
        urls.appendChild(itemRow('固定公网地址（手机书签用）', [url], [btn('复制', 'sm ghost', function () { copyText(url, 'remoteNotice') })]))
      })
      ;(state.remote.urls || []).forEach(function (url) {
        urls.appendChild(itemRow('局域网地址', [url], [btn('复制', 'sm ghost', function () { copyText(url, 'remoteNotice') })]))
      })
    }

    // OneBot
    if (state.napcat) {
      if (document.activeElement !== $('napcatEnabled')) $('napcatEnabled').checked = state.napcat.enabled === true
      if (document.activeElement !== $('napcatWsUrl')) $('napcatWsUrl').value = state.napcat.wsUrl || 'ws://127.0.0.1:3001'
      var nc = state.napcat
      var oneBotOnline = nc.connected === true ? (nc.online === true ? '在线' : '已连接/OneBot 未就绪') : null
      $('napcatStatus').textContent = '状态：' + (oneBotOnline !== null ? oneBotOnline : (nc.running === true ? '连接中/未连接' : '未启用'))
        + (nc.loginNickname ? ' · 登录：' + nc.loginNickname : '')
        + (nc.oneBotVersion && (nc.oneBotVersion.appName || nc.oneBotVersion.appVersion)
          ? ' · ' + [nc.oneBotVersion.appName, nc.oneBotVersion.appVersion].filter(Boolean).join(' ')
          : '')
        + (nc.levelsCached ? ' · 已缓存 ' + nc.levelsCached + ' 个 QQ 等级' : '')
        + (nc.lastError ? ' · ' + nc.lastError : '')
      $('napcatSyncBtn').disabled = nc.connected !== true
      $('napcatRecoverBtn').disabled = nc.connected !== true
    }

    // 云端 / GitHub
    if (state.cloud) {
      if (document.activeElement !== $('cloudEnabled')) $('cloudEnabled').checked = state.cloud.enabled === true
      if (document.activeElement !== $('cloudAuto')) $('cloudAuto').checked = state.cloud.auto === true
      if (document.activeElement !== $('cloudUrl')) $('cloudUrl').value = state.cloud.url || ''
      if (document.activeElement !== $('cloudUser')) $('cloudUser').value = state.cloud.user || ''
      $('cloudPass').placeholder = state.cloud.hasPassword ? '密码已保存，留空不改' : 'WebDAV 密码'
      $('cloudStatus').textContent = (state.cloud.lastAt ? '最近同步：' + fmtTime(state.cloud.lastAt) + ' · ' + (state.cloud.lastAction || '') : '还没有同步记录')
        + (state.cloud.lastError ? ' · ' + state.cloud.lastError : '')
    }
    if (state.github) {
      if (document.activeElement !== $('ghEnabled')) $('ghEnabled').checked = state.github.enabled === true
      if (document.activeElement !== $('ghAuto')) $('ghAuto').checked = state.github.auto === true
      if (document.activeElement !== $('ghOwner')) $('ghOwner').value = state.github.owner || ''
      if (document.activeElement !== $('ghRepo')) $('ghRepo').value = state.github.repo || ''
      $('ghToken').placeholder = state.github.hasToken ? 'token 已保存，留空不改' : 'GitHub token（repo/contents 权限）'
      $('ghStatus').textContent = (state.github.lastAt ? '最近同步：' + fmtTime(state.github.lastAt) + ' · ' + (state.github.lastFile || state.github.lastAction || '') : '还没有同步记录')
        + (state.github.lastError ? ' · ' + state.github.lastError : '')
    }
    $('updateVersion').textContent = '当前版本：' + (state.version || '未知')

    // 会话目标
    var targetList = $('targetList')
    targetList.innerHTML = ''
    var targets = state.targets || []
    if (targets.length === 0) empty(targetList, '还没有目标。点「导入已知会话」，或手动粘贴 openid。')
    targets.forEach(function (t) {
      targetList.appendChild(itemRow(t.name + ' · ' + (t.scope === 'group' ? '群聊' : '私聊'), [t.id + ' · ' + t.openid], [
        btn('移除', 'sm danger', function () {
          act('/api/targets', { action: 'remove', id: t.id }, 'targetNotice', '已移除')
        }),
      ]))
    })

    $('remoteInfo').textContent = '远程服务：' + (state.remote ? (state.remote.running ? '运行中 · 端口 ' + state.remote.port : '未运行') : '未知')
      + ' · 回复日志：' + (state.replyLogPath || '')
  }

  function renderLogs() {
    var logList = $('logList')
    logList.innerHTML = ''
    var entries = state.log || []
    if (entries.length === 0) empty(logList, '还没有记录')
    entries.forEach(function (e) {
      logList.appendChild(itemRow((e.atLabel || fmtTime(e.at)) + ' · ' + (e.name || '') + ' · ' + (e.kind || ''), [e.text || '']))
    })
    var chatLogList = $('chatLogList')
    chatLogList.innerHTML = ''
    var chats = state.chatLog || []
    if (chats.length === 0) empty(chatLogList, '还没有 QQ 对话')
    chats.forEach(function (e) {
      chatLogList.appendChild(itemRow((e.atLabel || fmtTime(e.at)) + ' · ' + (e.askerName || e.asker || '成员') + ' · ' + (e.source || ''), [
        '问：' + (e.question || ''),
        '答：' + (e.answer || ''),
      ]))
    })
    var chatBox = $('chatBox')
    chatBox.innerHTML = ''
    if (tryChat.length === 0) empty(chatBox, '试聊记录是临时的，刷新页面就清空')
    tryChat.forEach(function (m) {
      chatBox.appendChild(itemRow(m.role === 'assistant' ? '助手' : '我', [m.text]))
    })
  }

  // ── 动作 ────────────────────────────────────────────────────────────────
  function copyText(text, noticeId) {
    if (!navigator.clipboard || !navigator.clipboard.writeText) {
      notice(noticeId, '当前浏览器不支持自动复制，请手动复制：' + text, 'err')
      return
    }
    navigator.clipboard.writeText(text).then(function () {
      notice(noticeId, '已复制：' + text, 'ok')
    }, function () { notice(noticeId, '复制失败，请手动复制', 'err') })
  }

  function decideJoin(entry, action) {
    var memberId = entry.member_openid || entry.memberOpenid || ''
    var groupId = entry.group_openid || entry.groupOpenid || ''
    act('/api/group-admin', {
      action: action,
      groupOpenid: groupId,
      memberOpenid: memberId,
      joinRequestId: entry.join_request_id || entry.joinRequestId || '',
      operator: ($('operatorName').value || '').trim() || '管理员',
    }, 'joinNotice', action === 'approve' ? '已通过' : '已拒绝')
  }

  async function sendText() {
    var text = $('text').value.trim()
    if (!text) { notice($('sendNotice'), '先写点内容', 'err'); return }
    $('sendBtn').disabled = true
    try {
      await post('/api/send', { targetId: $('target').value, text: text, mention: $('mention').value })
      $('text').value = ''
      notice($('sendNotice'), '已发送', 'ok')
    } catch (e) { notice($('sendNotice'), e.message, 'err') } finally { $('sendBtn').disabled = false }
  }
  async function generate() {
    $('genBtn').disabled = true
    try {
      var data = await post('/api/generate', { targetId: $('target').value, topic: $('text').value.trim(), mention: $('mention').value })
      $('text').value = data.text || ''
      notice($('sendNotice'), 'DeepSeek 写好了，可直接发', 'ok')
    } catch (e) { notice($('sendNotice'), e.message, 'err') } finally { $('genBtn').disabled = false }
  }
  async function sendMedia() {
    if (!mediaFile) { notice($('mediaNotice'), '先选本地文件', 'err'); return }
    $('mediaBtn').disabled = true
    try {
      await post('/api/media', {
        targetId: $('target').value, type: mediaFile.type, data: mediaFile.data,
        fileName: mediaFile.name, caption: $('mediaCaption').value, mention: $('mention').value,
      })
      mediaFile = null
      $('mediaHint').textContent = '未选择文件'
      $('mediaCaption').value = ''
      notice($('mediaNotice'), '媒体已发送', 'ok')
    } catch (e) { notice($('mediaNotice'), e.message, 'err') } finally { $('mediaBtn').disabled = false }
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
      if (file.size > 20 * 1024 * 1024) { notice($('mediaNotice'), '图片太大（超过 20MB）', 'err'); event.target.value = ''; return }
      $('mediaHint').textContent = '正在压缩图片…'
      compressImage(file, 1600, 0.85, 1.6 * 1024 * 1024).then(function (compressed) {
        if (!compressed) {
          notice($('mediaNotice'), '这个图片格式浏览器读不了，请换 JPG / PNG', 'err')
          $('mediaHint').textContent = '未选择文件'
          event.target.value = ''
          return
        }
        if (compressed.size > 5 * 1024 * 1024) {
          notice($('mediaNotice'), '压缩后仍超过 5MB', 'err')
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
    if (file.size > 5 * 1024 * 1024) { notice($('mediaNotice'), '文件超过 5MB', 'err'); event.target.value = ''; return }
    var reader = new FileReader()
    reader.onload = function () {
      mediaFile = { name: file.name, type: type, data: String(reader.result || '') }
      $('mediaHint').textContent = '已选：' + file.name
    }
    reader.readAsDataURL(file)
  }

  $('annImage').onchange = function (event) {
    var file = event.target.files && event.target.files[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) { notice($('annNotice'), '图片超过 5MB', 'err'); event.target.value = ''; return }
    var reader = new FileReader()
    reader.onload = function () {
      annImage = { data: String(reader.result || ''), name: file.name }
      notice($('annNotice'), '已选图片：' + file.name, 'ok')
    }
    reader.readAsDataURL(file)
  }

  async function syncMembers() {
    var selected = selectedTarget()
    if (!selected || selected.scope !== 'group') { notice($('sendNotice'), '先在发送目标里选一个群聊', 'err'); return }
    $('memberSync').disabled = true
    try {
      var result = await post('/api/membersSync', { groupOpenid: selected.openid })
      mentionMembers = {}
      mentionLoading = {}
      notice($('sendNotice'), result && result.viaNapcat
        ? '已同步全部 ' + (result.groupsSynced || 0) + ' 个群：OneBot 共 ' + (result.totalNapcatMembers || 0) + ' 人，本群 ' + (result.napcatMembers || 0) + ' 人，本次补全 ' + (result.synced || 0) + ' 项'
          + (result.matchedGroup === false ? '（该群未在 OneBot 中匹配到）' : '')
        : '已同步群成员：' + ((result && result.synced) || 0) + ' 人', 'ok')
      loadMemberRoster(selected.openid)
    } catch (e) {
      notice($('sendNotice'), e.message, 'err')
    } finally { $('memberSync').disabled = false }
  }

  function loadMemberRoster(groupOpenid) {
    if (!groupOpenid) return
    post('/api/napcatRoster', { groupOpenid })
      .then(function (result) {
        memberRoster = (result && result.members) || []
        renderMemberRoster()
      })
      .catch(function (e) { notice($('sendNotice'), e.message, 'err') })
  }

  function clearMemberRecords() {
    var selected = selectedTarget()
    if (!selected || selected.scope !== 'group') { notice($('sendNotice'), '先在发送目标里选一个群聊', 'err'); return }
    if (!confirm('只清空该群的本地成员记录（不踢人、不影响群成员），确定？')) return
    $('memberClear').disabled = true
    post('/api/groupAdmin', { action: 'members-clear', groupOpenid: selected.openid })
      .then(function (result) {
        mentionMembers = {}
        mentionLoading = {}
        notice($('sendNotice'), '已清空本群成员记录 ' + ((result && result.cleared) || 0) + ' 条', 'ok')
      })
      .catch(function (e) { notice($('sendNotice'), e.message, 'err') })
      .finally(function () { $('memberClear').disabled = false })
  }

  function memberAction(action) {
    var groupOpenid = $('memberGroup').value
    var memberOpenid = $('memberOpenid').value.trim()
    if (!groupOpenid) { notice($('memberNotice'), '先选一个群聊', 'err'); return }
    if (!memberOpenid) { notice($('memberNotice'), '先填成员 openid', 'err'); return }
    if (action === 'kick' && !confirm('确定把该成员踢出本群？')) return
    act('/api/group-admin', {
      action: action, groupOpenid: groupOpenid, memberOpenid: memberOpenid,
      minutes: Number($('muteMinutes').value) || 60,
    }, 'memberNotice', action === 'kick' ? '已踢出' : (action === 'mute' ? '已禁言' : '已解除禁言'))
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
  function saveGroupFeatures(enabled) {
    var current = currentFeatureGroup()
    if (!current) { notice($('featureNotice'), '先选一个群聊', 'err'); return }
    act('/api/groupBlock', { action: 'save', groupOpenid: current.groupOpenid, enabled: enabled }, 'featureNotice',
      enabled.length > 0 ? '已开启：' + enabled.map(function (key) { return FEATURE_LABELS[key] || key }).join('、') : '已关闭该群全部功能（获取信息 / 群管理仍可用）')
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

  // ── 事件绑定 ────────────────────────────────────────────────────────────
  $('loginBtn').onclick = async function () {
    var value = $('tokenInput').value.trim()
    if (!value) return
    var kind = await jumpToGroupPage(value)
    if (kind === 'group') return
    if (kind === 'expired') { showLogin('这个分群网页链接已过期，请让管理员重新生成'); return }
    token = value
    localStorage.setItem('qqf_remote_token', token)
    loadState(false)
  }
  $('tokenInput').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') { event.preventDefault(); $('loginBtn').click() }
  })
  $('logoutBtn').onclick = function () {
    localStorage.removeItem('qqf_remote_token')
    token = ''
    showLogin('')
  }
  $('refreshBtn').onclick = function () { loadState(true) }

  document.querySelectorAll('.tab').forEach(function (tabBtn) {
    tabBtn.onclick = function () {
      activeTab = tabBtn.dataset.tab
      document.querySelectorAll('.tab').forEach(function (b) { b.classList.toggle('on', b === tabBtn) })
      ;['overview', 'send', 'auto', 'manage', 'features', 'settings', 'logs'].forEach(function (name) {
        $('pane-' + name).classList.toggle('hidden', name !== activeTab)
      })
      render()
      if (activeTab === 'settings') loadOnebotLogin()
    }
  })

  // 发送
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
    var selected = selectedTarget()
    if (!selected || selected.scope !== 'group') { notice($('sendNotice'), '先在发送目标里选一个群聊', 'err'); return }
    loadMemberRoster(selected.openid)
  }

  // 自动
  $('autoSave').onclick = function () {
    act('/api/auto', {
      enabled: $('autoEnabled').checked,
      targetId: $('autoTarget').value,
      intervalMinutes: Number($('autoInterval').value),
      topics: $('autoTopics').value,
    }, 'autoNotice', '已保存')
  }
  $('autoNow').onclick = function () {
    $('autoNow').disabled = true
    post('/api/auto', { run: true })
      .then(function (d) { notice($('autoNotice'), d.text ? '已发：' + d.text : '已触发', 'ok') })
      .catch(function (e) { notice($('autoNotice'), e.message, 'err') })
      .then(function () { $('autoNow').disabled = false })
  }
  $('qaTriggerSave').onclick = function () {
    act('/api/qa', { action: 'trigger-mode', mode: $('qaTriggerMode').value }, 'qaTriggerNotice', '已保存触发方式')
  }
  $('qaRefresh').onclick = function () { loadState(true) }
  $('qaAdd').onclick = function () {
    var body = {
      action: qaEditingId ? 'update' : 'add',
      question: $('qaQuestion').value,
      answer: $('qaAnswer').value,
      keywords: $('qaKeywords').value,
    }
    if (qaEditingId) body.id = qaEditingId
    act('/api/qa', body, 'qaNotice', qaEditingId ? '已更新' : '已添加').then(function () {
      qaEditingId = ''
      $('qaQuestion').value = ''
      $('qaAnswer').value = ''
      $('qaKeywords').value = ''
      render()
    }).catch(function () {})
  }
  $('qaCancelEdit').onclick = function () {
    qaEditingId = ''
    $('qaQuestion').value = ''
    $('qaAnswer').value = ''
    $('qaKeywords').value = ''
    $('qaEditHint').textContent = '新问答'
  }
  $('qaLookupBtn').onclick = function () {
    var question = $('qaLookup').value.trim()
    if (!question) { $('qaLookupResult').textContent = '先写一句话'; return }
    post('/api/qa', { action: 'lookup', question: question })
      .then(function (result) {
        var match = result.match
        $('qaLookupResult').textContent = match
          ? '命中：' + match.question + ' → ' + match.answer + '（相似度 ' + Math.round((match.score || 0) * 100) + '%）'
          : '没有命中任何问答'
      })
      .catch(function (e) { $('qaLookupResult').textContent = e.message })
  }

  // 群管理
  $('joinsRefresh').onclick = function () {
    var first = groupTargets()[0]
    if (!first) { notice($('joinNotice'), '先添加一个群聊目标', 'err'); return }
    act('/api/group-admin', { action: 'list', groupOpenid: first.openid }, 'joinNotice', '已刷新')
  }
  $('muteBtn').onclick = function () { memberAction('mute') }
  $('unmuteBtn').onclick = function () { memberAction('unmute') }
  $('kickBtn').onclick = function () { memberAction('kick') }

  $('welcomeSave').onclick = function () {
    act('/api/config', {
      welcomeEnabled: $('welcomeEnabled').checked,
      welcomeText: $('welcomeText').value,
      welcomeGroups: $('welcomeGroups').value.split(/[\n,，、\s]+/).filter(Boolean),
      joinNoticeEnabled: $('joinNoticeEnabled').checked,
      joinNoticeAvatar: $('joinNoticeAvatar').checked,
    }, 'welcomeNotice', '已保存全局默认')
  }
  $('starTextsSave').onclick = function () {
    act('/api/joinStarTexts', {
      needUsername: $('starNeedUser').value,
      userMissing: $('starUserMissing').value,
      needStar: $('starNeedStar').value,
    }, 'joinStarNotice', '已保存提示文案')
  }
  $('wlIntervalSave').onclick = function () {
    act('/api/joinWhitelist', { action: 'save-interval', intervalMinutes: Number($('wlInterval').value) || 5 }, 'joinWhitelistNotice', '已保存刷新间隔')
  }
  $('modSave').onclick = function () {
    act('/api/config', {
      moderationEnabled: $('modEnabled').checked,
      bannedWords: $('modWords').value.split(/[\n,，、]+/).map(function (w) { return w.trim() }).filter(Boolean),
      moderationGroups: readChecks($('modGroups'), 'data-mod-group'),
      contentFilterAi: $('modContentAi').checked,
      moderationMuteMinutes: Number($('modMute').value) || 10,
      moderationMuteAfter: Number($('modMuteAfter').value),
      moderationKickAfter: Number($('modKickAfter').value),
    }, 'modNotice', '已保存违禁词设置')
  }
  $('strikesReset').onclick = function () {
    act('/api/moderation', { action: 'reset' }, 'modNotice', '已全部重置')
  }
  $('blockAdd').onclick = function () {
    act('/api/blocklist', {
      action: 'add', groupOpenid: $('blockGroup').value,
      memberOpenid: $('blockMember').value.trim(), name: $('blockName').value.trim(),
    }, 'blockNotice', '已屏蔽').then(function () {
      $('blockMember').value = ''
      $('blockName').value = ''
    }).catch(function () {})
  }
  $('mentionAdd').onclick = function () {
    act('/api/blocklist', {
      action: 'add-mention', groupOpenid: $('blockGroup').value,
      memberOpenid: $('mentionMember').value.trim(), name: $('mentionName').value.trim(),
    }, 'mentionNotice', '已屏蔽 @').then(function () {
      $('mentionMember').value = ''
      $('mentionName').value = ''
    }).catch(function () {})
  }
  $('ownerSave').onclick = function () {
    act('/api/owner', { ownerOpenid: $('ownerOpenid').value.trim() }, 'ownerNotice', '已保存主人')
  }
  $('gmAdd').onclick = function () {
    act('/api/groupManagers', {
      action: 'save', groupOpenid: $('gmGroup').value,
      memberOpenid: $('gmMember').value.trim(), name: $('gmName').value.trim(),
    }, 'ownerNotice', '已添加代管').then(function () {
      $('gmMember').value = ''
      $('gmName').value = ''
    }).catch(function () {})
  }
  $('jvFailSave').onclick = function () {
    act('/api/config', {
      joinVerifyEnabled: $('jvEnabled').checked,
      joinVerifyGroups: readChecks($('jvGroups'), 'data-jv-group'),
      joinVerifyFailAction: $('jvFailAction').value,
      joinVerifyMuteMinutes: Math.max(1, Math.min(43200, Number($('jvFailMinutes').value) || 60)),
      joinVerifyMethod: $('jvMethod').value === 'button' ? 'button' : 'code',
      joinVerifyMuteOnJoin: $('jvMuteOnJoin').value === 'mute30d' ? 'mute30d' : 'none',
      joinVerifySecondEnabled: $('jvSecondEnabled').checked,
      joinVerifySecondGroups: readChecks($('jvSecondGroups'), 'data-jv-second-group'),
    }, 'jvNotice', '已保存验证设置')
  }
  $('jvCancel').onclick = function () {
    if (!confirm('取消全部待验证成员？下一位入群仍会验证。')) return
    post('/api/joinVerifyCancel', {})
      .then(function (result) { notice($('jvNotice'), '已取消 ' + (result.cancelled || 0) + ' 个待验证成员', 'ok') })
      .catch(function (e) { notice($('jvNotice'), e.message, 'err') })
  }
  $('clSave').onclick = function () {
    act('/api/config', {
      inactiveCleanupEnabled: $('clEnabled').checked,
      inactiveCleanupGroups: readChecks($('clGroups'), 'data-cl-group'),
      inactiveCleanupMode: $('clMode').value,
      inactiveCleanupTime: $('clTime').value || '03:00',
      inactiveCleanupEveryDays: Number($('clEveryDays').value) || 7,
      inactiveCleanupMonthDay: Number($('clMonthDay').value) || 1,
      inactiveCleanupDays: Number($('clDays').value) || 30,
      inactiveCleanupMaxLevel: Number($('clMaxLevel').value) || 0,
    }, 'clNotice', '已保存清理设置')
  }
  $('clRun').onclick = function () {
    $('clRun').disabled = true
    post('/api/cleanupRun', { action: 'run' })
      .then(function (result) {
        var groups = result.results || []
        notice($('clNotice'), groups.length === 0 ? '没有需要处理的群' : '已检查 ' + groups.length + ' 个群', groups.some(function (i) { return i.error }) ? 'err' : 'ok')
      })
      .catch(function (e) { notice($('clNotice'), e.message, 'err') })
      .finally(function () { $('clRun').disabled = false })
  }
  $('joinDetectSave').onclick = function () {
    act('/api/joinDetect', { source: $('joinDetectSource').value }, 'joinDetectNotice',
      '已保存：' + ($('joinDetectSource').value === 'onebot' ? 'OneBot 事件' : '官方机器人事件'))
  }
  $('permCheckBtn').onclick = function () {
    var groupOpenid = $('permCheckGroup').value
    if (!groupOpenid) { notice($('permCheckNotice'), '先添加一个群聊目标', 'err'); return }
    $('permCheckBtn').disabled = true
    $('permCheckResult').textContent = '检测中…'
    post('/api/permissionCheck', { groupOpenid: groupOpenid })
      .then(function (result) {
        var info = (result && (result.result || result)) || {}
        $('permCheckResult').textContent = info.text || '（没有返回内容）'
        notice($('permCheckNotice'), info.ok ? '权限正常' : '发现问题，见下方清单', info.ok ? 'ok' : 'err')
      })
      .catch(function (e) {
        notice($('permCheckNotice'), e.message, 'err')
        $('permCheckResult').textContent = ''
      })
      .finally(function () { $('permCheckBtn').disabled = false })
  }
  $('infoBtn').onclick = function () {
    var groupOpenid = $('infoGroup').value
    if (!groupOpenid) { notice($('infoNotice'), '先添加一个群聊目标', 'err'); return }
    post('/api/groupInfo', { groupOpenid: groupOpenid })
      .then(function (result) { $('infoResult').textContent = result.text || '（空）' })
      .catch(function (e) { notice($('infoNotice'), e.message, 'err') })
  }

  // 群功能
  $('featureGroup').onchange = function () { render() }
  $('featureSave').onclick = function () { saveGroupFeatures(readFeatureChecks()) }
  $('featureAllOff').onclick = function () { saveGroupFeatures([]) }
  $('gpGroup').onchange = function () { render() }
  $('gpSave').onclick = function () {
    act('/api/groupPages', {
      action: 'save',
      groupOpenid: $('gpGroup').value,
      token: $('gpToken').value.trim(),
      expiresAt: $('gpExpires').value ? $('gpExpires').value + 'T23:59:59' : '',
      say: $('gpSay').checked,
      joinApprove: $('gpJoinApprove').checked,
      memberManage: $('gpMemberManage').checked,
      settings: $('gpSettings').checked,
    }, 'gpNotice', '已保存分群网页').then(function (result) {
      var page = ((result.state && result.state.groupPages) || []).filter(function (item) { return item.groupOpenid === $('gpGroup').value })[0]
      if (page && page.url) $('gpUrl').textContent = page.url
    }).catch(function () {})
  }
  $('gpCopy').onclick = function () {
    var url = $('gpUrl').textContent
    if (!url || url.indexOf('http') !== 0) { notice($('gpNotice'), '这个群还没有链接', 'err'); return }
    copyText(url, 'gpNotice')
  }
  $('gpRemove').onclick = function () {
    if (!confirm('删除这个群的分群网页？链接会立刻失效。')) return
    act('/api/groupPages', { action: 'remove', groupOpenid: $('gpGroup').value }, 'gpNotice', '已删除分群网页')
  }
  $('boardAdd').onclick = function () {
    act('/api/boards', { action: 'add', name: $('boardName').value.trim(), targetIds: boardPick.slice(0, 3) }, 'boardNotice', '已添加板块').then(function () {
      $('boardName').value = ''
      boardPick = []
      render()
    }).catch(function () {})
  }
  $('paPublish').onclick = function () {
    var text = $('paText').value.trim()
    if (!text) { notice($('paNotice'), '公告内容不能为空', 'err'); return }
    act('/api/pageAnnouncements', { action: 'add', text: text, mode: $('paMode').value, groups: paPick.slice() }, 'paNotice', '已发布到分群网页').then(function () {
      $('paText').value = ''
      paPick = []
      render()
    }).catch(function () {})
  }
  $('annSave').onclick = function () {
    if (annPick.length === 0) { notice($('annNotice'), '至少选一个群', 'err'); return }
    var body = {
      action: 'save',
      name: $('annName').value.trim(),
      groupOpenids: annPick.slice(),
      date: $('annDate').value || '',
      time: $('annTime').value || '09:00',
      text: $('annText').value,
    }
    if (annEditing) body.id = annEditing
    if (annImage) {
      body.imageData = annImage.data
      body.imageName = annImage.name
    }
    act('/api/announcements', body, 'annNotice', '已保存公告').then(function () {
      annEditing = ''
      annImage = null
      $('annName').value = ''
      $('annText').value = ''
      $('annDate').value = ''
      annPick = []
      render()
    }).catch(function () {})
  }
  $('annCancel').onclick = function () {
    annEditing = ''
    annImage = null
    $('annName').value = ''
    $('annText').value = ''
    $('annDate').value = ''
    annPick = []
    render()
  }
  $('fortuneSave').onclick = function () {
    act('/api/config', {
      fortuneEnabled: $('fortuneEnabled').checked,
      fortuneGroups: readChecks($('fortuneGroups'), 'data-fortune-group'),
    }, 'fortuneNotice', '已保存运势设置')
  }

  // 设置
  $('cfgSave').onclick = function () {
    var body = {
      provider: $('cfgProvider').value.trim(),
      model: $('cfgModel').value.trim(),
      persona: $('cfgPersona').value,
      dailyLimit: Number($('cfgDailyLimit').value) || 0,
      quietHoursStart: $('cfgQuietStart').value || '23:00',
      quietHoursEnd: $('cfgQuietEnd').value || '08:00',
    }
    var appId = $('cfgAppId').value.trim()
    var appSecret = $('cfgAppSecret').value.trim()
    if (appId) body.appId = appId
    if (appSecret) body.appSecret = appSecret
    act('/api/config', body, 'cfgNotice', '设置已保存，立即生效').then(function () {
      $('cfgAppSecret').value = ''
      render()
    }).catch(function () {})
  }
  $('resetAccountBtn').onclick = function () {
    if (!confirm('只有换了 QQ 机器人账号（AppID 变了）才需要点：会清空本地的群列表、成员、签到、入群申请和处罚记录（不影响 QQ 群本身）。继续？')) return
    post('/api/resetAccount', { confirm: true })
      .then(function (result) {
        notice($('cfgNotice'), '已清理旧账号数据：群 ' + ((result.cleared && result.cleared.targets) || 0)
          + '、成员 ' + ((result.cleared && result.cleared.members) || 0) + '、签到 ' + ((result.cleared && result.cleared.checkins) || 0), 'ok')
      })
      .catch(function (e) { notice($('cfgNotice'), e.message, 'err') })
  }
  $('chatToggle').onclick = function () {
    var enabling = !(state.chat && state.chat.enabled === true)
    act('/api/channel', {
      enabled: enabling, confirm: true,
      persona: $('chatPersona').value,
      agentPersona: $('chatAgentPersona').value,
      useQa: $('chatUseQa').checked,
    }, 'chatNotice', enabling ? '通道已启用' : '通道已停止')
  }
  $('chatSave').onclick = function () {
    act('/api/channel', {
      enabled: state.chat && state.chat.enabled === true,
      confirm: true,
      persona: $('chatPersona').value,
      agentPersona: $('chatAgentPersona').value,
      useQa: $('chatUseQa').checked,
    }, 'chatNotice', '已保存对话设置')
  }
  $('remoteSave').onclick = function () {
    // 🔒 只切启用/停止；端口/token/公网地址是固定链接，绝不提交修改
    act('/api/remoteSettings', {
      enabled: $('remoteEnabled').checked,
    }, 'remoteNotice', $('remoteEnabled').checked ? '远程网页已启用' : '远程网页已停止')
  }
  $('napcatSave').onclick = function () {
    act('/api/config', {
      napcatSyncEnabled: $('napcatEnabled').checked,
      napcatWsUrl: $('napcatWsUrl').value.trim(),
    }, 'napcatNotice', 'OneBot 设置已保存')
  }
  $('napcatSyncBtn').onclick = function () {
    $('napcatSyncBtn').disabled = true
    post('/api/napcatSync', {})
      .then(function (result) {
        var unmatched = (result && result.unmatched) || []
        notice($('napcatNotice'), '已补全 ' + ((result && result.updated) || 0) + ' 个成员昵称'
          + (unmatched.length > 0 ? '（' + unmatched.length + ' 个群未匹配）' : ''), 'ok')
      })
      .catch(function (e) { notice($('napcatNotice'), e.message, 'err') })
      .finally(function () { $('napcatSyncBtn').disabled = false })
  }
  $('napcatRecoverBtn').onclick = function () {
    $('napcatRecoverBtn').disabled = true
    post('/api/napcatRecover', {})
      .then(function () { notice($('napcatNotice'), '已重新检查 OneBot', 'ok') })
      .catch(function (e) { notice($('napcatNotice'), e.message, 'err') })
      .finally(function () { $('napcatRecoverBtn').disabled = false })
  }
  $('cloudSave').onclick = function () {
    var body = {
      action: 'save',
      enabled: $('cloudEnabled').checked,
      auto: $('cloudAuto').checked,
      url: $('cloudUrl').value.trim(),
      user: $('cloudUser').value.trim(),
    }
    if ($('cloudPass').value) body.password = $('cloudPass').value
    act('/api/cloud', body, 'cloudNotice', '云端同步设置已保存').then(function () {
      $('cloudPass').value = ''
    }).catch(function () {})
  }
  ;['test', 'push', 'pull'].forEach(function (action) {
    var id = action === 'test' ? 'cloudTest' : (action === 'push' ? 'cloudPush' : 'cloudPull')
    $(id).onclick = function () {
      $(id).disabled = true
      post('/api/cloud', { action: action })
        .then(function () {
          notice($('cloudNotice'), action === 'test' ? '连接正常' : (action === 'push' ? '已上传到云端' : '已从云端恢复'), 'ok')
        })
        .catch(function (e) { notice($('cloudNotice'), e.message, 'err') })
        .finally(function () { $(id).disabled = false })
    }
  })
  $('ghSave').onclick = function () {
    var body = {
      action: 'save',
      enabled: $('ghEnabled').checked,
      auto: $('ghAuto').checked,
      owner: $('ghOwner').value.trim(),
      repo: $('ghRepo').value.trim(),
    }
    if ($('ghToken').value) body.token = $('ghToken').value
    act('/api/github', body, 'ghNotice', 'GitHub 同步设置已保存').then(function () {
      $('ghToken').value = ''
    }).catch(function () {})
  }
  $('ghPush').onclick = function () {
    $('ghPush').disabled = true
    post('/api/github', { action: 'push' })
      .then(function (result) {
        var r = result.result || {}
        notice($('ghNotice'), '同步完成：' + (r.synced || 0) + ' / ' + (r.total || 0) + ' 个文件有更新', 'ok')
      })
      .catch(function (e) { notice($('ghNotice'), e.message, 'err') })
      .finally(function () { $('ghPush').disabled = false })
  }
  $('updateCheck').onclick = function () { runUpdate(false) }
  $('updateDownload').onclick = function () { runUpdate(true) }
  function runUpdate(download) {
    $('updateCheck').disabled = true
    $('updateDownload').disabled = true
    post('/api/update', { action: download ? 'download' : 'check' })
      .then(function (result) {
        var info = result.result || {}
        var box = $('updateInfo')
        box.innerHTML = ''
        box.appendChild(itemRow('最新版本：' + (info.latest || '未知') + (info.hasUpdate ? '（有更新）' : '（已是最新）'), [
          info.notes || '',
          info.file ? '已下载到：' + info.file : '',
          info.installHint || '',
          info.url || '',
        ]))
        notice($('updateNotice'), download ? '更新包已下载' : (info.hasUpdate ? '发现新版本 ' + info.latest : '已经是最新版本'), 'ok')
      })
      .catch(function (e) { notice($('updateNotice'), e.message, 'err') })
      .finally(function () {
        $('updateCheck').disabled = false
        $('updateDownload').disabled = false
      })
  }
  $('targetAdd').onclick = function () {
    act('/api/targets', {
      action: 'add', scope: $('targetScope').value,
      openid: $('targetOpenid').value.trim(), name: $('targetName').value.trim(),
    }, 'targetNotice', '已添加目标').then(function () {
      $('targetOpenid').value = ''
      $('targetName').value = ''
    }).catch(function () {})
  }
  $('targetImport').onclick = function () {
    $('targetImport').disabled = true
    post('/api/importTargets', {})
      .then(function (result) { notice($('targetNotice'), '导入完成：新增 ' + (result.imported || 0) + ' 个会话目标', 'ok') })
      .catch(function (e) { notice($('targetNotice'), e.message, 'err') })
      .finally(function () { $('targetImport').disabled = false })
  }

  // 记录
  $('chatSend').onclick = function () {
    var text = $('chatInput').value.trim()
    if (!text) return
    var next = tryChat.concat([{ role: 'user', text: text }])
    $('chatSend').disabled = true
    post('/api/chat', { messages: next })
      .then(function (result) {
        tryChat = next.concat([{ role: 'assistant', text: result.text || '' }])
        $('chatInput').value = ''
        renderLogs()
      })
      .catch(function (e) { notice($('tryChatNotice'), e.message, 'err') })
      .finally(function () { $('chatSend').disabled = false })
  }
  $('chatReset').onclick = function () {
    tryChat = []
    renderLogs()
  }

  // ── OneBot 扫码登录 ─────────────────────────────────────────────────────
  function renderOnebotLoginStatus(info) {
    var box = $('onebotLoginStatus')
    if (!box) return
    var status = (info && info.status) || {}
    if (status.ok !== true) {
      box.textContent = '状态：连不上 LLBot（' + (status.error || '未知') + '）'
      return
    }
    var st = info.state || {}
    var detail = info.info || {}
    var parts = []
    parts.push(st.online === true ? '已登录' : ('未登录（' + (st.phase || 'unknown') + '）'))
    if (detail.nick || detail.uin) parts.push((detail.nick || '') + ' ' + (detail.uin || ''))
    if (status.port) parts.push('网关 ' + status.host + ':' + status.port + '/' + status.instance)
    box.textContent = '状态：' + parts.join(' · ')
    var listBox = $('onebotQuickList')
    if (listBox) {
      var accounts = (info.accounts && info.accounts.accounts) || []
      if (accounts.length === 0) {
        listBox.textContent = ''
      } else {
        listBox.innerHTML = '可快捷登录：' + accounts.map(function (a) {
          return '<button class="sm ghost" data-quick-uin="' + esc(a.uin) + '">' + esc(a.nickName || a.uin) + '</button>'
        }).join(' ')
      }
    }
  }
  function loadOnebotLogin() {
    post('/api/onebotLoginStatus', {}).then(renderOnebotLoginStatus).catch(function (e) {
      var box = $('onebotLoginStatus')
      if (box) box.textContent = '状态：读取失败（' + e.message + '）'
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
      .finally(function () {
        $('onebotQrBtn').disabled = false
        $('onebotRefreshBtn').disabled = false
      })
  }
  $('onebotQrBtn').onclick = function () { loadOnebotQr(false) }
  $('onebotRefreshBtn').onclick = function () { loadOnebotQr(true) }
  $('onebotQuickList').onclick = function (event) {
    var b = event.target.closest('[data-quick-uin]')
    if (!b) return
    post('/api/onebotQuickLogin', { uin: b.getAttribute('data-quick-uin') })
      .then(function () {
        notice($('onebotLoginNotice'), '已发起快捷登录，稍等几秒刷新状态', 'ok')
        setTimeout(loadOnebotLogin, 3000)
      })
      .catch(function (e) { notice($('onebotLoginNotice'), e.message, 'err') })
  }

  ;(async function boot() {
    var queryToken = new URLSearchParams(location.search).get('token')
    if (queryToken) token = queryToken
    if (!token) { showLogin(''); return }
    // 已经保存在本机的主网页口令不用再问一次 /gapi/state：
    // 分群口令在保存前就会被 jumpToGroupPage 跳走，能存下来的只有主网页口令。
    var kind = token === localStorage.getItem('qqf_remote_token') ? '' : await jumpToGroupPage(token)
    if (kind === 'group') return
    if (kind === 'expired') { showLogin('这个分群网页链接已过期，请让管理员重新生成'); return }
    localStorage.setItem('qqf_remote_token', token)
    // 先只拉状态把页面显示出来；OneBot 扫码登录状态等切到「设置」页签再查
    // （以前打开页面就并发查一次 LLBot 接口，慢的时候要等它 1 秒多，还白白占一个公网请求）。
    loadState(false)
  })()
})()
</script>
</body>
</html>`
