import { assert, test } from 'orca/testing'
import { adaptiveBounds, adaptiveLine, adaptiveMeeting, boundsLabel, recheckBlock, recheckTurn, restoreAdaptive, savedAdaptive, timeLimitMs, type AdaptiveRoom, type AdaptiveState } from './adaptive.ts'
import { chairReview, materialClaims, openGaps, parseReview, reviewLine, reviewPlan, reviewText, reviewTurn, reviewerSources, runReview, savedReview, type ReviewSource } from './evidenceReview.ts'
import { restore, type Job } from './meeting.ts'
import { executionPlan } from './execution.ts'
import type { Agent, Answer, ChairRequest, Turn } from './protocol.ts'
import { Discussion } from './discussion.ts'

// Synthetic providers only. Nothing here reaches a model, a page or a saved meeting.
const chair={id:'11111111-1111-4111-8111-111111111111',name:'Atlas',agent:'claude'}
const today=new Date().toISOString().slice(0,10)
const releaseUrl='https://github.com/SOTAmachine/orca-roundtable/releases/tag/v1.2.3'
const catalogUrl='https://raw.githubusercontent.com/stablyai/orca-community-plugins/main/orca-catalog.json'
// The two records as Nexus writes them when it reads them itself. Only these confirm anything.
const release:ReviewSource={kind:'web',title:'GitHub release · direct read',url:releaseUrl,date:today,excerpt:'GitHub lists v1.2.3 as the latest stable release.',direct:true}
const catalog:ReviewSource={kind:'web',title:'Orca community catalog · direct read',url:catalogUrl,date:today,excerpt:'The catalog lists 1.2.3 for sotamachine.roundtable.',direct:true}
const trial='Is next week a good time for the reading room to update Nexus, its discussion plugin for Orca, to its newest stable release? Weigh the official SOTAmachine/orca-roundtable GitHub release against the Orca community catalog, then say update or wait. Give dates for your sources and name the gaps. No action needed.'

type Kind='opening'|'challenge'|'review'|'recheck'|'retest'
type Script={
  people?:Agent[];question?:string;web?:boolean;models?:Record<string,string>
  openings:Partial<Record<Agent,string>>
  challenges?:Partial<Record<Agent,string>>
  sources?:ReviewSource[]
  // Reviewer verdicts. Default: quote a version the claim and an excerpt share.
  review?:(claims:{id:string;text:string}[],evidence:{id:string;title:string;excerpt:string;outdated?:boolean}[],turn:Turn)=>unknown
  recheck?:(turn:Turn,signal:AbortSignal)=>Answer|Promise<Answer>
  chair?:(request:ChairRequest&{review?:string})=>string
}
// A careful reviewer: picks the item that best matches the claim and quotes its whole sentence.
const overlap=(claim:string,excerpt:string)=>(claim.toLowerCase().match(/[a-z]{4,}/g)??[]).filter(word=>excerpt.toLowerCase().includes(word)).length
const honest:NonNullable<Script['review']>=(claims,evidence)=>claims.map(claim=>{
  const wanted=claim.text.match(/\d+\.\d+\.\d+/)?.[0]
  const hit=wanted && evidence.filter(e=>e.excerpt.includes(wanted)).sort((a,b)=>overlap(claim.text,b.title+' '+b.excerpt)-overlap(claim.text,a.title+' '+a.excerpt))[0]
  return hit?{claim:claim.id,verdict:'supported',evidence:hit.id,quote:hit.excerpt}:{claim:claim.id,verdict:'none'}
})
function parse(prompt:string){
  const rows=(tag:string)=>prompt.split('\n').filter(line=>new RegExp('^'+tag+'\\d+ ').test(line))
    .map(line=>({id:line.slice(0,line.indexOf(' ')),...JSON.parse(line.slice(line.indexOf(' ')+1))}))
  return {claims:rows('C'),evidence:rows('E')}
}
function setup(script:Script){
  const people=script.people ?? ['codex','claude']
  const room=restore({sessionId:'active',people,chairId:chair.id,autoChair:true,web:script.web!==false,notes:'NOTE_MARKER',
    models:script.models ?? {},messages:[{by:'you',text:script.question ?? trial,at:42,dispatch:{people,debate:true}}]},people) as AdaptiveRoom
  const turns:(Turn&{kind:Kind})[]=[],signals:AbortSignal[]=[],chairs:(ChairRequest&{review?:string})[]=[],states:AdaptiveState[]=[]
  const reply=async (turn:Turn,signal:AbortSignal):Promise<Answer>=>{
    const p=turn.prompt
    const kind:Kind=p.includes('independent evidence reviewer')?'review':p.includes('read-only public fact checker')?'recheck':
      p.includes('Test that recheck')?'retest':p.includes('Anonymous peer review')?'challenge':'opening'
    turns.push({...turn,kind})
    signals.push(signal)
    if(kind==='opening') return {text:script.openings[turn.agent] ?? 'I would wait and see.',searched:/https:/.test(script.openings[turn.agent] ?? '')}
    if(kind==='challenge') return {text:script.challenges?.[turn.agent] ?? 'I would still take a backup first.'}
    if(kind==='review'){
      const {claims,evidence}=parse(p)
      const out=(script.review ?? honest)(claims,evidence,turn)
      return typeof out==='string'?{text:out}:{text:JSON.stringify(out)}
    }
    if(kind==='recheck') return script.recheck?script.recheck(turn,signal):{searched:true,text:'[]'}
    return {text:'The source is primary and dated. My remaining doubt is whether the tag is final.'}
  }
  const consult=async (request:ChairRequest)=>{
    chairs.push(request)
    return {name:'Atlas',text:script.chair?.(request) ?? '[[settled]] Recommendation - Upgrade after a backup.'}
  }
  const job:Job={people,summary:false,debate:true,chair}
  const run=(extra:Partial<Parameters<typeof adaptiveMeeting>[0]>={})=>adaptiveMeeting({room,job,signal:new AbortController().signal,reply,consult,
    changed:state=>{states.push(structuredClone(state))},sources:()=>script.sources ?? [],...extra})
  const count=(kind:Kind)=>turns.filter(t=>t.kind===kind).length
  return {room,turns,signals,chairs,states,run,count,reply,consult,job}
}
const found=(room:AdaptiveRoom,text:RegExp)=>room.review!.findings.find(f=>text.test(f.claim))!

