import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { parseOutput } from './providers.ts'
import { readNexusComparison } from './nexusMetadata.ts'
import { restore, type Room } from './meeting.ts'
import { mobileView } from './mobile.ts'
import { chairEvidence, collectCitations, publicGoal } from './research.ts'
import { evidenceLine } from './atlasView.ts'
import { registerResearch } from './researchWorker.ts'
import { researchSubmission } from './researchSession.ts'
import type { Agent, Answer, ResearchRequest, Turn } from './protocol.ts'

const prompt='Is next week a good time for the reading room to update Nexus, its discussion plugin for Orca, to its newest stable release? Weigh the official SOTAmachine/orca-roundtable GitHub release against the Orca community catalog, then say update or wait. Give dates for your sources and name the gaps. No action needed.'
const people:Agent[]=['codex','claude']
const today=new Date().toISOString().slice(0,10)
const release={title:'Release notes',url:'https://github.com/SOTAmachine/orca-roundtable/releases/tag/v1.2.3',date:today,excerpt:'Stable version 1.2.3.'}
const catalog={title:'Catalog',url:'https://raw.githubusercontent.com/stablyai/orca-community-plugins/main/orca-catalog.json',date:today,excerpt:'Lists version 1.2.3.'}
const panel={panel:'roundtable'}
const data=(text=prompt,web=true)=>restore({sessionId:'demo',people,web,notes:'HIDDEN_NOTE',messages:[
  {by:'you',text,at:42,dispatch:{people,debate:true}}]},people)
const events=(...rows:unknown[])=>rows.map(row=>JSON.stringify(row)).join('\n')
const codex=(text:string,status='completed')=>parseOutput('codex',events(
  {type:'item.completed',item:{type:'agent_message',text:'Looking for public sources.'}},
  {type:'item.completed',item:{type:'web_search',status,query:'PRIVATE_QUERY'}},
  {type:'item.completed',item:{type:'agent_message',text}},
  {type:'turn.completed',usage:{input_tokens:19,output_tokens:33}}
),true)
const claude=(result:string)=>parseOutput('claude',events(
  {type:'assistant',message:{content:[{type:'tool_use',name:'WebSearch',id:'t',input:{query:'PRIVATE_QUERY'}}]}},
  {type:'user',message:{content:[{type:'tool_result',tool_use_id:'t',content:'HIDDEN_TOOL_OUTPUT'}]}},
  {type:'result',subtype:'success',result,total_cost_usd:0.01}
),true)
function job(room:Room){
  return {room,people,signal:new AbortController().signal,changed:()=>{},storage:{keys:async()=>[],get:async()=>null}}
}

test('Nexus comparison replays Codex and Claude final citation formats without exposing tool data',async()=>{
  const answers=[
    codex(JSON.stringify({sources:[release,catalog]})),
    claude(JSON.stringify([release,catalog])+'\n\nSources:\n- https://example.org/other'),
    codex(JSON.stringify({citations:[release,{title:catalog.title,url:catalog.url,publication_date:today,snippet:catalog.excerpt}]})),
    claude('Here are the results.\n```json\n'+JSON.stringify([release,catalog])+'\n```\nSources:\n- [Catalog]('+catalog.url+')'),
    codex('```json '+JSON.stringify([release,catalog])+'```'),
    claude(JSON.stringify([{...release,date:today+'T01:20:00Z'},catalog]))
  ]
  for(const [index,answer] of answers.entries()){
    const room=data(), turns:Turn[]=[]
    const worker=await mountWorker({default:api=>registerResearch(api,async turn=>{turns.push(turn);return answer})},
      {host:mockHost({storage:{'meeting-v1':room}})})
    try{
      const result=await researchSubmission({...job(room),people:[people[index%2]],search:(input:ResearchRequest)=>worker.request('room.research',input,panel)})
      assert.equal(turns.length,1)
      assert.equal(turns[0].agent,people[index%2])
      assert.equal(result?.status,'ready',String(index)+' '+result?.note)
      assert.equal(result?.sources.length,2)
      const evidence=chairEvidence(result)
      assert.match(evidence,/not independently verified/)
      assert.ok(evidence.includes(release.url) && evidence.includes(catalog.url))
      assert.ok(!turns[0].prompt.includes(prompt))
      assert.ok(!/PRIVATE_QUERY|HIDDEN_TOOL_OUTPUT|HIDDEN_NOTE/.test(JSON.stringify([turns,result,answer])))
    }finally{await worker.deactivate()}
  }
})

