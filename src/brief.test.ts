import { assert, test } from 'orca/testing'
import { brief, handoff, matchingMessages, planResult, planSections, title } from './brief.ts'
import { mobileView } from './mobile.ts'
import { archive, decisionReference, matchesArchive } from './archives.ts'
import { restore } from './meeting.ts'
import { briefLabel, chairResult } from './outcomes.ts'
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

test('an unchanged reopened archive survives reload without duplication, while edited copies are preserved',async()=>{
  const key='archive-v1-123-'+ 'a'.repeat(32)
  const initial=restore({messages,sessionId:'first',projectId:'private'},[])
  const copy=restore({...initial,sessionId:'second',projectId:undefined,archiveSource:key},[])
  let writes=0
  const persist=()=>archive(copy,async()=>{writes++},async id=>id===key?initial:null)
  await persist()
  assert.equal(writes,0)
  copy.notes='New notes'
  await persist()
  assert.equal(writes,1)
})

test('a late chair verdict based on older evidence cannot override an advisor retry',()=>{
  const room=restore({messages:[{by:'you',text:'Choose'},
    {by:'claude',text:'New evidence'},
    {by:'chair',chairName:'Atlas',text:'Recommendation — North',outcome:'decided',earlierReview:true,summary:true}]},[])
  assert.equal(mobileView(room).status,'Open discussion')
  assert.equal(mobileView(room).decision?.earlier,true)
  assert.match(brief(room),/Earlier brief/)
  assert.match(handoff(room),/Review newer messages/)
})

test('bullets and standalone headings share labels and blocker status across all brief views',()=>{
  for(const prefix of ['- ','* ','### ','']) for(const separator of [' — ',': ','\n']){
    const question='Which region do you deploy to?'
    const text=['Recommendation','Supporting evidence','Disagreements','Uncertainty','Next action']
      .map((label,i)=>prefix+'**'+label+'**'+separator+['Choose A','Observed','Cost',question,'Confirm'][i]).join('\n')
    const result=chairResult('[[settled]] '+text)
    assert.equal(result.outcome,'waiting')
    const room=restore({messages:[{by:'you',text:'Deploy?'},{by:'chair',chairName:'Atlas',...result}]},[])
    const fields=planSections(room.messages[1])
    assert.deepEqual(fields.map(f=>f.text),[question,'Choose A','Observed','Cost','Confirm'])
    assert.deepEqual(mobileView(room).decision?.sections,fields)
    for(const view of [brief(room),handoff(room)]) for(const field of fields)
      assert.ok(view.includes(field.label+'\n\n'+field.text))
    assert.equal(chairResult('[[settled]] '+text.replace(question,'Optional: '+question)).outcome,'decided')
    assert.equal(chairResult('[[ask-host]] '+text.replace(question,'Optional: '+question)).outcome,'waiting')
    assert.equal(chairResult('[[settled]] '+text.replace('Uncertainty','Unresolved questions')).outcome,'waiting')
  }
  assert.equal(chairResult('[[settled]] Recommendation — Proceed.\nUncertainty — What is the long-term risk?').outcome,'decided')
})

test('hyphenated prose stays in its section and settled decisions distinguish direct blockers from optional questions',()=>{
  assert.equal(briefLabel('Evidence-based view'),null)
  assert.equal(briefLabel('Evidence -Observed')?.[2],'Observed')
  const sections=planSections({by:'chair',text:'Recommendation - Library\nEvidence-based view\nEvidence - Room size'})
  assert.equal(sections[0].text,'Library\nEvidence-based view')
  assert.equal(sections[1].text,'Room size')
  const brief='Recommendation — Library\nUnresolved questions — '
  for(const q of ['Do you prefer Saturday or Sunday?','Do you want the hall or the library?','Do you have a budget?',
    'Would you prefer an evening slot?','Can you confirm attendance?']){
    assert.equal(chairResult('[[settled]] '+brief+q).outcome,'waiting')
    for(const prefix of ['Optional: ','Non-blocking — ','Does not block: '])
      assert.equal(chairResult('[[settled]] '+brief+prefix+q).outcome,'decided')
    assert.equal(chairResult('[[research]] '+brief+q).outcome,'research')
    assert.equal(chairResult('[[ask-host]] '+brief+'Optional: '+q).outcome,'waiting')
  }
  for(const q of ['Do you have any questions?','Do you want more details?','Will parking be available?'])
    assert.equal(chairResult('[[settled]] '+brief+q).outcome,'decided')
})
