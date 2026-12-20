import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './fixture.mjs'

const ref = { uid: 19, uidValidity: '42', folder: 'INBOX' }

test('补读大邮件保留未读状态，不修改全局抓取上限', async () => {
  const f = fixture()
  const result = await f.request('read', { ...ref, expandImages: true })
  assert.equal(result.mail.seen, false)
  assert.deepEqual(f.flags, [])
  assert.equal((await f.request('state')).account.bodyMaxBytes, 120000)
})
const payload = {
  ...ref, requestId: 'unit-test-00001', confirm: true,
  to: 'friend@example.com', subject: 'Re: 检查', body: '谢谢。',
}

test('只读状态不回传授权码，拒绝回环跨域和非 JSON 写入', async () => {
  const f = fixture()
  const state = await f.request('state')
  assert.equal(state.account.hasAuthCode, true)
  assert.doesNotMatch(JSON.stringify(state), /old-secret/)
  assert.equal((await f.request('clear', {}, { headers: { origin: 'https://outside.test', host: 'local.test' } })).status, 403)
  assert.equal((await f.request('clear', {}, { headers: { 'content-type': 'text/plain' } })).status, 415)
  assert.equal((await f.request('clear')).status, 405)
  assert.equal((await f.request('constructor', {})).status, 404)
  assert.equal(f.record.payload.authCode, 'old-secret')
})

test('授权码校验失败不写入，配置出错恢复原凭据', async () => {
  const f = fixture()
  const old = f.record
  const bad = await f.request('account', { authCode: 'bad' })
  assert.equal(bad.ok, false)
  assert.equal(f.writes, 0)
  f.editError = true
  const result = await f.request('account', { authCode: 'valid', address: 'new@example.com' })
  assert.equal(result.ok, false)
  assert.equal(f.record, old)
  assert.equal((await f.request('state')).account.address, 'me@example.com')
  f.record = null
  await f.request('account', { authCode: 'valid', address: 'new@example.com' })
  assert.equal(f.record, null)
})

test('探测未保存的表单，拒绝跨账号及跨服务器复用授权码', async () => {
  const f = fixture()
  for (const change of [{ provider: 'gmail' }, { address: 'other@example.com' }, { smtpHost: 'other.test' }]) {
    assert.equal((await f.request('test', change)).ok, false)
    assert.equal((await f.request('account', change)).ok, false)
  }
  assert.equal(f.connections.length, 0)
  const form = { provider: 'gmail', address: 'new@example.com', authCode: 'new-secret' }
  const probe = await f.request('test', form)
  assert.equal(probe.ok, true)
  assert.equal(f.connections.at(-1).account.imapHost, 'imap.gmail.com')
  assert.equal(f.writes, 0)
  const { account } = await f.request('state')
  assert.equal((await f.request('account', form)).ok, true)
  assert.equal(f.record.payload.authCode, 'new-secret')
  assert.equal(f.config.address, form.address)
  assert.equal(Object.hasOwn(f.config, 'authCode'), false)
  assert.equal((await f.request('send', { ...payload, accountKey: account.key })).ok, false)
  assert.equal(f.sent.length, 0)
  assert.equal((await f.request('clear', {})).ok, true)
  assert.equal((await f.request('list', {})).ok, false)
})

test('端口、模型、目录和 UID 输入检查', async () => {
  const f = fixture()
  for (const body of [{ listLimit: 0 }, { imapPort: 'abc' }, { smtpPort: 65536 }, { aiModel: 'only' }, { folder: 'a\nb' }]) {
    assert.equal((await f.request('account', body)).ok, false)
  }
  for (const uid of ['1:9', -1, 0, 3.5, '123\r\n', 4294967296, [1]]) {
    assert.equal((await f.request('read', { uid })).ok, false)
    assert.equal((await f.request('send', { ...payload, uid })).ok, false)
  }
  assert.equal(f.connections.length, 0)
  assert.equal(f.writes, 0)
  assert.equal(f.sent.length, 0)
})