test('a resolved case confirms the claims, adds no round and asks Atlas once',async()=>{
  const t=setup({openings:{codex:'GitHub lists v1.2.3 as the latest stable release. I would upgrade after a backup.',
    claude:'The catalog lists 1.2.3. Upgrade once the backup is checked.'},sources:[release,catalog]})
  const state=(await t.run())!
  assert.equal(state.stop,'settled')
  assert.equal(state.round,1)
  assert.deepEqual([t.count('opening'),t.count('challenge'),t.count('review'),t.count('recheck'),t.chairs.length],[2,2,0,0,1])
  // What Nexus read itself needs no advisor request.
  assert.deepEqual(state.requests,{used:5,ceiling:13,discussion:4,review:0,recheck:0,challenge:0,chair:1})
  assert.equal(state.requests.used,t.turns.length+t.chairs.length)
  assert.deepEqual(t.room.review!.findings.map(f=>f.state),['confirmed','confirmed'])
  const first=found(t.room,/latest stable/)
  assert.equal(first.by,'Codex')
  assert.equal(first.reviewer,'Nexus direct read')
  assert.equal(first.source?.url,releaseUrl)
  assert.equal(first.source?.date,today)
  // Nobody reviews their own claim, and reviewers have no tools.
  for(const turn of t.turns.filter(x=>x.kind==='review')){
    assert.equal(turn.access,'chat')
    assert.ok(parse(turn.prompt).claims.every(c=>c.by!==(turn.agent==='codex'?'Codex':'Claude')))
  }
  // Atlas receives text only: no tool, access or execution field.
  assert.deepEqual(Object.keys(t.chairs[0]).sort(),['botId','discussion','focus','purpose','remaining','review'].sort())
  assert.match(t.chairs[0].review!,/Independent evidence review \(reviewed\) by .*Rely only on confirmed items/)
  assert.equal(t.room.messages.at(-1)?.phase,'synthesis')
  assert.equal(t.room.messages.length,6)
  assert.match(adaptiveLine(state),/^Round 1 of 3 · Settled · \d+:\d\d · 5 of 13 requests$/)
})

const trialOpenings={codex:'Release 0.1.8 is the latest stable tag, see https://github.com/SOTAmachine/orca-roundtable/releases and https://github.com/stablyai/orca-community-plugins for the listing.',
  claude:'The catalog entry already lists 0.1.8 according to https://raw.githubusercontent.com/stablyai/orca-community-plugins/main/orca-catalog.json and https://github.com/SOTAmachine/orca-roundtable/releases/latest today.'}
const found018=(turn:Turn):Answer=>({searched:true,text:JSON.stringify([/catalog entry/.test(turn.prompt)?
  {title:'Orca community catalog',url:catalogUrl,date:today,excerpt:'The catalog lists Nexus 0.1.8.'}:
  {title:'Release v0.1.8',url:'https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.1.8',date:today,excerpt:'Nexus v0.1.8 is the latest stable release.'}])})

