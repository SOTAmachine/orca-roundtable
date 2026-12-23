import type { OrcaWorkerApi } from 'orca/worker'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { configuredChair, local } from './chair.ts'
import { restore, topicMessages, type Room } from './meeting.ts'
import { planResult } from './brief.ts'
import { libraryFrom, libraryKey } from './project.ts'
import { destination, draftProblem, sendPlan, payload, type Delivery, type Receipt, type Review, type Target, type Version } from './execution.ts'

const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const changed='Meeting changed. Reopen Nexus and review the latest plan.'
const unavailable='Chat changed, closed or busy. Check Orca and refresh the list.'
const expired='Review expired. Reopen the plan and choose a chat again.'
const label=(value:unknown)=>typeof value==='string'?value.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').trim():''
type Candidate={target:Target;pane:string;instance:string;updated:number}
type Offer={draft:string;signature:string;ticket:string;expires:number;version:Version;key:string;choices:Candidate[]}

// Only the metadata below crosses the panel bridge. Never cache or log
// agent previews, worktree prompts, transcripts, or raw command errors.
export async function projectChats(signal:AbortSignal,call=local){
  const [spaces,list]=await Promise.all([
    call(['worktree','ps','--limit','10000'],signal),call(['agent','list'],signal)
  ])
  if(spaces.truncated!==false || list.truncated!==false || !Array.isArray(spaces.worktrees) || !Array.isArray(list.agents)) throw Error()
  const choices:Candidate[]=[]
  for(const row of list.agents){
    if(row?.kind!=='chat' || row.hostId!=='local' || !uuid.test(row.orcaSessionId) || !row.paneKey ||
       !label(row.agent) || !Number.isFinite(row.updatedAt) ||
       list.agents.filter((a:any)=>a.orcaSessionId===row.orcaSessionId).length!==1) continue
    const matches=spaces.worktrees.filter((w:any)=>w.worktreeId===row.worktreeId)
    const w=matches[0]
    // Bot Home Chats live in folder workspaces. Require an independent
    // project chat in a single, active local Git checkout on both views.
    if(matches.length!==1 || w.workspaceKind!=='git' || w.hostId!=='local' || w.address?.environment!=='local' ||
       w.isArchived!==false || !w.worktreeInstanceId || !label(w.path) || !label(w.repo) || !Array.isArray(w.agents)) continue
    const peers=w.agents.filter((p:any)=>p.paneKey===row.paneKey && p.orcaSessionId===row.orcaSessionId)
    const peer=peers[0]
    if(peers.length!==1 || peer.taskTitle || peer.parentPaneKey || peer.agentType!==row.agent) continue
    const target:Target={id:row.orcaSessionId,workspace:row.worktreeId,path:label(w.path),
      project:[label(w.repo),label(w.displayName)].filter(Boolean).join(' / '),
      agent:label(row.agent),title:label(row.title)||'Untitled chat',busy:row.state!=='done' || peer.state!=='done'}
    choices.push({target,pane:row.paneKey,instance:w.worktreeInstanceId,updated:row.updatedAt})
  }
  return choices
}

// Stable across status changes, notes, a reopened archive and worker reloads.
// A receipt never stores the plan or any chat messages.
function receiptKey(room:Room){
  const start=room.messages[0], topic=topicMessages(room.messages)[0]
  const signature=[start?.at??start?.text,topic?.at,topic?.text,planResult(room)?.text]
  return 'execution-v1-'+createHash('sha256').update(JSON.stringify(signature)).digest('hex')
}

