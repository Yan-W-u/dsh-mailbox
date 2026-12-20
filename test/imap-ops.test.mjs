import test from 'node:test'
import assert from 'node:assert/strict'
import { ImapConnection } from '../src/imap.js'

// 模拟分帧流，检查字面量的发送时序和原始命令，不连接真实邮箱。
function harness(lines = [], capabilities = 'IMAP4rev1 MOVE UIDPLUS') {
  const client = new ImapConnection()
  const log = []
  client.capabilities = capabilities
  client.socket = { write(data) { log.push(data) } }
  client.stream = {
    async read() {
      const line = lines.shift()
      assert.notEqual(line, undefined, '多余的协议读取')
      if (line.startsWith('+')) log.push('continuation')
      return line
    },
  }
  return { client, log }
}

test('中文全文搜索与筛选、UID 翻页共同生效，等待服务器许可再发送字面量', async () => {
  const { client, log } = harness(['+ go ahead', '* SEARCH 2 4 8', 'A0001 OK done'])
  const ids = await client.searchUids({ query: '中文📧', beforeUid: 8, unseenOnly: true, flaggedOnly: true })
  assert.deepEqual(ids, [2, 4])
  assert.deepEqual(log, [
    'A0001 UID SEARCH CHARSET UTF-8 UNSEEN FLAGGED UID 1:7 TEXT {10}\r\n',
    'continuation', '中文📧\r\n',
  ])
})

test('按发件人、主题和正文搜索；转义引号，拒绝非法字段和换行', async () => {
  const { client, log } = harness(['A0001 OK done', 'A0002 OK done', 'A0003 OK done'])
  for (const scope of ['from', 'subject', 'body']) await client.searchUids({ scope, query: 'a"b' })
  assert.deepEqual(log, [
    'A0001 UID SEARCH FROM "a\\"b"\r\n',
    'A0002 UID SEARCH SUBJECT "a\\"b"\r\n',
    'A0003 UID SEARCH BODY "a\\"b"\r\n',
  ])
  await assert.rejects(client.searchUids({ scope: 'constructor', query: 'abc' }), /范围/)
  await assert.rejects(client.searchUids({ query: 'mail\r\nNOOP' }), /换行/)
})

test('服务器拒绝 UTF-8 时不会提前写入搜索内容', async () => {
  const { client, log } = harness(['A0001 NO [BADCHARSET] unsupported'])
  await assert.rejects(client.searchUids({ query: '待处理' }), /BADCHARSET/)
  assert.equal(log.length, 1)
})

test('批量标记单条 STORE，去重并拒绝非法输入', async () => {
  const { client, log } = harness(['A0001 OK done', 'A0002 OK done'])
  await client.setFlags([1, 2, '1'], { seen: false })
  await client.setFlags([3, 4], { flagged: true })
  await assert.rejects(client.setFlags([], { seen: true }), /选择/)
  await assert.rejects(client.setFlags([1, '3:*'], { seen: true }), /UID/)
  await assert.rejects(client.setFlags([1], { seen: true, flagged: false }), /仅支持/)
  await assert.rejects(client.setFlags([1], { seen: 'false' }), /仅支持/)
  assert.deepEqual(log, [
    'A0001 UID STORE 1,2 -FLAGS (\\Seen)\r\n',
    'A0002 UID STORE 3,4 +FLAGS (\\Flagged)\r\n',
  ])
})

test('批量 MOVE 识别未标记和已标记 COPYUID，按原请求顺序提供目标 UID', async () => {
  const { client, log } = harness([
    '* OK [COPYUID 123 2:4,6 40,51:53] copied', '* 4 EXPUNGE', 'A0001 OK done',
    'A0002 OK [COPYUID 77 51:52 95:94] done',
  ])
  assert.deepEqual(await client.moveUids([6, 2, 4, 3, 3], '其他文件夹'), { uids: [53, 40, 52, 51], uidValidity: '123' })
  assert.deepEqual(await client.moveUids([51, 52], 'INBOX'), { uids: [95, 94], uidValidity: '77' })
  assert.deepEqual(log, ['A0001 UID MOVE 6,2,4,3 "&UXZO1mWHTvZZOQ-"\r\n', 'A0002 UID MOVE 51,52 "INBOX"\r\n'])
})

test('无效映射仍视为已移动，不提供错误的撤销 UID', async () => {
  for (const code of ['', '1 5:6 1:4294967295', '1 5 1', '1 5,7 1,2', '1 5:6 3,3', '0 5:6 10,11']) {
    const { client } = harness(['A0001 OK [COPYUID ' + code + '] done'])
    assert.deepEqual(await client.moveUids([5, 6], 'Trash'), { uids: [], uidValidity: null })
  }
})

test('不支持或拒绝 MOVE 不降级为删除操作', async () => {
  const { client, log } = harness(['A0001 NO permission denied'], 'IMAP4rev1 UIDPLUS')
  await assert.rejects(client.moveUids([1], 'Trash'), /不支持 MOVE/)
  await assert.rejects(client.moveUids([1], 'Trash\r\n'), /换行/)
  await assert.rejects(client.moveUids(['*'], 'Trash'), /UID/)
  assert.equal(log.length, 0)
  client.capabilities = 'MOVE'
  await assert.rejects(client.moveUids([1], 'Trash'), /denied/)
  assert.deepEqual(log, ['A0001 UID MOVE 1 "Trash"\r\n'])
})
