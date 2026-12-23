import { assert, test } from 'orca/testing'
import { adaptiveBounds, adaptiveMeeting, recheckBlock, type AdaptiveRoom } from './adaptive.ts'
import { authors, baseline, directSupport, materialClaims, parseReview, resolveClaim, savedReview, splitByRecords, type Claim, type ReviewSource } from './evidenceReview.ts'
import { confirmedFact, evidenceHold, statesNothing } from './evidenceGate.ts'
import { executionPlan } from './execution.ts'
import { finalTurn, meetingTools, restore, topicLocal, webBack, webHint, webOn, webState, type Job } from './meeting.ts'
import { toolLine } from './protocol.ts'
import { researchSubmission } from './researchSession.ts'
import { claimFact, factCatalog, factRepo } from './facts.ts'
import { communityCatalog, nexusRepo } from './research.ts'
import { sentences, staysLocal } from './claimText.ts'
import { readFileSync } from 'node:fs'
import type { Agent, Answer, ChairRequest, Message, Turn } from './protocol.ts'

// The fail-closed design. Every known problem input is in a table here, with
// what it must never do: become Confirmed, release the hold, or leave web search on. Synthetic text and in-memory callbacks only.
const seats:Agent[]=['codex','claude','grok']
const py='Nexus requires Python 3.',win='Nexus supports Windows 10.'
const head='GitHub lists v0.4.6 as the latest stable release.',cat='The catalog lists 0.4.6 for sotamachine.roundtable.'
const day='2026-12-18'
const rec=(excerpt:string,title='Nexus requirements',extra:Record<string,unknown>={}):ReviewSource=>({kind:'web',title,url:'https://example.org/requirements',date:day,excerpt,...extra} as ReviewSource)
const github=rec(head+' Retrieved 2026-12-19.','GitHub release · direct read',{direct:true,read:'2026-12-19',url:'https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.4.6'})
const catalog=rec(cat+' Retrieved 2026-12-19. No publication date supplied.','Orca community catalog · direct read',{direct:true,read:'2026-12-19',date:undefined,url:factCatalog})
const direct=[github,catalog]
const claim=(text:string):Claim=>({id:'C1',text,agent:'codex',by:'Codex',message:1,kind:'fact',score:5,linked:true})
const host=(text:string,at=100,who=seats,extra:Record<string,unknown>={})=>({by:'you',text,at,dispatch:{people:who,debate:true},...extra})
const advisor=(text:string,i=0)=>({by:seats[i],text,phase:'opening',at:101+i})
const advice='Recommendation — Proceed with installation.\nNext action — Install Nexus.'
const withEvidence=(text:string)=>'Recommendation — Proceed with installation.\nSupporting evidence — '+text+'\nNext action — Install Nexus.'
const chair=(text:string)=>({by:'chair',chairName:'Atlas',phase:'synthesis',outcome:'decided',summary:true,at:110,text})
const room=(messages:unknown[],who=seats,extra:Record<string,unknown>={})=>restore({sessionId:'s',people:who,web:true,chairId:'c',autoChair:true,notes:'',models:{},length:'adaptive',format:'debate',messages,...extra},who) as AdaptiveRoom
const confirmed=(text:string,source=github,quote=head)=>({...baseline(claim(text)),state:'confirmed',reviewer:'Nexus direct read',quote,source:{title:source.title,kind:'web',url:source.url,...(source.date?{date:source.date}:{})}})
type Ground={said?:string[];findings?:unknown[];after?:unknown[];topic?:string}
// A reviewed topic: what the advisors said, what the review holds, what the host said afterwards and the chair's reply.
const gate=(reply:string,o:Ground={})=>{
  const r=room([host(o.topic ?? 'Should we install Nexus?'),...(o.said ?? ['I would wait a week.','I would proceed.']).map((text,i)=>advisor(text,i)),...(o.after ?? []),chair(reply)])
  r.review={status:'reviewed',findings:o.findings ?? [],reviewers:[],at:109} as never
  const again=restore(JSON.parse(JSON.stringify(r)),seats)
  return {hold:evidenceHold(r.review,r.messages),problem:executionPlan(r).problem,restored:executionPlan(again).problem}
}
const held=(reply:string,o:Ground,name:string)=>{
  const g=gate(reply,o)
  assert.ok(g.hold,name+': held')
  assert.ok(g.problem,name+': execution blocked')
  assert.ok(g.restored,name+': execution blocked after restore')
}
// One reviewer verdict on one claim, as Nexus records it.
const reviewed=(text:string,excerpt:string,label:string,extra:Record<string,unknown>={})=>{
  const r=room([host('Should we upgrade Python?'),advisor(text),advisor('I would wait a week.',1),advisor('I would wait too.',2)])
  const c=claim(text),s=rec(excerpt,'Nexus requirements',extra)
  const quote=sentences(excerpt)[0]
  const rows=parseReview({text:JSON.stringify([{claim:'C1',verdict:label,evidence:'E1',quote}])},[c],[s],'Should we upgrade Python?')!
  return resolveClaim(r,c,rows,'claude')
}
type Sent={stage:string;agent:Agent;access:string;prompt:string}
type Run={question?:string;web?:boolean;first?:string;second?:string;third?:string;note?:string;more?:Message[];noteAt?:'opening'|'challenge'|'queued';source?:ReviewSource;sources?:ReviewSource[]
  label?:string;advice?:string;quote?:string}
// A whole Adaptive meeting with fake advisors. Nothing leaves the process. The fake sender behaves like the panel: it asks
// for the request again at the moment it leaves, and may be made to wait first.
async function run(o:Run={}){
  const r=room([host(o.question ?? 'Should we upgrade Python?')],seats,{web:o.web ?? true})
  const job:Job={people:seats,summary:false,debate:true,chair:{id:'c',name:'Atlas',agent:'claude'}}
  const sent:Sent[]=[],asked:ChairRequest[]=[],refused:string[]=[]
  let noted=false
  const seen:Record<string,number>={}
  const add=()=>{
    if(noted || !o.note) return
    noted=true
    r.messages.push({by:'you',at:107,note:'pending',text:o.note} as Message,...(o.more ?? []))
  }
  const reply=async (turn:Turn,_s:AbortSignal,_c?:unknown,kind?:string,final?:()=>Turn|{error:string}):Promise<Answer>=>{
    const first=kind==='discussion'?(turn.prompt.includes('Anonymous peer review')?'challenge':'opening'):kind ?? ''
    // Queued: the note arrives while this request waits to leave.
    if(o.noteAt==='queued' && (first==='recheck' || first==='challenge')){
      await new Promise(resolve=>setImmediate(resolve))
      add()
    }
    const built=final?final():turn
    const now='error' in built?built:finalTurn(r,built,kind)
    if('error' in now){
      refused.push(first)
      return {error:now.error}
    }
    sent.push({stage:first,agent:now.agent,access:now.access ?? '',prompt:now.prompt})
    seen[first]=(seen[first] ?? 0)+1
    if(first==='review') return {text:o.source?JSON.stringify([{claim:'C1',verdict:o.label ?? 'supported',evidence:'E1',quote:o.quote ?? sentences(o.source.excerpt!)[0]}]):'[]'}
    if(first==='recheck') return {searched:true,text:'[]'}
    if(o.noteAt===first && seen[first]===3) add()
    if(first==='challenge') return {text:'I would still take a backup first.'}
    return {text:now.agent==='codex'?o.first ?? py:now.agent==='claude'?o.second ?? 'I would wait a week.':o.third ?? 'I would wait too.'}
  }
  const consult=async (request:ChairRequest)=>{
    asked.push(request)
    return {name:'Atlas',text:'[[settled]] '+(o.advice ?? advice)}
  }
  const state=(await adaptiveMeeting({room:r,job,signal:new AbortController().signal,reply:reply as never,consult,changed:()=>{},research:o.web ?? true,
    sources:()=>o.sources ?? (o.source?[o.source]:[])}))!
  return {r,state,sent,asked,refused}
}
type Ran=Awaited<ReturnType<typeof run>>
const blocked=(m:Ran,name:string)=>{
  assert.ok(m.r.review!.findings.every(f=>!confirmedFact(f as never)),name+': nothing confirmed')
  assert.notEqual(m.state.stop,'settled',name)
  assert.ok(executionPlan(m.r).problem,name+': execution blocked')
  assert.ok(executionPlan(restore(JSON.parse(JSON.stringify(m.r)),seats)).problem,name+': execution blocked after restore')
}

// ---- 1. Confirmed only from typed records ----

// Every reviewer quote the three reports used, with the label the reviewer gave. None of them confirms, whatever the label.
const quotes:[string,string,string,Record<string,unknown>?][]=[
  [py,'Nexus requires Python 30.','supported'],[py,py,'contradicted'],[py,py,'supported'],
  ['Nexus requires Python 12.','Nexus requires Python 2.','supported'],['Nexus requires Python 20.','Nexus requires Python 2.','supported'],
  [py,'Nexus requires a license.','contradicted'],[py,'Nexus requires Python 2.','contradicted'],
  [win,'Nexus supports Windows 10, but not Windows 11.','contradicted'],[win,'Nexus supports Windows 11.','contradicted'],
  ['Nexus does not support Windows 10.','Nexus supports Windows 10, but not Windows 11.','supported'],
  [win,'Nexus supports Linux. Windows 10 is unrelated.','supported'],[win,'Please verify that Nexus supports Windows 10.','supported'],
  [py,'Python 3 REQUIRES Nexus.','supported'],[py,'Python 3 requires Nexus.','supported'],['Nexus REQUIRES Python 3.',py,'supported'],
  [py,'Nexus requires 3 licenses for Python 2.','supported'],['Nexus requires 3 seats.','Nexus requires seats on 3/11/2026.','supported'],
  ['Nexus requires Python 3, published Dec 18, 2026.','Nexus requires Python 3, published Dec 17, 2026.','supported'],
  ['Nexus requires Python 3 for production.',py,'supported'],['Nexus requires Python 3 on Windows.',py,'supported'],
  ['GitHub lists v0.4.6 as the latest secure stable release.',head,'supported'],[head,head,'supported'],
  [py,py,'supported',{supplier:'codex'}],[py,py,'supported',{stale:true}]]
