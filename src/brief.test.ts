import { assert, test } from 'orca/testing'
import { brief, handoff, matchingMessages, planResult, planSections, title } from './brief.ts'
import { mobileView } from './mobile.ts'
import { archive, decisionReference, matchesArchive } from './archives.ts'
import { restore } from './meeting.ts'
import type { Message } from './protocol.ts'

const messages:Message[] = [
  {by:'you',text:'@Atlas, which plan?'},
  {by:'opencode',model:'opencode/deepseek-v4.1-flash-free',text:'I prefer plan [A].'},
  {by:'chair',chairName:'Atlas',summary:true,text:'Plan [A] reduces costs.'},
  {by:'gemini',newTopic:true,text:'A different question.'}
]

test('retrying an archive after late usage saves one copy but preserves later edits',async()=>{
  const room=restore({messages:structuredClone(messages),notes:'First draft'},[])
  const snapshots=new Map<string,typeof room>()
  const write=async(key:string,value:typeof room)=>{snapshots.set(key,value)}
  const failed=await archive(room,async()=>{throw Error('disk unavailable')}).then(()=>false,()=>true)
  assert.ok(failed)
  await archive(room,write)
  room.usage=[{name:'Claude',model:'',requests:1,failed:0,tokens:15,reported:0,priced:0}]
  await archive(room,write)
  assert.equal(snapshots.size,1)
  room.notes='Updated notes'
  await archive(room,write)
  room.pins.push(1)
  await archive(room,write)
  room.messages.push({by:'you',text:'Another question'})
  await archive(room,write)
  assert.equal(snapshots.size,4)
  const original=[...snapshots.values()][0]
  assert.equal(original.notes,'First draft')
  assert.equal(original.messages.length,messages.length)
  assert.deepEqual(original.pins,[])
  await archive(structuredClone(room),write)
  assert.equal(snapshots.size,5)
})

test('chat search finds names as displayed, including a named chair and an OpenCode model',()=>{
  assert.deepEqual(matchingMessages(messages,' AtLaS '),[0,2])
  assert.deepEqual(matchingMessages(messages,'deepseek'),[1])
  assert.deepEqual(matchingMessages(messages,'opencode'),[])
})
test('chat search returns one result per message across topics and treats the query literally',()=>{
  assert.deepEqual(matchingMessages(messages,' '),[])
  assert.deepEqual(matchingMessages(messages,'[a]'),[1,2])
  assert.deepEqual(matchingMessages(messages,'.'),[1,2,3])
  assert.deepEqual(matchingMessages(messages,'a'),[0,1,2,3])
})

test('history searches local notes while a reference contains only the visible brief without active mentions or links',()=>{
  const room=restore({sessionId:'one',name:'Book swap',notes:'private raffle',messages:[
    {by:'you',text:'Pick a room'},
    {by:'chair',chairName:'Atlas',summary:true,text:'Library. @Claude https://example.org'}
  ]},[])
  assert.equal(title(room),'Book swap')
  assert.equal(restore(room,[]).sessionId,'one')
  assert.ok(matchesArchive(room,'atlas BOOK raffle'))
  assert.ok(!matchesArchive(room,'unrelated'))
  const reference=decisionReference(room)
  assert.match(reference,/Library/)
  assert.ok(!/private|Pick a room|@Claude|https:\/\//.test(reference))
  assert.equal(decisionReference({...room,messages:[...room.messages,{by:'you',newTopic:true,text:'New topic'}]}),'')
})

test('older chair questions stay unresolved in active and archived plans, exports and phone views',()=>{
  const question='How wide is the shelf?'
  for(const state of [undefined,'archived']) for(const summary of [true,false]){
    const room=restore({state,messages:[
      {by:'you',text:'Choose a size'},
      {by:'chair',chairName:'Atlas',summary,text:question}
    ]},[])
    assert.equal(planResult(room),room.messages[1])
    const decision=mobileView(room).decision!
    assert.equal(decision.source,1)
    assert.equal(decision.sections[0].label,'Unresolved questions')
    assert.equal(decision.sections[0].text,question)
    assert.ok(decision.sections.find(s=>s.label==='Recommendation')?.missing)
    assert.ok(!brief(room).includes('## Recommendation · Atlas'))
    for(const text of [brief(room),handoff(room)]) assert.ok(text.includes('Unresolved questions\n\n'+question))
  }
})

test('plans retain legacy evidence, distinguish gaps and lead with unresolved blockers',()=>{
  const sections=planSections({by:'chair',text:'Recommendation — Park\nEvidence: Trees\nNext step - Check shade.'})
  assert.deepEqual(sections.map(s=>s.label),['Recommendation','Supporting evidence','Disagreements','Unresolved questions','Next action'])
  assert.equal(sections[1].text,'Trees')
  assert.equal(sections[2].missing,true)
  assert.equal(sections[4].text,'Check shade.')
  const waiting=planSections({by:'chair',text:'How many seats?',outcome:'waiting'})
  assert.equal(waiting[0].label,'Unresolved questions')
  assert.equal(waiting[0].text,'How many seats?')
  assert.equal(waiting[1].missing,true)
})
