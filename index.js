/**
 * dsh-mailbox — Host 半边。
 *
 * 一条 Host 行同时提供：
 *   GET  /plugins/dsh-mailbox/api/state     当前设置、授权码是否已存、上次同步时间
 *   POST /plugins/dsh-mailbox/api/account   保存设置（非密钥）+ 可选写入授权码
 *   POST /plugins/dsh-mailbox/api/clear     删除已存授权码
 *   POST /plugins/dsh-mailbox/api/test      IMAP 登录 + SMTP 能力探测，不发信
 *   POST /plugins/dsh-mailbox/api/folders   邮箱目录列表
 *   POST /plugins/dsh-mailbox/api/list      按 UID 翻页取邮件头部（不改已读位）
 *   POST /plugins/dsh-mailbox/api/read      取整封并解码正文
 *   POST /plugins/dsh-mailbox/api/review    AI 审查：摘要 + 风险判定 + 回复草稿
 *   POST /plugins/dsh-mailbox/api/draft     按你的口径重写回复草稿
 *   POST /plugins/dsh-mailbox/api/flag      更改已读或星标
 *   POST /plugins/dsh-mailbox/api/send      真正投递（面板显式点击才会走到这里）
 *
 * 协议层全部在本包 src/ 下，零第三方依赖：node:tls 手写 IMAP4rev1 / SMTP / MIME。
 * 授权码只进 credentials 记录（`dsh-mailbox/account`），不进配置行，也不经任何路由回给前端。
 */

import { createHash, randomUUID } from 'node:crypto'
import { openMailbox } from './src/imap.js'
import { sendMessage, probe, validateAttachments } from './src/smtp.js'
import { parseMessage } from './src/mime.js'
import { registerMailTools } from './src/tools.js'
import { draftStore } from './src/drafts.js'
import { PROVIDERS } from './src/providers.js'
import { credential, withCredential, clearCredential, configure, resolveAccount, serverKey, folderOf } from './src/account.js'
import { analyze, configuredRoute } from './src/ai.js'

export const name = 'dsh-mailbox'
export const inject = ['webServer', 'llm', 'credentials']
const ROUTE = '/plugins/dsh-mailbox/api'

async function readBody(req, limit) {
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += Buffer.byteLength(chunk)
    if (length > limit) throw new Error('请求体过大')
    chunks.push(Buffer.from(chunk))
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('需要 JSON 对象')
  return body
}

function sendJson(res, status, body) {
  if (res.headersSent || res.destroyed) return
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

function originAllowed(req) {
  const { origin, host } = req.headers
  if (req.headers['sec-fetch-site'] === 'cross-site') return false
  if (!origin) return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)
  try {
    const url = new URL(origin)
    return ['http:', 'https:'].includes(url.protocol) && url.host === host
  } catch {
    return false
  }
}

function uidOf(value) {
  if (!/^[1-9]\d{0,9}$/.test(String(value)) || Number(value) > 4294967295 ||
      !['string', 'number'].includes(typeof value)) throw new Error('邮件 UID 无效，请刷新列表')
  return Number(value)
}

function checkValidity(body, selected) {
  if (body.uidValidity != null && String(body.uidValidity) !== String(selected.uidValidity)) {
    throw new Error('目录已重建，请刷新后重新选择邮件')
  }
}

/** 同一时间只放一条 IMAP 连接，避免面板轮询把服务器打爆。 */
function makeGate() {
  let tail = Promise.resolve()
  return async function gate(task) {
    const run = tail.then(task, task)
    tail = run.then(() => undefined, () => undefined)
    return run
  }
}

function summarize(entry, folder) {
  const parsed = entry.header ? parseMessage(entry.header) : null
  return {
    uid: entry.uid || 0,
    seq: entry.seq,
    folder,
    seen: hasFlag(entry, 'Seen'),
    flagged: hasFlag(entry, 'Flagged'),
    answered: hasFlag(entry, 'Answered'),
    subject: parsed ? parsed.subject : '(无法解析)',
    from: parsed ? parsed.from : { name: '', address: '' },
    to: parsed ? parsed.to : [],
    date: parsed ? parsed.date : '',
    timestamp: parsed && parsed.date ? Date.parse(parsed.date) || 0 : 0,
    size: entry.size || 0,
    messageId: parsed ? parsed.messageId : '',
    inReplyTo: parsed?.inReplyTo || '', references: parsed?.references || '',
  }
}