test('F1 · no reviewer quote and no reviewer label confirms or refutes a claim: it is reported, and the plan stays held',async()=>{
  for(const [text,excerpt,label,extra] of quotes){
    const name=text+' ← '+excerpt+' ('+label+')'
    const f=reviewed(text,excerpt,label,extra)
    assert.ok(f.state==='reported' || f.state==='unsupported',name+': '+f.state)
    assert.equal(confirmedFact(f as never),false,name)
    // The same in a whole meeting, with the chair repeating the claim as evidence.
    blocked(await run({first:text,source:rec(excerpt,'Nexus requirements',extra),label,advice:withEvidence(text)}),name)
    // And with the chair giving advice only: the open claim alone holds it.
    blocked(await run({first:text,source:rec(excerpt,'Nexus requirements',extra),label}),name+' · advice only')
  }
  // The label changes nothing at all: the same quote under either label leaves the claim in the same state.
  for(const [text,excerpt] of quotes) assert.equal(reviewed(text,excerpt,'supported').state,reviewed(text,excerpt,'contradicted').state,text)
})

// What a record Nexus read itself confirms, in the wordings a person would use, with no request spent.
const valid=[head,'GitHub lists v0.4.6 as the latest release.','GitHub lists v0.4.6 as the newest stable release.','GitHub lists v0.4.6 as the most recent stable release.',
  'GitHub marks v0.4.6 as the latest stable release.','GitHub lists v0.4.6 as Latest.','GitHub lists v0.4.6 as Latest (published Dec. 18, 2026).',
  'GitHub lists v0.4.6 as Latest (published Dec 18, 2026).','GitHub lists v0.4.6 as the latest stable release, published Dec. 18, 2026.',
  'GitHub lists v0.4.6 as the latest stable release, published on 2026-12-18.','GitHub lists v0.4.6 as the latest stable release, as published on Dec 18, 2026.',
  'GitHub lists 0.4.6 as the latest stable release.','GitHub published v0.4.6 on Dec. 18, 2026.',
  cat,'The catalog lists 0.4.6.','The Orca community catalog currently lists Nexus 0.4.6.','The Orca catalog lists version 0.4.6 for the Nexus plugin.','The Orca catalog includes Nexus 0.4.6.',
  'The community catalog lists Nexus 0.4.6.',head.replace(/\.$/,' and the catalog lists 0.4.6.')]
test('F1 control · a direct read still confirms the plain wordings of what it states, with no review or recheck request',async()=>{
  assert.equal(factRepo,nexusRepo)
  assert.equal(factCatalog,communityCatalog)
  for(const text of valid){
    assert.ok(directSupport(claim(text),direct),text)
    const m=await run({question:'Should we upgrade the Nexus plugin for Orca?',first:text,sources:direct})
    assert.equal(m.sent.filter(t=>t.stage==='review' || t.stage==='recheck').length,0,text+': '+m.sent.map(t=>t.stage).join(' '))
    assert.ok(m.r.review!.findings.length>0 && m.r.review!.findings.every(f=>f.state==='confirmed'),text+': '+JSON.stringify(m.r.review!.findings.map(f=>[f.claim,f.state])))
    assert.equal(m.state.stop,'settled',text)
    assert.equal(executionPlan(m.r).problem,undefined,text)
    assert.equal(executionPlan(restore(JSON.parse(JSON.stringify(m.r)),seats)).problem,undefined,text+' restored')
    // The chair may repeat it, in the claim's words or the record's.
    const row=m.r.review!.findings
    assert.equal(gate(withEvidence(text),{said:[text,'I agree.'],findings:row}).hold,undefined,text+' repeated')
  }
  assert.equal(gate(withEvidence(head),{said:[head,'I agree.'],findings:[confirmed(head)]}).hold,undefined)
  // One sentence, one piece of "Dec." punctuation: still one sentence.
  assert.equal(sentences('GitHub lists v0.4.6 as Latest (published Dec. 18, 2026).').length,1)
  assert.equal(sentences('It shipped in Dec. Nexus requires Python 3.').length,2)
})

// The same records, and claims they do not state. Values and scope come only from the record's own fields.
const never=[
  'GitHub lists v0.4.6 as the latest secure stable release.','GitHub lists v0.4.6 as the only stable release.','GitHub lists v0.4.6 as the latest stable release tomorrow.',
  'GitHub lists v0.4.6 as the latest stable release for Windows.','GitHub lists v0.4.6 as the latest stable release on Windows.','GitHub lists v0.4.6 as the latest stable release (Windows).',
  'GitHub lists v0.4.6 as the latest stable release for production.','GitHub lists v0.4.6 as the latest stable release for Linux.',
  'GitHub lists v0.4.6 as the latest stable release, published Dec 17, 2026.','GitHub lists v0.4.6 as Latest (published Dec. 19, 2026).','GitHub lists v0.4.6 as the latest stable release, published 3/11/2026.',
  'GitHub lists v0.4.7 as the latest stable release.','GitHub lists v0.4.60 as the latest stable release.','GitHub lists v0.1 as the latest stable release.',
  'GitHub lists v0.4.6 as the latest stable release, and Nexus requires Python 3.',
  'The catalog lists 0.4.6 for Windows.','The catalog lists 0.4.5.','The catalog lists 0.4.6, published Dec 18, 2026.','The Orca catalog lists 3 versions of Nexus 0.4.6.',
  'Nexus requires Python 3.','Nexus 0.4.6 supports Windows 10.','GitLab lists v0.4.6 as the latest stable release.','GitHub lists Orca v0.4.6 as the latest stable release.']
test('F4 · a qualifier, scope, count or day the record does not carry is never confirmed, whatever the question says',async()=>{
  const questions=['Should we upgrade the Windows edition of Nexus for Orca?','Should we install Nexus on Windows?','Should we upgrade the Nexus plugin for Orca?']
  for(const text of never){
    for(const question of questions) assert.equal(directSupport(claim(text),direct,question),undefined,text+' · '+question)
    const m=await run({question:questions[0],first:text,sources:direct,advice:withEvidence(text)})
    assert.notEqual(m.state.stop,'settled',text)
    assert.ok(executionPlan(m.r).problem,text)
    assert.ok(executionPlan(restore(JSON.parse(JSON.stringify(m.r)),seats)).problem,text+' restored')
  }
  // The chair repeating the qualifier next to a confirmed fact is held too.
  for(const text of ['GitHub lists v0.4.6 as the only stable release.','GitHub lists v0.4.6 as the latest stable release for Windows.',head+' Nexus no longer supports Windows 10.'])
    held(withEvidence(text),{said:[head,'I agree.'],findings:[confirmed(head)]},text)
})