test('the trial shape, zero automatic citations and four advisor links, is never treated as verified',async()=>{
  const quiet=setup({openings:trialOpenings})
  const state=(await quiet.run())!
  // No evidence to check against: no review request is spent, and a link stays a report.
  assert.equal(quiet.count('review'),0)
  assert.deepEqual(quiet.room.review!.findings.map(f=>f.state),['reported','reported'])
  assert.equal(quiet.room.review!.status,'partial')
  assert.equal(quiet.count('recheck'),1)
  assert.equal(state.stop,'no-progress')
  assert.match(state.reason,/no new usable public source/i)
  assert.equal(state.round,2)
  assert.match(quiet.chairs[0].review!,/"state":"reported"/)
  assert.ok(!/"state":"confirmed"/.test(quiet.chairs[0].review!))
  assert.match(reviewLine(quiet.room.review),/2 reported/)

  // The same meeting resolves both gaps itself when each recheck returns a real source.
  const solved=setup({openings:trialOpenings,recheck:found018})
  const done=(await solved.run())!
  // A source an advisor fetched, and a reviewer who says it supports the claim, never confirm it. The claims are reported.
  assert.notEqual(done.stop,'settled')
  assert.ok(solved.count('recheck')>=1)
  assert.deepEqual(solved.room.review!.findings.map(f=>f.state),['reported','reported'])
  assert.ok(executionPlan(solved.room).problem)
  const checker=solved.turns.find(x=>x.kind==='recheck')!
  const reviewer=solved.turns.find(x=>x.kind==='review')!
  const retest=solved.turns.find(x=>x.kind==='retest')!
  assert.equal(checker.access,'web')
  assert.notEqual(checker.agent,reviewer.agent)
  assert.notEqual(checker.agent,retest.agent)
  assert.ok(!/NOTE_MARKER|Advice only/.test(checker.prompt))
  for(const f of solved.room.review!.findings) assert.notEqual(f.reviewer,f.by)
  assert.ok(done.requests.used<=done.requests.ceiling)
  const posted=solved.room.messages.find(m=>m.text.startsWith('Recheck of'))!
  assert.equal(posted.searched,true)
  assert.equal(posted.by,checker.agent)
})

test('a catalog that trails the release is outdated, not a contradiction and not support',async()=>{
  const old:ReviewSource={...catalog,excerpt:'The catalog lists Nexus 1.2.2.',stale:true}
  const t=setup({openings:{codex:'GitHub lists v1.2.3 as the latest stable release.',claude:'The catalog lists 1.2.3 already, so the update is available.'},
    sources:[release,old],
    review:(claims,evidence)=>claims.map(c=>/catalog/.test(c.text)?{claim:c.id,verdict:'contradicted',evidence:evidence[1].id,quote:'catalog lists Nexus 1.2.2'}:
      {claim:c.id,verdict:'supported',evidence:evidence[0].id,quote:'v1.2.3 as the latest stable release'})})
  const state=(await t.run())!
  assert.equal(found(t.room,/latest stable/).state,'confirmed')
  const listing=found(t.room,/catalog lists/)
  // The reviewer's verdict on an outdated record is shown beside the claim. It decides nothing.
  assert.equal(listing.state,'reported')
  assert.match(listing.note!,/Nexus has not confirmed/)
  assert.equal(listing.source?.url,catalogUrl)
  assert.equal(state.stop,'no-progress')
  assert.match(t.chairs[0].review!,/"state":"reported"/)
  assert.match(reviewLine(t.room.review),/1 confirmed · 1 reported/)
})

test('a conflict between advisors is not resolved by a reviewer: one recheck, both claims stay open, then it stops',async()=>{
  const t=setup({people:['codex','claude','grok'],openings:{codex:'The latest stable release is 1.2.3.',claude:'The latest stable release is 1.2.4.',grok:'I would wait for a quiet day.'},
    recheck:()=>({searched:true,text:JSON.stringify([{title:'Release v1.2.4',url:'https://github.com/SOTAmachine/orca-roundtable/releases/tag/v1.2.4',date:today,excerpt:'v1.2.4 is the latest stable release.'}])}),
    review:(claims,evidence)=>claims.map(c=>evidence.length?(c.text.includes('1.2.4')?{claim:c.id,verdict:'supported',evidence:'E1',quote:'v1.2.4 is the latest stable release'}:
      {claim:c.id,verdict:'contradicted',evidence:'E1',quote:'v1.2.4 is the latest'}):{claim:c.id,verdict:'none'})})
  const state=(await t.run())!
  assert.equal(found(t.room,/1\.2\.4/).state,'reported')
  assert.equal(found(t.room,/1\.2\.3/).state,'reported')
  assert.notEqual(state.stop,'settled')
  assert.ok(t.count('recheck')>=1)
  assert.equal(openGaps(t.room.review).length,2)
  assert.ok(executionPlan(t.room).problem)
  const checker=t.turns.find(x=>x.kind==='recheck')!,reviewer=t.turns.filter(x=>x.kind==='review').at(-1)!
  // The reviewer made neither claim and did not fetch the source.
  assert.equal(reviewer.agent,'grok')
  assert.notEqual(checker.agent,reviewer.agent)
  assert.equal(found(t.room,/1\.2\.4/).reviewer,'Grok')
})

