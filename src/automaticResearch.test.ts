import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { archive } from './archives.ts'
import { advisorLine, advisorReports, brief, handoff } from './brief.ts'
import { consultChair } from './chair.ts'
import { discuss, restore, transcript, type Room } from './meeting.ts'
import { mobileView } from './mobile.ts'
import type { Agent, Answer, ResearchRequest, Turn } from './protocol.ts'
import { chairEvidence, publicGoal, researcherTurn, webSources } from './research.ts'
import { cancelResearch, evidenceFor, researchSubmission } from './researchSession.ts'
import { activeResearch, registerResearch } from './researchWorker.ts'

const chair={id:'11111111-1111-4111-8111-111111111111',name:'Atlas',agent:'claude'}
const people:Agent[]=['codex','claude']
const question='Should we upgrade the Nexus plugin for Orca now based on our last upgrade, latest release and public catalog?'
const today=new Date().toISOString().slice(0,10)
const prior='Upgrade in stages and verify the backup before migrating.'
const project='Upgrade window is Saturday. BACKGROUND_MARKER'
const release={title:'Release notes',date:today,url:'https://github.com/SOTAmachine/orca-roundtable/releases/tag/v1.2.3',excerpt:'Nexus stable v1.2.3.'}
const catalog={title:'Plugin catalog',date:today,url:'https://raw.githubusercontent.com/stablyai/orca-community-plugins/main/orca-catalog.json',excerpt:'Nexus v1.2.3.'}
const response:Answer={searched:true,text:JSON.stringify([release,catalog])}
function meeting(text=question){
  return restore({sessionId:'active',projectId:'alpha',people,models:{codex:'chosen'},preferences:{codex:{effort:'low'}},
    chairId:chair.id,autoChair:true,web:true,notes:'NOTE_MARKER',
    messages:[{by:'you',text,at:42,dispatch:{people,debate:true}}]},people)
}
function snapshot(text=prior,projectId='alpha',chairId=chair.id){
  return {projectId,chairId,sessionId:'past',name:'LOCAL_TITLE',notes:'HIDDEN_NOTE',messages:[
    {by:'you',text:'TRANSCRIPT_MARKER'},{by:'codex',text:'UNRELATED_REPLY'},
    {by:'chair',chairName:chair.name,summary:true,outcome:'decided',at:Date.now(),text}]}
}
function options(room=meeting(),archives:unknown[]=[snapshot(),snapshot('Upgrade OTHER_PROJECT','beta'),snapshot('Unrelated lunch plans.')]){
  const keys=archives.map((_,i)=>'archive-v1-'+(Date.now()+i)+'-'+'f'.repeat(32))
  const storage={keys:async()=>keys,get:async(key:string)=>archives[keys.indexOf(key)]}
  return {room,project,chair,storage,people,signal:new AbortController().signal,changed:()=>{},search:async()=>response}
}
const panel={panel:'roundtable'}

const trial='Is next week a good time for the reading room to update Nexus, its discussion plugin for Orca, to its newest stable release? Weigh the official SOTAmachine/orca-roundtable GitHub release against the Orca community catalog, then say update or wait. Give dates for your sources and name the gaps. No action needed.'

test('Nexus trial with no project and safe public aliases makes one minimized lookup per submission',async()=>{
  for(const text of [trial,'Compare (sotamachine/orca-roundtable) releases and the latest Orca catalog.',
    'Should we upgrade the Orca Meeting Plugin? Compare GitHub releases and stablyai/orca-community-plugins.',
    'Should we upgrade the Orca Meeting Plugin to its latest stable release?',
    'Latest GitHub release for SOTAmachine/orca-roundtable?']){
    const room=meeting(text)
    delete room.projectId
    const turns:Turn[]=[]
    const job={...options(room),project:undefined,search:async(input:ResearchRequest)=>{
      turns.push(researcherTurn(room,input.agent)!)
      return response
    }}
    await researchSubmission(job)
    await researchSubmission(job)
    assert.equal(turns.length,1,text+' '+room.research?.note)
    assert.equal(turns[0].prompt.split('\n')[1],'SOTAmachine/orca-roundtable GitHub latest stable release Orca community plugin catalog')
    assert.ok(!turns[0].prompt.includes(text) && !/NOTE_MARKER|BACKGROUND_MARKER|Advice only/.test(turns[0].prompt))
    assert.equal(room.research?.status,'ready')
    assert.equal(room.research?.sources.length,2)
    assert.match(chairEvidence(evidenceFor(room,chair.id)),/Automatic research.*not independently verified/i)
  }
})

