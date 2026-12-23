import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { atlasBrief, factLine } from './atlasView.ts'
import { adaptiveFooter } from './adaptive.ts'
import { restore } from './meeting.ts'
import { directMatch, directReviewer, directSupport, materialClaims, runReview, splitByRecords, type Claim, type ReviewSource } from './evidenceReview.ts'
import { directRead, evidenceFor, researchSubmission, researcherOf, reviewSources } from './researchSession.ts'
import { executionPlan } from './execution.ts'
import type { Agent } from './protocol.ts'

// An invented meeting about an allotment society. Every message, time and record in it is made up.
const saved=JSON.parse(readFileSync(new URL('../qa/example-allotment.json',import.meta.url),'utf8'))
const people:Agent[]=['codex','claude']
const release='GitHub marks Nexus v0.3.6 "Latest", published 18 Dec'
const listing='The Orca catalog lists 0.3.6'
const compound=[release+' and not flagged pre-release.',listing+', last updated Dec 18, 2026, requiring Orca 1.2.40 or later.']
const standalone=(text:string):Claim=>({id:'C1',message:2,by:'Claude',agent:'claude',text,kind:'fact',score:1,linked:false})
const atRun=async (fn:(records:ReviewSource[])=>Promise<void>|void)=>{
  const now=Date.now
  Date.now=()=>saved.review.at
  try{await fn(saved.research.sources.map((s:ReviewSource)=>({...s,direct:true})))}
  finally{Date.now=now}
}

test('allotment example · reproduce the direct submission, review, result card, holds and restore',()=>atRun(async()=>{
  const original=restore(saved,people)
  assert.deepEqual(original.review?.reviewers,['Codex'])
  assert.equal(original.review?.findings.filter(f=>f.state==='confirmed').length,0)
  assert.equal(directRead(original.research),false)
  assert.ok(reviewSources(original).every(s=>!s.direct))
  const chair={id:'atlas',name:'Atlas',agent:'codex'}
  const room=restore({sessionId:'fixture',people,chairId:chair.id,web:true,messages:saved.messages.slice(0,1)},people)
  const signal=new AbortController().signal
  let calls=0
  await researchSubmission({room,people,chair,signal,storage:{keys:async()=>[],get:async()=>undefined},changed(){},
    search:async(_input,_signal,official)=>{
      calls++
      assert.ok(official)
      return {official,text:JSON.stringify(saved.research.sources)}
    }})
  assert.equal(calls,1)
  assert.deepEqual(room.research,saved.research)
  assert.equal(researcherOf(room.research),undefined)
  assert.ok(directRead(room.research))
  room.messages.push(...original.messages.slice(1,5))
  assert.deepEqual(evidenceFor(room,chair.id)?.sources,saved.research.sources)
  const sources=reviewSources(room,chair)
  assert.deepEqual(sources.map(s=>s.direct),[true,true])
  const claims=splitByRecords(materialClaims(room),sources,room.messages[0].text)
  const review=await runReview({room,claims,sources,seats:people,signal,current:()=>true,
    ask:async turn=>({text:JSON.stringify(turn.prompt.split('\n').filter(l=>/^C\d+ /.test(l)).map(l=>({claim:l.split(' ')[0],verdict:'none'})))})})
  assert.ok(review)
  assert.ok(review.reviewers.includes(directReviewer))
  assert.ok(review.reviewers.includes('Codex'))
  room.review=review
  room.messages.push(original.messages[5])
  room.adaptive=original.adaptive
  for(const copy of [room,restore({...saved,review},people)]){
    const rows=copy.review!.findings
    const verified=rows.filter(f=>f.state==='confirmed')
    assert.deepEqual(verified.map(f=>[f.claim,f.reviewer,f.source?.date,f.source?.read,f.source?.url]),[
      [release+'.',directReviewer,'2026-12-18','2026-12-19',saved.research.sources[0].url],
      [listing+'.',directReviewer,undefined,'2026-12-19',saved.research.sources[1].url]])
    for(const original of compound) assert.ok(rows.some(f=>f.claim===original && f.state!=='confirmed'),original)
    const card=atlasBrief(copy)
    assert.deepEqual(card.plain?.checked.map(factLine),['GitHub marks v0.3.6 as the latest release (Dec 18, 2026).',listing+' (read Dec 19).'])
    assert.ok(card.held)
    assert.ok(executionPlan(copy).problem)
    assert.ok(!rows.some(f=>f.claim.startsWith('Codex,')))
    assert.equal(rows.filter(f=>f.state==='confirmed').length,2)
    assert.match(card.status!.line,card.headline?/2 facts checked directly/:/2 of \d+ claims confirmed/)
  }
}))

