import {readFileSync} from 'node:fs'
import {pacificTest as test} from '../qa/pacific.ts'
import assert from 'node:assert/strict'
import {restore,makePrompt} from './meeting.ts'
import {atlasBrief,advisorClaims,factLine,plainWords} from './atlasView.ts'
import {mobileView} from './mobile.ts'
import {evidenceHold} from './evidenceGate.ts'
import {materialClaims,reviewLine} from './evidenceReview.ts'
import {executionPlan} from './execution.ts'
import {adaptiveMeeting} from './adaptive.ts'
import {researchSubmission,reviewSources} from './researchSession.ts'
import {checkedRecords} from './checked.ts'
import {reconcile} from './positions.ts'
import {sourcePointer} from './claimText.ts'
import type {Agent} from './protocol.ts'

// An invented meeting about a choir. Every message, time and record in it is made up.
const fixture=()=>JSON.parse(readFileSync(new URL('../qa/example-choir.json',import.meta.url),'utf8'))
const people:Agent[]=['codex','claude']
const checked=['GitHub marks v0.3.6 as the latest release (Dec 18, 2026).','The Orca catalog lists 0.3.6 (read Dec 19).']
test('choir example · restore leaves the saved transcript untouched and preserves an explicit false summary',()=>{
  for(const summary of [false,true]){
    const saved={...fixture(),sessionId:'choir',revision:'original'}
    const last=saved.messages.at(-1)
    last.summary=summary
    if(summary) last.outcome='decided'
    const before=structuredClone(saved)
    const room=restore(saved,[])
    assert.deepEqual(saved,before)
    assert.notEqual(room.messages,saved.messages)
    assert.equal(room.messages.at(-1)?.outcome,'research')
    if(!summary) assert.deepEqual(room.messages,before.messages)
    else assert.ok(!room.messages.at(-1)?.summary)
    assert.ok(executionPlan(room).problem)
    room.messages[0].text='A later edit'
    assert.deepEqual(saved,before)
  }
})
test('choir example · Checked shows both direct reads even when no advisor sentence is confirmed',()=>{
  const room=restore(fixture(),people)
  assert.equal(room.messages.length,10)
  assert.equal(room.messages[0].at,Date.parse('2026-12-20T02:41:05.917Z'))
  assert.ok(room.review!.findings.every(f=>f.state!=='confirmed'))
  const card=atlasBrief(room)
  assert.deepEqual(card.plain?.checked.map(factLine),checked)
  assert.deepEqual(mobileView(room).atlas.plain!.checked.map(factLine),checked)
  assert.ok(plainWords(card.plain!,card.footer)<=100)
  assert.ok(card.held && executionPlan(room).problem)
})
test('choir example · disagreements about reliability do not reverse both final update positions',()=>{
  const room=restore(fixture(),people)
  const original=room.messages.at(-1)!.text
  const card=atlasBrief(room)
  assert.match(card.plain!.advice,/^Update .*v0\.3\.6/i)
  assert.doesNotMatch(card.plain!.open.join(' '),/commit matching/i)
  assert.match(card.plain!.open.join(' '),/reliability|reliably|delivery/i)
  assert.match(card.plain!.step,/check|confirm|verify/i)
  const full=card.sections.map(s=>s.text).join('\n')
  assert.match(full,/3ac91e7/)
  assert.doesNotMatch(full,/wait until after|commit matching/i)
  assert.ok(full.includes(card.plain!.advice) && full.includes(card.plain!.step))
  assert.ok(room.messages.at(-1)!.text===original && /wait until after/i.test(original))
  assert.ok(executionPlan(room).problem)
})
test('choir example · whole claims and one count across Details, Sources and Full answer',()=>{
  const room=restore(fixture(),people)
  const card=atlasBrief(room), claims=advisorClaims(card.claims)
  const review=room.review!
  const hold=evidenceHold(review,room.messages)!
  assert.ok(claims.length>=3)
  assert.equal(claims.length,review.findings.length)
  assert.equal(claims.length,hold.open.filter(f=>!f.added).length)
  assert.ok(reviewLine(review).includes(claims.length+' reported'))
  assert.equal(card.reviewLine,'2 facts checked directly, '+claims.length+' reported by advisors')
  assert.ok(card.sections[0].text.includes(card.reviewLine!))
  const junk=/What I compared|1\. \*\*Official|pointing a$|MB and m$|GitHub release · Lock file|GitHub, December 18 —|Catalog, publication date unknown —|^\d+\.\s|^https?:/i
  for(const text of [...card.claims.map(c=>c.text),...review.findings.map(f=>f.claim),...materialClaims(room,100).map(c=>c.text)])assert.doesNotMatch(text,junk)
  assert.ok(!card.claims.some(c=>c.cut))
})
test('choir example · standalone labels disappear while linked statements and claims in headings survive',()=>{
  for(const text of ['## Sources','**What I compared**','GitHub release · Lock file · Catalog specification',
    '[GitHub release](https://example.org/) · [Lock file](https://example.org/lock)','GitHub, December 18 — https://example.org/'])
    assert.equal(sourcePointer(text),true,text)
  for(const text of ['[I installed Nexus](https://example.org/)','## Nexus requires Python 3','GitHub release · Lock file · Only on Linux',
    '[Nexus requires Python 3](https://example.org/)','GitHub, December 18 — Nexus is stable.'])
    assert.equal(sourcePointer(text),false,text)
})
test('choir example · a complete long claim is kept past character 240',()=>{
  const room=restore(fixture(),people)
  const text='Nexus requires Python 3 for '+('local backups and '.repeat(16))+'offline updates only.'
  room.messages=[room.messages[0],{by:'codex',text,phase:'opening'}]
  assert.equal(materialClaims(room)[0].text,text)
})
test('choir example · advisor prompts use the local calendar and name the time zone',()=>{
  const at=fixture().messages[0].at
  const now=Date.now
  Date.now=()=>at
  try{
    const d=new Date(at)
    const day=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
    const zone=Intl.DateTimeFormat().resolvedOptions().timeZone
    for(const access of ['web','chat','full'] as const){
      const prompt=makePrompt('codex',[{by:'you',text:'What day is it?'}],false,false,people,access)
      assert.ok(prompt.includes(day) && prompt.includes(zone),day+' '+zone)
    }
  }finally{Date.now=now}
})

