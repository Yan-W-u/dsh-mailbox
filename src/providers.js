/**
 * 邮箱预设。填的是各服务商公开的 IMAP / SMTP 接入点，
 * 授权码一律不进这里，也不进配置行，只进 credentials 记录。
 */

export const PROVIDERS = [
  {
    id: 'qq',
    label: 'QQ 邮箱 / Foxmail',
    imapHost: 'imap.qq.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.qq.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: 'QQ 邮箱网页版 → 设置 → 账户 → 开启 IMAP/SMTP 服务，生成 16 位授权码（不是登录密码）。',
  },
  {
    id: 'exmail',
    label: '腾讯企业邮 (exmail)',
    imapHost: 'imap.exmail.qq.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.exmail.qq.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '企业邮后台需先允许成员使用客户端登录，密码用「客户端专用密码」。',
  },
  {
    id: '163',
    label: '163 邮箱',
    imapHost: 'imap.163.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.163.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '163 网页版 → 设置 → POP3/SMTP/IMAP → 开启 IMAP 服务并生成「客户端授权密码」。',
  },
  {
    id: '126',
    label: '126 邮箱',
    imapHost: 'imap.126.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.126.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '与 163 同一套「客户端授权密码」流程。',
  },
  {
    id: 'gmail',
    label: 'Gmail',
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '需开启两步验证后生成「应用专用密码」，并勾选 IMAP。填这个密码，不要填账号密码。',
  },
  {
    id: 'custom',
    label: '自定义 / 企业邮',
    imapHost: '',
    imapPort: 993,
    imapSecure: true,
    smtpHost: '',
    smtpPort: 465,
    smtpSecure: true,
    hint: '自建邮服或企业邮：手填 IMAP 与 SMTP 主机和端口。端口 465/993 走隐式 TLS，587/143 会自动改用 STARTTLS。',
  },
]

export function presetOf(id) {
  return PROVIDERS.find((item) => item.id === id) || PROVIDERS[PROVIDERS.length - 1]
}
