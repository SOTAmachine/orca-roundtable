import assert from 'node:assert/strict'
import {pacificTest as test} from '../qa/pacific.ts'
import {claimLimit,materialClaims,runReview,type ReviewSource} from './evidenceReview.ts'
import {evidenceHold} from './evidenceGate.ts'
import {executionPlan,sendPlan} from './execution.ts'
import {officialResponses} from '../qa/official.ts'
import {readNexusComparison} from './nexusMetadata.ts'
import {atlasBrief} from './atlasView.ts'
import {restore,type Room} from './meeting.ts'
import {researcherTurn,localDay} from './research.ts'
import {secretKind} from './outgoing.ts'
import type {Agent,Message} from './protocol.ts'

const people:Agent[]=['codex','claude','gemini']
const question='Is next week a good time for the reading room to update Nexus, its discussion plugin for Orca, to its newest stable release? Weigh the official SOTAmachine/orca-roundtable GitHub release against the Orca community catalog, then say update or wait.'
const release='GitHub lists v0.3.6 as the latest stable release.'
const catalog='The catalog lists 0.3.6 for sotamachine.roundtable.'
const warning='Nexus 0.3.6 deletes saved meetings when upgrading from 0.1.7.'
const summary:Message={by:'chair',chairName:'Atlas',phase:'synthesis',outcome:'decided',summary:true,
  text:'**Recommendation** — Update to v0.3.6.\n\n**Disagreements** — None.\n\n**Unresolved questions** — None.\n\n**Next action** — Install v0.3.6 from the catalog.'}

async function reviewed(last=''){
  const now=Date.now(),read=localDay(now)
  const sources:ReviewSource[]=[
    {kind:'web',title:'GitHub release · direct read',url:'https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.3.6',date:'2026-12-17',read,excerpt:release+' Retrieved '+read+'.',direct:true},
    {kind:'web',title:'Orca community catalog · direct read',url:'https://raw.githubusercontent.com/stablyai/orca-community-plugins/main/orca-catalog.json',read,excerpt:catalog+' Retrieved '+read+'. No publication date supplied.',direct:true}]
  const room=restore({people,web:true,messages:[
    {by:'you',text:question,newTopic:true,at:now-60000,dispatch:{debate:true,people,access:'web'}},
    {by:'codex',phase:'opening',at:now-50000,text:last?release+' GitHub shows v0.3.6 as the newest release. GitHub tags v0.3.6 as the most recent release. GitHub marks v0.3.6 as the latest release, published December 17, 2026.':release},
    {by:'claude',phase:'opening',at:now-50000,text:last?catalog+' GitHub displays v0.3.6 as the latest stable release of Nexus. GitHub flags v0.3.6 as the latest stable release. '+last:'I would update.'},
    {by:'gemini',phase:'opening',at:now-50000,text:'I would update.'}
  ]},people)
  const claims=materialClaims(room)
  assert.equal(claims.length,last?claimLimit:1)
  if(last) assert.ok(materialClaims(room,Infinity).some(c=>c.text===last))
  room.review=await runReview({room,claims,sources,seats:people,signal:new AbortController().signal,current:()=>true,ask:async()=>{throw Error('Unexpected review request')}})
  assert.equal(room.review!.findings.filter(f=>f.state==='confirmed').length,claims.length)
  return room
}
function blocked(room:Room){
  for(const copy of [room,restore(JSON.parse(JSON.stringify(room)),people)]){
    assert.ok(evidenceHold(copy.review,copy.messages))
    assert.ok(executionPlan(copy).problem)
    assert.equal(executionPlan(copy).draft,'')
  }
}
test('review coverage · six direct matches cannot hide an unchecked claim, including after restore',async()=>{
  for(const bad of [warning,'Upgrading to 0.3.6 wipes every saved meeting.','Nexus 0.3.6 has a critical data loss bug on Windows.']){
    const room=await reviewed(bad)
    room.messages.push({...summary})
    blocked(room)
  }
})
test('review coverage · Summarize cannot settle new advisor claims, even after another host post',async()=>{
  for(const phase of [undefined,'position','challenge'] as const){
    const room=await reviewed()
    room.messages.push({...summary})
    assert.ok(executionPlan(room).draft)
    if(!phase) room.messages.push({by:'you',text:'Anything else we should know before installing?',dispatch:{debate:false,people,access:'web'}})
    room.messages.push({by:'codex',phase,text:phase?warning:'Yes. '+warning.slice(0,-1)+', so export them first.'})
    if(phase==='challenge') room.messages.push({by:'you',text:'Please summarize.'})
    room.messages.push({...summary})
    blocked(room)
    room.messages.push({by:'you',newTopic:true,text:'A separate question.'})
    assert.equal(evidenceHold(room.review,room.messages),undefined)
  }
})
test('private values · automatic research runs and omits the private tail',()=>{
  const sample='ExampleValue'
  const aws='A'.repeat(18)+'/B'+sample+'x'.repeat(8)
  for(const field of ['The password for the router is '+sample,'pw: '+sample,'aws_secret_access_key '+aws,'AWS secret '+aws,
    'https://hooks.slack.com/services/T000/B000/'+sample,'ya29.'+sample]){
    const text='Is the latest official guidance still current? '+field
    const room=restore({people,web:true,messages:[{by:'you',text,newTopic:true,dispatch:{people,debate:true,access:'web'}}]},people)
    assert.ok(secretKind(text),field)
    const turn=researcherTurn(room,'codex')
    assert.ok(turn && !turn.prompt.includes(sample),field)
  }
})

test('review coverage · direct reads never bypass overflow or a later claim in a saved answer',async()=>{
  const data:Record<string,unknown>=officialResponses()
  const {record}=await readNexusComparison(new AbortController().signal,async url=>Response.json(data[String(url)]),7000,true,'1.4.318')
  for(const overflow of [false,true]){
    const room=await reviewed(overflow?warning:'')
    room.messages.push({...summary})
    assert.equal(sendPlan(room).draft,'','Older comparisons need an explicit new read')
    room.factCheck={topic:0,at:room.messages[0].at!,read:record}
    if(!overflow){
      const ready=sendPlan(room)
      assert.equal(ready.problem,undefined)
      assert.match(ready.draft,/Upgrade Nexus to v0\.3\.6 through Orca/)
      // The Goal is the host's own question.
      assert.match(ready.draft,/## Goal\nIs next week a good time/)
      assert.doesNotMatch(ready.draft,/Install v0\.3\.6/)
      assert.match(ready.draft,/## Next action\nUpgrade Nexus/)
      room.messages.push({by:'you',text:'Anything else?'},{by:'codex',text:warning},{...summary})
    }
    blocked(room)
    for(const r of [room,restore(room,people)]){
      assert.equal(sendPlan(r).draft,'')
      const card=atlasBrief(r)
      assert.doesNotMatch(JSON.stringify(card.plain),/deletes saved meetings/)
      assert.equal(card.audit?.filter(a=>a.text===warning && a.outcome==='Left out, no direct source').length,1)
    }
  }
})
