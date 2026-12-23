import type { Room } from './meeting.ts'
import { claimLimit } from './evidenceReview.ts'
import { positionMessages } from './advice.ts'
import { keepCard } from './pageProof.ts'
import { capReply, type Message } from './protocol.ts'

// Orca refuses a panel message that holds an undefined field or is larger than 64 KiB, before the worker sees it.
// One stored value may hold 256 KiB. Requests that can grow with a meeting are therefore sent as plain JSON, and
// a larger one travels as numbered pieces of text that the worker puts together again.
const direct=40_000,piece=15_000
export const pieceLimit=piece*2,piecesLimit=80,storedLimit=262_000
const bytes=(text:string)=>new TextEncoder().encode(text).byteLength
const id=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')

type Large='room.commit'|'room.archiveEdit'|'room.archiveSave'
type Requests=import('orca').PluginRequests
export async function sendRequest<N extends Large>(name:N,input:Requests[N]['input']):Promise<Requests[N]['output']>{
  const text=JSON.stringify(input)
  if(bytes(text)<=direct) return orca.plugin.request(name,JSON.parse(text)) as Promise<Requests[N]['output']>
  // The u flag keeps a character that takes two code units in one piece.
  const pieces=text.match(new RegExp('[\\s\\S]{1,'+piece+'}','gu'))!
  const upload=id()
  for(const [index,part] of pieces.entries()) await orca.plugin.request('room.piece',{id:upload,index,total:pieces.length,text:part})
  return orca.plugin.request('room.joined',{id:upload,name}) as Promise<Requests[N]['output']>
}

// The start of a message, a visible mark, and the source lines that checked facts rely on.
const sourceLine=(line:string)=>/^\s*source:/i.test(line)
function shortened(text:string,over:number,least:number,sources=true){
  const lines=text.split('\n'),said=lines.filter(l=>!sourceLine(l)).join('\n')
  if(!sources && text.length>least)return capReply(text,false,Math.max(least,text.length-over-20))
  return said.length>least?[capReply(said,false,Math.max(least,said.length-over-20)),...lines.filter(sourceLine)].join('\n'):text
}
// The record to store. Claim rows that a restart would not read back give way first, then the text of the oldest
// replies. The final positions, the last Atlas reply and the host's own words follow only when that is not enough.
// The card and its full answer stay. Page checks go last. A check without its excerpts approves nothing.
export function storable(room:Room):{payload:string;trimmed:boolean;checks?:true}{
  let payload=JSON.stringify(room)
  if(bytes(payload)<=storedLimit) return {payload,trimmed:false}
  const copy={...room}
  if(copy.review) copy.review={...copy.review,findings:copy.review.findings.slice(0,2*claimLimit)}
  payload=JSON.stringify(copy)
  let over=bytes(payload)-storedLimit
  if(over<=0) return {payload,trimmed:false}
  // Some room, so that reopening and saving again does not shorten more.
  over+=1000
  const positions=positionMessages(room),answer=room.messages.filter(m=>m.by==='chair').at(-1)
  const older=(m:Message)=>m.by!=='you' && m!==answer && !positions.includes(m)
  copy.messages=[...room.messages]
  const shorten=(which:(m:Message)=>boolean,least:number,sources=true)=>room.messages.forEach((m,i)=>{
    if(over<=0 || !which(m))return
    const now=copy.messages[i],text=shortened(now.text,over,least,sources)
    over-=bytes(JSON.stringify(now.text))-bytes(JSON.stringify(text))
    copy.messages[i]={...now,text}
  })
  shorten(older,400)
  shorten(m=>positions.includes(m),4000)
  shorten(m=>positions.includes(m),400)
  shorten(()=>true,400)
  keepCard(room,copy)
  payload=JSON.stringify(copy)
  if(bytes(payload)<=storedLimit) return {payload,trimmed:true}
  shorten(()=>true,400,false)
  for(const key of ['factCheck','pageReview'] as const){
    const check=copy[key]
    if(check?.pages) copy[key]={topic:check.topic,at:check.at,reason:'unavailable'}
  }
  return {payload:JSON.stringify(copy),trimmed:true,...(copy.factCheck?.reason==='unavailable' || copy.pageReview?.reason==='unavailable'?{checks:true}:{})}
}

// Meeting history is written by the panel itself while it is small, as before.
export async function storeArchive(key:string,room:Room){
  if(bytes(JSON.stringify(room))<=direct) return orca.storage.set(key,room)
  await sendRequest('room.archiveSave',{key,room})
}
