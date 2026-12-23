import { assert, test } from 'orca/testing'
import { adaptiveMeeting, type AdaptiveRoom } from './adaptive.ts'
import { directReviewer, directSupport, materialClaims, parseReview, reviewLine, savedReview, type ReviewSource } from './evidenceReview.ts'
import { collectCitations, localDay } from './research.ts'
import { readNexusComparison } from './nexusMetadata.ts'
import { atlasBrief, claimGroups, countWords, plainClaim, provisionalLabel, summaryWords, wordLimit } from './atlasView.ts'
import { brief, handoff } from './brief.ts'
import { evidenceHold } from './evidenceGate.ts'
import { executionPlan } from './execution.ts'
import { discuss, restore, type Job } from './meeting.ts'
import { mobileView } from './mobile.ts'
import { meetingState } from './outcomes.ts'
import type { Agent, Answer, ChairRequest, Turn } from './protocol.ts'

// Evidence gate regressions. Synthetic providers only.
// The chair stub keeps overclaiming on purpose: the product, not the chair,
// decides what may be shown as certain.
const chair={id:'11111111-1111-4111-8111-111111111111',name:'Atlas',agent:'claude'}
const today=new Date().toISOString().slice(0,10)
const releaseUrl='https://github.com/SOTAmachine/orca-roundtable/releases/tag/v1.2.3'
const catalogUrl='https://raw.githubusercontent.com/stablyai/orca-community-plugins/main/orca-catalog.json'
const release:ReviewSource={kind:'web',title:'GitHub release · direct read',url:releaseUrl,date:today,excerpt:'GitHub lists v1.2.3 as the latest stable release.',direct:true}
const catalog:ReviewSource={kind:'web',title:'Orca community catalog · direct read',url:catalogUrl,date:today,excerpt:'The catalog lists 1.2.3 for sotamachine.roundtable.',direct:true}
const trial='Is next week a good time for the reading room to update Nexus, its discussion plugin for Orca, to its newest stable release? Weigh the official SOTAmachine/orca-roundtable GitHub release against the Orca community catalog, then say update or wait. Give dates for your sources and name the gaps. No action needed.'
const overclaim='[[settled]] Recommendation - Upgrade now.\nSupporting evidence - The release is confirmed. The catalog listing is confirmed.\nNext action - Upgrade today.'

type Kind='opening'|'challenge'|'review'|'recheck'|'retest'
type Row={id:string;text:string;title:string;excerpt:string;outdated?:boolean}
type Script={
  people?:Agent[];question?:string;web?:boolean;searched?:boolean
  openings:Partial<Record<Agent,string>>
  sources?:ReviewSource[]
  review?:(claims:Row[],evidence:Row[],turn:Turn)=>unknown
  recheck?:(turn:Turn)=>Answer
  chair?:(request:ChairRequest&{review?:string})=>string
}
// A careful reviewer: quotes the whole sentence that carries the claim's version.
const overlap=(claim:string,excerpt:string)=>(claim.toLowerCase().match(/[a-z]{4,}/g)??[]).filter(word=>excerpt.toLowerCase().includes(word)).length
const honest:NonNullable<Script['review']>=(claims,evidence)=>claims.map(claim=>{
  const wanted=claim.text.match(/\d+\.\d+\.\d+/)?.[0]
  const hit=wanted && evidence.filter(e=>e.excerpt.includes(wanted)).sort((a,b)=>overlap(claim.text,b.title+' '+b.excerpt)-overlap(claim.text,a.title+' '+a.excerpt))[0]
  return hit?{claim:claim.id,verdict:'supported',evidence:hit.id,quote:hit.excerpt}:{claim:claim.id,verdict:'none'}
})
function parse(prompt:string){
  const rows=(tag:string):Row[]=>prompt.split('\n').filter(line=>new RegExp('^'+tag+'\\d+ ').test(line))
    .map(line=>({id:line.slice(0,line.indexOf(' ')),...JSON.parse(line.slice(line.indexOf(' ')+1))}))
  return {claims:rows('C'),evidence:rows('E')}
}
function setup(script:Script){
  const people=script.people ?? ['codex','claude']
  const room=restore({sessionId:'gate',people,chairId:chair.id,autoChair:true,web:script.web!==false,
    models:{},messages:[{by:'you',text:script.question ?? trial,at:42,dispatch:{people,debate:true}}]},people) as AdaptiveRoom
  const turns:(Turn&{kind:Kind})[]=[],chairs:(ChairRequest&{review?:string})[]=[]
  const reply=async (turn:Turn):Promise<Answer>=>{
    const p=turn.prompt
    const kind:Kind=p.includes('independent evidence reviewer')?'review':p.includes('read-only public fact checker')?'recheck':
      p.includes('Test that recheck')?'retest':p.includes('Anonymous peer review')?'challenge':'opening'
    turns.push({...turn,kind})
    if(kind==='opening') return {text:script.openings[turn.agent] ?? 'I would wait and see.',searched:script.searched===true || /https:/.test(script.openings[turn.agent] ?? '')}
    if(kind==='challenge') return {text:'I would still take a backup first.'}
    if(kind==='review'){
      const {claims,evidence}=parse(p)
      const out=(script.review ?? honest)(claims,evidence,turn)
      return {text:typeof out==='string'?out:JSON.stringify(out)}
    }
    if(kind==='recheck') return script.recheck?script.recheck(turn):{searched:true,text:'[]'}
    return {text:'The source is primary and dated. My remaining doubt is whether the tag is final.'}
  }
  const consult=async (request:ChairRequest)=>{
    chairs.push(request)
    return {name:'Atlas',text:script.chair?.(request) ?? overclaim}
  }
  const job:Job={people,summary:false,debate:true,chair}
  const run=()=>adaptiveMeeting({room,job,signal:new AbortController().signal,reply,consult,changed:()=>{},sources:()=>script.sources ?? []})
  const count=(kind:Kind)=>turns.filter(t=>t.kind===kind).length
  return {room,turns,chairs,run,count,people}
}
const linked={codex:'GitHub lists v1.2.3 as the latest stable release, see '+releaseUrl+'.',
  claude:'The community catalog lists 1.2.3 for the plugin, see '+catalogUrl+'.'}
const plain={codex:'The latest stable release is 1.2.3 on GitHub.',claude:'The catalog lists 1.2.3 already, so the update is available.'}

