import type {Room} from './meeting.ts'
import type {Review,ReviewSource} from './evidenceReview.ts'
import {lastHost,type ResearchSource} from './protocol.ts'
import {reviewApplies} from './evidenceGate.ts'
import {factSentence,recordFact,type Fact} from './facts.ts'
import {publicGoal} from './research.ts'
import {localDay} from './calendar.ts'

// A read receipt belongs to the host post. It is display evidence only. It
// cannot mark an advisor claim confirmed or add sources to a later review.
export type ReadReceipt={at:number;index:number;zone?:string;sources:ResearchSource[]}
const dated=(iso:string)=>/^\d{4}-\d\d-\d\d$/.test(iso) && Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso)
function during(day:string,at:number,end:number,zone?:string){
  // Older receipts only recorded a calendar day. Bound it by the possible
  // UTC offsets at the time of the meeting, independent of the viewer.
  if(zone===undefined) return day>=localDay(at-12*3600000,'UTC') && day<=localDay(end+14*3600000,'UTC')
  if(typeof zone!=='string' || !zone) return false
  try{return day>=localDay(at,zone) && day<=localDay(end,zone)}catch{return false}
}
function typed(source:ReviewSource,at:number,end:number,zone?:string){
  if(!source || source.supplier || source.direct===false || typeof source.read!=='string' || !dated(source.read) ||
    !during(source.read,at,end,zone)) return
  const fact=recordFact(source)
  if(!fact || (source.date!==undefined && (typeof source.date!=='string' || !dated(source.date) || Date.parse(source.date)>Date.parse(source.read)+86400000))) return
  if(source.excerpt?.includes(' Retrieved ') && !source.excerpt.includes(' Retrieved '+source.read+'.')) return
  if(fact.date && (source.stale || Date.parse(source.read)-Date.parse(fact.date)>30*86400000)) return
  return fact
}

export function receipt(messages:Room['messages'],review:Review,sources:ReviewSource[]):ReadReceipt|undefined{
  const index=lastHost(messages),at=messages[index]?.at
  if(!at || !review.at || at>review.at) return
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone
  const rows=sources.filter(s=>s.direct===true && typed(s,at,review.at!,zone)).map(({direct,...s})=>s)
  if(rows.length) return {index,at,zone,sources:rows}
}

// Previous builds saved the worker's read day, metadata receipt and exact
// generated excerpt in research. Model citations never receive a read day.
// Accept these together only for the original explicit comparison.
export function restoreReceipt(room:Room,review:Review,raw?:Partial<Room>){
  const old=raw?.review?.records
  const index=old?.index??lastHost(room.messages)
  const host=room.messages[index]
  if(!host?.at || host.by!=='you' || !host.dispatch?.debate || host.dispatch.access==='chat' ||
    !review.at || review.at<host.at || !publicGoal(host.text)?.official ||
    !reviewApplies(review,room.messages) || room.messages.slice(index+1).some(m=>m.by==='you' && m.newTopic)) return
  if(old && (old.at!==host.at || !Array.isArray(old.sources))) return
  const research=raw?.research
  if(!old && (!room.research?.note?.startsWith('Official metadata read directly. Compatibility and release integrity remain unverified.') ||
    !Array.isArray(research?.sources) || !['partial','ready'].includes(research.status))) return
  const rows=old?.sources??research!.sources
  const sources:ResearchSource[]=[]
  for(const row of rows){
    const fact=typed(row,host.at,review.at,old?.zone)
    if(!fact || !row.read) continue
    if(!old && row.excerpt!==factSentence(fact)+' Retrieved '+row.read+'.'+(fact.date?'':' No publication date supplied.')) continue
    sources.push({title:row.title,kind:'web',url:row.url,excerpt:row.excerpt,read:row.read,...(fact.date?{date:fact.date}:{})})
  }
  if(sources.length) return {index,at:host.at,sources,...(old?.zone?{zone:old.zone}:{})}
}
const dateText=(iso:string,year:boolean)=>new Date(iso).toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',...(year?{year:'numeric'}:{})})
export type CheckedRecord=Fact&{text:string;read:string;url:string;title:string;excerpt?:string}
export function checkedRecords(room:Room):CheckedRecord[]{
  const review=room.review
  if(!review || !reviewApplies(review,room.messages)) return []
  const records=review.records
  if(!records || !review.at || room.messages[records.index]?.at!==records.at ||
    room.messages.slice(records.index+1).some(m=>m.by==='you' && m.newTopic)) return []
  const valid=records.sources.flatMap(source=>{
    const fact=typed(source,records.at,review.at!,records.zone)
    return fact && source.url && source.read?[{...fact,read:source.read,url:source.url,title:source.title,excerpt:source.excerpt}]:[]
  })
  return valid.filter(f=>valid.filter(other=>other.kind===f.kind).length===1).map(f=>{
    const release=valid.find(r=>r.kind==='release')
    const parts=f.version.split('.').map(Number)
    const behind=f.kind==='catalog' && release && (release.version.split('.').map((n,i)=>Number(n)-parts[i]).find(Boolean)??0)>0
    if(behind || f.read!==localDay(Date.now(),records.zone)){
      const text=f.kind==='release'?'GitHub marked v'+f.version+' as the latest release':'The Orca catalog listed '+f.version
      return {...f,text:'Saved read, '+dateText(f.read,true)+' — '+text+(f.date?' ('+dateText(f.date,true)+')':'')+'.'}
    }
    const day=f.date?dateText(f.date,true):'read '+dateText(f.read,false)
    const text=f.kind==='release'?'GitHub marks v'+f.version+' as the latest release':'The Orca catalog lists '+f.version
    return {...f,text:text+' ('+day+').'}
  })
}
