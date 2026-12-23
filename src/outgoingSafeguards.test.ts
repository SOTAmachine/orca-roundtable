// Regressions for the final pre-reload review. Each block was first run against the code as reviewed and failed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collectCitations, researcherTurn, savedResearch } from './research.ts'
import { recheckTurn } from './adaptive.ts'
import { restore, type Room } from './meeting.ts'
import type { Message } from './protocol.ts'

const people=['codex','claude'] as const
function room(messages:Message[],extra:Partial<Room>={}){
  return restore({sessionId:'s',people:[...people],web:true,messages,...extra},[...people])
}
const opening=(text:string,extra:Partial<Message>={}):Message=>({by:'you',text,at:1,dispatch:{people:[...people],debate:true,access:'web'},...extra})
const finding=(claim:string)=>({by:'claude',claim}) as Parameters<typeof recheckTurn>[2]

// Every form that can appear in an outgoing string, and what must be gone from it.
const leaks:[string,RegExp][]=[
  ['https://example.org/?access_token=sampleValue',/access_token|sampleValue/],
  ['https://example.org/guide?id=7#section-two',/id=7|section-two/],
  ['{"password": "blue-sample"}',/blue-sample/],
  ['password="blue sample two"',/blue|sample two/],
  ["'api_key' : 'abc 123'",/abc 123/],
  ['token = sampleValue',/sampleValue/],
  ['access_token=sampleValue',/sampleValue/],
  ['session=abc123def',/abc123def/],
  ['auth: "zz-top-9"',/zz-top-9/],
  ['secret=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',/9f86d081/],
  ['call 4155550100 today',/4155550100/],
  ['call 415 555 0100 today',/555 0100/],
  ['call (415) 555-0100 today',/555-0100/],
  ['call +44 20 7946 0958 today',/7946/],
  ['see /tmp/fixture/notes.txt',/fixture|notes\.txt/],
  ['see /home/fixture/plan.md',/fixture|plan\.md/],
  ['see ~/work/plan.md',/work\/plan/],
  ['see C:\\Users\\Fixture User\\My Notes\\plan final.txt',/Fixture|User|Notes|plan final/],
  ['mail fixture.user@example.org',/fixture\.user|@example/],
  ['https://example.org/u/fixture%40example.org/profile',/fixture%40|%40example/],
  ['ghp_abcdefgh12345678',/ghp_/],
]
const ask='Latest official guidance for Zephyrite? '

test('B1 automatic research: nothing secret-looking is in the final query',()=>{
  for(const [text,gone] of leaks){
    const turn=researcherTurn(room([opening(ask+text)]),'codex')
    assert.ok(turn && !gone.test(turn.prompt),text)
  }
})

const cite=(row:object)=>({searched:true,text:JSON.stringify([{title:'Release notes',url:'https://example.org/releases',date:'2026-12-19',excerpt:'Version 1.2.3 is the latest stable release.',...row}])})
test('B1 citations: secret-bearing titles are dropped fresh and on restore, commit addresses and published hashes are kept',()=>{
  for(const row of [{title:'Guide access_token=sampleValue'},{title:'The password is blue-sample'},{title:'Notes in /tmp/fixture/notes.txt'},
    {url:'https://example.org/ghp_abcdefgh12345678'},{excerpt:'Mail fixture.user@example.org for 1.2.3.'}]){
    assert.equal(collectCitations(cite(row)).sources.length,0,JSON.stringify(row))
    const saved={status:'ready',sources:[{kind:'web',title:'Release notes',url:'https://example.org/releases',date:'2026-12-19',excerpt:'Version 1.2.3 is the latest stable release.',...row}]}
    assert.equal(savedResearch(saved,false)?.sources.length,0,'restore '+JSON.stringify(row))
  }
  for(const row of [{url:'https://github.com/SOTAmachine/orca-roundtable/commit/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b'},
    {excerpt:'SHA-256 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08 is published for 1.2.3.'}])
    assert.equal(collectCitations(cite(row)).sources.length,1,JSON.stringify(row))
})

