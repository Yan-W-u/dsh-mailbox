/** 隐式 TLS 或强制 STARTTLS，绝不在明文连接中认证。 */
import tls from 'node:tls'
import net from 'node:net'
import { randomUUID } from 'node:crypto'
import { encodeHeaderWord } from './mime.js'

const DEFAULT_TIMEOUT_MS = 25000

export class SmtpError extends Error {
  constructor(message) {
    super(message)
    this.name = 'SmtpError'
  }
}

function checkHeader(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f\u2028\u2029]/.test(value)) {
    throw new SmtpError('邮件头或地址包含换行、控制字符或无效内容')
  }
  return value
}

/** 面板只接受裸邮箱地址，避免在显示名、分隔符中藏入额外的收件人。 */
export function validateAddress(address) {
  const value = checkHeader(address).trim()
  const [local, domain, more] = value.split('@')
  const label = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i
  if (value.length > 254 || !local || local.length > 64 || !domain || more !== undefined ||
      !/^[a-z\d!#$%&'*+/=?^_`{|}~.-]+$/i.test(local) || /^\.|\.$|\.\./.test(local) ||
      !domain.includes('.') || !domain.split('.').every((part) => label.test(part))) {
    throw new SmtpError('邮箱地址无效，请填写 name@example.com 格式的地址')
  }
  return value
}

function prepareMail(account, mail) {
  const seen = new Set()
  function recipients(value) {
    const parts = (Array.isArray(value) ? value : [value ?? ''])
      .flatMap((item) => checkHeader(item).split(/[,;，；]/))
    return parts.filter((item) => item.trim()).map(validateAddress).filter((address) => {
      const key = address.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  const from = validateAddress(mail.from || account.address)
  const to = recipients(mail.to)
  const cc = recipients(mail.cc)
  if (!to.length) throw new SmtpError('没有收件人')
  if (typeof mail.text !== 'string' || !mail.text.trim()) throw new SmtpError('邮件正文为空')
  const subject = encodeHeaderWord(checkHeader(mail.subject ?? ''), { fold: true })
  const parent = checkHeader(mail.inReplyTo ?? '').trim()
  const refs = checkHeader(mail.references ?? '').split(/ +/).filter(Boolean)
  if (parent && refs.at(-1) !== parent) refs.push(parent)
  const headers = [
    `From: ${from}`,
    `To: ${to.join(',\r\n ')}`,
    cc.length && `Cc: ${cc.join(',\r\n ')}`,
    `Subject: ${subject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@dsh.local>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    'X-Mailer: DSH Mailbox Plugin',
    parent && `In-Reply-To: ${parent}`,
    refs.length && `References: ${refs.join('\r\n ')}`,
  ]
  for (const [name, value] of Object.entries(mail.extraHeaders || {})) {
    if (!/^[A-Za-z0-9-]+$/.test(name)) throw new SmtpError('附加邮件头名称无效')
    headers.push(`${name}: ${checkHeader(value)}`)
  }
  const head = headers.filter(Boolean).join('\r\n')
  if (head.split('\r\n').some((line) => Buffer.byteLength(line) > 998)) throw new SmtpError('邮件头过长，请缩短主题或引用内容')
  const body = mail.text.replace(/\r\n?|\n/g, '\r\n')
  const encoded = Buffer.from(body, 'utf8').toString('base64').match(/.{1,76}/g).join('\r\n')
  return { from, accepted: [...to, ...cc], payload: `${head}\r\n\r\n${encoded}\r\n.\r\n` }
}

/** 一个连接一次只等待一个回复。所有错误均不带命令参数、授权码或服务器回显。 */
class SmtpSession {
  constructor(socket, timeoutMs) {
    this.socket = socket
    this.timeoutMs = timeoutMs
    this.buffer = ''
    this.onData = (chunk) => {
      if (this.failure) return
      this.buffer += chunk.toString('utf8')
      if (this.buffer.length > 65536) return this.fail('SMTP 回复过长')
      this.pump()
    }
    socket.on('data', this.onData)
    socket.on('error', () => this.fail('SMTP 连接异常'))
    socket.on('close', () => this.fail('SMTP 服务器关闭了连接'))
  }

  fail(reason) {
    this.failure ??= new SmtpError(reason)
    if (!this.pending) return
    clearTimeout(this.pending.timer)
    this.pending.reject(this.failure)
    this.pending = null
  }

  pump() {
    const pending = this.pending
    if (!pending) return
    for (;;) {
      const nl = this.buffer.indexOf('\n')
      if (nl < 0) return
      const line = this.buffer.slice(0, nl).replace(/\r$/, '')
      this.buffer = this.buffer.slice(nl + 1)
      const match = /^([2-5]\d\d)([ -]|$)/.exec(line)
      if (!match || (pending.code && pending.code !== match[1]) || pending.lines.length >= 128) {
        return this.fail('SMTP 回复格式异常')
      }
      pending.code = match[1]
      pending.lines.push(line)
      if (match[2] === '-') continue
      this.pending = null
      clearTimeout(pending.timer)
      pending.resolve({ code: Number(match[1]), lines: pending.lines })
      return
    }
  }

  readReply() {
    return new Promise((resolve, reject) => {
      if (this.failure) return reject(this.failure)
      const timer = setTimeout(() => this.fail('等待 SMTP 响应超时'), this.timeoutMs)
      this.pending = { resolve, reject, timer, lines: [] }
      this.pump()
    })
  }

  write(bytes) {
    if (this.failure) throw this.failure
    if (this.buffer) throw new SmtpError('SMTP 服务器返回了非预期的数据')
    this.socket.write(bytes)
  }

  async expect(step, command, ...codes) {
    if (command) this.write(`${command}\r\n`)
    const reply = await this.readReply()
    if (!codes.includes(reply.code)) throw new SmtpError(`SMTP ${step}失败（${reply.code}）`)
    return reply.lines
  }

  async hello() {
    const lines = await this.expect('协商', 'EHLO dsh.local', 250)
    const result = { names: [], auth: [], starttls: false, utf8: false, eightBit: false }
    for (const line of lines.slice(1)) {
      const [keyword, ...parameters] = line.slice(4).toUpperCase().trim().split(/[\s=]+/)
      result.names.push(keyword)
      if (keyword === 'AUTH') result.auth.push(...parameters.map((item) => item.toLowerCase()))
      if (keyword === 'STARTTLS') result.starttls = true
      if (keyword === 'SMTPUTF8') result.utf8 = true
      if (keyword === '8BITMIME') result.eightBit = true
    }
    return result
  }
}

function connect(account, timeoutMs, socket) {
  const host = account.smtpHost
  const secure = !!socket || account.smtpSecure !== false
  const port = Number(account.smtpPort) || (account.smtpSecure === false ? 587 : 465)
  const stage = socket ? 'STARTTLS 升级' : secure ? 'TLS 握手' : '连接'
  return new Promise((resolve, reject) => {
    const client = secure ? tls.connect({
      host, port, socket,
      servername: net.isIP(host) ? undefined : host,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    }) : net.connect(port, host)
    const event = secure ? 'secureConnect' : 'connect'
    const connected = () => {
      clearTimeout(timer)
      client.off('error', fail)
      client.off('close', fail)
      resolve(new SmtpSession(client, timeoutMs))
    }
    const fail = (error) => {
      clearTimeout(timer)
      client.off(event, connected)
      client.destroy()
      reject(new SmtpError(`SMTP ${stage}失败（${error?.code || '连接关闭'}）`))
    }
    const timer = setTimeout(() => fail({ code: '超时' }), timeoutMs)
    client.once('error', fail)
    client.once('close', fail)
    client.once(event, connected)
  })
}

/** 探测和发送共用完全相同的加密协商。 */
async function withSession(account, options, run) {
  const timeoutMs = Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS
  let session = await connect(account, timeoutMs)
  let finished = false
  try {
    await session.expect('问候', null, 220)
    let extensions = await session.hello()
    const upgrade = account.smtpSecure === false
    if (upgrade) {
      if (!extensions.starttls) throw new SmtpError('SMTP 服务器不支持 STARTTLS，请检查端口和加密设置')
      await session.expect('STARTTLS', 'STARTTLS', 220)
      if (session.buffer) throw new SmtpError('STARTTLS 升级前收到非预期的数据')
      session.socket.off('data', session.onData)
      session = await connect(account, timeoutMs, session.socket)
      extensions = await session.hello()
    }
    const result = await run(session, extensions, upgrade ? 'starttls' : 'tls')
    finished = true
    return result
  } finally {
    // 收到 DATA 的 250 即投递成功。QUIT 的响应不影响结果，也不能拖住用户。
    const socket = session.socket
    if (finished && !socket.destroyed) {
      try {
        socket.end('QUIT\r\n')
        socket.destroySoon()
      } catch { socket.destroy() }
    } else {
      socket.destroy()
    }
  }
}

export async function sendMessage(account, mail, options = {}) {
  const address = validateAddress(account.address)
  if (!account.authCode) throw new SmtpError('尚未设置 SMTP 授权码')
  const { from, accepted, payload } = prepareMail(account, mail)
  return withSession(account, options, async (session, extensions, mode) => {
    if (extensions.auth.includes('login') || extensions.auth.length === 0) {
      await session.expect('认证', 'AUTH LOGIN', 334)
      await session.expect('认证', Buffer.from(address).toString('base64'), 334)
      await session.expect('认证', Buffer.from(account.authCode).toString('base64'), 235)
    } else if (extensions.auth.includes('plain')) {
      const token = Buffer.from(`\u0000${address}\u0000${account.authCode}`).toString('base64')
      await session.expect('认证', `AUTH PLAIN ${token}`, 235)
    } else {
      throw new SmtpError('SMTP 服务器不支持 LOGIN 或 PLAIN 认证')
    }
    const flags = (extensions.eightBit ? ' BODY=8BITMIME' : '') + (extensions.utf8 ? ' SMTPUTF8' : '')
    await session.expect('发件人验证', `MAIL FROM:<${from}>${flags}`, 250)
    for (const recipient of accepted) await session.expect('收件人验证', `RCPT TO:<${recipient}>`, 250, 251)
    await session.expect('准备投递', 'DATA', 354)
    session.write(payload)
    let reply
    try {
      reply = await session.readReply()
      if (reply.code !== 250 && reply.code < 400) throw new SmtpError('投递响应异常')
    } catch {
      const error = new SmtpError('未收到 SMTP 投递确认，请先检查已发送邮件，避免重复发送')
      error.deliveryUnknown = true
      throw error
    }
    if (reply.code !== 250) throw new SmtpError(`SMTP 投递被拒（${reply.code}）`)
    return { ok: true, code: 250, mode, hello: extensions.names, accepted }
  })
}

/** 仅验证连接、加密和服务端能力，不执行 AUTH 或发送邮件。 */
export async function probe(account, options = {}) {
  return withSession(account, options, (_session, { auth, utf8, eightBit }, mode) => ({
    ok: true, auth, mode, starttls: mode === 'starttls', utf8, eightBit,
  }))
}
