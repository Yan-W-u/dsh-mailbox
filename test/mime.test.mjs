import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decodeWords, encodeHeaderWord, parseAddressList, parseHeaders, parseMessage, parseParameters,
} from '../src/mime.js'

const lines = (...values) => values.join('\r\n')
const mixed = 'Content-Type: multipart/mixed; boundary="m"'

test('阅读保留行间回复、历史引用和大于 400 KB 的完整正文', () => {
  const text = '完整正文'.repeat(35000) + '\n> 旧邮件\n下面是补充说明。'
  const mail = parseMessage(lines('Subject: 答复', '', text))
  assert.equal(mail.body.length, text.length)
  assert.ok(mail.body.endsWith('> 旧邮件\n下面是补充说明。'))
  assert.equal(mail.bodyTruncated, false)
})

test('multipart 只在完整边界行分割，保留未收完的最后一段', () => {
  const partial = lines(mixed, '', '前言', '--m', 'Content-Type: text/plain', '',
    '第一行 --m 不是边界', '--m-suffix', '最后一行')
  const mail = parseMessage(partial)
  assert.equal(mail.body, '第一行 --m 不是边界\n--m-suffix\n最后一行')
  assert.equal(mail.bodyTruncated, true)
  const complete = parseMessage(lines(partial, '--m--', '尾声'))
  assert.equal(complete.body, mail.body)
  assert.equal(complete.bodyTruncated, false)
})

test('multipart 嵌套边界同前缀，子段可省略头部', () => {
  const mail = parseMessage(lines(mixed, '', '--m', 'Content-Type: multipart/alternative; boundary=m-alt', '',
    '--m-alt', '', '正文', '--m-alt', 'Content-Type: text/html', '', '<b>正文</b>',
    '--m-alt--', '--m--'))
  assert.equal(mail.body, '正文')
  assert.equal(mail.html, '<b>正文</b>')
  assert.equal(mail.bodyTruncated, false)
})

test('mixed 保留不同格式的正文，alternative 在每种视图只展示一次', () => {
  const mail = parseMessage(lines(mixed, '',
    '--m', '', '第一段 <img src=x>',
    '--m', 'Content-Type: text/html', '', '<b>第二段</b>',
    '--m', 'Content-Type: multipart/alternative; boundary=v', '',
    '--v', '', '第三段', '--v', 'Content-Type: text/html', '', '<i>第三段</i>',
    '--v--', '--m--'))
  assert.equal(mail.body, '第一段 <img src=x>\n\n第二段\n\n第三段')
  assert.equal(mail.html, '<pre>第一段 &lt;img src=x&gt;</pre>\n\n<b>第二段</b>\n\n<i>第三段</i>')
})

test('大量分段达到上限时保留已解码部分并提示截断', () => {
  const mail = parseMessage(lines(mixed, '', '--m\r\n\r\n正文\r\n'.repeat(520), '--m--'))
  assert.equal(mail.parts.length, 512)
  assert.ok(mail.body.startsWith('正文'))
  assert.equal(mail.bodyTruncated, true)
})

test('地址分割发生在解码之前，显示名中的逗号和地址不能改变回信目标', () => {
  const encoded = encodeHeaderWord('示例 <other@example.com>, 客服')
  const addresses = parseAddressList('"Doe, Jane" <jan@example.com>, ' + encoded + ' <help@example.com>')
  assert.deepEqual(addresses, [
    { name: 'Doe, Jane', address: 'jan@example.com' },
    { name: '示例 <other@example.com>, 客服', address: 'help@example.com' },
  ])
  assert.deepEqual(parseAddressList('jan@example.com (Doe, Jane (HR)), "Doe (IT)" <it@example.com>'), [
    { name: '', address: 'jan@example.com' },
    { name: 'Doe (IT)', address: 'it@example.com' },
  ])
})

test('RFC 2231 续段先合并字节再解码，扩展文件名优先', () => {
  const name = parseParameters("attachment; filename=backup; filename*1*=%AD.txt; filename*0*=utf-8'zh'%E4%B8")
  assert.equal(name.params.filename, '中.txt')
  assert.equal(parseParameters("attachment; filename*=gbk''%D6%D0.txt").params.filename, '中.txt')
  assert.equal(parseParameters('inline; filename="a;b\\"c.png"').params.filename, 'a;b"c.png')
  assert.equal(parseParameters('attachment; filename*0="a"; filename*1="b.txt"').params.filename, 'ab.txt')
})

test('分离文本附件、独立图片、引用图片与二进制内容', () => {
  const mail = parseMessage(lines(mixed, '',
    '--m', 'Content-Type: text/html', '', '<p>真实正文</p><img src="cid:logo">',
    '--m', 'Content-Type: text/plain; name="log.txt"', '', '附件文字',
    '--m', 'Content-Type: image/png', 'Content-ID: <logo>', 'Content-Disposition: attachment; filename="logo.png"', '', 'logo',
    '--m', 'Content-Type: image/png', 'Content-ID: <photo>', 'Content-Disposition: attachment; filename="photo.png"', '', 'photo',
    '--m', 'Content-Type: application/pdf', '', '%PDF',
    '--m--'))
  assert.equal(mail.body, '真实正文')
  assert.deepEqual(mail.inlineImages.map(image => image.contentId), ['logo'])
  assert.deepEqual(mail.attachments.map(part => part.filename), ['log.txt', 'photo.png', '(未命名)'])
  assert.match(mail.attachments[1].dataUrl, /^data:image\/png;base64,/)
  assert.equal(mail.attachments[2].dataUrl, undefined)
  assert.ok(mail.parts.slice(1).every(part => part.text === ''))
})

test('编码过的 CID 和通用二进制图片附件可以预览', () => {
  const mail = parseMessage(lines(mixed, '',
    '--m', 'Content-Type: text/html', '', '<img src="cid:test%40mail">',
    '--m', 'Content-Type: image/png', 'Content-ID: <test@mail>', 'Content-Disposition: attachment', '', 'logo',
    '--m', 'Content-Type: application/octet-stream', 'Content-Disposition: attachment; filename="photo.JPG"', '', 'pic',
    '--m--'))
  assert.equal(mail.inlineImages[0].contentId, 'test@mail')
  assert.match(mail.attachments[0].dataUrl, /^data:image\/jpeg;base64,/)
})

test('长主题按 Unicode 码点分段，按需折行，展开后可还原', () => {
  const subject = '关于本季度的业绩 📬 '.repeat(48)
  assert.doesNotMatch(encodeHeaderWord(subject), /[\r\n]/)
  const folded = encodeHeaderWord(subject, { fold: true })
  assert.match(folded, /\r\n /)
  const header = 'Subject: ' + folded
  assert.ok(header.split('\r\n').every(line => line.length <= 78))
  assert.equal(decodeWords(parseHeaders(header).map.subject), subject)
  const ascii = 'a'.repeat(1200)
  assert.equal(decodeWords(encodeHeaderWord(ascii, { fold: true })), ascii)
})