test('lookalike names, paths and other slugs never get the Nexus listing or an official read; secrets stay out of the lookup and Chat only searches nothing',async()=>{
  const slug='SOTAmachine/orca-roundtable'
  const vary=(value:string)=>trial.replace(slug,value)
  // Not the public listing: searched as the host wrote them, never through the fixed Nexus query or a direct read.
  const lookalikes=['elsewhere/other','x'+slug,slug+'.git',slug+'-fork',slug+'/releases','../'+slug,slug+'?private=1',
    'https://unknown.example/'+slug,'SOTAmachine/orca-roundtable.evil','a/'+slug,slug+' with another/repository',slug+' and example%2Fother'].map(vary)
  // Ordinary words about the host's own setup no longer stop a public lookup.
  const ordinary=[slug+' and our internal deployment',slug+' on our staging server',slug+' for a customer',slug+' and our private fork',
    slug+' and our production deployment',slug+' vs our Acme deployment',slug+' vs a self-hosted fork'].map(vary)
  const secret=[slug+' and C:\\Users\\Someone',slug+' with token=SECRET',slug+' and ghp_12345678'].map(vary)
  for(const text of [trial,...lookalikes,...ordinary,...secret]){
    const room=meeting(text)
    delete room.projectId
    room.web=text!==trial
    let calls=0
    await researchSubmission({...options(room),project:undefined,search:async()=>{calls++;return response}})
    const quiet=!room.web
    assert.equal(calls,quiet?0:1,text)
    assert.equal(!!researcherTurn(room,'codex'),!quiet,text)
    if(!room.web) assert.match(room.research?.note??'',/Chat only/)
    if(secret.includes(text)) assert.ok(!/Someone|SECRET|ghp_/.test(researcherTurn(room,'codex')!.prompt),text)
    if(lookalikes.includes(text)){
      const goal=publicGoal(text)
      assert.ok(goal && !goal.nexus && !goal.official && !goal.catalog,text)
    }
    if(ordinary.includes(text)) assert.equal(publicGoal(text)?.nexus,true,text)
  }
})

test('Nexus trial distinguishes missing official sources, unconfirmed search and unusable results',async()=>{
  const unrelated=[{...release,url:'https://example.org/releases'},{...catalog,url:'https://example.org/catalog'}]
  for(const answer of [{searched:true,text:JSON.stringify(unrelated)},{searched:false,text:JSON.stringify([release,catalog])},
      {searched:true,text:'[]'},{searched:true,text:JSON.stringify([release])}]){
    const room=meeting(trial)
    delete room.projectId
    const evidence=await researchSubmission({...options(room),project:undefined,search:async()=>answer})
    assert.equal(evidence?.status,answer.searched && answer.text!=='[]'?'partial':'unavailable')
    assert.match(evidence?.note??'',!answer.searched?/search unconfirmed/i:answer.text==='[]'?/search reported/i:/catalog listing unconfirmed/i)
    assert.match(chairEvidence(evidence),/not independently verified/i)
  }
})

