/**
 * 离线协议自检：假 IMAP / 假 SMTP 服务器 + 真实收发字节流，
 * 外加 GB2312 multipart 邮件解码断言。跑法：
 *   node test/protocol.test.mjs
 * 不需要联网，不碰真实邮箱。
 */

import net from 'node:net'
import tls from 'node:tls'
import { randomBytes } from 'node:crypto'
import { mock } from 'node:test'
import assert from 'node:assert/strict'
import { ImapConnection } from '../src/imap.js'
import { sendMessage, probe } from '../src/smtp.js'
import { parseMessage, encodeHeaderWord, decodeWords, parseAddressList } from '../src/mime.js'

/* ------------------------------------------------------------ 迷你行读取器 */

function lineReader(socket, onLine) {
  let buffer = Buffer.alloc(0)
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      const nl = buffer.indexOf(0x0a)
      if (nl < 0) break
      let end = nl
      if (end > 0 && buffer[end - 1] === 0x0d) end -= 1
      const line = buffer.subarray(0, end).toString('utf8')
      buffer = buffer.subarray(nl + 1)
      onLine(line)
    }
  })
}

/* ------------------------------------------------------------- 假 IMAP 服务 */

const GBK_BYTES = Buffer.from([0xD6, 0xD0, 0xCE, 0xC4, 0xC4, 0xE3, 0xBA, 0xC3]) // 中文你好
const GBK_B64 = GBK_BYTES.toString('base64')

const HEADER = [
  `From: =?gbk?B?${GBK_B64}?= <alert@qq.com>`,
  'To: me@qq.com',
  `Subject: =?gbk?B?${GBK_B64}?=`,
  'Date: Mon, 20 Oct 2025 09:30:00 +0800',
  'Message-ID: <abc123@qq.com>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/alternative; boundary="----=_Part_1"',
  '',
].join('\r\n')

const BODY_SOURCE = Buffer.concat([
  Buffer.from(HEADER + '\r\n', 'latin1'),
  Buffer.from([
    '------=_Part_1',
    'Content-Type: text/plain; charset=gb2312',
    'Content-Transfer-Encoding: base64',
    '',
    GBK_B64,
    '------=_Part_1',
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    '<p>你的验证码是 <b>8823</b>=2C</p><!-- 噪声 -->',
    '------=_Part_1--',
    '',
  ].join('\r\n'), 'utf8'),
])

const GB2312_SOURCE = Buffer.concat([
  Buffer.from([
    'From: sender@example.com',
    `Subject: =?gbk?B?${GBK_B64}?=`,
    'Content-Type: multipart/alternative; boundary="----=_Part_1"',
    '',
    '',
  ].join('\r\n'), 'latin1'),
  Buffer.from([
    '------=_Part_1',
    'Content-Type: text/plain; charset=gb2312',
    'Content-Transfer-Encoding: base64',
    '',
    GBK_B64.match(/.{1,76}/g).join('\r\n'),
    '------=_Part_1',
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    '<p>你的验证码是 <b>8823</b>=2C</p><!-- 噪声 -->',
    '------=_Part_1--',
    '',
  ].join('\r\n'), 'utf8'),
])

function literal(text) {
  const bytes = Buffer.from(text, 'latin1')
  return `{${bytes.length}}\r\n${text}`
}

