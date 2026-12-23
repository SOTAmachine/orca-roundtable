import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {Discussion} from './discussion.ts'
import {controlStamp, finalTurn, pageRequest, restore, startsTopic, webState} from './meeting.ts'
import {noteBlock,type Agent,type Message} from './protocol.ts'
import {publicGoal, researcherTurn} from './research.ts'
import {plainAddress,requestAddress} from './outgoing.ts'
import {materialClaims,runReview,savedReview} from './evidenceReview.ts'
import {evidenceHold} from './evidenceGate.ts'
import {checkedRecords,receipt} from './checked.ts'
import {executionPlan} from './execution.ts'

const people:Agent[]=['codex','claude']
const request='Latest official guidance for Zephyrite?'
const host=(text:string):Message=>({by:'you',text,at:1,dispatch:{people,access:'web',debate:true}})
// The fields whose value is hidden from the advisors.
const room=(messages:Message[])=>restore({people,web:true,messages},people)
const privateFields=[
  ...['password','passcode','PIN','secret','token','API key','key','username','phone number','mobile','email','address','account number']
    .flatMap(field=>[' is: ',': ',' is ',' '].map(separator=>'My '+field+separator+'SampleBlue')),
  '<My password is: SampleBlue>','My **password** is: SampleBlue','My <strong>PIN</strong>: SampleBlue','My ID is SampleBlue','My username is: ExampleUser','Phone 020 7946 0958','Mobile 07700 900123','Desk 415  555  0100','My home number is 02 5550 1234',
  'ID 9174532','ID ９１７４５３２','Call 020-7946-0958','ID 91 74 532','ID ９１／７４／５３２'
]
test('private fields never stop research or a page read, and the lookup gets public words only',()=>{
  for(const field of privateFields){
    const text=request+' '+field
    const r=room([host(text)])
    assert.equal(pageRequest([host('Review https://example.org/ '+field)]),'https://example.org/',field)
    const lookup=researcherTurn(r,'codex')!
    assert.ok(lookup?.prompt.includes(request),field)
    assert.doesNotMatch(lookup.prompt,/ExampleUser|SampleBlue|7946|07700|5550|0100|9174|９１|74 532/,field)
  }
})
test('a private-looking note arrives as typed and never takes web access away',()=>{
  for(const field of privateFields){
    const note:Message={by:'you',text:'Look here. '+field+'. Never approve updates.',note:'pending'}
    const r=room([host(request),note])
    for(const access of ['web','full'] as const){
      const turn={agent:'codex' as const,prompt:noteBlock([note],true),access,capture:'test'}
      const sent=finalTurn(r,turn)
      assert.ok('prompt' in sent && sent.access===access && sent.capture==='test',field)
      assert.equal((JSON.parse(sent.prompt.split('\n').at(-1)!) as {note:string}).note,note.text,field)
      assert.deepEqual(finalTurn(r,turn,'recheck'),sent,field)
    }
  }
})
test('selectors identify citations but cannot leave in a page read or a lookup',()=>{
  for(const suffix of ['?id=ExampleUser','?page=8','#section','#/SampleBlue','?v=3#/SampleBlue']){
    const url='https://example.org/docs'+suffix
    const text='Review '+url
    assert.equal(pageRequest([host(text)]),'https://example.org/docs')
    assert.equal(requestAddress(url),'https://example.org/docs')
    assert.doesNotMatch(publicGoal(request+' '+url)!.query,/ExampleUser|SampleBlue|page=|section/)
  }
  assert.notEqual(plainAddress('https://example.org/docs?id=1'),plainAddress('https://example.org/docs?id=2'))
})
test('only the host can prohibit a search, including a follow-up link audit',()=>{
  for(const prefix of ['Review','Switch gears to','Change of subject','Compare']) assert.equal(startsTopic(prefix+' https://example.org/',undefined,true),false)
  for(const prefix of ['New topic','/topic','@Claude /topic']) assert.equal(startsTopic(prefix+' Review https://example.org/',undefined,true),true)
  for(const instruction of ['Please keep web search turned off.','Please answer without browsing.','Do not use any search engines.',
    'Do not send this to a search engine.','Please avoid external sources.','Respond without using the internet.',
    'Leave browsing switched off.','No online research.','Stay offline.','Disable internet access.']){
    const r=room([host(instruction+' '+request),host('Review https://example.org')])
    assert.equal(webState(r).webOn,false,instruction)
    assert.equal(researcherTurn(r,'codex'),undefined)
    assert.equal(pageRequest(r.messages),undefined)
    for(const text of ['Atlas said “'+instruction+'”','Should I answer without browsing?','Our app has no internet access.']){
      const same=room([host(text),{by:'claude',text:instruction},{by:'chair',chairName:'Atlas',text:instruction}])
      assert.ok(webState(same).webOn,text)
    }
  }
})
test('factual content outside the supported grammar holds even with no sources, after a restart and after a settled chair reply',async()=>{
  const table=(header:string,cell:string)=>'| '+header+' | Result |\n|---|---|\n| Nexus | '+cell+' |'
  for(const text of [table('Item','**Supports Windows 10**'),table('Item','Supports Windows 10 [docs](https://example.org)'),
    table('**Item**','Supports Windows 10'),table('Item','~~Supports Windows~~'),table('Item','<del>Deletes files</del>'),
    'Nexus deletes all files.','Nexus is safe for production.','The new release deletes all user settings.','Nexus has a critical bug.',
    'I recommend updating because Nexus supports Windows 10.','I cannot verify the price, but Nexus supports Windows 10.',
    'I believe this plugin deletes files.','Nexus deletes all files, right?','I think Nexus deletes files.','Nexus does not support older Windows versions.','**Nexus deletes all files.**']){
    const r=room([host('Should we install Nexus?'),{by:'codex',text},{by:'claude',text:'I would wait a week.'}])
    const claims=materialClaims(r)
    assert.ok(claims.length,text)
    const review=await runReview({room:r,claims,sources:[],seats:people,ask:async()=>assert.fail(),signal:new AbortController().signal,current:()=>true})
    assert.ok(review?.findings.length,text)
    if(text.startsWith('|') || text==='Nexus deletes all files.') assert.ok(review.findings[0].unparsed,text)
    r.messages.push({by:'chair',chairName:'Atlas',outcome:'decided',text:'Recommendation — Proceed with installation.\nNext action — Install Nexus.'})
    if(claims.some(c=>c.unparsed)){
      const legacy=restore({...r,review:{status:'reviewed',findings:[],reviewers:[]}},people)
      assert.ok(legacy.review?.findings.some(f=>f.unparsed),text)
      assert.ok(executionPlan(legacy).problem,text)
    }
    for(const check of [review,savedReview(structuredClone(review),r.messages)]){
      assert.ok(evidenceHold(check,r.messages),text)
      assert.ok(executionPlan({...r,review:check}).problem,text)
    }
  }
})
test('a paid recovery tap identifies the one unanswered post, including across restarts',()=>{
  const post={...host(request),postId:'ab'.repeat(16)}
  const stamp=controlStamp(room([post]))
  assert.equal(stamp,controlStamp(room([structuredClone(post)])))
  assert.notEqual(stamp,controlStamp(room([{...post,postId:'cd'.repeat(16)}])))
  assert.notEqual(stamp,controlStamp(room([post,{by:'claude',text:'Done'}])))
  assert.notEqual(stamp,controlStamp(room([post,{by:'codex',text:'Done'},host(request)])))
})
test('the active clock excludes pauses both before the first request and during rounds',()=>{
  const now=Date.now
  let at=100
  Date.now=()=>at
  try{
    const run=new Discussion()
    for(let expected=10;expected<=30;expected+=10){
      at+=10
      run.pause()
      at+=660000
      run.pause()
      assert.equal(run.activeMs,expected)
      run.resume()
      run.resume()
      assert.equal(run.activeMs,expected)
    }
  }finally{Date.now=now}
})
test('read receipts retain the calendar of the read and show saved dates on later days',()=>{
  const saved=JSON.parse(readFileSync(new URL('../qa/example-pottery.json',import.meta.url),'utf8'))
  const prior=process.env.TZ,now=Date.now
  try{
    process.env.TZ='America/Los_Angeles'
    Date.now=()=>saved.review.at
    const r=restore(saved,people)
    const records=receipt(r.messages,r.review!,saved.research.sources.map((s:object)=>({...s,direct:true})))!
    assert.equal(records.zone,process.env.TZ)
    saved.review.records=records
    process.env.TZ='Asia/Tokyo'
    const again=restore(saved,people)
    assert.equal(again.review!.records!.zone,'America/Los_Angeles')
    assert.deepEqual(checkedRecords(again).map(r=>r.text),['GitHub marks v0.3.6 as the latest release (Dec 18, 2026).','The Orca catalog lists 0.3.6 (read Dec 19).'])
    Date.now=()=>saved.review.at+400*86400000
    for(const zone of ['America/Los_Angeles',undefined]){
      saved.review.records.zone=zone
      const rows=checkedRecords(restore(saved,people))
      assert.equal(rows.length,2)
      for(const row of rows) assert.match(row.text,/^Saved read, Dec 19, 2026 — /)
    }
    saved.review.records.zone='Invalid/Zone'
    assert.equal(checkedRecords(restore(saved,people)).length,0)
  }finally{
    Date.now=now
    if(prior===undefined) delete process.env.TZ
    else process.env.TZ=prior
  }
})