function hasFlag(entry, flag) {
  return entry.flags.some(value => value.toLowerCase() === '\\' + flag.toLowerCase())
}

async function listMessages(account, body, connection, selected, folder) {
  const limit = Math.min(200, Math.max(1, Math.floor(Number(body.limit) || account.listLimit)))
  const beforeUid = body.beforeUid == null ? null : uidOf(body.beforeUid)
  const unseenOnly = body.unseenOnly === true
  const flaggedOnly = body.flaggedOnly === true
  const query = typeof body.query === 'string' ? body.query.trim() : ''
  let entries = []
  let unseen = null
  let more = false
  if (selected.exists) {
    if (query || unseenOnly || flaggedOnly || beforeUid) {
      const uids = await connection.searchUids({ unseenOnly, flaggedOnly, beforeUid, query, scope: body.scope })
      if (!query && unseenOnly && !flaggedOnly && !beforeUid) unseen = uids.length
      more = uids.length > limit
      if (uids.length) entries = await connection.fetchUidHeaders(uids.slice(-limit))
    } else {
      entries = await connection.fetchHeaders(selected.exists, limit)
      more = selected.exists > limit
    }
    if (unseen == null && !beforeUid) {
      // SEARCH 不可用时仍允许查看最近邮件，未知数量不可冒充全目录未读数。
      if (!query && !more && !flaggedOnly && !unseenOnly) unseen = entries.filter(e => !hasFlag(e, 'Seen')).length
      else unseen = await connection.searchUids({ unseenOnly: true }).then(ids => ids.length, () => null)
    }
  } else unseen = 0
  const items = entries.filter(e => e.uid > 0 && e.header).map(e => summarize(e, folder))
    .sort((a, b) => b.uid - a.uid)
  const directories = body.includeFolders ? await connection.list().catch(() => null) : undefined
  const folders = directories ? directories.map(item => item.name) : directories
  const special = {}
  for (const item of directories || []) {
    for (const flag of item.flags || []) {
      if (/^\\(?:Trash|Archive)$/i.test(flag)) special[flag.slice(1).toLowerCase()] = item.name
    }
  }
  return {
    folder, folders, special, exists: selected.exists, recent: selected.recent, unseen,
    uidNext: selected.uidNext, uidValidity: selected.uidValidity, items, nextBeforeUid: more ? items.at(-1)?.uid ?? null : null,
  }
}

async function readMessage(account, connection, selected, folder, uid, shouldMarkSeen) {
  const entry = await connection.fetchUidFull(uid, account.bodyMaxBytes)
  if (!entry?.body || entry.uid !== uid) throw new Error('未找到这封邮件，可能已被移动或删除，请刷新列表')
  const parsed = parseMessage(entry.body)
  const mail = {
    uid, folder, seq: entry.seq, uidValidity: selected.uidValidity,
    seen: hasFlag(entry, 'Seen'), flagged: hasFlag(entry, 'Flagged'), answered: hasFlag(entry, 'Answered'),
    size: entry.size || parsed.size,
    truncated: !!parsed.bodyTruncated || entry.size > entry.body.length ||
      (!entry.size && entry.body.length >= account.bodyMaxBytes),
    from: parsed.from, to: parsed.to, cc: parsed.cc, replyTo: parsed.replyTo,
    subject: parsed.subject, date: parsed.date, messageId: parsed.messageId,
    inReplyTo: parsed.inReplyTo, references: parsed.references, attachments: parsed.attachments,
    inlineImages: parsed.inlineImages, html: parsed.html, body: parsed.body, bodyChars: parsed.body.length,
  }
  if (shouldMarkSeen() && account.markSeenOnRead && !mail.seen) {
    try {
      await connection.markSeen(uid, true)
      mail.seen = true
    } catch {
      mail.flagError = '邮件已打开，未能同步已读状态，可手动重试'
    }
  }
  // 只保留一封信的审查上下文，避免审查和起草时重复登录或再次改变已读状态。
  const context = {
    uid, folder, uidValidity: selected.uidValidity, subject: mail.subject, from: mail.from, to: mail.to,
    truncated: mail.truncated,
    replyTo: mail.replyTo, date: mail.date,
    attachments: mail.attachments.map(({ filename, type, size }) => ({ filename, type, size })),
    body: mail.body.slice(0, 14001),
    headers: {
      'authentication-results': parsed.headers['authentication-results'],
      'return-path': parsed.headers['return-path'],
    },
  }
  return { mail, context }
}

