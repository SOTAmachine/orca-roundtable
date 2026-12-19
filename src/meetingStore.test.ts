import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { registerMeetingStore } from './meetingStore.ts'
import { restore, capacity } from './meeting.ts'
import { boardFrom, libraryKey } from './project.ts'

const key='meeting-v1'
const panel={panel:'roundtable'}

test('stale cost and saved board edits cannot restore deleted project memory',async()=>{
  const projects=[{id:'one',name:'Book swap',context:'Private project background'}]
  const board=boardFrom({...meeting(),name:'Review',format:'chat',focus:'all'})
  const host=mockHost({storage:{[libraryKey]:{projects,boards:[]}}})
  const worker=await mountWorker({default:registerMeetingStore},{host})
  try{
    const updates=await Promise.all([
      worker.request('room.libraryCommit',{section:'projects',expected:projects,value:[]},panel),
      worker.request('room.libraryCommit',{section:'rate',expected:null,value:0.15},panel),
      worker.request('room.libraryCommit',{section:'boards',expected:[],value:[board]},panel)
    ])
    assert.ok(updates.every(update=>!update.changed))
    const stale=await worker.request('room.libraryCommit',{section:'projects',expected:projects,
      value:[{...projects[0],context:'Stale change'}]},panel)
    assert.ok(stale.changed)
    assert.deepEqual(host.data().storage[libraryKey],{projects:[],boards:[board],rate:0.15})
    assert.ok(!(await worker.request('room.libraryCommit',{section:'rate',expected:0.15,value:null},panel)).changed)
    assert.deepEqual(host.data().storage[libraryKey],{projects:[],boards:[board]})
  } finally {await worker.deactivate()}
})
function meeting() {
  return restore({sessionId:'original',people:['claude','codex'],notes:'Remember the park',
    messages:[{by:'you',text:'Where should we meet?',at:1}]},['claude','codex'])
}

test('competing panel saves preserve the first committed notes and reject a stale replacement',async()=>{
  const room=meeting()
  const host=mockHost({storage:{[key]:room}})
  const worker=await mountWorker({default:registerMeetingStore},{host})
  try {
    const first=worker.request('room.commit',{expected:'original',room:{...room,notes:'New notes'}},panel)
    const second=worker.request('room.commit',{expected:'original',room:{...room,sessionId:'replacement'}},panel)
    const [result,stale]=await Promise.all([first,second])
    assert.ok('revision' in result)
    assert.deepEqual(stale,{changed:true})
    assert.deepEqual(host.data().storage[key],{...room,notes:'New notes',revision:result.revision})
    const update=await worker.request('room.commit',{expected:result.revision,room:{...room,notes:'Next edit'}},panel)
    assert.ok('revision' in update && update.revision!==result.revision)
    assert.deepEqual(await worker.request('room.commit',{expected:result.revision,room},panel),{changed:true})
    assert.deepEqual(host.data().storage[key],{...room,notes:'Next edit',revision:update.revision})
  } finally {await worker.deactivate()}
})

test('legacy meetings without a session ID migrate on edit and stale panels stay blocked after worker restart',async()=>{
  const room=meeting()
  delete room.sessionId
  const host=mockHost({storage:{[key]:room}})
  const plugin={default:registerMeetingStore}
  let worker=await mountWorker(plugin,{host})
  try {
    const result=await worker.request('room.commit',{expected:null,room},panel)
    assert.ok('revision' in result)
    await worker.deactivate()
    worker=await mountWorker(plugin,{host})
    assert.deepEqual(await worker.request('room.commit',{expected:null,room:{...room,notes:'Old'}},panel),{changed:true})
    assert.deepEqual(host.data().storage[key],{...room,revision:result.revision})
  } finally {await worker.deactivate()}
})

test('a rejected write does not break the save queue or replace the active meeting',async()=>{
  const room=meeting()
  const host=mockHost({storage:{[key]:room}})
  const worker=await mountWorker({default:registerMeetingStore},{host})
  try {
    const bad={...room,messages:Array(capacity+1).fill(room.messages[0])}
    const rejected=await worker.request('room.commit',{expected:'original',room:bad},panel).then(()=>false,()=>true)
    assert.ok(rejected)
    assert.deepEqual(host.data().storage[key],room)
    const result=await worker.request('room.commit',{expected:'original',room},panel)
    assert.ok('revision' in result)
  } finally {await worker.deactivate()}
})

test('the worker saves a full transcript and private notes without returning either to the caller',async()=>{
  const room=meeting()
  room.messages=Array.from({length:capacity},(_,i)=>({by:'you',text:String(i).padEnd(4000,'a')}))
  room.notes='n'.repeat(10000)
  const worker=await mountWorker({default:registerMeetingStore})
  try{
    const result=await worker.request('room.commit',{expected:null,room},panel)
    assert.deepEqual(Object.keys(result),['revision'])
    assert.ok('revision' in result)
    assert.deepEqual(worker.host.data().storage[key],{...room,revision:result.revision})
  } finally {await worker.deactivate()}
})
