/**
 * 零依赖 IMAP4rev1 客户端，走 node:tls。
 *
 * 覆盖 QQ / 163 / Gmail 实际会用到的子集：字面量 `{N}`、多值 FETCH、
 * IMAP ID 扩展（163 不发 ID 会报 Unsafe Login）、LOGIN 失败退回
 * AUTHENTICATE PLAIN、BODY.PEEK 不改已读位。命令串行发送，不做流水线。
 */

import tls from 'node:tls'
import net from 'node:net'

const DEFAULT_TIMEOUT_MS = 25000
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024
const HEADER_ITEMS = 'UID FLAGS RFC822.SIZE INTERNALDATE BODY.PEEK[HEADER]'
const SYSTEM_FLAGS = new Map(['\\Seen', '\\Flagged', '\\Answered', '\\Deleted', '\\Draft', '\\Recent']
  .map(flag => [flag.toLowerCase(), flag]))

export class ImapError extends Error {
  constructor(message, details) {
    super(message)
    this.name = 'ImapError'
    this.details = details
  }
}

/** 把 socket 变成「按行 / 按字节」两个原子读操作。 */
class FramedStream {
  constructor(socket) {
    this.socket = socket
    this.buffer = Buffer.alloc(0)
    this.pending = null
    this.failure = null
    this.onData = chunk => {
      if (this.failure) return
      const length = this.buffer.length + chunk.length
      if (length > MAX_RESPONSE_BYTES) {
        this.fail(new ImapError('IMAP 响应过大'))
        return
      }
      // TLS 通常会将大邮件拆成许多块，按倍数扩容，避免收到每块都复制整个正文。
      if (!this.buffer.length) {
        this.buffer = chunk
        this.storage = null
      } else {
        if (!this.storage || this.storage.length < length) {
          this.storage = Buffer.allocUnsafe(Math.min(MAX_RESPONSE_BYTES, length * 2))
          this.buffer.copy(this.storage)
        }
        chunk.copy(this.storage, this.buffer.length)
        this.buffer = this.storage.subarray(0, length)
      }
      this.pump()
    }
    this.onError = error => this.fail(new ImapError(`socket error: ${error.message}`))
    this.onClose = () => this.fail(new ImapError('服务器关闭了连接'))
    socket.on('data', this.onData)
    socket.on('error', this.onError)
    socket.on('close', this.onClose)
  }

  detach() {
    this.socket.off('data', this.onData)
    this.socket.off('error', this.onError)
    this.socket.off('close', this.onClose)
  }

  fail(error) {
    if (this.failure) return
    this.failure = error
    if (this.pending) {
      clearTimeout(this.pending.timer)
      this.pending.reject(error)
      this.pending = null
    }
    this.socket.destroy()
  }

  pump() {
    if (!this.pending) return
    const { need, timer, resolve } = this.pending
    let end, value
    if (need === null) {
      const nl = this.buffer.indexOf(0x0a)
      if (nl < 0) return
      end = nl + 1
      value = this.buffer.toString('utf8', 0, this.buffer[nl - 1] === 0x0d ? nl - 1 : nl)
    } else {
      if (this.buffer.length < need) return
      end = need
      value = Buffer.from(this.buffer.subarray(0, need))
    }
    this.storage = null
    this.buffer = this.buffer.subarray(end)
    this.pending = null
    clearTimeout(timer)
    resolve(value)
  }

  // 命令严格串行。超时意味着分帧边界已经不可靠，必须关闭连接。
  read(need, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (this.failure) return reject(this.failure)
      if (this.pending) return reject(new ImapError('IMAP 不支持并发读取'))
      if (need > MAX_RESPONSE_BYTES) {
        this.fail(new ImapError('邮件片段过大'))
        return reject(this.failure)
      }
      const timer = setTimeout(() => {
        this.fail(new ImapError(`等待服务器响应超时（${timeoutMs} ms）`))
      }, timeoutMs)
      this.pending = { need, resolve, reject, timer }
      this.pump()
    })
  }
}

function checkLine(value) {
  if (/[\0\r\n]/.test(value)) throw new ImapError('IMAP 参数不能包含换行或空字符')
  return String(value)
}

