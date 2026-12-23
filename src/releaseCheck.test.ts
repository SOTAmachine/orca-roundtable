import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test as run} from 'node:test'
function test(name:string,check:()=>void|Promise<void>){
  run(name,async()=>{
    const now=Date.now
    Date.now=()=>Date.UTC(2026,11,20,6)
    try{await check()}finally{Date.now=now}
  })
}
import {commit,officialResponses} from '../qa/official.ts'
import {readNexusComparison} from './nexusMetadata.ts'
import {checkScope,cleanRead,compareRead,releaseAnswer,restoreCheck,utc,type ReleaseRead} from './releaseCheck.ts'
import {atlasBrief} from './atlasView.ts'
import {auditLabels,auditOutcome} from './readAudit.ts'
import {mobileView} from './mobile.ts'
import {restore,webOn,type Room} from './meeting.ts'
import {executionPlan} from './execution.ts'
import {evidenceHold} from './evidenceGate.ts'
import {extractText} from './page.ts'
import {handoff} from './brief.ts'
import {registerResearch} from './researchWorker.ts'

function saved(name='birdwalk'){
  const {followup,...seed}=JSON.parse(readFileSync(new URL('../qa/example-'+(name==='follow'?'birdwalk':name)+'.json',import.meta.url),'utf8'))
  if(name==='follow'){seed.messages.push(...followup.messages);seed.research=followup.research}
  return restore(seed,[])
}

async function record(patch:(data:Record<string,any>)=>void=()=>{}){
  const data:Record<string,any>=officialResponses()
  patch(data)
  const calls:string[]=[]
  const answer=await readNexusComparison(new AbortController().signal,async(url,init)=>{
    assert.equal(init?.credentials,'omit')
    assert.equal(init?.redirect,'error')
    assert.equal(init?.method,'GET')
    assert.ok(Object.hasOwn(data,String(url)))
    calls.push(String(url))
    return data[String(url)]?Response.json(data[String(url)]):new Response('',{status:503})
  },7000,true,'1.2.58')
  assert.ok(calls.length<=7)
  assert.ok('text' in answer && !answer.text.includes('1.2.58') && !answer.text.includes(commit))
  return answer.record
}
function attach(room:Room,read?:ReleaseRead){
  const {topic,at}=checkScope(room)!
  room.factCheck={topic,at,read}
  return room
}

test('direct comparison · official fields, exact timestamps, pinned manifest, assets and comparisons',async()=>{
  const d=(await record())!
  assert.deepEqual(compareRead(d),{version:'0.3.6',sameVersion:true,commits:true,compatible:true,manifest:true})
  assert.equal(d.published,'2026-12-18T04:22:00.000Z')
  assert.equal(d.firstSeen,'2026-12-18T04:49:37.410Z')
  assert.equal(d.updated,'2026-12-18T04:19:33.000Z')
  assert.equal(d.pin,commit)
  assert.equal(d.lock,commit)
  assert.equal(d.commit,commit)
  assert.equal(d.requires,'1.2.40')
  assert.equal(d.listing,'listed')
  assert.deepEqual(d.assets,[{name:'example.zip',digest:'sha256:'+'a'.repeat(64)}])
  for(const bad of ['2026-02-30T00:00:00Z','yesterday','2026-12-20','2026-12-20T25:00:00Z']) assert.equal(utc(bad),undefined)
  const annotated=await record(data=>{
    const ref=Object.keys(data).find(url=>url.includes('/git/ref/tags/'))!
    const sha='e'.repeat(40)
    data[ref].object={type:'tag',sha}
    data[ref.replace(/ref\/tags\/.+$/,'tags/'+sha)]={sha,tag:'v0.3.6',object:{type:'commit',sha:commit}}
  })
  assert.deepEqual(annotated,d)
  const missing=attach(saved(),{...d,installed:undefined})
  assert.equal(releaseAnswer(missing)?.step,'Which Orca version are you running?')
  assert.equal(releaseAnswer(missing)?.ok,false)
  const malformed=await record(data=>{data[Object.keys(data).find(k=>k.endsWith('/status.json'))!].statusVersion=2})
  assert.equal(malformed?.listing,undefined)
  assert.equal(cleanRead({...d,commit:'3ac91e7'})?.manifest,undefined)
  assert.equal(cleanRead({...d,assets:[{name:'file\nClaim.'}]})?.assets,undefined)
})

test('direct comparison · the five examples and a permission-only follow-up keep the original evidence and cost',async()=>{
  const d=await record()
  for(const name of ['library','allotment','choir','pottery','birdwalk','follow']){
    const room=saved(name),before=structuredClone(room)
    const count=evidenceHold(room.review,room.messages)!.open.length
    assert.equal(atlasBrief(room).retryRead,'Check again')
    if(name==='follow') assert.equal(webOn(room),false)
    attach(room,d)
    const answer=atlasBrief(room)
    assert.equal(answer.plain?.advice,'Upgrade Nexus to v0.3.6 through Orca.')
    assert.deepEqual(answer.plain,mobileView(room).atlas.plain)
    assert.ok(answer.records?.some(t=>t.includes(commit)))
    assert.ok(answer.records?.some(t=>t.includes('sha256:')))
    assert.equal(answer.recordSources?.length,6)
    assert.ok(answer.audit?.length)
    assert.equal(new Set(answer.audit.map(x=>x.text)).size,answer.audit.length)
    assert.doesNotMatch(JSON.stringify([answer.plain,answer.sections]),/not fully checked|not checked yet|when the commits agree|pending testing/i)
    assert.deepEqual(room.review,before.review)
    assert.deepEqual(room.messages,before.messages)
    assert.deepEqual(room.adaptive?.requests,before.adaptive?.requests)
    assert.equal(evidenceHold(room.review,room.messages)!.open.length,count)
    for(const copy of [room,restore(structuredClone(room),[])]){
      assert.equal(executionPlan(copy).draft,'')
      assert.deepEqual(atlasBrief(copy).plain,answer.plain)
    }
  }
})

