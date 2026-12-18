import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import type { OrcaWorkerApi } from 'orca/worker'
import { ids, speaker } from './protocol.ts'
import { restore, topicMessages, type Room } from './meeting.ts'
import { decisionSections, perspectives, planResult, title } from './brief.ts'
import { meetingState, states } from './outcomes.ts'
import { local } from './chair.ts'

// Only display data crosses into the paired browser, never the worker bridge.
export function mobileView(room:Room) {
  const result = planResult(room)
  const topic = topicMessages(room.messages)
  const index = (m:Room['messages'][number])=>room.messages.indexOf(m)
  return {
    title:title(room), status:states[meetingState(room)], notes:room.notes,
    messages:room.messages.map((m,i)=>({
      name:speaker(m), role:m.by==='chair'?'chair':m.by==='you'?'host':'advisor',
      text:m.text, at:m.at, pinned:room.pins.includes(i),
      label:m.error?'Unavailable':m.by==='chair'?'Chair':m.phase==='opening'?'Independent view':
        m.phase==='challenge'?'Challenge':m.summary?'Summary':''
    })),
    question:topic[0]?.text,
    decision:result ? {name:speaker(result), earlier:topic.at(-1)!==result, sections:decisionSections(result.text)} : null,
    perspectives:perspectives(room).map(index),
    challenges:topic.filter(m=>m.phase==='challenge' && !m.error).map(index)
  }
}

// Orca Mobile streams the paired desktop's browser tab. Never listen on the LAN.
// One fragment ticket admits one read-only stream. It is never sent to the panel.
export async function openViewer(initial:Room, ended:()=>void, lifetime=2*60*60*1000) {
  if (!initial.messages.length) throw Error('Empty meeting')
  const html = readFileSync(new URL('./mobile.html',import.meta.url),'utf8')
  const nonce = randomBytes(18).toString('base64')
  let ticket = randomBytes(32).toString('hex')
  let snapshot = JSON.stringify(mobileView(initial))+'\n'
  let viewer:ServerResponse|undefined
  let closed = false
  let host = ''
  const server = createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Content-Security-Policy',`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`)
    if (closed || req.method!=='GET' || req.headers.host!==host ||
        (req.headers.origin && req.headers.origin!=='http://'+host)) {
      res.writeHead(403).end()
      return
    }
    if (req.url==='/') {
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html.replaceAll('__NONCE__',nonce))
      return
    }
    if (req.url!=='/live' || !ticket || req.headers.authorization!=='Bearer '+ticket) {
      res.writeHead(404).end()
      return
    }
    ticket = ''
    clearTimeout(unclaimed)
    viewer = res
    res.once('close',stop)
    res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8'})
    res.write(snapshot)
  })
  await new Promise<void>((resolve,reject)=>{
    server.once('error',reject)
    server.listen(0,'127.0.0.1',resolve)
  })
  const address = server.address()
  if (!address || typeof address==='string') { server.close(); throw Error() }
  host = '127.0.0.1:'+address.port
  const expiry = setTimeout(stop,lifetime)
  const unclaimed = setTimeout(stop,90_000)
  const heartbeat = setInterval(()=>viewer?.write('\n'),15000)
  function stop() {
    if (closed) return
    closed = true
    ticket = snapshot = ''
    clearTimeout(unclaimed)
    clearTimeout(expiry)
    clearInterval(heartbeat)
    viewer?.end()
    server.close()
    server.closeAllConnections()
    ended()
  }
  const first = initial.messages[0]
  return {
    url:'http://'+host+'/#'+ticket,
    stop,
    update(room:Room) {
      if (closed) return
      const next = room.messages[0]
      if (!next || next.at!==first.at || next.text!==first.text || next.by!==first.by) return stop()
      const data = JSON.stringify(mobileView(room))+'\n'
      if (data===snapshot) return
      snapshot = data
      if (viewer && viewer.writableLength>2_000_000) return stop()
      viewer?.write(snapshot)
    }
  }
}

export function mobileController(orca:OrcaWorkerApi, launch=local) {
  let current:Awaited<ReturnType<typeof openViewer>>|undefined
  let opening = false
  const load = async()=>restore(await orca.storage.get('meeting-v1'),[...ids])
  let revision = 0
  const subscription = orca.storage.onDidChange(({key})=>{
    if (key!=='meeting-v1' || !current) return
    const id = ++revision
    const target = current
    load().then(room=>{ if (id===revision) target.update(room) }).catch(target.stop)
  })
  orca.panels.handle('room.mobile',async (input,{signal})=>{
    if (input?.action==='stop') current?.stop()
    if (input?.action!=='open') return {active:!!current}
    if (opening || current) return {active:!!current}
    opening = true
    try {
      const initial = await load()
      if (!initial.messages.length || initial.messages[0].at!==input.firstAt) {
        return {active:false,error:'Save a message in this meeting before opening mobile view.'}
      }
      const viewer = await openViewer(initial,()=>{
        current = undefined
        orca.panels.post('room.mobileEnded')
      })
      current = viewer
      const id = ++revision
      const latest = await load()
      if (id===revision) viewer.update(latest)
      signal.throwIfAborted()
      if (current) await launch(['tab','create','--worktree','active','--url',viewer.url,'--focus'],signal)
      return {active:!!current}
    } catch {
      current?.stop()
      return {active:false,error:'Could not open the mobile tab. Select a local Orca workspace and try again.'}
    } finally { opening = false }
  })
  return ()=>{ subscription.dispose(); current?.stop() }
}
