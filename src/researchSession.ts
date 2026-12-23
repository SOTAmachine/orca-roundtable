import { isCurrentBrief, recommendation } from './brief.ts'
import { resolveTargets, restore, topicLocal, type Room } from './meeting.ts'
import { ids, lastHost, type Agent, type ResearchAnswer, type Bot, type Research, type ResearchRequest, type ResearchSource } from './protocol.ts'
import { catalogWarnings, collectCitations, projectExcerpt, publicGoal, researcherTurn, savedResearch } from './research.ts'
import type { ReviewSource } from './evidenceReview.ts'

type Store={keys():Promise<string[]>;get(key:string):Promise<unknown>}
type Options={
  room:Room;project?:string;chair?:Bot;people:Agent[];storage:Store;signal:AbortSignal
  search:(input:ResearchRequest,signal:AbortSignal,official:boolean)=>Promise<ResearchAnswer>
  changed:()=>void
  timeoutMs?:number
}
const stopWords=new Set('the this that what when where which why who how can and should will would could with for our are was were did does from have has about decide decision previous last prior latest current project need now please check using use before after'.split(' '))
function terms(text:string){
  const words=text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)??[]
  return new Set(words.filter(w=>!stopWords.has(w)).map(w=>/^(?:upgrad|updat|releas|migrat|version)/.test(w)?'upgrade':w.replace(/s$/,'')))
}

type Match={source:ResearchSource;score:number;share:boolean}
async function history({room,project,chair,storage}:Options,question:string,signal:AbortSignal){
  const words=terms(question)
  const matches:Match[]=[]
  let incomplete=false
  function add(text:string,title:string,share:boolean,date?:string,stale=false){
    const excerpt=projectExcerpt(text)
    if(!excerpt) return
    const score=[...terms(excerpt)].filter(w=>words.has(w)).length
    if(!score) return
    matches.push({score,share,source:{kind:'project',title,excerpt,...(date?{date}:{}),...(stale?{stale:true}:{})}})
  }
  if(project && room.projectId && words.size){
    for(const part of project.split(/\n+/)) add(part,'Shared project background',true)
    const keys=(await storage.keys().catch(()=>{incomplete=true;return []})).filter(k=>/^archive-v1-\d+-[a-f0-9]{32}$/.test(k)).sort().reverse()
    for(let i=0;i<Math.min(keys.length,32);i+=4){
      signal.throwIfAborted()
      await Promise.all(keys.slice(i,i+4).map(async key=>{
        try{
          const raw=await storage.get(key) as Room|null
          if(!raw || raw.projectId!==room.projectId || (room.sessionId && raw.sessionId===room.sessionId) || key===room.archiveSource) return
          const prior=restore(raw,[...ids])
          const brief=recommendation(prior)
          if(!brief || brief.outcome==='waiting' || brief.outcome==='research' || !(brief.summary || brief.outcome==='decided')) return
          const date=new Date(brief.at??Number(key.split('-')[2])).toISOString().slice(0,10)
          // Local history is not blanket consent to forward archives. Only
          // return a chair's own brief to that same chair or use reviewed text.
          const sameChair=!!chair && prior.chairId===chair.id && brief.by==='chair' && brief.chairName===chair.name
          const label=brief.outcome==='decided'?'Prior project decision':'Prior project brief'
          add(brief.text,label+(sameChair?' · '+chair.name:''),
            sameChair || project.includes(brief.text),date,!isCurrentBrief(prior,brief))
        }catch{incomplete=true}
      }))
    }
  }
  const seen=new Set<string>()
  const ranked=matches.sort((a,b)=>b.score-a.score || Number(b.share)-Number(a.share) ||
    (b.source.date??'').localeCompare(a.source.date??'') || a.source.title.localeCompare(b.source.title)).filter(({source})=>{
      if(seen.has(source.excerpt!)) return false
      seen.add(source.excerpt!)
      return true
    })
  return {matches:ranked.slice(0,2),incomplete}
}

async function bounded<T>(parent:AbortSignal,ms:number,run:(signal:AbortSignal)=>Promise<T>){
  const controller=new AbortController()
  const signal=AbortSignal.any([parent,controller.signal])
  signal.throwIfAborted()
  const timer=setTimeout(()=>controller.abort(),ms)
  try{
    return await Promise.race([run(signal),new Promise<never>((_,reject)=>{
      if(signal.aborted) reject(signal.reason)
      else signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
    })])
  }finally{clearTimeout(timer)}
}

const started=new WeakSet<object>()
const pending=new WeakMap<Room,AbortController>()
export function cancelResearch(room:Room){pending.get(room)?.abort()}

// The advisor that fetched the web sources, when one did. A direct metadata
// read has no advisor behind it. An independent reviewer must be someone else.
const suppliers=new WeakMap<Research,Agent>()
export function researcherOf(research?:Research){return research && suppliers.get(research)}
// Results Nexus read itself from the official records in this session. Never restored from a saved meeting.
const directs=new WeakSet<Research>()
export function directRead(research?:Research){return !!research && directs.has(research)}

