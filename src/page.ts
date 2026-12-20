import { resolve4 } from 'node:dns/promises'
import { get } from 'node:https'
import { BlockList, isIP } from 'node:net'
import type { Page } from './protocol.ts'

// Direct public HTTPS only. Check each hop and pin its validated address to the TLS connection.
const reserved = new BlockList()
for (const [ip, bits] of [
  ['0.0.0.0',8], ['10.0.0.0',8], ['100.64.0.0',10], ['127.0.0.0',8],
  ['169.254.0.0',16], ['172.16.0.0',12], ['192.0.0.0',24], ['192.0.2.0',24],
  ['192.88.99.0',24], ['192.168.0.0',16], ['198.18.0.0',15], ['198.51.100.0',24],
  ['203.0.113.0',24], ['224.0.0.0',3]
] as const) reserved.addSubnet(ip,bits)

export function publicAddress(ip: string) {
  return isIP(ip) === 4 && !reserved.check(ip)
}

export function allowedPage(url: URL) {
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    url.href.length <= 2048 && /\.[a-z]{2,}$/i.test(url.hostname) && !/\.(local|internal|localhost|lan|home)$/i.test(url.hostname)
}

export function extractText(source: string) {
  const entities: Record<string,string> = { amp:'&', quot:'"', apos:"'", lt:'<', gt:'>', nbsp:' ' }
  return source.replace(/<!--[\s\S]*?(?:-->|$)/g,' ')
    .replace(/<(script|style|svg|template|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<[^>]*(?:>|$)/g,' ')
    .replace(/&(amp|quot|apos|lt|gt|nbsp|#\d{1,7}|#x[\da-f]{1,6});/gi, (match, code: string) => {
      const id = code.toLowerCase()
      if (entities[id]) return entities[id]
      const n = id.startsWith('#x') ? parseInt(id.slice(2),16) : Number(id.slice(1))
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match
    })
    .replace(/[\s\u0000-\u001f]+/g,' ').trim().slice(0,4500)
}

export async function publicGet(url: URL, signal: AbortSignal, accept: string) {
  if (!allowedPage(url)) throw Error()
  signal.throwIfAborted()
  const ip = (await resolve4(url.hostname)).find(publicAddress)
  if (!ip) throw Error()
  signal.throwIfAborted()
  return new Promise<import('node:http').IncomingMessage>((resolve,reject) => {
    get(url, { signal, agent:false, family:4, lookup: (_host,_options,done) => done(null,ip,4),
      headers: { Accept:accept, 'User-Agent':'AriadnesWake/1.0 (public page reader)' } }, resolve)
      .on('error', reject)
  })
}

async function read(url: URL, signal: AbortSignal, redirects = 0): Promise<Page> {
  if (redirects > 3) throw Error()
  const res = await publicGet(url,signal,'text/html,text/plain')
  const code = res.statusCode ?? 0
  if (code >= 300 && code < 400 && res.headers.location) {
    res.destroy()
    return read(new URL(res.headers.location,url),signal,redirects+1)
  }
  const mime = res.headers['content-type'] ?? ''
  if (code !== 200 || !/^text\/(html|plain)\b/i.test(mime)) { res.destroy(); throw Error() }
  const chunks: Buffer[] = []
  let total = 0
  const cap = 1024 * 1024
  for await (const bytes of res) {
    chunks.push(bytes.subarray(0,cap-total))
    total += bytes.length
    if (total >= cap) break
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  const text = /^text\/html/i.test(mime) ? extractText(raw) : raw.trim().slice(0,4500)
  if (!text) throw Error()
  return { url: url.href, text }
}

export async function readPage(input: string, signal: AbortSignal): Promise<Page | null> {
  try {
    if (typeof input !== 'string' || input.length > 2048) return null
    return await read(new URL(input), AbortSignal.any([signal,AbortSignal.timeout(9500)]))
  } catch {
    return null
  }
}