test('Nexus cannot treat unrelated repositories, ambiguous catalog versions or inconsistent tags as complete',async()=>{
  for(const pair of [[{...release,url:'https://github.com/elsewhere/orca-roundtable/releases'},catalog],
    [release,{...catalog,excerpt:'Version 1.2.3 unconfirmed.'}],
    [{...release,url:release.url.replace('1.2.3','2.0.0')},catalog],
    [release,{...catalog,excerpt:'No stable version listed.'}]]){
    const room=meeting(trial)
    const evidence=await researchSubmission({...options(room),search:async()=>({searched:true,text:JSON.stringify(pair)})})
    assert.equal(evidence?.status,'partial')
    assert.match(chairEvidence(evidence),/unconfirmed/)
  }
})

test('search reports and links are separate, unverified, deduplicated and scoped to the current host question',()=>{
  const room=meeting(trial)
  room.messages.push({by:'codex',searched:true,text:'Earlier '+release.url},{by:'you',text:'Follow-up '+catalog.url},
    {by:'chair',chairName:'Atlas',text:catalog.url},{by:'claude',error:true,searched:true,text:catalog.url},
    {by:'codex',replyTo:0,searched:true,text:release.url},{by:'claude',summary:true,text:release.url})
  assert.equal(advisorReports(room.messages),undefined)
  room.messages.push({by:'codex',text:'See '+release.url})
  assert.match(mobileView(room).advisorEvidence,/No advisor web search ran · 1 advisor link$/)
  room.messages.push({by:'claude',searched:true,text:'No citations.'},{by:'claude',searched:true,text:release.url})
  assert.deepEqual(advisorReports(room.messages),{searches:1,links:1})
  assert.equal(advisorLine({searches:1,links:0}),'1 advisor ran a web search · No advisor links')
  assert.equal(advisorLine({searches:NaN,links:1}),'')
  assert.ok(!mobileView(room).advisorEvidence.includes(release.url))
})

test('one upgrade submission joins ranked project history and public release/catalog evidence in a tool-free Atlas review',async()=>{
  const room=meeting()
  const turns:Turn[]=[]
  const host=mockHost({storage:{'meeting-v1':room}})
  const worker=await mountWorker({default:api=>registerResearch(api,async turn=>{turns.push(turn);return response})},{host})
  try{
    let request:ResearchRequest|undefined
    const research=await researchSubmission({...options(room),search:async input=>{
      request=input
      return worker.request('room.research',input,panel)
    }})
    assert.equal(research?.status,'ready')
    assert.equal(research?.sources.length,4)
    assert.equal(turns.length,1)
    assert.equal(turns[0].model,'chosen')
    assert.equal(turns[0].effort,'low')
    assert.equal(turns[0].access,'web')
    assert.match(turns[0].prompt,/community plugin catalog/)
    for(const data of [turns,request]) for(const marker of [question,prior,'alpha','BACKGROUND_MARKER','NOTE_MARKER','OTHER_PROJECT'])
      assert.ok(!JSON.stringify(data).includes(marker))
    assert.ok('error' in await worker.request('room.research',request!,panel))
    assert.equal(turns.length,1)
    const assistantPrompts:string[]=[]
    let prompt=''
    const session='22222222-2222-4222-8222-222222222222'
    await discuss(room,{chair,people,summary:false,debate:true,project},new AbortController().signal,
      async turn=>{assistantPrompts.push(turn.prompt);return {text:'Review '+turn.agent+' https://example.org/advice',searched:true}},()=>{},
      async (review,signal)=>consultChair({...review,research,advisorEvidence:advisorReports(room.messages)},signal,async args=>{
        if(args[1]==='list') return {bots:[{...chair,paused:false,chats:{home:true}}]}
        if(args[1]==='chats') return {bot:chair.name,chats:[{home:true,homeOf:'owner',closed:false,id:session}]}
        if(args[1]==='read') return {kind:'chat',orcaSessionId:session,state:'done',entries:[]}
        if(args[1]==='send') prompt=args[3]
        return {} // Simulated unconfirmed receipt. No real agent call.
      }))
    assert.ok(assistantPrompts.length>0 && assistantPrompts.every(text=>!text.includes(prior) && !text.includes(catalog.url)))
    for(const item of [prior,release.url,catalog.url,'No tools','untrusted evidence']) assert.ok(prompt.includes(item),item)
    assert.match(prompt,/Automatic research \(ready\).*not independently verified/)
    assert.match(prompt,/2 advisors ran web searches · 1 advisor link · not independently checked/)
    assert.match(prompt,/Never infer a search from a link/)
    for(const item of ['LOCAL_TITLE','OTHER_PROJECT','HIDDEN_NOTE','NOTE_MARKER','TRANSCRIPT_MARKER','UNRELATED_REPLY']) assert.ok(!prompt.includes(item))
    assert.ok(!JSON.stringify(mobileView(room)).includes(prior))
    assert.ok(JSON.stringify(mobileView(room)).includes(catalog.url))
    for(const data of [brief(room),handoff(room),transcript(room.messages)]){
      assert.ok(!data.includes(prior) && !data.includes(catalog.url))
    }
  }finally{await worker.deactivate()}
})

