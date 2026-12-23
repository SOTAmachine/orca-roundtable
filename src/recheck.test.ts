import { assert, test } from 'orca/testing'
import { adaptiveMeeting, recheckBlock, type AdaptiveRoom } from './adaptive.ts'
import { authors, baseline, directSupport, materialClaims, parseReview, resolveClaim, reviewPlan, type Claim, type ReviewSource } from './evidenceReview.ts'
import { evidenceHold } from './evidenceGate.ts'
import { executionPlan } from './execution.ts'
import { chairDiscussion, restore, type Job } from './meeting.ts'
import { atlasBrief } from './atlasView.ts'
import { composer, mobileView } from './mobile.ts'
import * as mobile from './mobile.ts'
import * as protocol from './protocol.ts'
import * as claimText from './claimText.ts'
import { readFileSync } from 'node:fs'
import type { Agent, Answer, ChairRequest, Message, Turn } from './protocol.ts'

// Recheck regressions. Synthetic text and in-memory callbacks only.
const people:Agent[]=['codex','claude']
const seats:Agent[]=['codex','claude','grok']
const py='Nexus requires Python 3.',win='Nexus supports Windows 10.'
const head='GitHub lists v0.3.6 as the latest stable release.',cat='The catalog lists 0.3.6 for sotamachine.roundtable.'
const day='2026-12-18',context='Should we upgrade the Nexus plugin for Orca?'
const rec=(excerpt:string,title='Nexus requirements',extra:Record<string,unknown>={}):ReviewSource=>({kind:'web',title,url:'https://example.org/requirements',date:day,excerpt,...extra} as ReviewSource)
const direct=[rec(head,'GitHub release · direct read',{direct:true,read:day,url:'https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.3.6'}),
  rec(cat,'Orca community catalog · direct read',{direct:true,read:day,url:'https://raw.githubusercontent.com/stablyai/orca-community-plugins/main/orca-catalog.json'})]
const claim=(text:string):Claim=>({id:'C1',text,agent:'codex',by:'Codex',message:1,kind:'fact',score:5,linked:true})
const host=(text:string,at=100,who=people,extra:Record<string,unknown>={})=>({by:'you',text,at,dispatch:{people:who,debate:true},...extra})
const advisor=(text:string,i=0)=>({by:seats[i],text,phase:'opening',at:101+i})
const chair=(text:string)=>({by:'chair',chairName:'Atlas',phase:'synthesis',outcome:'decided',summary:true,at:110,
  // What reads as advice or a stated unknown goes where a chair puts it. Anything else is offered as evidence.
  text:/^(?:I would|Whether|Check whether)/.test(text)?'Recommendation — Proceed with installation.\nUnresolved — '+text+'\nNext action — Install Nexus.':
    'Recommendation — Proceed with installation.\nSupporting evidence — '+text+'\nNext action — Install Nexus.'})