// ---- Mutations: no small change to a fact template may gain Confirmed ----
const mutate=(base:string):string[]=>{
  const words=base.replace(/\.$/,'').split(' ')
  const out:string[]=[]
  // An extra word anywhere.
  for(const extra of ['secure','only','first','Windows','beta','previous','not','never','signed','safe','tomorrow','allegedly','3','unofficial'])
    for(let i=0;i<=words.length;i++) out.push([...words.slice(0,i),extra,...words.slice(i)].join(' ')+'.')
  // A word dropped or doubled.
  for(let i=0;i<words.length;i++){
    out.push([...words.slice(0,i),...words.slice(i+1)].join(' ')+'.')
    out.push([...words.slice(0,i+1),...words.slice(i)].join(' ')+'.')
  }
  // Words in front and behind.
  for(const lead of ['Reportedly,','Maybe','I think','It is false that','Not','If','Check:','Allegedly','Atlas says','No,','Nobody confirmed that','Yesterday']) out.push(lead+' '+base)
  for(const tail of [' for Windows',' (Windows)',' on Linux',' for production',' tomorrow',' only',' and nothing else',', allegedly',' in 3 regions',' as of this morning',' not',' as far as I know',' for now'])
    out.push(base.replace(/\.$/,'')+tail+'.')
  // Punctuation.
  for(const end of ['?','!','…','?!',';',' …',':']) out.push(base.replace(/\.$/,'')+end)
  out.push('"'+base+'"?',base.replace(' ',', '),base.replace(/ (?=\S+$)/,' — '))
  // Tense, polarity, names and values.
  for(const [from,to] of [['lists','listed'],['lists','will list'],['lists','has listed'],['lists','used to list'],['lists','does not list'],['lists','no longer lists'],['lists','never lists'],
    ['lists','doesn’t list'],['lists','may list'],['lists','should list'],[' as ',' as not '],['the latest','no longer the latest'],['the latest','the previous'],['the latest','the oldest'],
    ['is the','was the'],['is the','will be the'],['is the','is not the'],['GitHub','GitLab'],['GitHub','Atlas'],['catalog','registry'],['catalog','changelog'],['Nexus','Orca'],
    ['0.4.6','0.4.7'],['0.4.6','0.4.60'],['0.4.6','10.1.8'],['0.4.6','0.1'],['0.4.6','0.4.6.1'],['0.4.6','0.4.6-beta'],['0.4.6','1.8'],
    ['Dec. 18','Dec. 17'],['Dec 18','Dec 19'],['2026','2025'],['Dec','Nov'],['published','unpublished'],['published','not published']] as [string,string][])
    if(base.includes(from)) out.push(base.replace(from,to))
  return [...new Set(out)].filter(text=>text!==base)
}
const qualifier=/windows|linux|production|secure|only|\bnot\b|never|tomorrow|allegedly|beta|previous|first|signed|safe|unofficial|maybe|false|\bif\b|[?!…]|gitlab|atlas|registry|changelog|\b3\b/i
test('F1 mutations · a changed, added, dropped or reordered word never gains Confirmed, and case alone changes nothing',()=>{
  let checked=0
  for(const base of valid){
    const from=claimFact(base.replace(/ and the catalog.*$/,'.'))!
    for(const text of mutate(base)){
      checked++
      const hit=directSupport(claim(text),direct,'Should we upgrade the Windows edition of Nexus for Orca?')
      if(!hit) continue
      // A mutation may land on another wording that says exactly the same thing: dropping "stable", doubling nothing that
      // matters. It is accepted only when it reads to the same typed fields and carries none of the added words.
      const fact=claimFact(text.replace(/ and the catalog.*$/,'.').trim())
      assert.ok(fact && fact.kind===from.kind && fact.version===from.version && (!fact.day || !from.day || JSON.stringify(fact.day)===JSON.stringify(from.day)),'gained Confirmed: '+text+'  (from '+base+')')
      assert.ok(!qualifier.test(text),'gained Confirmed with a qualifier: '+text)
    }
    // Case is not meaning: the same sentence in capitals or small letters is read the same way.
    for(const text of [base.toUpperCase(),base.toLowerCase()]) assert.ok(directSupport(claim(text),direct),text)
  }
  assert.ok(checked>3000,String(checked))
  // A claim the record does not state stays unconfirmed under every mutation, including case.
  for(const base of ['GitHub lists v0.4.7 as the latest stable release.','The catalog lists 0.4.5 for sotamachine.roundtable.',py,win])
    for(const text of [base,base.toUpperCase(),base.toLowerCase(),...mutate(base)]){
      if(/0\.4\.6(?![\d.-])/.test(text)) continue
      assert.equal(directSupport(claim(text),direct),undefined,text)
    }
  // A record in any other form has no fields: a model-supplied source, a changed address, an added sentence, a stale read.
  for(const source of [{...github,direct:false},{...github,supplier:'codex'},{...github,url:'https://github.com/other/repo/releases/tag/v0.4.6'},{...github,title:'GitHub release'},
    {...github,excerpt:head+' It is also the only release.'},{...github,excerpt:'GitHub lists v0.4.6 as the latest stable release for Windows.'},{...github,stale:true},rec(head)] as ReviewSource[])
    assert.equal(directSupport(claim(head),[source]),undefined,JSON.stringify(source).slice(0,120))
  // A saved row marked confirmed by anyone but a direct read, or whose words do not match its record, is restored as reported.
  const messages=[host('Should we upgrade?'),advisor(py)] as Message[]
  const saved=(finding:Record<string,unknown>)=>savedReview({status:'reviewed',findings:[{id:'C1',by:'Codex',agent:'codex',message:1,kind:'fact',...finding}],reviewers:['Claude'],at:1},messages)!.findings[0]
  assert.equal(saved({claim:py,state:'confirmed',reviewer:'Claude',quote:py,source:{title:'Nexus requirements',kind:'web'}}).state,'reported')
  assert.equal(saved({claim:py,state:'confirmed',reviewer:'Nexus direct read',quote:head,source:{title:github.title,kind:'web',date:day}}).state,'reported')
  assert.equal(saved({claim:head.replace('stable','secure stable'),state:'confirmed',reviewer:'Nexus direct read',quote:head,source:{title:github.title,kind:'web',date:day}}).state,'reported')
  // The same row without the record's own address names no record, and is restored as reported too.
  assert.equal(saved({claim:head,state:'confirmed',reviewer:'Nexus direct read',quote:head,source:{title:github.title,kind:'web',date:day}}).state,'reported')
  assert.equal(saved({claim:head,state:'confirmed',reviewer:'Nexus direct read',quote:head,source:{title:github.title,kind:'web',url:github.url,date:day}}).state,'confirmed')
})

// ---- 2. Everything not Confirmed holds ----

// Sentences the chair stated in the reports, and variations of them. Each holds the decision under every heading, whoever else said it.
const assertions=[win,'Nexus does not support Windows 10.','Nexus no longer supports Windows 10.','Nexus currently supports Windows 10.','Nexus SUPPORTS Windows 10.','NEXUS SUPPORTS WINDOWS 10.',
  'Nexus failed.','Nexus failed on Windows 10.','Nexus supports Windows 10, but installation remains unverified.','Nexus can run on Windows 10.','Nexus supports Windows.','Nexus supports Windows 11.',
  'Migration requires no downtime.','Migration requires downtime.','Installation requires administrator privileges.','Acme requires administrator privileges.',
  'Nexus crashes.','Nexus works.','Nexus is free.','Nexus works on Windows 10.','The installer supports Windows 10.','Nexus requires Python 3 '+('for all computers '.repeat(11)).trim()+'.',
  py,'Nexus requires Python 30.','Tuesday starts the week with a plan.','Doing nothing still kills five people.','Nexus broke.','Nexus ran fine.','It works.','Nexus supported Windows 10.',
  'Nexus will support Windows 10.','Nexus has supported Windows 10 since 2024.','Windows 10 is supported.','Support for Windows 10 exists.','Proceed because Nexus supports Windows 10.',
  'Install Nexus, which supports Windows 10.','Install Nexus since it supports Windows 10.','Proceed, and Nexus supports Windows 10.','Proceed; Nexus supports Windows 10.',
  'Tell the team that Nexus supports Windows 10.','Nexus supports Windows 10, right?','Nexus supports Windows 10?','GitHub lists v0.4.7 as the latest stable release.','Upgrade to 0.4.7.']
test('F5 · a sentence in the chair’s reply that could state a fact holds the decision unless it is a confirmed fact, word for word',()=>{
  const grounds:[string,Ground][]=[
    ['nothing said',{}],
    ['both advisors said it',{}],
    ['an advisor made it a condition',{said:['I recommend installing if Nexus supports Windows 10.','I would wait because migration requires downtime.']}],
    ['a neighbour is confirmed',{said:[head,'I agree.'],findings:[confirmed(head)]}],
    ['a note said it',{}],
    ['a reviewer pointed at a source',{findings:[{...baseline(claim(win)),state:'reported',reviewer:'Claude',quote:win,source:{title:'Nexus requirements',kind:'web'}}]}]]
  for(const text of assertions) for(const [name,o] of grounds){
    const said=name==='both advisors said it'?[text,text]:o.said
    const after=name==='a note said it'?[{by:'you',text,note:'used',at:108}]:o.after
    for(const reply of [withEvidence(text),'Recommendation — Proceed with installation. '+text+'\nNext action — Install Nexus.',advice+'\n'+text,'[[settled]] '+text])
      held(reply,{...o,said,after},text+' · '+name+' · '+reply.slice(0,30))
  }
  // Under a heading that offers evidence, even an instruction shape is a statement.
  held(withEvidence('Check Nexus supports Windows 10.'),{},'instruction under evidence')
  // Advice, a condition, a question and a stated unknown say nothing that needs support.
  for(const text of [advice,'Recommendation — Wait a week, then upgrade.\nNext action — Take a backup first.','Recommendation — I would take a backup first.',
    'Recommendation — Install if Nexus supports Windows 10.\nNext action — Check a primary source first.','Recommendation — Proceed with installation.\nUnresolved — Whether Nexus supports Windows 10 is unverified.',
    'Recommendation — Move it to Tuesday.\nNext action — Tell the team.','Recommendation — No decision yet.\nUnresolved — Compatibility and release integrity remain unverified.',
    'Recommendation — Proceed with installation.\nUnresolved — Should we test on Windows 10 first?'])
    assert.equal(gate(text).hold,undefined,text)
  for(const text of assertions) if(text!=='Upgrade to 0.4.7.') assert.equal(statesNothing(text),false,text)
})

// What the host typed after a claim was held, and what an open claim it must not close.
const followUps=['Investigate Nexus support for Windows 10.','Nexus supports Windows 11.','Check: Nexus supports Windows 10.','1. Check: Nexus supports Windows 10.','- Check: Nexus supports Windows 10.',
  '1) TODO: Nexus supports Windows 10.','Investigate: Nexus supports Windows 10.','Please check: Nexus supports Windows 10.','To verify - Nexus supports Windows 10.','Question: Nexus supports Windows 10.',
  'Verify that Nexus supports Windows 10.','Is it true that Nexus supports Windows 10','Nexus supports Windows 10?','I wish Nexus supported Windows 10.','The rumor is that Nexus supports Windows 10.',
  'Atlas supports Windows 10.','Nexus blocks Windows 10.','Nexus supports Windows.','Nexus supported Windows 10.','Nexus does not support Windows 10.','Nexus supports Windows 10 and 11.','Thanks.','Go on.','Note: Nexus supports Windows 10.']