// 同一个发送请求只提交一次。确认丢失时保留该请求的结果，避免自动重投。
function makeDeliveryQueue() {
  const requests = new Map()
  return (id, mail, deliver) => {
    if (typeof id !== 'string' || !/^[\w-]{12,80}$/.test(id)) throw new Error('发送请求标识无效，请重新打开面板')
    const fingerprint = createHash('sha256').update(JSON.stringify(mail)).digest('hex')
    for (const [key, entry] of requests) {
      if (entry.expires < Date.now()) requests.delete(key)
    }
    const previous = requests.get(id)
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new Error('回信内容已更改，请重新确认')
      return previous.promise
    }
    if (requests.size >= 256) throw new Error('短时间提交过多，请稍后再试')
    const entry = { fingerprint, expires: Infinity }
    entry.promise = Promise.resolve().then(deliver).catch(error => {
      if (!error.deliveryUnknown) requests.delete(id)
      throw error
    }).finally(() => { entry.expires = Date.now() + 10 * 60_000 })
    requests.set(id, entry)
    return entry.promise
  }
}

function reply(account, body) {
  if (body.confirm !== true) throw new Error('发送需要显式确认')
  if (typeof body.body !== 'string' || !body.body.trim()) throw new Error('回信正文为空')
  for (const key of ['to', 'cc', 'subject', 'inReplyTo', 'references']) {
    const value = body[key] ?? ''
    if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) throw new Error('地址或邮件头含有无效字符')
  }
  const subject = body.subject?.trim() || 'Re: (无主题)'
  return {
    from: account.address, to: body.to?.trim() || '', cc: body.cc?.trim() || '',
    subject, text: body.body, attachments: validateAttachments(body.attachments || []),
    inReplyTo: body.inReplyTo || '', references: body.references || '',
  }
}