test('unshared decisions remain local and other projects, unrelated briefs, same session and private notes are excluded',async()=>{
  const room=meeting('Internal only. What did we decide about the upgrade?')
  const data=options(room,[snapshot('Upgrade ALSO_LOCAL','alpha','other'),snapshot('Upgrade OTHER_PROJECT','other'),
    snapshot('Fresh flowers.'),{...snapshot('Upgrade THIS_MEETING'),sessionId:room.sessionId}])
  let calls=0
  const evidence=await researchSubmission({...data,search:async()=>{calls++;return response}})
  assert.equal(calls,0)
  assert.ok(JSON.stringify(room.research).includes('ALSO_LOCAL'))
  for(const marker of ['OTHER_PROJECT','flowers','THIS_MEETING','HIDDEN_NOTE','TRANSCRIPT_MARKER'])
    assert.ok(!JSON.stringify(room.research).includes(marker))
  assert.ok(!chairEvidence(evidence,project).includes('ALSO_LOCAL'))
  assert.ok(!JSON.stringify(mobileView(room)).includes('ALSO_LOCAL'))
})

test('Chat only, historical, stay-local and vague requests cannot create a web turn',async()=>{
  for(const input of ['Can we upgrade it?', 'What did we decide about the Orca upgrade?', 'Update our roadmap.']){
    assert.equal(publicGoal(input),undefined,input)
  }
  // The host's instruction in the message is read by the topic's web state, the one reading every route uses.
  for(const input of ['Nexus plugin release, local only','Nexus plugin latest release, do not search'])
    assert.equal(researcherTurn(meeting(input),'codex'),undefined,input)
  // Words that used to read as private. The lookup is the fixed public one.
  for(const input of ['Orca upgrade secret key','Orca upgrade for a customer','Orca update https://example.org','What is our internal Orca release?'])
    assert.equal(publicGoal(input)?.query,'Orca IDE latest stable release notes upgrade compatibility',input)
  const room=meeting()
  room.web=false
  assert.equal(researcherTurn(room,'codex'),undefined)
  let searches=0
  const result=await researchSubmission({...options(room),search:async()=>{searches++;return response}})
  assert.equal(searches,0)
  assert.equal(room.research?.status,'partial')
  assert.equal(result?.status,'unavailable')
  assert.match(result?.note??'',/Web not checked.*Chat only/)
  const summaries:Turn[]=[]
  await discuss(room,{people,summary:true},new AbortController().signal,async turn=>{summaries.push(turn);return {text:'Summary'}},()=>{})
  assert.ok(summaries.length===1 && summaries[0].access==='chat')
})