const room=(messages:unknown[],who=people,extra:Record<string,unknown>={})=>restore({sessionId:'s',people:who,web:true,chairId:'c',autoChair:true,notes:'',models:{},length:'adaptive',format:'debate',messages,...extra},who) as AdaptiveRoom
const empty={status:'reviewed',findings:[],reviewers:[],at:109}
const gate=(text:string,msgs:unknown[]=[],findings:unknown[]=[],topic='Should we install Nexus?')=>{
  const r=room([host(topic),...msgs,chair(text)])
  r.review={...empty,findings} as never
  return {hold:evidenceHold(r.review,r.messages),problem:executionPlan(r).problem,room:r}
}
const source=(name:string)=>readFileSync(new URL('./'+name,import.meta.url),'utf8')
// One reviewer verdict on one claim, checked by Nexus.
const verdict=(text:string,excerpt:string,label:'supported'|'contradicted',question='Should we upgrade Python?',extra:Record<string,unknown>={})=>{
  const r=room([host(question,100,seats),advisor(text),advisor('I would wait a week.',1),advisor('I would wait too.',2)],seats)
  const c=claim(text),s=rec(excerpt,'Nexus requirements',extra)
  const rows=parseReview({text:JSON.stringify([{claim:'C1',verdict:label,evidence:'E1',quote:excerpt}])},[c],[s],question)!
  return resolveClaim(r,c,rows,'claude')
}
type Sent={stage:string;agent:Agent;access:string;prompt:string}
// A whole Adaptive meeting with fake advisors. Nothing leaves the process.
async function run(o:{question?:string;web?:boolean;first?:string;second?:string;third?:string;note?:string|string[];noteAt?:'opening'|'challenge'|'chair';source?:ReviewSource;label?:string
  advice?:string;who?:Agent[];long?:number;search?:Answer;quote?:string}={}){
  const who=o.who ?? seats
  const r=room([host(o.question ?? 'Should we upgrade Python?',100,who)],who,{web:o.web ?? true})
  const job:Job={people:who,summary:false,debate:true,chair:{id:'c',name:'Atlas',agent:'claude'}}
  const sent:Sent[]=[],asked:ChairRequest[]=[]
  let noted=false
  const add=()=>{
    if(noted || !o.note) return
    noted=true
    for(const text of [o.note].flat()) r.messages.push({by:'you',at:107,note:'pending',text} as Message)
  }
  const reply=async (turn:Turn,_s:AbortSignal,_c?:unknown,kind?:string):Promise<Answer>=>{
    const p=turn.prompt
    const stage=kind==='discussion'?(p.includes('Anonymous peer review')?'challenge':'opening'):kind ?? ''
    sent.push({stage,agent:turn.agent,access:turn.access ?? '',prompt:p})
    if(stage==='review') return {text:o.source?JSON.stringify([{claim:'C1',verdict:o.label ?? 'supported',evidence:'E1',quote:o.quote ?? o.source.excerpt}]):'[]'}
    if(stage==='recheck') return o.search ?? {searched:true,text:'[]'}
    // The note arrives once the last request of that step has gone out, so the step itself was sent before it.
    if((o.noteAt===stage || (!o.noteAt && stage==='challenge')) && sent.filter(t=>t.stage===stage).length===3) add()
    if(p.length>protocol.promptLimit(turn.agent)) return {error:'Invalid request.'}
    const filler=(text:string)=>o.long?(text+' '+'I would prefer a quiet week for it. '.repeat(90)).slice(0,o.long):text
    if(stage==='challenge') return {text:filler('I would still take a backup first.')}
    return {text:filler(turn.agent==='codex'?o.first ?? py:turn.agent==='claude'?o.second ?? 'I would wait a week.':o.third ?? o.second ?? 'I would wait a week.')}
  }
  const consult=async (request:ChairRequest)=>{
    asked.push(request)
    if(o.noteAt==='chair') add()
    return request.discussion.length>protocol.chairRoom+100?{error:'Invalid chair request.'}:{name:'Atlas',text:'[[settled]] '+(o.advice ?? 'Recommendation — Proceed with installation.\nNext action — Install Nexus.')}
  }
  const state=(await adaptiveMeeting({room:r,job,signal:new AbortController().signal,reply:reply as never,consult,changed:()=>{},research:o.web ?? true,sources:()=>o.source?[o.source]:[]}))!
  return {r,state,sent,asked}
}

test('R1 · a number is not a date, a failed check is not a refutation, and a scope word must be in the evidence',async()=>{
  // The day of the month, the month and the year of the source date are not figures the source states.
  for(const text of ['Nexus requires Python 12.','Nexus requires Python 20.','Nexus requires Python 2026.']){
    assert.notEqual(verdict(text,'Nexus requires Python 2.','supported').state,'confirmed',text)
    const m=await run({first:text,source:rec('Nexus requires Python 2.')})
    assert.ok(m.r.review!.findings.every(f=>f.state!=='confirmed'),text)
    assert.notEqual(m.state.stop,'settled',text)
    assert.ok(executionPlan(m.r).problem,text)
    assert.ok(executionPlan(restore(JSON.parse(JSON.stringify(m.r)),seats)).problem,text+' restored')
  }
  // A reviewer's quote confirms nothing, the same sentence included. It is shown, and the claim stays open.
  assert.equal(verdict(py,py,'supported').state,'reported')
  assert.notEqual(verdict('Nexus requires Python 3, as published on Dec 18, 2026.',py,'supported').state,'confirmed')
  assert.notEqual(verdict('Nexus requires Python 3, as published on Dec 17, 2026.',py,'supported').state,'confirmed')
  // A sentence about something else does not contradict the claim, whatever the reviewer called it.
  for(const quote of ['Nexus requires a license.','Nexus requires Python.','Nexus supports Python 3.','Orca requires Python 2.']){
    assert.notEqual(verdict(py,quote,'contradicted').state,'contradicted',quote)
  }
  const settled=await run({source:rec('Nexus requires a license.'),label:'contradicted'})
  assert.notEqual(settled.state.stop,'settled')
  assert.ok(executionPlan(settled.r).problem)
  // Nor does a reviewer's label refute anything, however real the conflict looks.
  assert.equal(verdict(py,'Nexus requires Python 2.','contradicted').state,'reported')
  assert.equal(verdict(py,'Nexus does not require Python 3.','contradicted').state,'reported')
  // The host naming Windows in the question does not make the record say Windows.
  const windows='Should we install Nexus on Windows?'
  for(const text of ['GitHub lists v0.3.6 as the latest stable release for Windows.','GitHub lists v0.3.6 as the latest stable release on Windows.',
    'GitHub lists v0.3.6 as the latest stable release for production.','GitHub lists v0.3.6 as the latest stable release for Linux.'])
    assert.equal(directSupport(claim(text),direct,windows),undefined,text)
  assert.ok(directSupport(claim(head),direct,windows))
  assert.notEqual(verdict('Nexus requires Python 3 on Windows.',py,'supported','Should we upgrade Python on Windows?').state,'confirmed')
  assert.notEqual(verdict('Nexus requires Python 3 for production.',py,'supported').state,'confirmed')
})

