/**
 * 零依赖的 RFC 822 / 2045 / 2047 邮件解码。
 *
 * 覆盖 QQ / 163 / Gmail 常见拼写：多段 multipart、quoted-printable、base64、
 * GB2312/GBK/Big5/ISO-8859-1 字符集、RFC 2047 encoded-word 主题与人名、
 * RFC 2231 续行文件名。字符集解码走 Node 自带 full-icu 的 TextDecoder。
 */

const decoderCache = new Map();

/** 把邮件里的字符集别名收敛到 TextDecoder 认识的名字。 */
function charsetLabel(charset) {
  const raw = String(charset || '').trim().toLowerCase().replace(/[^a-z0-9_.:-]/g, '');
  if (!raw) return 'utf-8';
  if (/^(us-ascii|ascii|us_ascii)$/.test(raw)) return 'utf-8';
  if (/^(gb[_-]?2312(?:-80)?|euc-cn)$/.test(raw)) return 'gbk';
  if (/^ks[_-]?c[_-]?5601(?:-1987)?$/.test(raw)) return 'euc-kr';
  if (/^utf[_-]?8$/.test(raw)) return 'utf-8';
  return raw;
}

/** 字节 → 文本；字符集不认识时退回 utf-8，再退回 latin1，绝不抛错。 */
export function decodeText(bytes, charset) {
  if (typeof bytes === 'string') return bytes;
  const label = charsetLabel(charset);
  try {
    let decoder = decoderCache.get(label);
    if (!decoder) {
      decoder = new TextDecoder(label, { fatal: false });
      decoderCache.set(label, decoder);
    }
    return decoder.decode(bytes);
  } catch {
    try {
      return new TextDecoder('utf8', { fatal: false }).decode(bytes);
    } catch {
      return Buffer.from(bytes).toString('latin1');
    }
  }
}

/** Content-Transfer-Encoding 解码成原始字节。 */
export function decodeTransfer(buffer, encoding) {
  const enc = String(encoding || '7bit').trim().toLowerCase();
  const raw = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer), 'latin1');
  if (enc === 'base64') {
    const clean = raw.toString('ascii').replace(/[^A-Za-z0-9+/=]/g, '');
    try {
      return Buffer.from(clean, 'base64');
    } catch {
      return raw;
    }
  }
  if (enc === 'quoted-printable') return fromQuotedPrintable(raw);
  return raw;
}

function fromQuotedPrintable(buffer) {
  const bytes = Buffer.allocUnsafe(buffer.length);
  let written = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    if (buffer[i] === 0x3d) {
      const next = buffer[i + 1];
      if (next === 13 || next === 10) {
        i += next === 13 && buffer[i + 2] === 10 ? 2 : 1;
        continue;
      }
      const hex = buffer.toString('latin1', i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes[written++] = parseInt(hex, 16);
        i += 2;
        continue;
      }
    }
    bytes[written++] = buffer[i];
  }
  return bytes.subarray(0, written);
}

const ENCODED_WORD = /=\?([^?*\s]+)(?:\*[^?\s]*)?\?\s?([BbQq])\?([^?]*)\?=/g;

/** RFC 2047 encoded-word：`=?GBK?B?...?=` / `=?utf-8?Q?...?=`。 */
export function decodeWords(value) {
  const text = String(value ?? '');
  if (!text.includes('=?')) return text;
  // 相邻 encoded-word 之间的空白按 RFC 2047 §6.2 折叠掉。
  const joined = text.replace(/\?=\s+=\?/g, '?==?');
  return joined.replace(ENCODED_WORD, (whole, charset, kind, payload) => {
    const upper = String(kind).toUpperCase();
    try {
      if (upper === 'B') {
        const clean = payload.replace(/\s/g, '').replace(/_/g, '/');
        const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
        return decodeText(Buffer.from(padded, 'base64'), charset);
      }
      const spaced = payload.replace(/_/g, ' ');
      return decodeText(fromQuotedPrintable(Buffer.from(spaced, 'latin1')), charset);
    } catch {
      return whole;
    }
  });
}

const HEADER_FIELD = /^([!-9;-~]+)[ \t]*:[ \t]?(.*)$/;