import { plainAddress, secretKind } from './outgoing.ts'
import { makePrompt, website } from './meeting.ts'
import { readFileSync } from 'node:fs'
test('B1 page reads drop the query and fragment, and ordinary text, commit addresses and published hashes pass untouched',()=>{
  assert.equal(plainAddress('https://example.org/guide?token=sampleValue#top'),'https://example.org/guide')
  assert.equal(plainAddress('https://fixture:pw@example.org/guide'),'https://example.org/guide')
  assert.equal(plainAddress('https://example.org/u/fixture%40example.org'),'')
  assert.equal(website([opening('Review https://example.org/guide?access_token=sampleValue#x please')]),'https://example.org/guide')
  for(const text of ['Should we upgrade the internal security tooling to the latest Kubernetes release?',
    'Is the password policy private? The token limit and the key takeaway are public, and the session was long.',
    'Commit 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b fixed it: https://github.com/SOTAmachine/orca-roundtable/commit/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b',
    'SHA-256 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08 is published for 1.2.3 on 2026-12-21.',
    'Release 24.04.1 has 1,000,000,000 downloads, 100 000 installs and costs 5000 NZD at 12:30.',
    'Compare src/meeting.ts and docs/guide.md, and/or the README at https://example.org/docs/token/limits.',
    '@Claude what about version 1.2.3 vs. 1.2.2?']){
    assert.equal(secretKind(text),undefined,text)
  }
})

import { composer } from './mobile.ts'
import { controlStamp, webBack, webOffLine, webState } from './meeting.ts'
const noteOf=(text:string,at:number):Message=>({by:'you',text,note:'used',at})
const manage={send:async()=>true,control:async()=>true}
test('B6 a phone control pressed under an earlier topic or an earlier restriction no longer matches, and the desktop refuses it',()=>{
  const first=room([opening('Should we upgrade Python?'),noteOf('Do not use the web.',5)])
  const pressed=composer(first,manage)
  assert.deepEqual([pressed.webBack,pressed.webLine,pressed.stamp,pressed.web],[true,webOffLine,controlStamp(first),false])
  // Same meeting, a replacement topic with a new restriction: the button is offered again, under a different stamp.
  const replaced=room([...first.messages,{...opening('Should the sync move to Tuesday?'),at:20,newTopic:true},noteOf('Only use our records.',25)])
  assert.equal(composer(replaced,manage).webBack,true)
  assert.notEqual(controlStamp(replaced),pressed.stamp)
  // Lifted and applied again on the desktop: same topic, later generation.
  const again=room([...first.messages,{...webBack(false),at:6},noteOf('No web.',7)])
  assert.equal(composer(again,manage).webBack,true)
  assert.deepEqual([webState(first).generation,webState(again).generation],[1,3])
  assert.notEqual(controlStamp(again),pressed.stamp)
  // Unrelated messages leave it as it was, so an ordinary press still goes through.
  assert.equal(controlStamp(room([...first.messages,{by:'codex',text:'I would wait.',at:8},noteOf('Focus on rollback cost.',9)])),pressed.stamp)
  // A view-only phone gets no stamp and no control.
  assert.ok(!('stamp' in composer(first,{send:async()=>true})))
  const panel=readFileSync(new URL('./panel.ts',import.meta.url),'utf8')
  assert.match(panel,/: claim\.control \? \(claim\.stamp!==controlStamp\(room\) \? 'changed' : await controlMeeting\(claim\.control\)\)/)
  const worker=readFileSync(new URL('./mobile.ts',import.meta.url),'utf8')
  assert.match(worker,/const \[name,stamp=''\]=body\.split\('#'\)/)
  assert.match(worker,/participation\.control\(action,stamp\)/)
  assert.match(worker,/deliver\(owner,firstAt,'',\{control:action,stamp\}\)/)
  assert.match(worker,/\.\.\.\(control\?\{control,stamp:stamp \?\? ''\}:\{\}\)/)
  const page=readFileSync(new URL('./mobile.html',import.meta.url),'utf8')
  assert.match(page,/post\('\/control',action\+'#'\+\(data\.editor\?\.stamp \?\? ''\)\)/)
  assert.match(page,/changed:'The meeting changed\. Check its latest status before trying again\.'/)
})

import { discuss, finalTurn, pageRequest } from './meeting.ts'

