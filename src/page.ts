import { resolve4 } from 'node:dns/promises'
import { get } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { publicURL,sourceAddress } from './outgoing.ts'
import {blocksOf,documentRead,type DocumentRead} from './document.ts'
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
  // Revalidate redirects and subresources at the same boundary as a host link.
  return !!publicURL(url.href)
}

export function extractText(source: string) {
  return blocksOf(source,false).filter(b=>!b.quoted && !b.excluded).map(b=>b.text).join(' ').slice(0,4500)
}

export async function publicGet(url: URL, signal: AbortSignal, accept: string, citation=false) {
  if (citation?!sourceAddress(url.href):!allowedPage(url)) throw Error()
  url=new URL(url.href)
  url.search=''
  url.hash=''
  signal.throwIfAborted()
  const ip = (await resolve4(url.hostname)).find(publicAddress)
  if (!ip) throw Error()
  signal.throwIfAborted()
  return new Promise<import('node:http').IncomingMessage>((resolve,reject) => {
    get(url, { signal, agent:false, family:4, lookup: (_host,_options,done) => done(null,ip,4),
      headers: { Accept:accept, 'User-Agent':'Nexus/1.0 (public page reader)' } }, resolve)
      .on('error', reject)
  })
}

async function read(url: URL, signal: AbortSignal, deadline:number, citation:boolean, redirects = 0): Promise<DocumentRead> {
  // A text-only HTTP read cannot select a client-side route.
  if (redirects > 3 || url.hash.startsWith('#/')) throw Error()
  const res = await publicGet(url,signal,'text/html,text/plain',citation)
  const code = res.statusCode ?? 0
  if (code >= 300 && code < 400 && res.headers.location) {
    res.destroy()
    return read(new URL(res.headers.location,url),signal,deadline,citation,redirects+1)
  }
  const mime = res.headers['content-type'] ?? ''
  if (code !== 200 || !/^text\/(html|plain|markdown)\b/i.test(mime)) { res.destroy(); throw Error() }
  const chunks: Buffer[] = []
  let total = 0
  const cap = 5 * 1024 * 1024
  for await (const bytes of res) {
    total += bytes.length
    if(total>cap){res.destroy();throw Error()}
    chunks.push(bytes)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  url.search=''
  url.hash=''
  if(/charset\s*=\s*["']?(?!utf-8\b|us-ascii\b)[a-z0-9-]/i.test(mime))throw Error()
  signal.throwIfAborted()
  const result=documentRead(url.href,raw,/^text\/markdown/i.test(mime) || /^text\/plain/i.test(mime) && url.pathname.endsWith('.md')?'markdown':/^text\/html/i.test(mime),deadline)
  if (!result) throw Error()
  return result
}

export async function readPage(input:string,signal:AbortSignal):Promise<Page|null>{
  const doc=await readDocument(input,signal)
  return doc?{url:doc.url,text:doc.blocks.filter(b=>!b.excluded).map(b=>b.quoted?'[Quoted] '+b.text:b.text).join('\n').slice(0,4500)}:null
}
export async function readDocument(input: string, signal: AbortSignal,citation=false): Promise<DocumentRead | null> {
  try {
    if (typeof input !== 'string' || input.length > 2048) return null
    const deadline=performance.now()+9500
    const stop=AbortSignal.any([signal,AbortSignal.timeout(9500)])
    stop.throwIfAborted()
    // DNS resolution itself has no AbortSignal. Stop waiting for it too.
    return await Promise.race([read(new URL(input),stop,deadline,citation),
      new Promise<null>(resolve=>stop.addEventListener('abort',()=>resolve(null),{once:true}))])
  } catch {
    return null
  }
}