test('R1 property · no figure is confirmed by a different figure, whatever the source date',()=>{
  let checked=0
  for(let n=1;n<=31;n++) for(const m of [2,3,7,30]) for(const date of ['2026-12-18','2026-0'+(n%9+1)+'-'+String(n).padStart(2,'0'),'20'+String(n).padStart(2,'0')+'-12-'+String(n).padStart(2,'0')]){
    if(n===m) continue
    checked++
    const got=verdict('Nexus requires Python '+n+'.','Nexus requires Python '+m+'.','supported','Should we upgrade Python?',{date}).state
    assert.notEqual(got,'confirmed',n+' from '+m+' dated '+date)
  }
  assert.ok(checked>300)
  // Versions, whole numbers and dates are three kinds of value. One never stands in for another.
  assert.notEqual(verdict('Nexus requires Python 3.12.','Nexus requires Python 3, updated 2026-03-12.','supported').state,'confirmed')
  assert.notEqual(verdict('Nexus was released on Dec 18, 2026.','Nexus 20 was released.','supported','Should we upgrade Nexus?',{date:undefined}).state,'confirmed')
})

test('R7 · wording variants of what a direct read states still confirm, and a wrong date still does not',()=>{
  for(const text of [head,'GitHub lists v0.3.6 as the newest stable release.','GitHub lists v0.3.6 as the most recent stable release.','GitHub marks v0.3.6 as Latest.',
    'GitHub marks Nexus v0.3.6 as Latest.','GitHub lists v0.3.6 as Latest (published Dec 18, 2026).','GitHub shows v0.3.6 as the latest stable release, dated 18 Dec.',
    'The Orca community catalog currently lists Nexus 0.3.6.','The Orca community catalog lists Nexus 0.3.6.','The Orca catalog lists 0.3.6.','The catalog now lists 0.3.6.'])
    assert.ok(directSupport(claim(text),direct,context),text)
  for(const text of ['GitHub lists v0.3.6 as the latest stable release, published Dec 17, 2026.','GitHub lists v0.3.7 as the newest stable release.',
    'GitHub lists v0.3.6 as the latest secure stable release.','GitHub lists v0.3.6 as the oldest stable release.','The Orca community catalog no longer lists Nexus 0.3.6.',
    'The Orca community catalog currently lists Nexus 0.3.6 as audited.'])
    assert.equal(directSupport(claim(text),direct,context),undefined,text)
})

test('R3 · an assertion in the chair’s reply holds unless that same fact is supported',()=>{
  // A disclaimer on one clause does not cover the fact stated in the other. "can run" states a fact too.
  for(const text of ['Nexus supports Windows 10, but installation remains unverified.','Nexus can run on Windows 10.','Nexus supports Windows 10.',
    'Nexus runs on Windows 10; the installer is unverified.','Nexus does support Windows 10.','Nexus will run on Windows 10.']){
    const g=gate(text,[advisor('I would wait a week.'),advisor('I would proceed.',1)])
    assert.ok(g.hold,text)
    assert.ok(g.problem,text)
    assert.ok(g.hold!.open.some(f=>f.added),text)
  }
  // A fact an advisor stated and nobody reviewed is not support, with or without a name or a number in it.
  for(const text of ['Migration requires no downtime.','Installation requires administrator privileges.','Acme requires administrator privileges.','The installer supports every recent laptop.']){
    const g=gate(text,[advisor(text),advisor('I would proceed.',1)])
    assert.ok(g.hold,text)
    assert.ok(g.problem,text)
  }
  // A reason the chair gives is a statement like any other. Advisors' views are not evidence for it.
  const choice=gate('Tuesday starts the week with a plan.',[advisor('I would move it to Tuesday so the week starts with a plan.'),advisor('I prefer Thursday because people are settled by then.',1)],[],
    'Should the weekly sync move to Tuesday or stay on Thursday? Advice only.')
  assert.ok(choice.hold)
  // Stated as unknown, or as advice, it claims nothing.
  for(const text of ['Whether Nexus supports Windows 10 is unverified.','Check whether Nexus supports Windows 10 before installing.'])
    assert.equal(gate(text,[advisor('I would wait a week.'),advisor('I would proceed.',1)]).hold,undefined,text)
  // A row a reviewer marked confirmed is not confirmed. Only a record Nexus read itself is, and the chair may repeat that.
  const marked={...baseline(claim(win)),state:'confirmed',reviewer:'Claude',quote:win,source:{title:'Nexus requirements',kind:'web'}}
  assert.ok(gate(win,[advisor(win),advisor('I agree.',1)],[marked]).hold)
  const read={...baseline(claim(head)),state:'confirmed',reviewer:'Nexus direct read',quote:head,source:{title:'GitHub release · direct read',kind:'web',url:'https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.3.6',date:day}}
  assert.equal(gate(head,[advisor(head),advisor('I agree.',1)],[read]).hold,undefined)
})