// Review 5. Run every mutation separately so one failure cannot hide another.
const privateInputs=[
  ...['‑','–','−','‐','·',' '].map(mark=>['415','555','0100'].join(mark)),
  ...['fixture%40example%2Eorg','fixture%2540example%252eorg','fixture%40%65xample.org'].map(mail=>'https://example.org/team/'+mail),
  'Password： “blue sample two”','password=‘blue sample two’','"password"＝"blue sample two"','password="blue\nsample two"',
  '"/home/Fixture User/Q4 notes.txt"','\\\\Server\\Team Files\\Project FixtureProject\\June.txt','%TEMP%\\Team Notes\\Meeting one.txt',
  '/Users/Fixture User/My secret/report.pdf','%APPDATA%\\Fixture User\\Private File','~/Fixture User/tmp folder/June.txt',
  'https://example.org/report?%74oken=SampleUser','https://example.org/report?user_name=SampleUser',
  'https://SampleUser:blue@example.org/report'
]
for(const value of privateInputs) test('Review 5 B1 · '+JSON.stringify(value),()=>{
  const text=ask+value
  assert.equal(pageRequest([opening(text)]),undefined)
  assert.equal(researcherTurn(room([opening(text)]),'codex')?.prompt.split('\n')[1],ask.trim())
  const messages=[opening(ask),noteOf('Remember '+value,2)]
  const turn=finalTurn(room(messages),{agent:'codex',access:'web',prompt:makePrompt('codex',messages,false)})
  assert.ok('access' in turn && turn.access==='web' && turn.prompt.includes(JSON.stringify('Remember '+value).slice(1,-1)))
  assert.equal(collectCitations(cite({excerpt:'Published yesterday '+value})).sources.length,0)
  assert.equal(savedResearch({status:'ready',sources:[{kind:'web',title:value,url:'https://example.org/'}]},false)?.sources.length,0)
})

for(const part of ['report?id=7','report?id=8','watch?v=clip1','docs#/installation','watch?v=clip2','docs#/windows','manual?page=22','manual?page=23']){
  test('Review 5 links · '+part,()=>{
    const url='https://example.org/'+part
    assert.equal(website([opening('Review '+url)]),url)
    assert.equal(plainAddress(url),url)
    assert.equal(collectCitations(cite({url})).sources[0]?.url,url)
  })
}

for(const text of ['Keep this confidential.','Disable web search.','This is private.','Stay offline.','Do not use the web.','Use only our notes.']){
  test('Review 5 B6 · repeated restriction changes the stamp · '+text,()=>{
    const prior=room([opening(ask),noteOf('Do not use the web.',110)])
    const stamp=composer(prior,manage).stamp
    for(const at of [110,142]) for(const next of [noteOf(text,at),opening(text,{at})]){
      const changed=room([...prior.messages,next])
      assert.notEqual(controlStamp(changed),stamp)
      assert.equal(webState(changed).generation,2)
      assert.equal(webState(changed).lastChangedAt,at)
      assert.equal(webState(changed).webOn,false)
      assert.deepEqual(webState(restore(structuredClone(changed),[...people])),webState(changed))
    }
  })
}

for(const instruction of ['Do not use the web.','No web.','Stay offline.','Keep this private.','']){
  test('Review 5 Full tools cannot override '+(instruction||'Chat only'),async()=>{
    const messages=[opening(instruction+' Read the file.',{dispatch:{access:'full',people:[...people],debate:false}})]
    for(const earlier of [[],[opening(ask),noteOf('No web.',3)]]){
      const r=room([...earlier,...messages],{web:!!instruction})
      const calls:string[]=[]
      await discuss(r,{people:[...people],debate:false,summary:false,full:true,limit:2},new AbortController().signal,async t=>{
        calls.push(t.access!)
        assert.doesNotMatch(t.prompt,/Public web search is enabled/)
        return {text:'I would wait.'}
      },()=>{})
      assert.deepEqual(calls,['chat','chat'])
      assert.equal(webState(r).webOn,false)
      const queued=finalTurn(r,{agent:'claude',access:'full',prompt:'Queued'})
      assert.ok('access' in queued && queued.access==='chat')
    }
  })
}