test('全目录筛选与 UID 翻页，首屏一次连接同时取目录与邮件头', async () => {
  const f = fixture()
  const first = await f.request('list', { includeFolders: true })
  assert.deepEqual(first.items.map(item => item.uid), [19, 18])
  assert.equal(first.items[0].size, f.messages[0].size)
  assert.equal(first.nextBeforeUid, 18)
  assert.equal(first.unseen, 4)
  assert.deepEqual(first.folders, ['INBOX', '已发送', '归档', '已删除'])
  assert.equal(f.connections.length, 1)
  const next = await f.request('list', { beforeUid: first.nextBeforeUid })
  assert.deepEqual(next.items.map(item => item.uid), [17, 16])
  const stars = await f.request('list', { flaggedOnly: true })
  assert.deepEqual(stars.items.map(item => item.uid), [18, 13])
  assert.equal(stars.nextBeforeUid, null)
  const unread = await f.request('list', { unseenOnly: true, beforeUid: 18 })
  assert.deepEqual(unread.items.map(item => item.uid), [15, 11])
  assert.equal(f.connections.length, f.closes)
})

test('标记严格检查 UIDVALIDITY，单独修改星标或已读，服务器错误不假报成功', async () => {
  const f = fixture()
  assert.equal((await f.request('flag', { ...ref, uidValidity: '41', seen: true })).ok, false)
  assert.equal((await f.request('flag', { ...ref, seen: 'false' })).ok, false)
  assert.equal((await f.request('flag', { ...ref, seen: true, flagged: true })).ok, false)
  assert.equal(f.flags.length, 0)
  assert.equal((await f.request('flag', { ...ref, flagged: true })).flagged, true)
  assert.deepEqual(f.flags, [[19, '\\Flagged', true]])
  f.flagError = true
  assert.equal((await f.request('flag', { ...ref, seen: true })).ok, false)
  const { mail } = await f.request('read', ref)
  assert.equal(mail.seen, false)
  assert.ok(mail.flagError)
  assert.equal(f.closes, f.connections.length)
})

test('关闭读信即已读后不标记，审查与草稿复用对应邮件，开启引用时追加原文', async () => {
  const f = fixture({ markSeenOnRead: false, signature: '署名', quoteOriginal: true })
  f.messages[0].size += 500
  const read = await f.request('read', ref)
  assert.equal(read.mail.seen, false)
  assert.equal(read.mail.truncated, true)
  const review = await f.request('review', ref)
  assert.equal(review.review.risk.level, 'none')
  const draft = await f.request('draft', { ...ref, original: { body: '伪造的原文' } })
  assert.match(draft.draft, /署名[\s\S]*> 你好/)
  assert.equal(f.reads, 1)
  assert.doesNotMatch(JSON.stringify(f.prompts), /伪造的原文/)
  await f.request('review', { ...ref, folder: '已发送' })
  assert.equal(f.reads, 2)
  assert.equal(f.flags.length, 0)
})

test('模型缺少风险等级或不能解析时明确报错，不归类为低风险', async () => {
  const f = fixture()
  for (const text of ['bad', '{"summary":"done"}', '{"risk":{"level":"low"}}']) {
    f.aiText = text
    const result = await f.request('review', ref)
    assert.equal(result.ok, false)
    assert.equal(result.review, undefined)
    assert.match(result.error, /风险尚未判定/)
  }
  assert.deepEqual(f.flags, [])
})

test('发送需要确认，重复请求只发一次，投递后原邮件标记失败仍返回成功', async () => {
  const f = fixture()
  f.storeError = true
  for (const change of [{ confirm: false }, { requestId: '' }, { subject: 'hi\r\nBcc: demo' }, { body: ' ' }]) {
    assert.equal((await f.request('send', { ...payload, ...change })).ok, false)
  }
  assert.equal(f.sent.length, 0)
  const [a, b] = await Promise.all([f.request('send', payload), f.request('send', payload)])
  assert.equal(a.sent, true)
  assert.equal(a.marked, false)
  assert.equal(b.sent, true)
  assert.equal((await f.request('send', { ...payload, body: 'changed' })).ok, false)
  assert.equal(f.sent.length, 1)
})

test('明确失败可重试，投递结果不明不自动再投', async () => {
  const f = fixture()
  f.sendError = Error('rejected')
  assert.equal((await f.request('send', payload)).ok, false)
  f.sendError = Object.assign(Error('timeout'), { deliveryUnknown: true })
  assert.equal((await f.request('send', payload)).deliveryUnknown, true)
  f.sendError = null
  assert.equal((await f.request('send', payload)).deliveryUnknown, true)
  assert.equal(f.sent.length, 2)
})