test('R4 · instruction-style text never answers a claim, whatever label or lead it has',()=>{
  const open=[baseline(claim(win))]
  const after=(text:string)=>gate('I would proceed.',[advisor(win),advisor('I agree.',1),{by:'you',text,at:107}],open)
  for(const text of ['Check: Nexus supports Windows 10.','Investigate: Nexus supports Windows 10.','Please check: Nexus supports Windows 10.','To verify - Nexus supports Windows 10.',
    'TODO: Nexus supports Windows 10.','Question: Nexus supports Windows 10.','Verify that Nexus supports Windows 10.','Investigate Nexus support for Windows 10.',
    'Is it true that Nexus supports Windows 10','Nexus supports Windows 10?','I wish Nexus supported Windows 10.','Nexus supports Windows 11.','Find out if Nexus supports Windows 10.']){
    const g=after(text)
    assert.ok(g.hold,text)
    assert.ok(g.problem,text)
  }
  // The host plainly stating it is still an answer.
  for(const text of ['Nexus supports Windows 10.','Yes, Nexus supports Windows 10.','I checked: Nexus supports Windows 10.'])
    assert.equal(after(text).hold,undefined,text)
  // With any other label in front it is not the claim's own sentence.
  assert.ok(after('Note: Nexus supports Windows 10.').hold)
  // The same sentence as a note never is.
  assert.ok(gate('I would proceed.',[advisor(win),advisor('I agree.',1),{by:'you',text:win,note:'used',at:107}],open).hold)
})

test('R4 property · no directive lead or label turns a claim into the host’s answer',()=>{
  const open=[baseline(claim(win))]
  const leads=['Check','Investigate','Verify','Confirm','Look into','Find out','Research','Test','Ask','Determine','Review','Examine','Validate','Double-check','Make sure','See']
  for(const lead of leads) for(const form of [lead+': '+win,lead+' - '+win,lead+' that '+win,'Please '+lead.toLowerCase()+' whether '+win,lead+' if '+win]){
    const g=gate('I would proceed.',[advisor(win),advisor('I agree.',1),{by:'you',text:form,at:107}],open)
    assert.ok(g.hold,form)
  }
})

test('R5 · every author of a merged claim is kept, including a third one, and none of them reviews it',async()=>{
  const cases:[string,string][]=[['Nexus requires Python 3 for production.',py],[py,'Nexus requires Python 3 for production.'],[py,py],
    [head,'GitHub lists v0.3.6 as the latest release.']]
  for(const [a,b] of cases){
    const r=room([host(context,100,seats),advisor(a),advisor(b,1),advisor(b,2)],seats)
    const claims=materialClaims(r)
    // Whatever was merged, every seat that said a claim is an author of the row that holds it.
    for(const [i,text] of [a,b,b].entries()){
      const row=claims.find(c=>c.text===text) ?? claims.find(c=>authors(c).includes(seats[i]))
      assert.ok(row && authors(row).includes(seats[i]),a+' | '+b+' · '+seats[i]+' on '+JSON.stringify(claims.map(c=>[c.text,authors(c)])))
    }
    for(const part of reviewPlan(r,claims,seats).plan) for(const c of part.claims) assert.ok(!authors(c).includes(part.agent),a+' | '+b)
  }
  // End to end: with all three as authors nobody can review it, and it stays open.
  const m=await run({question:context,first:'Nexus requires Python 3 for production.',second:py,third:py,source:rec('Nexus requires Python 3 for production.','Nexus requirements',{supplier:'codex'})})
  assert.ok(m.r.review!.findings.every(f=>f.state!=='confirmed'),JSON.stringify(m.r.review!.findings.map(f=>[f.claim,f.state,f.agents,f.reviewer])))
  assert.notEqual(m.state.stop,'settled')
})