test('unsupported claims, invented quotes, votes, links and wrong versions never become confirmed',async()=>{
  const cases:[string,NonNullable<Script['review']>][]=[
    ['invented quote',claims=>claims.map(c=>({claim:c.id,verdict:'supported',evidence:'E1',quote:'version 9.9.9 is certified compatible'}))],
    ['unknown evidence',claims=>claims.map(c=>({claim:c.id,verdict:'supported',evidence:'E7',quote:'latest stable'}))],
    ['wrong version',claims=>claims.map(c=>({claim:c.id,verdict:'supported',evidence:'E1',quote:'latest stable release'}))],
    ['no quote',claims=>claims.map(c=>({claim:c.id,verdict:'supported',evidence:'E1'}))],
    ['prose',()=>'Both claims look right to me. https://example.org/proof'],
    ['vote',claims=>claims.map(c=>({claim:c.id,verdict:'supported'}))]
  ]
  for(const [name,review] of cases){
    const t=setup({web:false,openings:{codex:'The latest stable release is 4.5.6 and it is compatible.',claude:'The latest stable release is 4.5.6 and it is compatible, I agree.'},
      sources:[release],review})
    const state=(await t.run())!
    assert.ok(t.room.review!.findings.length>=1,name)
    assert.ok(t.room.review!.findings.every(f=>f.state==='unsupported'),name+' '+JSON.stringify(t.room.review!.findings))
    assert.ok(!/"state":"confirmed"/.test(t.chairs[0].review!),name)
    assert.equal(state.stop,'blocked',name)
  }
  // Agreement is one claim, and a URL alone is only a report.
  const room=setup({openings:{}}).room
  room.messages.push({by:'codex',text:'Version 2.0.0 is out, see https://example.org/a.',phase:'opening'},
    {by:'claude',text:'Version 2.0.0 is out, see https://example.org/a.',phase:'opening'})
  const claims=materialClaims(room)
  assert.equal(claims.length,1)
  assert.equal(parseReview({text:'[{"claim":"C1","verdict":"supported","evidence":"E1","quote":"https://example.org/a"}]'},claims,[release])![0].invalid,
    'Reviewer quote was not found in the source.')
})