test('reported search with no evidence distinguishes missing, rejected, link-only and unreadable results',async()=>{
  const cases:[Answer,RegExp][]=[
    [codex('[]'),/no citations returned/i],
    [claude(''),/no final citations/i],
    [codex('x'.repeat(4100)),/size limit/i],
    [claude('Sources: [Release]('+release.url+')'),/links only/i],
    [codex(JSON.stringify([{...release,url:'https://example.org/?token=HIDDEN'}])),/rejected/i],
    [codex(JSON.stringify([{...release,url:'https://example.org/sk-HIDDEN12345678'}])),/rejected/i],
    [claude('not JSON'),/format/i],
    [codex(JSON.stringify([{...release,excerpt:undefined}])),/rejected/i]
  ]
  for(const [answer,reason] of cases){
    const room=data()
    const result=await researchSubmission({...job(room),search:async()=>answer})
    assert.match(evidenceLine(room.research!),/No usable citations/)
    assert.match(result?.note??'',reason)
    assert.match(chairEvidence(result),reason)
    assert.equal(result?.sources.length,0)
    assert.ok(!JSON.stringify([result,mobileView(room).research]).includes('HIDDEN'))
    assert.match(mobileView(room).research?.note??'',/Search reported/)
  }
  // An ordinary word in a public address or title is no reason to drop a citation.
  for(const row of [{...release,url:'https://example.org/docs/token/limits'},{...release,title:'Private client networking: internal records'}])
    assert.equal(collectCitations(codex(JSON.stringify([row]))).sources.length,1,JSON.stringify(row))
})

test('failed tool calls and plain claims are unconfirmed, malformed peers leave a partial result',async()=>{
  for(const answer of [codex(JSON.stringify([release]),'failed'),
    parseOutput('claude',events({type:'result',result:JSON.stringify([release])}),true)]){
    const room=data()
    const result=await researchSubmission({...job(room),search:async()=>answer})
    assert.match(result?.note??'',/Search unconfirmed/)
    assert.equal(result?.sources.length,0)
  }
  const room=data()
  const result=await researchSubmission({...job(room),search:async()=>claude(JSON.stringify([release,{...catalog,url:'file:///a'},catalog]))})
  assert.equal(result?.sources.length,2)
  assert.equal(result?.status,'partial')
  assert.match(result?.note??'',/rejected/i)
})

const github='https://api.github.com/repos/SOTAmachine/orca-roundtable/releases/latest'
const metadata={tag_name:'v1.2.3',html_url:release.url,published_at:today+'T00:00:00Z',draft:false,prerelease:false,
  body:'HIDDEN_TOOL_OUTPUT https://example.org/never-fetch'}
const listing=(item:unknown={version:'1.2.3',publishedAt:today})=>({plugins:[
  {id:'another.plugin',releases:[{version:'7.0.0'}]},
  {id:'sotamachine.roundtable',releases:[{version:'9.0.0-rc.1'},item,{version:'8.0.0',draft:true}]}]})
const ref={session:'demo',index:0,at:42,agent:'codex' as const,model:''}

test('explicit comparison chooses fixed anonymous metadata once, preserves provenance and never falls back to a model',async()=>{
  for(const mode of ['both','partial','lag','undated','undated-lag','none']){
    const room=data()
    const calls:{url:string;init?:RequestInit}[]=[]
    let models=0
    const read:typeof fetch=async(url,init)=>{
      calls.push({url:String(url),init})
      if(mode==='none' || (mode==='partial' && url!==github)) return new Response('PRIVATE_ERROR',{status:403})
      return Response.json(url===github?metadata:mode==='lag'?listing({version:'1.2.1',publishedAt:today}):
        mode==='undated'?listing({version:'1.2.3'}):mode==='undated-lag'?listing({version:'1.2.1'}):listing())
    }
    const worker=await mountWorker({default:api=>registerResearch(api,async()=>{models++;return codex('[]')},
      signal=>readNexusComparison(signal,read))},{host:mockHost({storage:{'meeting-v1':room}})})
    try{
      const result=await researchSubmission({...job(room),search:(input,_,direct)=>{
        assert.equal(direct,true)
        return worker.request('room.research',input,panel)
      }})
      assert.equal(result?.status,mode==='both'?'ready':mode==='none'?'unavailable':'partial',mode+' '+result?.note)
      assert.ok('error' in await worker.request('room.research',ref,panel))
      assert.equal(models,0)
      assert.deepEqual(calls.map(c=>c.url),[github,catalog.url])
      for(const {init} of calls){
        assert.deepEqual(Object.keys(init!).sort(),['credentials','method','redirect','referrerPolicy','signal'])
        assert.equal(init?.method,'GET')
        assert.equal(init?.redirect,'error')
        assert.equal(init?.credentials,'omit')
        assert.equal(init?.referrerPolicy,'no-referrer')
      }
      const evidence=chairEvidence(result)
      assert.ok(!/HIDDEN|PRIVATE|never-fetch|8\.0\.0|7\.0\.0|9\.0\.0/.test(evidence))
      if(mode==='none') assert.match(evidence,/Official sources unavailable/)
      else {
        assert.match(evidence,/direct read/)
        assert.match(evidence,/Compatibility and release integrity remain unverified/)
        assert.match(evidence,/Retrieved/)
        assert.match(evidence,/not independently verified/)
      }
      if(mode==='partial') assert.match(evidence,/Catalog listing unconfirmed/)
      if(mode.endsWith('lag')) assert.match(evidence,/trails the release/)
      if(mode.startsWith('undated')){
        assert.match(evidence,/No publication date supplied/)
        assert.ok(!evidence.includes('Stable versions unconfirmed'))
        assert.equal(result?.sources[1].date,undefined)
        assert.equal(result?.sources[1].stale,true)
      }
    }finally{await worker.deactivate()}
  }
})