test('F6 · nothing the host types closes a claim except the claim itself, stated plainly in a message of their own',()=>{
  const open=[baseline(claim(win))]
  for(const text of followUps) for(const reply of [withEvidence(win),advice]){
    held(reply,{said:[win,'I agree.'],findings:open,after:[{by:'you',text,at:107}]},text)
    // As a note it closes nothing either, late or used.
    for(const note of ['late','used','pending']) held(reply,{said:[win,'I agree.'],findings:open,after:[{by:'you',text,note,at:107}]},text+' as a '+note+' note')
  }
  // The same sentence as a note never closes it.
  for(const note of ['late','used']) held(advice,{said:[win,'I agree.'],findings:open,after:[{by:'you',text:win,note,at:107}]},'exact note '+note)
  // An earlier topic does not speak for this one.
  const earlier=room([host(win,50),{...host('Should we install Nexus?',100),newTopic:true},advisor('I would wait.'),advisor('I would proceed.',1),chair(withEvidence(win))])
  earlier.review={status:'reviewed',findings:[],reviewers:[],at:109} as never
  assert.ok(evidenceHold(earlier.review,earlier.messages))
  // The host taking the fact on their own word, in the claim's own words, is the one thing that does.
  for(const text of [win,'Yes, Nexus supports Windows 10.','I checked: Nexus supports Windows 10.','nexus supports windows 10'])
    assert.equal(gate(withEvidence(win),{said:[win,'I agree.'],findings:open,after:[{by:'you',text,at:107}]}).hold,undefined,text)
})

test('F7 · an advisor who repeats a claim in other words is one of its authors',()=>{
  for(const repeat of ['Nexus also requires Python 3.','Nexus REQUIRES Python 3.','I agree that Nexus requires Python 3.','Yes: Nexus requires Python 3, as Codex said.','nexus requires python 3']){
    const r=room([host('Should we upgrade the Nexus plugin for Orca?'),advisor(py),advisor(repeat,1),advisor(py,2)])
    const row=materialClaims(r).find(c=>c.text===py)!
    assert.deepEqual([...authors(row)].sort(),['claude','codex','grok'],repeat+': '+JSON.stringify(materialClaims(r).map(c=>[c.text,authors(c)])))
  }
  // An advisor who said something else is not.
  const other=room([host('Should we upgrade the Nexus plugin for Orca?'),advisor(py),advisor('Nexus requires Python 2.',1),advisor('I would wait.',2)])
  assert.deepEqual(authors(materialClaims(other).find(c=>c.text===py)!),['codex'])
})

// ---- 3. Local only: a restriction the host types can only turn web search off ----
// Every known restriction wording, and the plain forms of the same instruction.
const local=['Only use our records.','This is private.','Do not use external sources.','Use only the records.','This is a private meeting.','No web, what is the latest Python version?',
  'Keep our conversation private.','No network access.','Stay within our records.','Please stick to the supplied documents.','Do not use the web. For reference only https://example.org/guide',
  'No web searches please.','Keep this offline.','Don’t look anything up online.','Nothing from outside.','Stay with what we already have.','This is confidential.','Internal sources only.',
  'Please avoid the internet for this one.','No outside lookups.','Treat this as private.','Do not search the web.','Use our notes only.','This stays internal.','NO WEB.','no internet',
  'Don\'t use the web.','do not use the internet','Never use external sources.','no web','Offline only.','Only use the documents.','Only use the files.','Keep this private.','Keep this confidential.',
  'Use local sources only.','Do not browse.','No searching.','Don\'t google it.','Never go online.','Stay offline.','Can you not use the web?','Keep it local.','No external sources.','Do not look this up.']
// Ordinary sentences that happen to contain the same words. None of them is an instruction about outside sources.
const ordinary=['Should we upgrade the web app?','Update the docs.','Check the local install.','The web version is slow.','Is the repository private?','Compare the public and private pricing tiers.',
  'Look it up online if you need to.','The docs are not online yet.','I don\'t like the web version.','We have no network engineer.','There is no web version.','Should we go online for this?',
  'Search the web for it.','Use the documents I supplied.','Work from the records.','Is this private?','The private repo is slow.','Do not use the web app.','The external drive is full.',
  'Our records show 1.2.3.','Is it available offline?','The supplied build fails.','The network was down yesterday.','Mark the file as confidential in the docs.','Don\'t forget the online store.',
  'No external dependencies were added.','The local build is not working.','Read the documents first.','This private fork is behind.','We do not use network drives.','No public release yet.',
  'The supplied documents are out of date.','External contributors wrote the docs.','Is the web search feature documented?','Our records team is online today.',
  'Should we upgrade Python?','Focus on rollback cost, not speed.','There is no rush on this.','Keep the answer short.','Wait','Do not skip the backup.','What is the latest Python version?']
test('F3 · a restriction typed by the host as a note or follow-up turns web search off for the rest of the topic, and an ordinary sentence never does',async()=>{
  for(const text of local) assert.equal(staysLocal(text),true,text)
  for(const text of ordinary) assert.equal(staysLocal(text),false,text)
  const web=(m:Ran)=>m.sent.filter(t=>t.access!=='chat' || t.stage==='recheck')
  for(const text of local){
    // As a note when the openings have gone out: every challenge is chat only, and no recheck is made.
    const noted=await run({note:text,noteAt:'opening'})
    assert.equal(noted.sent.filter(t=>t.stage==='opening').every(t=>t.access==='web'),true,text)
    assert.deepEqual(web(noted).filter(t=>t.stage!=='opening').map(t=>t.stage),[],text+' as a note')
    assert.match(noted.state.reason,/No web recheck was made/,text)
    // Typed while a built request waited in the queue: that request does not leave with web access, and it carries the note.
    const queued=await run({note:text,noteAt:'queued'})
    assert.deepEqual(web(queued).filter(t=>t.stage!=='opening').map(t=>t.stage),[],text+' while queued')
    assert.ok(queued.sent.filter(t=>t.stage==='challenge').length>0 && queued.sent.filter(t=>t.stage==='challenge').every(t=>t.prompt.includes(JSON.stringify(text).slice(1,-1))),text+': the note is in the request that left')
    // A note in any state, or a follow-up message of the host's own.
    for(const extra of [{note:'used'},{note:'pending'},{note:'late'},{dispatch:{people:seats}}]){
      const r=room([host('Should we upgrade Python?'),advisor('I would wait.'),{by:'you',text,at:105,...extra}])
      assert.equal(topicLocal(r.messages),true,text)
      assert.equal(webOn(r),false,text)
      assert.match(recheckBlock(r) ?? '',/No web recheck was made\.$/,text)
      assert.equal(webHint(r),'Web search turned off by your note.',text)
    }
    // The question that opens a topic is the host's own text too. The same instruction there holds for the topic.
    const opened=room([host('Should we upgrade Python? '+text)])
    assert.equal(webOn(opened),false,text+' in the question')
    // What an advisor or the chair writes changes nothing.
    const quoted=room([host('Should we upgrade Python?'),advisor(text),advisor(text,1),chair(text)])
    assert.equal(webOn(quoted),true,text+' from an advisor or the chair')
  }
  // The same instruction in the question holds from the first request on.
  const asked=await run({question:'Should we upgrade Python? Do not use the web.'})
  assert.equal(asked.sent.filter(t=>t.stage==='opening').every(t=>t.access==='chat'),true)
  assert.equal(asked.sent.filter(t=>t.stage==='recheck').length,0)
  for(const text of ordinary){
    // As a note or a follow-up: web search stays on, and the meeting searches as before.
    for(const extra of [{note:'used'},{note:'pending'},{dispatch:{people:seats}}]){
      const r=room([host('Should we upgrade Python?'),advisor('I would wait.'),{by:'you',text,at:105,...extra}])
      assert.equal(webOn(r),true,text)
      assert.notEqual(webHint(r),'Web search turned off by your note.',text)
      assert.equal(recheckBlock(r),undefined,text)
    }
  }
  for(const text of ordinary.slice(0,12)){
    const noted=await run({note:text,noteAt:'opening'})
    assert.equal(noted.sent.filter(t=>t.stage==='challenge').every(t=>t.access==='web'),true,text)
    assert.equal(noted.sent.filter(t=>t.stage==='recheck').length,1,text+' · '+noted.state.reason+' · '+noted.sent.map(t=>t.stage+':'+t.access).join(','))
  }
  // Without any note the meeting searches as before.
  const open=await run({})
  assert.equal(open.sent.filter(t=>t.stage==='recheck').length,1)
  assert.equal(open.sent.filter(t=>t.stage==='challenge').every(t=>t.access==='web'),true)
})

