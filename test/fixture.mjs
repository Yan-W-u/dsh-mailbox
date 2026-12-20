import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { createApi } from '../index.js'

export function fixture(overrides = {}) {
  const config = { provider: 'qq', listLimit: 2, address: 'me@example.com', ...overrides }
  const test = {
    config, connections: [], flags: [], sent: [], prompts: [], writes: 0, reads: 0, closes: 0,
    record: { kind: 'grant', payload: { address: config.address, authCode: 'old-secret' } },
  }
  const records = new Map()
  const primary = 'dsh-mailbox/account'
  const editor = {
    async edit(entry, change) {
      if (test.editError) throw Error('failed to save')
      Object.assign(config, change(config))
    },
  }
  const ctx = {
    credentials: {
      readRecord: async key => key === primary ? test.record : records.get(key),
      modifyRecord: async (key, change) => {
        test.writes++
        if (key === primary) test.record = await change(test.record)
        else records.set(key, await change(records.get(key)))
      },
      deleteRecord: async key => { if (key === primary) test.record = null; else records.delete(key) },
    },
    get: key => key === 'configEditor' ? editor : undefined,
    fiber: { entry: {} },
    llm: {
      listProviders: () => [{ id: 'demo' }],
      listModels: async () => [{ id: 'assistant' }],
      async *stream(options) {
        test.prompts.push(options)
        yield { type: 'text-delta', text: test.aiText ?? (options.system.includes('JSON')
          ? JSON.stringify({
            summary: '请确认下周二下午的评审时间，并在周一前提交补充材料。',
            category: '工作', risk: { level: 'none', signals: ['发件人与回复地址一致，没有付款或验证要求。'] },
            needsReply: true, replyAdvice: '确认参会并说明材料进度。', replyDraft: '时间合适，我会准时参会。',
          }) : '我会参加评审，补充材料将在周一前发给你。') }
      },
    },
  }
  const samples = [
    ['林知夏', '下周产品评审会议安排', []],
    ['陈晨', '交互设计稿已更新，请查收', ['\\Flagged']],
    ['研发周报', '本周进展与下周计划', ['\\Seen']],
    ['周言', '回复：新版本内测反馈', ['\\Seen', '\\Answered']],
    ['通知中心', '十二月活动报名成功', []],
    ['工作室', '设计分享会回顾与资料', ['\\Seen']],
    ['许然', '项目合作意向沟通', ['\\Seen', '\\Flagged']],
    ['服务团队', '您的服务账单已生成', ['\\Seen']],
    ['图书馆', '借阅到期提醒', []],
  ]
  const messages = samples.map(([name, subject, flags], index) => {
    const uid = 19 - index
    const date = new Date(Date.now() - index * 55 * 60000)
    const header = Buffer.from([
      `From: ${name} <sender${uid}@example.com>`, 'To: me@example.com', `Subject: ${subject}`,
      'Date: ' + date.toUTCString(), `Message-ID: <${uid}@example.com>`,
      'Content-Type: text/html; charset=utf-8', '', '',
    ].join('\r\n'))
    const text = index ? '邮件正文 ' + uid : [
      '<p>你好，</p><p>下周的产品评审安排在周二下午 2 点，地点是三楼会议室。我们会一起过一遍最新的交互方案，重点讨论收件箱和回复流程。</p>',
      '<p>如果有需要补充的材料，请在周一之前发给我，方便提前整理。也请回复确认一下这个时间是否合适。</p><p>谢谢！<br>林知夏</p>',
      '<img src="https://blocked.invalid/track"><a href="https://blocked.invalid">详情</a><meta http-equiv="refresh" content="0;url=https://blocked.invalid">',
    ].join('')
    const body = Buffer.concat([header, Buffer.from(text)])
    return { seq: uid - 10, uid, flags, header, body, size: body.length }
  })
  test.messages = messages
  test.draftRoot = join(tmpdir(), 'mail-test-' + randomUUID())
  const services = {
    draftRoot: test.draftRoot,
    async openMailbox(account, folder) {
      test.connections.push({ account, folder })
      if (account.authCode === 'bad') throw Error('登录失败')
      const selected = { uidNext: test.nextByAddress?.[account.address] ?? test.uidNext, exists: messages.length, uidValidity: '42', recent: 0 }
      const connection = {
        close() { test.closes++ },
        list: async () => [{ name: 'INBOX' }, { name: '已发送' }, { name: '归档' }, { name: '已删除' }],
        fetchHeaders: async (_, limit) => messages.slice(0, limit),
        moveUids: async (uids, destination) => {
          test.move = { uids, destination, folder }
          return { uids: uids.map(id => id + 100), uidValidity: '42' }
        },
        setFlags: async (uids, change) => {
          for (const uid of uids) flag(uid, 'seen' in change ? '\\Seen' : '\\Flagged', change.seen ?? change.flagged)
        },
        searchUids: async ({ unseenOnly, flaggedOnly, beforeUid, query }) => messages
          .filter(item => !query || item.body.toString().includes(query))
          .filter(item => (!unseenOnly || !item.flags.includes('\\Seen')) &&
            (!flaggedOnly || item.flags.includes('\\Flagged')) && (!beforeUid || item.uid < beforeUid))
          .map(item => item.uid).reverse(),
        fetchUidHeaders: async ids => messages.filter(item => ids.includes(item.uid)),
        fetchUidFull: async uid => { test.reads++; return messages.find(item => item.uid === uid) },
        markSeen: async (uid, on) => flag(uid, '\\Seen', on),
        markFlagged: async (uid, on) => flag(uid, '\\Flagged', on),
        command: async (...args) => {
          if (test.storeError) throw Error('STORE failed')
          test.store = args
        },
      }
      function flag(uid, value, on) {
        if (test.flagError) throw Error('标记失败')
        test.flags.push([uid, value, on])
        const entry = messages.find(item => item.uid === uid)
        entry.flags = entry.flags.filter(item => item !== value)
        if (on) entry.flags.push(value)
      }
      return { connection, selected }
    },
    probe: async () => ({ ok: true, mode: 'tls', auth: ['login'] }),
    sendMessage: async (_, mail) => {
      test.sent.push(mail)
      if (test.sendError) throw test.sendError
      return { accepted: [mail.to], mode: 'tls' }
    },
  }
  test.handler = createApi(ctx, config, services)
  test.request = async (action, body, options = {}) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body ?? {}))]), {
      url: '/plugins/dsh-mailbox/api/' + action, method: body === undefined ? 'GET' : 'POST',
      headers: { host: 'local.test', origin: 'http://local.test', 'content-type': 'application/json' },
      socket: { remoteAddress: '127.0.0.1' }, ...options,
    })
    const res = { setHeader() {}, end(data) { this.body = JSON.parse(data) } }
    await test.handler(req, res)
    return { status: res.statusCode, ...res.body }
  }
  return test
}