async function startFakeImap() {
  const seen = []
  const server = net.createServer((socket) => {
    socket.write('* OK IMAP4rev1 server ready\r\n')
    lineReader(socket, (line) => {
      const match = /^(\S+)\s+(.*)$/.exec(line)
      if (!match) return
      const [, tag, rest] = match
      const verb = rest.split(' ')[0].toUpperCase()
      seen.push(rest)
      if (verb === 'LOGIN') {
        socket.write(`${tag} OK LOGIN completed\r\n`)
      } else if (verb === 'ID') {
        socket.write('* ID NIL\r\n')
        socket.write(`${tag} OK ID completed\r\n`)
      } else if (verb === 'CAPABILITY') {
        socket.write(`${tag} OK CAPABILITY completed\r\n`)
      } else if (verb === 'SELECT') {
        socket.write('* 2 EXISTS\r\n* 1 RECENT\r\n* FLAGS (\\Seen \\Answered \\Flagged)\r\n')
        socket.write('* OK [UIDVALIDITY 1] UIDs valid\r\n* OK [UIDNEXT 200] predict\r\n')
        socket.write(`${tag} OK [READ-WRITE] SELECT completed\r\n`)
      } else if (verb === 'FETCH') {
        const header = HEADER.replace(/\r\n/g, '\r\n')
        socket.write(`* 1 FETCH (UID 101 FLAGS () INTERNALDATE "20-Oct-2025 09:30:00 +0800" BODY[HEADER] ${literal(header)})\r\n`)
        socket.write(`* 2 FETCH (UID 102 FLAGS (\\Seen) BODY[HEADER] ${literal(header.replace('Subject:', 'Subject: Re: '))})\r\n`)
        socket.write(`${tag} OK FETCH completed\r\n`)
      } else if (verb === 'UID') {
        socket.write(`* 2 FETCH (UID 102 FLAGS () BODY[] ${literal(BODY_SOURCE.toString('latin1'))})\r\n`)
        socket.write(`${tag} OK UID FETCH completed\r\n`)
      } else if (verb === 'STORE') {
        socket.write(`* 2 FETCH (UID 102 FLAGS (\\Seen \\Answered))\r\n`)
        socket.write(`${tag} OK STORE completed\r\n`)
      } else if (verb === 'LIST') {
        socket.write('* LIST (\\HasNoChildren) "/" "INBOX"\r\n')
        socket.write('* LIST (\\HasNoChildren) "/" "&UXZO1mWHTvZZOQ-"\r\n')
        socket.write(`${tag} OK LIST completed\r\n`)
      } else if (verb === 'LOGOUT') {
        socket.write('* BYE logging out\r\n')
        socket.write(`${tag} OK LOGOUT completed\r\n`)
        socket.end()
      } else {
        socket.write(`${tag} BAD unsupported ${verb}\r\n`)
      }
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: server.address().port,
    seen,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

/* ------------------------------------------------------------- 假 SMTP 服务 */

async function startFakeSmtp() {
  let captured = ''
  let inData = false
  const log = []
  // 仅在本机测试进程内使用随机共享密钥进行真实 TLS 握手，无需证书文件。
  const psk = randomBytes(32)
  const tlsOptions = { ciphers: 'PSK-AES128-GCM-SHA256', maxVersion: 'TLSv1.2' }
  const connect = tls.connect
  const mocked = mock.method(tls, 'connect', (options) => {
    if (options.port !== server.address().port) return connect(options)
    assert.equal(options.host, '127.0.0.1')
    assert.equal(options.rejectUnauthorized, true)
    return connect({ ...options, ...tlsOptions, pskCallback: () => ({ psk, identity: 'test' }), checkServerIdentity: () => undefined })
  })
  const server = tls.createServer({ ...tlsOptions, pskCallback: () => psk }, (socket) => {
    let authStep = 0
    socket.write('220 smtp.example.com ESMTP ready\r\n')
    socket.on('data', (chunk) => {
      const text = chunk.toString('utf8')
      if (inData) {
        captured += text
        if (captured.includes('\r\n.\r\n')) {
          inData = false
          socket.write('250 2.0.0 Ok: queued\r\n')
        }
        return
      }
      for (const line of text.split('\r\n').filter(Boolean)) {
        log.push(line)
        const verb = line.split(' ')[0].toUpperCase()
        if (verb === 'EHLO') {
          socket.write('250-smtp.example.com\r\n250-AUTH PLAIN LOGIN\r\n250-8BITMIME\r\n250 SMTPUTF8\r\n')
        } else if (verb === 'AUTH') {
          authStep = 1
          socket.write('334 VXNlcm5hbWU6\r\n')
        } else if (authStep === 1) {
          authStep = 2
          socket.write('334 UGFzc3dvcmQ6\r\n')
        } else if (authStep === 2) {
          authStep = 0
          socket.write('235 Authentication succeeded\r\n')
        } else if (verb === 'MAIL' || verb === 'RCPT' || verb === 'RSET') {
          socket.write('250 Ok\r\n')
        } else if (verb === 'DATA') {
          inData = true
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n')
        } else if (verb === 'QUIT') {
          socket.write('221 Bye\r\n')
          socket.end()
        } else {
          socket.write('250 Ok\r\n')
        }
      }
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: server.address().port,
    log,
    get data() {
      return captured
    },
    close: () => {
      mocked.mock.restore()
      return new Promise((resolve) => server.close(resolve))
    },
  }
}

/* --------------------------------------------------------------------- 跑测 */

const results = []
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => results.push(`PASS ${name}`))
    .catch((error) => results.push(`FAIL ${name} :: ${String(error?.stack || error).split('\n').slice(0, 4).join(' | ')}`))
}

const imap = await startFakeImap()
const smtp = await startFakeSmtp()

await check('MIME: GB2312 multipart + encoded-word 主题', () => {
  const mail = parseMessage(GB2312_SOURCE)
  assert.equal(mail.subject, '中文你好')
  assert.equal(mail.from.address, 'sender@example.com')
  assert.ok(mail.body.includes('中文你好'), `正文没解出来: ${mail.body}`)
  assert.ok(!mail.body.includes('噪声'), 'HTML 注释漏进正文')
  assert.equal(mail.parts.length, 2)
  assert.ok(mail.headerList.length >= 3)
})

await check('MIME: 只有 HTML 时走 html→text', () => {
  const source = [
    'Subject: hi',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<div style="color:red">正文里有<b>8823</b>，还有 &amp; 号<script>evil()</script></div>',
  ].join('\r\n')
  const mail = parseMessage(source)
  assert.ok(mail.body.includes('8823'), mail.body)
  assert.ok(mail.body.includes('& 号'), mail.body)
  assert.ok(!mail.body.includes('evil'), 'script 没剥掉')
  assert.ok(!mail.body.includes('color:red'), 'style 没剥掉')
})

await check('MIME: RFC 2047 与地址列表', () => {
  assert.equal(decodeWords(`=?gbk?B?${GBK_B64}?=`), '中文你好')
  const list = parseAddressList('=?utf-8?B?5L2g5aW9?= <a@b.com>, c@d.com')
  assert.equal(list.length, 2)
  assert.equal(list[0].address, 'a@b.com')
  assert.equal(list[0].name, '你好')
  assert.equal(list[1].address, 'c@d.com')
})

await check('MIME: 主题头编码可逆', () => {
  const encoded = encodeHeaderWord('关于你的账号安全提醒')
  assert.match(encoded, /^=\?utf-8\?B\?/)
  assert.equal(decodeWords(encoded), '关于你的账号安全提醒')
})

await check('IMAP: 登录 → ID → SELECT → FETCH 头部（字面量分帧）', async () => {
  const connection = new ImapConnection({ host: '127.0.0.1', port: imap.port, secure: false, timeoutMs: 4000 })
  await connection.connect()
  await connection.login('me@qq.com', 'authcode123')
  await connection.identify()
  const selected = await connection.select('INBOX')
  assert.equal(selected.exists, 2)
  assert.equal(selected.uidValidity, '1')
  const entries = await connection.fetchHeaders(selected.exists, 10)
  assert.equal(entries.length, 2)
  assert.equal(entries[0].uid, 101)
  assert.ok(entries[0].header.includes('multipart/alternative'), '头部没拿到')
  const decoded = parseMessage(entries[0].header)
  assert.equal(decoded.subject, '中文你好')
  assert.equal(decoded.messageId, '<abc123@qq.com>')
  connection.close()
})

await check('IMAP: UID FETCH 整封 + STORE 标记 + LIST', async () => {
  const connection = new ImapConnection({ host: '127.0.0.1', port: imap.port, secure: false, timeoutMs: 4000 })
  await connection.connect()
  await connection.login('me@qq.com', 'authcode123')
  await connection.select('INBOX')
  const entry = await connection.fetchUidFull(102, 200000)
  assert.ok(entry, '没拿到 UID FETCH 结果')
  assert.equal(entry.uid, 102)
  assert.ok(entry.body.length > 100, '整封正文为空')
  const mail = parseMessage(entry.body)
  assert.ok(mail.body.includes('中文你好'), `整封解码失败: ${mail.body}`)
  await connection.markSeen(102, true)
  const folders = await connection.list('""', '"*"')
  assert.equal(folders.length, 2)
  await connection.logout()
})

await check('SMTP: AUTH LOGIN → DATA → 250', async () => {
  const result = await sendMessage(
    {
      smtpHost: '127.0.0.1', smtpPort: smtp.port, smtpSecure: true,
      address: 'me@qq.com', authCode: 'authcode123',
    },
    {
      from: 'me@qq.com', to: 'vendor@example.com；Vendor@example.com', cc: 'vendor@example.com,other@example.com',
      subject: 'Re: 报价', encodedSubject: encodeHeaderWord('Re: 报价'),
      text: '收到，我看一下再回你。\n\n—— YG',
      inReplyTo: '<abc123@qq.com>', references: '',
    },
    { timeoutMs: 4000 },
  )
  assert.equal(result.ok, true)
  assert.equal(result.accepted[0], 'vendor@example.com')
  assert.deepEqual(result.accepted, ['vendor@example.com', 'other@example.com'])
  assert.equal(result.mode, 'tls')
  assert.equal(smtp.log.filter((line) => line.startsWith('RCPT TO:')).length, 2)
  assert.ok(smtp.data.includes('Subject: =?utf-8?B?'), `主题没编码:\n${smtp.data}`)
  assert.ok(smtp.data.includes('In-Reply-To: <abc123@qq.com>'), '缺 In-Reply-To')
  assert.ok(smtp.data.trimEnd().endsWith('.'), '没有点结束行')
  const decoded = parseMessage(smtp.data)
  assert.equal(decodeWords(decoded.subject), 'Re: 报价')
  assert.ok(decoded.body.includes('我看一下再回你'), `正文 base64 解不出来: ${decoded.body}`)
})

await check('SMTP: 能力探测', async () => {
  const info = await probe({ smtpHost: '127.0.0.1', smtpPort: smtp.port, smtpSecure: true }, { timeoutMs: 4000 })
  assert.equal(info.ok, true)
  assert.ok(info.auth.includes('login'), `AUTH 列表: ${info.auth.join(',')}`)
  assert.equal(info.eightBit, true)
})

await imap.close()
await smtp.close()

console.log(results.join('\n'))
const failed = results.filter((line) => line.startsWith('FAIL'))
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length > 0) process.exitCode = 1