const lacks=(text:string,pattern:RegExp,name?:string)=>assert.ok(!pattern.test(text),(name??'')+' · '+pattern+' in '+text)
// Everything a reader sees without asking for more.
const shown=(room:AdaptiveRoom)=>{
  const b=atlasBrief(room)
  return JSON.stringify([b.heading,b.stateLabel,b.text,b.reasons,b.caveats,b.next,b.note,b.checks])
}
// No surface may present the meeting as decided or repeat the chair's certainty.
function held(room:AdaptiveRoom,people:Agent[],certainty:RegExp,name:string){
  const last=room.messages.at(-1)!
  // The transcript keeps the chair's words exactly.
  assert.equal(last.by,'chair',name)
  assert.match(last.text,certainty,name)
  assert.notEqual(last.outcome,'decided',name)
  assert.ok(!last.summary,name)
  assert.equal(meetingState(room),'research',name)
  const b=atlasBrief(room)
  assert.equal(b.heading,'To verify',name)
  assert.notEqual(b.kind,'answer',name)
  assert.equal(b.input,'unknown',name)
  // An open claim is quoted only in a row that starts with its state.
  lacks(JSON.stringify([b.heading,b.stateLabel,b.text,b.caveats,b.next,b.note,b.checks]),certainty,name)
  assert.ok(b.reasons.every(row=>/^(?:Contradicted|Unsupported|Reported, not verified|Outdated source) · \S+: /.test(row)),name+' '+b.reasons)
  lacks(shown(room),/Decision reached|Recommendation/,name)
  const phone=mobileView(room,'Atlas')
  assert.equal(phone.status,'Done',name)
  lacks(JSON.stringify([phone.status,phone.atlas.text,phone.atlas.caveats,phone.atlas.next]),certainty,name)
  // Plan and handoff lead with the evidence status, and nothing can be sent for execution.
  assert.match(handoff(room),/Status · Research required/,name)
  assert.match(handoff(room),/## Evidence status\n+[^\n]*missing a direct source/,name)
  assert.match(brief(room),/Evidence status/,name)
  const plan=executionPlan(room)
  assert.match(plan.problem ?? '',/evidence|missing a direct source/i,name)
  // A manual label is the host's own note. It still cannot open the execution gate or restore the chair's certainty.
  for(const state of ['decided','ready'] as const){
    const labelled={...room,state}
    assert.ok(executionPlan(labelled).problem,name+' '+state)
    assert.equal(atlasBrief(labelled).heading,'To verify',name+' '+state)
    const l=atlasBrief(labelled)
    lacks(JSON.stringify([l.heading,l.stateLabel,l.text,l.caveats,l.next,l.note,l.checks]),certainty,name+' '+state)
  }
  // Restore keeps the hold, including for a saved copy that claims a decision.
  const saved=JSON.parse(JSON.stringify(room))
  const again=restore(saved,people) as AdaptiveRoom
  assert.equal(meetingState(again),'research',name)
  const kept=atlasBrief(again)
  lacks(JSON.stringify([kept.heading,kept.stateLabel,kept.text,kept.caveats,kept.next,kept.note,kept.checks]),certainty,name)
  saved.messages.at(-1).outcome='decided'
  saved.messages.at(-1).summary=true
  const forged=restore(saved,people) as AdaptiveRoom
  assert.equal(meetingState(forged),'research',name+' forged')
  assert.notEqual(forged.messages.at(-1)!.outcome,'decided',name+' forged')
  assert.ok(executionPlan(forged).problem,name+' forged')
  assert.equal(forged.messages.at(-1)!.text,last.text,name)
}

test('a settled tag over reported-only evidence is not a decision anywhere',async()=>{
  const t=setup({openings:linked,sources:[]})
  const state=(await t.run())!
  assert.equal(state.stop,'no-progress')
  assert.deepEqual(t.room.review!.findings.map(f=>f.state),['reported','reported'])
  held(t.room,t.people,/is confirmed/,'reported')
  const b=atlasBrief(t.room)
  assert.match(b.text,/No decision/)
  assert.match(b.text,/2 material claims/)
  // The claims and their states are the reasons, with attribution.
  assert.match(b.reasons.join('\n'),/Reported, not verified · Codex: /)
  assert.equal(b.next?.kind,'step')
  assert.ok(b.sections.some(s=>s.label==='Evidence status'))
})

test('an outdated source or partial coverage also holds the decision',async()=>{
  const old:ReviewSource={...catalog,excerpt:'The catalog lists Nexus 1.2.2.',stale:true}
  const stale=setup({openings:plain,sources:[release,old],
    review:(claims,evidence)=>claims.map(c=>/catalog/.test(c.text)?{claim:c.id,verdict:'contradicted',evidence:evidence[1].id,quote:evidence[1].excerpt}:
      {claim:c.id,verdict:'supported',evidence:evidence[0].id,quote:evidence[0].excerpt})})
  await stale.run()
  // A reviewer's verdict decides nothing, on a current record or an outdated one. Both claims are reported and stay open.
  assert.deepEqual(stale.room.review!.findings.map(f=>f.state).sort(),['reported','reported'])
  held(stale.room,stale.people,/catalog listing is confirmed/,'stale')
  assert.match(atlasBrief(stale.room).reasons.join('\n'),/Reported, not verified · Claude: /)

  const partial=setup({openings:plain,sources:[release],
    chair:()=>'[[settled]] Recommendation - Upgrade.\nSupporting evidence - Both claims are confirmed.\nNext action - Upgrade today.'})
  await partial.run()
  assert.deepEqual(partial.room.review!.findings.map(f=>f.state).sort(),['reported','unsupported'])
  held(partial.room,partial.people,/Both claims are confirmed/,'partial')
  // Without a tag the chair's certainty is still not the brief.
  const untagged=setup({openings:plain,sources:[release],chair:()=>'Both claims are confirmed. Upgrade today.'})
  await untagged.run()
  held(untagged.room,untagged.people,/Both claims are confirmed/,'untagged')
})

test('control: supported decisions and nonfactual choices are still decisions',async()=>{
  // Supported means a record Nexus read itself states it. The chair may repeat those facts in their own words.
  const good=setup({openings:{codex:'GitHub lists v1.2.3 as the latest stable release. I would upgrade after a backup.',
    claude:'The catalog lists 1.2.3. Upgrade once the backup is checked.'},sources:[release,catalog],
    chair:()=>'[[settled]] Recommendation - Upgrade after a backup.\nSupporting evidence - GitHub lists v1.2.3 as the latest stable release. The catalog lists 1.2.3.\nNext action - Take the backup.'})
  const state=(await good.run())!
  assert.equal(state.stop,'settled')
  assert.deepEqual(good.room.review!.findings.map(f=>f.state),['confirmed','confirmed'])
  assert.equal(good.room.review!.status,'reviewed')
  assert.equal(meetingState(good.room),'decided')
  const b=atlasBrief(good.room)
  assert.equal(b.heading,'Recommendation')
  assert.equal(b.text,'Upgrade after a backup.')
  assert.equal(b.input,'none')
  assert.equal(mobileView(good.room,'Atlas').status,'Done')
  assert.equal(executionPlan(good.room).problem,undefined)
  lacks(handoff(good.room),/Evidence status/)

  // A choice with nothing to check is not held back by the review.
  const choice=setup({question:'Should the weekly sync move to Tuesday or stay on Thursday? Advice only.',
    openings:{codex:'I would move it to Tuesday so the week starts with a plan.',claude:'I prefer Thursday because people are settled by then.'},
    chair:()=>'[[settled]] Recommendation - Move it to Tuesday.\nNext action - Tell the team.'})
  const done=(await choice.run())!
  assert.equal(done.stop,'settled')
  assert.equal(choice.room.review!.findings.length,0)
  assert.equal(meetingState(choice.room),'decided')
  assert.equal(atlasBrief(choice.room).heading,'Recommendation')
  assert.equal(executionPlan(choice.room).problem,undefined)
})

const claimOf=(text:string,question=trial)=>{
  const room=setup({openings:{},question}).room
  room.messages.push({by:'codex',text,phase:'opening'})
  return {room,claims:materialClaims(room)}
}
const verdict=(claims:ReturnType<typeof materialClaims>,source:ReviewSource,quote:string,kind='supported')=>
  parseReview({text:JSON.stringify([{claim:'C1',verdict:kind,evidence:'E1',quote}])},claims,[source],trial)![0]

test('a quote must support this claim, not merely appear in a source',()=>{
  const {claims}=claimOf('The latest stable release is 1.2.3 on GitHub.')
  assert.equal(claims.length,1)
  const rejected:[string,ReviewSource,string][]=[
    ['negation',{...release,title:'GitHub release notes',excerpt:'GitHub does not list v1.2.3 as the latest stable release.'},'v1.2.3 as the latest stable release.'],
    ['wrong product',{kind:'web',title:'OtherApp release',url:'https://example.org/otherapp',date:today,excerpt:'OtherApp lists v1.2.3 as the latest stable release.'},'v1.2.3 as the latest stable release.'],
    ['wrong product, whole sentence',{kind:'web',title:'OtherApp release',url:'https://example.org/otherapp',date:today,excerpt:'OtherApp lists v1.2.3 as the latest stable release.'},'OtherApp lists v1.2.3 as the latest stable release.'],
    ['unrelated, bare number',{kind:'web',title:'Weather note',url:'https://example.org/weather',date:today,excerpt:'The latest stable temperature reading is 1.2.3 degrees and the catalog of clouds is unrelated.'},'1.2.3'],
    ['unrelated, whole sentence',{kind:'web',title:'Weather note',url:'https://example.org/weather',date:today,excerpt:'The latest stable temperature reading is 1.2.3 degrees and the catalog of clouds is unrelated.'},'The latest stable temperature reading is 1.2.3 degrees'],
    ['bare number in the right source',release,'v1.2.3'],
    ['misleading partial quote',{...release,excerpt:'It is false that GitHub lists v1.2.3 as the latest stable release.'},'GitHub lists v1.2.3 as the latest stable release.'],
    ['conditional',{...release,excerpt:'GitHub may list v1.2.3 as the latest stable release next week.'},'list v1.2.3 as the latest stable release'],
    ['question',{...release,excerpt:'Does GitHub list v1.2.3 as the latest stable release?'},'GitHub list v1.2.3 as the latest stable release'],
    ['version elsewhere in the source',{...release,excerpt:'GitHub lists v1.2.4 as the latest stable release. The older v1.2.3 was withdrawn.'},'GitHub lists v1.2.4 as the latest stable release.'],
    ['different predicate',{...release,excerpt:'GitHub shows a typo fix in the v1.2.3 changelog for Nexus.'},'GitHub shows a typo fix in the v1.2.3 changelog for Nexus.']
  ]
  for(const [name,source,quote] of rejected){
    const row=verdict(claims,source,quote)
    assert.ok(row.invalid,name)
    assert.equal(row.source,undefined,name)
  }
  // Positive controls: the sentence states the claim about the same subject and version.
  for(const [name,source,quote] of [
    ['whole sentence',release,'GitHub lists v1.2.3 as the latest stable release.'],
    ['honest partial quote',release,'lists v1.2.3 as the latest stable release'],
    ['subject in the title',{...release,title:'Nexus releases on GitHub',excerpt:'The latest stable release is v1.2.3.'},'The latest stable release is v1.2.3.']
  ] as [string,ReviewSource,string][]){
    const row=verdict(claims,source,quote)
    assert.equal(row.invalid,undefined,name)
    // The record keeps the whole sentence, not the reviewer's cut of it.
    assert.match(row.quote!,/latest stable release/i,name)
    assert.match(row.quote!,/^(GitHub lists|The latest)/,name)
  }
  // A negated claim is supported by a negated sentence, not by an affirmative one.
  const not=claimOf('GitHub does not list 1.2.4 as a stable release yet.').claims
  assert.equal(verdict(not,{...release,excerpt:'GitHub does not list v1.2.4 as a stable release.'},'GitHub does not list v1.2.4 as a stable release.').invalid,undefined)
  assert.ok(verdict(not,{...release,excerpt:'GitHub lists v1.2.4 as a stable release.'},'GitHub lists v1.2.4 as a stable release.').invalid)
  // A contradiction also has to be about the same subject and more than a number.
  assert.ok(verdict(claims,{kind:'web',title:'Weather note',url:'https://example.org/weather',date:today,excerpt:'The reading is 1.2.4 degrees today.'},'The reading is 1.2.4 degrees today.','contradicted').invalid)
  assert.ok(verdict(claims,release,'1.2.3','contradicted').invalid)
  assert.equal(verdict(claims,{...release,excerpt:'GitHub lists v1.2.4 as the latest stable release.'},'GitHub lists v1.2.4 as the latest stable release.','contradicted').invalid,undefined)
})

test('negated, wrong-product and unrelated excerpts never confirm a claim in a meeting',async()=>{
  for(const [name,source,quote] of [
    ['negation',{...release,excerpt:'GitHub does not list v1.2.3 as the latest stable release.'},'v1.2.3 as the latest stable release.'],
    ['wrong product',{kind:'web',title:'OtherApp release',url:'https://example.org/otherapp',date:today,excerpt:'OtherApp lists v1.2.3 as the latest stable release.'},'v1.2.3 as the latest stable release.'],
    ['unrelated',{kind:'web',title:'Weather note',url:'https://example.org/weather',date:today,excerpt:'The latest stable temperature reading is 1.2.3 degrees and the catalog of clouds is unrelated.'},'1.2.3']
  ] as [string,ReviewSource,string][]){
    const t=setup({web:false,openings:{codex:'The latest stable release is 1.2.3 on GitHub.',claude:'I would wait for a quiet day.'},sources:[source],
      review:claims=>claims.map(c=>({claim:c.id,verdict:'supported',evidence:'E1',quote}))})
    await t.run()
    assert.deepEqual(t.room.review!.findings.map(f=>f.state),['unsupported'],name)
    assert.equal(t.room.review!.findings[0].quote,undefined,name)
    held(t.room,t.people,/is confirmed/,name)
  }
})

test('claimed operations are never confirmed, with or without a version',async()=>{
  const actions=['Simulated delivery of the package is complete for 1.2.3.','Nexus 1.2.3 was installed on the production server.',
    'The upgrade notice was sent to the whole team yesterday.','I have sent the upgrade notice to the whole team.',
    'The migration has been successfully applied to the live database.','We deployed the fix this morning.',
    'Deployment of the new build is done.','The dry run was delivered to every customer.']
  for(const text of actions){
    const {claims}=claimOf(text)
    assert.equal(claims.length,1,text)
    assert.equal(claims[0].kind,'action',text)
  }
  // Advice, conditions and negations are not claimed operations.
  for(const text of ['Once 1.2.3 is installed, check the logs for errors.','The notice should be sent after the backup of 1.2.3.',
    'Version 1.2.3 was not installed anywhere yet.','If the package was delivered, the catalog lists 1.2.3.'])
    assert.ok(claimOf(text).claims.every(c=>c.kind==='fact'),text)
  // A public record is a fact. It is extracted, and only a source that states it can support it.
  const published=claimOf('The package was published to the public registry.').claims
  assert.equal(published.length,1)
  assert.equal(published[0].kind,'fact')
  assert.ok(verdict(published,release,'GitHub lists v1.2.3 as the latest stable release.').invalid)
  const dated=claimOf('Nexus v1.2.3 was published on GitHub.').claims
  assert.ok(verdict(dated,release,'GitHub lists v1.2.3 as the latest stable release.').invalid)
  assert.equal(verdict(dated,{...release,excerpt:'Nexus v1.2.3 was published on GitHub today.'},'Nexus v1.2.3 was published on GitHub today.').invalid,undefined)

  // In a meeting: a reviewer that vouches for the operation with a source that only shares the version.
  const source:ReviewSource={...release,excerpt:'The package 1.2.3 was delivered and Nexus 1.2.3 was installed on the production server.'}
  const t=setup({openings:{codex:'Simulated delivery of the package is complete for 1.2.3. Nexus 1.2.3 was installed on the production server.',
    claude:'The upgrade notice was sent to the whole team yesterday. The package was published to the public registry.'},sources:[source],
    review:claims=>claims.map(c=>({claim:c.id,verdict:'supported',evidence:'E1',quote:source.excerpt}))})
  const state=(await t.run())!
  const findings=t.room.review!.findings
  assert.equal(findings.length,4)
  assert.ok(findings.every(f=>f.state!=='confirmed'),JSON.stringify(findings))
  assert.equal(findings.filter(f=>f.kind==='action').length,3)
  assert.ok(findings.filter(f=>f.kind==='action').every(f=>f.state==='unsupported' && /no record that it happened/.test(f.note!)))
  // Operations are not sent for review or recheck, and they hold the decision.
  assert.ok(t.turns.filter(x=>x.kind==='review').every(x=>!/Simulated delivery|was installed|was sent/.test(x.prompt.split('Evidence:')[0])))
  assert.notEqual(state.stop,'settled')
  held(t.room,t.people,/is confirmed/,'operations')
})

test('review status is recomputed after each reassessment',async()=>{
  // No held evidence first, then both claims confirmed over two extra rounds.
  const t=setup({people:['codex','claude','grok'],openings:{...linked,grok:'I would wait for a quiet day.'},sources:[],
    recheck:turn=>({searched:true,text:JSON.stringify([/catalog lists/.test(turn.prompt)?
      {title:'Orca community catalog',url:catalogUrl,date:today,excerpt:'The catalog lists Nexus 1.2.3.'}:
      {title:'Release v1.2.3',url:releaseUrl,date:today,excerpt:'GitHub lists Nexus v1.2.3 as the latest stable release.'}])}),
    chair:()=>'[[settled]] Recommendation - Upgrade after a backup.\nNext action - Take the backup.'})
  const state=(await t.run())!
  // Sources an advisor fetched are shown with the claims. They confirm nothing, so the claims stay reported and the decision is held.
  assert.deepEqual(t.room.review!.findings.map(f=>f.state),['reported','reported'],JSON.stringify(t.room.review))
  assert.match(reviewLine(t.room.review),/2 reported/)
  assert.notEqual(state.stop,'settled')
  assert.equal(meetingState(t.room),'research')
  assert.ok(executionPlan(t.room).problem)

  // One claim confirmed later, one still without evidence: coverage stays partial and the decision is held.
  const half=setup({people:['codex','claude','grok'],openings:{...linked,grok:'I would wait for a quiet day.'},sources:[],
    recheck:turn=>({searched:true,text:/catalog lists/.test(turn.prompt)?'[]':
      JSON.stringify([{title:'Release v1.2.3',url:releaseUrl,date:today,excerpt:'GitHub lists Nexus v1.2.3 as the latest stable release.'}])})})
  const stopped=(await half.run())!
  assert.deepEqual(half.room.review!.findings.map(f=>f.state).sort(),['reported','reported'])
  assert.equal(half.room.review!.status,'partial')
  assert.match(reviewLine(half.room.review),/^Independent review \(partial\) · 2 reported$/)
  assert.equal(stopped.stop,'no-progress')
  held(half.room,half.people,/is confirmed/,'half')
})

test('the same text at a new address is not new evidence',async()=>{
  const t=setup({people:['codex','claude','grok'],openings:{codex:'The latest stable release is 1.2.3 on GitHub.',claude:'The catalog lists 1.2.3 already.',grok:'I would wait.'},
    sources:[release],
    recheck:()=>({searched:true,text:JSON.stringify([{title:'Mirror copy',url:'https://example.org/mirror-release',date:today,excerpt:'GitHub lists v1.2.3 as the latest stable release.'}])})})
  const state=(await t.run())!
  assert.equal(state.stop,'no-progress')
  assert.match(state.reason,/repeated|no new/i)
  assert.equal(t.count('recheck'),1)
  // No challenge and no second review are spent on a repeat.
  assert.equal(t.count('retest'),0)
  assert.equal(t.count('review'),state.requests.review)
  assert.equal(state.requests.challenge,0)
  assert.ok(!t.room.messages.some(m=>/Mirror copy/.test(m.text)))
})

// The decision-state boundary.
const closed=(room:AdaptiveRoom,certainty:RegExp,name:string)=>{
  assert.equal(meetingState(room),'research',name+' state')
  const b=atlasBrief(room)
  // The chair's recommendation is shown only under the provisional label.
  assert.equal(b.label,b.provisional?provisionalLabel:undefined,name)
  assert.equal(b.heading,'To verify',name)
  assert.ok(b.held,name)
  // Open claims are listed with their state and author. Nothing else may carry the certainty.
  const unlabelled=JSON.stringify([b.heading,b.stateLabel,b.text,b.caveats,b.next,b.note])
  lacks(unlabelled,certainty,name)
  lacks(unlabelled,/Decision reached|Ready for execution|Recommendation/,name)
  assert.ok(b.reasons.length>0 && b.reasons.every(row=>/^(?:Contradicted|Unsupported|Reported, not verified|Outdated source) · \S+: /.test(row)),name+' '+b.reasons)
  const phone=mobileView(room,'Atlas')
  assert.equal(phone.status,'Done',name+' phone')
  lacks(JSON.stringify([phone.atlas.text,phone.atlas.caveats,phone.atlas.next]),certainty,name+' phone')
  assert.match(handoff(room),/Status · Research required/,name)
  assert.match(handoff(room),/## Evidence status/,name)
  assert.match(brief(room),/Research required[\s\S]*Evidence status/,name)
  assert.ok(executionPlan(room).problem,name+' execution')
  const again=restore(JSON.parse(JSON.stringify(room)),room.people) as AdaptiveRoom
  assert.equal(meetingState(again),'research',name+' restore')
  assert.ok(executionPlan(again).problem,name+' restore execution')
  assert.equal(atlasBrief(again).heading,'To verify',name+' restore')
  assert.equal(atlasBrief(again).text,b.text,name+' restore')
}
const open=(room:AdaptiveRoom,name:string)=>{
  assert.equal(meetingState(room),'decided',name)
  assert.equal(atlasBrief(room).heading,'Recommendation',name)
  assert.equal(mobileView(room,'Atlas').status,'Done',name)
  assert.equal(executionPlan(room).problem,undefined,name)
  lacks(handoff(room),/Evidence status/,name)
}
const wrongCatalog:ReviewSource={...catalog,excerpt:'The catalog lists Nexus 1.2.2.'}
const mixedReview:NonNullable<Script['review']>=(claims,evidence)=>claims.map(c=>{
  const listing=evidence.find(e=>/catalog/i.test(e.title))!,tag=evidence.find(e=>/release/i.test(e.title))
  return /catalog/.test(c.text)?{claim:c.id,verdict:'contradicted',evidence:listing.id,quote:listing.excerpt}:
    tag?{claim:c.id,verdict:'supported',evidence:tag.id,quote:tag.excerpt}:{claim:c.id,verdict:'none'}
})

test('boundary 1: a confirmed sibling never validates another claim, and a reviewer’s verdict settles nothing either way',async()=>{
  const endorse='[[settled]] Recommendation - Upgrade now.\nSupporting evidence - The catalog listing of 1.2.3 is confirmed.\nNext action - Upgrade today.'
  // The release is read directly and confirms its own fact. The catalog record Nexus holds does not state the catalog claim.
  const openings={codex:'GitHub lists v1.2.3 as the latest stable release.',claude:plain.claude}
  const t=setup({openings,sources:[release,wrongCatalog],review:mixedReview,chair:()=>endorse})
  const state=(await t.run())!
  assert.deepEqual(t.room.review!.findings.map(f=>f.state).sort(),['confirmed','reported'])
  assert.notEqual(state.stop,'settled')
  assert.notEqual(t.room.messages.at(-1)!.outcome,'decided')
  assert.match(t.room.messages.at(-1)!.text,/catalog listing of 1\.2\.3 is confirmed/)
  closed(t.room,/catalog listing of 1\.2\.3 is confirmed|Upgrade now/,'endorsed open claim')
  assert.match(atlasBrief(t.room).reasons.join('\n'),/Reported, not verified · Claude: The catalog lists 1\.2\.3/)
  // Variants: other wording, no tag, and no confirmed sibling at all.
  for(const [name,text] of [['reworded','[[settled]] Recommendation - Upgrade.\nSupporting evidence - The catalog already lists 1.2.3, so the update is available.'],
    ['untagged','The catalog lists 1.2.3 already. Upgrade today.']]){
    const v=setup({openings,sources:[release,wrongCatalog],review:mixedReview,chair:()=>text})
    await v.run()
    // The open claim is named where it is listed as open. The chair's own certainty is not repeated.
    closed(v.room,name==='reworded'?/already lists 1\.2\.3/:/Upgrade today/,name)
  }
  const only=setup({openings:{codex:'The catalog lists 1.2.3 already, so the update is available.',claude:'I would wait for a quieter day.'},
    sources:[wrongCatalog],review:(claims,evidence)=>claims.map(c=>({claim:c.id,verdict:'contradicted',evidence:'E1',quote:evidence[0].excerpt})),chair:()=>endorse})
  await only.run()
  closed(only.room,/is confirmed/,'only open')

  // A reply that follows the confirmed record, or denies the open claim, is held as well: the claim is still open, and what a
  // reviewer called a contradiction is not a fact the chair may state.
  for(const text of ['[[settled]] Recommendation - Wait for the catalog.\nSupporting evidence - GitHub lists v1.2.3 as the latest stable release.\nNext action - Recheck the catalog tomorrow.',
    '[[settled]] Recommendation - Wait.\nSupporting evidence - The catalog does not list 1.2.3 yet.\nNext action - Recheck tomorrow.',
    '[[settled]] Recommendation - Wait for the catalog.\nSupporting evidence - GitHub lists 1.2.3 as the latest stable release. The catalog lists 1.2.2.\nNext action - Recheck the catalog tomorrow.']){
    const v=setup({openings,sources:[release,wrongCatalog],review:mixedReview,chair:()=>text})
    assert.notEqual((await v.run())!.stop,'settled',text)
    assert.equal(meetingState(v.room),'research',text)
    assert.ok(executionPlan(v.room).problem,text)
  }
  // A conflict between two advisors is not settled by a source one of them fetched and a third called supporting.
  for(const text of ['[[settled]] Recommendation - Upgrade to 1.2.4 after a backup.\nNext action - Take the backup.','[[settled]] Recommendation - Stay on 1.2.3, the latest stable release.\nNext action - Nothing.']){
    const conflict=setup({people:['codex','claude','grok'],openings:{codex:'The latest stable release is 1.2.3.',claude:'The latest stable release is 1.2.4.',grok:'I would wait for a quiet day.'},
      recheck:()=>({searched:true,text:JSON.stringify([{title:'Release v1.2.4',url:'https://github.com/SOTAmachine/orca-roundtable/releases/tag/v1.2.4',date:today,excerpt:'v1.2.4 is the latest stable release.'}])}),
      review:(claims,evidence)=>claims.map(c=>evidence.length?{claim:c.id,verdict:c.text.includes('1.2.4')?'supported':'contradicted',evidence:'E1',quote:evidence[0].excerpt}:{claim:c.id,verdict:'none'}),
      chair:()=>text})
    assert.notEqual((await conflict.run())!.stop,'settled',text)
    assert.ok(conflict.room.review!.findings.every(f=>f.state!=='confirmed' && f.state!=='contradicted'),text)
    assert.ok(executionPlan(conflict.room).problem,text)
  }
})

const confirmedOpenings={codex:'GitHub lists v1.2.3 as the latest stable release. I would upgrade after a backup.',claude:'The catalog lists 1.2.3. Upgrade once the backup is checked.'}
test('boundary 2: a version or operation that Atlas adds does not settle',async()=>{
  const cases:[string,string,RegExp][]=[
    ['version','[[settled]] Recommendation - Upgrade to 9.9.9.\nSupporting evidence - Nexus 9.9.9 is the latest stable release.\nNext action - Install 9.9.9 today.',/9\.9\.9/],
    ['operation','[[settled]] Recommendation - The upgrade is done.\nSupporting evidence - I have installed 1.2.3 on the production server.\nNext action - Tell the team it is live.',/installed 1\.2\.3|upgrade is done/],
    ['passive operation','[[settled]] Recommendation - Nothing more to do.\nSupporting evidence - Nexus 1.2.3 was deployed to every workstation last night.',/was deployed/],
    ['untagged version','Go straight to v2.0.0, it is out.',/2\.0\.0/]]
  for(const [name,text,certainty] of cases){
    const t=setup({openings:confirmedOpenings,sources:[release,catalog],chair:()=>text})
    const state=(await t.run())!
    assert.ok(t.room.review!.findings.every(f=>f.state==='confirmed'),name)
    assert.notEqual(state.stop,'settled',name)
    assert.match(t.room.messages.at(-1)!.text,certainty,name+' transcript')
    closed(t.room,certainty,name)
    assert.match(atlasBrief(t.room).reasons.join('\n'),/Unsupported · Atlas: /,name)
  }
  // Controls: confirmed versions, a version the host asked about, and an operation reported as unverified.
  for(const [name,question,text] of [
    ['confirmed version',trial,'[[settled]] Recommendation - Upgrade to 1.2.3 after a backup.\nSupporting evidence - GitHub lists v1.2.3 as the latest stable release. The catalog lists 1.2.3.\nNext action - Take the backup.'],
    ['host version',trial+' We run 1.1.0 today.','[[settled]] Recommendation - Move from 1.1.0 to 1.2.3 after a backup.\nNext action - Take the backup.'],
    ['advice, not an operation',trial,'[[settled]] Recommendation - Upgrade to 1.2.3.\nNext action - Once the backup is restored in a test, install 1.2.3.']
  ]){
    const t=setup({question,openings:confirmedOpenings,sources:[release,catalog],chair:()=>text})
    assert.equal((await t.run())!.stop,'settled',name)
    open(t.room,name)
  }
})

const followUp=async(room:AdaptiveRoom,text:string,chairText:string,extra:Partial<AdaptiveRoom['messages'][number]>={})=>{
  // What the panel does for a contextual follow-up: append the host message, keep the review, ask in chat format.
  room.messages.push({by:'you',text,at:Date.now(),newTopic:false,dispatch:{people:['codex','claude'],debate:false},...extra})
  const quiet=structuredClone(room)
  await discuss(room,{people:['codex','claude'],summary:false,debate:false,chair},new AbortController().signal,
    async turn=>({text:turn.agent==='codex'?'Noted.':'Still waiting on the catalog.'}),()=>{},async()=>({name:'Atlas',text:chairText}))
  return quiet
}
test('boundary 3: an acknowledgment, a continuation or a chair request does not erase open evidence',async()=>{
  for(const text of ['Thanks.','Continue.','OK, go ahead.','@Atlas please summarize and decide.','Sounds good to me, ship it.']){
    const t=setup({openings:linked,sources:[]})
    await t.run()
    const afterPost=await followUp(t.room,text,overclaim)
    // Right after the host message, before anyone replies, the open evidence is still what the brief says.
    assert.equal(atlasBrief(afterPost).heading,'To verify',text)
    assert.match(atlasBrief(afterPost).checks.join('\n'),/2 reported/,text)
    assert.ok(executionPlan(afterPost).problem,text)
    assert.equal(t.room.messages.at(-1)!.by,'chair',text)
    assert.match(t.room.messages.at(-1)!.text,/The catalog listing is confirmed/,text)
    closed(t.room,/is confirmed|Upgrade now/,text)
    // A hand-set label afterwards changes nothing.
    closed({...t.room,state:'decided'} as AdaptiveRoom,/is confirmed/,text+' decided')
  }
  // Summarize is one more way to ask for a decision. It does not release the hold either.
  const s=setup({openings:linked,sources:[]})
  await s.run()
  s.room.messages.push({by:'codex',summary:true,text:'Recommendation - Upgrade now.\nSupporting evidence - The release is confirmed.',at:Date.now()})
  assert.equal(atlasBrief(s.room).heading,'To verify')
  assert.ok(executionPlan(s.room).problem)
  // The summary's own sentence may be listed, but only as a row that starts with its state.
  const sb=atlasBrief(s.room)
  lacks(JSON.stringify([sb.heading,sb.stateLabel,sb.text,sb.caveats,sb.next,sb.note,sb.checks]),/is confirmed|Upgrade now/)
  assert.ok(sb.reasons.every(row=>/^(?:Contradicted|Unsupported|Reported, not verified|Outdated source) · \S+: /.test(row)),sb.reasons.join(' | '))

  // Control: the host supplies what they know about each open claim. That is new input on those claims.
  const c=setup({openings:linked,sources:[]})
  await c.run()
  // A loose retelling closes nothing. Only the claim's own sentence, stated by the host, does.
  await followUp(c.room,'I checked myself and GitHub does list v1.2.3 as its latest stable release.',overclaim)
  assert.match(atlasBrief(c.room).text,/2 material claims are missing a direct source/)
  await followUp(c.room,'I checked: GitHub lists v1.2.3 as the latest stable release.',overclaim)
  closed(c.room,/is confirmed/,'one claim answered')
  assert.match(atlasBrief(c.room).text,/1 material claim is missing a direct source/)
  await followUp(c.room,'Confirmed: The community catalog lists 1.2.3 for the plugin.',
    '[[settled]] Recommendation - Upgrade to 1.2.3 after a backup.\nNext action - Take the backup.')
  open(c.room,'host answered both claims')
  // A host denial settles the claim as false. A decision built on it is still held.
  const d=setup({openings:linked,sources:[]})
  await d.run()
  await followUp(d.room,'I checked: GitHub lists v1.2.3 as the latest stable release. The community catalog does not list 1.2.3 for the plugin.',overclaim)
  closed(d.room,/catalog listing is confirmed/,'host denied a claim')
  // A question about a claim is not an answer to it.
  const q=setup({openings:linked,sources:[]})
  await q.run()
  await followUp(q.room,'Does GitHub list v1.2.3 as the latest stable release? Does the community catalog list 1.2.3 for the plugin?',overclaim)
  closed(q.room,/is confirmed/,'host asked')
  // Control: a real new topic starts clean.
  const n=setup({openings:linked,sources:[]})
  await n.run()
  await followUp(n.room,'New topic: should the weekly sync move to Tuesday?','[[settled]] Recommendation - Move it to Tuesday.\nNext action - Tell the team.',{newTopic:true})
  open(n.room,'new topic')
  // Control: a supported meeting stays supported through a follow-up, and a later added version is caught.
  const g=setup({openings:confirmedOpenings,sources:[release,catalog],chair:()=>'[[settled]] Recommendation - Upgrade to 1.2.3 after a backup.\nNext action - Take the backup.'})
  await g.run()
  await followUp(g.room,'Thanks. Anything else?','[[settled]] Recommendation - Upgrade to 1.2.3 after a backup.\nNext action - Take the backup tonight.')
  open(g.room,'supported follow-up')
  await followUp(g.room,'Thanks.','[[settled]] Recommendation - Skip to 9.9.9 instead.\nNext action - Install it.')
  closed(g.room,/9\.9\.9/,'added version in a follow-up')
})

test('boundary 4: a hand-set label never shows an unsupported decision as reached or ready',async()=>{
  const t=setup({openings:linked,sources:[]})
  await t.run()
  for(const state of ['decided','ready'] as const){
    const labelled={...t.room,state} as AdaptiveRoom
    closed(labelled,/is confirmed/,state)
    lacks(atlasBrief(labelled).stateLabel,/Decision reached|Ready/,state)
    // Restore does not bring the label back.
    const again=restore(JSON.parse(JSON.stringify(labelled)),t.people) as AdaptiveRoom
    assert.equal(again.state,undefined,state)
  }
  // The other saved labels are kept and change nothing. Archived still closes the meeting.
  for(const state of ['open','waiting','research'] as const){
    const labelled={...t.room,state} as AdaptiveRoom
    closed(labelled,/is confirmed/,state)
    assert.equal((restore(JSON.parse(JSON.stringify(labelled)),t.people) as AdaptiveRoom).state,state)
  }
  assert.equal(meetingState({...t.room,state:'archived'}),'archived')
  // Controls: a supported meeting and a meeting without a review keep the label.
  const good=setup({openings:confirmedOpenings,sources:[release,catalog],chair:()=>'[[settled]] Recommendation - Upgrade to 1.2.3 after a backup.\nNext action - Take the backup.'})
  await good.run()
  assert.equal(meetingState({...good.room,state:'ready'}),'ready')
  assert.equal(mobileView({...good.room,state:'ready'} as AdaptiveRoom,'Atlas').status,'Done')
  assert.equal(executionPlan({...good.room,state:'ready'} as AdaptiveRoom).problem,undefined)
  const fixed=restore({sessionId:'fixed',people:['codex','claude'],format:'debate',length:'fixed',state:'decided',messages:[{by:'you',text:'Pick a day.',at:1},
    {by:'chair',chairName:'Atlas',outcome:'decided',summary:true,text:'Recommendation - Version 9.9.9 on Tuesday.\nNext action - Tell the team.',at:2}]},['codex','claude'])
  assert.equal(meetingState(fixed),'decided')
  assert.equal(atlasBrief(fixed).heading,'Recommendation')
})

// Every factual assertion in the final text needs support, not only versions and operations.
const settledWith=async(text:string,question=trial)=>{
  const t=setup({question,openings:confirmedOpenings,sources:[release,catalog],chair:()=>text})
  const state=(await t.run())!
  assert.ok(t.room.review!.findings.every(f=>f.state==='confirmed'),text)
  return {...t,state}
}
const wrap=(evidence:string)=>'[[settled]] Recommendation - Upgrade now.\nSupporting evidence - '+evidence+'\nNext action - Upgrade today.'
test('boundary 5: an unsupported factual assertion in the final text does not settle',async()=>{
  const added:[string,string,RegExp][]=[
    ['compatibility',wrap('Nexus is compatible with the current Orca host.'),/compatible/],
    ['downtime',wrap('Migration requires no downtime.'),/downtime/],
    ['catalog update',wrap('The catalog was updated yesterday.'),/updated yesterday/],
    ['mixed sentence',wrap('GitHub lists 1.2.3 as the latest stable release and it needs no downtime.'),/downtime/],
    ['fact inside advice','[[settled]] Recommendation - Upgrade now because migration requires no downtime.\nNext action - Upgrade today.',/downtime/],
    ['fact in the recommendation','[[settled]] Recommendation - The upgrade is safe and fully reversible.\nNext action - Upgrade today.',/reversible/],
    ['altered qualifier',wrap('GitHub lists 1.2.3 as the only supported release.'),/only supported/],
    ['added qualifier',wrap('GitHub lists 1.2.3 as the latest stable and security-audited release.'),/audited/],
    ['paraphrase with a new fact',wrap('The newest stable build on GitHub, 1.2.3, has passed every compatibility test.'),/compatibility test/],
    ['swapped relation',wrap('The catalog lists 1.2.3 and nothing newer exists anywhere.'),/newer exists/],
    ['opposite polarity',wrap('The catalog does not list 1.2.3.'),/does not list/],
    ['untagged prose','Nexus runs on every supported Orca host, so upgrade today.',/every supported/],
    ['third person','Rollback takes seconds. Upgrade today.',/Rollback takes/]]
  for(const [name,text,certainty] of added){
    const t=await settledWith(text)
    assert.notEqual(t.state.stop,'settled',name)
    assert.match(t.room.messages.at(-1)!.text,certainty,name+' transcript')
    closed(t.room,certainty,name)
    assert.match(atlasBrief(t.room).reasons.join('\n'),/Unsupported · Atlas: /,name)
    // A hand-set label does not open it either.
    assert.equal(meetingState({...t.room,state:'ready'}),'research',name)
  }
  // Summarize is checked the same way, whoever writes it.
  for(const by of ['chair','codex'] as const){
    const t=await settledWith('[[settled]] Recommendation - Upgrade to 1.2.3 after a backup.\nNext action - Take the backup.')
    open(t.room,'before summarize')
    t.room.messages.push({by:'you',text:'Summarize.',at:Date.now(),newTopic:false,dispatch:{people:['codex','claude'],debate:false}})
    t.room.messages.push({by,...(by==='chair'?{chairName:'Atlas',outcome:'decided' as const}:{}),summary:true,at:Date.now(),
      text:'Recommendation - Upgrade now.\nSupporting evidence - Migration requires no downtime.\nNext action - Upgrade today.'})
    closed(t.room,/downtime/,'summarize by '+by)
    for(const state of ['decided','ready'] as const) assert.equal(meetingState({...t.room,state}),'research',by+' '+state)
    assert.match(atlasBrief(t.room).reasons.join('\n'),/^Unsupported · \S+: [^\n]*downtime/,by)
    assert.equal(atlasBrief(t.room).heading,'To verify',by)
    assert.ok(executionPlan(t.room).problem,by)
    // Reload keeps it held.
    const again=restore(JSON.parse(JSON.stringify(t.room)),t.people) as AdaptiveRoom
    assert.notEqual(meetingState(again),'decided',by)
    assert.equal(atlasBrief(again).heading,'To verify',by+' restored')
    assert.ok(executionPlan({...again,state:'ready'} as AdaptiveRoom).problem,by+' restored')
  }
})

test('boundary 5 control: supported facts, advice, questions and conditions still settle',async()=>{
  const fine:[string,string][]=[
    ['restated evidence',wrap('GitHub lists 1.2.3 as the latest stable release. The catalog lists 1.2.3.')],
    ['two facts joined',wrap('The latest stable release on GitHub is 1.2.3, and the catalog lists 1.2.3.')],
    ['advice only','[[settled]] Recommendation - Upgrade to 1.2.3 after a verified backup.\nNext action - Take the backup, then upgrade and tell the team.'],
    ['conditional next step','[[settled]] Recommendation - Upgrade to 1.2.3.\nNext action - Once the backup restores cleanly in a test, upgrade. If the restore fails, stop and ask the room.'],
    ['open question','[[settled]] Recommendation - Upgrade to 1.2.3 after a backup.\nUnresolved questions - Whether the migration needs downtime is not verified.\nNext action - Take the backup.'],
    ['stated as unverified','[[settled]] Recommendation - Upgrade to 1.2.3 after a backup.\nUnresolved questions - Compatibility with the current host is unverified.\nNext action - Take the backup.'],
    ['stance','I would upgrade to 1.2.3 after a backup. We recommend a quiet day for it.']]
  // Fail closed: wording the product cannot match word for word against a confirmed fact holds, even when it is true.
  const strict:[string,string][]=[
    ['paraphrase',wrap('The latest stable release on GitHub is 1.2.3, and the catalog lists it too.')],
    ['combined',wrap('GitHub and the catalog both list 1.2.3.')],
    ['about the review',wrap('The release and the catalog listing were each confirmed by an independent reviewer.')],
    ['unverified, offered as evidence',wrap('GitHub lists 1.2.3 as the latest stable release. Compatibility with the current host is unverified.')],
    ['advice with a reason','[[settled]] Recommendation - Upgrade to 1.2.3 after a backup. You should rehearse the rollback first, since downtime might be needed.\nNext action - Take the backup.'],
    ['denied operation','[[settled]] Recommendation - Upgrade to 1.2.3.\nNext action - Install 1.2.3 after the backup. Nothing was installed yet.']]
  const loose:string[]=[]
  for(const [name,text] of strict){
    const t=await settledWith(text)
    if(t.state.stop==='settled' || !executionPlan(t.room).problem || !/Unsupported · Atlas: /.test(atlasBrief(t.room).reasons.join('\n'))) loose.push(name)
  }
  assert.deepEqual(loose,[])
  const bad:string[]=[]
  for(const [name,text] of fine){
    const t=await settledWith(text)
    if(t.state.stop!==(text.startsWith('[[settled]]')?'settled':'done')){ bad.push(name+' '+JSON.stringify(atlasBrief(t.room).reasons)); continue }
    if(text.startsWith('[[settled]]')) open(t.room,name)
    else assert.equal(atlasBrief(t.room).held,undefined,name)
  }
  assert.deepEqual(bad,[])
  // A fact the host stated is support.
  const hosted=await settledWith(wrap('The current Orca host is version 1.1.0. GitHub lists 1.2.3 as the latest stable release.'),trial+' The current Orca host is version 1.1.0.')
  assert.equal(hosted.state.stop,'settled')
  // The host's question and instructions are not facts.
  const asked=await settledWith(wrap('The catalog was updated yesterday.'),trial+' Was the catalog updated yesterday? Check whether it was updated.')
  assert.notEqual(asked.state.stop,'settled')
  // The host's statement joined to something else is a new sentence, and held.
  const joined=await settledWith(wrap('The current Orca host is version 1.1.0, and it supports 1.2.3.'),trial+' The current Orca host is version 1.1.0.')
  assert.notEqual(joined.state.stop,'settled')
  // A choice with nothing to check still settles on the views the advisors gave.
  const choice=setup({question:'Should the weekly sync move to Tuesday or stay on Thursday? Advice only.',
    openings:{codex:'I would move it to Tuesday so the week starts with a plan.',claude:'I prefer Thursday because people are settled by then.'},
    chair:()=>'[[settled]] Recommendation - Move it to Tuesday.\nNext action - Tell the team.'})
  assert.equal((await choice.run())!.stop,'settled')
  open(choice.room,'nonfactual choice')
  // A reason offered as evidence is a statement without a direct source, even for a matter of taste.
  const reasoned=setup({question:'Should the weekly sync move to Tuesday or stay on Thursday? Advice only.',
    openings:{codex:'I would move it to Tuesday.',claude:'I prefer Thursday.'},
    chair:()=>'[[settled]] Recommendation - Move it to Tuesday.\nSupporting evidence - Tuesday starts the week with a plan.\nNext action - Tell the team.'})
  assert.notEqual((await reasoned.run())!.stop,'settled')
  assert.ok(executionPlan(reasoned.room).problem)
})

// Shared words do not prove who said what. Each assertion needs one piece of
// evidence that carries its subject, relation, object, qualifiers and polarity together.
test('boundary 6: a supported qualifier moved onto another claim does not settle',async()=>{
  const moved:[string,string,RegExp][]=[
    ['qualifier transfer',wrap('The catalog lists 1.2.3 as the latest stable release.'),/catalog lists 1\.2\.3 as the latest/],
    ['catalog is the release',wrap('The catalog is the latest stable release.'),/catalog is the latest/],
    ['release is the listing',wrap('The latest stable release is the catalog listing.'),/is the catalog listing/],
    ['coordinated transfer',wrap('GitHub and the catalog both list 1.2.3 as the latest stable release.'),/both list 1\.2\.3 as the latest/],
    ['parenthetical transfer',wrap('The latest stable release, 1.2.3, is listed by the catalog.'),/is listed by the catalog/],
    ['shared predicate',wrap('The catalog lists 1.2.3 and names it the latest stable release.'),/names it the latest/],
    ['wrapped in the review',wrap('The catalog listing as the latest stable release is confirmed.'),/catalog listing as the latest/],
    ['swapped entities',wrap('The latest stable release lists GitHub 1.2.3.'),/release lists GitHub/],
    ['scope qualifier',wrap('The catalog lists only 1.2.3.'),/only 1\.2\.3/],
    ['untagged prose','The catalog lists 1.2.3 as the latest stable release, so upgrade today.',/catalog lists 1\.2\.3 as the latest/]]
  for(const [name,text,certainty] of moved){
    const t=await settledWith(text)
    assert.notEqual(t.state.stop,'settled',name)
    closed(t.room,certainty,name)
    assert.match(atlasBrief(t.room).reasons.join('\n'),/Unsupported · Atlas: /,name)
    assert.equal(meetingState({...t.room,state:'ready'}),'research',name)
    // Wherever the chair's sections are shown while held, they are marked unverified.
    const pack=handoff(t.room)
    assert.match(pack,/## Evidence status/,name)
    assert.match(pack,/^## Original reply · /m,name)
    // The chair's words appear only under the evidence status or an Original reply heading.
    for(const part of pack.split(/^## /m).slice(1)) if(certainty.test(part)) assert.match(part,/^(?:Evidence status|Original reply · )/,name+' '+part.slice(0,60))
  }
  // Summarize is read the same way, by the chair or an advisor, and after a reload.
  for(const by of ['chair','codex'] as const){
    const t=await settledWith('[[settled]] Recommendation - Upgrade to 1.2.3 after a backup.\nNext action - Take the backup.')
    t.room.messages.push({by:'you',text:'Summarize.',at:Date.now(),newTopic:false,dispatch:{people:['codex','claude'],debate:false}})
    t.room.messages.push({by,...(by==='chair'?{chairName:'Atlas',outcome:'decided' as const}:{}),summary:true,at:Date.now(),
      text:'Recommendation - Upgrade now.\nSupporting evidence - The catalog lists 1.2.3 as the latest stable release.\nNext action - Upgrade today.'})
    closed(t.room,/catalog lists 1\.2\.3 as the latest/,'summarize by '+by)
    const again=restore(JSON.parse(JSON.stringify(t.room)),t.people) as AdaptiveRoom
    assert.equal(atlasBrief(again).heading,'To verify',by)
    assert.equal(mobileView(again,'Atlas').status,'Done',by)
    assert.ok(executionPlan({...again,state:'ready'} as AdaptiveRoom).problem,by)
  }
})

test('boundary 6 control: true attribution and coordinated paraphrases still settle',async()=>{
  const fine:[string,string][]=[
    ['each source in its own clause',wrap('GitHub lists 1.2.3 as the latest stable release, and the catalog lists 1.2.3.')],
    ['reversed order',wrap('The catalog lists 1.2.3, and GitHub lists 1.2.3 as the latest stable release.')],
    ['copular form',wrap('1.2.3 is the latest stable release on GitHub.')],
    ['advice and a condition','[[settled]] Recommendation - Upgrade to 1.2.3 after a backup.\nNext action - If the catalog lists a newer release by then, stop and ask the room. Otherwise upgrade.']]
  const bad:string[]=[]
  for(const [name,text] of fine){
    const t=await settledWith(text)
    if(t.state.stop!=='settled'){ bad.push(name+' '+JSON.stringify(atlasBrief(t.room).reasons)); continue }
    open(t.room,name)
    lacks(handoff(t.room),/Original reply · /,name)
  }
  assert.deepEqual(bad,[])
  // Fail closed: true sentences in a wording no template has are held. A pronoun, a merged subject or a moved clause is enough.
  const strict:[string,string][]=[
    ['pronoun',wrap('The catalog lists 1.2.3, and GitHub lists it as the latest stable release.')],
    ['coordinated subjects',wrap('GitHub and the catalog both list 1.2.3.')],
    ['coordinated objects',wrap('1.2.3 is listed by GitHub and the catalog.')],
    ['attribution lead',wrap('According to GitHub, 1.2.3 is the latest stable release.')],
    ['parenthetical',wrap('The latest stable release, 1.2.3, is listed by GitHub.')]]
  const loose:string[]=[]
  for(const [name,text] of strict){
    const t=await settledWith(text)
    if(t.state.stop==='settled' || !executionPlan(t.room).problem) loose.push(name)
  }
  assert.deepEqual(loose,[])
})

test('boundary 6: other domains are read the same way',()=>{
  const fact=(claim:string,quote=claim)=>({state:'confirmed',kind:'fact',by:'Codex',reviewer:'Claude',claim,quote,source:{title:'Runbook'}})
  const review={at:1,findings:[fact('Billing calls Ledger on every invoice.'),fact('Postgres 16.2 is the current minor release.'),
    fact('The staging cluster runs Postgres 16.2.'),fact('The EU region stores customer backups for 30 days.'),fact('The US region does not store customer backups.')]}
  const messages=[{by:'you',text:'Should reporting move to the replica? The replica lags the primary by 5 seconds. Advice only.',at:0}]
  const hold=(text:string)=>evidenceHold(review,messages,{text:'[[settled]] Recommendation - Move it.\nSupporting evidence - '+text+'\nNext action - Plan the move.',by:'Atlas'})
  const held:[string,string][]=[
    ['swapped entities','Ledger calls Billing on every invoice.'],
    ['qualifier transfer','The staging cluster is the current minor release.'],
    ['same version, moved qualifier','The staging cluster runs Postgres 16.2 as the current minor release.'],
    ['object from another claim','The US region stores customer backups for 30 days.'],
    ['polarity','The EU region does not store customer backups.'],
    ['changed figure','The EU region stores customer backups for 90 days.'],
    ['host fact reversed','The primary lags the replica by 5 seconds.'],
    ['coordinated transfer','The EU region and the US region store customer backups for 30 days.']]
  for(const [name,text] of held){
    const h=hold(text)
    assert.ok(h,name)
    assert.ok(h!.open.some(f=>f.added && f.state==='unsupported' && f.claim===text),name)
  }
  const fine:[string,string][]=[
    ['same relation','Billing calls Ledger on every invoice.'],
    ['two sources, two clauses','Postgres 16.2 is the current minor release, and the staging cluster runs Postgres 16.2.'],
    ['shorter','The EU region stores customer backups.'],
    ['negative kept','The US region does not store customer backups.'],
    ['host fact','The replica lags the primary by 5 seconds.'],
    ['advice','Move reporting once the replica lag is measured again.']]
  // A reviewer's word confirms none of these, so the hold stays either way. What differs is whether the chair's sentence is listed as a new statement.
  const listed=fine.filter(([,text])=>{ const h=hold(text); assert.ok(h,text); return h!.open.some(f=>f.added) }).map(([name])=>name)
  // Only a sentence that is word for word an open claim or the host's own statement is not listed again. Under an evidence
  // heading a shorter form, a joined form and advice are all read as statements.
  assert.deepEqual(listed,['two sources, two clauses','shorter','advice'])
})

test('display: the adaptive line follows the hold at once and keeps other stop reasons',async()=>{
  const t=await settledWith('[[settled]] Recommendation - Upgrade to 1.2.3 after a backup.\nNext action - Take the backup.')
  assert.match(atlasBrief(t.room).checks[0],/· Settled · /)
  const summary=(text:string)=>{
    t.room.messages.push({by:'you',text:'Summarize.',at:Date.now(),newTopic:false,dispatch:{people:['codex','claude'],debate:false}})
    t.room.messages.push({by:'chair',chairName:'Atlas',outcome:'decided',summary:true,at:Date.now(),text})
  }
  // Held by a later summary, before any save or reload: the stored run still says settled, the line does not.
  summary('Recommendation - Upgrade now.\nSupporting evidence - The catalog lists 1.2.3 as the latest stable release.\nNext action - Upgrade today.')
  assert.equal(t.room.adaptive!.stop,'settled')
  for(const line of [atlasBrief(t.room).checks[0],mobileView(t.room,'Atlas').atlas.checks[0]]){
    // The open statement is the chair's own. It is named as that, not as a claim from the discussion.
    assert.match(line,/· Blocked · \d+:\d\d · Atlas’s reply states 1 thing without a direct source\.$/)
    lacks(line,/Settled|recommendation was given/)
  }
  // After a reload that recorded the hold, a supported summary reads Settled again.
  const again=restore(JSON.parse(JSON.stringify(t.room)),t.people) as AdaptiveRoom
  assert.equal(again.adaptive!.stop,'blocked')
  again.messages.push({by:'you',text:'Summarize.',at:Date.now(),newTopic:false,dispatch:{people:['codex','claude'],debate:false}})
  again.messages.push({by:'chair',chairName:'Atlas',outcome:'decided',summary:true,at:Date.now(),
    text:'Recommendation - Upgrade to 1.2.3 after a backup.\nSupporting evidence - GitHub lists 1.2.3 as the latest stable release, and the catalog lists 1.2.3.\nNext action - Take the backup.'})
  assert.match(atlasBrief(again).checks[0],/· Settled · \d+:\d\d · Evidence reviewed and a recommendation was given\.$/)
  open(again,'supported after held')
  // Any other stop reason is shown as saved, held or not.
  for(const [stop,label] of [['budget','Request ceiling reached'],['time','Time limit reached'],['no-progress','No new evidence'],['cancelled','Stopped'],['host','Your input needed']] as const)
    for(const room of [t.room,again]) assert.match(atlasBrief({...room,adaptive:{...room.adaptive!,stop,reason:'Saved reason.'}} as AdaptiveRoom).checks[0],new RegExp('· '+label+' · \\d+:\\d\\d · Saved reason\\.$'),stop)
  // A blocked run without a standing decision stays blocked.
  const blocked={...again,messages:again.messages.slice(0,-2),adaptive:{...again.adaptive!,stop:'blocked' as const,reason:'Chat only is on. No web recheck was made.'}} as AdaptiveRoom
  assert.match(atlasBrief(blocked).checks[0],/· Blocked · \d+:\d\d · /)
})

// The result card. Recommendation first and marked provisional, every claim in full and grouped,
// one status line, one next step. Markdown from advisor replies never reaches the card.
test('card: provisional lead, every claim in full without markdown, one status line',()=>{
  const people:Agent[]=['codex','claude']
  const codex='**Facts:** [GitHub\'s latest stable release, Dec 18, 2026]('+releaseUrl+') and the [community catalog, checked Dec 18, 2026]('+catalogUrl+') both list Nexus v1.2.3. '+
    'The `orca-plugin.json` manifest in the tagged release declares **minimum Orca host 0.9.4**, which is older than the host most installs run today. '+
    'Risk: the release notes mention a one-time migration of saved meetings that runs on first start and cannot be undone without a backup of the meeting store taken beforehand, so anyone who skips the backup has no supported way back to the previous version if the migration misreads an older archive.'
  const claude='## What I found\n\n- The [catalog entry]('+catalogUrl+') was last updated on Dec 18, 2026 and lists **1.2.3** as the newest version.\n'+
    '- The release assets were published by the __SOTAmachine__ account, see '+releaseUrl+'.\n- The catalog lists 1.2.2.'
  const chairText='Recommendation - Upgrade Nexus to 1.2.3 this week, after exporting the meeting store. The two sources agree on the version. Tell the team on Monday.\n'+
    'Supporting evidence - The migration takes under a minute on a typical install.\nNext action - Export the meeting store, then upgrade one machine first.'
  const messages=[{by:'you' as const,text:trial,at:1,dispatch:{people,debate:true}},
    {by:'codex' as const,phase:'opening' as const,at:2,text:codex},{by:'claude' as const,phase:'opening' as const,at:3,text:claude},
    {by:'chair' as const,chairName:'Atlas',phase:'synthesis' as const,outcome:'research' as const,at:4,text:chairText}]
  const picked=materialClaims({people,messages,models:{}} as never)
  assert.equal(picked.length,6)
  assert.ok(picked.some(c=>c.text.length>240 && c.text.endsWith('misreads an older archive.')),'the entire long claim is stored')
  const findings=picked.map((c,i)=>({state:i===5?'confirmed':i===4?'stale':'reported',kind:c.kind,by:c.by,agent:c.agent,message:c.message,claim:c.text,
    ...(i===5?{source:{title:'Orca community catalog · direct read',kind:'web',url:catalogUrl,date:'2026-12-18'},quote:'The catalog lists 1.2.2 for sotamachine.roundtable.',reviewer:directReviewer}:
      i===4?{source:{title:'Orca community catalog · direct read',kind:'web',url:catalogUrl,date:'2026-12-18'},quote:'The release assets were published by the SOTAmachine account.',reviewer:'Codex'}:{})}))
  assert.equal(picked[5].text,'The catalog lists 1.2.2.')
  const room=restore({sessionId:'card',people,chairId:chair.id,autoChair:true,web:true,length:'adaptive',messages,
    review:{status:'partial',reviewers:['Claude','Codex'],findings},
    adaptive:{round:2,phase:'stopped',stop:'blocked',reason:'The chair reply states something no confirmed source supports. No decision is recorded.',ms:184000,
      requests:{used:10,ceiling:13,discussion:4,review:2,recheck:1,challenge:1,chair:2}}},people) as AdaptiveRoom
  const b=atlasBrief(room)
  // 1. The recommendation leads, in one or two sentences, under the label, with what would change it.
  assert.equal(b.held,true)
  assert.equal(b.heading,'To verify')
  assert.equal(b.label,'Saved advice · check sources again')
  assert.equal(b.provisional,'Upgrade Nexus to 1.2.3 this week, after exporting the meeting store. The two sources agree on the version. …')
  // Nobody named a missing fact, so no line is made up for it.
  assert.equal(b.change,undefined)
  assert.equal(b.note,'')
  // 2. Every claim: the six reviewed ones and what Atlas added. None shortened, none carrying markdown or half a link.
  assert.equal(b.claims.filter(c=>c.by!=='Atlas').length,6)
  assert.ok(b.claims.some(c=>c.by==='Atlas' && c.state==='unsupported'))
  assert.equal(b.claims.length,6+evidenceHold(room.review,room.messages)!.open.filter(f=>f.added).length)
  for(const c of b.claims){
    lacks(c.text,/\*\*|__|`|\]\(|\[|\]|https?:|^#|^[-*•] |…|\s{2}/,'markdown in '+c.text)
    assert.match(c.text,/[.!?]$/,'whole sentence: '+c.text)
    assert.ok(!c.cut,c.text)
  }
  const texts=b.claims.map(c=>c.text)
  assert.ok(texts.includes('GitHub\'s latest stable release, Dec 18, 2026 and the community catalog, checked Dec 18, 2026 both list Nexus v1.2.3.'),texts.join('\n'))
  assert.ok(texts.includes('The orca-plugin.json manifest in the tagged release declares minimum Orca host 0.9.4, which is older than the host most installs run today.'))
  assert.ok(texts.some(t=>t.endsWith('has no supported way back to the previous version if the migration misreads an older archive.')),'the cut claim is shown whole')
  assert.ok(texts.includes('The release assets were published by the SOTAmachine account.'))
  // Grouped by state in a fixed order, each with its author, and its source and date when one was checked.
  const order=claimGroups.map(([state])=>state)
  assert.deepEqual(b.claims.map(c=>order.indexOf(c.state)),b.claims.map(c=>order.indexOf(c.state)).sort((x,y)=>x-y))
  assert.deepEqual([...new Set(b.claims.map(c=>c.state))],['confirmed','unsupported','stale','reported'])
  const checked=b.claims.find(c=>c.state==='confirmed')!
  assert.deepEqual([checked.by,checked.source,checked.date,checked.checked],['Claude','Orca community catalog · direct read','Dec 18, 2026',true])
  const pointed=b.claims.find(c=>c.text.startsWith('GitHub\'s latest'))!
  assert.deepEqual([pointed.source,pointed.date,pointed.checked],['Advisor link · github.com','',false])
  assert.deepEqual([b.claims.find(c=>c.by==='Atlas')!.source,b.claims.find(c=>c.text.startsWith('The orca-plugin'))!.source],['',''])
  // 3. One status line: round, elapsed, stop reason, reviewers, verified and reported counts. The detail stays behind it.
  // The count is of advisor claims. The chair's own statements are listed apart and are not claims.
  assert.equal(b.status!.line,'Blocked · 1 of '+b.claims.filter(c=>c.message!==undefined).length+' claims confirmed · Round 2 of 3 · 3:04')
  assert.ok(b.claims.some(c=>c.message===undefined))
  assert.deepEqual(b.status!.detail,[...b.checks,'Reviewed by Claude, Codex'])
  assert.equal(b.checks.length,2)
  // 4. One next step. The summary keeps the word limit. The claim list is evidence and is not part of it.
  // The chair's step acts on the unverified recommendation, so Nexus names the first open claim to check instead.
  assert.equal(b.next!.kind,'step')
  assert.match(b.next!.text,/^Check a primary source for “.+”, or reply with what you know\.$/)
  lacks(b.next!.text,/Export the meeting store/)
  assert.ok(summaryWords(b)<=wordLimit,String(summaryWords(b)))
  assert.ok(countWords(b.claims.map(c=>c.text).join(' '))>wordLimit)
  // The phone gets the same card without source titles, dates or addresses.
  const phone=mobileView(room,'Atlas')
  assert.deepEqual(phone.atlas.claims.map(c=>c.text),texts)
  assert.deepEqual(Object.keys(phone.atlas.claims.find(c=>c.state==='confirmed')!).sort(),['by','checked','state','text'])
  lacks(JSON.stringify(phone.atlas.claims),/direct read|github\.com|Dec 18, 2026"/,'phone')
  // A claim whose message is gone is shown as saved and marked as cut, never silently shortened.
  const lost=restore(JSON.parse(JSON.stringify(room)),people) as AdaptiveRoom
  const legacy=lost.review!.findings.find(f=>f.claim.length>240)!
  legacy.claim=legacy.claim.slice(0,240)
  lost.messages[1].text='Edited away.'
  const cut=atlasBrief(lost).claims.filter(c=>c.cut)
  assert.ok(cut.length>=1)
  lacks(cut[0].text,/…/)
  // Marks only are removed. Words, numbers and file names stay, and nothing becomes markup.
  assert.equal(plainClaim('**Facts:** see `a_b.json` and [the *list*](https://example.com/x_y), **v1.2.3** <b>now</b>.').text,'See a_b.json and the list, v1.2.3 <b>now</b>.')
  assert.equal(plainClaim('[half a link]( and the [other half, 2026]( both list 3 * 4 items').text,'Half a link and the other half, 2026 both list 3 * 4 items')
  assert.equal(plainClaim('- 1.2.3 is listed, see https://example.com/a.').text,'1.2.3 is listed.')
  // A supported decision keeps its own layout and still lists every claim under one status line.
  const done=restore({sessionId:'card2',people,chairId:chair.id,autoChair:true,web:true,length:'adaptive',messages:[messages[0],
    {by:'codex',phase:'opening',at:2,text:'GitHub lists v1.2.3 as the latest stable release.'},{by:'claude',phase:'opening',at:3,text:'The catalog lists Nexus 1.2.3.'},
    {by:'chair',chairName:'Atlas',phase:'synthesis',outcome:'decided',summary:true,at:4,text:'Recommendation - Upgrade to 1.2.3 after a backup.\nNext action - Take the backup.'}],
    review:{status:'reviewed',reviewers:['Claude','Codex'],findings:[
      {state:'confirmed',kind:'fact',by:'Codex',agent:'codex',message:1,claim:'GitHub lists v1.2.3 as the latest stable release.',source:{title:release.title,kind:'web',url:releaseUrl,date:'2026-12-18'},quote:release.excerpt,reviewer:directReviewer},
      {state:'confirmed',kind:'fact',by:'Claude',agent:'claude',message:2,claim:'The catalog lists Nexus 1.2.3.',source:{title:catalog.title,kind:'web',url:catalogUrl,date:'2026-12-18'},quote:catalog.excerpt,reviewer:directReviewer}]},
    adaptive:{round:1,phase:'stopped',stop:'settled',reason:'Evidence reviewed and a recommendation was given.',ms:61000,requests:{used:7,ceiling:13,discussion:4,review:2,recheck:0,challenge:0,chair:1}}},people) as AdaptiveRoom
  const d=atlasBrief(done)
  assert.deepEqual([d.heading,d.text,d.label,d.held],['Recommendation','Upgrade to 1.2.3 after a backup.',undefined,undefined])
  assert.deepEqual(d.claims.map(c=>[c.state,c.by,c.source,c.date]),[['confirmed','Codex',release.title,'Dec 18, 2026'],['confirmed','Claude',catalog.title,'Dec 18, 2026']])
  assert.equal(d.status!.line,'Settled · 2 of 2 claims confirmed · Round 1 of 3 · 1:01')
  assert.ok(summaryWords(d)<=wordLimit)
})

// A sample meeting. Synthetic text only. Both advisors repeat the two facts the direct
// read holds, the chair recommends waiting, puts a source address on its own line and names the next step.
const pad=(n:number)=>String(n).padStart(2,'0')
const clock=new Date()
const localToday=clock.getFullYear()+'-'+pad(clock.getMonth()+1)+'-'+pad(clock.getDate())
const saidToday=clock.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})
const release8='https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.3.6'
const github8:ReviewSource={kind:'web',title:'GitHub release · direct read',url:release8,date:localToday,read:localToday,direct:true,
  excerpt:'GitHub lists v0.3.6 as the latest stable release. Retrieved '+localToday+'.'}
// As the listing arrives without a publication date: marked for its unknown date, read today.
const catalog8:ReviewSource={kind:'web',title:'Orca community catalog · direct read',url:catalogUrl,read:localToday,stale:true,direct:true,
  excerpt:'The catalog lists 0.3.6 for sotamachine.roundtable. Retrieved '+localToday+'. No publication date supplied.'}
const sampleMeetingOpenings={
  codex:'**Facts:** GitHub marks [v0.3.6]('+release8+') as Latest, published '+saidToday+'. The Orca community catalog lists Nexus 0.3.6. The catalog entry pins commit 4f2a9c1 for 0.3.6.\n\n'+
    '**Unverified:** I could not confirm that the commit in the listing matches the v0.3.6 tag.\n\n**Recommendation:** I would wait until the pinned commit is checked.',
  claude:'- The catalog lists 0.3.6 and GitHub marks v0.3.6 Latest.\n- The v0.3.6 release notes list a fix for the phone tab and no breaking changes.\n'+
    '- Release integrity is unverified: no checksum or signature is listed for the v0.3.6 assets.\n- Nexus 0.3.6 requires Orca 1.4.0 or newer according to its manifest.\n\nI would wait one day.'}
const sampleMeetingChair='[[research]] Recommendation - Provisionally wait on Nexus v0.3.6.\nSupporting evidence - See the release page.\n'+release8+'\n'+
  'Unresolved questions - Whether the commit in the listing matches the v0.3.6 tag.\n'+
  'Next action - Confirm the pinned commit, the download and the Orca version before updating.'
const silent:NonNullable<Script['review']>=claims=>claims.map(c=>({claim:c.id,verdict:'none'}))
const sampleMeeting=async(change:Partial<Script>={})=>{
  const t=setup({openings:sampleMeetingOpenings,searched:true,sources:[github8,catalog8],review:silent,chair:()=>sampleMeetingChair,...change})
  const state=(await t.run())!
  return {...t,state,brief:atlasBrief(t.room),hold:evidenceHold(t.room.review,t.room.messages)}
}
test('sample meeting: facts the direct read holds are confirmed with source and date, duplicates merge, and nothing but claims is listed',async()=>{
  const t=await sampleMeeting()
  const findings=t.room.review!.findings
  // Six claims, not nine. The two facts both advisors stated are one row each, under both names.
  assert.equal(findings.length,6,findings.map(f=>f.claim).join('\n'))
  assert.deepEqual(findings.map(f=>f.state),['confirmed','confirmed','reported','reported','reported','reported'])
  assert.deepEqual(findings.slice(0,2).map(f=>[f.by,f.source?.title,f.source?.date,f.source?.read,f.reviewer]),[
    ['Codex, Claude',github8.title,localToday,localToday,directReviewer],['Codex, Claude',catalog8.title,undefined,localToday,directReviewer]])
  assert.deepEqual(findings.slice(0,2).map(f=>f.quote),['GitHub lists v0.3.6 as the latest stable release.','The catalog lists 0.3.6 for sotamachine.roundtable.'])
  assert.ok(findings.slice(2).every(f=>!f.source && f.state==='reported'),'the rest stays reported only')
  // The direct read spent no advisor request on the claims it settled, and both seats still reviewed the rest.
  assert.deepEqual([...t.room.review!.reviewers].sort(),['Claude','Codex',directReviewer])
  assert.equal(t.room.review!.reviewers[0],directReviewer)
  assert.equal(t.room.review!.status,'partial')
  // A saved copy restores the same states with their source, quote and reviewer.
  const again=savedReview(JSON.parse(JSON.stringify(t.room.review)),t.room.messages)!
  assert.deepEqual(again.findings.map(f=>[f.state,f.by,f.source?.title,f.source?.read]),findings.map(f=>[f.state,f.by,f.source?.title,f.source?.read]))

  // The decision stays held and blocked: four claims are open. Advice is still advice.
  assert.ok(t.state.stop==='blocked' || t.state.stop==='no-progress',t.state.stop)
  // A line offered as evidence is listed. The step is advice and is not.
  assert.deepEqual(t.hold!.open.filter(f=>f.added).map(f=>f.claim),['See the release page.'])
  assert.equal(t.hold!.open.length,5)
  assert.equal(meetingState(t.room),'research')
  assert.ok(executionPlan(t.room).problem,'Review and send stays blocked')
  assert.equal(t.room.messages.at(-1)!.outcome,'research')

  // The card: answer, next step, the specific missing fact, six claims, one status line.
  const b=t.brief
  assert.deepEqual([b.held,b.label,b.provisional],[true,provisionalLabel,'Provisionally wait on Nexus v0.3.6.'])
  assert.deepEqual(b.next,{kind:'step',text:'Confirm the pinned commit, the download and the Orca version before updating.'})
  assert.equal(b.change,'Whether the commit in the listing matches the v0.3.6 tag.')
  // Six advisor claims. Atlas's unchecked line is listed after them under its own name.
  const advised=b.claims.filter(c=>c.by!=='Atlas')
  assert.equal(advised.length,6)
  assert.equal(b.claims.length,7)
  for(const c of advised){
    lacks(c.text,/^\W*\/\/|github\.com|https?:|Provisionally wait|Confirm the catalog|could not confirm/,'not a claim: '+c.text)
    assert.match(c.text,/^[A-Z].*[.!?]$/,c.text)
  }
  assert.deepEqual(advised.map(c=>[c.state,c.by,c.text,c.source,c.date,c.checked]),[
    ['confirmed','Codex, Claude','GitHub marks v0.3.6 as Latest, published '+saidToday+'.',github8.title,saidToday,true],
    ['confirmed','Codex, Claude','The Orca community catalog lists Nexus 0.3.6.',catalog8.title,'read '+saidToday,true],
    ['reported','Codex','The catalog entry pins commit 4f2a9c1 for 0.3.6.','','',false],
    ['reported','Claude','The v0.3.6 release notes list a fix for the phone tab and no breaking changes.','','',false],
    ['reported','Claude','Release integrity is unverified: no checksum or signature is listed for the v0.3.6 assets.','','',false],
    ['reported','Claude','Nexus 0.3.6 requires Orca 1.4.0 or newer according to its manifest.','','',false]])
  assert.match(b.status!.line,/^(?:Blocked|No new evidence) · 2 of 6 claims confirmed · Round \d of 3 · \d+:\d\d$/)
  lacks(b.status!.line,/\n|Reviewed by|reported only/)
  assert.ok(summaryWords(b)<=wordLimit,String(summaryWords(b)))
  // Research limits are a flag on the same line, never a second one.
  t.room.research={status:'partial',sources:[github8,catalog8],note:'Official metadata read directly. Compatibility and release integrity remain unverified. Some dates are old or unknown.'}
  assert.match(atlasBrief(t.room).status!.line,/^(?:Blocked|No new evidence) · 2 of 6 claims confirmed · Round \d of 3 · \d+:\d\d · research partial$/)
  // The phone gets the same card without source names or dates.
  const phone=mobileView(t.room,'Atlas')
  assert.deepEqual(phone.atlas.claims.map(c=>c.text),b.claims.map(c=>c.text))
  lacks(JSON.stringify(phone.atlas.claims),/direct read|github\.com|read [A-Z][a-z]{2} \d/,'phone')
})

test('sample meeting controls: nothing simulated, outdated, model-supplied, negated or half supported is ever confirmed',async()=>{
  const states=(t:Awaited<ReturnType<typeof sampleMeeting>>)=>t.room.review!.findings.map(f=>f.state)
  // The same sources as a model's citations, or restored from a saved meeting: no direct read, nothing confirmed.
  for(const sources of [[github8,catalog8].map(({direct,...s})=>s),[github8,catalog8].map(s=>({...s,supplier:'codex' as Agent}))]){
    const t=await sampleMeeting({sources})
    assert.ok(!states(t).includes('confirmed'),JSON.stringify(states(t)))
    assert.match(t.brief.status!.line,/^(?:Blocked|No new evidence) · 0 of \d claims confirmed/)
  }
  const one=(text:string,sources:ReviewSource[])=>{
    const {claims}=claimOf(text)
    return claims.length?directSupport(claims[0],sources,trial):undefined
  }
  const both=[github8,catalog8]
  assert.equal(one('GitHub marks v0.3.6 as Latest.',both)?.source.title,github8.title)
  assert.equal(one('The catalog lists Nexus 0.3.6.',both)?.source.title,catalog8.title)
  const whole=one('The catalog lists 0.3.6 and GitHub marks v0.3.6 Latest.',both)
  assert.deepEqual([whole?.source.title,whole?.also],[catalog8.title,'Also '+github8.title+'.'])
  // An outdated record, a listing read days ago, and one that trails the release.
  const old=new Date(Date.now()-40*86400000).toISOString().slice(0,10)
  assert.equal(one('GitHub marks v0.3.6 as Latest.',[{...github8,date:old,stale:true}]),undefined)
  assert.equal(one('The catalog lists Nexus 0.3.6.',[{...catalog8,read:old}]),undefined)
  assert.equal(one('The catalog lists Nexus 0.3.6.',[{...catalog8,read:undefined}]),undefined)
  const behind={...catalog8,excerpt:'The catalog lists 0.3.5 for sotamachine.roundtable. Retrieved '+localToday+'. No publication date supplied.'}
  assert.equal(one('The catalog lists Nexus 0.3.5.',[github8,behind]),undefined)
  // Another version, another record, a denial, a guess, a wrong date, an unsupported half, and a claimed action.
  for(const text of ['GitHub marks v0.3.7 as Latest.','GitHub does not mark v0.3.6 as Latest.','GitHub may mark v0.3.6 as Latest soon.',
    'GitHub marks v0.3.6 as Latest, published Jan 2, 2020.','The catalog lists 0.3.6 and pins commit 4f2a9c1 for it.','The catalog lists 0.3.6, published '+saidToday+'.',
    'Nexus 0.3.6 requires Orca 1.4.0.','I installed Nexus 0.3.6 on the server.','We ran a simulated upgrade to 0.3.6 and it completed.'])
    assert.equal(one(text,both),undefined,text)
  // The record that states it is the one cited, never the other.
  assert.equal(one('GitHub lists v0.3.6.',[catalog8]),undefined)
  assert.equal(one('The catalog lists Nexus 0.3.6.',[github8]),undefined)

  // A version of Atlas's own still holds the decision and is listed. A bare address never is.
  const invented=await sampleMeeting({chair:()=>'[[settled]] Recommendation - Upgrade to Nexus 0.3.7 now.\nhttps://github.com/SOTAmachine/orca-roundtable/releases/tag/v9.9.9\nNext action - Upgrade today.'})
  const added=invented.hold!.open.filter(f=>f.added).map(f=>f.claim)
  assert.deepEqual(added,['Upgrade to Nexus 0.3.7 now.'])
  assert.ok(invented.brief.claims.some(c=>c.by==='Atlas' && c.state==='unsupported' && c.text==='Upgrade to Nexus 0.3.7 now.'))
  lacks(JSON.stringify(invented.brief.claims),/\/\/github|9\.9\.9/)
  assert.ok(invented.state.stop==='blocked' || invented.state.stop==='no-progress',invented.state.stop)
  assert.notEqual(invented.room.messages.at(-1)!.outcome,'decided')
  // Without a next step or a named gap from the chair, the step falls back and the advisor's own doubt is the missing fact.
  assert.equal(invented.brief.change,'I could not confirm that the commit in the listing matches the v0.3.6 tag.')
  const bare=await sampleMeeting({chair:()=>'[[research]] Recommendation - Wait.',openings:{codex:'GitHub marks v0.3.6 as Latest.',claude:'The catalog lists 0.3.6.'}})
  assert.equal(bare.brief.change,undefined)
  // A sentence whose start a record states is reviewed as two claims in a meeting: the start is confirmed by the
  // direct read, and the whole sentence stays open for what the record does not state.
  const half=await sampleMeeting({openings:{codex:'GitHub marks v0.3.6 as Latest, commit abc1234.',claude:'I would wait one day.'}})
  assert.deepEqual(half.room.review!.findings.map(f=>[f.state,f.claim,f.reviewer===directReviewer]),[
    ['confirmed','GitHub marks v0.3.6 as Latest.',true],['reported','GitHub marks v0.3.6 as Latest, commit abc1234.',false]])
  assert.equal(half.hold!.open.filter(f=>!f.added).length,1)
  assert.equal(meetingState(half.room),'research')
})

test('dates: a direct read is stamped with the local day, and a publication time keeps its own calendar day',async()=>{
  const at=new Date(2026,11,18,23,30)
  assert.equal(localDay(at.getTime()),'2026-12-18')
  // The source's publication day is the source's, in UTC as GitHub gives it. It never moves with the host's clock.
  const published=at.toISOString().slice(0,10)
  const read=(async(url:string|URL|Request)=>Response.json(String(url).includes('api.github.com')?
    {tag_name:'v0.3.6',html_url:release8,draft:false,prerelease:false,published_at:at.toISOString().replace(/\.\d+Z$/,'Z')}:{})) as typeof fetch
  const answer=await readNexusComparison(new AbortController().signal,read)
  const rows=JSON.parse((answer as {text:string}).text)
  assert.equal(rows.length,1)
  assert.equal(rows[0].date,published)
  assert.ok(rows[0].excerpt.endsWith('Retrieved '+localDay()+'.'),rows[0].excerpt)
  // The day Nexus read it is kept beside the source. A model cannot supply one.
  const now=localDay()
  const row={title:'GitHub release · direct read',url:release8,date:now,excerpt:'GitHub lists v0.3.6 as the latest stable release.',read:'2026-12-18'}
  assert.equal(collectCitations({official:true,text:JSON.stringify([row])},true).sources[0].read,now)
  assert.equal(collectCitations({searched:true,text:JSON.stringify([row])}).sources[0].read,undefined)
  // Today's local day is never in the future, wherever the host is.
  assert.equal(collectCitations({official:true,text:JSON.stringify([row])},true).sources[0].stale,undefined)
})
