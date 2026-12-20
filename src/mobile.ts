import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import type { OrcaWorkerApi } from 'orca/worker'
import { ids, chatIdentity, needsFull, speaker, phoneControls, type Agent, type PhoneStart, type Roster, type PhoneControl, type PhoneActivity, type PhoneIssue, type PhoneLineup } from './protocol.ts'
import { capacity, restore, topicLayout, topicMessages, retryTargets, debateRecovery, type Room } from './meeting.ts'
import { mentionOptions, mentions } from './mentions.ts'
import { isCurrentBrief, planSections, perspectives, planResult, title, splitLinks } from './brief.ts'
import { meetingState, states } from './outcomes.ts'
import { local } from './chair.ts'
import { openPanel } from './launcher.ts'
import { defaultFocus, focusLayout } from './focus.ts'
import { parseStart, phoneLauncher, offeredModels, type PhoneCatalog, type Options } from './phone.ts'

// Only display data crosses into the paired browser, never the worker bridge.
export function mobileView(room:Room,chair?:string) {
  const result = planResult(room)
  const layout=topicLayout(room.messages)
  const topic = room.messages.slice(layout.at(-1)?.start ?? 0)
  const chairName=chair ?? [...room.messages].reverse().find(m=>m.by==='chair')?.chairName
  const index = (m:Room['messages'][number])=>room.messages.indexOf(m)
  return {
    title:title(room), status:states[meetingState(room)], notes:room.notes,
    requests:room.usage?.reduce((sum,row)=>sum+row.requests,0)??0,
    messages:room.messages.map((m,i)=>({
      name:speaker(m), role:m.by==='chair'?'chair':m.by==='you'?'host':'advisor',
      handles:mentions(m.text,chairName).map(h=>m.text.slice(h.start,h.end)).sort((a,b)=>b.length-a.length),
      icon:chatIdentity(m.by,m.model),searched:!!m.searched,visual:!!m.visual,newTopic:layout[i].newTopic,
      replyTo:layout[i].replyTo,
      ...focusLayout(m,room.focus), at:m.at, pinned:room.pins.includes(i),
      label:m.error?'Unavailable':m.by==='chair'?(m.earlierReview?'Earlier review':'Chair'):m.phase==='opening'?'Independent view':
        m.phase==='challenge'?'Challenge':m.summary?'Summary':''
    })),
    links:[...new Set(topic.filter(m=>!m.error).flatMap(m=>splitLinks(m.text).flatMap(p=>p.url?[p.url]:[])))],
    question:topic[0]?.text,
    decision:result ? {name:speaker(result), source:index(result), earlier:!isCurrentBrief(room,result), sections:planSections(result)} : null,
    perspectives:perspectives(room).map(index),
    challenges:topic.filter(m=>m.phase==='challenge' && !m.error).map(index)
  }
}

type Participation = {chair?:string;viaOpenCode?:Agent[];people?:Agent[];send:(text:string,confirmLate?:()=>void)=>Promise<boolean>
  control?:(action:PhoneControl)=>Promise<boolean>;activity?:PhoneActivity}
class MobileError extends Error {
  issue:PhoneIssue
  constructor(issue:PhoneIssue){super(issue);this.issue=issue}
}
type Lobby = {
  options:Options
  refresh?:()=>Promise<Options>
  load?:()=>Promise<Room>
  models?:PhoneCatalog
  restorePage?:(url:string)=>Promise<void>
  disconnected?:()=>void
  start:(input:PhoneStart)=>Promise<{room:Room;participation:Participation}|undefined>
  ready:()=>void
  joined:()=>void
  left:()=>void
}

