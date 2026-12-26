/**
 * 分群网页：只操作指定群，具备发言、入群审批、成员管理、群设置、公告等管理能力。
 * 具体权限由主面板控制；主网页不受限制。
 *
 * @module @local/dsh-qq-free/group-page
 */

export function renderGroupPage(token) {
  const safe = String(token).replace(/[^A-Za-z0-9_-]/g, '')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>分群管理</title>
<style>
:root{color-scheme:light dark;--bg:#f4f6fb;--card:#fff;--text:#18202b;--muted:#6b7787;--line:#e4e8f0;--accent:#3b6ef6;--danger:#d94b4b;--ok:#1a9c68}
@media(prefers-color-scheme:dark){:root{--bg:#12161d;--card:#1c222b;--text:#eef2f7;--muted:#9aa7b6;--line:#2b3441}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:20px 14px 60px}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;margin-bottom:14px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:0 0 10px}
.muted{color:var(--muted);font-size:13px}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
input,textarea,select{width:100%;padding:9px 10px;border:1px solid var(--line);border-radius:9px;background:transparent;color:inherit;font:inherit}
textarea{min-height:90px;resize:vertical}
button{padding:8px 13px;border:0;border-radius:8px;background:var(--accent);color:#fff;font:inherit;font-weight:600;cursor:pointer}
button.ghost{background:transparent;color:var(--text);border:1px solid var(--line)}
button.danger{background:var(--danger)}
button.sm{padding:5px 9px;font-size:12px}
button:disabled{opacity:.55;cursor:not-allowed}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px}
.list{list-style:none;padding:0;margin:8px 0 0;display:grid;gap:8px}
.item{border:1px solid var(--line);border-radius:10px;padding:9px;display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap}
.notice{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);padding:10px 16px;border-radius:10px;background:#222c3a;color:#fff;display:none;max-width:90vw;z-index:9}
.badge{font-size:12px;padding:2px 8px;border-radius:99px;background:rgba(59,110,246,.13);color:var(--accent)}
.badge.off{background:rgba(217,75,75,.13);color:var(--danger)}
label.check{display:flex;gap:7px;align-items:center;font-size:13px}
label.check input{width:auto}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}
.tabs button{background:transparent;color:var(--muted);border:1px solid var(--line)}
.tabs button.on{background:var(--accent);color:#fff;border-color:var(--accent)}
section{display:none}section.on{display:block}
.ann-card{border-left:4px solid var(--accent);padding:12px 14px}
.ann-title{font-weight:700;font-size:13px;color:var(--accent);margin-bottom:4px}
.ann-text{white-space:pre-wrap;word-break:break-word}
</style>
</head>
<body>
<main>
  <div id="announcements"></div>
  <div class="card">
    <h1 id="groupName">分群管理</h1>
    <div class="muted" id="meta"></div>
    <div class="row" id="permBadges" style="margin-top:8px"></div>
  </div>
  <div class="tabs" id="tabs">
    <button data-tab="say" class="on">发言</button>
    <button data-tab="join">入群申请</button>
    <button data-tab="members">成员管理</button>
    <button data-tab="settings">群设置</button>
    <button data-tab="fortune">今日运势</button>
    <button data-tab="announce">定时公告</button>
  </div>
  <section id="tab-say" class="on">
    <div class="card">
      <h2>机器人发言</h2>
      <label class="muted" for="mention">@ 群成员（可选）</label>
      <input id="memberSearch" placeholder="搜索成员名字…">
      <select id="mention"><option value="">不 @ 成员</option></select>
      <div class="row" style="margin-top:8px"><button class="ghost sm" id="memberRefresh">同步群成员（清理已退群）</button></div>
      <p class="muted" id="mentionHint">成员名单由发言、入群、退群事件自动更新；有「获取群成员列表」接口权限时可点「同步群成员」从 QQ 拉取真实名单。</p>
      <textarea id="sayText" placeholder="要发送到本群的内容…"></textarea>
      <div class="row" style="margin-top:8px"><button id="sayBtn">发送</button></div>
    </div>
    <div class="card">
      <h2>发送图片 / 表情包</h2>
      <p class="muted">从手机相册或电脑选一张图片（≤5MB），发送到本群；可选说明文字，会单独再发一条并带上「@ 群成员」里选的成员。</p>
      <input type="file" id="mediaFile" accept="image/*">
      <p class="muted" id="mediaHint">未选择文件</p>
      <input id="mediaCaption" placeholder="说明文字（可选）">
      <div class="row" style="margin-top:8px"><button id="mediaBtn">发送图片</button></div>
    </div>
    <div class="card">
      <h2>DeepSeek 代写</h2>
      <input id="topic" placeholder="输入主题，让 DeepSeek 写一句发到群里">
      <p class="muted">会沿用上面「@ 群成员」里选中的成员。</p>
      <div class="row" style="margin-top:8px"><button id="genBtn">生成并发送</button></div>
    </div>
  </section>
  <section id="tab-join">
    <div class="card"><h2>入群申请</h2><ul class="list" id="joinList"></ul><p class="muted" id="joinEmpty">暂无待处理申请</p></div>
    <div class="card">
      <h2>名单链接自动同意入群（本群独立）</h2>
      <p class="muted">填一个放 QQ 号的名单链接（内容随时更新都行）。申请人的 QQ 号在名单里就自动同意入群；不在名单里按下面的设置处理。开了多个审核（名单 / 问答 / 等级 / star）时，必须全部通过才会自动同意。这里填的链接只对本群生效。打开/修改需要申请，管理员在 DSH 面板 / 主网页同意后生效；关闭立即生效（只记录）。</p>
      <label class="check"><input type="checkbox" id="joinWhitelistOn"> 启用本群名单自动同意</label>
      <input id="joinWhitelistUrl" placeholder="名单链接，例如 https://example.com/qq-list.txt" style="margin-top:8px">
      <div class="row" style="margin-top:8px">
        <span class="muted">名单外：</span>
        <select id="joinWhitelistOutside" style="max-width:200px">
          <option value="ignore">不管（转人工）</option>
          <option value="reject">自动拒绝</option>
        </select>
        <button id="joinWhitelistSave">保存本群名单设置</button>
        <button class="ghost" id="joinWhitelistRefresh">立即刷新名单</button>
      </div>
      <p class="muted" id="joinWhitelistStatus" style="margin-top:8px"></p>
      <p class="muted" style="margin-top:8px">识别预览（确认有没有漏 / 有没有认错）：</p>
      <div class="row" style="margin-top:6px">
        <input id="joinWhitelistProbe" placeholder="填一个 QQ 号，核对它在不在名单里" style="max-width:280px">
        <button class="ghost" id="joinWhitelistProbeBtn">核对</button>
      </div>
      <p class="muted" id="joinWhitelistProbeResult" style="margin-top:6px"></p>
    </div>
    <div class="card">
      <h2>按 QQ 等级自动同意入群（本群）</h2>
      <p class="muted">申请人 QQ 资料卡等级 ≥ 设置值就自动同意；如果本群同时开了入群问答，还必须答案正确。打开/修改需要申请，管理员同意后生效；关闭立即生效（只记录，不需要申请）。</p>
      <label class="check"><input type="checkbox" id="joinLevelOn2"> 启用本群等级自动同意</label>
      <div class="row" style="margin-top:8px">
        <span class="muted">QQ 等级 ≥</span>
        <input id="joinLevelMin2" type="number" min="1" max="300" value="30" style="max-width:120px">
        <button id="joinLevelSave2">保存本群等级设置</button>
      </div>
    </div>
  </section>
  <section id="tab-members">
    <div class="card"><h2>已知成员</h2><p class="muted" id="memberSource"></p><ul class="list" id="memberList"></ul><p class="muted" id="memberEmpty">还没有成员记录</p>
      <div class="row" style="margin-top:8px"><button class="ghost sm" id="memberClear">清空本群成员记录（不踢人）</button></div>
      <p class="muted">成员名单由发言、入群、退群事件自动更新；没有「获取群成员列表」权限时记录可能包含已退群的人，可点每行的「移除记录」或上面的「清空」。</p>
    </div>
  </section>
  <section id="tab-settings">
    <div class="card">
      <h2>AI 聊天与自主发言</h2>
      <label class="check"><input type="checkbox" id="aiChatOn"> AI 聊天（@机器人问答 / 闲聊）</label>
      <label class="check" style="margin-top:8px"><input type="checkbox" id="autoOn"> 自主发言（主动插话）</label>
      <div class="row" style="margin-top:10px"><button id="aiChatSave">保存聊天开关</button></div>
      <p class="muted">打开（取消屏蔽）需要申请；关闭立即生效。</p>
    </div>
    <div class="card">
      <h2>问答库触发方式（本群）</h2>
      <select id="qaTriggerMode" style="width:100%">
        <option value="keyword">只认关键词（整句命中问题或关键词）</option>
        <option value="at">只认 @机器人 时的提问</option>
        <option value="both">两者都认（@ 时宽松匹配，未 @ 只认关键词）</option>
      </select>
      <div class="row" style="margin-top:8px"><button id="qaTriggerSave">保存触发方式</button></div>
      <div class="notice hidden" id="qaTriggerNotice"></div>
      <p class="muted">「只认关键词」不会把混在闲聊里的话当成问题；三种方式都只回答整句匹配的内容。</p>
    </div>
    <div class="card">
      <h2>其他群功能开关</h2>
      <div class="grid" id="featureGrid"></div>
      <div class="row" style="margin-top:10px"><button id="blockBtn">保存功能开关</button></div>
      <p class="muted">打开功能需要申请（管理员同意后生效）；关闭功能立即生效。</p>
      <p class="muted">「获取信息」（群主/管理员 @某人 获取信息）和「群管理」（群信息 / 禁言 / 解禁 / 踢人 / 代管 / 引用消息后 @机器人 发「撤回」）始终开启，不需要申请，也不受这里的开关影响。</p>
      <p class="muted" id="allBlockedHint" style="display:none"></p>
      <p class="muted">关闭「入群申请处理」后，本群不再记录/通知入群申请；关闭「入群人机验证」后，本群新成员不验证。</p>
      <p class="muted" id="modPolicy">违禁词处罚：加载中…</p>
      <p class="muted" id="pendingRequests">分群网页改动申请：无</p>
      <p class="muted" style="margin-top:8px">本群申请记录（什么权限、什么时候、处理结果）：</p>
      <ul class="list" id="requestHistory"></ul>
      <p class="muted" id="requestHistoryEmpty">还没有申请记录</p>
    </div>
    <div class="card">
      <h2>入群欢迎（本群独立）</h2>
      <p class="muted">这里的欢迎设置只对本群生效，保存后立即生效（不需要申请）。</p>
      <label class="check"><input type="checkbox" id="welcomeOn"> 启用本群欢迎</label>
      <textarea id="welcomeText" placeholder="本群欢迎语，支持 {member_openid} / {group_openid}"></textarea>
      <div class="row" style="margin-top:8px"><button id="welcomeBtn">保存本群欢迎</button></div>
    </div>
    <div class="card">
      <h2>入群问答自动通过（本群）</h2>
      <p class="muted">入群申请里填写的答案与这里一致就直接同意（忽略空格/大小写/全角半角）。打开需要申请，关闭立即生效。</p>
      <label class="check"><input type="checkbox" id="joinAnswerOn"> 启用本群自动通过</label>
      <input id="joinAnswerQuestion" placeholder="问题（仅展示，例如：入群暗号是什么）">
      <input id="joinAnswerAnswer" placeholder="正确答案（必填）">
      <div class="row" style="margin-top:8px"><button id="joinAnswerSave">保存本群问答</button></div>
    </div>
    <div class="card">
      <h2>按 QQ 等级自动同意入群（本群）</h2>
      <p class="muted">申请人 QQ 资料卡等级 ≥ 设置值才自动同意；如果本群同时开了入群问答，还必须答案正确。打开与修改都需要申请。</p>
      <label class="check"><input type="checkbox" id="joinLevelOn"> 启用本群等级自动同意</label>
      <div class="row" style="margin-top:8px">
        <span class="muted">QQ 等级 ≥</span>
        <input id="joinLevelMin" type="number" min="1" max="300" value="30" style="max-width:120px">
        <button id="joinLevelSave">保存本群等级设置</button>
      </div>
    </div>
    <div class="card">
      <h2>GitHub star 入群审核（本群独立）</h2>
      <p class="muted">开启后，入群申请里填的 GitHub username 必须真实存在、且给下面这个项目点过 star，才会自动同意入群；没填 / 查无此人 / 没 star 会在群里提示对方。这里填的项目只对本群生效，不会跟别的群混。打开/修改需要管理员在 DSH 面板 / 主网页同意；关闭立即生效（只记录）。</p>
      <label class="check"><input type="checkbox" id="joinStarOn"> 启用本群 star 审核</label>
      <input id="joinStarRepo" placeholder="GitHub 项目链接，例如 https://github.com/owner/repo" style="margin-top:8px">
      <div class="row" style="margin-top:8px"><button id="joinStarSave">保存本群 star 设置</button></div>
      <p class="muted" id="joinStarStatus" style="margin-top:8px"></p>
    </div>
    <div class="card">
      <h2>入群人机验证</h2>
      <p class="muted">这里的设置只对本群生效：打开/修改需要提交申请，管理员在 DSH 面板 / 主网页同意后生效；关闭立即生效。</p>
      <label class="check"><input type="checkbox" id="verifyOn"> 在本群启用图片验证码验证</label>
      <p class="muted" id="verifyFailHint"></p>
      <div class="row" style="margin-top:8px">
        <select id="verifyMethod" style="max-width:240px">
          <option value="code">验证方式：发送数字（原方式）</option>
          <option value="button">验证方式：点击按钮（点一下自动发送数字）</option>
        </select>
        <select id="verifyMuteOnJoin" style="max-width:230px">
          <option value="none">新人入群后：不禁言</option>
          <option value="mute30d">新人入群后：直接禁言 30 天</option>
        </select>
        <button class="sm" id="verifySettingsSave">申请修改本群验证方式</button>
      </div>
      <p class="muted">验证方式和入群禁言只改本群：分群网页修改需要提交申请，管理员在 DSH 面板 / 主网页同意后生效。点击按钮和发送数字都需要成员能发消息，目前都不会执行「入群直接禁言 30 天」。</p>
      <div class="row" style="margin-top:8px">
        <select id="verifyFailAction" style="max-width:180px">
          <option value="kick">1. 踢出本群</option>
          <option value="mute">2. 禁言（自定义时长）</option>
        </select>
        <input id="verifyFailMinutes" type="number" min="1" max="43200" style="max-width:100px">
        <button class="sm" id="verifyFailSave">申请修改本群失败处理</button>
      </div>
      <p class="muted">验证失败处理只改本群：分群网页修改需要提交申请，管理员在 DSH 面板 / 主网页同意后生效。</p>
      <div class="row" style="margin-top:8px">
        <label class="check"><input type="checkbox" id="verifySecondOn"> 允许进行多次验证</label>
      </div>
      <div class="row" style="margin-top:8px"><button class="sm" id="verifySecondSave">申请开启/关闭允许多次验证</button></div>
      <p class="muted">只对本群生效。打开需要提交申请，管理员在 DSH 面板 / 主网页同意后生效；关闭立即生效。验证失败/超时后，成员再点旧验证按钮会重新发验证码，可多次重复；每次失败按本群「验证失败处理」执行。</p>
      <div class="row" style="margin-top:8px"><button id="verifyBtn">申请开启/关闭</button><button class="ghost" id="cancelVerifyBtn">全部跳过本次验证</button></div>
      <div class="split" style="margin-top:10px"></div>
      <p class="muted">正在验证的新成员（跳过 = 直接放行，不踢人）：</p>
      <ul class="list" id="verifyList"></ul>
      <p class="muted" id="verifyEmpty">当前没有正在验证的新成员</p>
    </div>
    <div class="card">
      <h2>沉默低等级成员清理</h2>
      <p class="muted">打开需要提交申请，管理员同意后生效；关闭立即生效。</p>
      <label class="check"><input type="checkbox" id="cleanupOn"> 在本群启用</label>
      <div class="row" style="margin-top:8px">
        <select id="cleanupMode" style="max-width:160px">
          <option value="daily">每天</option>
          <option value="every">每隔几天</option>
          <option value="monthly">每月固定日期</option>
        </select>
        <input id="cleanupEveryDays" type="number" min="1" max="365" placeholder="隔几天" style="max-width:110px">
        <input id="cleanupMonthDay" type="number" min="1" max="31" placeholder="每月几号" style="max-width:110px">
      </div>
      <div class="row" style="margin-top:8px">
        <input id="cleanupTime" type="time" style="max-width:150px">
        <input id="cleanupDays" type="number" min="1" placeholder="未发言天数" style="max-width:150px">
        <input id="cleanupMaxLevel" type="number" min="0" max="100" placeholder="等级低于" style="max-width:110px">
        <button id="cleanupBtn">保存清理设置</button>
      </div>
    </div>
    <div class="card">
      <h2>代管</h2>
      <div class="row"><input id="managerOpenid" placeholder="成员 member_openid"><input id="managerName" placeholder="备注" style="max-width:140px"><button id="managerAdd">添加代管</button></div>
      <ul class="list" id="managerList"></ul>
    </div>
    <div class="card">
      <h2>群信息</h2>
      <button class="ghost" id="infoBtn">获取群信息</button>
      <pre class="muted" id="infoText" style="white-space:pre-wrap"></pre>
    </div>
  </section>
  <section id="tab-fortune">
    <div class="card">
      <h2>今日运势</h2>
      <p class="muted">打开需要提交申请，管理员同意后生效；关闭立即生效。</p>
      <label class="check"><input type="checkbox" id="fortuneOn"> 在本群启用今日运势</label>
      <div class="row" style="margin-top:8px"><button id="fortuneSave">保存运势开关</button></div>
      <p class="muted">成员直接发送「今日运势」（无需 @机器人），每天一次，随机运势 + 二次元图片，0 点刷新。</p>
    </div>
    <div class="card"><h2>今日运势记录</h2><ul class="list" id="fortuneList"></ul><p class="muted" id="fortuneEmpty">暂无记录</p></div>
  </section>
  <section id="tab-announce">
    <div class="card">
      <h2>创建定时公告</h2>
      <input id="annName" placeholder="公告名称（可选）">
      <div class="row" style="margin-top:8px"><input id="annDate" type="date" style="max-width:170px"><input id="annTime" type="time" style="max-width:140px"></div>
      <textarea id="annText" placeholder="公告文字（会 @所有人）"></textarea>
      <div class="row" style="margin-top:8px"><button id="annSave">保存公告</button></div>
    </div>
    <div class="card"><h2>已有公告</h2><ul class="list" id="annList"></ul></div>
  </section>
</main>
<div class="notice" id="notice"></div>
<script>
const TOKEN = ${JSON.stringify(safe)};
const $ = (id) => document.getElementById(id);
// 昵称来自群成员，直接拼进 innerHTML 会被当成标签，统一转义
const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
// 成员显示名：没有昵称（或旧数据把 openid 当昵称）时退回「成员<尾号>」
function memberLabel(name, openid) {
  const label = String(name == null ? '' : name).trim();
  const id = String(openid == null ? '' : openid);
  if (label.length > 0 && label !== id) return label;
  return id.length >= 6 ? '成员' + id.slice(-6) : '成员';
}
let data = null;
function toast(message, ok) {
  const box = $('notice');
  box.textContent = message;
  box.style.background = ok ? '#1a9c68' : '#b83b3b';
  box.style.display = message ? 'block' : 'none';
  clearTimeout(window.__toast);
  window.__toast = setTimeout(() => { box.style.display = 'none'; }, 2600);
}
async function api(path, options) {
  const response = await fetch(path, { ...options, headers: { 'content-type': 'application/json', ...(options && options.headers ? options.headers : {}) } });
  let body = null;
  try { body = await response.json(); } catch {}
  if (!response.ok || (body && body.ok === false)) {
    const error = new Error((body && body.error) || ('HTTP ' + response.status));
    error.status = response.status;
    throw error;
  }
  return body || {};
}
async function act(action, body) {
  try {
    const result = await api('/gapi/action?token=' + encodeURIComponent(TOKEN), { method: 'POST', body: JSON.stringify({ action, ...(body || {}) }) });
    // 成员相关操作后，下次点 @ 下拉框重新拉取
    groupMentionMembers = [];
    groupMentionLoading = false;
    void load();
    if (result && result.request) toast('已提交申请，打开功能需要管理员在 DSH 面板 / 主网页同意后生效', true);
    else if (result && result.applied) toast('已关闭，立即生效', true);
    else if (result && typeof result.skipped === 'number') toast('已跳过 ' + result.skipped + ' 人的本次验证', true);
    else if (result && result.welcome) toast('本群欢迎设置已保存', true);
    else toast('操作成功', true);
    return result;
  } catch (error) {
    toast(error.status === 403 ? '你无权限' : error.message);
    return null;
  }
}
$('tabs').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-tab]');
  if (!button) return;
  for (const item of document.querySelectorAll('#tabs button')) item.classList.toggle('on', item === button);
  for (const section of document.querySelectorAll('section')) section.classList.toggle('on', section.id === 'tab-' + button.dataset.tab);
});
const FEATURE_LABELS = { auto:'自主发言', welcome:'入群欢迎', joinNotice:'入群申请通知', joinRequest:'入群申请处理', joinVerify:'入群人机验证', fortune:'今日运势', checkin:'签到', moderation:'违禁词', linkFilter:'自动撤回链接', abuseFilter:'自动撤回脏话', contentFilter:'自动撤回违规内容', recall:'撤回复述', info:'获取信息' };
const CHAT_FEATURES = ['chat', 'auto'];
// 分群网页公告：mode=once 的公告点过「知道了」后本设备不再显示
function renderAnnouncements() {
  const box = $('announcements');
  if (!box) return;
  box.innerHTML = '';
  const list = (data && data.pageAnnouncements) || [];
  for (const item of list) {
    // 「仅显示一次」按页面（token）记，避免在一个分群网页点过之后新建的网页也看不到
    const key = 'qqfree-ann-' + item.id + ':' + TOKEN;
    if (item.mode !== 'always') {
      try { if (localStorage.getItem(key) === '1') continue; } catch (e) { /* 隐私模式忽略 */ }
    }
    const card = document.createElement('div');
    card.className = 'card ann-card';
    const title = document.createElement('div');
    title.className = 'ann-title';
    title.textContent = item.createdAt
      ? ('公告 · ' + new Date(item.createdAt).toLocaleString('zh-CN', { hour12: false }))
      : '公告';
    const text = document.createElement('div');
    text.className = 'ann-text';
    text.textContent = item.text || '';
    const row = document.createElement('div');
    row.className = 'row';
    row.style.marginTop = '8px';
    const btn = document.createElement('button');
    btn.className = 'sm';
    btn.textContent = item.mode === 'always' ? '知道了' : '知道了（本次不再显示）';
    btn.onclick = () => {
      if (item.mode !== 'always') {
        try { localStorage.setItem(key, '1'); } catch (e) { /* ignore */ }
      }
      card.remove();
    };
    row.appendChild(btn);
    card.appendChild(title);
    card.appendChild(text);
    card.appendChild(row);
    box.appendChild(card);
  }
}
function render() {
  if (!data) return;
  renderAnnouncements();
  $('groupName').textContent = data.group.name || '分群管理';
  $('meta').textContent = (data.expiresAt ? ('有效期至 ' + new Date(data.expiresAt).toLocaleString('zh-CN', { hour12:false })) : '长期有效');
  const p = data.permissions || {};
  $('permBadges').innerHTML = [
    ['say','发言',p.say],['joinApprove','审批',p.joinApprove],['memberManage','成员',p.memberManage],['settings','设置',p.settings],
  ].map(([key,label,on]) => '<span class="badge ' + (on ? '' : 'off') + '">' + label + (on ? ' 可用' : ' 无权限') + '</span>').join('');
  const joins = data.pendingJoins || [];
  $('joinList').innerHTML = joins.map((item) => '<li class="item"><div><div>' + esc(memberLabel(item.username, item.memberOpenid)) + '</div><div class="muted">' + esc(item.memberOpenid) + '</div></div><div class="row"><button class="sm" data-join="approve" data-id="' + esc(item.memberOpenid) + '">同意</button><button class="sm danger" data-join="decline" data-id="' + esc(item.memberOpenid) + '">拒绝</button></div></li>').join('');
  $('joinEmpty').style.display = joins.length ? 'none' : 'block';
function fmtJoinTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '年-' + p(d.getMonth() + 1) + '月-' + p(d.getDate()) + '日-' + p(d.getHours()) + ':' + p(d.getMinutes());
}
  const members = data.members || [];
  const napcatMembers = Array.isArray(data.napcatMembers) ? data.napcatMembers : [];
  const officialQq = new Set(members.map((item) => String(item.qq || '')).filter(Boolean));
  const extraNapcatMembers = napcatMembers.filter((item) => !item.qq || !officialQq.has(String(item.qq)));
  const memberRow = (item) => '<li class="item"><div><div>' + esc(memberLabel(item.name, item.openid)) + '</div><div class="muted">' + esc(item.openid) + ' · ' + esc(item.role || 'member') + (item.qq ? ' · QQ ' + esc(item.qq) : '') + ' · QQ等级 ' + (item.qqLevel != null ? 'Lv ' + esc(item.qqLevel) : '未知') + ' · 本群等级 ' + (item.level != null ? 'Lv ' + esc(item.level) : '未知') + (item.at ? ' · 入群 ' + esc(fmtJoinTime(item.at)) : '') + '</div></div><div class="row"><button class="sm" data-mute="' + esc(item.openid) + '">禁言60分</button><button class="sm ghost" data-unmute="' + esc(item.openid) + '">解禁</button><button class="sm danger" data-kick="' + esc(item.openid) + '">踢人</button><button class="sm ghost" data-member-forget="' + esc(item.openid) + '">移除记录</button></div></li>';
  const napcatRow = (item) => '<li class="item"><div><div>' + esc(item.name || ('QQ ' + item.qq)) + '</div><div class="muted">' + esc('QQ ' + (item.qq || '未知')) + ' · QQ等级 ' + (item.qqLevel != null ? 'Lv ' + esc(item.qqLevel) : '未知') + ' · 本群等级 ' + (item.level == null ? '未知' : 'Lv ' + item.level) + (item.joinAt ? ' · 入群 ' + esc(fmtJoinTime(item.joinAt)) : '') + ' · 只读（OneBot，未同步 openid）</div></div></li>';
  $('memberList').innerHTML = members.map(memberRow).join('') + extraNapcatMembers.map(napcatRow).join('');
  $('memberEmpty').style.display = (members.length + extraNapcatMembers.length) ? 'none' : 'block';
  // 成员列表可信度：成员名单靠发言/入群/退群事件同步；同步接口需要白名单权限
  const memberSync = data.memberSync || null;
  const memberSyncHint = data.napcatConnected === true
    ? '已连接 OneBot：点「同步群成员」会只读补全昵称/QQ号/等级，不再调用官方接口。'
    : memberSync && memberSync.denied
      ? '本机器人应用没有「获取群成员列表」接口权限（11253），下面是本地记录（发言/入群/退群事件）。已退群的人可点「移除记录」清掉。'
      : memberSync && memberSync.at
        ? '已同步 QQ 真实群成员（' + new Date(memberSync.at).toLocaleString('zh-CN', { hour12: false }) + '），已退群的人已自动清理。'
        : '成员名单由发言、入群、退群事件自动更新；点「同步群成员」可尝试用 OneBot 只读补全。';
  $('memberSource').textContent = memberSyncHint;
  if (data.napcatLevelSync && data.napcatLevelSync.running === true) {
    $('memberSource').textContent += ' ｜ QQ等级后台补全中 ' + (data.napcatLevelSync.done || 0) + '/' + (data.napcatLevelSync.total || 0) + '（完成后再刷新本页）';
  }
  if (napcatMembers.length > 0) {
    $('memberSource').textContent += ' ｜ OneBot 群成员 ' + napcatMembers.length + ' 人（只读展示，未同步 openid 的不能 @）';
  }
  const unnamed = Number(data.unnamedMembers) || 0;
  if (unnamed > 0) {
    $('memberSource').textContent += '（其中 ' + unnamed + ' 位还没有昵称：官方入群事件不带昵称，等他们发言/被 @，或拿到「获取群成员列表」权限同步后就会显示真实名字）';
  }
  // 违禁词处罚次数：本页只展示，修改入口只在 DSH 面板 / 主网页
  const policy = data.moderationPolicy || {};
  const muteAfter = Number(policy.muteAfter) || 0;
  const kickAfter = Number(policy.kickAfter) || 0;
  const muteMinutes = Number(policy.muteMinutes) || 10;
  const parts = [];
  if (muteAfter > 0) parts.push('违规 ' + muteAfter + ' 次禁言 ' + muteMinutes + ' 分钟');
  if (kickAfter > 0) parts.push('违规 ' + kickAfter + ' 次移出群聊');
  $('modPolicy').textContent = parts.length > 0
    ? '违规处罚（违禁词 / 违规链接 / 违规脏话共用）：' + parts.join('，') + '。（次数由 DSH 面板 / 主网页设置，本页只显示）'
    : '违规处罚：未启用处罚（可在 DSH 面板 / 主网页设置违规几次禁言、几次踢出）。';
  const pending = data.pendingRequests || [];
  const KIND_LABELS = { features: '打开功能', joinVerify: '打开人机验证', joinVerifyFail: '修改本群验证失败处理', joinVerifySettings: '修改本群验证方式', joinVerifySecond: '打开允许多次验证', cleanup: '打开沉默清理', fortune: '打开今日运势', welcome: '打开入群欢迎', manager: '添加代管', joinAnswer: '打开入群问答自动通过', joinLevel: '按 QQ 等级自动同意入群', joinStar: 'GitHub star 入群审核', joinWhitelist: '名单链接自动同意入群' };
  const FEATURE_NAMES = {
    chat: 'AI 聊天', auto: '自主发言', welcome: '入群欢迎', joinNotice: '入群申请通知',
    joinRequest: '入群申请处理', joinVerify: '入群人机验证', fortune: '今日运势',
    commands: '群管理', moderation: '违禁词', linkFilter: '自动撤回链接',
    abuseFilter: '自动撤回脏话', contentFilter: '自动撤回违规内容', recall: '撤回复述', checkin: '签到', info: '获取信息',
  };
  const describeRequest = (item) => {
    if (item.kind === 'features') {
      return '打开功能（' + ((item.payload && item.payload.unblock) || []).map((key) => FEATURE_NAMES[key] || key).join('、') + '）';
    }
    if (item.kind === 'manager') {
      const name = (item.payload && item.payload.name) || ('成员' + String((item.payload && item.payload.memberOpenid) || '').slice(-6));
      return '添加代管（' + name + '）';
    }
    if (item.kind === 'welcome') return '打开入群欢迎';
    if (item.kind === 'joinVerifyFail') {
      const mute = item.payload && item.payload.failAction === 'mute';
      return '修改验证失败处理（' + (mute ? ('禁言 ' + ((item.payload && item.payload.muteMinutes) || 60) + ' 分钟') : '踢出本群') + '）';
    }
    if (item.kind === 'joinVerifySettings') {
      const p = item.payload || {};
      return '修改验证方式（' + (p.method === 'button' ? '点击按钮' : '发送数字') + ' · 新人入群后' + (p.muteOnJoin === 'mute30d' ? '直接禁言 30 天' : '不禁言') + '）';
    }
    if (item.kind === 'joinVerifySecond') return '开启允许多次验证';
    return KIND_LABELS[item.kind] || '功能申请';
  };
  $('pendingRequests').textContent = pending.length > 0
    ? '分群网页改动申请：' + pending.map(describeRequest).join('、') + '（等待管理员在 DSH 面板 / 主网页同意）'
    : '分群网页改动申请：无';
  const requestHistory = data.requestHistory || [];
  $('requestHistory').innerHTML = requestHistory.map((entry) => {
    const status = entry.action === 'approved' ? '已同意' : entry.action === 'rejected' ? '已拒绝'
      : entry.action === 'applied' ? '已生效（无需申请）' : '待管理员处理';
    return '<li class="item"><div><div>' + esc(entry.label || entry.kind) + ' · ' + status + '</div><div class="muted">'
      + esc(new Date(entry.at).toLocaleString('zh-CN', { hour12: false }) + (entry.detail ? ' · ' + entry.detail : '')) + '</div></div></li>';
  }).join('');
  $('requestHistoryEmpty').style.display = requestHistory.length ? 'none' : 'block';
  // @ 成员下拉：点击下拉框时才向服务端拉取
  renderMentionOptions();
  const allBlocked = data.blocks?.all === true;
  const canSay = p.say === true && !allBlocked;
  for (const id of ['mediaFile', 'mediaCaption', 'mediaBtn']) {
    const el = $(id);
    if (el) el.disabled = !canSay;
  }
  if (!canSay) $('mediaHint').textContent = allBlocked ? '本群已屏蔽全部功能，先申请开启后再发送' : '没有发言权限';
  const effectiveBlocked = new Set(allBlocked ? (data.features || []) : (data.blocks?.features || []));
  $('featureGrid').innerHTML = (data.features || []).filter((key) => !CHAT_FEATURES.includes(key)).map((key) => '<label class="check"><input type="checkbox" data-feature="' + key + '" ' + (effectiveBlocked.has(key) ? '' : 'checked') + '> ' + (FEATURE_LABELS[key] || key) + '</label>').join('') + '<label class="check"><input type="checkbox" data-feature="__all" ' + (allBlocked ? 'checked' : '') + '> 全部屏蔽（关闭所有功能）</label>';
  $('aiChatOn').checked = !effectiveBlocked.has('chat');
  $('autoOn').checked = !effectiveBlocked.has('auto');
  // 问答库触发方式回显
  if ($('qaTriggerMode') && data.qaTriggerMode) $('qaTriggerMode').value = data.qaTriggerMode;
  // 全部屏蔽时所有功能都是关闭状态；要开启必须申请
  $('welcomeOn').checked = allBlocked ? false : data.welcome?.enabled === true;
  $('welcomeText').value = data.welcome?.text || '';
  $('verifyOn').checked = allBlocked ? false : data.joinVerify?.enabled === true;
  if ($('verifySecondOn')) $('verifySecondOn').checked = allBlocked ? false : data.joinVerify?.secondEnabled === true;
  const verifyFailHint = $('verifyFailHint');
  if (verifyFailHint) {
    const failAction = data.joinVerify?.failAction === 'mute' ? 'mute' : 'kick';
    const muteMinutes = Number(data.joinVerify?.muteMinutes) || 60;
    const method = data.joinVerify?.method === 'button' ? 'button' : 'code';
    const muteOnJoin = data.joinVerify?.muteOnJoin === 'mute30d' ? 'mute30d' : 'none';
    verifyFailHint.textContent = '当前验证方式：' + (method === 'button' ? '点击按钮（图片+文字+6个数字按钮）' : '发送数字')
      + ' · 新人入群后：' + (muteOnJoin === 'mute30d' ? '直接禁言 30 天（验证通过自动解禁）' : '不禁言')
      + ' · 失败处理：' + (failAction === 'mute' ? ('禁言 ' + muteMinutes + ' 分钟') : '踢出本群');
    if (document.activeElement !== $('verifyFailAction')) $('verifyFailAction').value = failAction;
    if (document.activeElement !== $('verifyFailMinutes')) $('verifyFailMinutes').value = muteMinutes;
    if ($('verifyMethod') && document.activeElement !== $('verifyMethod')) $('verifyMethod').value = method;
    if ($('verifyMuteOnJoin') && document.activeElement !== $('verifyMuteOnJoin')) $('verifyMuteOnJoin').value = muteOnJoin;
  }
  // 入群问答自动通过（本群）
  const joinAnswer = data.joinAnswer || {};
  $('joinAnswerOn').checked = allBlocked ? false : joinAnswer.enabled === true;
  $('joinAnswerQuestion').value = joinAnswer.question || '';
  $('joinAnswerAnswer').value = joinAnswer.answer || '';
  for (const id of ['joinAnswerOn', 'joinAnswerQuestion', 'joinAnswerAnswer', 'joinAnswerSave']) {
    const el = $(id);
    if (el) el.disabled = allBlocked;
  }
  // 按 QQ 等级自动同意（本群）
  const joinLevel = data.joinLevel || {};
  $('joinLevelOn').checked = allBlocked ? false : joinLevel.enabled === true;
  $('joinLevelMin').value = Number(joinLevel.minLevel) || 30;
  $('joinLevelOn2').checked = allBlocked ? false : joinLevel.enabled === true;
  $('joinLevelMin2').value = Number(joinLevel.minLevel) || 30;
  for (const id of ['joinLevelOn', 'joinLevelMin', 'joinLevelSave', 'joinLevelOn2', 'joinLevelMin2', 'joinLevelSave2']) {
    const el = $(id);
    if (el) el.disabled = allBlocked;
  }
  // 本群 GitHub star 审核
  const joinStar = data.joinStar || {};
  $('joinStarOn').checked = allBlocked ? false : joinStar.enabled === true;
  $('joinStarRepo').value = joinStar.repoUrl || '';
  $('joinStarStatus').textContent = joinStar.repoSlug
    ? '当前项目：' + joinStar.repoSlug + (joinStar.enabled ? '（已启用）' : '（未启用）')
    : '还没有配置本群的 GitHub 项目';
  for (const id of ['joinStarOn', 'joinStarRepo', 'joinStarSave']) {
    const el = $(id);
    if (el) el.disabled = allBlocked;
  }
  // 本群名单链接自动同意
  const joinWhitelist = data.joinWhitelist || {};
  $('joinWhitelistOn').checked = allBlocked ? false : joinWhitelist.enabled === true;
  $('joinWhitelistUrl').value = joinWhitelist.url || '';
  $('joinWhitelistOutside').value = joinWhitelist.outside === 'reject' ? 'reject' : 'ignore';
  $('joinWhitelistStatus').textContent = joinWhitelist.enabled === true
    ? '已启用 · 名单里现在有 ' + (Number(joinWhitelist.count) || 0) + ' 个 QQ 号 · 名单外：'
      + (joinWhitelist.outside === 'reject' ? '自动拒绝' : '不管')
      + (joinWhitelist.fetchedAt ? ' · 上次拉取 ' + joinWhitelist.fetchedAt : '')
      + (joinWhitelist.error ? ' · 上次错误：' + joinWhitelist.error : '')
    : (joinWhitelist.url ? '未启用（关闭立即生效，只记录）' : '还没有配置本群的名单链接');
  for (const id of ['joinWhitelistOn', 'joinWhitelistUrl', 'joinWhitelistOutside', 'joinWhitelistSave', 'joinWhitelistRefresh', 'joinWhitelistProbe', 'joinWhitelistProbeBtn']) {
    const el = $(id);
    if (el) el.disabled = allBlocked;
  }
  $('cleanupOn').checked = allBlocked ? false : data.cleanup?.enabled === true;
  $('cleanupTime').value = data.cleanup?.time || '03:00';
  $('cleanupDays').value = data.cleanup?.days || 30;
  $('cleanupMode').value = data.cleanup?.mode || 'daily';
  $('cleanupEveryDays').value = data.cleanup?.everyDays || 7;
  $('cleanupMonthDay').value = data.cleanup?.monthDay || 1;
  $('cleanupMaxLevel').value = data.cleanup?.maxLevel ?? 1;
  for (const id of ['welcomeOn', 'welcomeText', 'welcomeBtn', 'verifyOn', 'verifySecondOn', 'verifySecondSave', 'verifyBtn', 'cleanupOn', 'cleanupTime', 'cleanupDays', 'cleanupMode', 'cleanupEveryDays', 'cleanupMonthDay', 'cleanupMaxLevel', 'cleanupBtn', 'fortuneOn', 'fortuneSave']) {
    const el = $(id);
    if (el) el.disabled = allBlocked;
  }
  const allBlockedHint = $('allBlockedHint');
  allBlockedHint.textContent = allBlocked
    ? '本群已屏蔽全部功能（新加入的群默认如此）。要开启任何功能，需要先在「其他群功能开关」里勾选并申请，管理员同意后才生效。'
    : '';
  allBlockedHint.style.display = allBlocked ? 'block' : 'none';
  $('managerList').innerHTML = (data.managers || []).map((item) => '<li class="item"><div>' + esc(memberLabel(item.name, item.memberOpenid)) + '<div class="muted">' + esc(item.memberOpenid) + '</div></div><button class="sm danger" data-manager-del="' + esc(item.memberOpenid) + '">取消</button></li>').join('');
  const verifying = data.joinVerifications || [];
  $('verifyList').innerHTML = verifying.map((item) => '<li class="item"><div>' + esc(memberLabel(item.name, item.memberOpenid))
    + '<div class="muted">' + esc(item.memberOpenid) + (item.deferred === true ? ' · 禁言中，暂缓验证' : '') + '</div></div>'
    + '<button class="sm" data-verify-skip="' + esc(item.memberOpenid) + '">跳过本次</button></li>').join('');
  $('verifyEmpty').style.display = verifying.length ? 'none' : 'block';
  $('fortuneOn').checked = data.fortune?.enabled === true;
  const fortunes = data.fortune?.records || [];
  $('fortuneList').innerHTML = fortunes.map((item) => '<li class="item"><div><div>' + esc(memberLabel(item.name, item.memberOpenid)) + '</div><div class="muted">' + esc(item.date) + '</div></div><div class="muted">' + esc(item.fortune || '') + '</div></li>').join('');
  $('fortuneEmpty').style.display = fortunes.length ? 'none' : 'block';
  $('annList').innerHTML = (data.announcements || []).map((item) => '<li class="item"><div><div>' + esc(item.name || '公告') + ' · ' + esc(item.date || '每天') + ' ' + esc(item.time) + '</div><div class="muted">' + esc(item.text) + '</div></div><div class="row"><button class="sm" data-ann-run="' + esc(item.id) + '">立即发</button><button class="sm danger" data-ann-del="' + esc(item.id) + '">删除</button></div></li>').join('');
}