test('choir example · replay the direct reads, six rich turns, two checks and contrary synthesis',async()=>{
  const saved=fixture()
  const chair={id:'fixture',name:'Atlas',agent:'codex'}
  const signal=new AbortController().signal
  const now=Date.now
  Date.now=()=>saved.review.at
  try{
    const room=restore({...saved,sessionId:'replay',chairId:chair.id,autoChair:true,messages:[saved.messages[0]],
      review:undefined,research:undefined,adaptive:undefined},people)
    await researchSubmission({room,chair,people,signal,changed(){},storage:{keys:async()=>[],get:async()=>undefined},
      search:async(_input,_signal,official)=>{
        assert.ok(official)
        return {official,text:JSON.stringify(saved.research.sources)}
      }})
    const requests:string[]=[]
    let prompt=''
    const run=await adaptiveMeeting({room,job:{chair,people,summary:false,debate:true},signal,positions:true,research:true,
      changed(){},sources:()=>reviewSources(room,chair),
      reply:async(turn,_signal,_done,kind)=>{
        requests.push(kind!)
        if(kind==='review') return {text:'[]'}
        if(kind==='recheck')return {text:'[]',searched:true}
        const phase=turn.prompt.includes('Final position round')?'position':turn.prompt.includes('Anonymous peer review')?'challenge':'opening'
        return {text:saved.messages.find((m:{phase:string;by:string})=>m.phase===phase && m.by===turn.agent).text,searched:phase!=='position'}
      },
      consult:async request=>{
        prompt=request.review!
        return {name:'Atlas',text:'[[settled]] '+saved.messages[9].text}
      }})
    assert.equal(requests.filter(k=>k==='discussion').length,6)
    assert.equal(requests.filter(k=>k==='recheck').length,2)
    assert.equal(run!.requests.used,requests.length+1)
    assert.ok(prompt.length<=2600 && checked.every(s=>prompt.includes(s)))
    assert.equal(prompt.match(/"choice":"update"/g)?.length,2)
    for(const copy of [room,restore(structuredClone(room),people)]){
      const b=atlasBrief(copy)
      assert.deepEqual(b.plain?.checked.map(factLine),checked)
      assert.match(b.plain!.advice,/^Update/)
      assert.equal(copy.messages.at(-1)?.outcome,'research')
      assert.ok(executionPlan(copy).problem)
      assert.equal(copy.review!.findings.length,advisorClaims(b.claims).length)
    }
  }finally{Date.now=now}
})

test('choir example · evidence is independent of prose, and forged citations or a different topic add nothing',()=>{
  const saved=fixture()
  for(const i of [1,2,3,4])saved.messages[i].text='GitHub marks Nexus v9.9.9 latest for Windows only.'
  const first=restore(saved,people)
  assert.deepEqual(checkedRecords(first).map(r=>r.text),checked)
  for(const patch of [{read:undefined},{read:'2026-12-18'},{supplier:'codex'},{kind:'project'},{stale:true},
    {url:saved.research.sources[0].url+'?token=secret'},{url:'https://example.org/tag/v0.3.6'},
    {excerpt:saved.research.sources[0].excerpt+' This proves reliability.'}]){
    const row=fixture()
    Object.assign(row.research.sources[0],patch)
    const room=restore(row,people)
    assert.deepEqual(checkedRecords(room).map(r=>r.text),[checked[1]],JSON.stringify(patch))
  }
  const fake=fixture()
  fake.research.note='An advisor read these pages.'
  assert.deepEqual(checkedRecords(restore(fake,people)),[])
  first.messages.push({by:'you',text:'A different question',newTopic:true})
  assert.deepEqual(checkedRecords(first),[])
  const changed=restore(fixture(),people)
  changed.messages[0].at=changed.messages[0].at!+1
  assert.deepEqual(checkedRecords(changed),[])
})

test('choir example · split positions, explicit waits and consistent advice stay distinct',()=>{
  const room=restore(fixture(),people)
  room.messages[6].text='Recommendation — Wait until delivery is tested.'
  const split=atlasBrief(room)
  // Atlas's own answer stands when the advisors split. The card never says only that they did.
  assert.equal(reconcile(room,room.messages.at(-1)!),undefined)
  assert.match(split.plain!.advice,/^Wait until after/)
  room.messages[5].text='Recommendation — Wait until compatibility is checked.'
  assert.match(atlasBrief(room).plain!.advice,/^Wait/)
  const last=room.messages.at(-1)!
  last.text='Recommendation — Wait until the tests pass.\nDisagreements — Both advisors favor waiting.\nNext action — Test delivery.'
  assert.equal(reconcile(room,last),undefined)
  last.text=last.text.replace('favor waiting','favor upgrading')
  assert.ok(reconcile(room,last))
})
