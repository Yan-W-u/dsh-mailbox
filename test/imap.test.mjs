// 只连进程内的回环假服务，不读取用户配置或授权码。
import assert from 'node:assert/strict'
import { once } from 'node:events'
import net from 'node:net'
import tls from 'node:tls'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { ImapConnection, openMailbox } from '../src/imap.js'

async function fakeServer(t, reply) {
  const commands = []
  const sockets = new Set()
  const server = net.createServer(socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    socket.write('* OK local test\r\n')
    let buffer = ''
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8')
      while (buffer.includes('\r\n')) {
        const line = buffer.slice(0, buffer.indexOf('\r\n'))
        buffer = buffer.slice(line.length + 2)
        const tag = line.includes(' ') ? line.split(' ')[0] : ''
        const command = tag ? line.slice(tag.length + 1) : line
        commands.push(command)
        const response = reply(command, tag, socket)
        if (response !== false) socket.write((response ?? `${tag} OK completed`) + '\r\n')
      }
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const options = { host: '127.0.0.1', port: server.address().port, secure: false, timeoutMs: 1000 }
  const client = new ImapConnection(options)
  t.after(async () => {
    client.close()
    for (const socket of sockets) socket.destroy()
    await new Promise(resolve => server.close(resolve))
  })
  return { client, commands, options, server }
}

test('CAPABILITY 读取未标记行，LIST 跳过不可选项，中文目录往返', async t => {
  const { client, commands } = await fakeServer(t, (cmd, tag) => {
    if (cmd === 'CAPABILITY') return `* CAPABILITY IMAP4rev1 STARTTLS ID\r\n${tag} OK done`
    if (cmd.startsWith('LIST ')) return [
      '* LIST (\\Noselect) "/" "parent"',
      '* LIST (\\HasNoChildren) "/" "A &- B/&UXZO1mWHTvZZOQ-"',
      '* LIST () NIL INBOX',
      '* LIST () "/" {8}\r\nA "test"',
      `${tag} OK done`,
    ].join('\r\n')
  })
  await client.connect()
  assert.equal(await client.capability(), 'IMAP4rev1 STARTTLS ID')
  const folders = await client.list()
  assert.deepEqual(folders.map(f => f.name), ['A & B/其他文件夹', 'INBOX', 'A "test"'])
  assert.equal(folders[1].delimiter, '')
  await client.select(folders[0].name)
  assert.equal(commands.at(-1), 'SELECT "A &- B/&UXZO1mWHTvZZOQ-"')
  await client.select(folders[2].name)
  assert.equal(commands.at(-1), 'SELECT "A \\"test\\""')
})

test('UID SEARCH 组合未读和星标，游标排除上页，空页不发 FETCH', async t => {
  const { client, commands } = await fakeServer(t, (cmd, tag) => {
    if (cmd === 'UID SEARCH ALL') return `* SEARCH\r\n${tag} OK done`
    return `* SEARCH 103 92 87 103 102\r\n* 2 EXISTS\r\n${tag} OK done`
  })
  await client.connect()
  assert.deepEqual(await client.searchUids({ unseenOnly: true, flaggedOnly: true, beforeUid: 103 }), [87, 92, 102])
  assert.deepEqual(await client.searchUids(), [])
  assert.deepEqual(await client.searchUids({ beforeUid: 1 }), [])
  assert.deepEqual(await client.fetchUidHeaders([]), [])
  assert.deepEqual(commands, ['UID SEARCH UNSEEN FLAGGED UID 1:102', 'UID SEARCH ALL'])
})

test('UID FETCH 过滤无关响应，字面量后的 UID 和整封邮件大小有效', async t => {
  const { client, commands } = await fakeServer(t, (cmd, tag) => {
    const response = cmd.includes('[HEADER]')
      ? '* 2 FETCH (BODY[HEADER] {10}\r\nSubject: B UID 19 FLAGS (\\flagged) RFC822.SIZE 9876)'
      : '* 2 FETCH (UID 19 RFC822.SIZE 9876 BODY[]<0> {5}\r\nhello)'
    return [
      '* 1 FETCH (UID 18 BODY[] {1}\r\nA)',
      '* 2 FETCH (UID 19 FLAGS (\\Seen))',
      response,
      `${tag} OK done`,
    ].join('\r\n')
  })
  await client.connect()
  const items = await client.fetchUidHeaders([19, 20])
  assert.equal(items.length, 1)
  assert.equal(items[0].uid, 19)
  assert.equal(items[0].size, 9876)
  assert.equal(items[0].header.toString(), 'Subject: B')
  assert.deepEqual(items[0].flags, ['\\Flagged'])
  const mail = await client.fetchUidFull(19, 5)
  assert.equal(mail.size, 9876)
  assert.equal(mail.body.toString(), 'hello')
  assert.equal(await client.fetchUidFull(20, 5), undefined)
  assert.match(commands[0], /^UID FETCH 19,20 .*RFC822\.SIZE .*BODY\.PEEK\[HEADER\]/)
  assert.match(commands[1], /^UID FETCH 19 .*RFC822\.SIZE BODY\.PEEK\[\]<0\.5>/)
})

test('星标、取消星标和已读只改一个标记，拒绝非法 UID 和换行', async t => {
  const { client, commands } = await fakeServer(t, () => {})
  await client.connect()
  await client.markFlagged(19, true)
  await client.markFlagged(19, false)
  await client.markSeen(19, false)
  await assert.rejects(client.markSeen('1:*', true), /UID/)
  await assert.rejects(client.fetchUidFull(0), /UID/)
  await assert.rejects(client.fetchUidHeaders([4294967296]), /UID/)
  await assert.rejects(client.searchUids({ beforeUid: -1 }), /UID/)
  await assert.rejects(client.select('INBOX\r\nbad'), /换行/)
  await assert.rejects(client.login('test', 'bad\nvalue'), /换行/)
  await assert.rejects(client.command('NOOP\r\nbad'), /换行/)
  assert.deepEqual(commands, [
    'UID STORE 19 +FLAGS (\\Flagged)',
    'UID STORE 19 -FLAGS (\\Flagged)',
    'UID STORE 19 -FLAGS (\\Seen)',
  ])
})

test('登录错误不回显授权码或认证令牌', async t => {
  let authTag
  const { client, commands } = await fakeServer(t, (cmd, tag) => {
    if (cmd === 'AUTHENTICATE PLAIN') {
      authTag = tag
      return '+ '
    }
    return `${tag || authTag} NO LOGIN failed: ${cmd}`
  })
  await client.connect()
  const token = Buffer.from('\0fixture\0local-placeholder').toString('base64')
  await assert.rejects(client.login('fixture', 'local-placeholder'), error => {
    assert.match(error.message, /登录失败/)
    const report = error.message + JSON.stringify(error.details)
    assert.ok(!report.includes('local-placeholder'))
    assert.ok(!report.includes(token))
    return true
  })
  assert.equal(commands.at(-1), token)
})

test('跨多个数据包的字面量保留原始字节和后续字段', async t => {
  const bytes = Buffer.alloc(500_000)
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251
  const { client } = await fakeServer(t, (_, tag, socket) => {
    socket.write(`* 1 FETCH (BODY[]<0> {${bytes.length}}\r\n`)
    socket.write(bytes)
    return ` UID 42 RFC822.SIZE 999999)\r\n${tag} OK done`
  })
  await client.connect()
  const message = await client.fetchUidFull(42, bytes.length)
  assert.equal(message.size, 999999)
  assert.deepEqual(message.body, bytes)
})

test('头部取回超时后不再复用失去分帧边界的连接', async t => {
  const { client } = await fakeServer(t, () => false)
  await client.connect()
  client.timeoutMs = 50
  await assert.rejects(client.fetchUidHeaders([5]), /超时/)
  assert.equal(client.socket.destroyed, true)
  await assert.rejects(client.command('NOOP'), /超时/)
})

test('未提供 STARTTLS 时拒绝发送凭据，释放连接', async t => {
  const { commands, options, server } = await fakeServer(t, (_, tag) =>
    `* CAPABILITY IMAP4rev1 NO-STARTTLS\r\n${tag} OK done`)
  const closed = once(server, 'connection').then(([socket]) => once(socket, 'close', {
    signal: AbortSignal.timeout(1500),
  }))
  await assert.rejects(openMailbox({
    imapHost: options.host, imapPort: options.port, imapSecure: false,
    address: 'fixture', authCode: 'local-placeholder',
  }, 'INBOX', { timeoutMs: 1000 }), /不支持 STARTTLS/)
  await closed
  assert.deepEqual(commands, ['CAPABILITY'])
})

test('STARTTLS 升级后再登录和选择目录', async t => {
  // 在回环服务上临时协商测试 PSK，握手和升级后的命令均经过真实 TLS 通道。
  const psk = randomBytes(32)
  const tlsOptions = { ciphers: 'PSK-AES128-GCM-SHA256', maxVersion: 'TLSv1.2' }
  const encrypted = []
  const secureServer = tls.createServer({ ...tlsOptions, pskCallback: () => psk }, socket => {
    socket.on('data', chunk => {
      const [tag, cmd] = chunk.toString().trim().split(' ')
      encrypted.push(cmd)
      socket.write(`${tag} OK done\r\n`)
    })
  })
  const { commands, options } = await fakeServer(t, (cmd, tag, socket) => {
    if (cmd === 'CAPABILITY') return `* CAPABILITY IMAP4rev1 STARTTLS\r\n${tag} OK done`
    if (cmd === 'STARTTLS') {
      socket.removeAllListeners('data')
      socket.write(`${tag} OK upgrade\r\n`)
      secureServer.emit('connection', socket)
      return false
    }
  })
  const connect = tls.connect
  t.mock.method(tls, 'connect', opts => {
    assert.equal(opts.host, options.host)
    assert.equal(opts.rejectUnauthorized, true)
    assert.equal(opts.socket.remotePort, options.port)
    return connect({ ...opts, ...tlsOptions, pskCallback: () => ({ psk, identity: 'test' }), checkServerIdentity: () => undefined })
  })
  const { connection } = await openMailbox({
    imapHost: options.host, imapPort: options.port, imapSecure: false,
    address: 'fixture', authCode: 'local-placeholder',
  }, 'INBOX', { timeoutMs: 2000 })
  connection.close()
  assert.deepEqual(commands, ['CAPABILITY', 'STARTTLS'])
  assert.deepEqual(encrypted, ['LOGIN', 'ID', 'CAPABILITY', 'SELECT'])
})