test('direct comparison · false claims are corrected, and extras cannot enter the rebuilt answer',async()=>{
  const d=(await record())!
  const room=attach(saved(),d)
  const f=room.review!.findings[0]
  f.claim='GitHub lists v9.9.9 as the latest stable release.'
  assert.equal(auditOutcome(f,d),'Corrected')
  for(const check of [atlasBrief(room).plain,atlasBrief(room).sections,handoff(room).split('## Pinned context')[0]])
    assert.doesNotMatch(JSON.stringify(check),/9\.9\.9/)
  for(const claim of ['GitHub lists v0.3.6 as the latest stable release only on Windows.','I verified Nexus is safe.','Nexus 0.3.6 deletes saved meetings.']){
    f.claim=claim
    assert.equal(auditOutcome(f,d),auditLabels[2])
    assert.ok(atlasBrief(room).audit?.some(row=>row.text===claim && row.outcome===auditLabels[2]))
    assert.ok(!JSON.stringify(atlasBrief(room).plain).includes(claim))
    assert.equal(executionPlan(room).draft,'')
  }
  for(const [patch,reason] of [[{commit:'f'.repeat(40)},/commits differ/],[{installed:'1.2.9'},/Update Orca/],
    [{listing:'held'},/held/],[{requires:'1.0.0'},/manifest disagrees/],[{catalog:'0.3.5'},/versions differ/]] as const){
    const copy=attach(saved(),{...d,...patch})
    assert.match(releaseAnswer(copy)!.advice,reason)
    assert.equal(executionPlan(copy).draft,'')
  }
})

test('direct comparison · partial, failed, expired, invalid scope and aborted requests fail closed',async()=>{
  const full=(await record())!
  for(const endpoint of Object.keys(officialResponses())){
    const r=await record(data=>{data[endpoint]=null})
    const room=attach(saved(),r)
    assert.equal(releaseAnswer(room)!.ok,false,endpoint)
    assert.ok(releaseAnswer(room)!.reason,endpoint)
    assert.equal(atlasBrief(room).retryRead,'Retry')
    assert.equal(executionPlan(room).draft,'')
  }
  const room=attach(saved(),undefined)
  assert.equal(atlasBrief(room).plain?.checked.length,0)
  room.factCheck!.reason='offline'
  assert.match(atlasBrief(room).note,/off/)
  room.factCheck!.reason='checking'
  assert.match(atlasBrief(restore(room,[])).note,/stopped/)
  attach(room,full)
  room.factCheck!.topic++
  assert.equal(restoreCheck(room,room.factCheck)?.reason,'unavailable')
  assert.equal(releaseAnswer(restore(room,[]))?.ok,false)
  const old=attach(saved('library'),{...full,readAt:Date.now()-25*3600000})
  old.messages[0].at=old.factCheck!.at=Date.now()-26*3600000
  assert.match(releaseAnswer(old)!.reason,/over a day old/)
  assert.equal(executionPlan(old).draft,'')
  const cancel=new AbortController()
  const pending=readNexusComparison(cancel.signal,async()=>new Promise(()=>{}),7000,true)
  cancel.abort()
  await assert.rejects(pending)
})

test('direct comparison · page text cannot assert facts even when markup collapses to the same sentence',()=>{
  const text='Nexus requires Orca 1.2.40.'
  for(const html of ['<p>'+text+'</p>','<del>'+text+'</del>','<blockquote>'+text+'</blockquote>','<div hidden>'+text+'</div>','<s>'+text+'</s>']){
    assert.equal(extractText(html),html.startsWith('<p>')?text:'')
    const room=attach(saved())
    room.research={status:'ready',sources:[{kind:'web',title:'README',excerpt:extractText(html)}]}
    assert.deepEqual(atlasBrief(room).plain?.checked,[])
    assert.equal(executionPlan(room).draft,'')
  }
})

test('direct comparison · retry requires the same written topic, revision and web permission',async()=>{
  const room=saved(),handlers:Record<string,Function>={}
  const api={storage:{get:async()=>({...room,revision:'saved'})},panels:{handle:(name:string,fn:Function)=>handlers[name]=fn}}
  let reads=0
  registerResearch(api as never,async()=>{throw Error('unexpected model')},async()=>{reads++;return {official:true,text:'[]'}})
  const input={...checkScope(room),session:room.sessionId,revision:'saved'}
  const run=(patch:object)=>handlers['room.checkFacts']({...input,...patch},{panel:{id:'local',contributionId:'roundtable'},signal:new AbortController().signal})
  for(const patch of [{session:'other'},{revision:'other'},{generation:9},{topic:3},{at:0}]) await run(patch)
  assert.equal(reads,0)
  await run({})
  assert.equal(reads,1)
  room.messages.push({by:'you',text:'Please answer without browsing.'})
  await run({})
  assert.equal(reads,1)
})