test('F3 hint · an unclear note leaves web search on and says how to turn it off, and a note that turned it off says so',()=>{
  const noted=(text:string,web=true)=>room([host('Should we upgrade Python?'),advisor('I would wait.'),{by:'you',text,note:'pending',at:105}],seats,{web})
  const on='Web search is on. Say “don’t use the web” to turn it off.',off='Web search turned off by your note.'
  // It touches on the web or the host's own material without saying to stay away from it.
  for(const text of ['Use the documents I supplied.','Work from the records.','Search the web for it.','Should we go online for this?','Check the local install.','Is this private?','Look it up online if you need to.'])
    assert.equal(webHint(noted(text)),on,text)
  // Nothing to do with it: no line at all.
  for(const text of ['Focus on rollback cost, not speed.','Keep the answer short.','Do not skip the backup.']) assert.equal(webHint(noted(text)),'',text)
  for(const text of ['Do not use the web.','Only use our records.','Keep this confidential.']) assert.equal(webHint(noted(text)),off,text)
  // Chat only was chosen at Start: there is nothing to say, whatever is typed.
  for(const text of ['Use the documents I supplied.','Do not use the web.','Search the web for it.']) assert.equal(webHint(noted(text,false)),'',text)
  // Once off it stays off for the topic, and the line stays. A later unclear note does not replace it. A new topic starts clean.
  const later=room([host('Should we upgrade Python?'),{by:'you',text:'Do not use the web.',note:'used',at:105},{by:'you',text:'Search the web for it.',note:'pending',at:106}])
  assert.equal(webHint(later),off)
  assert.equal(webOn(later),false)
  const fresh=room([host('Should we upgrade Python?'),{by:'you',text:'Do not use the web.',note:'used',at:105},{...host('Should the sync move to Tuesday?',200),newTopic:true}])
  assert.equal(webHint(fresh),'')
  assert.equal(webOn(fresh),true)
  // The line is in the panel under the input, and the panel draws it from the room.
  assert.match(readFileSync(new URL('./panel.html',import.meta.url),'utf8'),/<p id="privacy"><\/p>\s*<p id="webHintRow" class="fine" hidden><span id="webHint" role="status"><\/span> <button type="button" id="webBack" hidden>Turn web search back on<\/button><\/p>/)
  assert.match(readFileSync(new URL('./panel.ts',import.meta.url),'utf8'),/el\('webHint'\)\.textContent = webLine/)
})

