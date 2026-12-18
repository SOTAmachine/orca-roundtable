import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import type { OrcaWorkerApi } from 'orca/worker'
import { ids, needsFull, speaker, type Agent } from './protocol.ts'
import { capacity, restore, topicMessages, type Room } from './meeting.ts'
import { mentionOptions } from './mentions.ts'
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

type Participation = {chair?:string;viaOpenCode?:Agent[];send:(text:string)=>Promise<boolean>}

function composer(room:Room, options:Participation) {
  const people = room.people.filter(id=>!needsFull(id,room.models[id]) && !options.viaOpenCode?.includes(id))
  const mentions = mentionOptions('@',1,1,people,room.models,2000,options.chair)
    .map(({name,insert})=>({name,insert}))
  const blocked = meetingState(room)==='archived' ? 'Reopen this meeting on desktop to reply.'
    : room.messages.length+2>capacity ? 'Meeting full. Start a new meeting on desktop.' : ''
  return {mentions,blocked,web:room.web}
}

// Orca streams the desktop browser. The one-use URL admits one stream. Only
// that response can grant a separate, in-memory permission to send text.
export async function openViewer(initial:Room, ended:()=>void, lifetime=2*60*60*1000, participation?:Participation) {
  if (!initial.messages.length) throw Error('Empty meeting')
  const html = readFileSync(new URL('./mobile.html',import.meta.url),'utf8')
  const nonce = randomBytes(18).toString('base64')
  let ticket = randomBytes(32).toString('hex')
  const grant = participation ? randomBytes(32).toString('hex') : ''
  let sequence = 0
  let sending = false
  let blocked = false
  function serialize(room:Room) {
    const editor = participation && composer(room,participation)
    blocked = !!editor?.blocked
    return JSON.stringify({...mobileView(room),editor})+'\n'
  }
  let snapshot = serialize(initial)
  let viewer:ServerResponse|undefined
  let closed = false
  let host = ''
  const server = createServer(async (req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Content-Security-Policy',`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`)
    if (closed || req.headers.host!==host ||
        (req.headers.origin && req.headers.origin!=='http://'+host)) {
      res.writeHead(403).end()
      return
    }
    if (req.method==='POST' && req.url==='/message') {
      if (!participation || !viewer || req.headers.origin!=='http://'+host ||
          req.headers.authorization!=='Bearer '+grant || req.headers['content-type']!=='text/plain;charset=UTF-8') {
        res.writeHead(403).end()
        return
      }
      const next = Number(req.headers['x-roundtable-sequence'])
      if (blocked || sending || !Number.isSafeInteger(next) || next<=sequence) {
        res.writeHead(409).end()
        return
      }
      const size = Number(req.headers['content-length'])
      if (!Number.isInteger(size) || size<1 || size>8000) {
        res.writeHead(400).end()
        return
      }
      sequence = next
      sending = true
      try {
        let body = ''
        req.setEncoding('utf8')
        for await (const chunk of req) body+=chunk
        const text = body.trim()
        if (!text || body.length>2000 || body.includes('\0')) { res.writeHead(400).end(); return }
        if (closed || blocked || viewer.destroyed || res.destroyed) { res.writeHead(409).end(); return }
        res.writeHead(await participation.send(text) ? 204 : 409).end()
      } catch { res.writeHead(503).end() }
      finally { sending = false }
      return
    }
    if (req.method!=='GET') { res.writeHead(403).end(); return }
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
    if (grant) res.setHeader('X-Roundtable-Send',grant)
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
    participate:!!participation,
    url:'http://'+host+'/#'+ticket,
    stop,
    update(room:Room) {
      if (closed) return
      const next = room.messages[0]
      if (!next || next.at!==first.at || next.text!==first.text || next.by!==first.by) return stop()
      const data = serialize(room)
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
  // Only the originating panel can claim a message, once, while the tab
  // is live. A delayed notification cannot start a later discussion.
  type Owner = {id:string;contributionId:string}
  let pending:{id:string;owner:Owner;firstAt:number;text:string;expires:number;claimed:boolean;finish:(ok:boolean)=>void}|undefined
  function owns(owner:Owner,panel:Owner) {
    return panel.id===owner.id && panel.contributionId===owner.contributionId
  }
  function deliver(owner:Owner,firstAt:number,text:string) {
    return new Promise<boolean>(resolve=>{
      if (pending || !current?.participate) return resolve(false)
      const id = randomBytes(16).toString('hex')
      const finish = (ok:boolean)=>{
        clearTimeout(timer)
        pending = undefined
        resolve(ok)
      }
      const timer = setTimeout(()=>finish(false),8000)
      pending = {id,owner,firstAt,text,expires:Date.now()+8000,claimed:false,finish}
      orca.panels.post('room.mobileMessage',{id},{panel:owner.id})
    })
  }
  orca.panels.handle('room.mobileClaim',({id},{panel})=>{
    if (!pending || pending.id!==id || !owns(pending.owner,panel) || pending.claimed || Date.now()>=pending.expires) return null
    pending.claimed = true
    const {text,firstAt,expires} = pending
    return {text,firstAt,expires}
  })
  orca.panels.handle('room.mobileAck',({id,accepted},{panel})=>{
    if (!pending?.claimed || pending.id!==id || !owns(pending.owner,panel)) return false
    pending.finish(accepted===true)
    return true
  })
  const load = async()=>restore(await orca.storage.get('meeting-v1'),[...ids])
  let revision = 0
  const subscription = orca.storage.onDidChange(({key})=>{
    if (key!=='meeting-v1' || !current) return
    const id = ++revision
    const target = current
    load().then(room=>{ if (id===revision) target.update(room) }).catch(target.stop)
  })
  const status = ()=>current ? {active:true,participate:current.participate} : {active:false}
  orca.panels.handle('room.mobile',async (input,{signal,panel})=>{
    if (input?.action==='stop') current?.stop()
    if (input?.action!=='open' || opening || current) return status()
    opening = true
    try {
      const initial = await load()
      if (!initial.messages.length || initial.messages[0].at!==input.firstAt) {
        return {active:false,error:'Save a message in this meeting before opening mobile view.'}
      }
      const firstAt = initial.messages[0].at
      if (input.participate && firstAt===undefined) return {active:false,error:'Start a new meeting to allow replies.'}
      const viewer = await openViewer(initial,()=>{
        pending?.finish(false)
        current = undefined
        orca.panels.post('room.mobileEnded')
      },undefined,input.participate===true && firstAt!==undefined ? {
        chair:input.chair,viaOpenCode:input.viaOpenCode,
        send:text=>deliver(panel,firstAt,text)
      } : undefined)
      current = viewer
      const id = ++revision
      const latest = await load()
      if (id===revision) viewer.update(latest)
      signal.throwIfAborted()
      if (current) await launch(['tab','create','--worktree','active','--url',viewer.url,'--focus'],signal)
      return status()
    } catch {
      current?.stop()
      return {active:false,error:'Could not open the mobile tab. Select a local Orca workspace and try again.'}
    } finally { opening = false }
  })
  return ()=>{ subscription.dispose(); current?.stop() }
}