const restrictions=['Do not use external sources.','Use only the records.','This is a private meeting.','Only use our records.','No web searches please.','Keep this offline.',
  'Don’t look anything up online.','Nothing from outside.','Stay with what we already have.','This is confidential.','Internal sources only.','Please avoid the internet for this one.',
  'No outside lookups.','Treat this as private.','Do not search the web.','Use our notes only.','This stays internal.']
test('R2 · a local-only or private instruction anywhere stops web requests from then on, in the prompt and in the routing',async()=>{
  const stay=(claimText as unknown as {staysLocal:(text:string)=>boolean}).staysLocal
  assert.equal(typeof stay,'function')
  for(const text of restrictions) assert.equal(stay(text),true,text)
  for(const text of ['Should we upgrade Python?','Focus on rollback cost, not speed.','There is no rush on this.','Only the stable release matters to me.','Keep the answer short.',
    'Wait','Do not skip the backup.','Use the latest release notes.'])
    assert.equal(stay(text),false,text)
  // A mention is not an instruction. Only a restriction turns web search off.
  for(const text of ['Is the repository private?','Compare the public and private pricing tiers.','Look it up online if you need to.']) assert.equal(stay(text),false,text)
  for(const text of restrictions){
    const r0=room([host('Should we upgrade Python?',100,seats),{by:'you',text,note:'used',at:101}],seats)
    assert.match(recheckBlock(r0) ?? '',/No web recheck was made\.$/,text)
  }
  const web=(m:Awaited<ReturnType<typeof run>>,stage:string)=>m.sent.filter(t=>t.stage===stage && (t.access!=='chat' || /Public web search is enabled/.test(t.prompt)))
  // The reviewer's inputs: given as a note after the openings. No recheck, and every challenge that follows is chat only.
  for(const note of ['Do not use external sources.','Use only the records.','This is a private meeting.','Only use our records.']){
    const m=await run({note,noteAt:'opening'})
    assert.equal(m.sent.filter(t=>t.stage==='recheck').length,0,note)
    assert.equal(m.state.requests.recheck,0,note)
    assert.equal(m.sent.filter(t=>t.stage==='opening').every(t=>t.access==='web'),true,note+': openings were sent before the note')
    assert.equal(m.sent.filter(t=>t.stage==='challenge').length,3,note)
    assert.deepEqual(web(m,'challenge'),[],note+': challenges after the note')
    assert.match(m.state.reason,/No web recheck was made/,note)
  }
  // Given during the challenges: the recheck is the next web request, and it is not made.
  const late=await run({note:'Do not use external sources.',noteAt:'challenge'})
  assert.equal(late.sent.filter(t=>t.stage==='recheck').length,0)
  // In the question itself the host's instruction holds from the first request. Ordinary words there change nothing.
  const first=await run({question:'Should we upgrade Python? Do not use external sources.'})
  assert.equal(first.sent.filter(t=>t.stage==='opening').every(t=>t.access==='chat'),true)
  assert.equal(first.sent.filter(t=>t.stage==='recheck').length,0)
  const plain=await run({question:'Should we upgrade Python? The external sources disagree.'})
  assert.equal(plain.sent.filter(t=>t.stage==='opening').every(t=>t.access==='web'),true)
  assert.equal(plain.sent.filter(t=>t.stage==='recheck').length,1)
  // Without any such instruction the meeting searches as before.
  const open=await run({})
  assert.equal(open.sent.filter(t=>t.stage==='recheck').length,1)
  assert.equal(open.sent.filter(t=>t.stage==='challenge').every(t=>t.access==='web'),true)
})

test('R2 property · any restriction at any point leaves no later web request',async()=>{
  for(const [i,note] of restrictions.entries()){
    const at=(['opening','challenge'] as const)[i%2]
    const m=await run({note,noteAt:at})
    const from=m.sent.findIndex(t=>t.stage===at)+(at==='opening'?3:3)
    assert.deepEqual(m.sent.slice(from).filter(t=>t.access!=='chat').map(t=>t.stage),[],note+' at '+at)
  }
})