function composer(room:Room, options:Participation) {
  // Determine handles against the full desktop lineup before hiding
  // unavailable seats. Otherwise a free model can acquire the API's handle.
  const people = room.people
  const choices = mentionOptions('@',1,1,people,room.models,2000,options.chair)
    .filter(({id})=>id==='chair' || ((!options.people || options.people.includes(id)) && !needsFull(id,room.models[id]) && !options.viaOpenCode?.includes(id)))
  const mentions=choices.map(({name,insert,id})=>({name,insert,chair:id==='chair'}))
  // A displayed name can change when another connection joins. Keep reply
  // buttons tied to the original seat and identity, without exposing model IDs.
  const authors=room.messages.map(m=>choices.findIndex(row=>row.id===m.by &&
    (row.id==='chair'?row.name===m.chairName:row.identity===chatIdentity(m.by,m.model))))
  const blocked = meetingState(room)==='archived' ? 'Reopen this meeting on desktop to reply.'
    : room.messages.length+2>capacity ? 'Meeting full. Start a new meeting on desktop.' : ''
  const retries=options.control ? retryTargets(room).flatMap(({agent})=>{
    const index=room.messages.map(m=>m.by).lastIndexOf(agent)
    return index>=0 && choices.some(c=>c.id===agent)?[{index,name:speaker(room.messages[index])}]:[]
  }) : []
  const advisors=choices.flatMap(c=>c.id==='chair'?[]:[c.id])
  const recovery=debateRecovery(room,advisors)
  const resume=recovery.action==='resumeViews'?'Resume views':recovery.action==='challenges'?'Run challenges':undefined
  const canBrief=room.messages.length<capacity && meetingState(room)!=='archived' &&
    (room.chairId ? !!options.chair : choices.some(c=>c.id!=='chair')) &&
    topicMessages(room.messages).some(m=>m.by!=='you' && !m.error)
  const management=options.control?{retries,resume,action:recovery.action,canBrief,canAdd:room.messages.length<capacity,
    incomplete:!recovery.canRun}:{}
  return {mentions,authors,blocked,...management,web:room.web,focus:room.focus??defaultFocus,project:!!room.projectId}
}

