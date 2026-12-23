import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {pacificTest as test} from '../qa/pacific.ts'
import {atlasBrief,plainWords,plainLimit} from './atlasView.ts'
import {finalTurn,makePrompt,restore,webBack,webOn} from './meeting.ts'
import {isCurrentBrief,planResult} from './brief.ts'
import {mobileView} from './mobile.ts'
import {evidenceHold} from './evidenceGate.ts'
import {executionPlan} from './execution.ts'
import {checkedRecords} from './checked.ts'
import {displayable,versionMatch} from './cardQuestions.ts'
import {sourceLines} from './blocks.ts'
import {accessOnly} from './claimText.ts'
import {standaloneFinding} from './evidenceReview.ts'

function meeting(follow=false){
  const {followup,...main}=JSON.parse(readFileSync(new URL('../qa/example-birdwalk.json',import.meta.url),'utf8'))
  return restore(follow?{...main,messages:[...main.messages,...followup.messages],research:followup.research}:main,[])
}
const questions=["Does the catalog's pinned commit match the v0.3.6 tag?",'Does your Orca meet the 1.2.40 minimum?','Is the package itself intact?']
test('birdwalk example · permission-only follow-up keeps the same questions and advice, with one suggested command in Details',()=>{
  const first=atlasBrief(meeting()).plain!
  for(const room of [meeting(),meeting(true)]){
    const card=atlasBrief(room),plain=card.plain!
    assert.deepEqual(plain,first)
    assert.deepEqual(plain.open,questions)
    assert.deepEqual(plain.more,['Is the update stable in use?'])
    assert.match(plain.how!,/^Run .git ls-remote --tags https:\/\/github.com\/SOTAmachine\/orca-roundtable/)
    assert.match(plain.step,/catalog pin/)
    assert.ok(plainWords(plain,card.footer)<=plainLimit)
    assert.doesNotMatch([plain.advice,...plain.open,...plain.more,plain.step].join(' '),/five walk stages|git |Web switch|Suggested check/i)
    assert.ok(card.held && executionPlan(room).problem)
    assert.ok(evidenceHold(room.review,room.messages)?.open.some(f=>f.claim?.includes('five walk stages')))
    assert.equal(card.claims.filter(c=>c.unparsed).length,1)
    assert.ok(card.claims.every(c=>c.state!=='confirmed'))
    assert.ok(card.claims.every(c=>!c.match))
    const mobile=mobileView(room)
    assert.deepEqual(mobile.atlas.plain,plain)
    assert.equal(mobile.review!.rows.some(c=>c.claim.includes('five walk stages')),false)
    for(const heading of [card.claimHeading,card.reviewLine,mobile.atlas.claimHeading,mobile.review!.line])
      assert.equal(heading,'2 facts checked directly, 5 reported by advisors, 1 statement not readable')
  }
})
test('birdwalk example · switching web back on does not stale the brief or reopen discussion, a new post still does',()=>{
  for(const note of ['Please answer without browsing.','Do not use the web.','Stay offline.']) assert.ok(accessOnly(note),note)
  for(const note of ['Stay offline. What about cost?','Review the budget without browsing.','“No web.”']) assert.ok(!accessOnly(note),note)
  const room=meeting(true),before=atlasBrief(room)
  assert.equal(webOn(room),false)
  room.messages.push(webBack(false))
  assert.ok(webOn(room))
  assert.ok(isCurrentBrief(room,planResult(room)!))
  assert.equal(atlasBrief(room).state,'research')
  assert.deepEqual(atlasBrief(room).plain,before.plain)
  assert.ok(executionPlan(room).problem)
  room.messages.push({by:'you',text:'Inspect this new constraint.'})
  assert.ok(!isCurrentBrief(room,planResult(room)!))
})
test('birdwalk example · a longer or qualified statement never matches a direct read',()=>{
  const room=meeting(),records=checkedRecords(room)
  const catalog='The Orca catalog lists 0.3.6.'
  assert.ok(standaloneFinding(catalog,catalog))
  assert.equal(versionMatch(catalog,records),'Matches a direct read')
  for(const raw of ['Only today: '+catalog,'~~'+catalog+'~~','For beta users\n'+catalog]) assert.ok(!standaloneFinding(raw,catalog),raw)
  for(const f of room.review!.findings.slice(0,2)){
    assert.equal(versionMatch(f.claim,records),undefined)
    assert.equal(f.state,'reported')
    for(const changed of [f.claim.replace('0.3.6','0.1.9'),'Not '+f.claim,f.claim+' Only on Windows.','~~'+f.claim+'~~'])
      assert.equal(versionMatch(changed,records),undefined)
  }
  assert.match(sourceLines(room.messages.at(-1)!.text),/GitHub release v0\.3\.6, Dec 18, 2026 \[link\]\(https:\/\/github.com\//)
})
test('birdwalk example · advisors know the web setting even when a final position cannot call tools',()=>{
  const room=meeting()
  for(const phase of ['opening','challenge','position'] as const) for(const enabled of [true,false]){
    const prompt=makePrompt('codex',room.messages.slice(0,3),false,false,['codex','claude'],enabled && phase!=='position'?'web':'chat',
      undefined,false,{},phase,undefined,undefined,undefined,undefined,0,enabled)
    assert.ok(prompt.includes('Web search is '+(enabled?'ON':'OFF')+' for this turn:'))
    if(phase!=='position')assert.match(prompt,/not rechecked this turn/)
    assert.doesNotMatch(prompt,/Web switch|Web search is off for this reply/)
    if(phase==='position'){
      const queued=finalTurn(enabled?meeting(true):meeting(),{agent:'codex',access:'chat',prompt})
      assert.ok('prompt' in queued && queued.access==='chat')
      assert.ok(queued.prompt.includes('Web search is '+(enabled?'OFF':'ON')+' for this turn:'))
      assert.ok(!queued.prompt.includes('Web search is '+(enabled?'ON':'OFF')+' for this turn:'))
    }
    if(enabled && phase==='challenge'){
      const turn=finalTurn(meeting(true),{agent:'codex',access:'web',prompt})
      assert.ok('prompt' in turn)
      assert.match(turn.prompt,/Web search is OFF for this turn:/)
      assert.doesNotMatch(turn.prompt,/Web search is ON for this turn:/)
    }
  }
  for(const line of ['The Web switch enables this check.','Web search is off.','Browsing was disabled.','Suggested check — run this.','git ls-remote --tags'])
    assert.ok(!displayable(line),line)
})
