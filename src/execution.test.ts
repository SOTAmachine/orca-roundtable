import {scenario,examples} from '../qa/passages.ts'
import { assert, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { randomUUID } from 'node:crypto'
import { registerMeetingStore } from './meetingStore.ts'
import { pendingQuestion } from './outcomes.ts'
import { sendPlan, draftProblem, executionPlan, payload } from './execution.ts'
import { restore } from './meeting.ts'
import type { Message } from './protocol.ts'

const question='Which date do you prefer?'
const chair:Message={by:'chair',chairName:'Moderator',text:question,outcome:'waiting'}
const decision:Message={...chair,outcome:'decided',summary:true,text:'Recommendation — Try Friday\nNext step — Check the calendar.'}
function meeting(){
  return restore({sessionId:'fixture',name:'Demo',state:'decided',notes:'PRIVATE',pins:[1],messages:[
    {by:'you',text:'Previous topic',at:1},{by:'claude',text:'Hidden pin'},
    {by:'you',newTopic:true,text:'Find a date',at:2},{by:'codex',text:'Full transcript marker'},
    {by:'you',text:'Only in May'},decision]},[])
}

test('waiting needs a current chair ask, not an optional issue, stale turn or saved label',()=>{
  const waiting=(...messages:Message[])=>pendingQuestion({state:'waiting',messages})
  assert.equal(waiting(chair),question)
  assert.equal(waiting({...chair,outcome:undefined}),question)
  assert.equal(waiting({...chair,text:'Recommendation — Friday\nUnresolved questions — '+question}),question)
  for(const message of [decision,{...chair,error:true},{...chair,earlierReview:true},
    {...chair,text:'Optional — Do you want alternatives?'},{...chair,text:'Unresolved questions — Might it rain?'},
    {...chair,outcome:'decided' as const,text:'Unresolved questions — Which date do you prefer?'},
    {by:'you' as const,text:'Monday'},{by:'you' as const,text:'/topic Change plans',newTopic:true}]){
    assert.equal(waiting(chair,message),'')
  }
  // A label saved by an older version cannot hide a real question. Archiving closes it.
  for(const state of ['open','research','decided','ready'] as const) assert.equal(pendingQuestion({messages:[chair],state}),question,state)
  assert.equal(pendingQuestion({messages:[chair],state:'archived'}),'')
})

test('execution uses the current brief only, flags unresolved issues and blocks missing or stale plans',()=>{
  const room=meeting()
  const {draft}=executionPlan(room)
  assert.ok(draft.includes('Find a date') && draft.includes('Only in May') && draft.includes('Check the calendar'))
  assert.ok(!/PRIVATE|Previous topic|Hidden pin|Full transcript marker/.test(draft))
  assert.ok(executionPlan({...room,state:'archived'}).problem)
  // A saved label neither creates a hold nor clears a real one.
  for(const state of ['open','waiting','research','decided','ready'] as const){
    assert.deepEqual(sendPlan({...room,state}),sendPlan(room),state)
    assert.deepEqual(executionPlan({...room,state}),executionPlan(room),state)
    assert.ok(sendPlan({...room,state,messages:[...room.messages,chair]}).problem,state)
  }
  for(const message of [chair,{...chair,outcome:'research' as const},{...decision,earlierReview:true},
    {by:'you' as const,text:'Updated constraint'},{by:'you' as const,text:'/topic New',newTopic:true}]){
    assert.ok(executionPlan({...room,state:'ready',messages:[...room.messages,message]}).problem)
  }
  assert.ok(executionPlan({...room,messages:[]}).problem)
  room.messages.push({...decision,text:decision.text+'\nUnresolved questions — Confirm headcount.'})
  assert.ok(executionPlan(room).warning)
  room.messages.push({...decision,text:decision.text+'\nEvidence — password=privateExample'})
  assert.ok(!executionPlan(room).draft.includes('privateExample'))
  assert.ok(draftProblem(executionPlan(room).draft))
  room.messages.push({...decision,text:decision.text+'\n-----BEGIN PRIVATE KEY-----\nsensitiveExample\n-----END PRIVATE KEY-----'})
  assert.ok(!executionPlan(room).draft.includes('sensitiveExample'))
  for(const text of ['\nBearer abcdefg','\napi_key: key','\nhttps://name:pass@example.org','\ndata:image/png;base64,xyz','\u0000','x'.repeat(11000)])
    assert.ok(draftProblem(draft+text))
  assert.ok(draftProblem(draft.split('## Next action')[0]))
})

function fixture(){
  const room={...meeting(),revision:'one'}
  const records=new Map<string,any>([['meeting-v1',room]])
  const id=randomUUID(),requestId=randomUUID()
  const agent={kind:'chat',orcaSessionId:id,hostId:'local',worktreeId:'repo::workspace',agent:'codex',
    paneKey:'pane',title:'Calendar',state:'done',updatedAt:1}
  const peer={orcaSessionId:id,paneKey:'pane',agentType:'codex',state:'done',taskTitle:''}
  const workspace={worktreeId:agent.worktreeId,workspaceKind:'git',hostId:'local',address:{environment:'local'},
    isArchived:false,repo:'Demo',displayName:'main',path:'/demo',worktreeInstanceId:'instance',agents:[peer]}
  const sent:string[][]=[]
  const flags={failSave:false,failSend:false,wrongReceipt:false,duplicate:false,unavailable:false}
  const handlers:Record<string,Function>={}
  const storage={get:async(k:string)=>structuredClone(records.get(k)),set:async(k:string,v:any)=>{
    if(flags.failSave) throw Error('disk unavailable')
    records.set(k,structuredClone(v))
  }}
  const restart=()=>registerMeetingStore({storage,panels:{handle:(n:string,f:Function)=>handlers[n]=f}} as unknown as OrcaWorkerApi,
    async args=>{
      if(args[1]==='chats') return {chats:[{id}]}
      if(args[1]==='ps') return {worktrees:[workspace],truncated:false}
      if(args[1]==='list') return {agents:[agent],truncated:flags.unavailable}
      if(args[1]==='show') return {...agent,places:flags.duplicate?[agent,agent]:[agent]}
      if(args[1]!=='send') throw Error('Unexpected command')
      sent.push(args)
      if(flags.failSend) throw Error('lost response')
      return {status:'accepted',receipt:{orcaSessionId:flags.wrongReceipt?randomUUID():id,requestId}}
    })
  restart()
  const request=(name:string,data:any,panel='desktop')=>handlers['room.execution'+name](data,
    {panel:{id:panel,contributionId:'roundtable'},signal:new AbortController().signal})
  const review=(panel?:string)=>request('Review',{revision:room.revision,session:room.sessionId},panel)
  const confirm=(r:any,panel?:string,target=id)=>request('Send',{ticket:r.ticket,draft:r.draft,approved:true,target},panel)
  return {room,records,id,requestId,agent,peer,workspace,flags,sent,restart,review,confirm,request}
}

test('one dispatch across concurrent panels, double click, restart, relabel and reopened archive',async()=>{
  const f=fixture()
  const a=await f.review(),b=await f.review('second')
  assert.equal(f.sent.length,0)
  const results=await Promise.all([f.confirm(a),f.confirm(a),f.confirm(b,'second')])
  assert.deepEqual(f.sent,[['agent','send',f.id,payload(a.draft)]])
  assert.ok(results.some(r=>r.receipt?.requestId===f.requestId))
  f.restart()
  Object.assign(f.room,{state:'ready',sessionId:'reopened',revision:'new'})
  const again=await f.review()
  assert.equal(again.receipt.state,'sent')
  assert.ok(!again.ticket)
  assert.ok(!JSON.stringify([...f.records.values()].slice(1)).includes('Only in May'))
  assert.equal(f.sent.length,1)
})

test('only the reviewed panel, version, eligible target and explicit approval can send',async()=>{
  for(const change of ['panel','revision','approval','replacement','moved','busy','duplicate','worker','target','stale','title','save','secret']){
    const f=fixture()
    const offer=await f.review()
    if(change==='revision') f.room.revision='later'
    if(change==='replacement') f.room.sessionId='another'
    if(change==='stale') f.room.messages.push({by:'you',text:'Wait'})
    if(change==='moved') f.workspace.worktreeInstanceId='recreated'
    if(change==='duplicate') f.flags.duplicate=true
    if(change==='busy') f.agent.state='working'
    if(change==='title') f.agent.title='Different chat'
    if(change==='worker') f.peer.taskTitle='Supervised worker'
    if(change==='save') f.flags.failSave=true
    if(change==='secret') offer.draft+='\ntoken=example'
    const result=change==='approval'?await f.request('Send',{...offer,target:f.id,approved:false}):
      await f.confirm(offer,change==='panel'?'different':'desktop',change==='target'?randomUUID():f.id)
    assert.ok(result.error,change)
    assert.equal(f.sent.length,0,change)
  }
})

test('chat discovery fails closed for folders, remote or archived workspaces and recovers after refresh',async()=>{
  const f=fixture()
  f.room.chairId=randomUUID()
  assert.ok((await f.review()).problem)
  f.room.chairId=''
  f.room.sessionId=f.id
  assert.ok((await f.review()).problem)
  f.room.sessionId='fixture'
  f.flags.unavailable=true
  assert.ok((await f.review()).problem)
  f.flags.unavailable=false
  f.workspace.workspaceKind='folder-workspace'
  assert.ok((await f.review()).problem)
  f.workspace.workspaceKind='git'
  f.workspace.isArchived=true
  assert.ok((await f.review()).problem)
  f.workspace.isArchived=false
  f.agent.hostId='remote'
  assert.ok((await f.review()).problem)
  f.agent.hostId='local'
  const result=await f.confirm(await f.review())
  assert.equal(result.receipt.state,'sent')
})

test('unknown delivery or mismatched receipt stays locked without automatic retries',async()=>{
  for(const flag of ['failSend','wrongReceipt'] as const){
    const f=fixture()
    f.flags[flag]=true
    const result=await f.confirm(await f.review())
    assert.equal(result.receipt.state,'pending')
    f.restart()
    assert.equal((await f.review()).receipt.state,'pending')
    assert.equal(f.sent.length,1)
  }
})

test('checked delivery reaches the final validator once for each discussion format',async()=>{
  const {room}=await scenario(examples[0])
  for(const mode of ['adaptive','fixed','chat']){
    const f=fixture()
    const copy=structuredClone(room)
    if(mode!=='adaptive'){
      delete copy.review
      delete copy.adaptive
      copy.format=mode==='chat'?'chat':'debate'
      copy.length='fixed'
      copy.pageReview=copy.factCheck
      delete copy.factCheck
    }
    Object.assign(f.room,copy,{state:'open'})
    const offer=await f.review()
    assert.ok(offer.ticket,mode+' '+offer.problem)
    assert.equal(draftProblem(offer.draft),'')
    assert.equal(offer.sources.length,2)
    assert.ok(offer.warning.includes('may be wrong'))
    assert.equal((await f.confirm(offer)).receipt.state,'sent')
    assert.ok((await f.confirm(offer)).error)
    assert.deepEqual(f.sent,[['agent','send',f.id,payload(offer.draft)]])
  }
})
test('approval binds text, evidence, topic and the last reviewed contribution',async()=>{
  const {room}=await scenario(examples[0])
  for(const change of ['text','same revision','earlier','follow-up','summary','conflict','failed','missing']){
    const f=fixture()
    Object.assign(f.room,structuredClone(room),{state:'open'})
    const offer=await f.review()
    assert.ok(offer.ticket)
    const pages=f.room.factCheck!.pages!
    if(change==='text')offer.draft+=' Extra unverified claim.'
    if(change==='same revision')pages.rows[0].before='Changed context'
    if(change==='earlier')f.room.messages[0].text='Another topic'
    if(change==='follow-up')f.room.messages.push({by:'claude',text:'Extra storage costs $8.'})
    if(change==='summary')f.room.messages.push({...decision,text:'Recommendation — Storage costs $8.'})
    if(change==='conflict')pages.rows[0].verdict='contradicts'
    if(change==='failed')pages.stop='review'
    if(change==='missing')pages.rows.pop()
    assert.ok((await f.confirm(offer)).error,change)
    assert.equal(f.sent.length,0)
  }
})
