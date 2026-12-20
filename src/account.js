import { PROVIDERS, presetOf } from './providers.js'
import { validateAddress } from './smtp.js'

const credentialKey = account => account.id ? 'dsh-mailbox/account-' + account.id : 'dsh-mailbox/account'
const DEFAULT_TIMEOUT_MS = 25000
const DEFAULT_LIST_LIMIT = 25
const DEFAULT_BODY_MAX_BYTES = 120000
const DEFAULT_AI_TIMEOUT_MS = 90000
const DEFAULT_AI_MAX_TOKENS = 1600
const CONFIG_FIELDS = [
  'provider', 'address', 'imapHost', 'imapPort', 'imapSecure',
  'smtpHost', 'smtpPort', 'smtpSecure', 'folder', 'listLimit', 'bodyMaxBytes',
  'connectTimeoutMs', 'markSeenOnRead', 'allowAgent', 'quoteOriginal', 'signature', 'reviewNote',
  'aiProvider', 'aiModel', 'aiMaxTokens', 'aiTimeoutMs', 'aiTemperature',
]

/* ---------------------------------------------------------------- config */

function textOf(value, fallback = '') {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback
}

function intOf(value, fallback, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

function boolOf(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

/** 行配置 + 预设 → 实际生效的接入参数。密钥不在这里。 */
export function resolveAccount(config) {
  const value = config && typeof config === 'object' ? config : {}
  const preset = presetOf(textOf(value.provider, 'qq'))
  const custom = preset.id === 'custom'
  return {
    provider: preset.id,
    address: textOf(value.address),
    imapHost: textOf(value.imapHost, custom ? '' : preset.imapHost),
    imapPort: intOf(value.imapPort, preset.imapPort, 1, 65535),
    imapSecure: boolOf(value.imapSecure, Number(value.imapPort) !== 143 && preset.imapSecure),
    smtpHost: textOf(value.smtpHost, custom ? '' : preset.smtpHost),
    smtpPort: intOf(value.smtpPort, preset.smtpPort, 1, 65535),
    smtpSecure: boolOf(value.smtpSecure, Number(value.smtpPort) !== 587 && preset.smtpSecure),
    folder: textOf(value.folder, 'INBOX'),
    listLimit: intOf(value.listLimit, DEFAULT_LIST_LIMIT, 1, 200),
    bodyMaxBytes: intOf(value.bodyMaxBytes, DEFAULT_BODY_MAX_BYTES, 20000, 2000000),
    connectTimeoutMs: intOf(value.connectTimeoutMs, DEFAULT_TIMEOUT_MS, 3000, 120000),
    markSeenOnRead: boolOf(value.markSeenOnRead, true),
    allowAgent: value.allowAgent === true,
    quoteOriginal: boolOf(value.quoteOriginal, false),
    signature: String(value.signature ?? ''),
    reviewNote: String(value.reviewNote ?? ''),
    aiProvider: textOf(value.aiProvider),
    aiModel: textOf(value.aiModel),
    aiMaxTokens: intOf(value.aiMaxTokens, DEFAULT_AI_MAX_TOKENS, 128, 8192),
    aiTimeoutMs: intOf(value.aiTimeoutMs, DEFAULT_AI_TIMEOUT_MS, 5000, 600000),
    aiTemperature: Number.isFinite(Number(value.aiTemperature))
      ? Math.min(2, Math.max(0, Number(value.aiTemperature)))
      : 0.4,
  }
}

function requireReady(account) {
  if (!account.address) throw new Error('还没填邮箱地址')
  validateAddress(account.address)
  if (!account.imapHost) throw new Error('还没填 IMAP 主机（选「自定义 / 企业邮」时要手填）')
  if (!account.smtpHost) throw new Error('还没填 SMTP 主机')
}


export function serverKey(account) {
  return JSON.stringify([account.address.toLowerCase(), account.imapHost.toLowerCase(), account.imapPort,
    account.imapSecure, account.smtpHost.toLowerCase(), account.smtpPort, account.smtpSecure])
}

export function folderOf(value, fallback) {
  if (value == null) return fallback
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value) || value.length > 1024) {
    throw new Error('邮箱目录名称无效')
  }
  return value || fallback
}

export async function credential(ctx, account) {
  let record
  try {
    record = await ctx.credentials.readRecord(credentialKey(account))
  } catch {
    throw new Error('读取授权码失败，请检查 DSH 凭据服务')
  }
  const data = record?.kind === 'grant' ? record.payload : null
  const stored = typeof data?.authCode === 'string' && !!data.authCode
  const matches = stored && data.address?.toLowerCase() === account.address.toLowerCase()
    && (!data.serverKey || data.serverKey === serverKey(account))
  return {
    authCode: matches ? data.authCode : '',
    stored,
    savedAt: Number(data?.savedAt) || 0,
    address: data?.address || '',
    error: stored && !matches ? '邮箱或服务器已变更，请重新填写授权码' : '',
  }
}

