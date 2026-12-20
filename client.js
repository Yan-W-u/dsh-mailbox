/**
 * dsh-mailbox — Client 半边：左侧栏入口 + 主区域面板。
 *
 * 两个注册成对出现，都由本插件的 effect 持有：
 *   sidebar.panellist（图标行，id = PANEL_ID）
 *   main（同 key 的主区域面板）
 * 面板只调 /plugins/dsh-mailbox/api/*，授权码只写不读。
 */

window.__ModuleLoader__.load({
  id: 'dsh-mailbox',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;

    const NS = 'dsh-mailbox';
    const PANEL_ID = 'dsh-mailbox';
    const ROUTE = '/plugins/dsh-mailbox/api';

    /* ------------------------------------------------------------- 文案 */

    const zh = {
      'switcher': '切换邮箱', 'addMailbox': '添加邮箱', 'fresh': '有新邮件', 'offline': '同步失败', 'loginAgain': '需登录',
      'inbox': '收件箱',
      'starred': '星标',
      'unread': '未读',
      'star': '添加星标',
      'unstar': '取消星标',
      'search': '搜索已加载的邮件',
      'noMatch': '没有匹配的邮件',
      'draftLabel': '草稿',
      'answered': '已回复',
      'more': '加载更多',
      'loading': '正在加载…',
      'retry': '重试',
      'cancel': '取消',
      'back': '返回列表',
      'prev': '上一封',
      'next': '下一封',
      'synced': '同步于 {at}',
      'reply': '回复',
      'cc': '抄送',
      'emptyBody': '这封邮件没有可显示的正文',
      'truncated': '邮件未读完，部分图片可能缺失。此操作最多读取 12 MiB。',
      'expandImages': '继续读取正文和图片',
      'imageLimit': '邮件仍不完整，已达到预览上限。',
      'remote': '加载本封外部图片',
      'remoteRisk': '加载外部图片可能让发件人知道你已读信。',
      'remoteOn': '已允许本封邮件加载 HTTPS 图片',
      'broken': '图片无法显示，可能已失效、未读完或格式不支持。',
      'viewImage': '查看大图',
      'previewNote': '已阻止远程图片和外部链接',
      'mismatch': '回复地址与发件地址不同，请核对收件人。',
      'check': '请核对收件人和主题',
      'confirm': '确认发送',
      'uncertain': '未收到投递确认。请先检查已发送邮件，避免重复发送。',
      'markFailed': '回信已发送，原邮件标记未同步。',
      'markPending': '回信已发送，原邮件标记仍在同步。',
      'edit': '返回编辑',
      'use': '使用这份草稿',
      'suggestion': 'AI 建议草稿',
      'draftHint': '切换邮件时保留草稿，关闭面板后清空',
      'hideReply': '收起回复',
      'policy': '点击后将邮件内容交给当前模型处理',
      'high': '风险较高，建议通过其他渠道核实身份后再回复。',
      'noneUnread': '没有未读邮件',
      'noneStarred': '没有星标邮件',
      'advanced': '收信与阅读',
      'assist': 'AI 与回复',
      'login': '连接邮箱',
      'connectHint': '登录后可阅读邮件、检查风险和起草回复。',
      'probed': 'IMAP 登录成功，找到 {n} 个目录',
      'smtpProbe': 'SMTP 加密连接正常',
      'clearConfirm': '确认清除授权码',
      'implicit': '隐式 TLS',
      'accountTest': '测试当前填写的设置，不保存或发信',
      'secret': '授权码只保存在 DSH 凭据中',
      'defaults': '留空使用当前默认模型',
      'provider': '模型服务',
      'model': '模型名称',
      'closePanel': '关闭',
      'switch': '更改邮箱或服务器时需要重新填写授权码',
      'foldersFailed': '目录加载失败，可刷新重试',
      'saveTest': '验证并保存',
      'original': '显示邮件详情',
      'clearDraft': '清空草稿',
      'confirmDiscard': '确认清空',
      'writing': '正在保存…',
      'testing': '正在测试…',
      'quoteNote': '引用内容可能包含个人信息，发送前请检查。',
      'chars': '{n} 字',
      'localDraft': '本次会话草稿',
      'reconfirm': '确认替换草稿',
      'tip': '使用 ↑ ↓ 切换邮件，按 / 搜索',
      'panel': '邮件',
      'title': '邮件',
      'settings.show': '账号设置',
      'settings.provider': '服务商',
      'settings.address': '邮箱地址',
      'settings.auth': '授权码 / 应用专用密码',
      'settings.authSet': '已保存（{at}）',
      'settings.authKeep': '留空保留现有授权码',
      'settings.imapHost': 'IMAP 主机',
      'settings.imapPort': 'IMAP 端口',
      'settings.smtpHost': 'SMTP 主机',
      'settings.smtpPort': 'SMTP 端口',
      'settings.folder': '默认目录',
      'settings.limit': '每页封数',
      'settings.bodyMax': '正文抓取上限（字节）',
      'settings.markSeen': '读完即标记已读',
      'settings.quote': '草稿引用原文',
      'settings.signature': '落款',
      'settings.signaturePh': '例如：—— YG',
      'settings.note': '审查口径（可选）',
      'settings.notePh': '例如，优先关注导师和课程邮件',
      'settings.save': '保存',
      'settings.saved': '设置已保存',
      'settings.test': '测试连接',
      'settings.clear': '清除授权码',
      'settings.cleared': '授权码已清除',
      'list.refresh': '刷新',
      'list.all': '全部',
      'list.loading': '正在收信…',
      'list.empty': '这个目录里没有邮件',
      'list.none': '选一封看正文',
      'list.total': '共 {exists} 封',
      'detail.reading': '读取中…',
      'detail.review': 'AI 审查',
      'detail.reviewing': '审查中…',
      'detail.risk': '风险',
      'detail.risk.none': '正常',
      'detail.risk.low': '低',
      'detail.risk.medium': '可疑',
      'detail.risk.high': '高危',
      'detail.needsReply': '建议回复',
      'detail.yes': '是',
      'detail.no': '否',
      'detail.draft': 'AI 草拟回复',
      'detail.drafting': '草拟中…',
      'detail.instruction': '补充要求（可选）',
      'detail.instructionPh': '例如：委婉拒绝，但要留余地',
      'detail.replyTo': '收件人',
      'detail.subject': '主题',
      'detail.body': '回信正文',
      'detail.bodyPh': '回信内容，可直接改',
      'detail.send': '发送回信',
      'detail.sending': '投递中…',
      'detail.sent': '已投递',
      'detail.attachments': '附件',
      'detail.inlineImages': '内嵌图片',
      'detail.htmlView': '图文预览',
      'detail.textView': '纯文本',
      'detail.markUnread': '标为未读',
      'detail.markRead': '标为已读',
    };

    const en = {
      'switcher': 'Switch mailbox', 'addMailbox': 'Add mailbox', 'fresh': 'New mail', 'offline': 'Sync failed', 'loginAgain': 'Sign in',
      'inbox': 'Inbox',
      'starred': 'Starred',
      'unread': 'Unread',
      'star': 'Star',
      'unstar': 'Unstar',
      'search': 'Search loaded mail',
      'noMatch': 'No matching messages',
      'draftLabel': 'Draft',
      'answered': 'Replied',
      'more': 'Load more',
      'loading': 'Loading…',
      'retry': 'Retry',
      'cancel': 'Cancel',
      'back': 'Back to list',
      'prev': 'Previous',
      'next': 'Next',
      'synced': 'Synced at {at}',
      'reply': 'Reply',
      'cc': 'Cc',
      'emptyBody': 'No message content to display',
      'truncated': 'Some images may be incomplete. Read up to 12 MiB for this message.',
      'expandImages': 'Load more content and images',
      'imageLimit': 'Partial message. Preview limit reached.',
      'remote': 'Load external images for this message',
      'remoteRisk': 'Loading images may tell the sender you opened this message.',
      'remoteOn': 'HTTPS images allowed for this message',
      'broken': 'Image unavailable, incomplete or unsupported.',
      'viewImage': 'View full image',
      'previewNote': 'Remote images and links are blocked',
      'mismatch': 'Reply-To differs from the sender. Verify the recipient.',
      'check': 'Check recipients and subject',
      'confirm': 'Confirm send',
      'uncertain': 'Delivery unconfirmed. Check Sent before sending again.',
      'markFailed': 'Sent. Could not update the original message.',
      'markPending': 'Sent. Mailbox flags are still syncing.',
      'edit': 'Edit',
      'use': 'Use this draft',
      'suggestion': 'Suggested reply',
      'draftHint': 'Drafts stay until the panel closes',
      'hideReply': 'Collapse reply',
      'policy': 'Sends the message to your selected model',
      'high': 'High risk. Verify the sender through a separate channel before replying.',
      'noneUnread': 'No unread mail',
      'noneStarred': 'No starred mail',
      'advanced': 'Inbox and reading',
      'assist': 'AI and replies',
      'login': 'Connect your email',
      'connectHint': 'Connect to read, review and reply.',
      'probed': 'IMAP connected, {n} folders',
      'smtpProbe': 'SMTP encryption verified',
      'clearConfirm': 'Confirm removal',
      'implicit': 'Implicit TLS',
      'accountTest': 'Test this form without saving or sending',
      'secret': 'App passwords are stored in DSH credentials',
      'defaults': 'Leave blank for default model',
      'provider': 'Model provider',
      'model': 'Model ID',
      'closePanel': 'Close',
      'switch': 'Enter a new app password when changing account or servers',
      'foldersFailed': 'Could not load folders. Refresh to retry.',
      'saveTest': 'Verify and save',
      'original': 'Show details',
      'clearDraft': 'Discard draft',
      'confirmDiscard': 'Confirm discard',
      'writing': 'Saving…',
      'testing': 'Testing…',
      'quoteNote': 'Quoted text may contain private information. Review before sending.',
      'chars': '{n} chars',
      'localDraft': 'Session draft',
      'reconfirm': 'Replace my draft',
      'tip': 'Use ↑ ↓ to navigate and / to search',
      'panel': 'Mail',
      'title': 'Mail',
      'settings.show': 'Account settings',
      'settings.provider': 'Provider',
      'settings.address': 'Address',
      'settings.auth': 'Auth code / app password',
      'settings.authSet': 'stored ({at})',
      'settings.authKeep': 'Leave blank to keep',
      'settings.imapHost': 'IMAP host',
      'settings.imapPort': 'IMAP port',
      'settings.smtpHost': 'SMTP host',
      'settings.smtpPort': 'SMTP port',
      'settings.folder': 'Default folder',
      'settings.limit': 'Messages per page',
      'settings.bodyMax': 'Body fetch cap (bytes)',
      'settings.markSeen': 'Mark read on open',
      'settings.quote': 'Quote original in drafts',
      'settings.signature': 'Signature',
      'settings.signaturePh': 'e.g. — YG',
      'settings.note': 'Review rules (optional)',
      'settings.notePh': 'e.g. treat course mail as medium risk',
      'settings.save': 'Save',
      'settings.saved': 'Settings saved',
      'settings.test': 'Test',
      'settings.clear': 'Clear auth code',
      'settings.cleared': 'Auth code removed',
      'list.refresh': 'Refresh',
      'list.all': 'All',
      'list.loading': 'Fetching…',
      'list.empty': 'No mail in this folder',
      'list.none': 'Pick a message',
      'list.total': '{exists} total',
      'detail.reading': 'Reading…',
      'detail.review': 'AI review',
      'detail.reviewing': 'Reviewing…',
      'detail.risk': 'Risk',
      'detail.risk.none': 'clean',
      'detail.risk.low': 'low',
      'detail.risk.medium': 'suspicious',
      'detail.risk.high': 'high',
      'detail.needsReply': 'Reply advised',
      'detail.yes': 'yes',
      'detail.no': 'no',
      'detail.draft': 'Draft reply',
      'detail.drafting': 'Drafting…',
      'detail.instruction': 'Extra instruction',
      'detail.instructionPh': 'e.g. decline politely but leave room',
      'detail.replyTo': 'To',
      'detail.subject': 'Subject',
      'detail.body': 'Reply body',
      'detail.bodyPh': 'Editable reply text',
      'detail.send': 'Send reply',
      'detail.sending': 'Sending…',
      'detail.sent': 'Sent',
      'detail.attachments': 'Attachments',
      'detail.inlineImages': 'Inline images',
      'detail.htmlView': 'HTML',
      'detail.textView': 'Plain text',
      'detail.markUnread': 'Mark unread',
      'detail.markRead': 'Mark read',
    };

    const DICTS = { zh, 'zh-cn': zh, 'zh-hans': zh, en, 'en-us': en };

    /** 不依赖 locale 服务是否支持插值，自己填 `{name}` 占位。 */
    function fmt(text, params) {
      return String(text ?? '').replace(/\{(\w+)\}/g, (whole, key) => (params && params[key] !== undefined ? String(params[key]) : whole));
    }

    const css = `

.dmb {
  --paper:var(--dsw-alias-bg-layer-1,#fff); --wash:var(--dsw-alias-bg-layer-2,#f5f7fa);
  --line:var(--dsw-alias-border-l1,#e5e8ef); --ink:var(--dsw-alias-label-primary,#1b263b);
  --sub:var(--dsw-alias-label-secondary,#65718a); --blue:var(--dsw-alias-brand-primary,#325fd3);
  --tint:color-mix(in srgb,var(--blue) 9%,var(--paper));
  --danger:var(--dsw-alias-state-error-primary,#cb3f44); --gold:#d99014;
  container:mailbox / inline-size; color:var(--ink); background:var(--paper);
  font:14px/1.55 system-ui,"Microsoft YaHei",sans-serif; height:100%; min-width:0;
  display:flex;flex-direction:column;isolation:isolate;overflow:hidden;
}
.dmb * {box-sizing:border-box; min-width:0}
.dmb h2,.dmb h3,.dmb p {margin:0;overflow-wrap:anywhere}
.dmb h2 {font-size:20px;font-weight:650;line-height:1.45}
.dmb h3 {font-size:15px;font-weight:600}
.dmb input,.dmb button,.dmb select,.dmb textarea {font:inherit;font-size:13px;color:inherit;margin:0}
.dmb input:not([type=checkbox]),.dmb select,.dmb textarea {
  width:100%;display:block;border:1px solid var(--line);padding:7px 10px;border-radius:8px;background:var(--paper);line-height:1.5;
}
.dmb input[type=checkbox] {accent-color:var(--blue);height:15px;width:15px}
.dmb select {cursor:pointer}
.dmb textarea {resize:vertical;min-height:110px;line-height:1.75}
.dmb input::placeholder,.dmb textarea::placeholder {color:var(--sub);opacity:.78}
.dmb button {display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid transparent;
  border-radius:8px;padding:6px 10px;min-height:32px;background:transparent;cursor:pointer;line-height:1.4;white-space:nowrap}
.dmb svg {flex:none}
.dmb .outline {border-color:var(--line);background:var(--paper)}
.dmb .icon {padding:6px;color:var(--sub)}
.dmb button:hover:not(:disabled) {color:var(--blue);background:var(--tint)}
.dmb button:disabled,.dmb :disabled {opacity:.52;cursor:default}
.dmb .primary {background:var(--blue);color:white;font-weight:550;padding-inline:15px}
.dmb .primary:hover:not(:disabled),.dmb .confirm:hover:not(:disabled) {background:var(--blue);color:white;filter:brightness(1.09)}
.dmb .confirm,.dmb .confirm:hover:not(:disabled) {color:white;background:var(--danger)}
.dmb :is(input,select,button,textarea,summary):focus-visible {outline:2px solid var(--blue);outline-offset:1px}
.dmb .row,.dmb .spread {display:flex;align-items:center;gap:8px}
.dmb .spread {justify-content:space-between}
.dmb .wrap {flex-wrap:wrap}
.dmb .fill {flex:1}
.dmb .clip {white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dmb .muted,.dmb small {color:var(--sub);font-size:12px}
.dmb .blue {color:var(--blue)}
.dmb .error {color:var(--danger)}
.dmb .gold {color:var(--gold)}
.dmb .top {min-height:60px;gap:12px;padding:10px 20px;border-bottom:1px solid var(--line)}
.dmb .brand {background:var(--blue);color:#fff;border-radius:10px;display:grid;place-items:center;width:34px;height:34px;flex:none}
.dmb .brand-title {font-size:17px;font-weight:630;flex:none}
.dmb .address {font-size:13px;padding-left:12px;border-left:1px solid var(--line);margin-left:4px}
.dmb .layout {display:grid;grid-template-columns:clamp(285px,30%,375px) minmax(0,1fr);flex:1;min-height:0}
.dmb .sidebar,.dmb .reader {display:flex;flex-direction:column;min-height:0}
.dmb .sidebar {border-right:1px solid var(--line);background:color-mix(in srgb,var(--wash) 32%,var(--paper))}
.dmb .filters {padding:13px 16px 0;display:grid;gap:10px}
.dmb .folder select {font-size:16px;font-weight:620;background:transparent;padding:4px 6px 4px 0;border:0;width:auto;max-width:100%}
.dmb .folder option {background:var(--paper)}
.dmb .search {position:relative;display:flex;align-items:center;color:var(--sub)}
.dmb .search svg {position:absolute;left:11px;pointer-events:none}
.dmb .search input:not([type=checkbox]) {padding:8px 30px 8px 35px;background:var(--wash);color:var(--ink);border-color:transparent}
.dmb .tabs {gap:18px}
.dmb .tabs button {padding:4px 1px 10px;min-height:34px;color:var(--sub);border-radius:0;border:0;border-bottom:2px solid transparent}
.dmb .tabs button[aria-pressed=true] {color:var(--blue);border-bottom-color:var(--blue);font-weight:600}
.dmb .count {display:inline-block;background:var(--tint);color:var(--blue);border-radius:6px;padding:1px 6px;font-size:11px}
.dmb .scroll {min-height:0;flex:1;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
.dmb .items {border-top:1px solid var(--line)}
.dmb .item {position:relative;border-bottom:1px solid var(--line)}
.dmb .item:hover {background:var(--wash)}
.dmb .item.selected {background:var(--tint);box-shadow:inset 3px 0 var(--blue)}
.dmb .open,.dmb .open:hover:not(:disabled) {width:100%;display:flex;align-items:center;justify-content:start;gap:11px;
  padding:16px 17px 16px 19px;text-align:left;border:0;border-radius:0;background:transparent;color:var(--ink)}
.dmb .open:focus-visible {outline-offset:-2px}
.dmb .avatar {flex:none;border-radius:50%;height:36px;width:36px;display:grid;place-items:center;font-size:15px;font-weight:600;line-height:1}
.dmb .sender {display:block;font-size:14px;font-weight:520}
.dmb .subject {display:block;color:var(--sub);margin-top:5px;line-height:1.55;padding-right:25px}
.dmb .unread .sender,.dmb .unread .subject {color:var(--ink);font-weight:650}
.dmb .unread:after {content:'';position:absolute;width:6px;height:6px;left:7px;top:calc(50% - 3px);border-radius:50%;background:var(--blue);pointer-events:none}
.dmb .item time {font-size:11.5px;color:var(--sub);flex:none}
.dmb .star {position:absolute;right:8px;bottom:7px}
.dmb .star:not(.gold) {opacity:.46}
.dmb .star:hover,.dmb .star:focus-visible {opacity:1}
.dmb .foot {padding:10px 16px;border-top:1px solid var(--line);font-size:12px;color:var(--sub)}
.dmb .center {display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:32px 15px;gap:9px}
.dmb .blank {width:78px;height:78px;border-radius:26px;background:var(--tint);display:grid;place-items:center;color:var(--blue);margin-bottom:10px}
.dmb .tools {border-bottom:1px solid var(--line);padding:9px 18px;gap:6px;flex-shrink:0;flex-wrap:wrap}
.dmb .tools .back {display:none}
.dmb .content {max-width:900px;margin:0 auto;padding:26px clamp(18px,3.1cqw,46px) 40px;overflow-wrap:anywhere}
.dmb .content>div,.dmb .content>section {margin-top:18px}
.dmb .content .avatar {width:40px;height:40px}
.dmb .people {align-items:flex-start}
.dmb .people details {margin-top:2px;font-size:12px;color:var(--sub)}
.dmb details summary {cursor:pointer}
.dmb .prose {white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.86;font-size:14.5px;user-select:text}
.dmb .body {border-top:1px solid var(--line);padding-top:22px}
.dmb .body img {display:block;max-width:100%;max-height:420px;margin:12px 0;object-fit:contain}
.dmb .body iframe {width:100%;height:clamp(340px,55vh,680px);border:1px solid var(--line);border-radius:8px;background:white}
.dmb .file {padding:6px 10px;border:1px solid var(--line);border-radius:7px;max-width:100%;font-size:12px;overflow-wrap:anywhere}
.dmb .review,.dmb .composer,.dmb .suggest {border:1px solid var(--line);padding:16px;border-radius:12px;display:grid;gap:12px;scroll-margin-block:15px}
.dmb .review,.dmb .suggest {background:color-mix(in srgb,var(--tint) 55%,var(--paper));font-size:13px;white-space:pre-wrap}
.dmb .review ul {margin:0;padding-left:18px}
.dmb .composer {box-shadow:0 4px 15px #15284c09}
.dmb .composer .inline {display:flex;align-items:center;gap:10px;border-bottom:1px solid var(--line)}
.dmb .inline span {flex:none;min-width:48px}
.dmb .inline input:not([type=checkbox]) {border:0}
.dmb .composer textarea {font-size:14px}
.dmb .notice {background:var(--tint);border-radius:8px;padding:9px 12px;font-size:13px;overflow-wrap:anywhere;white-space:pre-wrap}
.dmb .notice.error {background:color-mix(in srgb,var(--danger) 9%,var(--paper))}
.dmb .warn {background:color-mix(in srgb,#f6b64a 16%,var(--paper));border-left:3px solid var(--gold)}
.dmb .sidebar .notice {margin:8px}
.dmb dialog {padding:0;margin:auto;max-width:calc(100vw - 24px);width:630px;
  background:var(--paper);color:var(--ink);border:1px solid var(--line);border-radius:16px;box-shadow:0 25px 80px #030c2533}
.dmb dialog::backdrop {background:#0b162b50;backdrop-filter:blur(2px)}
.dmb form {display:flex;flex-direction:column;max-height:85vh}
.dmb .form-head,.dmb .actions {padding:14px 20px}
.dmb .form-head {border-bottom:1px solid var(--line)}
.dmb .actions {border-top:1px solid var(--line)}
.dmb .fields {padding:18px 22px;overflow-y:auto;display:flex;flex-direction:column;gap:14px}
.dmb .fields>* {flex-shrink:0}
.dmb .grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:12px}
.dmb .field {display:grid;gap:5px;align-content:start;font-size:13px}
.dmb .fields summary {font-weight:600;padding:10px 0}
.dmb .fields details {border-top:1px solid var(--line)}
.dmb .fields details>*:not(summary) {margin-top:8px}
.dmb .fields button {font-size:12px;min-height:26px;padding:2px 4px}
.dmb .actions .notice {width:100%}
.dmb .spin {animation:dmb-spin 1s linear infinite}
@keyframes dmb-spin {to{transform:rotate(360deg)}}
@container mailbox (max-width:720px) {
  .dmb .layout {grid-template-columns:1fr}
  .dmb .layout:not(.reading) .reader,.dmb .layout.reading .sidebar {display:none}
  .dmb .sidebar {border:0}
  .dmb .tools .back {display:inline-flex}
  .dmb .tools {padding:8px 10px;gap:3px}
  .dmb .top {padding:8px 13px;min-height:52px;gap:8px}
  .dmb .content {padding:18px 16px 35px}
}
@container mailbox (max-width:440px) {
  .dmb .wide {display:none}
  .dmb .tools button {padding:6px}
  .dmb .composer {padding:12px}
}
.dmb .pick {position:relative;max-width:100%}
.dmb .account-pick {max-width:min(55%,350px)}
.dmb .pick .trigger {max-width:100%;padding:5px 9px;gap:9px;border-radius:11px}
.dmb .account-pick .trigger {background:var(--wash);border:1px solid var(--line);font-weight:550;padding-left:6px}
.dmb .trigger .avatar {width:25px;height:25px;font-size:12px}
.dmb .pick .trigger[aria-expanded=true] {background:var(--tint);color:var(--blue);border-color:var(--blue)}
.dmb .folder .trigger {font-size:16px;font-weight:650}
.dmb .folder .pick {max-width:calc(100% - 50px)}
.dmb .popup {position:absolute;top:calc(100% + 7px);left:0;z-index:20;width:min(255px,85cqw);max-height:min(52vh,390px);
 overflow:auto;padding:6px;border:1px solid var(--line);border-radius:15px;background:var(--paper);box-shadow:0 12px 38px #17294a22,0 2px 6px #17294a0a}
.dmb .account-pick .popup {width:min(328px,88cqw)}
.dmb .popup button {width:100%;justify-content:flex-start;text-align:left;padding:10px;gap:10px;min-height:40px;border-radius:10px}
.dmb .popup .chosen {background:var(--tint);color:var(--blue);font-weight:600}
.dmb .popup small {display:block;font-weight:400;margin-top:2px}
.dmb .popup .menu-label {padding:5px 10px 8px;font-size:12px;color:var(--sub)}
.dmb .popup .add {margin-top:5px;border-top:1px solid var(--line);color:var(--blue);font-weight:600}
.dmb .dot {display:inline-block;background:#f34253;width:9px;height:9px;flex:none;border-radius:50%;box-shadow:0 0 0 3px #f342531a}
.dmb .tabs {gap:4px;background:var(--wash);padding:4px;border-radius:11px;margin-bottom:12px}
.dmb .tabs button {flex:1;min-height:30px;padding:5px 6px;border:0;border-radius:8px;font-weight:500}
.dmb .tabs button[aria-pressed=true] {background:var(--paper);box-shadow:0 1px 5px #18336018}
.dmb .search input:not([type=checkbox]) {border-color:var(--line);background:var(--paper);border-radius:11px}
.dmb .primary {border-radius:10px;box-shadow:0 2px 4px #345ccc21}
.dmb .outline {border-radius:10px}
.dmb button:not(:disabled):active {transform:translateY(1px)}
.dmb .field select,.dmb .grid select {appearance:none;padding-right:32px;background:linear-gradient(45deg,transparent 50%,var(--sub) 50%) calc(100% - 16px) center / 5px 5px no-repeat,linear-gradient(135deg,var(--sub) 50%,transparent 50%) calc(100% - 11px) center / 5px 5px no-repeat,var(--paper)}
@container mailbox (max-width:550px) {
 .dmb .brand-title,.dmb .top small[role=status] {display:none}
 .dmb .account-pick .popup {left:-40px}
 .dmb .account-pick {max-width:60%}
}
@media (prefers-reduced-motion:reduce) {.dmb .spin {animation:none}}
    `;

    const paths = {
      plus: 'M5 12h14M12 5v14', tick: 'M5 12l5 5L20 7',
      mail: 'M3 5h18v14H3z M3 6l9 7 9-7',
      read: 'M3 9l9-6 9 6v11H3z M3 9l9 6 9-6',
      inbox: 'M3 12l3-8h12l3 8v7H3z M3 12h5l2 3h4l2-3h5',
      search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
      star: 'M12 2.5l3.05 6.1 6.75.98-4.9 4.77 1.16 6.75L12 17.9l-6.06 3.2 1.16-6.75-4.9-4.77 6.75-.98z',
      settings: 'M4 6h7m4 0h5M4 12h3m4 0h9M4 18h10m4 0h2M15 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M11 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
      sync: 'M20 11a8 8 0 0 0-14-4L4 9m0-5v5h5m-5 4a8 8 0 0 0 14 4l2-2m0 5v-5h-5',
      ai: 'M10 4Q11 12 18 13Q11 14 10 22Q9 14 2 13Q9 12 10 4ZM19 2v7M15.5 5.5h7',
      reply: 'M10 5L3 11l7 6v-4c6 0 9 2 11 6 0-7-3-10-11-10z',
      send: 'M3 3l18 9-18 9 2-9zM5 12h16',
      prev: 'M6 15l6-6 6 6', next: 'M6 9l6 6 6-6', back: 'M19 12H4l7-7m-7 7 7 7',
      cross: 'M6 6l12 12M18 6 6 18', file: 'M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h4',
      spin: 'M21 12a9 9 0 1 1-9-9',
    };

    function icon(name, size = 16, fill = false) {
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, className: name === 'spin' ? 'spin' : '',
        fill: fill ? 'currentColor' : 'none', stroke: 'currentColor', strokeWidth: 1.75,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }, h('path', { d: paths[name] }));
    }

    function button(label, onClick, cls = '', symbol, props = {}) {
      return h('button', { type: 'button', onClick, className: cls, ...props }, symbol && icon(symbol), label);
    }

    function iconButton(label, onClick, symbol, props = {}) {
      return button(null, onClick, 'icon', symbol, { title: label, 'aria-label': label, ...props });
    }

    function notice(text, type = 'error') {
      return text && h('div', { className: 'notice ' + type, role: type === 'error' ? 'alert' : 'status' }, text);
    }

    function clock(value, full = false) {
      const date = new Date(value);
      if (!value || !Number.isFinite(date.getTime())) return '';
      const today = new Date();
      const time = { hour: '2-digit', minute: '2-digit', hour12: false };
      if (full) return date.toLocaleString(undefined, { ...time, month: 'short', day: 'numeric', year: 'numeric' });
      if (today.toDateString() === date.toDateString()) return date.toLocaleTimeString(undefined, time);
      return date.toLocaleDateString(undefined, {
        year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric', month: 'short', day: 'numeric',
      });
    }

    function bytes(value) {
      return value < 1024 ? value + ' B' : value < 1048576 ? Math.ceil(value / 1024) + ' KB' : (value / 1048576).toFixed(1) + ' MB';
    }

    function avatar(from) {
      const text = (from?.name || from?.address || '?').trim();
      const colors = [['#e2edff','#315fb4'],['#e2f4ee','#217960'],['#f2e8ff','#8651b6'],['#ffebd6','#a6611c'],['#fce4ee','#a84974']];
      const [background, color] = colors[(text.codePointAt(0) || 0) % colors.length];
      return h('span', { className: 'avatar', style: { background, color }, 'aria-hidden': true }, Array.from(text)[0]?.toUpperCase());
    }

    async function api(action, body, signal) {
      let payload;
      try {
        const response = await fetch(`${ROUTE}/${action}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: { 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          credentials: 'same-origin', signal, cache: 'no-store',
        });
        payload = await response.json();
        if (!response.ok && payload.ok !== false) throw new Error(`HTTP ${response.status}`);
      } catch (error) {
        if (action === 'send') error.deliveryUnknown = true;
        throw error;
      }
      if (payload?.ok !== true) {
        const error = new Error(payload?.error || '请求失败，请稍后重试');
        error.deliveryUnknown = !!payload?.deliveryUnknown;
        throw error;
      }
      return payload;
    }

    function PanelIcon({ size, active }) {
      const box = size || 16;
      return h('span', {
        style: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: box, height: box,
          color: active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)',
        },
      }, h('svg', {
        viewBox: '0 0 20 20', width: box, height: box, fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round', strokeLinecap: 'round',
        'aria-hidden': true,
      }, [
        h('rect', { key: 'b', x: 2.2, y: 4.4, width: 15.6, height: 11.2, rx: 2.2 }),
        h('path', { key: 'f', d: 'M2.9 5.6 10 11.1l7.1-5.5' }),
        active ? null : h('circle', { key: 'd', cx: 15.4, cy: 5.2, r: 2.1, fill: 'currentColor', stroke: 'none' }),
      ]));
    }

    /* --------------------------------------------------------------- 设置 */

    function accountForm(source, providers) {
      const value = source || {};
      const preset = providers.find((item) => item.id === value.provider) || providers[providers.length - 1] || {};
      const custom = value.provider === 'custom';
      return {
        provider: preset.id || 'qq',
        address: value.address || '',
        imapHost: value.imapHost || (custom ? '' : preset.imapHost || ''),
        imapPort: value.imapPort || preset.imapPort || 993,
        imapSecure: value.imapSecure !== false,
        smtpHost: value.smtpHost || (custom ? '' : preset.smtpHost || ''),
        smtpPort: value.smtpPort || preset.smtpPort || 465,
        smtpSecure: value.smtpSecure !== false,
        folder: value.folder || 'INBOX',
        listLimit: value.listLimit || 25,
        bodyMaxBytes: value.bodyMaxBytes || 120000,
        markSeenOnRead: value.markSeenOnRead !== false,
        quoteOriginal: value.quoteOriginal === true,
        signature: value.signature || '',
        reviewNote: value.reviewNote || '',
        aiProvider: value.aiProvider || '',
        aiModel: value.aiModel || '',
      };
    }

    function Picker({ label, trigger, options, value, choose, disabled, extra, account = false }) {
      const [open, setOpen] = useState(false);
      const root = useRef(null);
      const control = useRef(null);
      useEffect(() => {
        if (!open) return;
        const outside = e => { if (!root.current?.contains(e.target)) setOpen(false); };
        document.addEventListener('pointerdown', outside);
        root.current.querySelector('.chosen')?.focus();
        return () => document.removeEventListener('pointerdown', outside);
      }, [open]);
      function finish(id) {
        setOpen(false);
        control.current?.focus();
        choose(id);
      }
      function keys(e) {
        if (!open) return;
        e.stopPropagation();
        if (e.key === 'Escape') { setOpen(false); control.current.focus(); }
        if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
        e.preventDefault();
        const nodes = [...root.current.querySelectorAll('.popup button')];
        nodes[(nodes.indexOf(document.activeElement) + (e.key === 'ArrowUp' ? -1 : 1) + nodes.length) % nodes.length]?.focus();
      }
      return h('div', { className: 'pick' + (account ? ' account-pick' : ''), ref: root, onKeyDown: keys,
        onBlur: e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); } },
        h('button', { type: 'button', className: 'trigger', ref: control, disabled,
          'aria-expanded': open, 'aria-label': label, title: label, onClick: () => setOpen(!open) }, trigger, icon('next', 14)),
        open && h('div', { className: 'popup' },
          h('div', { className: 'menu-label' }, label),
          options.map(row => h('button', { type: 'button', key: row.id, className: value === row.id ? 'chosen' : '',
            'aria-pressed': value === row.id, onClick: () => finish(row.id) },
            row.icon, h('span', { className: 'fill clip' }, row.text, row.info && h('small', null, row.info)),
            row.badge, value === row.id && icon('tick'))),
          extra && button(extra, () => finish(null), 'add', 'plus')));
    }

    function Settings({ t, state, onClose, onSaved }) {
      const { account, providers } = state;
      const [form, setForm] = useState(() => accountForm(account, providers));
      const [auth, setAuth] = useState('');
      const [busy, setBusy] = useState('');
      const [result, setResult] = useState(null);
      const [confirm, setConfirm] = useState(false);
      const dialog = useRef(null);
      const preset = providers.find(item => item.id === form.provider);
      const changed = ['address', 'imapHost', 'smtpHost', 'imapPort', 'smtpPort', 'imapSecure', 'smtpSecure']
        .some(key => String(form[key]) !== String(account[key]));
      useEffect(() => {
        const current = dialog.current;
        current.showModal();
        return () => current.close();
      }, []);

      function change(field, value) {
        setConfirm(false);
        setResult(null);
        const patch = { [field]: value };
        if (field === 'provider') {
          const item = providers.find(row => row.id === value);
          for (const key of ['imapHost', 'smtpHost', 'imapPort', 'smtpPort', 'imapSecure', 'smtpSecure']) patch[key] = item[key];
          setAuth('');
        } else if (field === 'imapPort' && ['993', '143'].includes(value)) patch.imapSecure = value === '993';
        else if (field === 'smtpPort' && ['465', '587'].includes(value)) patch.smtpSecure = value === '465';
        setForm(current => ({ ...current, ...patch }));
      }

      function field(key, label, props = {}, options) {
        const attrs = {
          value: form[key], 'aria-label': label, onChange: event => change(key, event.target.value), disabled: !!busy, ...props,
        };
        return h('label', { className: 'field' }, h('span', null, label),
          options ? h('select', attrs, options.map(item => h('option', { key: item.id, value: item.id }, item.label)))
            : h('input', attrs));
      }

      function checkbox(key, label) {
        return h('label', { className: 'row' }, h('input', {
          type: 'checkbox', disabled: !!busy, checked: form[key], onChange: event => change(key, event.target.checked),
        }), label);
      }

      async function run(action) {
        if (busy) return;
        if (action === 'clear' && !confirm) { setConfirm(true); return; }
        setBusy(action);
        setResult(null);
        try {
          const input = action === 'clear' ? {} : { ...form, authCode: auth.trim() };
          const data = await api(action, { ...input, addAccount: !!state.adding, accountKey: account.key });
          if (action === 'test') {
            const smtp = data.smtp;
            setResult({
              type: smtp.ok ? '' : 'warn',
              text: fmt(t('probed'), { n: data.imap.folders.length }) + ' · ' +
                (smtp.ok ? t('smtpProbe') + ' (' + smtp.mode.toUpperCase() + ')' : 'SMTP · ' + smtp.error),
            });
          } else {
            setAuth('');
            await onSaved(action, data.accountId);
          }
        } catch (error) {
          setResult({ type: 'error', text: error.message });
        } finally {
          setBusy('');
        }
      }

      return h('dialog', {
        ref: dialog, 'aria-label': t('settings.show'),
        onCancel: e => { e.preventDefault(); if (!busy) onClose(); },
      }, h('form', { onSubmit: event => { event.preventDefault(); run('account'); } },
        h('div', { className: 'spread form-head' },
          h('h3', null, account.hasAuthCode ? t('settings.show') : t('login')),
          iconButton(t('closePanel'), onClose, 'cross', { disabled: !!busy })),
        h('div', { className: 'fields' },
          h('div', { className: 'grid' },
            field('provider', t('settings.provider'), {}, providers),
            field('address', t('settings.address'), { type: 'email', placeholder: 'you@example.com', required: true })),
          h('label', { className: 'field' }, h('span', null, t('settings.auth')),
            h('input', { type: 'password', value: auth, autoComplete: 'new-password', disabled: !!busy,
              placeholder: account.hasAuthCode && !changed ? t('settings.authKeep') : t('settings.auth'),
              onChange: e => { setAuth(e.target.value); setResult(null); setConfirm(false); } })),
          h('div', { className: 'spread wrap muted' },
            h('span', null, account.stored ? fmt(t('settings.authSet'), { at: clock(account.authCodeSavedAt, true) || account.authCodeAddress || account.address }) : t('secret')),
            account.stored && h('div', { className: 'row' },
              confirm && button(t('cancel'), () => setConfirm(false)),
              button(t(confirm ? 'clearConfirm' : 'settings.clear'), () => run('clear'), confirm ? 'confirm' : 'error', null, { disabled: !!busy }))),
          notice(account.credentialError || (changed && account.hasAuthCode ? t('switch') : preset?.hint), 'muted'),
          form.provider === 'custom' && ['imap', 'smtp'].map(name => h('div', { key: name, className: 'grid' },
            field(name + 'Host', t('settings.' + name + 'Host'), { placeholder: name + '.example.com', required: true }),
            field(name + 'Port', t('settings.' + name + 'Port'), { type: 'number', min: 1, max: 65535, required: true }),
            h('label', { className: 'field' }, name.toUpperCase() + ' · TLS',
              h('select', {
                value: form[name + 'Secure'] ? 'tls' : 'starttls', disabled: !!busy,
                onChange: e => change(name + 'Secure', e.target.value === 'tls'),
              }, h('option', { value: 'tls' }, t('implicit')), h('option', { value: 'starttls' }, 'STARTTLS'))))),
          h('details', null, h('summary', null, t('advanced')),
            h('div', { className: 'grid' },
              field('folder', t('settings.folder'), { required: true }),
              field('listLimit', t('settings.limit'), { type: 'number', min: 1, max: 200, required: true }),
              field('bodyMaxBytes', t('settings.bodyMax'), { type: 'number', min: 20000, max: 2000000, required: true })),
            checkbox('markSeenOnRead', t('settings.markSeen'))),
          h('details', null, h('summary', null, t('assist')),
            h('div', { className: 'grid' },
              field('aiProvider', t('provider'), { placeholder: state.runtime?.route?.provider || t('defaults') }),
              field('aiModel', t('model'), { placeholder: state.runtime?.route?.model || t('defaults') })),
            field('reviewNote', t('settings.note'), { placeholder: t('settings.notePh') }),
            h('label', { className: 'field' }, t('settings.signature'), h('textarea', {
              value: form.signature, onChange: event => change('signature', event.target.value),
              placeholder: t('settings.signaturePh'), rows: 3, style: { minHeight: 66 }, disabled: !!busy })),
            checkbox('quoteOriginal', t('settings.quote')),
            form.quoteOriginal && h('small', null, t('quoteNote')))),
        h('div', { className: 'row wrap actions' },
          result && notice(result.text, result.type),
          button(t(busy === 'test' ? 'testing' : 'settings.test'), () => run('test'), 'outline', busy === 'test' && 'spin',
            { disabled: !!busy, title: t('accountTest') }),
          h('div', { className: 'fill' }),
          button(t(busy === 'account' ? 'writing' : auth.trim() ? 'saveTest' : 'settings.save'), undefined,
            'primary', busy === 'account' && 'spin', { disabled: !!busy, type: 'submit' }))));
    }

    // template 内容不挂入页面。仅在用户为这封邮件明确放行后允许 HTTPS 图片。
    function safePreview(mail, remote, fallback) {
      const template = document.createElement('template');
      template.innerHTML = mail.html;
      const images = new Map();
      for (const image of [...mail.inlineImages, ...mail.attachments]) {
        if (!image.dataUrl) continue;
        if (image.contentId) images.set('cid:' + image.contentId.toLowerCase(), image.dataUrl);
        if (image.location) images.set(image.location, image.dataUrl);
        if (image.filename) images.set(image.filename, image.dataUrl);
      }
      let hasRemote = false;
      let budget = 24 * 1024 * 1024;
      const safe = new Set('p br div span b i em u strong s a hr img table thead tbody tfoot th tr td h1 h2 h3 h4 h5 h6 ul ol li blockquote pre code center small sub sup font'.split(' '));
      for (const el of template.content.querySelectorAll('*')) {
        const tag = el.localName;
        if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
            /^(script|style|iframe|object|svg|math|template|noscript|head|video|audio)$/.test(tag)) {
          el.remove();
          continue;
        }
        if (!safe.has(tag)) { el.replaceWith(...el.childNodes); continue; }
        const raw = (el.getAttribute('data-src') || el.getAttribute('data-original') || el.getAttribute('src') || '').trim();
        for (const attr of [...el.attributes]) {
          if (!['alt', 'title', 'colspan', 'rowspan', 'dir', 'align'].includes(attr.name)) el.removeAttribute(attr.name);
        }
        if (tag !== 'img') continue;
        let key = raw;
        if (/^cid:/i.test(raw)) {
          try { key = decodeURIComponent(raw); } catch { /* 保留原始引用 */ }
          key = 'cid:' + key.slice(4).trim().replace(/^<|>$/g, '').toLowerCase();
        }
        const src = images.get(key) || raw.replace(/^\/\//, 'https://');
        if (!el.alt) el.alt = fallback;
        if (/^data:image\/(?:png|gif|jpe?g|webp|bmp|avif|x-icon|vnd\.microsoft\.icon);base64,/i.test(src) && src.length <= budget) {
          budget -= src.length;
          el.setAttribute('src', src);
        } else if (/^https:\/\//i.test(src)) {
          hasRemote = true;
          if (remote) {
            el.referrerPolicy = 'no-referrer';
            el.setAttribute('src', src);
          }
        }
      }
      return { hasRemote, doc: `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; img-src data: ${remote ? 'https:' : ''}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
        <style>body{padding:12px;font:14px/1.7 system-ui;color:#162234;overflow-wrap:anywhere}img,table{max-width:100%}
        pre{white-space:pre-wrap}td,th{padding:4px}a{color:#3758a0}blockquote{border-left:3px solid #ddd;padding-left:10px}</style>
        ${template.innerHTML}` };
    }

    function Photo({ image, t, close }) {
      const dialog = useRef(null);
      const [failed, setFailed] = useState(false);
      useEffect(() => {
        const node = dialog.current;
        node.showModal();
        return () => node.close();
      }, []);
      return h('dialog', { ref: dialog, onCancel: close, onKeyDown: e => e.stopPropagation(),
        style: { width: 'fit-content', maxWidth: '95vw', padding: 14 } },
        h('div', { className: 'spread' }, h('strong', { className: 'clip' }, image.filename || t('detail.inlineImages')),
          iconButton(t('closePanel'), close, 'cross')),
        failed ? notice(t('broken')) : h('img', { src: image.dataUrl, alt: image.filename || t('viewImage'),
          style: { maxHeight: '78vh', maxWidth: '88vw', margin: 0 }, onError: () => setFailed(true) }));
    }

    function MailBody({ t, mail, expand, expanded, expanding, expandError }) {
      const [html, setHtml] = useState(false);
      const [remote, setRemote] = useState(false);
      const [photo, setPhoto] = useState(null);
      const preview = React.useMemo(() => mail.html && safePreview(mail, remote, t('broken')), [mail, remote, t]);
      return h('section', { className: 'body' },
        mail.truncated && notice(t(expanded ? 'imageLimit' : 'truncated'), 'warn'),
        mail.truncated && !expanded && button(t(expanding ? 'loading' : 'expandImages'), expand, 'outline blue',
          expanding ? 'spin' : 'next', { disabled: expanding }),
        expandError && notice(expandError),
        preview.hasRemote && !remote && h('div', { className: 'row wrap', style: { marginBlock: 10 } },
          button(t('remote'), () => { setRemote(true); setHtml(true); }, 'outline blue'),
          h('small', null, t('remoteRisk'))),
        mail.html && h('div', { className: 'spread wrap', style: { marginBottom: 10 } },
          button(t(html ? 'detail.textView' : 'detail.htmlView'), () => setHtml(!html), 'outline'),
          html && h('small', null, t(remote ? 'remoteOn' : 'previewNote'))),
        html ? h('iframe', { title: t('detail.htmlView'), sandbox: '', referrerPolicy: 'no-referrer', srcDoc: preview.doc })
          : h('div', { className: 'prose', dir: 'auto' }, mail.body || t('emptyBody'),
            mail.inlineImages.map((image, index) => h('button', {
              key: index, type: 'button', style: { display: 'block', maxWidth: '100%', cursor: 'zoom-in' },
              title: t('viewImage'), onClick: () => setPhoto(image),
            }, h('img', { src: image.dataUrl, loading: 'lazy', alt: image.filename || t('broken') })))),
        photo && h(Photo, { image: photo, t, close: () => setPhoto(null) }),
        !!mail.attachments.length && h('div', { className: 'row wrap', style: { marginTop: 18 } },
          h('small', null, t('detail.attachments')),
          mail.attachments.map((file, index) => h(file.dataUrl ? 'button' : 'span', {
            key: index, className: 'row file', ...(file.dataUrl ? { type: 'button', title: t('viewImage'),
              onClick: () => setPhoto(file) } : {}) },
            file.dataUrl && h('img', { src: file.dataUrl, alt: '', style: { width: 42, height: 42, margin: 0 } }),
            icon('file'), h('span', null, file.filename), h('small', null, bytes(file.size))))));
    }

    function Review({ t, review, route, onDraft }) {
      const level = review.risk.level;
      return h('section', { className: 'review' },
        h('div', { className: 'row wrap' }, icon('ai'), h('strong', null, t('detail.review')),
          h('strong', { className: level === 'high' ? 'error' : level === 'medium' ? 'gold' : 'blue' },
            t('detail.risk') + ' · ' + t('detail.risk.' + level)), h('small', null, review.category),
          h('small', { className: 'fill clip' }, route.provider + ' / ' + route.model)),
        h('p', null, review.summary),
        !!review.risk.signals.length && h('ul', null, review.risk.signals.map((signal, i) => h('li', { key: i }, signal))),
        h('p', null, h('strong', null, t('detail.needsReply') + ' · ' + t(review.needsReply ? 'detail.yes' : 'detail.no')),
          '  ', review.replyAdvice),
        level === 'high' && notice(t('high'), 'warn'),
        review.replyDraft && h('details', null, h('summary', null, t('suggestion')),
          h('p', { style: { marginBlock: 10 } }, review.replyDraft),
          button(t('use'), () => onDraft(review.replyDraft), 'outline', 'reply')));
    }

    const mailKey = item => JSON.stringify([item.folder, item.uidValidity, item.uid]);
    const addresses = list => list.map(item => item.address).filter(Boolean).join(', ');
    const requestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');

    function blankDraft(mail) {
      return {
        to: (mail.replyTo[0]?.address || mail.from?.address || '').trim(), cc: '',
        subject: /^re:/i.test(mail.subject) ? mail.subject : 'Re: ' + mail.subject,
        body: '', instruction: '', open: false,
      };
    }

    function Reader({ t, item, account, drafts, setDrafts, onPatch, onFlag, pending, sending, setSending, navigate, close, flagError }) {
      const key = mailKey(item);
      const [mail, setMail] = useState(null);
      const [expansion, setExpansion] = useState({});
      const expansionJob = useRef(null);
      const [error, setError] = useState('');
      const [attempt, setAttempt] = useState(0);
      const [ai, setAi] = useState('');
      const [review, setReview] = useState(null);
      const [note, setNote] = useState(null);
      const [suggestion, setSuggestion] = useState('');
      const [confirm, setConfirm] = useState(null);
      const [discard, setDiscard] = useState(false);
      const [sent, setSent] = useState(null);
      const content = useRef(null);
      const composer = useRef(null);
      const confirmation = useRef(null);
      const textarea = useRef(null);
      const job = useRef(null);
      const lock = useRef(false);
      const ref = { uid: item.uid, folder: item.folder, uidValidity: item.uidValidity, accountKey: account.key };
      const draft = drafts[key] || (mail && blankDraft(mail));
      const show = draft?.open;
      const changedAddress = !!mail?.replyTo[0]?.address && mail.replyTo[0].address.toLowerCase() !== mail.from.address.toLowerCase();

      useEffect(() => {
        const read = new AbortController();
        setError('');
        api('read', ref, read.signal).then(({ mail: next }) => {
          if (read.signal.aborted) return;
          if (next.uid !== ref.uid || next.folder !== ref.folder) throw new Error(t('retry'));
          setMail(next);
          onPatch(item, { seen: next.seen, flagged: next.flagged, answered: next.answered });
          if (next.flagError) setNote({ text: next.flagError, type: 'warn' });
        }).catch(err => { if (!read.signal.aborted) setError(err.message); });
        return () => { read.abort(); job.current?.abort(); expansionJob.current?.abort(); };
      }, [key, attempt]);

      async function expand() {
        const controller = new AbortController();
        expansionJob.current = controller;
        setExpansion({ expanding: true });
        try {
          const { mail: full } = await api('read', { ...ref, expandImages: true }, controller.signal);
          if (controller.signal.aborted || mailKey(full) !== key) return;
          setMail(full);
          setExpansion({ expanded: true });
        } catch (err) {
          if (!controller.signal.aborted) setExpansion({ expandError: err.message });
        }
      }

      useEffect(() => {
        if (!confirm) return;
        confirmation.current?.scrollIntoView({ block: 'nearest' });
        const timer = setTimeout(() => setConfirm(null), 20000);
        return () => clearTimeout(timer);
      }, [confirm]);

      useEffect(() => {
        if (sent || note) {
          const notices = content.current?.querySelectorAll('.notice');
          notices?.[notices.length - 1]?.scrollIntoView({ block: 'nearest' });
        }
      }, [sent, note]);

      function update(patch) {
        setConfirm(null);
        setDiscard(false);
        setDrafts(current => ({ ...current, [key]: { ...blankDraft(mail), ...current[key], ...patch } }));
      }

      function focusReply() {
        requestAnimationFrame(() => {
          composer.current?.scrollIntoView({ block: 'nearest' });
          textarea.current?.focus({ preventScroll: true });
        });
      }

      function openReply() {
        update({ open: true });
        setSent(null);
        focusReply();
      }

      function offer(text) {
        if (draft?.body?.trim()) {
          setSuggestion(text);
          update({ open: true });
        } else {
          update({ open: true, body: text });
          setSuggestion('');
        }
        focusReply();
      }

      async function generate(action) {
        if (ai || sending) return;
        setNote(null);
        setConfirm(null);
        setAi(action);
        const controller = new AbortController();
        job.current = controller;
        try {
          const result = await api(action, { ...ref, instruction: draft.instruction }, controller.signal);
          if (controller.signal.aborted) return;
          if (action === 'review') {
            setReview(result);
            content.current?.scrollTo(0, 0);
          } else {
            // 生成期间仍允许输入，新结果始终先预览，不覆盖正在编辑的正文。
            setSuggestion(result.draft);
            composer.current?.scrollIntoView({ block: 'nearest' });
          }
        } catch (err) {
          if (!controller.signal.aborted) {
            setNote({ text: err.message, type: 'error' });
          }
        } finally {
          if (!controller.signal.aborted) setAi('');
        }
      }

      function removeDraft() {
        setDrafts(current => { const next = { ...current }; delete next[key]; return next; });
        setSuggestion('');
        setDiscard(false);
        setConfirm(null);
      }

      function arm() {
        if (sending || ai) return;
        setNote(null);
        setDiscard(false);
        setConfirm({
          ...ref, requestId: requestId(), to: draft.to.trim(), cc: draft.cc.trim(), subject: draft.subject.trim(),
          body: draft.body, inReplyTo: mail.messageId, references: mail.references, confirm: true,
        });
      }

      async function send() {
        if (!confirm || lock.current) return;
        lock.current = true;
        setSending(true);
        setConfirm(null);
        setNote(null);
        try {
          const data = await api('send', confirm);
          removeDraft();
          if (data.marked) onPatch(item, { seen: true, answered: true });
          setSent({ type: data.marked ? '' : 'warn', text: data.marked
            ? t('detail.sent') + ' · ' + data.accepted.join(', ') : t(data.marked === null ? 'markPending' : 'markFailed') });
        } catch (err) {
          if (err.deliveryUnknown) update({ uncertain: true });
          setNote({ type: 'error', text: err.deliveryUnknown ? t('uncertain') : err.message });
        } finally {
          lock.current = false;
          setSending(false);
        }
      }

      function input(name, label, props = {}) {
        return h('label', { className: 'inline' }, h('span', { className: 'muted' }, label),
          h('input', { value: draft[name], disabled: sending, onChange: e => update({ [name]: e.target.value }), ...props }));
      }

      function renderComposer() {
        return h('section', { className: 'composer', ref: composer },
          h('div', { className: 'spread' }, h('h3', null, t('reply')),
            h('div', { className: 'row' },
              button(t(discard ? 'confirmDiscard' : 'clearDraft'), () => discard ? removeDraft() : setDiscard(true),
                discard ? 'confirm' : 'muted', null, { disabled: sending || !!ai }),
              iconButton(t('hideReply'), () => update({ open: false }), 'cross', { disabled: sending || !!ai }))),
          changedAddress && notice(t('mismatch'), 'warn'),
          input('to', t('detail.replyTo'), { spellCheck: false }),
          input('cc', t('cc'), { spellCheck: false }),
          input('subject', t('detail.subject')),
          h('div', { className: 'row wrap' },
            h('input', { style: { flex: '1 1 180px' }, placeholder: t('detail.instructionPh'), 'aria-label': t('detail.instruction'),
              value: draft.instruction, onChange: e => update({ instruction: e.target.value }), disabled: sending || !!ai, maxLength: 4000 }),
            button(t(ai === 'draft' ? 'detail.drafting' : 'detail.draft'), () => generate('draft'), 'outline blue',
              ai === 'draft' ? 'spin' : 'ai', { disabled: !!ai || sending, title: t('policy') })),
          suggestion && h('div', { className: 'suggest' },
            h('div', { className: 'spread' }, h('strong', null, t('suggestion')),
              iconButton(t('closePanel'), () => setSuggestion(''), 'cross', { disabled: sending })),
            h('p', null, suggestion),
            button(t(draft.body.trim() ? 'reconfirm' : 'use'), () => {
              update({ body: suggestion });
              setSuggestion('');
              focusReply();
            }, 'outline', null, { disabled: sending })),
          h('textarea', { ref: textarea, rows: 7, 'aria-label': t('detail.body'), placeholder: t('detail.bodyPh'),
            value: draft.body, disabled: sending, onChange: e => update({ body: e.target.value }) }),
          h('div', { className: 'spread wrap muted' },
            h('span', null, fmt(t('chars'), { n: draft.body.length }), ' · ', t('draftHint')),
            !confirm && button(t(sending ? 'detail.sending' : 'detail.send'), arm, 'primary', sending ? 'spin' : 'send',
              { disabled: sending || !!ai || !draft.body.trim() || !draft.to.trim() || !draft.subject.trim() || draft.uncertain })),
          confirm && h('div', { className: 'notice warn', role: 'alert', ref: confirmation },
            h('strong', null, t('check')),
            h('p', null, t('detail.replyTo') + ' · ' + confirm.to),
            confirm.cc && h('p', null, t('cc') + ' · ' + confirm.cc),
            h('p', null, t('detail.subject') + ' · ' + confirm.subject),
            review?.review.risk.level === 'high' && h('strong', { className: 'error' }, t('high')),
            h('div', { className: 'row wrap', style: { justifyContent: 'end', marginTop: 10 } },
              button(t('edit'), () => setConfirm(null), 'outline'), button(t('confirm'), send, 'confirm', 'send'))),
          draft.uncertain ? notice(t('uncertain'), 'warn') : note && notice(note.text, note.type));
      }

      return h('main', { className: 'reader' },
        h('div', { className: 'row tools' },
          iconButton(t('back'), close, 'back', { className: 'icon back', disabled: sending }),
          iconButton(t('prev'), navigate.prev, 'prev', { disabled: !navigate.prev || sending }),
          iconButton(t('next'), navigate.next, 'next', { disabled: !navigate.next || sending }),
          h('div', { className: 'fill' }),
          iconButton(t(item.seen ? 'detail.markUnread' : 'detail.markRead'),
            () => onFlag(item, { seen: !item.seen }), item.seen ? 'mail' : 'read',
            { disabled: !mail || sending || pending }),
          button(t(ai === 'review' ? 'detail.reviewing' : 'detail.review'), () => generate('review'),
            'outline blue', ai === 'review' ? 'spin' : 'ai', { disabled: !mail || !!ai || sending, title: t('policy') }),
          button(t('reply'), openReply, 'primary', 'reply', { disabled: !mail || sending })),
        h('div', { className: 'scroll', ref: content },
          h('article', { className: 'content' },
            h('h2', { dir: 'auto' }, mail?.subject || item.subject),
            h('div', { className: 'row people' }, avatar(item.from),
              h('div', { className: 'fill' },
                h('div', { className: 'spread wrap' },
                  h('strong', null, item.from.name || item.from.address), h('small', null, clock(item.date, true) || item.date)),
                item.from.name && h('small', null, item.from.address),
                mail && h('details', null, h('summary', null, t('original')),
                  h('p', null, t('detail.replyTo') + ' · ' + addresses(mail.to)),
                  !!mail.cc.length && h('p', null, t('cc') + ' · ' + addresses(mail.cc)),
                  !!mail.replyTo.length && h('p', null, 'Reply-To · ' + addresses(mail.replyTo)),
                  h('p', null, bytes(mail.size))))),
            !mail && (error
              ? h('div', null, notice(error), button(t('retry'), () => setAttempt(n => n + 1), 'outline', 'sync'))
              : h('div', { className: 'row muted', role: 'status' }, icon('spin'), t('detail.reading'))),
            flagError && notice(flagError),
            !show && note && notice(note.text, note.type),
            !show && changedAddress && notice(t('mismatch'), 'warn'),
            review && h(Review, { t, ...review, onDraft: offer }),
            mail && h(MailBody, { t, mail, expand, ...expansion }),
            sent && notice(sent.text, sent.type),
            mail && (show ? renderComposer()
              : h('div', { className: 'row wrap' },
                button(t('reply'), openReply, 'outline', 'reply', { disabled: sending }),
                draft.body && h('small', null, t('localDraft')))))));
    }

    function MessageRow({ t, item, active, hasDraft, onRead, onFlag, pending, sending }) {
      const title = item.from?.name || item.from?.address || '?';
      const star = t(item.flagged ? 'unstar' : 'star');
      return h('div', { className: 'item' + (active ? ' selected' : '') + (!item.seen ? ' unread' : '') },
        h('button', {
          type: 'button', className: 'open', onClick: onRead, 'aria-current': active ? 'true' : undefined,
          disabled: sending, title: title + ' · ' + item.subject,
        }, avatar(item.from),
          h('span', { className: 'fill' },
            h('span', { className: 'spread' },
              h('span', { className: 'clip sender' }, title),
              h('time', { title: item.date }, clock(item.timestamp || item.date))),
            h('span', { className: 'clip subject', dir: 'auto' },
              hasDraft && h('span', { className: 'error' }, '[' + t('draftLabel') + '] '),
              item.answered && h('span', { title: t('answered') }, '↩ '), item.subject))),
        h('button', {
          type: 'button', onClick: onFlag, disabled: pending || sending, title: star, 'aria-label': star,
          'aria-pressed': item.flagged, className: 'icon star' + (item.flagged ? ' gold' : ''),
        }, icon(pending ? 'spin' : 'star', 15, item.flagged)));
    }

    function empty(title, subtitle, symbol = 'mail', action) {
      return h('div', { className: 'fill center' }, h('div', { className: 'blank' }, icon(symbol, 36)),
        h('h3', null, title), subtitle && h('small', null, subtitle), action);
    }

    const initialList = { items: [], unseen: null, exists: 0, nextBeforeUid: null, uidValidity: null };

    function Inbox({ t, account, initialFolder, acknowledge, drafts, setDrafts, sending, setSending }) {
      const [folder, setFolder] = useState(initialFolder);
      const [folders, setFolders] = useState([]);
      const [filter, setFilter] = useState('list.all');
      const [query, setQuery] = useState('');
      const [list, setList] = useState(initialList);
      const [busy, setBusy] = useState(true);
      const [error, setError] = useState('');
      const [selected, setSelected] = useState(null);
      const [pending, setPending] = useState({});
      const [flagError, setFlagError] = useState(null);
      const searchBox = useRef(null);
      const rows = useRef(null);
      const job = useRef(null);
      const currentView = useRef(null);
      const view = JSON.stringify([folder, filter]);
      const key = account.key;

      async function load(more = false, reloadFolders = false) {
        job.current?.abort();
        const controller = new AbortController();
        job.current = controller;
        setBusy(true);
        setFlagError(null);
        setError('');
        try {
          const data = await api('list', {
            accountKey: key, folder, unseenOnly: filter === 'unread', flaggedOnly: filter === 'starred',
            includeFolders: !more && (!folders.length || reloadFolders),
            ...(more ? { beforeUid: list.nextBeforeUid, uidValidity: list.uidValidity } : {}),
          }, controller.signal);
          if (controller.signal.aborted) return;
          if (!more && folder === 'INBOX' && filter === 'list.all') acknowledge(account, data);
          if (data.folders) setFolders(data.folders);
          if (data.folders === null) setError(t('foldersFailed'));
          const fresh = data.items.map(item => ({ ...item, uidValidity: data.uidValidity }));
          setList(old => {
            const items = more ? [...old.items, ...fresh.filter(item => !old.items.some(prev => prev.uid === item.uid))] : fresh;
            return { ...data, items, unseen: more ? old.unseen : data.unseen, synced: Date.now() };
          });
          if (!more) {
            rows.current?.scrollTo(0, 0);
            setSelected(current => fresh.some(item => mailKey(item) === current) ? current : null);
          }
        } catch (err) {
          if (!controller.signal.aborted) setError(err.message);
        } finally {
          if (!controller.signal.aborted) setBusy(false);
        }
      }

      useEffect(() => {
        currentView.current = view;
        setList(initialList);
        setSelected(null);
        setQuery('');
        load();
        return () => { currentView.current = null; job.current?.abort(); };
      }, [view]);

      function patch(item, update) {
        if (currentView.current !== view) return;
        const target = mailKey(item);
        setList(old => {
          const previous = old.items.find(row => mailKey(row) === target);
          if (!previous) return old;
          const delta = update.seen == null ? 0 : Number(previous.seen) - Number(update.seen);
          return {
            ...old, unseen: old.unseen == null ? null : Math.max(0, old.unseen + delta),
            items: old.items.map(row => mailKey(row) === target ? { ...row, ...update } : row),
          };
        });
      }

      async function flag(item, change) {
        const id = mailKey(item);
        if (pending[id]) return;
        setPending(old => ({ ...old, [id]: true }));
        setFlagError(null);
        try {
          await api('flag', { accountKey: key, folder, uid: item.uid, uidValidity: item.uidValidity, ...change });
          patch(item, change);
        } catch (err) {
          if (currentView.current === view) setFlagError({ id, text: err.message });
        } finally {
          setPending(old => ({ ...old, [id]: false }));
        }
      }

      const term = query.trim().toLowerCase();
      const items = list.items.filter(item => {
        if (mailKey(item) !== selected && ((filter === 'unread' && item.seen) || (filter === 'starred' && !item.flagged))) return false;
        return !term || [item.subject, item.from.address, item.from.name, addresses(item.to)].join(' ').toLowerCase().includes(term);
      });
      const active = list.items.find(item => mailKey(item) === selected);
      const index = items.findIndex(item => mailKey(item) === selected);
      const choose = item => {
        if (sending || !item) return;
        setSelected(mailKey(item));
      };
      const navigate = {
        prev: index > 0 ? () => choose(items[index - 1]) : null,
        next: index + 1 < items.length ? () => choose(items[index + 1]) : null,
      };

      useEffect(() => {
        if (selected) rows.current?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
      }, [selected]);

      function keyboard(event) {
        if (sending || event.altKey || event.metaKey || event.ctrlKey || event.isComposing ||
          /^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName)) return;
        if (event.key === '/') searchBox.current?.focus();
        else if (event.key === 'Escape') setSelected(null);
        else if (event.key === 'ArrowDown') navigate.next?.();
        else if (event.key === 'ArrowUp') navigate.prev?.();
        else return;
        event.preventDefault();
        event.stopPropagation();
      }

      const none = term ? 'noMatch' : filter === 'unread' ? 'noneUnread' : filter === 'starred' ? 'noneStarred' : 'list.empty';
      const folderNames = [...new Set([account.folder, 'INBOX', ...folders, folder])];
      return h('div', { className: 'layout' + (active ? ' reading' : ''), onKeyDown: keyboard, tabIndex: 0 },
        h('aside', { className: 'sidebar' },
          h('div', { className: 'filters' },
            h('div', { className: 'row folder' },
              h(Picker, { label: t('settings.folder'), value: folder, disabled: sending, choose: setFolder,
                trigger: h(React.Fragment, null, icon('inbox', 19), h('span', { className: 'clip' }, folder === 'INBOX' ? t('inbox') : folder)),
                options: folderNames.map(name => ({ id: name, text: name === 'INBOX' ? t('inbox') : name, icon: icon('inbox') })) }),
              h('div', { className: 'fill' }),
              iconButton(t('list.refresh'), () => load(false, true), busy ? 'spin' : 'sync', { disabled: busy || sending })),
            h('div', { className: 'search' }, icon('search'),
              h('input', { type: 'search', ref: searchBox, placeholder: t('search'), 'aria-label': t('search'), value: query,
                onChange: event => setQuery(event.target.value),
                onKeyDown: event => {
                  if (event.key === 'Enter' && !event.isComposing && items[0]) {
                    choose(items[0]);
                    event.currentTarget.closest('.layout')?.focus();
                  }
                } })),
            h('div', { className: 'row tabs' }, ['list.all', 'unread', 'starred'].map(name =>
              h('button', { type: 'button', key: name, onClick: () => setFilter(name), disabled: sending,
                'aria-pressed': filter === name }, t(name),
                name === 'unread' && list.unseen != null && h('span', { className: 'count' }, list.unseen))))),
          error && notice(error),
          flagError && flagError.id !== selected && notice(flagError.text),
          h('div', { className: 'scroll items', ref: rows, 'aria-busy': busy },
            !items.length && h('div', { className: 'center muted', role: 'status' },
              busy ? t('list.loading') : error ? button(t('retry'), () => load(false, true), 'outline') : t(none)),
            items.map(item => {
              const id = mailKey(item);
              return h(MessageRow, {
                key: id, item, t, active: id === selected, hasDraft: !!drafts[id]?.body, sending,
                onRead: () => choose(item), pending: pending[id], onFlag: () => flag(item, { flagged: !item.flagged }),
              });
            }),
            list.nextBeforeUid && h('div', { className: 'center', style: { padding: 12 } },
              button(t(busy ? 'loading' : 'more'), () => load(true), 'blue', busy ? 'spin' : 'next', { disabled: busy || sending }))),
          h('div', { className: 'spread foot' },
            h('span', null, fmt(t('list.total'), { exists: list.exists })),
            list.synced && h('span', null, fmt(t('synced'), { at: clock(list.synced) })))),
        active ? h(Reader, {
          t, key: selected, item: active, account, drafts, setDrafts, sending, setSending,
          pending: pending[selected], onPatch: patch, onFlag: flag, navigate, close: () => setSelected(null),
          flagError: flagError?.id === selected && flagError.text,
        }) : h('main', { className: 'reader' }, empty(t('list.none'), t('tip'), 'read')));
    }

    function MailPanel({ t }) {
      const [state, setState] = useState(null);
      const [settings, setSettings] = useState(false);
      const [sending, setSending] = useState(false);
      const [drafts, setDrafts] = useState({});
      const [error, setError] = useState('');
      const [feedback, setFeedback] = useState('');
      const [reload, setReload] = useState(0);

      useEffect(() => {
        const controller = new AbortController();
        async function load() {
          setError('');
          for (let attempt = 0; attempt < 4 && !controller.signal.aborted; attempt++) {
            try {
              const data = await api('state', undefined, controller.signal);
              if (controller.signal.aborted) return;
              setState(data);
              if (!data.accounts.some(item => item.hasAuthCode) && reload === 0) setSettings(true);
              return;
            } catch (err) {
              if (controller.signal.aborted) return;
              if (attempt === 3) setError(err.message);
              else await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
            }
          }
        }
        load();
        return () => controller.abort();
      }, [reload]);

      useEffect(() => {
        if (!feedback) return;
        const timer = setTimeout(() => setFeedback(''), 4500);
        return () => clearTimeout(timer);
      }, [feedback]);

      const [activeId, setActiveId] = useState('primary');
      const [alerts, setAlerts] = useState({});
      const cursors = useRef(new Map());
      const accounts = state?.accounts || [];
      const account = accounts.find(item => item.id === activeId) || state?.account;

      function acknowledge(profile, data) {
        const newest = data.uidNext ? Number(data.uidNext) - 1 : data.items[0]?.uid || 0;
        cursors.current.set(profile.key, { newest, validity: data.uidValidity });
        setAlerts(old => ({ ...old, [profile.key]: null }));
      }

      useEffect(() => {
        if (!state || accounts.length < 2) return;
        const controller = new AbortController();
        const { signal } = controller;
        let timer;
        async function poll() {
          for (const profile of accounts) {
            if (signal.aborted) return;
            if (!profile.hasAuthCode || profile.key === account.key) continue;
            const key = profile.key;
            try {
              const next = await api('arrival', { accountKey: key }, signal);
              if (signal.aborted) return;
              const previous = cursors.current.get(key);
              if (!previous || previous.validity !== next.validity) cursors.current.set(key, next);
              const fresh = next.newest > cursors.current.get(key).newest;
              setAlerts(old => ({ ...old, [key]: fresh ? 'fresh' : null }));
            } catch {
              if (!signal.aborted) setAlerts(old => ({ ...old, [key]: old[key] === 'fresh' ? 'fresh' : 'offline' }));
            }
          }
          if (!signal.aborted) timer = setTimeout(poll, 60000);
        }
        poll();
        return () => { clearTimeout(timer); controller.abort(); };
      }, [state, account?.key]);

      function saved(action, id) {
        setActiveId(id);
        setSettings(false);
        setFeedback(t(action === 'clear' ? 'settings.cleared' : 'settings.saved'));
        if (action === 'clear') {
          setDrafts(old => { const next = { ...old }; delete next[account.key]; return next; });
          cursors.current.delete(account.key);
          setAlerts(old => ({ ...old, [account.key]: null }));
        }
        setState(null);
        setReload(n => n + 1);
      }

      const adding = settings === 'add';
      const dot = () => h('span', { className: 'dot', role: 'status', 'aria-label': t('fresh'), title: t('fresh') });
      const fresh = accounts.some(item => alerts[item.key] === 'fresh');
      function choose(id) {
        if (!id) { setSettings('add'); return; }
        setActiveId(id);
        setFeedback('');
        if (!accounts.find(item => item.id === id)?.hasAuthCode) setSettings(true);
      }
      const ready = account?.hasAuthCode && account.address;
      const connect = () => setSettings(true);
      return h('div', { className: 'dmb' },
        h('header', { className: 'row top' },
          h('span', { className: 'brand' }, icon('mail', 21)),
          h('span', { className: 'brand-title' }, t('title')),
          account && h(Picker, { account: true, label: t('switcher'), disabled: sending,
            value: account.id, choose, extra: account.address ? t('addMailbox') : null,
            trigger: h(React.Fragment, null, avatar(account), h('span', { className: 'clip' }, account.address || t('login')), fresh && dot()),
            options: accounts.map(item => ({
              id: item.id, icon: avatar(item), text: item.address || t('login'),
              info: !item.hasAuthCode ? t('loginAgain') : alerts[item.key] ? t(alerts[item.key])
                : state.providers.find(p => p.id === item.provider)?.label,
              badge: alerts[item.key] === 'fresh' && dot(),
            })) }),
          h('div', { className: 'fill' }),
          feedback && h('small', { role: 'status' }, feedback),
          h('button', { type: 'button', className: 'outline', disabled: sending || !state,
            onClick: connect, 'aria-label': t('settings.show'), title: t('settings.show') },
            icon('settings'), h('span', { className: 'wide' }, t('settings.show')))),
        error ? empty(error, '', 'sync', button(t('retry'), () => setReload(n => n + 1), 'outline'))
          : !state ? empty(t('loading'), '', 'spin')
            : ready ? h(Inbox, {
              t, key: account.key, account, sending, setSending, acknowledge,
              initialFolder: alerts[account.key] === 'fresh' ? 'INBOX' : account.folder,
              drafts: drafts[account.key] || {},
              setDrafts: change => setDrafts(all => ({ ...all, [account.key]: change(all[account.key] || {}) })),
            }) : empty(t('login'), account.credentialError || t('connectHint'), 'mail', button(t('settings.show'), connect, 'primary')),
        settings && state && h(Settings, { t, state: { ...state, adding,
          account: adding ? { provider: 'qq' } : account, runtime: { route: adding ? null : account.route } }, onClose: () => setSettings(false), onSaved: saved }));
    }

    /* ------------------------------------------------------------- 注册 */

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTS), 'dsh-mailbox: dictionaries');

        ctx.effect(() => {
          const style = document.createElement('style');
          style.setAttribute('data-dsh-mailbox', 'styles');
          style.textContent = css;
          document.head.appendChild(style);
          return () => {
            try {
              style.remove();
            } catch { /* ignore */ }
          };
        }, 'dsh-mailbox: styles');

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ t: ctx.locale.bind(NS) }),
        }, MailPanel));

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 25,
          locale: NS,
          label: () => ctx.locale.bind(NS)('panel'),
        }, PanelIcon));
      },
    };
  },
});