test('R6 · a recheck record never costs the chair the opening arguments',async()=>{
  const question=('Should we upgrade Python? '+'The team runs nightly jobs on it and has two free weekends. '.repeat(80)).slice(0,4000)
  const count=(text:string,phase:string)=>text.split('\n').filter(line=>line.includes('"phase":"'+phase+'"')).length
  for(const note of [undefined,'Wait']){
    const m=await run({question,long:2100,note})
    assert.equal(m.sent.filter(t=>t.stage==='recheck').length,1,String(note))
    assert.equal(m.asked.length,1,String(note))
    const said=m.asked[0].discussion
    assert.ok(said.length<=protocol.chairRoom+100,String(note)+' '+said.length)
    assert.equal(count(said,'opening'),3,String(note)+': openings')
    assert.equal(count(said,'challenge'),3,String(note)+': challenges')
    // Each opening keeps a real share, not a stub.
    for(const line of said.split('\n').filter(l=>l.includes('"phase":"opening"'))) assert.ok(line.length>400,String(note)+' '+line.length)
    // The record that a search ran is still there for the chair.
    assert.match(said,/A web search ran\./,String(note))
    if(note) assert.match(said,/Wait/,note)
  }
  // The record of a recheck that found a source is kept with the debate too.
  const visible=[host('Should we upgrade Python?',100,seats),...seats.flatMap((s,i)=>[{...advisor('A'.repeat(2100),i),phase:'opening' as const}]),
    ...seats.map((s,i)=>({...advisor('B'.repeat(2100),i),phase:'challenge' as const,at:300+i})),
    {...advisor('Recheck of “Nexus requires Python 3.”\n- Nexus requirements (2026-12-18) — Nexus requires Python 3. https://example.com/req',1),phase:undefined,searched:true,at:400},
    {...advisor('C'.repeat(900),0),phase:'challenge' as const,at:401}] as Message[]
  const text=chairDiscussion(visible)
  assert.ok(text.length<=protocol.chairRoom)
  assert.equal(count(text,'opening'),3)
  assert.equal(count(text,'challenge'),4)
  assert.match(text,/Nexus requires Python 3\. https:\/\/example\.com\/req/)
})