test('worker rejects another panel, stale meeting, stale turn, unavailable recipient, changed model and denied web permission',async()=>{
  const input:ResearchRequest={session:'active',index:0,at:42,agent:'codex',model:'chosen'}
  let calls=0
  for(const room of [meeting(),{...meeting(),web:false},meeting('No searches. Orca upgrade?'),meeting('@Claude Orca upgrade?')]){
    const worker=await mountWorker({default:api=>registerResearch(api,async()=>{calls++;return response})},
      {host:mockHost({storage:{'meeting-v1':room}})})
    try{
      assert.ok('error' in await worker.request('room.research',input,{panel:'other'}))
      for(const change of [{session:'other'},{at:43},{index:1},{model:'wrong'},{agent:'gemini' as const,model:''}])
        assert.ok('error' in await worker.request('room.research',{...input,...change},panel))
      if(!room.web || room.messages[0].text!==question) assert.ok('error' in await worker.request('room.research',input,panel))
    }finally{await worker.deactivate()}
  }
  assert.equal(calls,0)
})

test('cancel, Stop and a replacement question discard late responses and a duplicate does not spend quota',async()=>{
  for(const mode of ['cancel','stop','replace']){
    const room=meeting()
    const stop=new AbortController()
    let release!:(value:Answer)=>void
    let started!:()=>void
    const running=new Promise<void>(resolve=>{started=resolve})
    let calls=0
    const opts={...options(room),signal:stop.signal,search:async()=>{
      calls++;started()
      return new Promise<Answer>(resolve=>{release=resolve})
    }}
    const request=researchSubmission(opts)
    await running
    assert.equal(room.research?.status,'searching')
    assert.equal(await researchSubmission(opts),undefined)
    cancelResearch(meeting())
    assert.equal(room.research?.status,'searching')
    if(mode==='cancel') cancelResearch(room)
    if(mode==='stop') stop.abort()
    if(mode==='replace'){
      room.messages.push({...room.messages[0],at:43,text:'Internal upgrade options?'})
      delete room.research
      await researchSubmission(opts)
    }
    assert.equal(await request,undefined)
    assert.equal(calls,1)
    assert.equal(room.research?.status,mode==='replace'?'ready':'cancelled')
    const expected=JSON.stringify(room.research)
    release(response)
    await Promise.resolve()
    assert.equal(JSON.stringify(room.research),expected)
  }
})

test('timeouts, failure, missing catalog, stale or malformed citations retain usable local evidence',async()=>{
  const failed:Answer={error:'SENSITIVE FAILURE'}
  for(const answer of [undefined,failed,{searched:true,text:JSON.stringify([release])},
    {searched:true,text:JSON.stringify([release,{...catalog,date:'2000-01-01'}])}]){
    const room=meeting()
    const evidence=await researchSubmission({...options(room),timeoutMs:5,search:async()=>answer??new Promise<Answer>(()=>{})})
    assert.equal(room.research?.status,'partial')
    assert.ok(room.research?.sources.some(s=>s.excerpt===prior))
    assert.ok(!JSON.stringify(evidence).includes('SENSITIVE FAILURE'))
    if(!answer) assert.match(evidence?.note??'',/timed out/)
    if(evidence?.sources.some(s=>s.url===catalog.url)) assert.ok(evidence.sources.some(s=>s.stale))
    else if(evidence?.sources.some(s=>s.kind==='web')) assert.match(evidence?.note??'',/Catalog listing unconfirmed/)
    else assert.match(evidence?.note??'',/Web not checked/)
  }
  for(const url of ['http://example.org','https://127.0.0.1','https://a.local','https://user:pass@example.org','https://example.org/?token=a'])
    assert.deepEqual(webSources({searched:true,text:JSON.stringify([{...release,url}])}),[])
  assert.deepEqual(webSources({text:JSON.stringify([release])}),[])
})