// Orca streams the desktop browser. The one-use URL admits one stream. Only
// that response can grant a separate, in-memory permission to send text.
export async function openViewer(initial:Room|undefined, ended:()=>void, lifetime=2*60*60*1000, participation?:Participation,lobby?:Lobby) {
  if (!initial?.messages.length && !lobby) throw Error('Empty meeting')
  let first=initial?.messages[0]
  // Reuse the desktop vector icons without sending the panel or its bridge.
  const symbols = readFileSync(new URL('./panel.html',import.meta.url),'utf8').match(/<defs>[\s\S]*?<\/defs>/)?.[0]??''
  const brand = readFileSync(new URL('./brand.css',import.meta.url),'utf8')
  const html = readFileSync(new URL('./mobile.html',import.meta.url),'utf8')
    .replace('__BRAND_CSS__',()=>brand).replace('__SYMBOLS__',()=>symbols)
  const nonce = randomBytes(18).toString('base64')
  let ticket = randomBytes(32).toString('hex')
  let grant=''
  const offered=new Map<Agent,Set<string>>()
  let recovery:ReturnType<typeof setTimeout>|undefined
  let restoreTimer:ReturnType<typeof setTimeout>|undefined
  let currentRoom=initial
  let parked=false
  let deadline=0
  let sequence = 0
  // Transport sequence numbers restart after reconnect. Logical send IDs do
  // not. Keep the result for this share, including an uncertain desktop ack.
  const deliveries=new Map<string,{text:string;accepted:boolean}>()
  let lastReceipt:string|undefined
  let latestAttempt:string|undefined
  let sending = false
  let blocked = false
  function serialize(room:Room) {
    currentRoom=room
    const editor = participation && composer(room,participation)
    blocked = !!editor?.blocked
    return JSON.stringify({...mobileView(room,participation?.chair),editor,canLeave:!!lobby,
      receipt:editor?lastReceipt:undefined,
      activity:participation?.control ? participation.activity : undefined})+'\n'
  }
  const form=()=>JSON.stringify({setup:lobby?.options})+'\n'
  let snapshot = initial ? serialize(initial) : form()
  async function refreshOptions(){
    if(!lobby?.refresh || first || closed) return false
    const connection=viewer
    const next=await lobby.refresh()
    if(first || closed || viewer!==connection) throw new MobileError('changed')
    if(JSON.stringify(next)===JSON.stringify(lobby.options)) return false
    const changed=next.chair!==lobby.options.chair || JSON.stringify(next.people.map(p=>[p.id,p.name]))!==
      JSON.stringify(lobby.options.people.map(p=>[p.id,p.name]))
    lobby.options=next
    for(const id of offered.keys()) if(!next.people.some(p=>p.id===id)) offered.delete(id)
    snapshot=form()
    viewer?.write(snapshot)
    return changed
  }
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
    const refreshing=!!lobby?.refresh && !first && req.url==='/refresh'
    const starting=!!lobby && !first && req.url==='/start'
    const returning=!!lobby && parked && (req.url==='/rejoin' || req.url==='/forget')
    const leaving=!!lobby && !!first && !parked && req.url==='/leave'
    const picking=!!lobby?.models && !first && req.url==='/models'
    const controlling=!!participation?.control && req.url==='/control'
    if (req.method==='POST' && (req.url==='/message' || starting || refreshing || leaving || picking || controlling || returning)) {
      if ((parked && !returning) || (!participation && !refreshing && !starting && !picking && !returning && !leaving) || !viewer || !grant || req.headers.origin!=='http://'+host ||
          req.headers.authorization!=='Bearer '+grant || req.headers['content-type']!=='text/plain;charset=UTF-8') {
        res.writeHead(403).end()
        return
      }
      const next = Number(req.headers['x-roundtable-sequence'])
      if (sending || !Number.isSafeInteger(next) || next<=sequence) {
        res.writeHead(409).end()
        return
      }
      const size = Number(req.headers['content-length'])
      if (!Number.isInteger(size) || size<1 || size>(starting ? 13000 : 8000)) {
        res.writeHead(400).end()
        return
      }
      sequence = next
      const connection=viewer
      const previous=first
      sending = true
      try {
        let body = ''
        req.setEncoding('utf8')
        for await (const chunk of req) body+=chunk
        if (closed || connection!==viewer || viewer.destroyed || res.destroyed || first!==previous) { res.writeHead(409).end(); return }
        if(refreshing){
          await refreshOptions()
          res.writeHead(204).end()
          return
        }
        if (picking && lobby?.models) {
          const id=lobby.options.people.find(row=>row.id===body)?.id
          if(!id){res.writeHead(400).end();return}
          const catalog=await lobby.models(id,AbortSignal.timeout(12000))
          const models=offeredModels(id,catalog)
          if(closed || connection!==viewer || first) {res.writeHead(409).end();return}
          offered.set(id,new Set(models.map(m=>m.id)))
          res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({models,suggested:catalog.source==='suggestions'}))
          return
        }
        if(controlling && participation?.control){
          const action:PhoneControl|undefined=phoneControls.find(value=>body===value) ??
            (currentRoom && /^retryAdvisor:\d{1,2}$/.test(body) &&
              composer(currentRoom,participation).retries?.some(r=>'retryAdvisor:'+r.index===body) ? body as PhoneControl : undefined)
          if(!action || (action==='brief' && (!currentRoom || !composer(currentRoom,participation).canBrief))){
            res.writeHead(400).end();return
          }
          res.writeHead(await participation.control(action)?204:409).end()
          return
        }
        if(returning){
          if(req.url==='/forget'){ leave();res.writeHead(204).end();return }
          const latest=lobby?.load?await lobby.load():currentRoom
          if(!latest || !matches(latest) || Date.now()>=deadline || meetingState(latest)==='archived'){
            if(first===previous) leave()
            res.writeHead(409).end('changed')
            return
          }
          if(closed || viewer!==connection || first!==previous || !parked){res.writeHead(409).end();return}
          parked=false
          snapshot=serialize(latest)
          viewer.write(snapshot)
          res.writeHead(204).end()
          return
        }
        if (leaving) {
          if(!currentRoom || meetingState(currentRoom)==='archived') leave()
          else park()
          res.writeHead(204).end()
          return
        }
        if (starting && lobby) {
          if(await refreshOptions()) throw new MobileError('options')
          const input=parseStart(body,lobby.options,offered)
          if (!input) {res.writeHead(400).end();return}
          const started=await lobby.start(input)
          if (!started || closed) {res.writeHead(409).end();return}
          offered.clear()
          first=started.room.messages[0]
          participation=started.participation
          snapshot=serialize(started.room)
          viewer?.write(snapshot)
          deadline=Date.now()+lifetime
          expiry=setTimeout(leave,lifetime)
          lobby.joined()
          res.writeHead(204).end()
          return
        }
        const text = body.trim()
        if (!text || body.length>2000 || body.includes('\0')) { res.writeHead(400).end(); return }
        if (!participation) { res.writeHead(409).end(); return }
        const id=req.headers['x-roundtable-message']
        if(id!==undefined && (typeof id!=='string' || !/^[a-f0-9-]{36}$/.test(id))){res.writeHead(400).end();return}
        // A confirmed send can itself fill the room. Acknowledge a retry
        // before checking room for a new message, without forwarding it again.
        const prior=id && deliveries.get(id)
        if(prior){
          if(prior.text===text && prior.accepted) res.writeHead(204).end()
          else res.writeHead(409).end('uncertain')
          return
        }
        if(blocked){res.writeHead(409).end();return}
        if(id!==undefined){
          if(deliveries.size>=capacity){res.writeHead(409).end('uncertain');return}
          const entry={text,accepted:false}
          deliveries.set(id,entry)
          latestAttempt=id
          const confirm=()=>{
            if(closed || !currentRoom || deliveries.get(id)!==entry) return
            entry.accepted=true
            // Older confirmations still make retries idempotent. Only the
            // latest attempt can replace the receipt on the live stream.
            if(latestAttempt!==id) return
            lastReceipt=id
            if(!parked){
              snapshot=serialize(currentRoom)
              viewer?.write(snapshot)
            }
          }
          try { if(await participation.send(text,confirm)) confirm() }
          catch(error){
            if(error instanceof MobileError) deliveries.delete(id)
            throw error
          }
          if(entry.accepted) res.writeHead(204).end()
          else res.writeHead(409).end('uncertain')
          return
        }
        res.writeHead(await participation.send(text) ? 204 : 409).end()
      } catch(error) {
        if(error instanceof MobileError) res.writeHead(409).end(error.issue)
        else res.writeHead(503).end()
      }
      finally { sending = false }
      return
    }
    if (req.method!=='GET') { res.writeHead(403).end(); return }
    if (req.url==='/' || (lobby && req.url==='/restore')) {
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html.replaceAll('__NONCE__',nonce))
      return
    }
    if (req.url!=='/live' || viewer || !ticket || req.headers.authorization!=='Bearer '+ticket) {
      res.writeHead(404).end()
      return
    }
    ticket = ''
    clearTimeout(recovery)
    clearTimeout(restoreTimer)
    clearTimeout(unclaimed)
    viewer = res
    grant=participation || lobby ? randomBytes(32).toString('hex') : ''
    sequence=0
    if(lobby?.restorePage){
      ticket=randomBytes(32).toString('hex')
      res.setHeader('X-Roundtable-Reconnect',ticket)
    }
    res.once('close',()=>{
      if(closed || viewer!==res) return
      if(!lobby?.restorePage) return stop()
      viewer=undefined
      grant=''
      lobby.disconnected?.()
      // A brief network loss can recover in memory. Reloading the page needs
      // Orca to pass the new ticket to the original tab. Neither retries a POST.
      recovery=setTimeout(stop,90000)
      const restore=()=>{
        if(closed || viewer || !ticket) return
        // A fragment-only change would leave the disconnected document alive.
        void lobby.restorePage!('http://'+host+'/restore#'+ticket).catch(()=>{}).finally(()=>{
          if(!closed && !viewer) restoreTimer=setTimeout(restore,10000)
        })
      }
      restoreTimer=setTimeout(restore,4500)
    })
    lobby?.ready()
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
  let expiry = lobby ? undefined : setTimeout(stop,lifetime)
  const unclaimed = setTimeout(stop,90_000)
  const heartbeat = setInterval(()=>viewer?.write('\n'),15000)
  function matches(room:Room){
    const next=room.messages[0]
    return !!first && !!next && next.at===first.at && next.text===first.text && next.by===first.by &&
      room.sessionId===currentRoom?.sessionId
  }
  function park(){
    parked=true
    snapshot=JSON.stringify({setup:lobby!.options,rejoin:true,canReply:!!participation,deadline})+'\n'
    viewer?.write(snapshot)
  }
  function leave() {
    if(!lobby) return stop()
    if(!first || closed) return
    clearTimeout(expiry)
    parked=false
    deadline=0
    first=participation=undefined
    deliveries.clear()
    lastReceipt=undefined
    latestAttempt=undefined
    currentRoom=undefined
    blocked=false
    snapshot=form()
    viewer?.write(snapshot)
    lobby.left()
    void refreshOptions().catch(()=>{})
  }
  function stop() {
    if (closed) return
    closed = true
    ticket = snapshot = ''
    deliveries.clear()
    grant=''
    clearTimeout(recovery)
    clearTimeout(restoreTimer)
    clearTimeout(unclaimed)
    clearTimeout(expiry)
    clearInterval(heartbeat)
    viewer?.end('{"ended":true}\n')
    server.close()
    server.closeAllConnections()
    ended()
  }
  return {
    offer(room:Room,permission?:Participation){
      if(!lobby || closed || !viewer || sending || first || !room.messages[0] || meetingState(room)==='archived') return false
      currentRoom=room
      first=room.messages[0]
      participation=permission
      // A desktop invitation only hides the pending Start form. Its model
      // choices still belong to this tab until it actually starts a meeting.
      deadline=Date.now()+lifetime
      expiry=setTimeout(leave,lifetime)
      park()
      lobby.joined()
      return true
    },
    get participate(){return !!participation},
    connected:()=>!!viewer && !closed,
    url:'http://'+host+'/#'+ticket,
    stop,leave,
    setActivity(activity:PhoneActivity,lineup?:PhoneLineup){
      if(closed || !participation?.control || !currentRoom || (!lineup && participation.activity===activity)) return
      if(lineup){
        participation.chair=lineup.chair || undefined
        participation.people=lineup.people
        participation.viaOpenCode=lineup.viaOpenCode
      }
      participation.activity=activity
      if(parked) return
      this.update(currentRoom)
    },
    update(room:Room) {
      if (closed || !first) return
      if (!matches(room) || (parked && meetingState(room)==='archived')) return leave()
      if(parked){currentRoom=room;return}
      const data = serialize(room)
      if (data===snapshot) return
      snapshot = data
      if (viewer && viewer.writableLength>2_000_000) return stop()
      viewer?.write(snapshot)
    }
  }
}