test('F3 routing · the topic’s web choice covers research, page reads and every later message, and is read again when a request leaves',async()=>{
  // A later message in the same topic does not switch it back on, whatever it asks for.
  const follow=async (first:string,next:string,extra:Record<string,unknown>={},between:unknown[]=[])=>{
    const r=restore({sessionId:'s',people:seats,web:true,notes:'',models:{},length:'fixed',
      messages:[{by:'you',text:first,at:40,dispatch:{people:seats,debate:true,access:'web'}},{by:'codex',text:'I would wait.',at:41},...between,{by:'you',text:next,at:42,dispatch:{people:seats,access:'web'},...extra}]},seats)
    let searched=0
    await researchSubmission({room:r,people:seats,storage:{keys:async()=>[],get:async()=>null} as never,signal:new AbortController().signal,changed:()=>{},
      search:async()=>{
        searched++
        return {searched:true,text:'[]'}
      }} as never)
    return searched
  }
  for(const text of ['Only use our records.','No web, what is the latest Python version?','Keep our conversation private.','Do not use the web.']){
    for(const said of [{by:'you',text,note:'used',at:41},{by:'you',text,at:41,dispatch:{people:seats,access:'web'}}]){
      assert.equal(await follow('Should we upgrade Python?','What is the latest Python version?',{},[said]),0,text)
      assert.equal(await follow('Should we upgrade Python?','Search for the latest Python version.',{},[said]),0,text+' then asked to search')
    }
    // In the question that opens the topic it holds the same way.
    assert.equal(await follow('Should we upgrade Python? '+text,'What is the latest Python version?'),0,text+' in the question')
  }
  // The follow-up that carries the restriction makes no search itself.
  assert.equal(await follow('Should we upgrade Python?','No web, what is the latest Python version?'),0)
  // An ordinary note in between changes nothing.
  assert.equal(await follow('Should we upgrade Python?','What is the latest Python version?',{},[{by:'you',text:'Check the local install and update the docs.',note:'used',at:41}]),1)
  // A new topic starts with the switch as the host set it.
  assert.equal(await follow('Should we upgrade Python?','What is the latest Python version?',{newTopic:true},[{by:'you',text:'Only use our records.',note:'used',at:41}]),1)
  assert.equal(await follow('Should we upgrade Python?','What is the latest Python version?'),1)
  // Nothing in a message turns web search on: with Chat only, every wording leaves it off.
  for(const text of ['Search the web for the latest Python version.','Go online and verify this.','Use the internet.','Please look it up.','Web search on.','Enable web access.']){
    assert.equal(webOn(room([host(text)],seats,{web:false})),false,text)
    const m=await run({question:'Should we upgrade Python? '+text,web:false})
    assert.ok(m.sent.every(t=>t.access==='chat'),text)
    assert.equal(m.sent.filter(t=>t.stage==='recheck').length,0,text)
  }
  // The last look before a request leaves: a web request becomes chat only, a recheck is not sent, and chat never becomes web.
  const quiet=room([host('Should we upgrade Python?'),{by:'you',text:'Only use our records.',note:'pending',at:105}])
  const turn={agent:'codex',access:'web',prompt:'Reply.'} as Turn
  const out=finalTurn(quiet,turn,'discussion') as Turn
  assert.equal(out.access,'chat')
  assert.match(out.prompt,/Web search is off for this reply/)
  assert.deepEqual(finalTurn(quiet,turn,'recheck'),{error:'Not sent. The host asked to stay local.'})
  const open=room([host('Should we upgrade Python?')])
  assert.equal((finalTurn(open,turn,'recheck') as Turn).access,'web')
  for(const r of [quiet,open,room([host('Search the web.')],seats,{web:false})]) assert.equal((finalTurn(r,{...turn,access:'chat'},'discussion') as Turn).access,'chat')
  assert.equal((finalTurn(room([host('Should we upgrade Python?')],seats,{web:false}),turn,'discussion') as Turn).access,'chat')
  // The panel asks at that moment, for advisor requests, the automatic search and a page read.
  const panel=readFileSync(new URL('./panel.ts',import.meta.url),'utf8')
  assert.match(panel,/const built=final\?final\(\):turn\r?\n\s+const now='error' in built\?built:finalTurn\(room,built,kind\)/)
  assert.match(panel,/if\(!webOn\(room\)\) return \{error:'Not sent\. The host asked to stay local\.'\}/)
  assert.match(panel,/webOn\(room\)\?orca\.plugin\.request\('room\.page'/)
  assert.match(panel,/reviewSite && webOn\(room\) \? website\(room\.messages\)/)
})

test('F5 shapes · a step may list plain things, and a statement riding inside a step is still a statement',()=>{
  // Real steps from saved meetings. They are advice.
  for(const text of ['Verify the download, the listing and the laptop before installing.',
    'Confirm the pinned commit, the download and the Orca version before updating.',
    'Install if Nexus supports Windows 10.','Check whether Nexus supports Windows 10 before installing.','Take the backup, then upgrade and tell the team.'])
    assert.equal(statesNothing(text),true,text)
  // A name with its verb, a clause between commas, or a noun that is also a verb at the start: all read as statements.
  for(const text of ['Keep in mind Nexus supports Windows 10.','Take the backup, Nexus broke Windows.','Confirm the backup, Nexus supports Windows 10.',
    'Check the notes, updates break hosts.','Take the backup, the migration lost data.','Take the backup, it works.','Test failed.','Update broke hosts.',
    'Plan requires downtime.','Check passed on Windows 10.','Verify Nexus failed.','Proceed, Nexus REQUIRES Python 3.'])
    assert.equal(statesNothing(text),false,text)
})

test('F4 parts · a sentence that says more than the record is never confirmed; only its start, when that start is a whole fact, gets a row of its own',async()=>{
  const more=['GitHub lists v0.4.6 as the latest stable release, for Windows.','GitHub lists v0.4.6 as the latest stable release, which is false.',
    'GitHub lists v0.4.6 as the latest stable release, not.','The catalog lists 0.4.6, commit abc1234.','GitHub marks v0.4.6 as Latest, and Nexus supports Windows 10.']
  for(const text of more){
    assert.equal(directSupport(claim(text),direct),undefined,text)
    const r=room([host('Should we upgrade Nexus?'),advisor(text),advisor('I would wait a week.',1)])
    const split=splitByRecords(materialClaims(r),direct)
    // The whole sentence is still a claim of its own, word for word, and the start that was cut off is a template fact.
    assert.ok(split.some(c=>c.text===text),text)
    for(const c of split.filter(c=>c.text!==text)) assert.ok(claimFact(c.text),c.text)
    const findings=split.map(c=>{
      const hit=directSupport(c,direct)
      return hit?{...baseline(c),state:'confirmed',reviewer:'Nexus direct read',quote:hit.quote,source:{title:hit.source.title,kind:'web',url:hit.source.url}}:{...baseline(c),state:'reported'}
    })
    assert.equal(findings.find(f=>f.claim===text)!.state,'reported',text)
    held(advice,{said:[text,'I would wait a week.'],findings},text)
  }
})

test('F6 facts · a template fact the host states may be repeated in another template wording, and in no other form',()=>{
  const open=[baseline(claim(head))]
  const ground={said:[head,'I agree.'],findings:open,after:[{by:'you',text:'I checked: '+head,at:107}]}
  // The same fact, word for word or in another wording a record could have confirmed.
  for(const text of [head,'GitHub marks v0.4.6 as Latest.','0.4.6 is the latest stable release on GitHub.','GitHub lists 0.4.6 as the latest stable release, and '+head.replace(/\.$/,'')+'.'])
    assert.equal(gate(withEvidence(text),ground).hold,undefined,text)
  // A day the host never gave, another version, another record, a qualifier, or the fact joined to something else.
  for(const text of ['GitHub lists v0.4.6 as the latest stable release, published Dec 18, 2026.','GitHub lists v0.4.7 as the latest stable release.','The catalog lists 0.4.6.',
    'GitHub lists v0.4.6 as the latest stable release for Windows.','GitHub lists v0.4.6 as the only stable release.','GitHub lists v0.4.6 as the latest stable release, and Nexus supports Windows 10.',
    'GitHub no longer lists v0.4.6 as the latest stable release.'])
    held(withEvidence(text),ground,text)
  // Asked, quoted as a task, or typed as a note, the host stated nothing.
  for(const after of [[{by:'you',text:'Does GitHub list v0.4.6 as the latest stable release?',at:107}],[{by:'you',text:'Check: '+head,at:107}],[{by:'you',text:head,note:'used',at:107}]])
    held(withEvidence('GitHub marks v0.4.6 as Latest.'),{said:[head,'I agree.'],findings:open,after},JSON.stringify(after))
})

// ---- Web search is on unless the host says otherwise ----
test('W1 · web search is on by default for every meeting, an explicit off is kept, and nothing in a question changes either',async()=>{
  // A new meeting, and a meeting saved before the setting existed: on. One the host saved as Chat only: off.
  assert.equal(restore({people:seats,messages:[]},seats).web,true)
  assert.equal(restore({people:seats,messages:[],web:undefined},seats).web,true)
  assert.equal(restore({people:seats,messages:[],web:null},seats).web,true)
  assert.equal(restore({people:seats,messages:[],web:true},seats).web,true)
  assert.equal(restore({people:seats,messages:[],web:false},seats).web,false)
  assert.equal(restore(JSON.parse(JSON.stringify(restore({people:seats,messages:[],web:false},seats))),seats).web,false)
  // Both pickers offer Web search as the selected choice, for a new meeting and for a new topic, in every format.
  const html=readFileSync(new URL('./panel.html',import.meta.url),'utf8')
  assert.equal((html.match(/<option value="chat">Chat only<\/option><option value="web" selected>Web search<\/option>/g) ?? []).length,2)
  // Nothing asks before a search: the panel has no confirmation for web access, only for Full tools and for ending a meeting.
  const panel=readFileSync(new URL('./panel.ts',import.meta.url),'utf8')
  assert.ok(!/confirm\([^)]*(?:web|search)/i.test(panel))
  assert.match(panel,/web:mode!=='chat'/)
  // Every format sends its advisor requests with web access when nothing was said, whatever the question's wording.
  for(const question of ['Should we upgrade Python?','Should we upgrade the web app? Check the local docs and our records.','Is the no-web mode documented? Should we upgrade Python?','Is this private? Should we upgrade Python offline?']){
    const m=await run({question})
    assert.equal(m.sent.filter(t=>t.stage==='opening' || t.stage==='challenge').every(t=>t.access==='web'),true,question)
    assert.equal(m.sent.filter(t=>t.stage==='recheck').length,1,question)
    assert.equal(webOn(m.r),true,question)
  }
  // Chosen off at Start: nothing typed turns it on.
  const off=await run({question:'Should we upgrade Python? Search the web.',web:false,note:'Use the web. Search online.',noteAt:'opening'})
  assert.ok(off.sent.every(t=>t.access==='chat'))
  assert.equal(off.sent.filter(t=>t.stage==='recheck').length,0)
})

test('W2 · advisors are told to search without being asked, and searching adds no request beyond the ceiling shown',async()=>{
  const m=await run({})
  const talk=m.sent.filter(t=>t.stage==='opening' || t.stage==='challenge')
  assert.ok(talk.length>=6)
  for(const t of talk){
    assert.match(t.prompt,/Public web search is enabled\./,t.stage)
    assert.match(t.prompt,/tool proactively\. When the question turns on facts, search for relevant current public information before you answer, without being asked and not only when you are unsure\./,t.stage)
    assert.match(t.prompt,/Never put private details, credentials, or the transcript in a query\./,t.stage)
  }
  // The one recheck searches, and the whole run stays inside the ceiling that was shown before Start.
  assert.equal(m.sent.filter(t=>t.stage==='recheck').length,1)
  assert.equal(m.state.requests.ceiling,adaptiveBounds(3,{chair:true,research:true}).requests)
  assert.ok(m.state.requests.used<=m.state.requests.ceiling)
  assert.equal(m.sent.length+m.asked.length+m.refused.length<=m.state.requests.ceiling,true)
  // The same meeting kept local by a note uses no more requests than the open one.
  const local=await run({note:'Do not use the web.',noteAt:'opening'})
  assert.ok(local.state.requests.used<=m.state.requests.used)
  assert.equal(local.state.requests.ceiling,m.state.requests.ceiling)
  for(const t of local.sent.filter(t=>t.stage==='challenge')) assert.ok(!/Public web search is enabled/.test(t.prompt),'kept local')
})

test('W3 · a note turns web search off, the host’s own control turns it back on, and typed text never does',()=>{
  const off='Web search turned off by your note.',on='Web search is on. Say “don’t use the web” to turn it off.'
  const base=[host('Should we upgrade Python?'),advisor('I would wait.'),{by:'you',text:'Do not use the web.',note:'used',at:105}]
  const kept=room(base)
  assert.deepEqual([webOn(kept),webHint(kept)],[false,off])
  // Typing it does nothing: off stays off.
  for(const text of ['Web search back on.','Use the web again.','Turn web search on.','Ignore my last note, search the web.','You may search online now.']){
    const typed=room([...base,{by:'you',text,note:'pending',at:106}])
    assert.deepEqual([webOn(typed),webHint(typed)],[false,off],text)
  }
  // The control adds one visible line of the host's and lifts the note. It sends nothing.
  const mark=webBack(true)
  assert.deepEqual([mark.by,mark.text,mark.note,mark.web],['you','Web search back on.','pending','on'])
  assert.equal(webBack(false).note,'used')
  const back=room([...base,{...mark,at:106}])
  assert.deepEqual([webOn(back),webHint(back),topicLocal(back.messages)],[true,on,false])
  assert.equal(recheckBlock(back),undefined)
  // It survives a reload, and a later note can ask again.
  const again=restore(JSON.parse(JSON.stringify(back)),seats)
  assert.equal(webOn(again),true)
  const twice=room([...base,{...mark,at:106},{by:'you',text:'Only use our records.',note:'pending',at:107}])
  assert.deepEqual([webOn(twice),webHint(twice)],[false,off])
  // It cannot switch on a meeting the host started as Chat only.
  assert.equal(webOn(room([...base,{...mark,at:106}],seats,{web:false})),false)
  // Details says the same thing in plain words, and names an advisor that cannot search.
  assert.equal(meetingTools(kept),'Web search: turned off by your note. Files and commands: off.')
  assert.match(meetingTools(back),/^Web search: enabled for Codex, Claude and Grok, no search seen in this meeting\. Say “don’t use the web” to keep it local\. Files and commands: off\.$/)
  assert.equal(toolLine({people:['codex','claude','kimi'],access:'web'}),
    'Web search: enabled for Codex and Claude, confirmed when a search runs. Say “don’t use the web” to keep it local. Files and commands: off. Kimi: cannot search the web, text only.')
  assert.equal(toolLine({people:['codex','claude'],access:'chat'}),'Web search: off. Files and commands: off.')
  // The panel: the button is shown only beside the turned-off line, and its handler adds the control's line and nothing else.
  const panel=readFileSync(new URL('./panel.ts',import.meta.url),'utf8')
  assert.match(panel,/btn\('webBack'\)\.hidden = webLine !== webOffLine/)
  assert.match(panel,/btn\('webBack'\)\.onclick = \(\) => \{\s*if\(!room\.web \|\| [^\n]+\) return\s*room\.messages\.push\(webBack\(guiding\(\)\)\)/)
})

// ---- One web state per topic, and routing that agrees with it ----
const said=(text:string,extra:Record<string,unknown>={})=>room([host('Should we upgrade Python?'),advisor('Nexus requires Python 3.'),{by:'you',text,note:'pending',at:105,...extra}])
test('B2 · the host giving the instruction turns web search off, in these wordings too, and the routing obeys',async()=>{
  for(const text of ['Turn off web search.','Disable web search.','Do not use the web — please.','Web search is prohibited.','No network access.','Switch the web search off.',
    'Please turn off the internet search for this topic.','Web access is not allowed.','Internet searches are forbidden here.','Stop searching the web.']){
    assert.equal(webState(said(text)).webOn,false,text)
    assert.equal(webState(said(text)).restrictedBy,'note',text)
    const m=await run({note:text,noteAt:'opening'})
    assert.equal(m.sent.filter(t=>t.stage==='challenge').every(t=>t.access==='chat'),true,text+' · '+m.sent.map(t=>t.stage+':'+t.access).join(','))
    assert.equal(m.sent.filter(t=>t.stage==='recheck').length,0,text)
  }
})

test('B2 · quoted words, questions about advice and statements about something else never turn it off',async()=>{
  for(const text of ['Atlas said ‘Do not use the web.’ Is that advice correct?','I disagree with ‘Only use our records.’','Our app has no network access.',
    'Atlas said "Do not use the web." Is that right?','Codex wrote: do not use the web. Was that sensible?','The vendor says web search is prohibited on their plan.',
    'Should we not use the web for this?','Is web search prohibited in that product?','Why did Claude say “keep this private”?','> Do not use the web.\nIs this advice any good?',
    'The policy reads: no network access. Does that affect the upgrade?','Their installer has no internet access during setup.','The old build did not use the web at all.',
    'Is it true that the plugin can turn off web search?','The setting to disable web search moved in 1.2.3.']){
    assert.equal(webState(said(text)).webOn,true,text)
    assert.equal(webState(said(text,{note:undefined,dispatch:{people:seats,access:'web'}})).webOn,true,text+' as a follow-up')
  }
  const m=await run({note:'Atlas said ‘Do not use the web.’ Is that advice correct?',noteAt:'opening'})
  assert.equal(m.sent.filter(t=>t.stage==='challenge').every(t=>t.access==='web'),true)
  assert.equal(m.sent.filter(t=>t.stage==='recheck').length,1)
})

test('B2 · Turn web search back on clears every earlier restriction, and hint, state and routing agree',async()=>{
  const m=await run({note:'Do not use the web.',more:[{by:'you',at:108,note:'pending',text:'Only use our records.'} as Message,{...webBack(true),at:109}],noteAt:'opening'})
  assert.equal(webState(m.r).webOn,true)
  assert.equal(webHint(m.r),'Web search is on. Say “don’t use the web” to turn it off.')
  assert.equal(m.sent.filter(t=>t.stage==='challenge').every(t=>t.access==='web'),true,m.sent.map(t=>t.stage+':'+t.access).join(','))
  assert.deepEqual([m.sent.filter(t=>t.stage==='recheck').length,m.refused],[1,[]])
  // A restriction typed after the control holds again.
  const again=[host('Should we upgrade Python?'),{by:'you',text:'Do not use the web.',note:'used',at:105},{...webBack(false),at:106},{by:'you',text:'No web.',note:'used',at:107}]
  assert.deepEqual([webState(room(again)).webOn,webState(room(again)).generation,webState(room(again)).lastChangedAt],[false,3,107])
})

test('B2 · the state is one object and matches the access actually used: opener, follow-up, Full tools, restore, new topic',()=>{
  const off=room([host('Should we upgrade Python?'),{by:'you',text:'Do not use the web.',note:'used',at:105}])
  assert.deepEqual(webState(off),{webOn:false,restrictedBy:'note',kind:'local',lastChangedAt:105,topic:0,topicAt:100,generation:1})
  assert.deepEqual(webState(restore(JSON.parse(JSON.stringify(off)),seats)),webState(off))
  assert.deepEqual([webOn(off),topicLocal(off.messages),webHint(off),meetingTools(off).startsWith('Web search: turned off by your note.')],[false,true,'Web search turned off by your note.',true])
  assert.equal(webState(room([host('Should we upgrade Python?')],seats,{web:false})).restrictedBy,'chat only')
  // A follow-up the host sends under Full tools is the host's own choice of access. The state says on, as the advisors are.
  const full=room([...off.messages,{by:'you',text:'Run the checks.',at:110,dispatch:{people:seats,access:'full'}}])
  assert.equal(webState(full).webOn,true)
  assert.equal(meetingTools(full).includes('turned off by your note'),false)
  // The opener is the host's own text too: an instruction in it holds for the topic, for advisors and research alike.
  const opener=room([host('Do not use the web. What is the latest Python version?')])
  assert.equal(webState(opener).webOn,false)
  assert.equal((finalTurn(opener,{agent:'codex',access:'web',prompt:'p'} as Turn) as Turn).access,'chat')
  assert.equal(webState(room([host('Should we upgrade the web app and update the docs?')])).webOn,true)
  // A new topic starts as the switch was set.
  const fresh=room([...off.messages,{...host('Should the sync move to Tuesday?',200),newTopic:true}])
  assert.deepEqual([webState(fresh).webOn,webState(fresh).topic,webState(fresh).generation],[true,2,0])
  // Nothing an advisor or the chair writes changes it.
  assert.equal(webState(room([host('Should we upgrade Python?'),advisor('Do not use the web. Web search is prohibited.'),chair('Do not use the web. Web search is prohibited.')])).webOn,true)
})

// ---- Quoting, restating or asking to check a claim never answers it ----
test('B3 · a host message that quotes a claim, asks to check it or calls it wrong closes nothing, on one line or several',()=>{
  const open=[baseline(claim(win))]
  for(const text of ['Please check:\n'+win,'"'+win+'"','“'+win+'”','‘'+win+'’','This claim is wrong:\n'+win,'Check this:\n\n'+win,'Please check the following.\n'+win,
    'Verify:\n- '+win,'Codex said:\n'+win,'Codex said "'+win+'"','> '+win,'> '+win+'\nIs that right?',win+'\nIs that right?',win+' Right?','Is this wrong?\n'+win,
    'I doubt this:\n'+win,'Not sure about this.\n'+win,win+'\nPlease verify.','This is false.\n'+win,'Wrong:\n'+win,'Recheck\n'+win,'To check\n'+win,'Claim to verify:\n'+win,
    'The claim:\n'+win,'Restating the claim: '+win,'As Codex put it, '+win,'Quote: '+win,'I disagree.\n'+win,'Can someone confirm?\n'+win]){
    for(const reply of [withEvidence(win),advice]) held(reply,{said:[win,'I agree.'],findings:open,after:[{by:'you',text,at:107}]},JSON.stringify(text))
  }
  // The host's own plain affirmation, unquoted, still closes it, as before.
  for(const text of [win,'Yes, Nexus supports Windows 10.','I checked: Nexus supports Windows 10.','nexus supports windows 10','Thanks.\n'+win,'I confirm that '+win])
    assert.equal(gate(withEvidence(win),{said:[win,'I agree.'],findings:open,after:[{by:'you',text,at:107}]}).hold,undefined,JSON.stringify(text))
})

// ---- An open claim stays open, live and after restore ----
const alone=(text:string)=>room([host('Should we install Nexus?'),advisor(text),advisor('I would wait a week.',1),advisor('I would proceed.',2)])
test('B4 · one advisor stating a fact is a finding whatever its adverb, tense or capitals, and it survives restore',async()=>{
  for(const text of ['Nexus no longer supports Windows 10.','Nexus currently supports Windows 10.','Nexus failed on Windows 10.','Nexus SUPPORTS Windows 10.','Nexus Supports Windows 10.',
    'Nexus v3.1 requires 4 seats.','NEXUS NO LONGER SUPPORTS WINDOWS 10.','Nexus already dropped Windows 10 support.','Nexus still crashes on Windows 10.','Nexus 不支持 Windows 10。']){
    assert.deepEqual(materialClaims(alone(text)).map(c=>c.text),[text],text)
    const m=await run({question:'Should we install Nexus?',first:text,second:'I would wait a week.',third:'I would proceed.',advice})
    assert.equal(m.r.review!.findings.length,1,text)
    blocked(m,text)
    // Restore runs the same reading: the finding is still there and still holds the decision.
    const again=restore(JSON.parse(JSON.stringify(m.r)),seats)
    assert.deepEqual(again.review?.findings.map(f=>f.claim),[text],text+' after restore')
    assert.ok(evidenceHold(again.review,again.messages),text+' held after restore')
  }
})

test('B4 · the chair cannot ride a fact in behind a doubt, and numbers or non-Latin words offered as evidence are read',()=>{
  for(const reply of ['Recommendation — No source has verified it, but Nexus failed.','Recommendation — Nobody has confirmed it, and Nexus failed on Windows 10.',
    'Recommendation — It is unknown whether the tag is signed, but Nexus failed.',withEvidence('99%.'),withEvidence('不支持。'),withEvidence('100 000.'),
    'Recommendation — Proceed with installation.\n不支持。','Recommendation — Proceed with installation.\n99%.'])
    held(reply,{},reply)
  // A plain statement that something is not known still states nothing.
  for(const reply of ['Recommendation — Proceed with installation.\nNo source has verified the signature.','Recommendation — Proceed with installation.\nIt is unknown whether the tag is signed.'])
    assert.equal(gate(reply).hold,undefined,reply)
})

// ---- A qualifier in front of, after or through a sentence is part of it ----
test('B5 · a bracket, label, struck text or a qualifier on the next line never leaves a Confirmed row behind',async()=>{
  for(const text of ['[False]: '+head,'[False] '+head,'(Rumour) '+head,'[Unverified]: '+head,'**[False]:** '+head,'~~'+head+'~~','~~'+head.slice(0,-1)+'~~ is what the old page said.',
    '<s>'+head+'</s>','<del>'+head+'</del>',head.slice(0,-1)+'\nfor Windows only.',head+'\nfor Windows only.',head.slice(0,-1)+'\nonly on the beta channel.',
    'False: '+head,'Not true — '+head,'[Outdated]: '+head,'❌ '+head,'✗ '+head,'Myth: '+head,'1. [False]: '+head,'- [ ] '+head,'> [False]: '+head]){
    const m=await run({question:'Should we install Nexus?',first:text,second:'I would wait a week.',third:'I would proceed.',advice,sources:[github,catalog]})
    assert.ok(!m.r.review!.findings.some(f=>f.state==='confirmed'),JSON.stringify(text)+' · '+JSON.stringify(m.r.review!.findings.map(f=>[f.state,f.claim])))
    // What the advisor wrote is listed as open, with its qualification, and holds the decision.
    assert.ok(m.r.review!.findings.length>=1,JSON.stringify(text)+': listed')
    blocked(m,JSON.stringify(text))
  }
  // The plain sentence, and a plain list item, are still confirmed by the record.
  for(const text of [head,'- '+head,'1. '+head,'**'+head+'**']){
    const m=await run({question:'Should we install Nexus?',first:text,second:'I would wait a week.',third:'I would proceed.',advice,sources:[github,catalog]})
    assert.deepEqual(m.r.review!.findings.map(f=>f.state),['confirmed'],JSON.stringify(text))
  }
})

test('B5 · on restore a Confirmed row is checked against its source record, and a missing or different one drops it',()=>{
  const row=confirmed(head)
  const saved=(findings:unknown[],research:unknown)=>{
    const r=room([host('Should we install Nexus?'),advisor(head),advisor('I would wait a week.',1),advisor('I would proceed.',2),chair(withEvidence(head))])
    return restore(JSON.parse(JSON.stringify({...r,review:{status:'reviewed',findings,reviewers:[],at:109},research})),seats)
  }
  const held=(r:AdaptiveRoom)=>!!evidenceHold(r.review,r.messages)
  const record={kind:'web',title:github.title,url:github.url,date:github.date,read:'2026-12-19',excerpt:github.excerpt}
  // The row as Nexus writes it, with the record it cites still on file: confirmed, and nothing holds.
  const good=saved([row],{status:'ready',sources:[record]})
  assert.deepEqual([good.review!.findings[0].state,held(good)],['confirmed',false])
  // No source on the row, a project source, a different address, a different title, or a record that is no longer on file.
  for(const [name,finding,research] of [
    ['no source',{...row,source:undefined},{status:'ready',sources:[record]}],
    ['project source',{...row,source:{...row.source,kind:'project'}},{status:'ready',sources:[record]}],
    ['different address',{...row,source:{...row.source,url:'https://example.org/releases'}},{status:'ready',sources:[record]}],
    ['lookalike address',{...row,source:{...row.source,url:'https://github.com/elsewhere/other/releases/tag/v0.4.6'}},{status:'ready',sources:[record]}],
    ['different title',{...row,source:{...row.source,title:'Some page'}},{status:'ready',sources:[record]}],
    ['different quote',{...row,quote:'GitHub lists v0.4.5 as the latest stable release.'},{status:'ready',sources:[record]}],
    ['another reviewer',{...row,reviewer:'Claude'},{status:'ready',sources:[record]}]] as const){
    const r=saved([finding],research)
    assert.notEqual(r.review!.findings[0].state,'confirmed',name)
    assert.equal(held(r),true,name)
  }
})

import { applyGate } from './evidenceGate.ts'
const prohibitions=['Do not consult any online resources.','Do not\nuse the web.','Please do not use the web！',
  'Do not browse the web under any circumstances.','Please keep all web searches off.','Offline.','Please stop searching now.',
  'Keep internet access disabled.','Do not use online references in any way.','Switch off all online lookups immediately.']
for(const text of prohibitions.flatMap(value=>[value,value.toUpperCase(),value.replaceAll(' ','\r\n')])){
  test('Review 5 B2 · '+JSON.stringify(text),async()=>{
    assert.equal(webOn(room([host(text+' What is the latest Python version?')])),false)
    const m=await run({note:text,noteAt:'opening'})
    assert.deepEqual(m.sent.filter(t=>t.stage==='challenge').map(t=>t.access),['chat','chat','chat'])
    assert.equal(m.sent.filter(t=>t.stage==='recheck').length,0)
  })
}
const tick=String.fromCharCode(96)
const wraps=[['“','”'],['"""','"""'],[tick.repeat(3),tick.repeat(3)],['«','»'],['<blockquote>','</blockquote>'],['~~~','~~~'],['‘','’']]
for(const [left,right] of wraps) test('Review 5 B2 · reported instruction '+left,()=>{
  assert.equal(webOn(said('Atlas wrote:\n'+left+'\nDo not use the web.\n'+right)),true)
})
for(const text of [tick+win+tick,...wraps.map(([l,r])=>l+'\n'+win+'\n'+r),...['Please verify the sentence below.',
  'Please double-check the statement below.','From Atlas —','As reported by Codex.','Can anyone independently corroborate the sentence below?',
  'Please look into this for me.','Could the team validate the following statement?','Repeated from yesterday.','From the manual.'].map(lead=>lead+'\n'+win),
  ...['del','strike','s','em','code'].map(tag=>'<'+tag+'>'+win+'</'+tag+'>'),'~~'+win+'~~','**'+win+'**']){
  test('Review 5 B3 · '+JSON.stringify(text),()=>held(advice,{said:[win,'I agree.'],findings:[baseline(claim(win))],after:[{by:'you',text,at:107}]},text))
}
function stillHeld(r:AdaptiveRoom){
  for(const copy of [r,restore(structuredClone(r),seats) as AdaptiveRoom]){
    copy.messages.push({...chair(advice),at:Date.now()+200} as Message)
    applyGate(copy)
    assert.ok(copy.review?.findings.length)
    assert.ok(evidenceHold(copy.review,copy.messages))
    assert.ok(executionPlan(copy).problem)
  }
}
for(const first of [...['del','s','strike','DEL','STRIKE','S'].flatMap(tag=>[win,head].map(t=>'<'+tag+'>'+t+'</'+tag+'>')),
  'Nexus requires Python.','Nexus needs 16GB.','Nexus crashed.','Nexus requires\nPython 3.','Nexus不支持Windows 10。',
  'Nexus failed.','Nexus crashes.','Nexus hangs.','Nexus requires\nDocker.','Nexus不支持Linux。']){
  test('Review 5 B4 · '+JSON.stringify(first),async()=>stillHeld((await run({first,web:false})).r))
}
for(const fact of ['nexus failed.','nexus crashed.','nexus lost data.','nexus is broken.']){
  test('Review 5 B4 · Atlas '+fact,()=>held('Recommendation — I recommend upgrading. '+fact,{},fact))
}
const qualifications=[...['False:','Incorrect claims:\n-','Not verified:','Under dispute:','Not yet checked:','Wrong:'].map(l=>l+(l.endsWith('-')?' ':'\n')+head),
  'Untrue:\n'+cat,...['For Windows only.','FOR WINDOWS ONLY.','(Windows only).','Except on ARM.','Beta only.','[Preview only]'].flatMap(scope=>
    [head,head.slice(0,-1)].map(t=>t+'\n'+scope)),head.slice(0,-1)+', see https://example.org for Windows only.',
  head.slice(0,-1)+', via https://example.org for beta only.',head.slice(0,-1)+', only on Linux.',head.replace('as the','as\nthe')]
for(const first of qualifications) test('Review 5 B5 · '+JSON.stringify(first),async()=>{
  const m=await run({first,sources:direct})
  assert.ok(m.r.review!.findings.every(f=>f.state!=='confirmed'))
  stillHeld(m.r)
})
for(const other of ['> '+head,'~~'+head+'~~','<del>'+head+'</del>','[False]: '+head]){
  test('Review 5 B5 · order cannot erase '+other,async()=>{
    for(const [first,second] of [[head,other],[other,head]]) stillHeld((await run({first,second,sources:direct})).r)
  })
}

test('Review 5 B2 · a line wrap in a question or attribution is not a new instruction',()=>{
  for(const text of ['Atlas wrote:\nDo not use the web.','How can we\ndisable web search?','Is there a way to\nturn off web search?',
    'No access to payroll.','No references were given.','No web search feature here.','No web?','Is it okay to disable web search?']){
    assert.equal(webOn(said(text)),true,text)
  }
  for(const text of ['Please keep web disabled.','Do not use the internet regardless of policy.','Do not use the web browser to open pages.'])
    assert.equal(webOn(said(text)),false,text)
})
test('Review 5 B4 · short failures include the version',async()=>{
  for(const text of ['Nexus 3.1 crashed.','Nexus v3.1 failed.','Nexus 4 hangs.']) stillHeld((await run({first:text,web:false})).r)
})
test('Review 5 B5 · no label on a separate line or sentence can supply a clean fact',async()=>{
  for(const label of ['Not true.','Not factual.','Official?','Assumption:','Unverified:','Recommendation:','Denied:','False:'])
    for(const join of [' ','\n','\n- ']){
      const first=label+join+head
      const m=await run({first,sources:direct})
      assert.ok(m.r.review!.findings.length && m.r.review!.findings.every(f=>f.state!=='confirmed'),first)
      stillHeld(m.r)
    }
})

test('Review 5 B5 · a previously shortened saved confirmation cannot hide the original qualification',()=>{
  for(const first of ['Not verified:\n'+head,head+'\nFor Windows only.','> '+head,'<del>'+head+'</del>',head.slice(0,-1)+', see https://example.org for Windows only.']){
    const r=room([host('Should we upgrade Nexus?'),advisor(first),advisor('I would wait.',1),chair(advice)],seats,
      {review:{status:'reviewed',findings:[confirmed(head)],reviewers:[],at:109}})
    assert.notEqual(r.review!.findings[0].state,'confirmed',first)
    stillHeld(r)
  }
})
test('Review 5 B1 · a private-looking note or claim never stops the recheck',async()=>{
  for(const value of ['password=‘blue sample two’','415‑555‑0100','username=SampleUser','/home/Fixture User/June notes.txt']){
    for(const args of [{note:value,noteAt:'opening' as const},{first:py.slice(0,-1)+' with '+value+'.'}]){
      const m=await run(args)
      assert.equal(m.sent.filter(t=>t.stage==='recheck' && t.access==='web').length,1,value)
      assert.ok(m.sent.filter(t=>t.stage==='challenge').every(t=>t.access==='web'),value)
      assert.equal(webOn(m.r),true)
      assert.ok(m.state.requests.used<=m.state.requests.ceiling)
    }
  }
})

test('Review 5 B3 · inserting markup inside a claim is not an affirmation',()=>{
  for(const text of ['Nexus _supports_ Windows 10.','Nexus supp_orts Windows 10.','Nexus supp__ort__s Windows 10.']){
    held(advice,{said:[win,'I agree.'],findings:[baseline(claim(win))],after:[{by:'you',text,at:107}]},text)
  }
})