function checkedUid(value) {
  if (!['string', 'number'].includes(typeof value) || !/^[1-9]\d{0,9}$/.test(String(value)) || Number(value) > 0xffffffff) {
    throw new ImapError('无效的邮件 UID')
  }
  return Number(value)
}

function uidSet(uids) {
  if (!Array.isArray(uids) || !uids.length) throw new ImapError('请至少选择一封邮件')
  return [...new Set(Array.from(uids, checkedUid))]
}

// MOVE 的 COPYUID 可以出现在未标记的 OK 行。仅在来源和目标一一对应时提供撤销。
function copyMapping(result, requested) {
  const missing = { uids: [], uidValidity: null }
  const codes = [...result.lines, result.done]
    .map(line => /^(?:\* OK )?\[COPYUID (\d+) ([\d,:]+) ([\d,:]+)\]/i.exec(line))
    .filter(Boolean)
  if (codes.length !== 1) return missing
  function expand(sequence) {
    const ids = new Set()
    for (const range of sequence.split(',')) {
      const parts = range.split(':')
      if (parts.length > 2) return []
      const [first, last = first] = parts.map(checkedUid)
      const step = first > last ? -1 : 1
      if (Math.abs(last - first) + 1 > requested.length - ids.size) return []
      for (let id = first; ; id += step) {
        if (ids.has(id)) return []
        ids.add(id)
        if (id === last) break
      }
    }
    return [...ids]
  }
  try {
    const [, validity, sources, targets] = codes[0]
    const from = expand(sources)
    const to = expand(targets)
    if (from.length !== requested.length || to.length !== requested.length) return missing
    const map = new Map(from.map((uid, i) => [uid, to[i]]))
    if (!requested.every(uid => map.has(uid))) return missing
    return { uids: requested.map(uid => map.get(uid)), uidValidity: String(checkedUid(validity)) }
  } catch {
    // 此时 MOVE 已成功，不能因服务器返回的映射格式错误而提示重试。
    return missing
  }
}