// @ 成员下拉：点击后才拉取该群成员（不在页面加载时下发整个成员列表）
let groupMentionMembers = [];
let groupMentionLoading = false;
function renderMentionOptions() {
  const mention = $('mention');
  if (!mention) return;
  const keep = mention.value;
  const keyword = String($('memberSearch').value || '').trim().toLowerCase();
  const list = groupMentionMembers;
  mention.innerHTML = '<option value="">' + (list.length > 0 ? '不 @ 成员' : '点击加载群成员…') + '</option>';
  const seen = new Set();
  for (const item of list) {
    const openid = String(item.openid || '');
    if (openid.length === 0 || seen.has(openid)) continue;
    const label = item.name && String(item.name).trim().length > 0 ? item.name : ('成员' + openid.slice(-6));
    const extra = (item.qq ? ' · QQ ' + item.qq : '') + (item.level != null ? ' · 本群Lv ' + item.level : '');
    const haystack = (label + ' ' + (item.name || '') + ' ' + (item.qq || '') + ' ' + openid + ' ' + extra).toLowerCase();
    if (keyword.length > 0 && haystack.indexOf(keyword) < 0) continue;
    seen.add(openid);
    const option = document.createElement('option');
    option.value = openid;
    option.textContent = '@' + label + extra;
    mention.appendChild(option);
  }
  if (keep.length > 0 && seen.has(keep)) mention.value = keep;
}
async function loadGroupMembers() {
  if (groupMentionLoading || groupMentionMembers.length > 0) return;
  groupMentionLoading = true;
  try {
    const result = await api('/gapi/action?token=' + encodeURIComponent(TOKEN), {
      method: 'POST',
      body: JSON.stringify({ action: 'members-list' }),
    });
    groupMentionMembers = Array.isArray(result.members) ? result.members : [];
    renderMentionOptions();
  } catch (error) {
    toast(error.status === 403 ? '你无权限' : error.message);
  } finally {
    groupMentionLoading = false;
  }
}
async function load() {
  try {
    data = await api('/gapi/overview?token=' + encodeURIComponent(TOKEN));
    render();
  } catch (error) {
    toast(error.message);
  }
}
// 公告自动同步：只刷新公告区域，不重新渲染整页（避免覆盖正在输入的内容）
async function syncAnnouncements() {
  if (document.visibilityState === 'hidden' || !data) return;
  try {
    const fresh = await api('/gapi/overview?token=' + encodeURIComponent(TOKEN));
    data.pageAnnouncements = (fresh && fresh.pageAnnouncements) || [];
    renderAnnouncements();
  } catch (error) {
    // 同步失败静默，不影响当前页面
  }
}
setInterval(() => { void syncAnnouncements(); }, 60000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void syncAnnouncements();
});
$('sayBtn').onclick = async () => {
  const text = $('sayText').value.trim();
  if (!text) { toast('消息不能为空'); return; }
  $('sayBtn').disabled = true;
  $('sayText').readOnly = true;
  try {
    const ok = await act('say', { text, mention: $('mention').value || '' });
    if (ok) $('sayText').value = '';
  } finally {
    $('sayBtn').disabled = false;
    $('sayText').readOnly = false;
  }
};
$('memberRefresh').onclick = async () => {
  $('memberRefresh').disabled = true;
  try {
    const result = await api('/gapi/action?token=' + encodeURIComponent(TOKEN), {
      method: 'POST',
      body: JSON.stringify({ action: 'members-sync' }),
    });
    groupMentionMembers = [];
    groupMentionLoading = false;
    await load();
    toast(result && result.viaNapcat
      ? '已同步全部 ' + (result.groupsSynced || 0) + ' 个群：OneBot 共 ' + (result.totalNapcatMembers || 0) + ' 人，本群 ' + (result.napcatMembers || 0) + ' 人，本次补全 ' + (result.synced || 0) + ' 项（不再后台补全 QQ 等级，成员发言时会自动补）' + (result.matchedGroup === false ? '（该群未在 OneBot 中匹配到）' : '')
      : '已同步群成员：' + ((result && result.synced) || 0) + ' 人', true);
  } catch (error) {
    toast(error.status === 403 ? '你无权限' : error.message);
  } finally {
    $('memberRefresh').disabled = false;
  }
};
$('memberSearch').oninput = () => renderMentionOptions();
$('memberSearch').onfocus = () => { void loadGroupMembers(); };
$('mention').onfocus = () => { void loadGroupMembers(); };
$('mention').onmousedown = () => { void loadGroupMembers(); };
$('genBtn').onclick = () => act('generate', { topic: $('topic').value, mention: $('mention').value || '' });$('joinList').onclick = (event) => {
  const button = event.target.closest('button[data-join]');
  if (!button) return;
  act('join-approve', { memberOpenid: button.dataset.id, approve: button.dataset.join === 'approve' });
};
$('memberList').onclick = (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.mute) act('mute', { memberOpenid: button.dataset.mute, minutes: 60 });
  if (button.dataset.unmute) act('unmute', { memberOpenid: button.dataset.unmute });
  if (button.dataset.kick) { if (confirm('确定踢出这个成员？')) act('kick', { memberOpenid: button.dataset.kick }); }
  if (button.dataset.memberForget) { if (confirm('只从本地成员记录移除（不踢人），确定？')) act('member-forget', { memberOpenid: button.dataset.memberForget }); }
};
$('memberClear').onclick = async () => {
  if (!confirm('只清空本群的本地成员记录，不影响群里的成员，确定？')) return;
  $('memberClear').disabled = true;
  try {
    const result = await api('/gapi/action?token=' + encodeURIComponent(TOKEN), {
      method: 'POST',
      body: JSON.stringify({ action: 'members-clear' }),
    });
    groupMentionMembers = [];
    groupMentionLoading = false;
    await load();
    toast('已清空本群成员记录 ' + ((result && result.cleared) || 0) + ' 条', true);
  } catch (error) {
    toast(error.status === 403 ? '你无权限' : error.message);
  } finally {
    $('memberClear').disabled = false;
  }
};
$('blockBtn').onclick = () => {
  const allBlocked = data.blocks?.all === true;
  const all = $('featureGrid').querySelector('[data-feature="__all"]').checked;
  // 以「当前实际生效」的屏蔽集合为基准：全部屏蔽时所有功能都算关闭
  const blocked = new Set(allBlocked ? (data.features || []) : (data.blocks?.features || []));
  for (const input of $('featureGrid').querySelectorAll('input[data-feature]:not([data-feature="__all"])')) {
    if (input.checked) blocked.delete(input.dataset.feature);
    else blocked.add(input.dataset.feature);
  }
  if (all) {
    // 勾选「全部屏蔽」= 关闭所有功能，立即生效
    act('save-blocks', { all: true, features: [] });
    return;
  }
  act('save-blocks', { all: false, features: [...blocked] });
};
$('aiChatSave').onclick = () => {
  const allBlocked = data.blocks?.all === true;
  const blocked = new Set(allBlocked ? (data.features || []) : (data.blocks?.features || []));
  if ($('aiChatOn').checked) blocked.delete('chat'); else blocked.add('chat');
  if ($('autoOn').checked) blocked.delete('auto'); else blocked.add('auto');
  act('save-blocks', { all: false, features: [...blocked] });
};
// 问答库触发方式（本群）
$('qaTriggerSave').onclick = () => act('qa-trigger-mode', { mode: $('qaTriggerMode').value });
$('welcomeBtn').onclick = () => act('welcome-save', { enabled: $('welcomeOn').checked, text: $('welcomeText').value });
// 发送图片：先在浏览器里压缩（手机原图动辄几 MB，走公网隧道很慢甚至超时），再走 media 动作
let mediaFile = null;
function compressImage(file, maxDim, quality, maxBytes) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const data = canvas.toDataURL('image/jpeg', quality);
        URL.revokeObjectURL(url);
        const size = Math.floor(data.length * 3 / 4);
        if (size > maxBytes && quality > 0.5) {
          resolve(compressImage(file, Math.round(maxDim * 0.8), 0.7, maxBytes));
          return;
        }
        const base = String(file.name || 'image').replace(/\.[^.]*$/, '');
        resolve({ data, name: base + '.jpg', size, width, height });
      } catch (error) {
        URL.revokeObjectURL(url);
        resolve(null);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}
