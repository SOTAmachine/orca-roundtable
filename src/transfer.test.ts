import test from 'node:test'
import assert from 'node:assert/strict'
import { archive } from './archives.ts'
import { restore, type Room } from './meeting.ts'
import { registerMeetingStore } from './meetingStore.ts'
import { readNexusComparison } from './nexusMetadata.ts'
import { sendRequest, storable } from './transfer.ts'

// The two rules Orca applies to a panel message before the worker sees it, and its limit for one stored value.
const holdsUndefined=(v:unknown):boolean=>v===undefined || !!v && typeof v==='object' && Object.values(v).some(holdsUndefined)
const size=(v:unknown)=>Buffer.byteLength(JSON.stringify(v))
function strict(value:unknown){
  if(holdsUndefined(value)) throw Error('input: Invalid input')
  if(size(value)>64_000) throw Error('message too large')
}
function world(){
  const records:Record<string,any>={},handlers:Record<string,any>={},sent:string[]=[]
  const set=async(k:string,v:unknown)=>{
    if(holdsUndefined(v)) throw Error('value: Invalid input')
    if(size(v)>262_144) throw Error('value exceeds 262144 bytes')
    records[k]=structuredClone(v)
  }
  registerMeetingStore({storage:{get:async(k:string)=>structuredClone(records[k])??null,set,delete:async(k:string)=>{delete records[k]}},
    panels:{handle:(name:string,handler:unknown)=>{handlers[name]=handler}}} as never,(async()=>{throw Error('Not used')}) as never)
  const as=(id:string)=>({storage:{set:async(k:string,v:unknown)=>{strict({k,v});await set(k,v)}},plugin:{request:async(name:string,input:unknown)=>{
    strict({name,input});sent.push(name)
    return handlers[name](structuredClone(input),{panel:{id,contributionId:'roundtable'},signal:new AbortController().signal})
  }}})
  return {records,sent,handlers,use(id:string){(globalThis as any).orca=as(id)}}
}
const at=1_800_000_000_000
function meeting(count:number,letter='m'):Room{
  const messages=Array.from({length:count},(_,i)=>i?{by:i%2?'codex':'claude',text:letter.repeat(4000/letter.length),at:at+i}:{by:'you',text:'Which kettle?',at,newTopic:true})
  return restore({messages,people:['codex','claude'],web:true,format:'debate',sessionId:'b'.repeat(32)},['codex','claude'])
}
const id=(n:number)=>String(n).repeat(32)

test('a reopened meeting with a page check can be archived',async()=>{
  const w=world();w.use('a')
  const saved={...meeting(3),factCheck:{topic:0,at,pages:{attempts:1,found:0,batch:false,rows:[],requests:0}}}
  const room=restore(JSON.parse(JSON.stringify(saved)),['codex','claude'])
  assert.ok(room.factCheck?.pages)
  room.name=undefined
  await archive(room)
  const [key]=Object.keys(w.records)
  assert.match(key,/^archive-v1-/)
  assert.equal(w.records[key].messages.length,3)
  assert.deepEqual(w.sent,[])
})

test('meetings larger than one Orca message save, repeat, conflict and archive',async()=>{
  const w=world()
  // Characters of two code units must never be split between pieces.
  const room=meeting(20,'🫖'),commit=(expected:string|null,n:number,notes='')=>sendRequest('room.commit',{expected,room:{...room,notes},writeId:id(n)})
  w.use('a')
  assert.deepEqual(await commit(null,1),{revision:id(1)})
  assert.deepEqual(w.records['meeting-v1'],{...JSON.parse(JSON.stringify(room)),notes:'',revision:id(1)})
  // The same write again confirms the first one. A lost answer is not a conflict.
  assert.deepEqual(await commit(null,1),{revision:id(1)})
  assert.deepEqual(await commit(id(1),2,'mine'),{revision:id(2)})
  w.use('b')
  assert.deepEqual(await commit(id(1),3,'theirs'),{changed:true})
  assert.equal(w.records['meeting-v1'].notes,'mine')
  await archive(room)
  const key=Object.keys(w.records).find(k=>k.startsWith('archive-v1-'))!
  assert.equal(w.records[key].messages.length,20)
  assert.deepEqual(await sendRequest('room.archiveEdit',{key,expected:w.records[key],name:'Kettles'}),{changed:false})
  assert.equal(w.records[key].name,'Kettles')
})

test('an interrupted or foreign upload stores nothing',async()=>{
  const w=world(),context={panel:{id:'a',contributionId:'roundtable'},signal:new AbortController().signal}
  const piece=(input:object,c=context)=>(async()=>w.handlers['room.piece']({id:id(4),index:0,total:2,text:'{}',...input},c))()
  await piece({})
  await assert.rejects(async()=>w.handlers['room.joined']({id:id(4),name:'room.commit'},context),/interrupted/)
  await piece({})
  await assert.rejects(piece({index:1},{...context,panel:{id:'b',contributionId:'roundtable'}}),/interrupted/)
  await assert.rejects(piece({index:3}),/interrupted/)
  await assert.rejects(piece({total:1000}),/interrupted/)
  await piece({total:1})
  await assert.rejects(async()=>w.handlers['room.joined']({id:id(4),name:'room.executionSend'},context),/interrupted/)
  assert.deepEqual(w.records,{})
})

test('claim rows give way first, then the text of the oldest replies, and page checks last',()=>{
  const room=meeting(60)
  assert.deepEqual(storable(room),{payload:JSON.stringify(room),trimmed:false})
  const findings=Array.from({length:400},(_,i)=>({id:'C'+(i+1),claim:'c'.repeat(200),by:'Codex',agent:'codex' as const,message:1,kind:'fact' as const,state:'unsupported' as const}))
  const pages={attempts:1,found:1,batch:true,rows:[{paragraph:'p'.repeat(30_000)}]} as never
  const claims=storable({...room,review:{status:'partial',findings,reviewers:[]}})
  assert.equal(claims.trimmed,false)
  assert.equal(JSON.parse(claims.payload).review.findings.length,12)
  const both=storable({...room,review:{status:'partial',findings,reviewers:[]},factCheck:{topic:0,at,pages}})
  assert.equal(both.trimmed,true)
  const kept=JSON.parse(both.payload)
  assert.deepEqual(kept.factCheck,{topic:0,at,pages})
  assert.equal(both.checks,undefined)
  const cut=kept.messages.filter((m:any)=>m.text.endsWith('… [shortened]')).length
  assert.ok(cut>0 && cut<8,String(cut))
  assert.deepEqual(kept.messages.map((m:any)=>m.text.endsWith('… [shortened]')),room.messages.map((_,i)=>i>0 && i<=cut))
  // Only when the discussion alone is not enough.
  const huge=storable({...room,factCheck:{topic:0,at,pages:{...pages as object,rows:[{paragraph:'p'.repeat(262_000)}]} as never}})
  assert.equal(huge.checks,true)
  assert.deepEqual(JSON.parse(huge.payload).factCheck,{topic:0,at,reason:'unavailable'})
  assert.ok(Buffer.byteLength(huge.payload)<=262_000)
  assert.ok(size(kept)<262_144)
})

test('an official read that finds nothing answers without an undefined record',async()=>{
  const answer=await readNexusComparison(new AbortController().signal,async()=>new Response('',{status:503}),1000,true)
  assert.equal(holdsUndefined(answer),false)
})