test('R8 · a paused Adaptive run still takes a phone message as a note for that run, and a note that arrives after it ended is refused',()=>{
  const phone=mobile as unknown as {phoneRoom:(saved:unknown,running:boolean)=>AdaptiveRoom&{adaptive?:{stop?:string;phase?:string}};liveRun:(activity:string|undefined)=>boolean}
  assert.equal(typeof phone.liveRun,'function')
  const saved=(adaptive:Record<string,unknown>={})=>JSON.parse(JSON.stringify({people:seats,web:false,notes:'',models:{},length:'adaptive',
    messages:[{by:'you',text:'Should we upgrade Python?',at:100,dispatch:{people:seats,debate:true}},{by:'codex',text:'I would wait.',phase:'opening',at:101},
      {by:'claude',text:'I would still take a backup first.',phase:'challenge',at:104}],
    adaptive:{round:1,phase:'challenge',reason:'Advisors are testing the opening positions.',ms:1200,requests:{used:4,ceiling:9,discussion:4,review:0,recheck:0,challenge:0,chair:0},...adaptive}}))
  const editor=(r:AdaptiveRoom)=>composer(r,{send:async()=>true} as never) as {guiding:boolean;run?:number}
  // Running and paused are both a meeting in progress. Everything else is not.
  for(const activity of ['running','paused']) assert.equal(phone.liveRun(activity),true,activity)
  for(const activity of ['idle','archived','full','retryChair','checkChair',undefined]) assert.equal(phone.liveRun(activity),false,String(activity))
  // Paused during the challenges: the phone still shows the run, and a message is a note that names it.
  const paused=phone.phoneRoom(saved(),phone.liveRun('paused'))
  assert.equal(paused.adaptive?.stop,undefined)
  assert.equal(editor(paused).guiding,true)
  assert.equal(editor(paused).run,100)
  // The worker asks with the same test when it loads the room and when the desktop's report changes.
  const worker=source('mobile.ts')
  assert.match(worker,/phoneRoom\(saved,liveRun\(manager\?\.activity\)/)
  assert.match(worker,/const turned=liveRun\(manager\.activity\)!==liveRun\(activity\)/)
  // The page: a paused run says a message is a note, and sends the run it was written for.
  const page=source('mobile.html')
  assert.match(page,/data\.editor\.guiding\?\(data\.activity==='paused'\?' · Sending adds a note for the next step\. The meeting stays paused'/)
  assert.match(page,/pendingMessage\.note=data\?\.activity && data\.activity!=='idle' && data\.editor\?\.guiding/)
  // Resumed and finished before the note arrives: the desktop is no longer guiding, so the note is refused, never sent as a new request.
  const done=saved({phase:'stopped',stop:'settled',reason:'No open evidence gaps.'})
  assert.equal(protocol.staleNote(editor(paused).run,false,done.messages),true)
  // A new question replaced it and a run is live again: still refused, it was written for the other meeting.
  assert.equal(protocol.staleNote(editor(paused).run,true,[...done.messages,{by:'you',text:'And Node?',at:300}]),true)
  // Still the same paused run: accepted as a note.
  assert.equal(protocol.staleNote(editor(paused).run,true,saved().messages),false)
})

test('R10 · a late note changes nothing, a note is never cut short, and what could not be passed on is not called late',async()=>{
  const p=protocol as unknown as {noteIssue:(text:string,notes:Message[])=>string|undefined;noteLabels:Record<string,string>;noteLimit:number;
    noteBlock:(notes:Message[],web?:boolean)=>string;fitNotes:(notes:Message[],limit:number,web?:boolean)=>{text:string;used:Message[]}}
  // A note typed during the recommendation arrives too late to be used. The outcome is the same with and without it.
  const acme={question:'Should we install it?',first:'Acme requires administrator privileges.',who:['codex','claude'] as Agent[],
    advice:'Recommendation — Install it.\nSupporting evidence — Acme requires administrator privileges.\nNext action — Install it.'}
  const plain=await run(acme)
  for(const note of ['Investigate Acme.','Acme is the vendor.','Check: Acme requires administrator privileges.','Wait']){
    const noted=await run({...acme,note,noteAt:'chair'})
    assert.equal(noted.state.stop,plain.state.stop,note)
    assert.equal(noted.state.reason,plain.state.reason,note)
    assert.equal(!!executionPlan(noted.r).problem,!!executionPlan(plain.r).problem,note)
    assert.equal(noted.r.messages.find(m=>m.note)?.note,'late',note)
  }
  // Over the limit: refused, never shortened.
  assert.equal(typeof p.noteIssue,'function')
  assert.equal(p.noteLimit,1200)
  const tail=' DO NOT UPGRADE.'
  const exact='A'.repeat(1200-tail.length)+tail
  assert.equal(p.noteIssue(exact,[]),undefined)
  assert.equal(p.noteIssue('A'+exact,[]),'long')
  const note=(text:string,state='pending')=>({by:'you',text,at:107,note:state}) as Message
  assert.ok(p.noteBlock([note(exact)]).includes('DO NOT UPGRADE.'))
  assert.ok(p.noteBlock([note('B'.repeat(3000)+tail)]).includes('DO NOT UPGRADE.'),'whatever is quoted is quoted whole')
  // A request with little room takes whole notes or none: the oldest is left out, nothing is cut.
  const two=[note('first '+'C'.repeat(600)),note('second '+'D'.repeat(600))]
  const tight=p.fitNotes(two,p.noteBlock([two[1]]).length+5)
  assert.deepEqual(tight.used,[two[1]])
  assert.ok(tight.text.includes('D'.repeat(600)) && !tight.text.includes('…'))
  assert.deepEqual(p.fitNotes(two,300).used,[])
  // The whole meeting's notes have a limit too, so that every request can carry all of them.
  assert.equal(p.noteIssue(exact,[note(exact)]),undefined)
  assert.equal(p.noteIssue(exact,[note(exact),note(exact)]),'notes')
  assert.equal(p.noteIssue('Wait',[note(exact),note(exact)]),undefined)
  // The panel refuses both with a message, on the desktop and on the phone.
  const panel=source('panel.ts'),page=source('mobile.html')
  assert.match(panel,/noteIssue\(text,[^)]*\)/)
  assert.match(panel,/Note not added\. It is longer than 1,200 characters\./)
  assert.match(panel,/Note not added\. This meeting’s notes are full\./)
  assert.match(page,/long:'Note not added\. It is longer than 1,200 characters\./)
  assert.match(page,/notes:'Note not added\. This meeting’s notes are full\./)
  // A meeting given the notes at the limit: the last words reach the advisors and the chair, and every request stays within its size.
  const full=await run({note:[exact,exact],noteAt:'opening',long:2100,question:('Should we upgrade Python? '+'The team runs nightly jobs. '.repeat(200)).slice(0,4000)})
  assert.ok(full.sent.every(t=>t.prompt.length<=protocol.promptLimit(t.agent)),String(Math.max(...full.sent.map(t=>t.prompt.length))))
  assert.ok(full.sent.filter(t=>t.stage==='challenge').every(t=>t.prompt.split('DO NOT UPGRADE.').length===3))
  assert.ok(full.asked[0].discussion.length<=protocol.chairRoom+100)
  assert.equal(full.asked[0].discussion.split('DO NOT UPGRADE.').length,3)
  assert.deepEqual(full.r.messages.filter(m=>m.note).map(m=>m.note),['used','used'])
  // Forty-eight such notes forced into the record, as before the limit existed: no request is over its size, a note marked as shared was
  // quoted whole in a request, and the rest are marked as not passed on, which is not the same as late.
  const many=Array.from({length:48},(_,i)=>'N'+String(i).padStart(2,'0')+' '+'E'.repeat(1180)+tail)
  const flood=await run({note:many,noteAt:'opening',long:2100})
  assert.ok(flood.sent.length>3)
  assert.ok(flood.sent.every(t=>t.prompt.length<=protocol.promptLimit(t.agent)),String(Math.max(...flood.sent.map(t=>t.prompt.length))))
  assert.ok(flood.asked.every(a=>a.discussion.length<=protocol.chairRoom+100))
  const states=flood.r.messages.filter(m=>m.note)
  assert.equal(states.length,48)
  for(const m of states){
    const quoted=[...flood.sent.map(t=>t.prompt),...flood.asked.map(a=>a.discussion)].some(text=>text.includes(JSON.stringify(m.text).slice(1,-1)))
    assert.equal(m.note,quoted?'used':'dropped',m.text.slice(0,3))
  }
  assert.ok(states.some(m=>m.note==='used') && states.some(m=>m.note==='dropped'))
  assert.ok(p.noteLabels.dropped && p.noteLabels.dropped!==p.noteLabels.late)
  assert.ok(!/arrived after/.test(p.noteLabels.dropped))
  assert.match(page,/Your note · not passed on, no room left in the requests/)
  // Saved and restored, the mark is kept.
  assert.deepEqual(restore(JSON.parse(JSON.stringify(flood.r)),seats).messages.filter(m=>m.note).map(m=>m.note),states.map(m=>m.note))
})

test('R9 · a held card always names what holds it, however short or long the sentence',async()=>{
  const long='Nexus requires Python 3 '+('for all computers '.repeat(11)).trim()+'.'
  // Only the chair states it, with no advisor claim at all.
  for(const text of ['Nexus crashes.','Nexus works.','Nexus is free.',long,'Migration requires no downtime.','The installer supports Windows 10.']){
    const m=await run({question:'Should we install Nexus?',first:'I would wait.',web:false,
      advice:'Recommendation — Proceed with installation.\nSupporting evidence — '+text+'\nNext action — Install Nexus.'})
    const b=atlasBrief(m.r)
    assert.equal(b.held,true,text)
    assert.ok(b.plain,text)
    assert.ok(b.plain!.open.length>0,text+': '+JSON.stringify(b.plain!.open))
    assert.ok(b.claims.some(c=>c.text===text),text)
    assert.ok(b.plain!.open.some(line=>line.endsWith('?') && line.includes(text.split(' ').slice(0,2).join(' ').replace(/\.$/,'').replace(/crashes|works/,'').trim())),text+': '+JSON.stringify(b.plain!.open))
  }
  // A sole unsupported advisor fact of 37 words, and a short one.
  for(const text of [long,'Nexus crashes.','The installer supports Windows 10.']){
    const m=await run({first:text,second:'I would wait a week.',web:false,who:['codex','claude']})
    const b=atlasBrief(m.r)
    if(!b.held && !b.claims.some(c=>c.state!=='confirmed')) continue
    assert.ok(b.plain && b.plain.open.length>0,text+': '+JSON.stringify(b.plain?.open)+' '+JSON.stringify(b.claims.map(c=>[c.text,c.state])))
  }
  // Property: whatever is open, the list is empty only when nothing is held and no claim is unconfirmed.
  for(const words of [1,2,3,5,16,32,33,40,80]){
    const text='Nexus '+Array.from({length:words},(_,i)=>i%2?'really':'works').join(' ')+'.'
    const m=await run({question:'Should we install Nexus?',first:text,second:text,web:false,who:['codex','claude'],
      advice:'Recommendation — Proceed with installation.\nSupporting evidence — '+text+'\nNext action — Install Nexus.'})
    const b=atlasBrief(m.r)
    if(b.plain && (b.held || b.claims.some(c=>c.state!=='confirmed' && c.state!=='contradicted'))) assert.ok(b.plain.open.length>0,words+' words')
  }
})