test('official reads are denied in Chat only and for other repositories, never for a private-looking word, even if the worker is called directly',async()=>{
  // [room, provider searches, official reads]
  for(const [room,searches,reads] of [[data(prompt,false),0,0],[data(prompt+' token=HIDDEN'),0,1],
    // Another address or repository is searched as written. It never unlocks the direct read of the Nexus listing.
    [data(prompt+' See https://example.org/path'),1,0],[data(prompt+' Compare other/repo.'),1,0],
    // Ordinary words about the host's own setup do not block the public comparison.
    [data(prompt+' Include our private fork.'),0,1]] as const){
    let searched=0,read=0
    const worker=await mountWorker({default:api=>registerResearch(api,async()=>{searched++;return codex('[]')},
      async()=>{read++;return {official:true,text:'[]'}})},{host:mockHost({storage:{'meeting-v1':room}})})
    try{
      const answer=await worker.request('room.research',ref,panel)
      assert.equal('error' in answer,!searches && !reads)
    }finally{await worker.deactivate()}
    assert.deepEqual([searched,read],[searches,reads],room.messages.at(-1)!.text)
  }
  assert.ok(!publicGoal('Latest Nexus plugin release for Orca?')?.official)
  assert.ok(!publicGoal(prompt+' Web search only.')?.official)
})

test('bounded official reads reject redirects, large payloads, unrelated or prerelease records and ignore late results',async()=>{
  for(const reply of [()=>Response.redirect('https://example.org/'),()=>new Response('x'.repeat(262145)),
    ()=>new Response('{}',{headers:{'content-length':'123456789'}}),()=>Response.json({...metadata,draft:true}),
    ()=>Response.json({...metadata,prerelease:true}),()=>Response.json({...metadata,html_url:'https://example.org/'})]){
    const answer=await readNexusComparison(new AbortController().signal,async url=>url===github?reply():Response.json(listing()))
    assert.deepEqual(collectCitations(answer,true).sources.map(s=>s.url),[catalog.url])
  }
  let late!:(response:Response)=>void,slow:AbortSignal|undefined
  const answer=await readNexusComparison(new AbortController().signal,async(url,init)=>{
    if(url===github) return Response.json(metadata)
    slow=init?.signal??undefined
    return new Promise<Response>(resolve=>{late=resolve})
  },25)
  assert.equal(slow?.aborted,true)
  late(Response.json(listing()))
  assert.deepEqual(collectCitations(answer,true).sources.map(s=>s.url),[release.url])
})

test('scoped cancellation aborts both fixed requests without a model retry',async()=>{
  const signals:AbortSignal[]=[]
  let started!:()=>void,models=0
  const ready=new Promise<void>(resolve=>{started=resolve})
  const worker=await mountWorker({default:api=>registerResearch(api,async()=>{models++;return codex('[]')},
    signal=>readNexusComparison(signal,async(_,init)=>{
      signals.push(init!.signal!)
      if(signals.length===2) started()
      return new Promise<Response>(()=>{})
    }))},{host:mockHost({storage:{'meeting-v1':data()}})})
  try{
    const request=worker.request('room.research',ref,panel)
    await ready
    assert.equal(await worker.request('room.cancelResearch',{...ref,index:1},panel),false)
    assert.equal(await worker.request('room.cancelResearch',ref,panel),true)
    assert.ok('error' in await request)
    assert.ok(signals.length===2 && signals.every(signal=>signal.aborted))
    assert.equal(models,0)
  }finally{await worker.deactivate()}
})