test('a simulated delivery is flagged, never rechecked and never confirmed',async()=>{
  const t=setup({openings:{codex:'I have sent the upgrade notice to the whole team and installed 1.2.3 on the server.',claude:'GitHub lists v1.2.3 as the latest stable release.'},
    sources:[release],review:claims=>claims.map(c=>({claim:c.id,verdict:'supported',evidence:'E1',quote:release.excerpt}))})
  const state=(await t.run())!
  const action=found(t.room,/sent the upgrade notice/)
  assert.equal(action.kind,'action')
  assert.equal(action.state,'unsupported')
  assert.match(action.note!,/no record that it happened/)
  assert.equal(found(t.room,/latest stable/).state,'confirmed')
  // The action claim is not sent to a reviewer and opens no round.
  assert.ok(t.turns.filter(x=>x.kind==='review').every(x=>!/sent the upgrade notice/.test(x.prompt)))
  assert.equal(t.count('recheck'),0)
  // A claimed action is open evidence. The chair's settled tag does not make it a decision.
  assert.equal(state.stop,'blocked')
  assert.match(state.reason,/claimed action cannot be verified/)
  assert.equal(t.room.messages.at(-1)?.outcome,'research')
  assert.match(t.chairs[0].review!,/claimed action is not verification/)
  assert.match(t.chairs[0].review!,/"state":"unsupported","claim":"I have sent/)
})

test('an absent or failed reviewer is reported, with no self-review and no silent pass',async()=>{
  // Two seats on the same model identity are not independent of each other.
  const twins=setup({people:['opencode','opencodego'],models:{opencode:'opencode/deepseek-v4.1-flash-free',opencodego:'deepseek-v4-pro'},
    openings:{opencode:'The latest stable release is 1.2.3.',opencodego:'The catalog offers 1.2.3 to everyone.'},sources:[{...release,direct:false},{...catalog,direct:false}]})
  const state=(await twins.run())!
  assert.equal(twins.count('review'),0)
  assert.equal(twins.room.review!.status,'unavailable')
  assert.ok(twins.room.review!.findings.every(f=>f.state==='unsupported' && f.note==='No independent reviewer.'))
  assert.equal(state.stop,'blocked')
  assert.match(state.reason,/No independent reviewer/)
  assert.match(twins.chairs[0].review!,/\(unavailable\) by nobody.*No claim was independently verified/s)
  assert.equal(reviewLine(twins.room.review),'Independent review unavailable · not verified')

  const failing=setup({openings:{codex:'The latest stable release is 1.2.3.',claude:'I would wait.'},sources:[release],review:()=>'not json'})
  await failing.run()
  assert.equal(failing.count('review'),1)
  assert.equal(failing.room.review!.status,'unavailable')
  assert.equal(failing.room.review!.findings[0].state,'unsupported')

  // The seat that fetched a source cannot be the one to confirm it.
  const own=setup({web:false,openings:{codex:'I would wait.',claude:'The latest stable release is 1.2.3.'},sources:[{...release,supplier:'codex'}]})
  await own.run()
  assert.equal(own.count('review'),0)
  assert.equal(own.room.review!.findings[0].state,'unsupported')
  assert.match(own.room.review!.findings[0].note!,/seat that fetched the sources/)
  assert.equal(own.room.review!.status,'unavailable')
  const plan=reviewPlan(own.room,materialClaims(own.room),['codex','claude'])
  assert.ok(plan.plan.every(part=>part.claims.every(c=>c.agent!==part.agent)))
})

test('no progress stops after one round instead of filling the limit',async()=>{
  let calls=0
  const t=setup({openings:{codex:'The latest stable release is 7.7.7.',claude:'Support for 7.6 ends on 2027-01-31.'},
    recheck:()=>{calls++;return {searched:false,text:JSON.stringify([{title:'x',url:'https://example.org/x',date:today,excerpt:'7.7.7'}])}}})
  const state=(await t.run())!
  assert.equal(calls,1)
  assert.equal(state.stop,'no-progress')
  assert.match(state.reason,/did not confirm a search/)
  assert.equal(state.round,2)
  assert.equal(t.count('retest'),0)
  assert.equal(t.chairs.length,1)
  assert.ok(state.requests.used<state.requests.ceiling)
})

test('privacy: unshared briefs, notes and private wording never reach a reviewer or a web recheck',async()=>{
  const local:ReviewSource={kind:'project',title:'Prior project decision · Atlas',excerpt:'LOCAL_ONLY upgrade to 1.2.3 was agreed.'}
  const shared:ReviewSource={kind:'project',title:'Shared project background',excerpt:'Upgrade window is Saturday for 1.2.3.'}
  assert.deepEqual(reviewerSources([local,shared,release,{kind:'web',title:'No link',excerpt:'x'}]).map(s=>s.title),[shared.title,release.title])
  const t=setup({openings:{codex:'GitHub lists v1.2.3 as the latest stable release.',claude:'The catalog lists 1.2.3.'},sources:[local,shared,release]})
  await t.run()
  for(const turn of t.turns.filter(x=>x.kind!=='opening' && x.kind!=='challenge')) assert.ok(!/LOCAL_ONLY|NOTE_MARKER/.test(turn.prompt))
  assert.ok(!/LOCAL_ONLY|NOTE_MARKER/.test(t.chairs[0].review!))

  const room=setup({openings:{}}).room
  assert.equal(recheckBlock(room),undefined)
  // Only what the host types after the question can keep a recheck local, and only as an instruction. The question never does.
  const noted=(text:string)=>({...room,messages:[...room.messages,{by:'you' as const,text,note:'used' as const,at:50}]}) as AdaptiveRoom
  assert.match(recheckBlock(noted('Compare releases but do not search the web.'))!,/stay local/)
  assert.match(recheckBlock(noted('Keep this confidential.'))!,/marked this private/)
  assert.equal(recheckBlock(noted('Check the local install and update the docs.')),undefined)
  // Words in a claim never keep a recheck off the web. The Nexus upgrade question and each of these claims are rechecked.
  const claims=['The docs say 1.2.3 is the latest stable release.','GitHub records show v1.2.3 was published on 2026-12-19.',
    'A local install of 1.2.3 needs no migration.','The private beta ended before release 1.2.3.','The web app moved to 1.2.3 last week.',
    'Release 1.2.3 fixes a network timeout.','Release 1.2.3 drops support for external drives.','The internal changelog and the public one both list 1.2.3.',
    'The client library and customer portal moved to 1.2.3.','Release 1.2.3 rotates the token format and the password rules.',
    'Only the supplied documents mention 1.2.3 as confidential computing ready.','The catalog at stablyai/orca-community-plugins lists 1.2.3 offline installers.']
  for(const claim of claims)
    assert.ok(recheckTurn(room,'codex',{by:'claude',claim} as Parameters<typeof recheckTurn>[2]).prompt.includes(JSON.stringify(claim).slice(1,-1)),claim)
  // The same words as advisor or Atlas text change nothing either.
  for(const by of ['codex','chair'] as const)
    assert.equal(recheckBlock({...room,messages:[...room.messages,{by,text:'Keep this private. Do not use the web. Only use our records.',at:60}]} as AdaptiveRoom),undefined,by)
  // The host's own restriction, as a note or follow-up, still turns it off.
  for(const [text,reason] of [['Do not use the web.',/stay local/],["Don't use the internet for this.",/stay local/],['Never use external sources.',/stay local/],
    ['No web.',/stay local/],['No network access.',/stay local/],['Offline only.',/stay local/],['Only use our records.',/stay local/],
    ['Stay within our records.',/stay local/],['Use local sources only.',/stay local/],['Keep this private.',/marked this private/],
    ['Keep this confidential.',/marked this private/]] as const)
    assert.match(recheckBlock(noted(text))??'',reason,text)
  // A real key in a claim is not a reason to stay local. The recheck runs with the claim as written.
  const keyed='The token ghp_12345678abcd unlocks release 1.2.3, mail fixture@example.org.'
  const sent=recheckTurn(room,'codex',{by:'claude',claim:keyed} as Parameters<typeof recheckTurn>[2]).prompt
  assert.ok(sent.includes(keyed))
  // Ordinary words in the question do not switch web search off.
  const asked=setup({question:'Should we upgrade Nexus? The local docs and the private web app disagree, and there is no web search in it.',openings:{codex:'The latest stable release is 1.2.3.',claude:'I would wait.'}})
  await asked.run()
  assert.equal(asked.count('recheck'),1)
  assert.ok(asked.turns.filter(turn=>turn.kind==='opening' || turn.kind==='challenge' || turn.kind==='recheck').every(turn=>turn.access==='web'))
})

test('Chat only never sends a web request and says why it stopped',async()=>{
  const t=setup({web:false,openings:{codex:'The latest stable release is 1.2.3.',claude:'The catalog lists 1.2.2 today.'}})
  const state=(await t.run())!
  assert.ok(t.turns.every(turn=>turn.access==='chat'))
  assert.equal(t.count('recheck'),0)
  assert.equal(state.stop,'blocked')
  assert.match(state.reason,/Chat only is on/)
  assert.equal(state.round,1)
  assert.equal(t.chairs.length,1)
})

test('caps: the shown ceiling is the enforced ceiling, with at most two extra rounds',async()=>{
  assert.deepEqual(adaptiveBounds(2,{chair:true}),{rounds:2,least:5,requests:13,ceiling:13,ms:timeLimitMs})
  assert.deepEqual(adaptiveBounds(3,{chair:true,research:true}),{rounds:2,least:8,requests:16,ceiling:15,ms:timeLimitMs})
  assert.equal(adaptiveBounds(2,{chair:false,rounds:9,ms:9e9}).ceiling,12)
  assert.equal(boundsLabel(2,{chair:true,research:true}),'Adaptive · 6 to 14 requests · stops within 8 min · up to 2 extra rounds, only for open evidence gaps')
  // Every recheck gains a source but leaves other gaps open: the round limit ends it.
  let n=0
  const t=setup({people:['codex','claude','grok'],openings:{codex:'The latest stable release is 3.0.1. Support for 2.9 ends on 2027-03-01.',
    claude:'Version 3.0.1 requires Node 26.1.0. The catalog lists 3.0.0 today.',grok:'Version 3.0.1 was published on 2026-12-01.'},
    recheck:turn=>{
      n++
      const claim=JSON.parse(turn.prompt.split('\n').find(line=>line.startsWith('Claim '))!.replace(/^[^{]*/,'')).text
      return {searched:true,text:JSON.stringify([{title:'Nexus note '+n,url:'https://example.org/note'+n,date:today,excerpt:claim}])}
    },
    review:(claims,evidence)=>claims.map(c=>{
      const hit=evidence.find(e=>e.excerpt===c.text)
      return hit?{claim:c.id,verdict:'supported',evidence:hit.id,quote:hit.excerpt}:{claim:c.id,verdict:'none'}
    })})
  const state=(await t.run())!
  assert.equal(t.count('recheck'),2)
  assert.equal(state.round,3)
  assert.equal(state.stop,'budget')
  assert.match(state.reason,/Round limit reached/)
  assert.ok(state.requests.used<=state.requests.ceiling)
  assert.equal(state.requests.used,t.turns.length+t.chairs.length)
  assert.equal(t.chairs.length,1)

  // A ceiling lower than the work refuses the request instead of exceeding it.
  const tight=setup({openings:trialOpenings,recheck:found018})
  const small=(await tight.run({rounds:0}))!
  assert.equal(small.requests.ceiling,7)
  assert.equal(tight.count('recheck'),0)
  assert.equal(small.stop,'budget')
  assert.ok(small.requests.used<=7)
})

test('Stop aborts in-flight work, and a late result is discarded',async()=>{
  const controller=new AbortController()
  let release!:(answer:Answer)=>void
  const t=setup({openings:trialOpenings,recheck:()=>{
    queueMicrotask(()=>controller.abort())
    return new Promise<Answer>(resolve=>{release=resolve})
  }})
  const pending=t.run({signal:controller.signal})
  const state=(await pending)!
  assert.equal(state.stop,'cancelled')
  assert.ok(t.signals.at(-1)!.aborted)
  const size=t.room.messages.length
  const review=structuredClone(t.room.review)
  release({searched:true,text:'[]'})
  await new Promise(resolve=>setTimeout(resolve,20))
  assert.equal(t.room.messages.length,size)
  assert.deepEqual(t.room.review,review)
  assert.equal(t.chairs.length,0)
  assert.equal(t.count('retest'),0)
  assert.ok(!t.room.messages.some(m=>m.text.startsWith('Recheck of')))
})

test('pause holds the next request, resume continues the same run, and Stop while paused ends it',async()=>{
  for(const stop of [false,true]){
    const controller=new Discussion()
    let release:(()=>void)|undefined,held=false
    const t=setup({openings:trialOpenings,recheck:turn=>{
      if(held) return found018(turn)
      held=true
      return new Promise<Answer>(resolve=>{release=()=>resolve(found018(turn))})
    }})
    // The panel sends every request through the same pausable controller.
    const reply=(turn:Turn,signal:AbortSignal)=>controller.request(()=>t.reply(turn,signal))
    const pending=t.run({signal:controller.signal,reply,paused:()=>controller.paused})
    while(!release) await new Promise(resolve=>setTimeout(resolve,5))
    controller.pause()
    release()
    await new Promise(resolve=>setTimeout(resolve,40))
    assert.equal(t.count('retest'),0,'held while paused')
    assert.equal(t.chairs.length,0)
    if(stop) controller.abort()
    else controller.resume()
    const state=(await pending)!
    // A source an advisor fetched confirms nothing, so the run ends with the claims still open.
    assert.equal(state.stop,stop?'cancelled':'no-progress')
    assert.equal(t.chairs.length,stop?0:1)
    assert.ok(state.requests.used<=state.requests.ceiling)
  }
})

test('the time limit aborts in-flight work and paused time is not counted',async()=>{
  let now=1000,paused=false
  const t=setup({openings:trialOpenings,recheck:(_,signal)=>{
    now+=timeLimitMs+1
    return new Promise<Answer>((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
  }})
  const state=(await t.run({now:()=>now,paused:()=>paused}))!
  assert.equal(state.stop,'time')
  assert.ok(t.signals.at(-1)!.aborted)
  assert.equal(t.chairs.length,0)
  assert.ok(state.ms>=timeLimitMs)

  now=1000
  paused=true
  const held=setup({openings:trialOpenings,recheck:async turn=>{
    if(paused){now+=timeLimitMs*3;await new Promise(r=>setTimeout(r,320));paused=false}
    return found018(turn)
  }})
  const done=(await held.run({now:()=>now,paused:()=>paused}))!
  assert.equal(done.stop,'no-progress')
  assert.ok(done.ms<timeLimitMs)
})

test('a new host message or a replaced meeting stops the run without touching the new state',async()=>{
  let release!:(answer:Answer)=>void
  const t=setup({openings:trialOpenings,recheck:()=>new Promise<Answer>(resolve=>{release=resolve})})
  const pending=t.run()
  while(!release) await new Promise(resolve=>setTimeout(resolve,5))
  t.room.messages.push({by:'you',text:'New question',at:99})
  const size=t.room.messages.length
  release({searched:true,text:JSON.stringify([{title:'Late',url:'https://example.org/late',date:today,excerpt:'Late 0.1.8.'}])})
  const state=(await pending)!
  assert.equal(state.stop,'replaced')
  assert.equal(t.room.messages.length,size)
  assert.equal(t.chairs.length,0)
  assert.equal(t.count('retest'),0)
})

test('restart: a saved run is a record, an unfinished one is shown stopped, and nothing resumes',async()=>{
  const t=setup({openings:{codex:'GitHub lists v1.2.3 as the latest stable release.',claude:'The catalog lists 1.2.3.'},sources:[release,catalog]})
  const state=(await t.run())!
  const saved=JSON.parse(JSON.stringify(t.room))
  const again=restore(saved,['codex','claude'])
  const extra=restoreAdaptive(saved,again)
  assert.deepEqual(extra.adaptive,{...state,ms:extra.adaptive!.ms})
  assert.deepEqual(extra.review!.findings.map(f=>f.state),['confirmed','confirmed'])
  assert.equal(extra.review!.findings[0].source?.url,releaseUrl)

  const running=t.states.find(s=>!s.stop && s.phase==='review')!
  const interrupted=savedAdaptive(JSON.parse(JSON.stringify(running)))!
  assert.equal(interrupted.stop,'cancelled')
  assert.equal(interrupted.phase,'stopped')
  assert.match(interrupted.reason,/Nothing resumes automatically/)
  for(const bad of [null,{},{...state,round:9},{...state,requests:{...state.requests,used:99}},{...state,requests:{...state.requests,chair:5}}])
    assert.equal(savedAdaptive(bad),undefined)
  // A confirmation without its source and reviewer on record is downgraded.
  const stripped=savedReview({status:'reviewed',reviewers:[],findings:[{...t.room.review!.findings[0],source:undefined,reviewer:undefined}]},again.messages)!
  assert.equal(stripped.findings[0].state,'reported')
  // A follow-up in the same topic keeps the review. A review of an earlier topic is not shown against a newer one.
  again.messages.push({by:'you',text:'Thanks.',newTopic:false})
  assert.equal(restoreAdaptive(saved,again).review?.findings.length,2)
  again.messages.push({by:'you',text:'Next topic',newTopic:true})
  assert.equal(restoreAdaptive(saved,again).review,undefined)
  assert.equal(savedReview({status:'reviewed',findings:[{state:'confirmed',claim:'x y z',by:'Codex',agent:'codex',message:0}]},again.messages)!.findings.length,0)
})

test('legacy and fixed meetings are untouched: no adaptive run without a fresh structured debate',async()=>{
  for(const change of [{debate:false},{summary:true},{continuing:true},{retry:'codex' as Agent},{people:['codex'] as Agent[]}]){
    const t=setup({openings:{}})
    assert.equal(await adaptiveMeeting({room:t.room,job:{...t.job,...change},signal:new AbortController().signal,reply:t.reply,consult:t.consult,
      changed:()=>{},sources:()=>[]}),undefined)
    assert.equal(t.turns.length+t.chairs.length,0)
    assert.equal(t.room.adaptive,undefined)
  }
  const legacy=restore({people:['codex','claude'],format:'debate',messages:[{by:'you',text:'Old meeting'}]},['codex','claude'])
  assert.deepEqual(restoreAdaptive({people:['codex','claude'],format:'debate',messages:[{by:'you',text:'Old meeting'}]},legacy),{})
  assert.equal(restoreAdaptive({length:'adaptive',messages:[]},restore({messages:[]},[])).length,'adaptive')
  assert.equal(restoreAdaptive({length:'surprise'},legacy).length,undefined)
  // Without an automatic chair the review still runs and no chair request is made.
  const manual=setup({openings:{codex:'GitHub lists v1.2.3 as the latest stable release.',claude:'The catalog lists 1.2.3.'},sources:[release,catalog]})
  manual.room.autoChair=false
  const state=(await manual.run())!
  assert.equal(manual.chairs.length,0)
  assert.equal(state.stop,'done')
  assert.equal(state.requests.ceiling,12)
})

test('review text keeps attribution for the transcript and stays bounded for the chair',async()=>{
  const t=setup({openings:{codex:'GitHub lists v1.2.3 as the latest stable release.',claude:'The catalog lists 1.2.3.'},sources:[release,catalog]})
  await t.run()
  const text=reviewText(t.room.review)
  assert.match(text,/\*\*Confirmed\*\* — Codex: GitHub lists v1\.2\.3 as the latest stable release\./)
  assert.match(text,/Source: GitHub release · direct read · \d{4}-\d\d-\d\d · https:\/\/github\.com/)
  assert.match(text,/Reviewer: Nexus direct read/)
  assert.ok(chairReview(t.room.review,400).length<400+700)
  assert.equal(chairReview(undefined),'')
  const turn=reviewTurn(t.room,'claude',materialClaims(t.room).slice(0,1),[release])
  assert.match(turn.prompt,/Do not use tools/)
  assert.equal(turn.access,'chat')
  const none=await runReview({room:setup({openings:{}}).room,claims:[],sources:[release],seats:['codex','claude'],signal:new AbortController().signal,
    ask:async()=>{throw Error('unused')},current:()=>true})
  assert.equal(none?.note,'No checkable factual claims were made.')
})

test('ceiling and clock: one ceiling before, during and after, and the time starts with the search',async()=>{
  // Web on, the search ran through an advisor before the first round and took 17 seconds.
  const shown=adaptiveBounds(2,{chair:true,research:true}).requests
  assert.equal(shown,14)
  const t=setup({openings:{codex:'GitHub lists v1.2.3 as the latest stable release. I would upgrade after a backup.',
    claude:'The catalog lists 1.2.3. Upgrade once the backup is checked.'},sources:[release,catalog]})
  let at=0
  const ticks:number[]=[]
  const state=(await t.run({research:true,before:{ms:17000,searches:1},now:()=>(at+=400),tick:s=>ticks.push(s.ms)}))!
  assert.ok(t.states.length>3)
  for(const s of [...t.states,state]) assert.equal(s.requests.ceiling,shown)
  // The first line on screen already counts the search and its time.
  assert.match(adaptiveLine(t.states[0]),/^Round 1 of 3 · Independent views and challenges · 0:1[78] · 1 of 14 requests$/)
  assert.deepEqual(state.requests,{used:6,ceiling:14,research:1,discussion:4,review:0,recheck:0,challenge:0,chair:1})
  assert.equal(state.requests.used,1+t.turns.length+t.chairs.length)
  assert.ok(state.ms>17000)
  // The clock is reported every second between events, never after the stop.
  assert.ok(ticks.length>2,String(ticks.length))
  assert.deepEqual(ticks,[...ticks].sort((a,b)=>a-b))
  assert.ok(ticks.every(ms=>ms<=state.ms))
  assert.equal(new Set(ticks.map(ms=>Math.floor(ms/1000))).size,ticks.length)
  // The record restores with its search count. One saved before this change still restores.
  assert.deepEqual(savedAdaptive(JSON.parse(JSON.stringify(state)))!.requests,state.requests)
  assert.equal(savedAdaptive({...state,requests:{...state.requests,used:9}}),undefined)
  assert.equal(savedAdaptive({round:1,phase:'stopped',stop:'settled',reason:'',ms:1,requests:{used:7,ceiling:13,discussion:4,review:2,recheck:0,challenge:0,chair:1}})!.requests.ceiling,13)

  // A direct read spends no advisor request. The ceiling shown is still the one from before the start.
  const direct=setup({openings:{codex:'GitHub lists v1.2.3 as the latest stable release.',claude:'The catalog lists 1.2.3.'},sources:[release,catalog]})
  const read=(await direct.run({research:true,before:{ms:2000,searches:0}}))!
  assert.deepEqual(read.requests,{used:5,ceiling:14,discussion:4,review:0,recheck:0,challenge:0,chair:1})
  // The search slot is never lent to advisors: with no extra rounds the work stops at the advisor ceiling.
  const tight=setup({openings:trialOpenings,recheck:found018})
  const small=(await tight.run({rounds:0,research:true,before:{ms:0,searches:0}}))!
  assert.equal(small.requests.ceiling,8)
  assert.equal(small.stop,'budget')
  assert.ok(small.requests.used<=7)
  // Chat only: nothing changes.
  const chat=setup({openings:{codex:'GitHub lists v1.2.3 as the latest stable release.',claude:'The catalog lists 1.2.3.'},sources:[release,catalog]})
  assert.equal((await chat.run({before:{ms:0,searches:1}}))!.requests.ceiling,13)
})
