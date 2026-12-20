/** SMTP 只连接本机模拟服务器。测试进程为 TLS 1.2 握手提供随机 PSK，无需持久化私钥。 */
import assert from 'node:assert/strict'
import net from 'node:net'
import tls from 'node:tls'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { validateAddress, probe, sendMessage } from '../src/smtp.js'

const mail = { to: 'user@example.org', text: 'hello', subject: 'Reply' }
const config = { smtpHost: '127.0.0.1', smtpSecure: false, address: 'a@example.org', authCode: 'fake-passcode' }

test('地址校验接受常见别名并拒绝畸形地址', () => {
  assert.equal(validateAddress('  a+tag@sub.example.org '), 'a+tag@sub.example.org')
  for (const address of ['u@', 'a@b@c.net', 'a..b@c.org', 'a@-c.org', 'a@c.org\n', '<a@c.org>', 'a@c.org,b@c.org']) {
    assert.throws(() => validateAddress(address), /邮箱地址|换行/)
  }
})

test('在连接前拒绝所有邮件头和地址中的换行', async () => {
  const bad = 'test@example.org\r\nBcc: u@example.org'
  for (const field of ['from', 'to', 'cc', 'subject', 'references', 'inReplyTo']) {
    await assert.rejects(sendMessage(config, { ...mail, [field]: bad }), /换行/)
  }
  await assert.rejects(sendMessage(config, { ...mail, extraHeaders: { 'X-Test': bad } }), /换行/)
  await assert.rejects(sendMessage(config, { ...mail, extraHeaders: { [bad]: '' } }), /名称/)
})

async function serverFor(t, outcome) {
  const log = []
  const psk = randomBytes(32)
  const tlsOptions = { ciphers: 'PSK-AES128-GCM-SHA256', maxVersion: 'TLSv1.2' }
  const secureServer = tls.createServer({ ...tlsOptions, pskCallback: () => psk }, (socket) => {
    let buffer = ''
    let inData = false
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      while (buffer.includes('\r\n')) {
        const index = buffer.indexOf('\r\n')
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        if (inData) {
          if (line !== '.') continue
          inData = false
          if (outcome === 'drop') socket.destroy()
          else if (outcome === 'reject') socket.write('554 Rejected\r\n')
          else if (outcome !== 'timeout') socket.write('250 Queued\r\n')
          continue
        }
        const verb = line.split(' ')[0]
        log.push(verb)
        if (verb === 'EHLO') socket.write('250-test\r\n250 AUTH PLAIN\r\n')
        else if (verb === 'AUTH') {
          assert.ok(line.startsWith('AUTH PLAIN '))
          socket.write(outcome === 'auth' ? `535 ${line} ${config.authCode}\r\n` : '235 Ok\r\n')
        } else if (verb === 'DATA') {
          inData = true
          socket.write('354 Go ahead\r\n')
        } else if (verb !== 'QUIT') socket.write('250 Ok\r\n')
        // 故意不回答 QUIT，投递确认不依赖它。
      }
    })
  })
  const server = net.createServer((socket) => {
    socket.write('220 Ready\r\n')
    socket.once('data', (data) => {
      assert.match(data.toString(), /^EHLO /)
      log.push('plain EHLO')
      socket.write(outcome === 'plain' ? '250-test\r\n250 AUTH LOGIN\r\n' : '250-test\r\n250 STARTTLS\r\n')
      socket.once('data', (command) => {
        assert.equal(command.toString(), 'STARTTLS\r\n')
        log.push('STARTTLS')
        socket.write('220 Ready\r\n')
        secureServer.emit('connection', socket)
      })
    })
  })
  await new Promise((resolve) => server.listen(0, config.smtpHost, resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const connect = tls.connect
  t.mock.method(tls, 'connect', (options) => {
    assert.equal(options.host, config.smtpHost)
    assert.ok(options.socket)
    assert.equal(options.rejectUnauthorized, true)
    return connect({ ...options, ...tlsOptions, pskCallback: () => ({ psk, identity: 'test' }), checkServerIdentity: () => undefined })
  })
  return { account: { ...config, smtpPort: server.address().port }, log }
}

test('缺少 STARTTLS 时发送和探测都失败，未发送凭据', async (t) => {
  const { account, log } = await serverFor(t, 'plain')
  await assert.rejects(sendMessage(account, mail), /STARTTLS/)
  await assert.rejects(probe(account), /STARTTLS/)
  assert.deepEqual(log, ['plain EHLO', 'plain EHLO'])
})

test('STARTTLS 后重新协商，探测不认证，发送使用 AUTH PLAIN', async (t) => {
  const { account, log } = await serverFor(t)
  const info = await probe(account)
  assert.deepEqual(info.auth, ['plain'])
  assert.equal(info.starttls, true)
  assert.equal(log.includes('AUTH'), false)
  const result = await sendMessage(account, mail)
  assert.equal(result.mode, 'starttls')
  assert.deepEqual(log.filter((line) => line !== 'QUIT').slice(-7), ['plain EHLO', 'STARTTLS', 'EHLO', 'AUTH', 'MAIL', 'RCPT', 'DATA'])
})

test('TLS 握手超时后主动释放连接', { timeout: 3000 }, async (t) => {
  const server = net.createServer((socket) => socket.resume())
  await new Promise((resolve) => server.listen(0, config.smtpHost, resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const account = { ...config, smtpSecure: true, smtpPort: server.address().port }
  await assert.rejects(sendMessage(account, mail, { timeoutMs: 120 }), /TLS 握手失败（超时）/)
})

test('服务器回显 AUTH 和密钥时错误仍然不带任何凭据', async (t) => {
  const { account } = await serverFor(t, 'auth')
  await assert.rejects(sendMessage(account, mail), (error) => {
    assert.equal(error.message, 'SMTP 认证失败（535）')
    assert.equal(error.details, undefined)
    return true
  })
})

for (const outcome of ['drop', 'timeout', 'reject']) {
  test(`DATA 回复 ${outcome} 的投递状态`, async (t) => {
    const { account } = await serverFor(t, outcome)
    await assert.rejects(sendMessage(account, mail, { timeoutMs: 500 }), (error) => {
      assert.equal(!!error.deliveryUnknown, outcome !== 'reject')
      assert.match(error.message, outcome === 'reject' ? /554/ : /避免重复发送/)
      return true
    })
  })
}
