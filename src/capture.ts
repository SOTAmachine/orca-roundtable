import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { allowedPage, publicGet } from './page.ts'
import type { Page } from './protocol.ts'

export type Images = [string, string] // Desktop and phone JPEGs in base64.
type Capture = { page: Page; images: Images }
type Command = (method: string, params?: object, sessionId?: string) => Promise<any>

function browserPath() {
  const choices = [
    '/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/microsoft-edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ]
  if (process.platform === 'win32') {
    for (const root of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA,
      'C:/Program Files (x86)', 'C:/Program Files']) {
      if (root) choices.push(join(root,'Microsoft/Edge/Application/msedge.exe'), join(root,'Google/Chrome/Application/chrome.exe'))
    }
  }
  return choices.find(existsSync)
}

// The browser has no direct network route. Serve only bounded public GETs through
// the same address checks as the text reader. Never forward browser credentials.
function resources(signal: AbortSignal) {
  let remaining = 32 * 1024 * 1024
  let requests = 0
  const cache = new Map<string, Promise<object>>()
  async function fetchResource(url: URL, document: boolean) {
    if (++requests > 100 || remaining <= 0) throw Error()
    const res = await publicGet(url, signal, document ? 'text/html' : '*/*')
    const responseCode = res.statusCode ?? 0
    const responseHeaders = ['content-type','content-encoding','content-security-policy','access-control-allow-origin',
      'cross-origin-resource-policy','location'].flatMap(name => {
        const value = res.headers[name]
        return typeof value === 'string' ? [{ name, value }] : []
      })
    const type = res.headers['content-type'] ?? ''
    if (responseCode >= 300 && responseCode < 400 && res.headers.location) {
      res.destroy()
      if (!allowedPage(new URL(res.headers.location, url))) throw Error()
      return { responseCode, responseHeaders }
    }
    if (responseCode !== 200 || (document && !/^text\/html\b/i.test(type))) {
      res.destroy()
      throw Error()
    }
    const chunks: Buffer[] = []
    let size = 0
    for await (const bytes of res) {
      size += bytes.length
      remaining -= bytes.length
      if (remaining < 0 || size > 12 * 1024 * 1024) throw Error()
      chunks.push(bytes)
    }
    return { responseCode, responseHeaders, body: Buffer.concat(chunks).toString('base64') }
  }
  return async (event: any, send: Command) => {
    const { requestId, request, resourceType, frameId } = event
    try {
      const url = new URL(request.url)
      if (request.method !== 'GET' || !allowedPage(url) || !frameId ||
          !['Document','Stylesheet','Image','Font','Script','XHR','Fetch','Manifest'].includes(resourceType)) throw Error()
      const key = resourceType + url.href
      if (!cache.has(key)) cache.set(key,fetchResource(url,resourceType === 'Document'))
      const resource = await cache.get(key)
      await send('Fetch.fulfillRequest', { requestId, ...resource })
    } catch {
      await send('Fetch.failRequest', { requestId, errorReason:'BlockedByClient' }).catch(() => {})
    }
  }
}