test('Review 5 B1 · decoded paths, JSON fields and separate lines stay out of the lookup and never take web access away',()=>{
  for(const input of ['{"username":"SampleUser"}','"password": “blue\nsample two”','/work/Fixture User/my report.pdf','https://example.org/u/4155550100',
    '４１５・５５５・０１００','415/555/0100','https://example.org/x?id=4155550100','user @ example.org','tel:415.555.0100',
    'https://example.org/x?token%3DsampleValue','https://example.org/x?clientSecret=sampleValue','https://example.org/x?apiKey=sampleValue']){
    assert.ok(secretKind(input),input)
    assert.equal(pageRequest([opening('Review '+input)]),undefined,input)
    const r=room([opening(ask+input)])
    assert.equal(researcherTurn(r,'codex')?.prompt.split('\n')[1],ask.trim(),input)
    for(const access of ['web','full'] as const){
      const ready=finalTurn(r,{agent:'codex',access,prompt:makePrompt('codex',r.messages,false,false,[...people],access)})
      assert.ok('access' in ready && ready.access===access && ready.prompt.includes('Public web search is enabled'),input)
      assert.ok('access' in finalTurn(r,{agent:'codex',access,prompt:'check'},'recheck'))
    }
  }
})

test('Review 5 B1 · private values cannot choose the product or site for the lookup',()=>{
  for(const secret of ['password=“Python release”','username=Ubuntu','/tmp/Docker release notes.txt','password=“compare GitHub release and Orca community catalog”']){
    const goal=researcherTurn(room([opening(ask+secret)]),'codex')
    assert.equal(goal?.prompt.split('\n')[1],ask.trim(),secret)
  }
})
test('Review 5 links · a sensitive address is never fetched or substituted when referring back to a site',()=>{
  const messages=[opening('Review https://example.org/report?id=7'),opening('Review https://example.org/report?token=Sample'),opening('Review this site again.')]
  assert.equal(pageRequest(messages),undefined)
  assert.equal(pageRequest(messages.slice(0,1)),'https://example.org/report')
  assert.equal(pageRequest([opening('Review https://example.org/report?part=1')]),undefined)
})

import { allowedPage } from './page.ts'
test('Review 5 links · the page reader checks redirects and resource requests too',()=>{
  for(const tail of ['?token=Sample','?password=Sample','?id=4155550100','/fixture%2540example%252eorg','?user_name=Sample','?not_public=Sample'])
    assert.equal(allowedPage(new URL('https://example.org/data'+tail)),false,tail)
  for(const tail of ['?id=7','?id=8','?v=clip2','#/guide'])
    assert.equal(allowedPage(new URL('https://example.org/data'+tail)),true,tail)
})
test('Review 5 links · distinct citations survive collection and restoration together',()=>{
  const urls=['https://example.org/report?id=7','https://example.org/report?id=8','https://example.net/report?id=8']
  const result=collectCitations({searched:true,text:JSON.stringify(urls.map(url=>({url,title:'Report',excerpt:'The report was published yesterday.'})))})
  assert.deepEqual(result.sources.map(s=>s.url),urls)
  assert.deepEqual(savedResearch({status:'ready',sources:result.sources},false)?.sources.map(s=>s.url),urls)
})

import { publicGoal } from './research.ts'
test('Review 5 B1 · a private-looking word after the question leaves the direct release read on',()=>{
  const compare='Compare the latest Nexus plugin GitHub release and the Orca community catalog.'
  for(const part of ['','The password is required.','415‑555‑0100']) assert.ok(publicGoal(compare+' '+part)?.official,part)
})
test('Review 5 B1 · automatic terms omit selectors that belong only on a page or citation',()=>{
  for(const part of ['report?id=7','watch?v=clip1','docs#/installation'])
    assert.equal(publicGoal(ask+'https://example.org/'+part)?.query,ask.trim())
})

test('Review 5 B1 · encoded Unicode separators cannot expose private tails',()=>{
  for(const privateText of ['Password： “blue sample two”','415‑555‑0100','fixture＠example．org','user_name＝Sample User']){
    let encoded=privateText.replace(/[^\x00-\x7F]/gu,c=>encodeURIComponent(c))
    for(let depth=1;depth<=6;depth++,encoded=encoded.replaceAll('%','%25')){
      const text=ask+encoded
      assert.ok(secretKind(text),text)
      assert.equal(publicGoal(text)?.query,ask.trim(),text)
    }
  }
})