$('mediaFile').onchange = async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  if (file.type.indexOf('image/') !== 0) { toast('请选择图片文件'); event.target.value = ''; return; }
  if (file.size > 20 * 1024 * 1024) { toast('图片太大（超过 20MB）'); event.target.value = ''; return; }
  $('mediaHint').textContent = '正在压缩图片…';
  const compressed = await compressImage(file, 1600, 0.85, 1.6 * 1024 * 1024);
  if (!compressed) {
    toast('这个图片格式浏览器读不了，请换 JPG / PNG');
    $('mediaHint').textContent = '未选择文件';
    event.target.value = '';
    return;
  }
  if (compressed.size > 5 * 1024 * 1024) {
    toast('压缩后仍超过 5MB，请换小一点的图片');
    $('mediaHint').textContent = '未选择文件';
    event.target.value = '';
    return;
  }
  mediaFile = { name: compressed.name, data: compressed.data };
  $('mediaHint').textContent = '已选：' + file.name
    + '（压缩后 ' + (compressed.size / 1024 / 1024).toFixed(2) + 'MB，' + compressed.width + '×' + compressed.height + '）';
  event.target.value = '';
};
$('mediaBtn').onclick = async () => {
  if (!mediaFile) { toast('先选一张图片'); return; }
  $('mediaBtn').disabled = true;
  $('mediaBtn').textContent = '发送中…';
  try {
    const result = await act('media', {
      type: 1,
      data: mediaFile.data,
      fileName: mediaFile.name,
      caption: $('mediaCaption').value.trim(),
      mention: $('mention').value || '',
    });
    if (result) {
      mediaFile = null;
      $('mediaHint').textContent = '未选择文件';
      $('mediaCaption').value = '';
      $('mediaFile').value = '';
    }
  } finally {
    $('mediaBtn').disabled = false;
    $('mediaBtn').textContent = '发送图片';
  }
};
$('joinAnswerSave').onclick = () => act('join-answer-save', {
  enabled: $('joinAnswerOn').checked,
  question: $('joinAnswerQuestion').value,
  answer: $('joinAnswerAnswer').value,
});
$('joinLevelSave').onclick = () => act('join-level-save', {
  enabled: $('joinLevelOn').checked,
  minLevel: Number($('joinLevelMin').value) || 30,
});
$('joinLevelSave2').onclick = () => act('join-level-save', {
  enabled: $('joinLevelOn2').checked,
  minLevel: Number($('joinLevelMin2').value) || 30,
});
$('joinStarSave').onclick = () => act('join-star-save', {
  enabled: $('joinStarOn').checked,
  repoUrl: $('joinStarRepo').value.trim(),
});
$('joinWhitelistSave').onclick = () => act('join-whitelist-save', {
  enabled: $('joinWhitelistOn').checked,
  url: $('joinWhitelistUrl').value.trim(),
  outside: $('joinWhitelistOutside').value === 'reject' ? 'reject' : 'ignore',
});
$('joinWhitelistRefresh').onclick = async () => {
  $('joinWhitelistRefresh').disabled = true;
  try {
    const result = await act('join-whitelist-refresh', {});
    const info = (result && result.joinWhitelist) || {};
    $('joinWhitelistStatus').textContent = '已刷新 · 名单里现在有 ' + (Number(info.count) || 0) + ' 个 QQ 号'
      + (info.fetchedAt ? ' · ' + info.fetchedAt : '')
      + (info.error ? ' · 错误：' + info.error : '');
  } finally {
    $('joinWhitelistRefresh').disabled = false;
  }
};
$('joinWhitelistProbeBtn').onclick = async () => {
  const qq = $('joinWhitelistProbe').value.trim();
  if (!/^\d{5,11}$/.test(qq)) { $('joinWhitelistProbeResult').textContent = '请输入 5–11 位数字的 QQ 号'; return; }
  $('joinWhitelistProbeBtn').disabled = true;
  try {
    const result = await act('join-whitelist-check', { qq });
    const info = (result && result.joinWhitelist) || {};
    const label = info.matched ? '在名单里（会据此自动同意）' : '不在名单里';
    $('joinWhitelistProbeResult').textContent = 'QQ ' + qq + '：' + label + ' · 名单共 ' + (Number(info.count) || 0) + ' 个号';
  } catch {
    // act 已经提示错误
  } finally {
    $('joinWhitelistProbeBtn').disabled = false;
  }
};
$('verifyBtn').onclick = () => act('join-verify-save', { enabled: $('verifyOn').checked });
$('verifySecondSave').onclick = () => act('join-verify-second-save', { enabled: $('verifySecondOn').checked });
$('verifySettingsSave').onclick = () => act('join-verify-settings-save', {
  method: $('verifyMethod').value === 'button' ? 'button' : 'code',
  muteOnJoin: $('verifyMuteOnJoin').value === 'mute30d' ? 'mute30d' : 'none',
});
$('verifyFailSave').onclick = () => act('join-verify-fail-save', {
  failAction: $('verifyFailAction').value === 'mute' ? 'mute' : 'kick',
  muteMinutes: Number($('verifyFailMinutes').value) || 60,
});
$('verifyList').onclick = (event) => {
  const button = event.target.closest('button[data-verify-skip]');
  if (button) act('join-verify-skip', { memberOpenid: button.dataset.verifySkip });
};
$('cancelVerifyBtn').onclick = () => act('join-verify-skip', {});
$('cleanupBtn').onclick = () => act('cleanup-save', {
  enabled: $('cleanupOn').checked,
  time: $('cleanupTime').value,
  days: Number($('cleanupDays').value) || 30,
  maxLevel: Number($('cleanupMaxLevel').value) || 1,
  mode: $('cleanupMode').value,
  everyDays: Number($('cleanupEveryDays').value) || 7,
  monthDay: Number($('cleanupMonthDay').value) || 1,
});
$('managerAdd').onclick = () => act('manager-add', { memberOpenid: $('managerOpenid').value.trim(), name: $('managerName').value.trim() });$('managerList').onclick = (event) => { const button = event.target.closest('button[data-manager-del]'); if (button) act('manager-remove', { memberOpenid: button.dataset.managerDel }); };
$('infoBtn').onclick = async () => { const result = await act('group-info', {}); if (result && result.text) $('infoText').textContent = result.text; };
$('fortuneSave').onclick = () => act('fortune-save', { enabled: $('fortuneOn').checked });
$('annSave').onclick = () => act('announcement-save', { name: $('annName').value, date: $('annDate').value, time: $('annTime').value || '09:00', text: $('annText').value });
$('annList').onclick = (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.annRun) act('announcement-run', { id: button.dataset.annRun });
  if (button.dataset.annDel) act('announcement-remove', { id: button.dataset.annDel });
};
load();
</script>
</body>
</html>`
}