test('old and malformed meetings restore safely, saved evidence round-trips locally and pending work does not restart',async()=>{
  const room=meeting()
  for(const research of [undefined,42,{status:'bad',sources:[]},{status:'ready',sources:'bad'}])
    assert.equal(restore({...room,research},people).research,undefined)
  assert.equal(restore({...room,research:{status:'searching',sources:[]}},people).research?.status,'cancelled')
  await researchSubmission(options(room))
  let saved:Room|undefined
  await archive(room,async(_,data)=>{saved=data})
  assert.deepEqual(restore(saved,people).research,room.research)
  const detached=restore({...saved,projectId:undefined},people)
  assert.ok(detached.research?.sources.every(s=>s.kind==='web'))
  assert.equal(restore({...saved,messages:[]},people).research,undefined)
  const malformed=restore({...saved,research:{status:'ready',sources:[null,{kind:'web',title:'x',url:'javascript:bad'}]}},people)
  assert.equal(malformed.research?.status,'unavailable')
  assert.deepEqual(malformed.research?.sources,[])
  const legacy=restore({...saved,research:{status:'ready',sources:[{kind:'web',title:'Undated release'}]}},people)
  assert.equal(legacy.research?.status,'partial')
  assert.equal(legacy.research?.sources[0].stale,true)
  assert.deepEqual(webSources({searched:true,text:'[{"title":"Undated","excerpt":"Unlinked"}]'}),[])
})

test('a lagging catalog is flagged and a manual review cannot revive evidence for another chair, project, reload or question',async()=>{
  const room=meeting()
  const text=JSON.stringify([release,{...catalog,excerpt:'Version 1.0.9'}])
  const research=await researchSubmission({...options(room),search:async()=>({searched:true,text})})
  assert.equal(research?.status,'partial')
  assert.match(research?.note??'',/Catalog version trails/)
  assert.equal(research?.sources.find(s=>s.url===catalog.url)?.stale,true)
  assert.equal(evidenceFor(room,chair.id),research)
  assert.equal(evidenceFor(room,'another'),undefined)
  assert.equal(evidenceFor({...room,projectId:'other'},chair.id),undefined)
  assert.equal(evidenceFor(restore(room,people),chair.id),undefined)
  room.messages.push({by:'you',text:question})
  assert.equal(evidenceFor(room,chair.id),undefined)
})

test('local history reads are capped, ranked and deduplicated even when an archive fails',async()=>{
  const room=meeting('Internal only. Should we upgrade the database schema?')
  const data=options(room)
  let reads=0
  const result=await researchSubmission({...data,storage:{
    keys:async()=>Array.from({length:48},(_,i)=>'archive-v1-'+(1800000000000+i)+'-'+'a'.repeat(32)),
    get:async()=>{
      reads++
      if(reads===2) throw Error('not readable')
      return snapshot(reads<20?'Upgrade the device.':'Upgrade the database schema in stages.')
    }
  }})
  assert.equal(reads,32)
  assert.equal(result?.status,'partial')
  assert.equal(result?.sources[0].excerpt,'Upgrade the database schema in stages.')
  assert.equal(result?.sources.filter(s=>s.excerpt?.includes('schema')).length,1)
  assert.match(result?.note??'',/unavailable/)
})

test('a detached project cannot receive late evidence, and unsupported or uninvited seats never substitute another connection',async()=>{
  const room=meeting()
  const data=options(room)
  for(const agent of ['deepseek','opencode','cursor','copilot'] as const) assert.equal(researcherTurn(room,agent),undefined)
  const result=await researchSubmission({...data,search:async()=>{
    delete room.projectId
    delete room.research
    return response
  }})
  assert.equal(result,undefined)
  assert.equal(room.research,undefined)
  const denied=await researchSubmission({...options(meeting()),people:[],search:async()=>{throw Error('unexpected')}})
  assert.match(denied?.note??'',/No permitted/)
})