export function createApi(ctx, config, services = { openMailbox, sendMessage, probe }) {
  const primary = resolveAccount(config)
  const accounts = [primary, ...(config?.mailboxes || []).filter(item => /^[a-f0-9-]{36}$/.test(item.id))
    .map(item => ({ ...resolveAccount(item), id: item.id }))]
  const settingsGate = makeGate()
  const sessions = new WeakMap()
  function session(account) {
    if (!sessions.has(account)) sessions.set(account, { gate: makeGate(), drafts: makeGate(), cached: null })
    return sessions.get(account)
  }
  const deliver = makeDeliveryQueue()
  const runtime = { loadedAt: Date.now(), lastListAt: 0, lastSendAt: 0, calls: 0, folders: [] }


  async function describeAccount(account) {
    const auth = await credential(ctx, account).catch(error => ({ error: error.message }))
    return {
      ...account, id: account.id || 'primary', key: serverKey(account), hasAuthCode: !!auth.authCode, stored: !!auth.stored,
        authCodeAddress: auth.address, authCodeSavedAt: auth.savedAt, credentialError: auth.error,
      route: configuredRoute(ctx, account) || null,
    }
  }

  async function describe() {
    const profiles = await Promise.all(accounts.map(describeAccount))
    return { providers: PROVIDERS, accounts: profiles, account: profiles[0],
      runtime: { ...runtime, route: profiles[0].route } }
  }

  function checkAccount(body, account) {
    if (body.accountKey && body.accountKey !== serverKey(account)) {
      throw new Error('当前账号已变更，请重新打开邮件面板')
    }
  }

  async function inFolder(target, folder, body, operation) {
    const { connection, selected } = await services.openMailbox(target, folder, { timeoutMs: target.connectTimeoutMs })
    try {
      checkValidity(body, selected)
      return await operation(connection, selected)
    } finally {
      connection.close()
    }
  }

  async function dispatch(action, body, res) {
    if (action === 'state') return describe()
    const adding = body.addAccount === true && ['account', 'test'].includes(action)
    if (!adding && accounts.length > 1 && !body.accountKey) throw new Error('请先选择要操作的邮箱')
    const account = adding ? { ...resolveAccount({}), id: randomUUID() }
      : body.accountKey ? accounts.find(item => serverKey(item) === body.accountKey) : primary
    if (!account) throw new Error('当前账号已变更，请重新打开邮件面板')
    const state = session(account)
    const gate = state.gate
    if (['account', 'test', 'clear'].includes(action)) {
      return settingsGate(() => gate(async () => {
        if (!adding) checkAccount(body, account)
        if (action === 'test') return configure(ctx, account, body, false, services, accounts)
        const result = action === 'account'
          ? await configure(ctx, account, body, true, services, accounts)
          : await clearCredential(ctx, account).then(() => ({ cleared: true }))
        if (adding) accounts.push(account)
        state.cached = null
        return { ...result, accountId: account.id || 'primary' }
      }))
    }
    if (res.agent && !account.allowAgent) throw new Error('未授权对话访问')
    if (['drafts', 'saveDraft', 'deleteDraft'].includes(action)) {
      return state.drafts(async () => {
        checkAccount(body, account)
        if (res.agent && !account.allowAgent) throw new Error('未授权对话访问')
        await withCredential(ctx, account)
        return draftStore(ctx, serverKey(account), services.draftRoot)(action, body)
      })
    }
    if (action === 'arrival') {
      return gate(async () => {
        checkAccount(body, account)
        const target = await withCredential(ctx, account)
        return inFolder(target, 'INBOX', {}, async (connection, selected) => {
          const newest = selected.uidNext ? Number(selected.uidNext) - 1
            : selected.exists ? (await connection.fetchHeaders(selected.exists, 1))[0]?.uid : 0
          return { newest, validity: selected.uidValidity }
        })
      })
    }
    checkAccount(body, account)
    const folder = folderOf(body.folder, account.folder)
    const standalone = action === 'send' && ['new', 'forward'].includes(body.mode)
    const uid = standalone || ['folders', 'list', 'batch'].includes(action) ? null : uidOf(body.uid)
    if (action === 'send') {
      const mail = reply(account, body)
      const target = await withCredential(ctx, { ...account })
      checkAccount(body, account)
      return deliver(body.requestId, [serverKey(target), folder, body.uidValidity, uid, mail], async () => {
        const result = await services.sendMessage(target, mail, { timeoutMs: target.connectTimeoutMs })
        runtime.lastSendAt = Date.now()
        if (standalone) return { sent: true, marked: true, mode: result.mode, accepted: result.accepted }
        // SMTP 已接受后，IMAP 标记失败也不能要求用户重发。
        const store = gate(() => inFolder(target, folder, body, async connection => {
          await connection.command('UID', 'STORE', String(uid), '+FLAGS', '(\\Seen \\Answered)')
          return true
        })).catch(() => false)
        // 同步标记可以继续等待服务器，但不让回信按钮因此卡住几十秒。
        let timer
        const pending = new Promise(resolve => { timer = setTimeout(() => resolve(null), 2500) })
        const marked = await Promise.race([store, pending])
        clearTimeout(timer)
        return { sent: true, marked, mode: result.mode, accepted: result.accepted }
      })
    }

    const result = await gate(async () => {
      if (res.destroyed) throw new Error('请求已取消')
      checkAccount(body, account)
      const target = await withCredential(ctx, account)
      if (res.agent && !account.allowAgent) throw new Error('未授权对话访问')
      const ai = action === 'review' || action === 'draft'
      const cached = state.cached
      if (ai && cached && cached.uid === uid && cached.folder === folder &&
          String(body.uidValidity ?? '') === String(cached.uidValidity ?? '')) return cached
      return inFolder(target, folder, body, async (connection, selected) => {
        if (action === 'batch') {
          if (!Array.isArray(body.uids) || !body.uids.length || body.uids.length > 200) throw Error('每次可操作 1 至 200 封邮件')
          if (!selected.uidValidity || !body.uidValidity) throw Error('缺少目录标识，请先刷新')
          const ids = [...new Set(body.uids.map(uidOf))]
          if (body.destination !== undefined) {
            const destination = folderOf(body.destination, '')
            if (!destination || destination === folder) throw Error('请选择其他目录')
            const mapping = await connection.moveUids(ids, destination)
            state.cached = null
            const undo = mapping.uids.length === ids.length && mapping.uidValidity
              ? { folder: destination, destination: folder, uids: mapping.uids, uidValidity: mapping.uidValidity } : null
            return { moved: true, undo }
          }
          if (!body.change || typeof body.change !== 'object') throw Error('请选择标记操作')
          await connection.setFlags(ids, body.change)
          return { updated: true }
        }
        if (action === 'attachment') {
          const index = body.index
          if (!Number.isInteger(index) || index < 0 || index >= 512) throw new Error('附件序号无效')
          const max = 15 * 1024 * 1024
          const entry = await connection.fetchUidFull(uid, max)
          if (entry?.uid !== uid || !entry.body || (entry.size ? entry.size !== entry.body.length : entry.body.length >= max)) {
            throw new Error('邮件不完整或超过 15 MiB，请前往网页版下载')
          }
          const parsed = parseMessage(entry.body, { attachmentIndex: index })
          if (!parsed.attachmentBytes || parsed.bodyTruncated || parsed.attachments[index]?.filename !== body.filename) {
            throw new Error('无法核对附件，请重新打开完整邮件')
          }
          return { filename: body.filename, base64: parsed.attachmentBytes.toString('base64') }
        }
        if (action === 'folders') {
          return { folders: (await connection.list()).map(item => item.name) }
        }
        if (action === 'list') {
          const list = await listMessages(target, body, connection, selected, folder)
          runtime.lastListAt = Date.now()
          return list
        }
        if (action === 'flag') {
          const seen = typeof body.seen === 'boolean'
          if (seen === (typeof body.flagged === 'boolean')) throw new Error('每次请指定一个已读或星标操作')
          if (seen) await connection.markSeen(uid, body.seen)
          else await connection.markFlagged(uid, body.flagged)
          return seen ? { uid, seen: body.seen } : { uid, flagged: body.flagged }
        }
        const expand = action === 'read' && body.expandImages === true
        const options = expand ? { ...target, bodyMaxBytes: 12 * 1024 * 1024 } : target
        const result = await readMessage(options, connection, selected, folder, uid, () => !expand && !ai && !body.peek && !res.agent && !res.destroyed)
        state.cached = result.context
        return ai ? result.context : { mail: result.mail }
      })
    })
    if (action === 'draft' || action === 'review') {
      if (res.destroyed) throw new Error('请求已取消')
      const controller = new AbortController()
      const cancel = () => controller.abort()
      res.once?.('close', cancel)
      try {
        return await analyze(ctx, { ...account }, result, action, String(body.instruction || '').trim().slice(0, 4000), controller.signal)
      } finally {
        res.off?.('close', cancel)
      }
    }
    return result
  }

  const actions = new Set(['drafts', 'saveDraft', 'deleteDraft', 'attachment', 'batch', 'arrival', 'state', 'account', 'test', 'clear', 'list', 'read', 'folders', 'flag', 'review', 'draft', 'send'])
  const handler = async (req, res) => {
    const fail = (status, error) => sendJson(res, status, { ok: false, error })
    if (!originAllowed(req)) return fail(403, '跨源请求被拒绝')
    const action = String(req.url).split('?')[0].slice(ROUTE.length + 1)
    if (!actions.has(action)) return fail(404, '未知接口')
    if (req.method !== 'POST' && !(req.method === 'GET' && action === 'state')) return fail(405, '请求方法不允许')
    let body = {}
    if (req.method === 'POST') {
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return fail(415, '需要 JSON 请求')
      try {
        body = await readBody(req, (action === 'send' ? 16 : 1) * 1024 * 1024)
      } catch {
        return fail(400, '请求格式错误或超过大小限制')
      }
    }
    runtime.calls++
    try {
      const result = await dispatch(action, body, res)
      sendJson(res, 200, { ok: true, ...result })
    } catch (error) {
      const message = String(error?.message || '请求失败').slice(0, 500)
      sendJson(res, 200, { ok: false, error: message, deliveryUnknown: !!error?.deliveryUnknown })
    }
  }
  handler.invoke = (action, body) => {
    if (!['state', 'list', 'read', 'saveDraft'].includes(action)) throw Error('禁止该操作')
    return dispatch(action, body, { agent: true })
  }
  return handler
}

export function apply(ctx, config) {
  const handler = createApi(ctx, config)
  if (config?.allowAgent === true || config?.mailboxes?.some(item => item.allowAgent === true)) {
    ctx.inject(['tools'], scope => registerMailTools(scope, handler.invoke))
  }
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE, handler }), 'dsh-mailbox: api routes')
}