// Keep the shareable subset separate from the desktop snapshot. A manual
// synthesis may reuse a completed result, but cannot resume or create a job.
const reviewed=new WeakMap<Research,{chair:string;host:object;project?:string;evidence:Research}>()
export function evidenceFor(room:Room,botId:string){
  const saved=room.research && reviewed.get(room.research)
  if(saved && saved.chair===botId && room.chairId===botId && saved.project===room.projectId &&
     room.messages[lastHost(room.messages)]===saved.host) return saved.evidence
}

// Preserve the origin of the exact submission the panel is reviewing. Saved
// source titles alone never give a citation direct-read status.
export function reviewSources(room:Room,chair?:Bot):ReviewSource[]{
  const supplier=researcherOf(room.research)
  const shared=chair ? evidenceFor(room,chair.id)?.sources : undefined
  return (shared ?? room.research?.sources.filter(s=>s.kind==='web') ?? [])
    .map(s=>s.kind==='web' && supplier ? {...s,supplier} : s.kind==='web' && s.read && directRead(room.research) ? {...s,direct:true} : s)
}

export async function researchSubmission(options:Options):Promise<Research|undefined>{
  const {room,people,signal,search,changed}=options
  const host=room.messages.at(-1)
  if(signal.aborted || host?.by!=='you' || !host.dispatch || started.has(host)) return
  started.add(host)
  const goal=publicGoal(host.text)
  if(!goal && (!options.project || /^(?:hi|hello|thanks|thank you|ok(?:ay)?)\W*$/i.test(host.text.trim()))) return
  cancelResearch(room)
  const controller=new AbortController()
  pending.set(room,controller)
  const active=AbortSignal.any([controller.signal,signal])
  const projectId=room.projectId
  const marker:Research={status:'searching',sources:[]}
  const current=()=>pending.get(room)===controller && room.research===marker && room.messages.at(-1)===host && room.projectId===projectId
  const cancel=()=>{
    if(current()) {room.research={status:'cancelled',sources:[]};changed()}
  }
  active.addEventListener('abort',cancel,{once:true})
  room.research=marker
  if(goal) changed()
  try{
    const notes:string[]=[]
    let matches:Match[]=[]
    try{
      const local=await bounded(active,1500,s=>history(options,host.text,s))
      matches=local.matches
      if(local.incomplete) notes.push('Some saved briefs were unavailable.')
    }catch{notes.push('Project history unavailable.')}
    if(active.aborted || !current()) return
    let web:ResearchSource[]=[]
    let direct=false
    let researcher:Agent|undefined
    if(goal){
      const {targets,issue}=resolveTargets(host.text,room.people,room.models)
      // A message to the chair alone asks no advisor, so no advisor is picked to search for it.
      const chairOnly=!!host.dispatch.directChair && !targets.length
      const agent=!issue && !chairOnly && people.find(id=>(!targets.length || targets.includes(id)) && researcherTurn(room,id))
      if(!room.web) notes.unshift('Web not checked. Chat only is on.')
      // The topic's web choice, not only this message: an earlier request to stay local still holds.
      else if(topicLocal(room.messages)) notes.unshift('Web not checked. The host asked to stay local.')
      else if(chairOnly) notes.unshift('Web not checked. The message is addressed to the chair only.')
      else if(!agent || !room.sessionId || host.at===undefined) notes.unshift('Web not checked. No permitted web researcher.')
      else {
        const input={session:room.sessionId,index:room.messages.length-1,at:host.at,agent,model:room.models[agent]}
        researcher=agent
        try{
          const answer=await bounded(active,options.timeoutMs??16000,s=>search(input,s,!!goal.official))
          const citations=collectCitations(answer,goal.official)
          web=citations.sources
          direct=!!goal.official && answer.official===true && web.length>0
          if(citations.note) notes.unshift(citations.note)
        }catch{notes.unshift('Web not checked. Search timed out or was unavailable.')}
      }
      if(goal.catalog && web.length) notes.push(...catalogWarnings(web,goal.nexus))
    }
    if(active.aborted || !current()) return
    const sources=[...matches.map(m=>m.source),...web]
    if(!goal && !sources.length && !notes.length){
      delete room.research
      return
    }
    const result=savedResearch({status:notes.length?'partial':'ready',sources},!!projectId)!
    if(result.sources.some(s=>s.stale)) notes.push('Some dates are old or unknown.')
    if(direct) notes.unshift('Official metadata read directly. Compatibility and release integrity remain unverified.')
    const localOnly=new Set(matches.filter(m=>!m.share).map(m=>m.source.excerpt))
    if(localOnly.size) notes.push('Unshared briefs stay on desktop.')
    if(notes.length) result.note=notes.join(' ').slice(0,240)
    room.research=result
    if(researcher && !direct && web.length) suppliers.set(result,researcher)
    if(direct) directs.add(result)
    changed()
    // A skipped public check must not turn an archive match into verification.
    const localFallback=goal && !web.length
    const shared=result.sources.filter(s=>s.kind==='web' || (!localFallback && !localOnly.has(s.excerpt)))
    const evidence:Research={...result,sources:shared}
    if(shared.length<result.sources.length) evidence.status=shared.length?'partial':'unavailable'
    if(options.chair) reviewed.set(result,{chair:options.chair.id,host,project:projectId,evidence})
    return evidence
  }finally{
    active.removeEventListener('abort',cancel)
    if(pending.get(room)===controller) pending.delete(room)
  }
}