export function registerExecution(orca:OrcaWorkerApi,serialize:<T>(work:()=>Promise<T>)=>Promise<T>,call=local){
  const offers=new Map<string,Offer>()
  const loading=new Map<string,string>()
  async function destinations(room:Room,signal:AbortSignal){
    const linked=await configuredChair(orca.storage)
    const exclude=new Set([room.sessionId,room.chairId,process.env.ORCA_AGENT_SESSION_ID?.replace(/^orca_session_id:/,'')])
    // A bot ID is not its Home Chat ID. Even if a linked bot has a chat
    // inside a project, it must not become the recipient of its own plan.
    const bot=linked?.bot.id ?? room.chairId
    if(bot && uuid.test(bot)){
      const listing=await call(['bot','chats','--bot',bot],signal)
      if(!Array.isArray(listing.chats) || listing.truncated) throw Error()
      for(const chat of listing.chats) exclude.add(chat.id)
    }
    return (await projectChats(signal,call)).filter(c=>!exclude.has(c.target.id))
  }
  async function current(version:Version){
    const saved=await orca.storage.get('meeting-v1') as Room & {revision?:string}|null
    if(!saved || (saved.sessionId??null)!==version.session || (saved.revision??saved.sessionId??null)!==version.revision) return
    return restore(saved,[])
  }
  async function previous(key:string){
    const value=await orca.storage.get(key) as Receipt|null
    if(value!=null && (!['pending','sent'].includes(value.state) || typeof value.destination!=='string' ||
       !Number.isFinite(value.time) || value.state==='sent' && !uuid.test(value.requestId??''))) throw Error()
    return value
  }
  orca.panels.handle('room.executionReview',async(version,{signal,panel}):Promise<Review>=>{
    if(panel.contributionId!=='roundtable' || !panel.id) throw Error('Desktop only')
    offers.delete(panel.id)
    const ticket=randomUUID()
    loading.set(panel.id,ticket)
    let draft=''
    try{
      const room=await current(version)
      if(!room) return {draft,problem:changed}
      const plan=sendPlan(room)
      draft=plan.draft
      if(!draft && plan.problem) return plan
      const key=receiptKey(room)
      const receipt=await previous(key)
      if(receipt) return {draft,receipt}
      if(plan.problem) return plan
      const project=room.projectId && libraryFrom(await orca.storage.get(libraryKey)).projects.find(p=>p.id===room.projectId)
      const preferred=project && project.name.toLowerCase()
      const rank=(c:Candidate)=>Number(!!preferred && c.target.project.split(' / ')[0].toLowerCase()===preferred)
      const choices=(await destinations(room,signal))
        .sort((a,b)=>rank(b)-rank(a) || Number(a.target.busy)-Number(b.target.busy) || b.updated-a.updated)
      if(!choices.length) return {draft,problem:'No eligible chats. Open a regular agent chat in a local Git workspace, finish a turn and refresh.'}
      signal.throwIfAborted()
      if(loading.get(panel.id)!==ticket) return {draft:'',problem:expired}
      for(const [id,offer] of offers) if(offer.expires<Date.now()) offers.delete(id)
      offers.set(panel.id,{draft,signature:createHash('sha256').update(JSON.stringify([room,draft])).digest('hex'),ticket,version,key,choices,expires:Date.now()+15*60000})
      return {...plan,ticket,targets:choices.map(c=>c.target)}
    }catch{return {draft,problem:'Could not verify local storage or list Orca project chats. Check Orca and the linked chair, then refresh.'}}
    finally{if(loading.get(panel.id)===ticket) loading.delete(panel.id)}
  })
  orca.panels.handle('room.executionSend',async(input,{panel,signal}):Promise<Delivery>=>{
    const offer=offers.get(panel.id)
    if(panel.contributionId!=='roundtable' || !offer || offer.ticket!==input?.ticket || offer.expires<Date.now()) return {error:expired}
    offers.delete(panel.id)
    const chosen=offer.choices.find(c=>c.target.id===input.target)
    if(!chosen || chosen.target.busy || input.approved!==true) return {error:'Review the plan and choose an idle chat.'}
    const problem=draftProblem(input.draft)
    if(problem) return {error:problem}
    // Changed text is accepted only as the host's own edit, approved after the
    // change. It is sent marked as edited.
    const edited=input.draft!==offer.draft
    if(edited!==(input.edited===true)) return {error:'The text changed. Review it and approve it again.'}
    const {target}=chosen
    try{
      const room=await current(offer.version)
      if(!room) return {error:changed}
      const [choices,show]=await Promise.all([destinations(room,signal),call(['agent','show',target.id],signal)])
      const place=show.places?.[0]
      if(!choices.some(c=>isDeepStrictEqual(c,chosen)) || show.kind!=='chat' || show.orcaSessionId!==target.id ||
        show.places?.length!==1 || place.kind!=='chat' || place.hostId!=='local' || place.state!=='done' ||
        place.orcaSessionId!==target.id || place.agent!==target.agent || place.worktreeId!==target.workspace ||
        place.paneKey!==chosen.pane || place.updatedAt!==chosen.updated ||
        (label(place.title)||'Untitled chat')!==target.title) return {error:unavailable}
    }catch{return {error:unavailable}}
    // Share the commit lock only through the final revision check, durable
    // reservation and CLI invocation. Never block saves waiting for a reply.
    const {key}=offer
    const pending:Receipt={state:'pending',destination:destination(target),time:Date.now(),...(edited?{edited:true as const}:{})}
    try{
      const reserved=await serialize(async()=>{
        const room=await current(offer.version)
        if(!room || key!==receiptKey(room)) return {error:changed}
        const currentPlan=sendPlan(room)
        if(currentPlan.problem || currentPlan.draft!==offer.draft || offer.signature!==createHash('sha256').update(JSON.stringify([room,offer.draft])).digest('hex')) return {error:changed}
        const receipt=await previous(key)
        if(receipt) return {receipt}
        signal.throwIfAborted()
        await orca.storage.set(key,pending)
        // A lost panel, transport error or restart after this point cannot
        // prove the message failed. Leave the reservation in place.
        return {delivery:call(['agent','send',target.id,payload(input.draft,edited)],signal).catch(()=>null)}
      })
      if('error' in reserved && reserved.error) return {error:reserved.error}
      if('receipt' in reserved && reserved.receipt) return {receipt:reserved.receipt}
      const delivery=await reserved.delivery
      const receipt=delivery?.receipt
      if(delivery?.status!=='accepted' || receipt?.orcaSessionId!==target.id || !uuid.test(receipt?.requestId))
        return {receipt:pending}
      const sent:Receipt={...pending,state:'sent',requestId:receipt.requestId}
      await orca.storage.set(key,sent)
      return {receipt:sent}
    }catch{
      const receipt=await previous(key).catch(()=>pending)
      return receipt?{receipt}:{error:'Could not save the delivery record. Check local storage and refresh.'}
    }
  })
}