test('不同邮箱的凭据、收件箱、新邮件游标和相同 UID 的 AI 缓存互相隔离', async () => {
  const f = fixture()
  const form = { addAccount: true, address: 'other@example.com', provider: '163', authCode: 'second-secret' }
  const added = await f.request('account', form)
  assert.ok(added.ok, added.error)
  assert.equal((await f.request('account', form)).ok, false)
  const state = await f.request('state')
  assert.doesNotMatch(JSON.stringify([state, f.config]), /second-secret/)
  const [a,b] = state.accounts
  assert.equal((await f.request('send', payload)).ok, false)
  assert.equal(f.sent.length, 0)
  assert.equal((await f.request('account', { accountKey: b.key, signature: 'second' })).ok, true)
  assert.equal(f.config.mailboxes[0].signature, 'second')
  assert.equal(f.config.signature, undefined)
  assert.equal(b.id, added.accountId)
  assert.ok(a.hasAuthCode && b.hasAuthCode)
  f.uidNext = '31'
  assert.equal((await f.request('arrival', { accountKey: b.key })).newest, 30)
  assert.equal(f.reads, 0)
  assert.equal(f.flags.length, 0)
  await f.request('read', { ...ref, accountKey: a.key })
  assert.equal(f.connections.at(-1).account.authCode, 'old-secret')
  await f.request('review', { ...ref, accountKey: b.key })
  assert.equal(f.reads, 2)
  assert.equal(f.connections.at(-1).account.authCode, 'second-secret')
  await f.request('send', { ...payload, accountKey: b.key })
  assert.equal(f.sent[0].from, form.address)
  await f.request('clear', { accountKey: b.key })
  assert.equal((await f.request('list', { accountKey: b.key })).ok, false)
  assert.equal((await f.request('list', { accountKey: a.key })).ok, true)
})

test('新邮件独立发送并校验附件，拒绝伪造路径', async () => {
  const f = fixture()
  const file = { filename: '简报.txt', base64: 'YWJj', type: 'text/plain' }
  const body = { ...payload, uid: undefined, mode: 'new', attachments: [file] }
  assert.equal((await f.request('send', { ...body, attachments: [{ ...file, filename: '../secret' }] })).ok, false)
  assert.equal((await f.request('send', body)).sent, true)
  assert.deepEqual(f.sent[0].attachments, [file])
  assert.equal(f.connections.length, 0)
})

test('下载附件需要有效邮件和文件名，拒绝截断文件', async () => {
  const f = fixture()
  const entry = f.messages[0]
  entry.body = Buffer.from('Content-Type: application/octet-stream; name=a.bin\r\nContent-Transfer-Encoding: base64\r\n\r\nYWJj')
  entry.size = entry.body.length
  const args = { ...ref, index: 0, filename: 'a.bin' }
  assert.equal((await f.request('attachment', args)).base64, 'YWJj')
  assert.equal((await f.request('attachment', { ...args, filename: 'b' })).ok, false)
  entry.size++
  assert.equal((await f.request('attachment', args)).ok, false)
  assert.equal(f.flags.length, 0)
})

test('跨页全文搜索和批量操作，支持按目标 UID 反向移动', async () => {
  const f = fixture()
  const result = await f.request('list', { query: '邮件正文 11', scope: 'body' })
  assert.deepEqual(result.items.map(row => row.uid), [11])
  const batch = { folder:'INBOX', uidValidity:'42', uids:[19,18] }
  assert.equal((await f.request('batch', { ...batch, change: {seen:true} })).updated, true)
  assert.equal(f.flags.length, 2)
  const moved = await f.request('batch', { ...batch, destination: '已删除' })
  assert.deepEqual(moved.undo.uids, [119,118])
  await f.request('batch', moved.undo)
  assert.equal(f.move.destination, 'INBOX')
  assert.equal(f.move.folder, '已删除')
  assert.equal((await f.request('batch', { ...batch, uidValidity:'1', destination:'归档' })).ok, false)
})

test('对话授权默认关闭，授权后仅查看和创建可恢复的待审草稿', async () => {
  const f = fixture()
  const { account } = await f.request('state')
  const body = { accountKey: account.key, ...ref }
  await assert.rejects(f.handler.invoke('read', body), /未授权/)
  assert.equal((await f.request('account', {allowAgent:true})).ok, true)
  await f.handler.invoke('read', body)
  assert.deepEqual(f.flags, [])
  assert.throws(() => f.handler.invoke('send', payload))
  const { id } = await f.handler.invoke('saveDraft', { ...body, subject:'回信', body:'正文' })
  assert.equal((await f.request('drafts', {})).drafts[0].body, '正文')
  await f.request('deleteDraft', { id })
  assert.deepEqual((await f.request('drafts', {})).drafts, [])
  assert.equal(f.sent.length, 0)
})