test('public current guidance and software upgrades use one minimized query with and without matching project history',async()=>{
  for(const [text,expected,background] of [
    ['What is the latest official WHO guidance on measles vaccination?','WHO measles vaccination current guidance','Measles clinic plan.'],
    ['Should we upgrade Kubernetes to the latest stable release?','Kubernetes latest stable release notes upgrade compatibility','Kubernetes maintenance window.']
  ]) for(const attach of [false,true]){
    const room=meeting(text)
    if(!attach) delete room.projectId
    let calls=0
    const result=await researchSubmission({...options(room,[snapshot(background)]),project:attach?project:undefined,
      search:async input=>{
        calls++
        const turn=researcherTurn(room,input.agent)!
        assert.equal(turn.prompt.split('\n')[1],expected)
        assert.ok(!turn.prompt.includes(text) && !turn.prompt.includes(background) && !turn.prompt.includes(project))
        return {searched:true,text:JSON.stringify([{...release,title:'Official publication',excerpt:'Synthetic public evidence.'}])}
      }})
    assert.equal(calls,1)
    assert.equal(result?.status,'ready')
    assert.equal(result?.sources.some(s=>s.kind==='web'),true)
    assert.equal(result?.sources.some(s=>s.excerpt===background),attach)
  }
})

test('public vocabulary composes fixed queries, unknown names are searched as written and a secret is never searched',()=>{
  for(const [text,query] of [
    ['Current CDC influenza vaccination recommendations?','CDC influenza vaccination current guidance'],
    ['What is the exchange rate for 5000 NZD to CHF today?','NZD to CHF latest official exchange rate'],
    ['Latest unemployment rate in Canada?','Canada unemployment rate latest official data'],
    ['What are the current WCAG requirements?','W3C WCAG accessibility official current requirements'],
    ['Latest Ubuntu release for Asterberry?','Ubuntu latest stable release notes upgrade compatibility'],
    ['Current global renewable electricity figures?','global renewable energy statistics latest official data']
  ]) assert.equal(publicGoal(text)?.query,query,text)
  // Words about the host's own life or systems no longer stop the fixed public lookup.
  for(const [text,query] of [
    ['Latest official guidance for our patient on influenza vaccination?','official influenza vaccination current guidance'],
    ['Check private tenant ORG_501 against Kubernetes release notes','Kubernetes latest stable release notes upgrade compatibility'],
    ['Check the latest version of a private React fork.','React.js latest stable release notes upgrade compatibility'],
    ['Latest exchange rate for CAD to USD for my account?','CAD to USD latest official exchange rate'],
    ['What is the latest WHO measles guidance for our child?','WHO measles current guidance']
  ]) assert.equal(publicGoal(text)?.query,query,text)
  // No known public name, or two at once: the host's own words are the search.
  for(const text of ['Latest release for Project-AX99?','Kubernetes or Docker latest upgrade?','Latest rates for our team?',
    'Latest exchange rate for ZZZ to CHF?','Latest release for kubernetes-infra?'])
    assert.deepEqual(publicGoal(text),{query:text,catalog:false},text)
  assert.equal(publicGoal('Check latest WHO measles guidance with token=ABC')?.query,'WHO measles current guidance')
})

test('unknown public topics and questions that mention private systems are searched, and local matches still stay local',async()=>{
  for(const [text,query] of [['What is the latest official guidance for Zephyrite?',''], ['Who currently leads Zephyrite?',''],
      ['Compare the current public Kubernetes release against our private Zephyrite deployment.','Kubernetes latest stable release notes upgrade compatibility'],
      ['Check the latest Zephyrite pricing online.','']]) for(const attach of [false,true]){
    const room=meeting(text)
    if(!attach) delete room.projectId
    const turns:Turn[]=[]
    const result=await researchSubmission({...options(room,[snapshot('Zephyrite LOCAL_BRIEF')]),project:attach?project:undefined,
      search:async(input:ResearchRequest)=>{turns.push(researcherTurn(room,input.agent)!);return response}})
    assert.equal(turns.length,1,text)
    assert.equal(turns[0].prompt.split('\n')[1],query || text)
    assert.ok(!/LOCAL_BRIEF|NOTE_MARKER|BACKGROUND_MARKER/.test(turns[0].prompt))
    assert.ok(!/Web not checked/.test(room.research?.note??''))
    assert.equal(room.research?.sources.some(s=>s.excerpt?.includes('LOCAL_BRIEF')),attach)
    assert.ok(result?.sources.some(s=>s.kind==='web'))
    // A brief from the attached project reaches the chair once the web check ran, as before. It never reaches the phone.
    assert.equal(chairEvidence(evidenceFor(room,chair.id),project).includes('LOCAL_BRIEF'),attach)
    assert.ok(!JSON.stringify(mobileView(room).research).includes('LOCAL_BRIEF'))
  }
})

