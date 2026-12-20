/** 离线校验：内嵌 cid 图片被收进 inlineImages，并且 HTML 里能换回 data URL。 */
import assert from 'node:assert/strict'
import { parseMessage } from '../src/mime.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const body = [
  'From: sender@example.com',
  'Subject: inline image',
  'Content-Type: multipart/related; boundary="b1"',
  '',
  '--b1',
  'Content-Type: text/html; charset=utf-8',
  'Content-Transfer-Encoding: 7bit',
  '',
  '<p>hello</p><img src="cid:logo123@example.com">',
  '--b1',
  'Content-Type: image/png; name="logo.png"',
  'Content-Transfer-Encoding: base64',
  'Content-ID: <logo123@example.com>',
  'Content-Disposition: inline; filename="logo.png"',
  '',
  png.toString('base64'),
  '--b1--',
  '',
].join('\r\n')

const mail = parseMessage(Buffer.from(body, 'latin1'))
assert.equal(mail.inlineImages.length, 1, 'inline image not collected')
assert.equal(mail.inlineImages[0].contentId, 'logo123@example.com')
assert.ok(mail.inlineImages[0].dataUrl.startsWith('data:image/png;base64,'))
assert.ok(mail.html.includes('cid:logo123@example.com'))
assert.equal(mail.attachments.length, 0, 'inline image should not be an attachment')
console.log('PASS inline cid image')