export async function withCredential(ctx, account) {
  requireReady(account)
  const auth = await credential(ctx, account)
  if (!auth.authCode) throw new Error(auth.error || '请先在账号设置中保存授权码')
  return { ...account, authCode: auth.authCode }
}

export async function clearCredential(ctx, account) {
  await ctx.credentials.deleteRecord(credentialKey(account))
}

function parseSettings(account, body) {
  const patch = {}
  for (const field of CONFIG_FIELDS) {
    if (!Object.hasOwn(body, field)) continue
    const value = body[field]
    if (typeof account[field] === 'number') {
      if (!['number', 'string'].includes(typeof value) || !String(value).trim() || !Number.isFinite(Number(value))) {
        throw new Error(`${field} 必须是数字`)
      }
      patch[field] = Number(value)
    } else {
      if (typeof value !== typeof account[field]) throw new Error(`${field} 的格式不正确`)
      patch[field] = value
    }
  }
  if (patch.provider !== undefined && !PROVIDERS.some(item => item.id === patch.provider)) {
    throw new Error('请选择邮箱服务商')
  }
  if (patch.provider && patch.provider !== account.provider && patch.provider !== 'custom') {
    const preset = presetOf(patch.provider)
    for (const field of ['imapHost', 'imapPort', 'imapSecure', 'smtpHost', 'smtpPort', 'smtpSecure']) {
      patch[field] = preset[field]
    }
  }
  for (const [kind, port] of [['imap', 143], ['smtp', 587]]) {
    if (patch[kind + 'Port'] === port && patch[kind + 'Secure'] === undefined) patch[kind + 'Secure'] = false
  }
  const next = { ...resolveAccount({ ...account, ...patch }), id: account.id }
  requireReady(next)
  for (const field of Object.keys(patch)) {
    if (typeof patch[field] === 'number' && patch[field] !== next[field]) throw new Error(`${field} 超出范围或精度不正确`)
    patch[field] = next[field]
  }
  folderOf(body.folder, next.folder)
  if ([next.imapHost, next.smtpHost].some(host => /[\s/?#@\\\x00-\x1f]/.test(host))) {
    throw new Error('请填写服务器主机名，无需协议或路径')
  }
  if (!!next.aiProvider !== !!next.aiModel) throw new Error('模型服务和名称需同时填写，或同时留空')
  return { next, patch }
}

// 测试使用当前表单，不落盘。切换账号或接入点时禁止将原授权码发往新地址。
export async function configure(ctx, account, body, save, services, accounts) {
  const { next, patch } = parseSettings(account, body)
  if (accounts.some(other => other !== account && other.address.toLowerCase() === next.address.toLowerCase())) {
    throw new Error('该邮箱已添加，请直接切换账号')
  }
  const editor = ctx.get('configEditor')
  const entry = ctx.fiber?.entry
  if (save && (!editor || !entry)) throw new Error('缺少配置编辑服务，无法保存')
  const code = textOf(body.authCode)
  if (/[\0\r\n]/.test(code)) throw new Error('授权码不能包含换行符')
  if (!code && serverKey(next) !== serverKey(account)) throw new Error('更改邮箱或服务器后请重新输入授权码')
  const target = code ? { ...next, authCode: code } : await withCredential(ctx, next)
  const options = { timeoutMs: next.connectTimeoutMs }
  if (!save || code || next.folder !== account.folder) {
    const { connection } = await services.openMailbox(target, next.folder, options)
    let folders
    try {
      if (!save) folders = (await connection.list()).map(item => item.name)
    } finally {
      connection.close()
    }
    if (!save) {
      const smtp = await services.probe(target, options).catch(error => ({ ok: false, error: error.message }))
      return { imap: { folders }, smtp, account: next.address }
    }
  }
  let previous
  if (code) {
    await ctx.credentials.modifyRecord(credentialKey(account), async current => {
      previous = current
      return { kind: 'grant', payload: {
        authCode: code, address: next.address, serverKey: serverKey(next), savedAt: Date.now(),
      } }
    })
  }
  try {
    if (Object.keys(patch).some(key => account[key] !== patch[key])) {
      await editor.edit(entry, current => {
        if (!account.id) return { ...current, ...patch }
        const mailboxes = (current?.mailboxes || []).filter(item => item.id !== account.id)
        return { ...current, mailboxes: [...mailboxes, next] }
      })
    }
  } catch {
    if (code) {
      try {
        if (previous) await ctx.credentials.modifyRecord(credentialKey(account), async () => previous)
        else await clearCredential(ctx, account)
      } catch {
        throw new Error('保存配置失败，授权码未能恢复，请重新设置账号')
      }
    }
    throw new Error('未能保存配置，原授权码已保留')
  }
  Object.assign(account, next)
  return { saved: Object.keys(patch), authCodeSaved: !!code }
}