// IMAP4rev1 目录使用 modified UTF-7。界面和插件配置始终使用可读的 Unicode。
function encodeMailbox(name) {
  return checkLine(name).replace(/&|[^\x20-\x7e]+/g, (part) => {
    if (part === '&') return '&-'
    const text = Buffer.from(part, 'utf16le').swap16().toString('base64')
    return '&' + text.replace(/=+$/, '').replace(/\//g, ',') + '-'
  })
}

function decodeMailbox(name) {
  return name.replace(/&([A-Za-z0-9+,]*)-/g, (part, encoded) => {
    if (!encoded) return '&'
    const raw = Buffer.from(encoded.replace(/,/g, '/'), 'base64')
    if (!raw.length || raw.length % 2) return part
    return raw.swap16().toString('utf16le')
  })
}

function unquote(value) {
  return value.startsWith('"') ? value.slice(1, -1).replace(/\\(["\\])/g, '$1') : value
}

/** IMAP 字符串字面量加引号。 */
function quoted(value) {
  return `"${checkLine(value).replace(/([\\"])/g, '\\$1')}"`
}

export class ImapConnection {
  constructor(options = {}) {
    this.host = options.host
    this.port = Number(options.port) || (options.secure === false ? 143 : 993)
    this.secure = options.secure !== false
    this.timeoutMs = Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS
    this.tlsRejectUnauthorized = options.rejectUnauthorized !== false
    this.tagBase = options.tagBase || 'A'
    this.counter = 0
    this.stream = null
    this.socket = null
    this.capabilities = ''
    this.greeting = ''
  }

  async connect() {
    try {
      const socket = await this.openSocket()
      this.stream = new FramedStream(socket)
      this.greeting = await this.readUntilTagged()
      return this
    } catch (error) {
      this.close()
      throw error
    }
  }

  openSocket() {
    return new Promise((resolve, reject) => {
      const options = { servername: net.isIP(this.host) ? undefined : this.host, rejectUnauthorized: this.tlsRejectUnauthorized, minVersion: 'TLSv1.2' }
      const socket = this.secure
        ? tls.connect(this.port, this.host, options)
        : net.connect(this.port, this.host)
      this.socket = socket
      const timer = setTimeout(() => {
        socket.destroy()
        reject(new ImapError(`连接 ${this.host}:${this.port} 超时（${this.timeoutMs} ms）`))
      }, this.timeoutMs)
      socket.once(this.secure ? 'secureConnect' : 'connect', () => {
        clearTimeout(timer)
        resolve(socket)
      })
      socket.once('error', (error) => {
        clearTimeout(timer)
        reject(new ImapError(`${this.secure ? 'TLS 握手' : 'TCP 连接'}失败：${error.message}`))
      })
    })
  }

  /**
   * 读一条「逻辑行」：行尾 `{N}` 就补读 N 字节再继续，直到没有新的字面量。
   * @returns {Promise<Array<{line: string, literal?: Buffer}>>}
   */
  async readLogical() {
    const parts = []
    for (;;) {
      const line = await this.stream.read(null, this.timeoutMs)
      const match = /\{(\d+)\}$/.exec(line)
      if (!match) {
        parts.push({ line })
        return parts
      }
      const literal = await this.stream.read(Number(match[1]), this.timeoutMs)
      parts.push({ line, literal })
    }
  }

  /**
   * 执行一条命令，收集所有未标记响应，直到收到本命令的 tagged 完成行。
   * @param {string[]} args
   * @returns {Promise<{status: string, text: string, responses: Array, done: string}>}
   */
  async command(...args) {
    return this.#execute(args)
  }

  async #execute(args, continuation) {
    if (!this.stream) throw new ImapError('尚未连接')
    if (this.stream.failure) throw this.stream.failure
    this.counter += 1
    const tag = `${this.tagBase}${String(this.counter).padStart(4, '0')}`
    const commandText = checkLine([tag, ...args].join(' '))
    this.socket.write(`${commandText}\r\n`)
    const responses = []
    let status = ''
    let text = ''
    for (;;) {
      const parts = await this.readLogical()
      const head = parts[parts.length - 1].line
      if (head.startsWith('+')) {
        if (!continuation) {
          this.close()
          throw new ImapError('服务器请求了意外的续行数据')
        }
        this.socket.write(`${continuation}\r\n`)
        continuation = null
        continue
      }
      if (head.startsWith(`${tag} `)) {
        const rest = head.slice(tag.length + 1)
        status = rest.split(' ')[0].toUpperCase()
        text = rest
        break
      }
      responses.push(parts)
    }
    const result = {
      status,
      text,
      done: text.slice(status.length).trim(),
      responses,
      lines: responses.map((parts) => parts.map((p) => p.line).join('\n')),
    }
    if (status !== 'OK') {
      // 认证错误可能回显整条命令，不要把原始响应、明文或 base64 凭据带回 API。
      if (/^(LOGIN|AUTHENTICATE)$/i.test(args[0])) {
        throw new ImapError('IMAP 登录失败，请检查授权码和邮箱的 IMAP 开关', {
          retryPlain: /UNAUTHENTICATED|LOGIN failed|Invalid credentials|disabled/i.test(result.done),
        })
      }
      const bracketed = /\[([A-Z-]+[^\]]*)\]/i.exec(result.done)
      throw new ImapError(`${args[0] || 'COMMAND'} 失败：${result.done}`, {
        code: bracketed ? bracketed[1] : status,
        command: args[0],
      })
    }
    return result
  }

  async readUntilTagged() {
    // 问候语：只会是未标记行，遇到第一条 `* ...` 就吃下，多余行留给后续命令。
    const parts = await this.readLogical()
    const line = parts[parts.length - 1].line
    if (/^\* (OK|PREAUTH)\b/i.test(line)) {
      this.capabilities = /\[CAPABILITY ([^\]]+)\]/i.exec(line)?.[1] || ''
      return line
    }
    if (line.startsWith('* BYE')) throw new ImapError(`服务器拒绝会话：${line}`)
    throw new ImapError(`意外的问候语：${line}`)
  }

  async login(user, password) {
    if (/^\* PREAUTH\b/i.test(this.greeting)) return true
    const args = ['LOGIN', quoted(user), quoted(password)]
    if (!/\bLOGINDISABLED\b/i.test(this.capabilities)) {
      try {
        return await this.command(...args)
      } catch (error) {
        if (!error.details?.retryPlain) throw error
      }
    }
    // 未声明 SASL-IR 的服务须等到 “+” 续行请求后再提交令牌。
    const token = Buffer.from(`\u0000${user}\u0000${password}`, 'utf8').toString('base64')
    if (/\bSASL-IR\b/i.test(this.capabilities)) await this.command('AUTHENTICATE', 'PLAIN', token)
    else await this.#execute(['AUTHENTICATE', 'PLAIN'], token)
    return true
  }

  /** IMAP ID 扩展；163 必需，QQ 建议带上。 */
  async identify(info = { name: 'dsh-mailbox', version: '2.0.0', vendor: 'dsh' }) {
    const pairs = Object.entries(info)
      .map(([key, value]) => `${quoted(key)} ${quoted(value)}`)
      .join(' ')
    try {
      await this.command('ID', `(${pairs})`)
      return true
    } catch (error) {
      if (!error.details?.code) throw error
      return false // 服务器不支持 ID 扩展
    }
  }

  async capability() {
    try {
      const result = await this.command('CAPABILITY')
      this.capabilities = result.lines.filter(line => /^\*\s+CAPABILITY\s+/i.test(line))
        .map(line => line.replace(/^\*\s+CAPABILITY\s+/i, '')).join(' ')
        || /\[CAPABILITY ([^\]]+)\]/i.exec(result.done)?.[1] || ''
    } catch (error) {
      if (!error.details?.code) throw error
      this.capabilities = ''
    }
    return this.capabilities
  }

  async list(reference = '""', pattern = '"*"') {
    const result = await this.command('LIST', reference, pattern)
    const folders = []
    for (const [{ line, literal }] of result.responses) {
      const match = /^\*\s+LIST\s+\(([^)]*)\)\s+("(?:\\.|[^"\\])*"|NIL)\s+("(?:\\.|[^"\\])*"|\S+)/i.exec(line)
      if (!match) continue
      const flags = match[1].trim().split(/\s+/).filter(Boolean)
      if (flags.some(flag => /^\\(?:Noselect|NonExistent)$/i.test(flag))) continue
      const name = decodeMailbox(literal ? literal.toString('utf8') : unquote(match[3]))
      if (!name || /[\0\r\n]/.test(name)) continue
      const delimiter = /^NIL$/i.test(match[2]) ? '' : unquote(match[2])
      folders.push({ name, delimiter, flags })
    }
    return folders
  }

  async select(mailbox) {
    const result = await this.command('SELECT', quoted(encodeMailbox(mailbox)))
    const details = { exists: 0, recent: 0, unseen: null, uidValidity: null, uidNext: null, flags: [] }
    for (const line of result.lines) {
      let match = /^\*\s+(\d+)\s+EXISTS/i.exec(line)
      if (match) details.exists = Number(match[1])
      match = /^\*\s+(\d+)\s+RECENT/i.exec(line)
      if (match) details.recent = Number(match[1])
      match = /^\*\s+FLAGS\s+\(([^)]*)\)/i.exec(line)
      if (match) details.flags = match[1].trim().split(/\s+/).filter(Boolean)
      match = /^\*\s+OK\s+\[UIDVALIDITY\s+(\d+)\]/i.exec(line)
      if (match) details.uidValidity = match[1]
      match = /^\*\s+OK\s+\[UIDNEXT\s+(\d+)\]/i.exec(line)
      if (match) details.uidNext = match[1]
      // UNSEEN 是首封未读信的序号，不是未读总数。
      match = /^\*\s+OK\s+\[UNSEEN\s+(\d+)\]/i.exec(line)
      if (match) details.unseen = Number(match[1])
    }
    return { ...details, text: result.done }
  }

  /**
   * 按序号取最后一批邮件的头部（不改已读位）。
   * @param {number} exists - SELECT 得到的总数。
   * @param {number} limit - 取多少封。
   */
  async fetchHeaders(exists, limit) {
    if (exists <= 0) return []
    const from = Math.max(1, exists - limit + 1)
    return this.fetchRange(`${from}:${exists}`, HEADER_ITEMS)
  }

  /** 先在服务器筛选，再按稳定的 UID 游标取一页，避免新邮件挤动序号。 */
  async searchUids({ unseenOnly, flaggedOnly, beforeUid, query = '', scope = 'all' } = {}) {
    const fields = { all: 'TEXT', subject: 'SUBJECT', from: 'FROM', body: 'BODY' }
    if (typeof scope !== 'string' || !Object.hasOwn(fields, scope)) throw new ImapError('搜索范围无效')
    if (typeof query !== 'string') throw new ImapError('搜索词必须是文本')
    const keyword = checkLine(query).trim()
    const before = beforeUid == null || beforeUid === 0 ? 0 : checkedUid(beforeUid)
    if (before === 1) return []
    const criteria = []
    if (unseenOnly) criteria.push('UNSEEN')
    if (flaggedOnly) criteria.push('FLAGGED')
    if (before) criteria.push('UID', `1:${before - 1}`)
    let result
    if (keyword && /[^\x20-\x7e]/.test(keyword)) {
      // 同步字面量要按 UTF-8 字节计数，等服务器发出 + 后才能发送搜索词。
      const literal = '{' + Buffer.byteLength(keyword, 'utf8') + '}'
      result = await this.#execute(['UID', 'SEARCH', 'CHARSET', 'UTF-8', ...criteria, fields[scope], literal], keyword)
    } else {
      if (keyword) criteria.push(fields[scope], quoted(keyword))
      if (!criteria.length) criteria.push('ALL')
      result = await this.command('UID', 'SEARCH', ...criteria)
    }
    const uids = new Set()
    for (const line of result.lines) {
      if (!/^\*\s+SEARCH(?:\s|$)/i.test(line)) continue
      for (const token of line.trim().split(/\s+/).slice(2)) {
        if (!/^\d+$/.test(token)) break
        const uid = checkedUid(token)
        if (!before || uid < before) uids.add(uid)
      }
    }
    return [...uids].sort((a, b) => a - b)
  }

  async fetchUidHeaders(uids) {
    const wanted = new Set(uids.map(checkedUid))
    if (wanted.size === 0) return []
    const entries = await this.fetchRange([...wanted].join(','), HEADER_ITEMS, { uid: true })
    // 服务器可能夹带其他信件的 FLAGS 更新。
    return entries.filter(entry => wanted.has(entry.uid) && Buffer.isBuffer(entry.header))
  }

  async fetchRange(set, items, { uid = false } = {}) {
    const args = uid ? ['UID', 'FETCH', set, `(${items})`] : ['FETCH', set, `(${items})`]
    const result = await this.command(...args)
    return collectFetch(result.responses)
  }

  /** 按 UID 取整封原文。 */
  async fetchUidFull(uid, maxBytes) {
    const wanted = checkedUid(uid)
    if (maxBytes > 0 && !Number.isSafeInteger(maxBytes)) throw new ImapError('无效的正文长度')
    const spec = maxBytes > 0 ? `BODY.PEEK[]<0.${maxBytes}>` : 'BODY.PEEK[]'
    const entries = await this.fetchRange(String(wanted), `UID FLAGS RFC822.SIZE ${spec}`, { uid: true })
    return entries.find(entry => entry.uid === wanted && Buffer.isBuffer(entry.body))
  }

  /** 143 端口先明文再升级 TLS（服务器需支持 STARTTLS 能力）。 */
  async starttls() {
    if (this.secure) throw new ImapError('当前已是隐式 TLS 连接')
    if (!/(?:^|\s)STARTTLS(?:\s|$)/i.test(this.capabilities)) await this.capability()
    if (!/(?:^|\s)STARTTLS(?:\s|$)/i.test(this.capabilities)) throw new ImapError('服务器不支持 STARTTLS，请改用 993 端口')
    await this.command('STARTTLS')
    this.stream.detach()
    const secure = await new Promise((resolve, reject) => {
      const client = tls.connect({
        socket: this.socket,
        host: this.host,
        servername: net.isIP(this.host) ? undefined : this.host,
        minVersion: 'TLSv1.2',
        rejectUnauthorized: this.tlsRejectUnauthorized,
      })
      client.once('secureConnect', () => {
        clearTimeout(timer)
        resolve(client)
      })
      const timer = setTimeout(() => {
        client.destroy()
        reject(new ImapError('STARTTLS 升级超时'))
      }, this.timeoutMs)
      client.once('error', (error) => {
        clearTimeout(timer)
        reject(new ImapError(`STARTTLS 升级失败：${error.message}`))
      })
    })
    this.socket = secure
    this.stream = new FramedStream(secure)
    this.secure = true
    this.capabilities = ''
    this.greeting = ''
    return true
  }

  async moveUids(uids, destination) {
    const ids = uidSet(uids)
    if (typeof destination !== 'string' || !destination.trim()) throw new ImapError('请指定目标目录')
    const folder = quoted(encodeMailbox(destination))
    if (!this.capabilities) await this.capability()
    if (!/(?:^|\s)(?:MOVE|IMAP4rev2)(?:\s|$)/i.test(this.capabilities)) {
      throw new ImapError('邮箱服务器不支持 MOVE，未移动任何邮件')
    }
    const result = await this.command('UID', 'MOVE', ids.join(','), folder)
    return copyMapping(result, ids)
  }

  async setFlags(uids, change) {
    const ids = uidSet(uids)
    const keys = Object.keys(change || {})
    const [key] = keys
    if (keys.length !== 1 || !['seen', 'flagged'].includes(key) || typeof change[key] !== 'boolean') {
      throw new ImapError('每次仅支持修改一个已读或星标状态')
    }
    await this.command('UID', 'STORE', ids.join(','), change[key] ? '+FLAGS' : '-FLAGS',
      key === 'seen' ? '(\\Seen)' : '(\\Flagged)')
    return true
  }

  async markSeen(uid, seen = true) {
    return this.setFlags([uid], { seen })
  }

  async markFlagged(uid, flagged = true) {
    return this.setFlags([uid], { flagged })
  }

  async logout() {
    try {
      await this.command('LOGOUT')
    } catch {
      /* 服务器可能直接断开 */
    }
    this.close()
  }

  close() {
    try {
      this.socket?.end()
    } catch { /* ignore */ }
    try {
      this.socket?.destroy()
    } catch { /* ignore */ }
    this.socket = null
    this.stream = null
  }
}