/** 头部块 → 有序数组 + 小写索引；折叠行按单个空格拼回。 */
export function parseHeaders(raw) {
  const lines = String(raw).split(/\r?\n/);
  const list = [];
  let current = null;
  for (const line of lines) {
    if (line.length === 0) continue;
    if (/^[ \t]/.test(line)) {
      if (current) current.value = `${current.value} ${line.trim()}`;
      continue;
    }
    const match = HEADER_FIELD.exec(line);
    if (!match) {
      if (current) current.value = `${current.value} ${line}`;
      continue;
    }
    current = { name: match[1].toLowerCase(), value: match[2] };
    list.push(current);
  }
  const map = {};
  for (const entry of list) {
    if (map[entry.name] === undefined) map[entry.name] = entry.value;
  }
  return { list, map };
}

/** 在引号之外分隔参数或地址，避免拆开 "Doe, Jane" 和带分号的文件名。 */
function splitFields(text, separators, { addresses = false } = {}) {
  const fields = [];
  let start = 0;
  let quoted = false;
  let comment = 0;
  let prefix = '';
  for (let i = 0; i < text.length; ++i) {
    const char = text[i];
    if ((quoted || comment) && char === '\\') i++;
    else if (comment) {
      if (char === '(') comment++;
      if (char === ')' && --comment === 0) start = i + 1;
    } else if (char === '"') quoted = !quoted;
    else if (!quoted && addresses && char === '(') {
      prefix += text.slice(start, i) + ' ';
      comment = 1;
    } else if (!quoted && separators.includes(char)) {
      fields.push(prefix + text.slice(start, i));
      prefix = '';
      start = i + 1;
    }
  }
  if (!comment) fields.push(prefix + text.slice(start));
  return fields;
}

function unquote(raw) {
  return raw.startsWith('"') && raw.endsWith('"') && raw.length > 1
    ? raw.slice(1, -1).replace(/\\(.)/g, '$1')
    : raw;
}