export function mobileController(orca:OrcaWorkerApi, launch=local, roster?:()=>Promise<Roster>,models?:PhoneCatalog,replyTimeoutMs=8000) {
  let current:Awaited<ReturnType<typeof openViewer>>|undefined
  let launcher:typeof current
  let opening = false
  // Only the originating panel can claim a message, once, while the tab
  // is live. A delayed notification cannot start a later discussion.
  type Owner = {id:string;contributionId:string}
  // Only claimed, timed-out sends with a logical message ID can receive
  // a late receipt. Like the delivery ledger, this is bounded by capacity
  // and discarded when the shared meeting ends.
  const late=new Map<string,{owner:Owner;confirm:()=>void}>()
  type Receipt={panel:Owner;chair?:string;viaOpenCode?:Agent[];activity?:PhoneActivity;issue?:PhoneIssue}
  let manager:{owner:Owner;firstAt:number;activity:PhoneActivity}|undefined
  let pending:{id:string;owner?:Owner;firstAt:number;text:string;start?:PhoneStart;control?:PhoneControl;expires:number;claimed:boolean;confirmed?:boolean;finish:(receipt?:Receipt)=>void}|undefined
  function owns(owner:Owner,panel:Owner) {
    return panel.id===owner.id && panel.contributionId===owner.contributionId
  }
  function deliver(owner:Owner|undefined,firstAt:number,text:string,
    {start,control,confirm}:{start?:PhoneStart;control?:PhoneControl;confirm?:()=>void}) {
    return new Promise<Receipt|undefined>((resolve,reject)=>{
      if (pending || (!start && !current?.participate)) return resolve(undefined)
      const id = randomBytes(16).toString('hex')
      const limit=start ? 32000 : control==='end' ? 16000 : control ? 8000 : replyTimeoutMs
      const finish = (receipt?:Receipt)=>{
        clearTimeout(timer)
        clearInterval(retry)
        clearTimeout(wake)
        // A request that no panel claimed cannot have reached an advisor.
        // Invalidate its claim ID before allowing an explicit retry. Once
        // claimed, an absent acknowledgement must remain uncertain.
        const unclaimed=!start && !control && pending?.id===id && !pending.claimed
        pending = undefined
        if(unclaimed) reject(new MobileError('unclaimed'))
        else if(receipt?.issue) reject(new MobileError(receipt.issue))
        else resolve(receipt)
      }
      const notify=()=>{
        if(pending?.id===id && !pending.claimed) orca.panels.post('room.mobileMessage',{id},owner?{panel:owner.id}:undefined)
      }
      const timer = setTimeout(()=>{
        if(pending?.id!==id) return
        if(pending.claimed && owner && confirm) late.set(id,{owner,confirm})
        finish()
      },limit)
      const retry=start ? setInterval(notify,500) : undefined
      const wake=start ? setTimeout(()=>{
        if(pending?.id===id && !pending.claimed) void openPanel(AbortSignal.timeout(10000),launch)
      },600) : undefined
      pending = {id,owner,firstAt,text,start,control,expires:Date.now()+limit,claimed:false,finish}
      notify()
    })
  }
  orca.panels.handle('room.mobileClaim',({id},{panel})=>{
    if (!pending || pending.id!==id || (pending.owner && !owns(pending.owner,panel)) ||
        panel.contributionId!=='roundtable' || pending.claimed || Date.now()>=pending.expires) return null
    pending.claimed = true
    pending.owner=panel
    const {text,firstAt,expires,start,control} = pending
    return {text,firstAt,expires,...(start?{start}:{}),...(control?{control}:{})}
  })
  orca.panels.handle('room.mobileAck',({id,accepted,chair,viaOpenCode,activity,issue},{panel})=>{
    const delayed=late.get(id)
    if(delayed){
      if(!owns(delayed.owner,panel)) return false
      late.delete(id)
      if(accepted===true) delayed.confirm()
      return true
    }
    if (!pending?.claimed || pending.id!==id || !pending.owner || !owns(pending.owner,panel)) return false
    if(accepted && pending.start) manager={owner:panel,firstAt:pending.firstAt,activity:activity??'idle'}
    if(activity && manager && owns(manager.owner,panel) && pending.firstAt===manager.firstAt){
      manager.activity=activity
      current?.setActivity(activity)
    }
    pending.finish(accepted===true ? {panel,chair,viaOpenCode,activity} : {panel,issue:issue??'unavailable'})
    return true
  })
  orca.panels.handle('room.mobileActivity',({firstAt,activity,lineup},{panel})=>{
    if(!manager || !owns(manager.owner,panel) || firstAt!==manager.firstAt) return false
    manager.activity=activity
    current?.setActivity(activity,lineup)
    return true
  })
  function controls(owner:Owner,firstAt:number,activity:PhoneActivity) {
    return {activity,control:async (action:PhoneControl)=>!!await deliver(owner,firstAt,'',{control:action})}
  }
  orca.panels.handle('room.phoneConfirm',({id},{panel})=>{
    if(!pending?.start || pending.confirmed || !pending.claimed || pending.id!==id ||
       !pending.owner || !owns(pending.owner,panel) || Date.now()>=pending.expires) return false
    pending.confirmed=true
    return true
  })
  const load = async()=>restore(await orca.storage.get('meeting-v1'),[...ids])
  let revision = 0
  function refresh() {
    if (!current) return
    const id = ++revision
    const target = current
    load().then(room=>{ if (id===revision) target.update(room) }).catch(target.leave)
  }
  const subscription = orca.storage.onDidChange(({key})=>{if(key==='meeting-v1') refresh()})
  const phoneChanged=()=>orca.panels.post('room.phoneChanged',{})
  const closePhone=roster && phoneLauncher(orca,launch,load,roster,async(options,closed,restorePage,refreshForm)=>{
    let stopped=false
    function left(){
      if(current!==tab) return
      late.clear()
      manager=undefined
      current=undefined
      pending?.finish()
      orca.panels.post('room.mobileEnded',{})
    }
    const tab=await openViewer(undefined,()=>{
      stopped=true
      if(launcher===tab) launcher=undefined
      if(pending?.start) pending.finish()
      left()
      closed()
    },undefined,undefined,{
      options,models,restorePage,refresh:refreshForm,load,ready:phoneChanged,left,
      disconnected(){
        // An already claimed message may still be saving. Keep its one
        // acknowledgement alive across a brief disconnect, up to its deadline.
        if(pending && (pending.start ? !pending.confirmed : current===tab && (!pending.claimed || pending.control))) pending.finish()
        phoneChanged()
      },
      async start(input){
        if(opening || current || pending) throw new MobileError('shared')
        opening=true
        try {
          const firstAt=Date.now()
          const result=await deliver(undefined,firstAt,input.text,{start:input})
          if(!result || stopped) return
          const room=await load()
          const first=room.messages[0]
          if(first?.at!==firstAt || first.by!=='you' || first.text!==input.text) return
          return {room,participation:{chair:result.chair,viaOpenCode:result.viaOpenCode,
            ...controls(result.panel,firstAt,manager?.activity??'idle'),
            send:async (text,confirm)=>!!await deliver(result.panel,firstAt,text,{confirm})}}
        } finally {opening=false}
      },
      joined(){current=tab;refresh();phoneChanged()}
    })
    launcher=tab
    return tab
  })
  const status = ()=>current ? {active:true,participate:current.participate} : {active:false}
  orca.panels.handle('room.mobile',async (input,{signal,panel})=>{
    if (input?.action==='stop') current?.leave()
    if ((input?.action!=='open' && input?.action!=='offer') || opening || current || pending?.start) return status()
    opening = true
    try {
      const initial = await load()
      if (!initial.messages.length || initial.messages[0].at!==input.firstAt) {
        return {active:false,error:'Save a message in this meeting before opening mobile view.'}
      }
      const firstAt = initial.messages[0].at
      if (input.participate && firstAt===undefined) return {active:false,error:'Start a new meeting to allow replies.'}
      if(input.participate && input.manage && firstAt!==undefined) manager={owner:panel,firstAt,activity:input.activity??'idle'}
      const permission:Participation|undefined=input.participate===true && firstAt!==undefined ? {
        chair:input.chair,viaOpenCode:input.viaOpenCode,people:input.people,
        ...(input.manage?controls(panel,firstAt,input.activity??'idle'):{}),
        send:async (text,confirm)=>!!await deliver(panel,firstAt,text,{confirm})
      } : undefined
      if(input.action==='offer'){
        if(launcher?.offer(initial,permission)) return status()
        manager=undefined
        return {active:false,error:'Start tab unavailable. Open it and check that the meeting is still active.'}
      }
      const viewer = await openViewer(initial,()=>{
        late.clear()
        pending?.finish()
        manager=undefined
        current = undefined
        orca.panels.post('room.mobileEnded',{})
      },undefined,permission)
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
  return ()=>{ subscription.dispose(); closePhone?.(); current?.stop(); pending?.finish() }
}