// Each review gets a new, unsigned-in profile and a private pipe, never a debugging port.
export async function captureSite(input: string, parent: AbortSignal, log: (message:string) => void = () => {}): Promise<Capture | null> {
  const file = browserPath()
  if (!file) { log('No compatible browser found'); return null }
  if (parent.aborted || !URL.canParse(input) || !allowedPage(new URL(input))) return null
  let stage = 'launch'
  const profile = mkdtempSync(join(tmpdir(),'roundtable-web-'))
  const done = new AbortController()
  const signal = AbortSignal.any([parent, done.signal, AbortSignal.timeout(21000)])
  const child = spawn(file, [
    '--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-sync','--disable-extensions','--disable-quic','--disable-component-update',
    '--proxy-server=http://offline.invalid:9','--proxy-bypass-list=<-loopback>',
    '--host-resolver-rules=MAP * ~NOTFOUND','--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--user-data-dir=' + profile, '--remote-debugging-pipe','about:blank'
  ], { windowsHide:true, stdio:['ignore','ignore','ignore','pipe','pipe'] })
  const closed = new Promise<void>(resolve => child.once('close', () => { done.abort(); resolve() }))
  const inputPipe = child.stdio[3] as import('node:stream').Writable
  const output = child.stdio[4] as import('node:stream').Readable
  for (const stream of [child,inputPipe,output]) stream.on('error', () => done.abort())
  const pending = new Map<number, { resolve: (value: any) => void; reject: () => void }>()
  signal.addEventListener('abort', () => {
    for (const call of pending.values()) call.reject()
    pending.clear()
  }, { once:true })
  let next = 0
  const command: Command = (method, params = {}, sessionId) => new Promise((resolve,reject) => {
    if (!method.startsWith('Fetch.')) stage = method
    signal.throwIfAborted()
    const id = ++next
    pending.set(id,{ resolve, reject })
    inputPipe.write(JSON.stringify({ id, method, params, sessionId }) + '\0')
  })
  const serve = resources(signal)
  let buffer = ''
  let session = ''
  let loaded = false
  const send: Command = (method, params) => command(method,params,session)
  output.setEncoding('utf8').on('data', (part: string) => {
    buffer += part
    if (buffer.length > 8_000_000) { done.abort(); return }
    let end
    while ((end = buffer.indexOf('\0')) >= 0) {
      const line = buffer.slice(0,end)
      buffer = buffer.slice(end+1)
      let event
      try { event = JSON.parse(line) } catch { done.abort(); return }
      if (event.id) {
        const call = pending.get(event.id)
        pending.delete(event.id)
        if (event.error) call?.reject()
        else call?.resolve(event.result)
      } else if (event.sessionId === session) {
        if (event.method === 'Fetch.requestPaused') void serve(event.params, send)
        if (event.method === 'Page.loadEventFired') loaded = true
        if (event.method === 'Page.javascriptDialogOpening') void send('Page.handleJavaScriptDialog',{ accept:false }).catch(() => {})
      }
    }
  })
  try {
    const { targetId } = await command('Target.createTarget',{ url:'about:blank' })
    session = (await command('Target.attachToTarget',{ targetId,flatten:true })).sessionId
    await command('Browser.setDownloadBehavior',{ behavior:'deny' })
    await send('Page.enable')
    await send('Fetch.enable',{ patterns:[{urlPattern:'*'}] })
    await send('Emulation.setDeviceMetricsOverride',{ width:1366,height:900,deviceScaleFactor:1,mobile:false })
    const nav = await send('Page.navigate',{ url:input })
    if (nav.errorText) { log('Public page navigation failed'); return null }
    for (let i=0; !loaded && i<45; i++) await wait(100,undefined,{signal})
    const screenshot = async () => {
      await wait(1100,undefined,{ signal })
      const {data} = await send('Page.captureScreenshot',{format:'jpeg', quality:83, fromSurface:true})
      if (!data?.startsWith('/9j/') || data.length > 2500000) throw Error()
      return data as string
    }
    const desktop = await screenshot()
    const page = (await send('Runtime.evaluate',{ expression:'({url:location.href,text:(document.body?.innerText || "").slice(0,4500)})',
      returnByValue:true,timeout:1000 })).result?.value
    if (!page || !allowedPage(new URL(page.url)) || typeof page.text !== 'string') return null
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1.5,mobile:true})
    const mobile = await screenshot()
    return { page:{url:page.url,text:page.text}, images:[desktop,mobile] }
  } catch {
    if (!parent.aborted) log('Browser capture failed during ' + stage)
    return null
  } finally {
    if (inputPipe.writable) inputPipe.write(JSON.stringify({id:++next,method:'Browser.close'}) + '\0')
    done.abort()
    const timer = setTimeout(() => child.kill(),1300)
    await closed
    clearTimeout(timer)
    await rm(profile,{ recursive:true,force:true,maxRetries:3 }).catch(() => {})
  }
}
