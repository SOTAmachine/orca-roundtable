import type { OrcaWorkerApi } from 'orca/worker'
import { resolveTargets, restore, type Room } from './meeting.ts'
import { ids, type Answer, type ResearchAnswer, type Turn } from './protocol.ts'
import {citations,locate,mayRead,pageGroup} from './pageProof.ts'
import {readDocument} from './page.ts'
import { checkScope } from './releaseCheck.ts'
import { publicGoal, researcherTurn } from './research.ts'

type Job={owner:string;controller:AbortController;signal:AbortSignal}
const running=new WeakMap<OrcaWorkerApi,Map<string,Job>>()
const scope=(session?:string,index?:number,at?:number)=>JSON.stringify([session,index,at])
export function activeResearch(orca:OrcaWorkerApi,room:Room){
  const host=room.messages.at(-1)
  const job=running.get(orca)?.get(scope(room.sessionId,room.messages.length-1,host?.at))
  return !!job && !job.signal.aborted
}

// The panel sends only a reference. Rebuild a web-only request from the
// committed host turn. Never accept a custom prompt, tool mode or URL.
export function registerResearch(orca:OrcaWorkerApi,reply:(turn:Turn,signal:AbortSignal)=>Promise<Answer>,
  official?:(signal:AbortSignal)=>Promise<ResearchAnswer>,read=readDocument){
  const seen=new Set<string>()
  const jobs=new Map<string,Job>()
  running.set(orca,jobs)
  // Read only a bounded, independently reconstructed citation from this saved
  // topic. No panel-supplied addresses, browser captures, cookies or tools.
  orca.panels.handle('room.passage',async(input,{panel,signal})=>{
    if(!input || panel.contributionId!=='roundtable' || !input.session || !Number.isInteger(input.index) || signal.aborted)return null
    const get=async()=>{
      const saved=await orca.storage.get('meeting-v1') as Room|undefined
      if(!saved?.web || saved.sessionId!==input.session || saved.state==='archived')return
      const room=restore(saved,[...ids]),scope=checkScope(room)
      if(!scope || scope.official || scope.topic!==input.topic || scope.at!==input.at || scope.generation!==input.generation || mayRead(room) || signal.aborted)return
      const list=citations(room,Infinity),first=list[input.index]
      if(first)return input.bundle?pageGroup(list,first):[first]
    }
    const c=await get()
    if(!c)return null
    const doc=await read(c[0].url,signal,true)
    if(signal.aborted || JSON.stringify(c)!==JSON.stringify(await get()))return null
    return input.bundle?{samePage:c.map(item=>locate(doc,item)),...(doc?.title?{title:doc.title,address:doc.url}:{})}:locate(doc,c[0])
  })
  // A manual recheck is scoped to the saved host question. It cannot request
  // arbitrary locations, grant access, consult an advisor or advance the debate.
  orca.panels.handle('room.checkFacts',async(input,{panel,signal})=>{
    const denied={error:'No direct read available.'}
    if(!official || !input || signal.aborted || panel.contributionId!=='roundtable') return denied
    const saved=await orca.storage.get('meeting-v1') as (Room & {revision?:string})|undefined
    if(!saved || !saved.web || saved.sessionId!==input.session || (saved.revision??saved.sessionId??null)!==input.revision) return denied
    const room=restore(saved,[...ids])
    const scope=checkScope(room)
    if(!scope?.official || !scope.webOn || scope.topic!==input.topic || scope.at!==input.at ||
      scope.generation!==input.generation || signal.aborted) return denied
    return official(signal)
  })
  orca.panels.handle('room.cancelResearch',(input,{panel})=>{
    if(panel.contributionId!=='roundtable' || !input) return false
    const job=jobs.get(scope(input.session,input.index,input.at))
    if(!job || job.owner!==panel.id || job.signal.aborted) return false
    job.controller.abort()
    return true
  })
  orca.panels.handle('room.research',async (request,{signal,panel})=>{
    const denied={error:'Research unavailable.'}
    if(panel.contributionId!=='roundtable' || !request || signal.aborted) return denied
    const {session,index,at,agent,model}=request
    const key=scope(session,index,at)
    if(jobs.has(key) || seen.has(key)) return denied
    const controller=new AbortController()
    const requestSignal=AbortSignal.any([signal,controller.signal,AbortSignal.timeout(15000)])
    jobs.set(key,{owner:panel.id,controller,signal:requestSignal})
    try{
      const saved=await orca.storage.get('meeting-v1')
      if((saved as {web?:unknown}|null)?.web!==true) return denied
      const room=restore(saved,[...ids])
      const host=room.messages.at(-1)
      if(!session || !Number.isFinite(at) || room.sessionId!==session || index!==room.messages.length-1 ||
         !host || host.at!==at || room.state==='archived' || room.models[agent]!==model) return denied
      const recipients=resolveTargets(host.text,room.people,room.models)
      if(recipients.issue || (recipients.targets.length && !recipients.targets.includes(agent))) return denied
      const turn=researcherTurn(room,agent)
      if(!turn || requestSignal.aborted) return denied
      seen.add(key)
      if(seen.size>100) seen.delete(seen.values().next().value!)
      // Recompute from the committed submission, under the same web, seat,
      // deduplication and abort gates. Choose once. No fallback or retry.
      const result=official && publicGoal(host.text)?.official
        ? await official(requestSignal) : await reply(turn,requestSignal)
      return requestSignal.aborted?denied:result
    }catch{return denied}
    finally{jobs.delete(key)}
  })
}
