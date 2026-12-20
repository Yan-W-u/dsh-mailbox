import assert from 'node:assert/strict'
import { test } from 'node:test'
import { prepareMail, validateAttachments } from '../src/smtp.js'
import { parseMessage } from '../src/mime.js'

const account = { address: 'sender@example.com' }
const mail = { to: 'test@example.com', subject: '中文测试', text: '请查收。\n谢谢！' }
const file = { filename: "课表 (A); '通知' 📬.pdf", type: 'application/pdf', base64: 'AP8=' }

test('多附件 MIME 往返保留正文、中文名、二进制及空文件，不按需请求时不暴露字节', () => {
  const attachments = [file, { filename: 'empty.bin', base64: '' },
    { ...file, base64: Buffer.alloc(300, 171).toString('base64') }]
  const { payload } = prepareMail(account, { ...mail, attachments })
  assert.ok(payload.endsWith('\r\n.\r\n'))
  const source = payload.slice(0, -3)
  const result = parseMessage(source)
  assert.equal(result.body, mail.text)
  assert.equal(result.subject, mail.subject)
  assert.equal('attachmentBytes' in result, false)
  assert.deepEqual(result.attachments.map(part => part.filename), attachments.map(a => a.filename))
  assert.equal(result.attachments[1].type, 'application/octet-stream')
  for (const [attachmentIndex, value] of attachments.entries()) {
    assert.deepEqual(parseMessage(source, { attachmentIndex }).attachmentBytes, Buffer.from(value.base64, 'base64'))
  }
  for (const attachmentIndex of [3, -1, '1', 0.5]) {
    assert.equal(parseMessage(source, { attachmentIndex }).attachmentBytes, undefined)
  }
  assert.doesNotMatch(prepareMail(account, mail).payload, /multipart\/mixed/i)
})

test('附件下标排除 HTML 引用的内嵌图片', () => {
  const mail = ['Content-Type: multipart/related; boundary=m', '',
    '--m', 'Content-Type: text/html', '', '<img src="cid:logo">',
    '--m', 'Content-Type: image/png', 'Content-ID: <logo>', '', 'logo',
    '--m', 'Content-Type: text/plain; name=note.txt', 'Content-Transfer-Encoding: quoted-printable',
    '', 'Hello=21', '--m--'].join('\r\n')
  const result = parseMessage(mail, { attachmentIndex: 0 })
  assert.equal(result.inlineImages.length, 1)
  assert.equal(result.attachments.length, 1)
  assert.deepEqual(result.attachmentBytes, Buffer.from('Hello!'))
})

test('拒绝附件注入、路径、非规范编码和数量超限', () => {
  for (const bad of [
    { filename: '../test' }, { filename: 'a\\b' }, { filename: 'a\r\nBcc: test' },
    { filename: ' ' }, { filename: '..' }, { filename: 'a'.repeat(256) },
    { type: 'multipart/mixed' }, { type: 'image/png; name=a' }, { type: 'image/png\nCc: a' },
    { base64: 'AAAA@===' }, { base64: 'aA=' }, { base64: 'aB==' }, { base64: 123 },
  ]) assert.throws(() => validateAttachments([{ ...file, ...bad }]))
  assert.throws(() => validateAttachments(null))
  assert.equal(validateAttachments(Array(20).fill(file)).length, 20)
  assert.throws(() => validateAttachments(Array(21).fill(file)), /20/)
})

test('附件按解码后合计字节限制 10 MiB', () => {
  const half = { ...file, base64: Buffer.alloc(5 * 1024 * 1024).toString('base64') }
  assert.equal(validateAttachments([half, half]).length, 2)
  assert.throws(() => validateAttachments([half, half, file]), /10 MiB/)
})