/** RFC 2231 允许同一个多字节字符跨段，不能逐段 decodeURIComponent。 */
function joinSegments(segments) {
  let charset = '';
  const chunks = [];
  for (let i = 0; segments.has(i); i++) {
    const { encoded, raw } = segments.get(i);
    if (!encoded) {
      chunks.push(Buffer.from(raw, charset ? 'latin1' : 'utf8'));
      continue;
    }
    const prefix = i === 0 && /^([^']*)'[^']*'/.exec(raw);
    if (prefix) charset = prefix[1];
    const bytes = raw.slice(prefix ? prefix[0].length : 0)
      .replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    chunks.push(Buffer.from(bytes, 'latin1'));
  }
  return decodeText(Buffer.concat(chunks), charset || 'utf8');
}

export function parseParameters(value) {
  const fields = splitFields(String(value ?? ''), ';');
  const type = fields.shift().trim().toLowerCase();
  const params = {};
  const continuations = new Map();
  for (const field of fields) {
    const equal = field.indexOf('=');
    if (equal < 1) continue;
    const key = field.slice(0, equal).trim().toLowerCase();
    const raw = unquote(field.slice(equal + 1).trim());
    const extended = /^([^*]+)\*(\d+)?(\*)?$/.exec(key);
    if (!extended) {
      params[key] = raw;
      continue;
    }
    const [, base, index, star] = extended;
    if (!continuations.has(base)) continuations.set(base, new Map());
    continuations.get(base).set(Number(index || 0), { raw, encoded: !index || !!star });
  }
  for (const [key, segments] of continuations) {
    if (segments.has(0)) params[key] = joinSegments(segments);
  }
  return { type, params };
}

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  hellip: '…', middot: '·', copy: '©', reg: '®', trade: '™', deg: '°', bull: '•', lsquo: '\u2018',
  rsquo: '\u2019', ldquo: '\u201C', rdquo: '\u201D',
};

export function decodeEntities(text) {
  return String(text ?? '')
    .replace(/&#x([0-9a-fA-F]+);/g, (whole, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (whole, dec) => safeCodePoint(parseInt(dec, 10)))
    .replace(/&([A-Za-z][A-Za-z0-9]*);/g, (whole, name) => NAMED_ENTITIES[name.toLowerCase()] ?? whole);
}

function safeCodePoint(code) {
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

/** 粗略但够用的 HTML → 纯文本。 */
export function htmlToText(html) {
  let text = String(html ?? '');
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');
  text = text.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/(p|div|tr|li|h[1-6]|table|blockquote)>/gi, '\n');
  text = text.replace(/<[^<>]+>/g, ' ');
  text = decodeEntities(text);
  return text
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((line) => line.replace(/\s{2,}/g, ' ').trim())
    .filter((line, index, arr) => line.length > 0 || (index > 0 && arr[index - 1].length > 0))
    .join('\n')
    .trim();
}

export function emailOf(value) {
  return parseAddressList(value)[0]?.address || '';
}

/** 先确定信封地址再解码显示名，避免显示名中的逗号、尖括号成为新的地址。 */
export function parseAddressList(value) {
  const out = [];
  for (const field of splitFields(String(value ?? ''), ',;', { addresses: true })) {
    const item = field.trim();
    const angle = item.endsWith('>') ? item.lastIndexOf('<') : -1;
    const address = (angle < 0 ? item : item.slice(angle + 1, -1)).trim();
    if (!/^[^<>\s@,;":()\x00-\x1f]+@[^<>\s@,;":()\x00-\x1f]+$/.test(address)) continue;
    const name = angle < 0 ? '' : decodeWords(unquote(item.slice(0, angle).trim()));
    out.push({ name: name.replace(/[\0\r\n]/g, ' ').trim(), address });
  }
  return out;
}

/** 只认独占一行的 MIME 分隔符，结束符缺失时仍交付最后已收到的分段。 */
function* splitBoundary(buffer, boundary, state) {
  const marker = Buffer.from('--' + boundary, 'latin1');
  let start = -1;
  let cursor = 0;
  while (cursor < buffer.length) {
    const pos = buffer.indexOf(marker, cursor);
    if (pos < 0) break;
    cursor = pos + marker.length;
    if (pos > 0 && buffer[pos - 1] !== 10) continue;
    const closed = buffer[cursor] === 45 && buffer[cursor + 1] === 45;
    if (closed) cursor += 2;
    while (buffer[cursor] === 9 || buffer[cursor] === 32) cursor++;
    if (buffer[cursor] === 13) cursor++;
    if (cursor < buffer.length && buffer[cursor] !== 10) continue;
    if (start >= 0 && pos > start) {
      const end = buffer[pos - 2] === 13 ? pos - 2 : pos - 1;
      yield buffer.subarray(start, end);
    }
    if (closed) return;
    start = ++cursor;
  }
  state.truncated = true;
  if (start >= 0 && start < buffer.length) yield buffer.subarray(start);
}

const MAX_PART_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_BYTES = 9 * 1024 * 1024;
const MAX_PARTS = 512;

function normalizeContentId(value) {
  return String(value || '').replace(/^\s*<|>\s*$/g, '').trim().toLowerCase();
}

function readPart(buffer) {
  const cut = findHeaderEnd(buffer);
  const headerText = decodeText(buffer.subarray(0, cut.headerEnd), 'utf-8');
  return { ...parseHeaders(headerText), headerText, body: buffer.subarray(cut.bodyStart) };
}

/** alternative 的子段是不同版本，mixed 的子段则可能都是正文。 */
function combineBodies(type, children) {
  if (type === 'multipart/alternative') {
    const versions = {};
    for (const child of children) {
      if (child.plain?.trim()) versions.plain = child.plain;
      if (child.html?.trim()) versions.html = child.html;
    }
    return versions;
  }
  if (children.length <= 1) return children[0];
  const plain = children.map(child => child.plain || htmlToText(child.html)).join('\n\n');
  if (!children.some(child => child.html)) return { plain };
  const html = children.map(child => {
    if (child.html) return child.html;
    const escaped = child.plain.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return '<pre>' + escaped + '</pre>';
  }).join('\n\n');
  return { plain, html };
}

function walk({ map, list, body }, depth, state) {
  const { type, params } = parseParameters(map['content-type'] || 'text/plain');
  const disposition = parseParameters(map['content-disposition'] || 'inline');
  const attached = disposition.type === 'attachment';
  if (type.startsWith('multipart/') && params.boundary && !attached) {
    const children = [];
    for (const piece of splitBoundary(body, params.boundary, state)) {
      if (depth >= 8 || ++state.count > MAX_PARTS) {
        state.truncated = true;
        break;
      }
      const child = walk(readPart(piece), depth + 1, state);
      if (child?.plain || child?.html) children.push(child);
    }
    return combineBodies(type, children);
  }

  const bytes = decodeTransfer(body, map['content-transfer-encoding']);
  const charset = params.charset || map.charset || 'utf-8';
  const filename = decodeWords(disposition.params.filename || params.name || params.filename || '');
  const contentId = normalizeContentId(map['content-id']);
  const image = type.startsWith('image/');
  const isBody = !attached && !filename && (type === 'text/plain' || type === 'text/html');
  if (isBody && bytes.length > MAX_PART_BYTES) state.truncated = true;
  const part = {
    headers: map, headerList: list, type, charset, filename, contentId, image,
    size: bytes.length,
    attachment: !isBody,
    inline: disposition.type === 'inline',
    imageData: '',
    text: isBody ? decodeText(bytes.subarray(0, MAX_PART_BYTES), charset) : '',
  };
  state.parts.push(part);
  if (isBody) return type === 'text/plain' ? { plain: part.text } : { html: part.text };
  state.downloads?.set(part, bytes);
  // 等到收集完 HTML 的 cid 引用，再决定是否为图片分配 data URL。
  const ext = /\.(png|jpe?g|gif|webp|bmp|avif)$/i.exec(filename)?.[1];
  const mime = type === 'application/octet-stream' && ext ? 'image/' + ext.toLowerCase() : type;
  if (bytes.length && bytes.length <= MAX_IMAGE_BYTES &&
      /^image\/(png|jpeg|jpg|pjpeg|gif|webp|bmp|avif|x-icon|vnd\.microsoft\.icon)$/i.test(mime)) {
    state.images.set(part, { bytes, mime: mime.replace(/\/(jpg|pjpeg)$/, '/jpeg') });
  }
}

/** 去掉危险协议，保留 cid / data / http(s) 图片引用，供前端换图。 */
function sanitizeHtmlForDisplay(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/\s(on[a-z]+|srcdoc)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '');
}

/** 图片即使带有 Content-ID，也可能只是附件，优先检查正文引用。 */
function publicPartImages(images, html) {
  const referenced = new Set();
  for (const match of html.matchAll(/\bcid:([^"'\s<>)]+)/gi)) {
    let id = match[1];
    try { id = decodeURIComponent(id); } catch { /* 原样匹配 */ }
    referenced.add(normalizeContentId(id));
  }
  const found = [];
  let remaining = MAX_IMAGE_BYTES;
  let count = 0;
  for (const [part, { bytes, mime }] of images) {
    const { contentId, filename, type, size } = part;
    const used = contentId && referenced.has(contentId);
    if (size > remaining || count >= 40) continue;
    count++;
    remaining -= size;
    part.imageData = 'data:' + mime + ';base64,' + bytes.toString('base64');
    if (!used && (!part.inline || (!part.headers['content-disposition'] && filename))) continue;
    part.attachment = false;
    found.push({
      contentId, filename, type, size, mime, location: part.headers['content-location'],
      dataUrl: part.imageData,
      isolated: !used,
    });
  }
  return found;
}

/** 找到头部块结束与正文起点，容忍裸 LF 与 CRLF 两种换行。 */
function findHeaderEnd(buffer) {
  if (buffer[0] === 10) return { headerEnd: 0, bodyStart: 1 };
  if (buffer[0] === 13 && buffer[1] === 10) return { headerEnd: 0, bodyStart: 2 };
  let headerEnd = -1;
  let bodyStart = -1;
  const crlf = buffer.indexOf(Buffer.from('\r\n\r\n', 'latin1'));
  const lf = buffer.indexOf(Buffer.from('\n\n', 'latin1'));
  if (crlf >= 0 && (lf < 0 || crlf <= lf)) {
    headerEnd = crlf;
    bodyStart = crlf + 4;
  } else if (lf >= 0) {
    headerEnd = lf;
    bodyStart = lf + 2;
  } else {
    headerEnd = buffer.length;
    bodyStart = buffer.length;
  }
  return { headerEnd, bodyStart };
}

/**
 * 一封完整邮件源码 → 可直接展示的结构。
 * @param {Buffer|string} source - `UID FETCH BODY[]` 拿回来的原文。
 */
export function parseMessage(source, { attachmentIndex } = {}) {
  const buffer = Buffer.isBuffer(source) ? source : Buffer.from(String(source), 'utf8');
  const root = readPart(buffer);
  const { map, list, headerText } = root;
  const parts = [];
  const downloads = Number.isSafeInteger(attachmentIndex) && attachmentIndex >= 0 ? new Map() : null;
  const state = { parts, images: new Map(), downloads, count: 0, truncated: false };
  const { plain = '', html = '' } = walk(root, 0, state) || {};
  const body = plain.trim() ? plain.replace(/\r\n/g, '\n').trim() : htmlToText(html);
  const inlineImages = publicPartImages(state.images, html);
  // 内嵌图片归类完成后再按界面显示的附件顺序取文件。
  const attachments = parts.filter(part => part.attachment);
  const displayHtml = sanitizeHtmlForDisplay(html);
  const signature = decodeWords(map.signature || map.public_key_info || '');

  return {
    headers: map,
    headerList: list,
    headerText,
    from: parseAddressList(map.from)[0] || { name: '', address: '' },
    to: parseAddressList(map.to),
    cc: parseAddressList(map.cc),
    replyTo: parseAddressList(map['reply-to']),
    subject: decodeWords(map.subject || '(无主题)'),
    date: map.date || '',
    messageId: (map['message-id'] || '').trim(),
    inReplyTo: (map['in-reply-to'] || '').trim(),
    references: (map.references || '').trim(),
    priority: map['x-priority'] || '',
    unseenSignature: signature,
    parts,
    imageParts: inlineImages,
    html: displayHtml,
    ...(downloads ? { attachmentBytes: downloads.get(attachments[attachmentIndex]) } : {}),
    attachments: attachments.map((part) => ({
        filename: part.filename || '(未命名)', type: part.type, size: part.size,
        ...(part.imageData ? { dataUrl: part.imageData, contentId: part.contentId, location: part.headers['content-location'] } : {}),
      })),
    inlineImages,
    body,
    bodyTruncated: state.truncated,
    size: buffer.length,
  };
}

/** 可选的引用裁剪，阅读原信时不调用。 */
export function trimQuotes(text) {
  const lines = String(text ?? '').split('\n');
  const first = lines.findIndex((line) => /^\s*>/.test(line));
  if (first <= 0) return String(text ?? '').trim();
  const head = lines.slice(0, first).join('\n').trim();
  if (head.length < 40) return String(text ?? '').trim();
  return head;
}

/** 组装一封可发送的纯文本邮件（UTF-8 base64，长行自动折）。 */
export function buildMessage({ from, to, cc, subject, body, inReplyTo, references, extraHeaders }) {
  const date = new Date().toUTCString();
  const encodedSubject = encodeHeaderWord(subject, { fold: true });
  const lines = [
    `From: ${from}`,
    `To: ${to}`,
    cc ? `Cc: ${cc}` : '',
    `Subject: ${encodedSubject}`,
    `Date: ${date}`,
    `Message-ID: <${randomId()}@dsh.local>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    'X-Mailer: DSH Mailbox Plugin',
    inReplyTo ? `In-Reply-To: ${inReplyTo}` : '',
    references ? `References: ${[references, inReplyTo].filter(Boolean).join(' ')}` : '',
  ];
  for (const [key, value] of Object.entries(extraHeaders || {})) lines.push(`${key}: ${value}`);
  const payload = base64Fold(Buffer.from(`${body}\r\n`, 'utf8').toString('base64'));
  return `${lines.filter(Boolean).join('\r\n')}\r\n\r\n${payload}\r\n`;
}

function randomId() {
  let out = '';
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 24; i += 1) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

function base64Fold(text) {
  const lines = [];
  for (let i = 0; i < text.length; i += 76) lines.push(text.slice(i, i + 76));
  return lines.join('\r\n');
}

/** RFC 2047 B 编码，按 Unicode 码点分段；只在构造最终邮件头时折行。 */
export function encodeHeaderWord(value, { fold = false } = {}) {
  const text = String(value ?? '');
  if (/^[\x20-\x7E]*$/.test(text) && (!fold || text.length <= 69)) return text;
  const chunkBytes = 42;
  const chunks = [];
  let current = Buffer.alloc(0);
  for (const char of text) {
    const bytes = Buffer.from(char, 'utf8');
    if (current.length + bytes.length > chunkBytes && current.length > 0) {
      chunks.push(current);
      current = Buffer.alloc(0);
    }
    current = Buffer.concat([current, bytes]);
  }
  if (current.length > 0) chunks.push(current);
  return chunks
    .map((chunk) => `=?utf-8?B?${chunk.toString('base64')}?=`)
    .join(fold ? '\r\n ' : ' ');
}