/** 把 FETCH 响应整理成 `{ seq, uid, flags, size, internalDate, header, body }`。 */
function collectFetch(responseGroups) {
  const entries = []
  const absorb = (entry, line) => {
    const uid = /(?:^|[\s(])UID\s+(\d+)/i.exec(line)
    if (uid) entry.uid = Number(uid[1])
    const size = /(?:^|[\s(])RFC822\.SIZE\s+(\d+)/i.exec(line)
    if (size) entry.size = Number(size[1])
    const flags = /FLAGS\s+\(([^)]*)\)/i.exec(line)
    if (flags) entry.flags = flags[1].trim().split(/\s+/).filter(Boolean)
      .map(flag => SYSTEM_FLAGS.get(flag.toLowerCase()) || flag)
    const date = /INTERNALDATE\s+"([^"]*)"/i.exec(line)
    if (date) entry.internalDate = date[1]
  }
  for (const parts of responseGroups) {
    let current = null
    for (const { line, literal } of parts) {
      const match = /^\*\s+(\d+)\s+FETCH\s+\(([\s\S]*)$/i.exec(line)
      if (match) {
        current = { seq: Number(match[1]), uid: 0, flags: [], size: 0, internalDate: '', header: '', body: '' }
        entries.push(current)
      }
      if (!current) continue
      absorb(current, line)
      if (!literal) continue
      const isHeader = /BODY(?:\.[A-Z]+)?\s*\[\s*(?:HEADER|TEXT)/i.test(line)
      if (isHeader) current.header = literal
      else current.body = literal
    }
  }
  return entries
}

/** 一步式：连接 → 登录 → ID → 选邮箱。 */
export async function openMailbox(account, folder, options = {}) {
  const connection = new ImapConnection({
    host: account.imapHost,
    port: account.imapPort,
    secure: account.imapSecure,
    timeoutMs: options.timeoutMs,
    rejectUnauthorized: account.rejectUnauthorized,
  })
  try {
    await connection.connect()
    if (account.imapSecure === false) await connection.starttls()
    await connection.login(account.address, account.authCode)
    await connection.identify()
    await connection.capability()
    const selected = await connection.select(folder || account.folder || 'INBOX')
    return { connection, selected }
  } catch (error) {
    connection.close()
    throw error
  }
}

export { quoted }
