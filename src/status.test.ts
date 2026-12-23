import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { restore, type Room } from './meeting.ts'
import { meetingStatus } from './status.ts'
import { mobileView, openViewer } from './mobile.ts'
import { sendPlan } from './execution.ts'
import { advisorsName, type Message } from './protocol.ts'

const ask:Message={by:'you',text:'Which day suits the book swap?',at:1}
const view:Message={by:'codex',text:'Saturday suits families.',phase:'opening',at:2}
const question:Message={by:'chair',chairName:'Atlas',at:3,outcome:'waiting',text:'Which budget applies to you?'}
const plan:Message={by:'chair',chairName:'Atlas',at:4,outcome:'decided',summary:true,text:'Recommendation — Choose Saturday.\nNext action — Reserve the room.'}
// Advice whose reason nobody checked. It is an answer, and Send stays on hold.
const answer:Message={...plan,text:'Recommendation — Saturday, because the library is quieter then.\nNext action — Reserve the room.'}
const room=(messages:Message[],extra:Partial<Room>={})=>restore({sessionId:'s',people:['codex','claude'],web:false,messages,...extra},['codex','claude'])
const labels=['open','waiting','research','decided','ready','archived'] as const

test('the status has four values and follows the meeting',()=>{
  assert.equal(meetingStatus(room([])),'Discussing')
  assert.equal(meetingStatus(room([ask,view])),'Discussing')
  assert.equal(meetingStatus(room([ask,view,question])),'Needs you')
  assert.equal(sendPlan(room([ask,view,plan])).problem,undefined)
  // A plan that could be sent is still a finished answer. It needs the host only once a send is started.
  assert.equal(meetingStatus(room([ask,view,plan])),'Done')
  for(const state of [undefined,'ready'] as const) assert.equal(meetingStatus(room([ask,view,plan],{state}),'approving'),'Needs you')
  assert.equal(meetingStatus(room([ask,view,plan],{state:'ready'})),'Done')
  assert.ok(sendPlan(room([ask,view,answer])).problem)
  assert.equal(meetingStatus(room([ask,view,answer])),'Done')
  assert.equal(meetingStatus(room([ask,view,answer,{by:'you',text:'What about Sunday?',at:5}])),'Discussing')
})

test('live work comes first and an idle report changes nothing',()=>{
  for(const messages of [[ask],[ask,view,question],[ask,view,plan],[ask,view,answer]]){
    const r=room(messages)
    assert.equal(meetingStatus(r,'checking'),'Checking facts')
    for(const activity of ['running','paused'] as const) assert.equal(meetingStatus(r,activity),'Discussing')
    for(const activity of ['idle','full','retryChair','checkChair'] as const) assert.equal(meetingStatus(r,activity),meetingStatus(r))
  }
})

test('a label from an older version is kept, shows one of the four words and never touches a hold',()=>{
  for(const messages of [[ask,view],[ask,view,question],[ask,view,plan],[ask,view,answer]]) for(const state of labels){
    const saved=JSON.parse(JSON.stringify({...room(messages),state}))
    const r=restore(saved,['codex','claude'])
    assert.equal(r.state,state)
    const before=JSON.stringify(r)
    const word=meetingStatus(r)
    assert.ok(['Discussing','Checking facts','Needs you','Done'].includes(word),state)
    assert.equal(JSON.stringify(r),before,'reading the status writes nothing')
    if(state==='archived'){assert.equal(word,'Done');assert.ok(sendPlan(r).problem);continue}
    assert.deepEqual(sendPlan(r),sendPlan(room(messages)),state)
    if(messages.includes(question)) assert.equal(word,'Needs you',state)
    if(state==='open' || state==='waiting' || state==='research') assert.equal(word,meetingStatus(room(messages)),state)
  }
})

test('the phone shows the same status, including while a check runs and without controls',async()=>{
  for(const messages of [[ask],[ask,view,question],[ask,view,plan],[ask,view,answer]]) for(const activity of [undefined,'running','checking','approving'] as const)
    assert.equal(mobileView(room(messages),undefined,undefined,activity).status,meetingStatus(room(messages),activity))
  for(const permission of [undefined,{activity:'idle' as const,async control(){return true},async send(){return true}}]){
    const viewer=await openViewer(room([ask,view,answer]),()=>{},undefined,permission)
    try{
      const url=new URL(viewer.url)
      const stream=await fetch(url.origin+'/live',{headers:{Authorization:'Bearer '+url.hash.slice(1)},signal:AbortSignal.timeout(5000)})
      const reader=stream.body!.getReader()
      const read=async()=>JSON.parse(new TextDecoder().decode((await reader.read()).value))
      assert.equal((await read()).status,'Done')
      viewer.setActivity('checking')
      const checking=await read()
      assert.equal(checking.status,'Checking facts')
      // The page knows a check as a running meeting. A view-only phone knows it too and is allowed no control.
      assert.equal(checking.activity,'running')
      assert.equal(!!checking.editor?.stamp,!!permission)
      viewer.setActivity('approving')
      const approving=await read()
      assert.equal(approving.status,'Needs you')
      assert.equal(approving.activity,'idle')
      viewer.setActivity('idle')
      assert.equal((await read()).status,'Done')
    }finally{viewer.stop()}
  }
})

test('the chip is announced text with no control, and the Advisors name lives in one place',()=>{
  const read=(name:string)=>readFileSync(new URL(name,import.meta.url),'utf8')
  const html=read('./panel.html')
  assert.match(html,/<span class="outcome" id="meetingStatus" role="status"[^>]*><\/span>/)
  assert.doesNotMatch(html,/<select id="meetingStatus"|Set meeting status/)
  assert.match(html,/id="history"[\s\S]{0,300}id="archive"/)
  assert.equal(advisorsName,'Advisors')
  for(const file of ['./panel.html','./panel.ts','./worker.ts','./modelMenu.ts','./chairPanel.ts','./mobile.html','./providers.ts','./planApi.ts','./deepseek.ts','./chair.ts'])
    assert.doesNotMatch(read(file),/\bin People\b|'People'|>People</,file)
})
