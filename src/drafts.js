import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'

// Server-generated file names only. The caller serializes per-account writes.
export function draftStore(ctx, key, root) {
  const base = root || ctx.get('profileContext')?.dir || join(homedir(), '.dsh')
  const dir = join(base, 'dsh-mailbox', 'drafts')
  const path = join(dir, createHash('sha256').update(key).digest('hex') + '.json')
  return async (action, input) => {
    let drafts = []
    try {
      drafts = JSON.parse(await readFile(path, 'utf8'))
      if (!Array.isArray(drafts)) throw Error('草稿文件异常')
    } catch (error) {
      if (error.code !== 'ENOENT') throw Error('读取本地草稿失败，已停止覆盖')
    }
    if (action === 'drafts') return { drafts }
    const id = input.id || randomUUID()
    if (typeof id !== 'string' || id.length > 2048) throw Error('草稿标识无效')
    const next = drafts.filter(d => d.id !== id)
    if (action === 'saveDraft') {
      const data = { id, updated: Date.now(), uncertain: input.uncertain === true }
      for (const field of ['to', 'cc', 'subject', 'body', 'instruction', 'missing', 'inReplyTo', 'references']) {
        data[field] = String(input[field] ?? '')
      }
      if (input.replyRef?.uid) {
        const { uid, folder, uidValidity } = input.replyRef
        data.replyRef = { uid, folder, uidValidity }
      }
      data.mode = data.replyRef ? 'reply' : input.mode === 'forward' ? 'forward' : 'new'
      next.unshift(data)
    } else if (action !== 'deleteDraft') throw Error('未知草稿操作')
    const json = JSON.stringify(next)
    if (Buffer.byteLength(json) > 12 * 1024 * 1024 && action === 'saveDraft') throw Error('本地草稿超过 12 MiB，请清理旧草稿')
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const temp = path + '.' + randomUUID()
    try {
      await writeFile(temp, json, { mode: 0o600, flag: 'wx' })
      await rename(temp, path)
    } finally {
      await unlink(temp).catch(() => {})
    }
    return { id, saved: action === 'saveDraft' }
  }
}