test('allotment example · addressed agreement is not a claim, its separate testing assertion stays open',()=>{
  const room=restore(saved,people)
  for(const texts of [materialClaims(room,50).map(c=>c.text),room.review!.findings.map(f=>f.claim)]){
    assert.ok(texts.every(t=>!t.includes('pivotal assumption')))
    assert.ok(texts.some(t=>t.startsWith('v0.3.6 was tried out only on a Mac')))
  }
})

test('allotment example · unconfirmed search and failed recheck do not claim a search ran',()=>{
  const run=restore(saved,people).adaptive!
  assert.equal(adaptiveFooter(run),'Stopped after 1:19. '+run.reason)
  const reason='The recheck was unavailable. No new evidence.'
  assert.equal(adaptiveFooter({...run,reason}),'Stopped after 1:19. '+reason)
})

test('allotment example · wording variants bind only to the matching record and publication metadata',()=>atRun(records=>{
  for(const verb of ['marks','lists']) for(const name of ['Nexus ','']) for(const label of ['Latest','"Latest"','“Latest”','latest stable','newest','most recent'])
    for(const field of ['published','dated']) for(const day of ['18 Dec','Dec 18','December 18','Dec 18, 2026']){
      const text='GitHub '+verb+' '+name+'v0.3.6 as '+label+', '+field+' '+day+'.'
      assert.equal(directSupport(standalone(text),records)?.source.date,'2026-12-18',text)
    }
  for(const verb of ['lists','also lists','includes']){
    const s=directSupport(standalone('The Orca catalog '+verb+' 0.3.6.'),records)
    assert.equal(s?.source.read,'2026-12-19')
    assert.equal(s?.source.date,undefined)
  }
  const yearless=standalone(release+'.')
  assert.equal(directSupport(yearless,[{...records[0],date:'2025-12-18'}])?.source.date,'2025-12-18')
  assert.equal(directSupport(yearless,[{...records[0],date:undefined}]),undefined)
}))

test('allotment example · never verify the extra fields, a changed record, scope or qualified assertion',()=>atRun(records=>{
  for(const text of compound) assert.equal(directSupport(standalone(text),records),undefined)
  for(const text of [...compound,release+'.',listing+'.']){
    for(const changed of [text.replace('0.3.6','0.1.9'),text.replace('0.3.6','0.3.6 only'),text.slice(0,-1)+' for Windows.', 'False: '+text,
      '~~'+text+'~~',text.replace('18 Dec','19 Dec'),text.replace('18 Dec','18 Dec 2025')]){
      if(changed!==text) assert.equal(directMatch(standalone(changed),records),undefined,changed)
    }
    for(const bad of [{direct:false},{supplier:'codex' as const},{url:'https://example.org/'}])
      assert.equal(directMatch(standalone(text),records.map(s=>({...s,...bad}))),undefined,text)
  }
  for(const text of [listing+', dated Dec 19.',listing+', published 18 Dec.',release+' for production.',release+' and only on Windows.'])
    assert.equal(directMatch(standalone(text),records),undefined,text)
}))

test('allotment example · list context and markup cannot expose a qualified prefix',()=>atRun(records=>{
  for(const line of compound){
    for(const text of ['False:\n- '+line,'Unverified:\n- A prior statement.\n- '+line,'**Facts**\n- '+line+'\nFor Windows only.',
      '**Facts**\n- '+line.replace('0.3.6','[0.3.6]'),'<del>'+line+'</del>',line.replace('0.3.6','0.3.6 for production')]){
      const room=restore({people,messages:[saved.messages[0],{by:'claude',text}]},people)
      const claims=materialClaims(room)
      assert.ok(claims.length,text)
      assert.ok(!splitByRecords(claims,records).some(c=>directSupport(c,records)),text)
    }
  }
}))