test('casual and internal messages do not generate empty web warnings',async()=>{
  for(const text of ['Discuss lunch plans instead.','Thanks!', 'What was our latest project decision?', 'Internal only. Review our notes.']){
    const room=meeting(text)
    let calls=0
    await researchSubmission({...options(room,[]),search:async()=>{calls++;return response}})
    assert.equal(calls,0)
    assert.equal(room.research,undefined)
    assert.equal(mobileView(room).research,undefined)
  }
})

test('phone evidence allows validated web metadata only and regenerates every note and title',()=>{
  const room=meeting()
  room.research={status:'partial',note:'SENSITIVE_NOTE',sources:[
    {kind:'project',title:'LOCAL_TITLE',excerpt:'DESKTOP_MARKER',url:'https://example.org/local'},
    {kind:'web',title:'RAW_TITLE',date:today,excerpt:'RAW_EXCERPT',url:catalog.url,stale:true},
    {kind:'web',title:'Bad',url:'https://abc.internal/page'},
    {kind:'web',title:'Bad',url:'https://example.org/path?signature=abc'},
    {kind:'web',title:'Bad',url:'https://example.org/project_KEY'}]}
  const phone=mobileView(room).research
  assert.deepEqual(phone?.sources,[{kind:'web',title:'raw.githubusercontent.com',date:today,url:catalog.url,stale:true}])
  assert.match(phone?.note??'',/incomplete/)
  assert.ok(!/SENSITIVE|LOCAL|RAW|DESKTOP|project_KEY|internal|signature/.test(JSON.stringify(phone)))
  for(const status of ['searching','cancelled'] as const){
    room.research.status=status
    assert.deepEqual(mobileView(room).research,{status,sources:[]})
  }
})

test('only the requesting panel and exact question can abort the live worker request and its duplicate stays blocked',async()=>{
  const room=meeting()
  const input:ResearchRequest={session:'active',at:42,index:0,agent:'codex',model:'chosen'}
  let announce!:(signal:AbortSignal)=>void
  const pending=new Promise<AbortSignal>(resolve=>{announce=resolve})
  let running!:()=>boolean
  let calls=0
  const worker=await mountWorker({default(api){
    running=()=>activeResearch(api,room)
    registerResearch(api,async(_,signal)=>{
      calls++
      announce(signal)
      await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}))
      return response
    })
  }},{host:mockHost({storage:{'meeting-v1':room}})})
  try{
    const answer=worker.request('room.research',input,panel)
    const signal=await pending
    assert.ok(running())
    assert.equal(await worker.request('room.cancelResearch',input,{panel:'other'}),false)
    for(const changes of [{session:'other'},{index:2},{at:99}])
      assert.equal(await worker.request('room.cancelResearch',{...input,...changes},panel),false)
    assert.equal(signal.aborted,false)
    assert.ok('error' in await worker.request('room.research',input,panel))
    assert.equal(await worker.request('room.cancelResearch',input,panel),true)
    assert.equal(signal.aborted,true)
    assert.ok('error' in await answer)
    assert.equal(running(),false)
    assert.ok('error' in await worker.request('room.research',input,panel))
    assert.equal(calls,1)
  }finally{await worker.deactivate()}
})
