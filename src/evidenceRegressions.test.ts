import { assert, test } from 'orca/testing'
import { adaptiveMeeting, recheckBlock, type AdaptiveRoom } from './adaptive.ts'
import { authors, directMatch, directSupport, materialClaims, parseReview, resolveClaim, reviewPlan, type Claim, type Review, type ReviewSource } from './evidenceReview.ts'
import { evidenceHold } from './evidenceGate.ts'
import { executionPlan } from './execution.ts'
import { meetingTools, restore, type Job } from './meeting.ts'
import { advisorLine, advisorReports, roomSections } from './brief.ts'
import * as atlasModule from './atlasView.ts'
import { atlasBrief, nothingOpen } from './atlasView.ts'
import { composer, mobileView } from './mobile.ts'
import * as mobile from './mobile.ts'
import * as meetingModule from './meeting.ts'
import { researchSubmission } from './researchSession.ts'
import * as protocol from './protocol.ts'
import { readFileSync } from 'node:fs'
import type { Agent, Answer, ChairRequest, Turn } from './protocol.ts'

// Evidence and note regressions. Synthetic text and in-memory callbacks only.
const people:Agent[]=['codex','claude']
const today=new Date().toISOString().slice(0,10)
const fact=(claim:string,extra:Record<string,unknown>={})=>({id:'C1',state:'unsupported' as const,kind:'fact' as const,claim,by:'Codex',agent:'codex' as Agent,message:1,...extra})
const held=(claim:string,after:Record<string,unknown>[],chair='Recommendation — Proceed with installation.')=>{
  const messages=[{by:'you',text:'Should we install Nexus on the office machines?',at:1,dispatch:{people,debate:true}},
    {by:'codex',text:claim,phase:'opening',at:2},{by:'claude',text:claim,phase:'opening',at:3},...after,
    {by:'chair',chairName:'Atlas',phase:'synthesis',outcome:'decided',summary:true,text:chair,at:9}]
  const review={status:'partial',reviewers:[],findings:[fact(claim)]}
  return {messages,review,hold:evidenceHold(review,messages as never)}
}

test('1 · a note never authorizes a decision, and neither does an instruction or another number',()=>{
  const claim='Nexus supports Windows 10.'
  assert.ok(held(claim,[]).hold,'the claim holds the decision to begin with')
  // Typed while Atlas was answering. An instruction about the claim says nothing about whether it is true.
  for(const note of ['Investigate Nexus support for Windows 10.','Check that Nexus supports Windows 10.','Nexus supports Windows 11.','Nexus supports Windows 10.'])
    for(const state of ['late','used','pending'])
      assert.ok(held(claim,[{by:'you',text:note,note:state,at:5}]).hold,note+' as a '+state+' note')
  // The same words as an ordinary message after the meeting: an instruction or a different number still answers nothing.
  for(const reply of ['Investigate Nexus support for Windows 10.','Nexus supports Windows 11.','Verify Nexus supports Windows 10 first.'])
    assert.ok(held(claim,[{by:'you',text:reply,at:5}]).hold,reply)
  // A plain statement by the host, sent as a message, is still real input.
  const answered=held(claim,[{by:'you',text:'Nexus supports Windows 10.',at:5}],'Recommendation — Proceed with installation.\nSupporting evidence — Nexus supports Windows 10.')
  assert.equal(answered.hold,undefined)
  // End to end: with the late note the stored meeting stays undecided and nothing can be sent for execution.
  const late=held(claim,[{by:'you',text:'Investigate Nexus support for Windows 10.',note:'late',at:5}])
  const room=restore({people,chairId:'c',autoChair:true,web:false,notes:'',models:{},format:'debate',length:'adaptive',messages:late.messages,review:late.review},people)
  assert.equal(room.messages.at(-1)!.outcome,'research')
  assert.match(executionPlan(room).problem ?? '',/missing a direct source/)
})

const record:ReviewSource={kind:'web',direct:true,title:'GitHub release · direct read',url:'https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.3.6',
  date:today,read:today,excerpt:'GitHub lists v0.3.6 as the latest stable release.'} as ReviewSource
const claimOf=(text:string,extra:Partial<Claim>={}):Claim=>({id:'C1',text,agent:'codex',by:'Codex',message:1,kind:'fact',score:5,linked:true,...extra})

test('2 · a word the source does not say, a longer number and a mislabelled quote never confirm or close a claim',()=>{
  // The record confirms its own sentence and nothing that adds to it.
  assert.ok(directMatch(claimOf('GitHub lists v0.3.6 as the latest stable release.'),[record]))
  for(const added of ['GitHub lists v0.3.6 as the latest secure stable release.','GitHub lists v0.3.6 as the latest stable and audited release.',
    'GitHub lists v0.3.6 as the latest stable release for Windows.'])
    assert.equal(directSupport(claimOf(added),[record]),undefined,added)
  // A reviewer quote: 30 is not 3, 3.5 is not 3 and 13 is not 3.
  const room=restore({people,web:true,notes:'',models:{},messages:[{by:'you',text:'Which Python does Nexus need?',dispatch:{people,debate:true}}]},people)
  const verdict=(claim:string,excerpt:string,label:'supported'|'contradicted'='supported')=>{
    const source:ReviewSource={kind:'web',title:'Nexus requirements',url:'https://example.org/requirements',date:today,excerpt}
    const c=claimOf(claim)
    const rows=parseReview({text:JSON.stringify([{claim:'C1',verdict:label,evidence:'E1',quote:excerpt}])},[c],[source],room.messages[0].text)!
    return resolveClaim(room,c,rows,'claude')
  }
  // Not even the same sentence, quoted by a reviewer, confirms: only a record Nexus read itself does.
  assert.equal(verdict('Nexus requires Python 3.','Nexus requires Python 3.').state,'reported')
  for(const other of ['Nexus requires Python 30.','Nexus requires Python 13.','Nexus requires Python 3.5 or newer builds.'])
    assert.notEqual(verdict('Nexus requires Python 3.',other).state,'confirmed',other)
  // The same sentence labelled as a contradiction contradicts nothing. The claim stays open and is not marked refuted.
  const mislabelled=verdict('Nexus requires Python 3.','Nexus requires Python 3.','contradicted')
  assert.notEqual(mislabelled.state,'contradicted')
  assert.notEqual(mislabelled.state,'confirmed')
  // A reviewer's label refutes nothing either. The source is shown beside the claim, which stays open.
  assert.equal(verdict('Nexus requires Python 3.','Nexus does not require Python 3.','contradicted').state,'reported')
  assert.equal(verdict('Nexus requires Python 3.','Nexus requires Python 2.','contradicted').state,'reported')
})

test('3 · an earlier topic and a statement nobody reviewed never support a new decision',()=>{
  const chair='Recommendation — Proceed with installation.\nSupporting evidence — Nexus supports Windows 10.'
  const topic=(earlier:Record<string,unknown>[],openings:string[])=>{
    const messages=[...earlier,{by:'you',text:'New topic: should we install Nexus on the office machines?',newTopic:true,at:10,dispatch:{people,debate:true}},
      ...openings.map((text,i)=>({by:people[i],text,phase:'opening',at:11+i})),
      {by:'chair',chairName:'Atlas',phase:'synthesis',outcome:'decided',summary:true,text:chair,at:20}]
    return evidenceHold({status:'reviewed',findings:[]},messages as never)
  }
  const views=['I would install it this week.','I would wait a month.']
  assert.ok(topic([],views),'the chair added a fact nobody stated')
  // The fact in an earlier topic, from the host or an advisor, is not evidence for this one.
  assert.ok(topic([{by:'you',text:'Nexus supports Windows 10.',at:1,dispatch:{people,debate:true}},{by:'codex',text:'Noted.',at:2}],views))
  assert.ok(topic([{by:'you',text:'What does Nexus support?',at:1,dispatch:{people,debate:true}},{by:'codex',text:'Nexus supports Windows 10.',at:2}],views))
  // A specific fact an advisor stated here that no review covered is not ground either.
  assert.ok(topic([],['Nexus supports Windows 10. I would install it this week.','I would wait a month.']))
  const short=evidenceHold({status:'reviewed',findings:[]},[{by:'you',text:'Should we install Nexus?',at:1,dispatch:{people,debate:true}},
    {by:'codex',text:'Nexus supports Windows.',phase:'opening',at:2},{by:'claude',text:'I would wait.',phase:'opening',at:3},
    {by:'chair',chairName:'Atlas',phase:'synthesis',outcome:'decided',summary:true,text:'Recommendation — Install it.\nSupporting evidence — Nexus supports Windows.',at:4}] as never)
  assert.ok(short,'a short fact repeated by the chair is still unreviewed')
  // Views with nothing checkable in them still let the chair weigh them. A premise the host stated is support.
  // The same premise from an advisor alone is a fact nobody reviewed, and it holds the decision like any other.
  const lever=(question:string)=>evidenceHold({status:'reviewed',findings:[]},[{by:'you',text:question,at:1,dispatch:{people,debate:true}},
    {by:'codex',text:'Doing nothing still kills five people.',phase:'opening',at:2},{by:'claude',text:'I would pull the lever.',phase:'opening',at:3},
    {by:'chair',chairName:'Atlas',phase:'synthesis',outcome:'decided',summary:true,text:'Recommendation — Pull the lever.\nSupporting evidence — Doing nothing still kills five people.',at:4}] as never)
  assert.equal(lever('Doing nothing still kills five people. Should we pull the lever?'),undefined,'the host stated the premise in those words')
  assert.ok(lever('Should we pull the lever?'))
})

test('4 · a request to stay with our own records, or a private topic, blocks the web recheck',async()=>{
  const room=restore({people,web:true,notes:'',models:{},messages:[{by:'you',text:'Should we upgrade Python?',dispatch:{people,debate:true}}]},people)
  const claim='Nexus requires Python 3.'
  assert.equal(recheckBlock(room),undefined)
  // The restriction is the host's own note or follow-up. The same words in the question change nothing.
  const withNote=(text:string)=>({...room,messages:[...room.messages,{by:'you' as const,text,note:'used' as const,at:9}]})
  for(const local of ['Only use our records.','Use only our own notes for this.','Stick to what we already have.','Nothing from outside, please.','Stay offline for this one.',
    'This is private.','Keep this confidential.','No external sources.','Do not go online.']){
    assert.match(recheckBlock(withNote(local)) ?? '',/No web recheck was made\.$/,local)
  }
  for(const open of ['Focus on rollback cost, not speed.','There is no rush on this.','Only the stable release matters to me.','Keep the answer short.',
    'Should we upgrade the web app?','Update the docs.','Check the local install.'])
    assert.equal(recheckBlock(withNote(open)),undefined,open)
  // End to end with a fake sender: the note arrives after the openings, and no web request leaves.
  const live=restore({sessionId:'s',people:['codex','claude','grok'],chairId:'c',autoChair:true,web:true,notes:'',models:{},
    messages:[{by:'you',text:'Should we upgrade Python?',at:1,dispatch:{people:['codex','claude','grok'],debate:true}}]},['codex','claude','grok']) as AdaptiveRoom
  const sent:Turn[]=[]
  let noted=false
  const reply=async (turn:Turn):Promise<Answer>=>{
    sent.push(turn)
    const p=turn.prompt
    if(p.includes('Anonymous peer review')){
      if(!noted){noted=true;live.messages.push({by:'you',text:'Only use our records.',note:'pending',at:5})}
      return {text:'I would still take a backup first.'}
    }
    if(p.includes('read-only public fact checker')) return {searched:true,text:'[]'}
    if(p.includes('independent evidence reviewer')) return {text:'[]'}
    return {text:turn.agent==='codex'?'Nexus requires Python 3.':'I would wait for a quiet week.'}
  }
  const job:Job={people:['codex','claude','grok'],summary:false,debate:true,chair:{id:'c',name:'Atlas',agent:'claude'}}
  const state=(await adaptiveMeeting({room:live,job,signal:new AbortController().signal,reply,
    consult:async(_:ChairRequest)=>({name:'Atlas',text:'[[research]] Check the requirement.'}),changed:()=>{},sources:()=>[]}))!
  assert.ok(live.review!.findings.some(f=>f.state!=='confirmed'),'a claim was open')
  assert.equal(sent.filter(t=>t.prompt.includes('read-only public fact checker')).length,0)
  assert.ok(sent.filter(t=>t.prompt.includes('Anonymous peer review')===false && !/independent position/.test(t.prompt)).every(t=>t.access!=='web'))
  assert.equal(state.requests.recheck,0)
  assert.match(state.reason,/stay local/)
})

test('5 · nobody reviews a statement they also made',()=>{
  const room=restore({people,web:true,notes:'',models:{},messages:[{by:'you',text:'Which Python does Nexus need?',dispatch:{people,debate:true}},
    {by:'codex',text:'Nexus requires Python 3.',phase:'opening'},{by:'claude',text:'Nexus requires Python 3.',phase:'opening'}]},people)
  const claims=materialClaims(room)
  assert.equal(claims.length,1)
  // Both names stay on the claim, and both seats are its authors.
  assert.equal(claims[0].by,'Codex, Claude')
  assert.deepEqual(claims[0].agents,['codex','claude'])
  assert.deepEqual(reviewPlan(room,claims,people).plan,[])
  assert.equal(reviewPlan(room,claims,people).unassigned.length,1)
  // A third seat that did not say it can review it. A coauthor's verdict is never taken.
  assert.deepEqual(reviewPlan(room,claims,[...people,'grok']).plan.map(p=>p.agent),['grok'])
  const source:ReviewSource={kind:'web',title:'Nexus requirements',url:'https://example.org/requirements',date:today,excerpt:'Nexus requires Python 3.',supplier:'codex'}
  const rows=parseReview({text:JSON.stringify([{claim:'C1',verdict:'supported',evidence:'E1',quote:'Nexus requires Python 3.'}])},claims,[source],room.messages[0].text)!
  assert.notEqual(resolveClaim(room,claims[0],rows,'claude').state,'confirmed')
  assert.notEqual(resolveClaim(room,claims[0],rows,'codex').state,'confirmed')
  // The same fact in other words is merged under both authors too.
  const para=restore({people,web:true,notes:'',models:{},messages:[{by:'you',text:'Which release is newest?',dispatch:{people,debate:true}},
    {by:'codex',text:'GitHub lists v0.3.6 as the latest stable release.',phase:'opening'},
    {by:'claude',text:'GitHub lists v0.3.6 as the latest stable release, as of this morning.',phase:'opening'}]},people)
  const merged=materialClaims(para)
  if(merged.length===1) assert.deepEqual([...merged[0].agents!].sort(),['claude','codex'])
  // Kept as two rows, the advisor who repeated the first one in more words is still one of its authors.
  else assert.ok(authors(merged.find(c=>/release\.$/.test(c.text))!).includes('claude'))
})

const source=(name:string)=>readFileSync(new URL('./'+name,import.meta.url),'utf8')
test('6 · a phone note written for a meeting that has ended or moved on is refused, never sent as a follow-up',()=>{
  const running=()=>restore({people,web:false,notes:'',models:{},length:'adaptive',messages:[
    {by:'you',text:'Should we upgrade Python?',at:100,dispatch:{people,debate:true}},{by:'codex',text:'I would wait.',phase:'opening',at:101}]},people) as AdaptiveRoom
  const room=running()
  room.adaptive={round:1,phase:'discussion',reason:'',ms:0,requests:{used:1,ceiling:9,discussion:1,review:0,recheck:0,challenge:0,chair:0}}
  // The phone is told which meeting a note would join.
  const editor=composer(room,{send:async()=>true} as never) as {guiding:boolean;run?:number}
  assert.equal(editor.guiding,true)
  assert.equal(editor.run,100)
  const stale=(protocol as unknown as {staleNote:(note:number|undefined,guiding:boolean,messages:AdaptiveRoom['messages'])=>boolean}).staleNote
  assert.equal(typeof stale,'function')
  // Written as a note for this meeting, arriving while it runs: accepted. A note already in the transcript changes nothing.
  assert.equal(stale(100,true,room.messages),false)
  room.messages.push({by:'you',text:'Wait for the audit.',note:'pending',at:150})
  assert.equal(stale(100,true,room.messages),false)
  // Atlas finished first: the note is refused.
  assert.equal(stale(100,false,room.messages),true)
  // The topic was replaced first, even by another Adaptive meeting that is running now.
  room.messages.push({by:'you',text:'New topic: which laptop should we buy?',at:200,newTopic:true,dispatch:{people,debate:true}})
  assert.equal(stale(100,true,room.messages),true)
  assert.equal(stale(200,true,room.messages),false)
  // An ordinary message carries no note mark and is handled as before.
  assert.equal(stale(undefined,false,room.messages),false)
  // A finished meeting offers no note.
  room.adaptive!.stop='settled'
  const after=composer(room,{send:async()=>true} as never) as {guiding:boolean;run?:number}
  assert.equal(after.guiding,false)
  assert.equal(after.run,undefined)
  // The mark travels from the phone to the panel, and the panel checks it before anything is sent.
  assert.match(source('mobile.html'),/X-Roundtable-Note/)
  assert.match(source('mobile.html'),/ended:'[^']*Nothing was sent/)
  assert.match(source('mobile.ts'),/x-roundtable-note/)
  assert.match(source('panel.ts'),/staleNote\(claim\.note,guiding\(\),room\.messages\)\s*\?\s*'ended'/)
})

test('11 · the status line claims no permission Nexus does not hold, and a verified recheck that found nothing is still recorded as a search',async()=>{
  // Atlas answers in an Orca chat Nexus does not configure. Nexus asks it to use no tools and cannot switch them off.
  const line=protocol.toolLine({people,access:'chat',chair:'Atlas'})
  assert.equal(/Atlas: no tools\./.test(line),false)
  assert.match(line,/Atlas: asked to use no tools\. Nexus cannot switch its tools off\.$/)
  assert.match(line,/^Web search: off\. Files and commands: off\./)
  const seats:Agent[]=['codex','claude','grok']
  const run=async (recheck:Answer)=>{
    const live=restore({sessionId:'s',people:seats,chairId:'c',autoChair:true,web:true,notes:'',models:{},
      messages:[{by:'you',text:'Should we upgrade Python?',at:1,dispatch:{people:seats,debate:true,access:'web'}}]},seats) as AdaptiveRoom
    const reply=async (turn:Turn):Promise<Answer>=>{
      const p=turn.prompt
      if(p.includes('Anonymous peer review')) return {text:'I would still take a backup first.'}
      if(p.includes('read-only public fact checker')) return recheck
      if(p.includes('independent evidence reviewer')) return {text:'[]'}
      return {text:turn.agent==='codex'?'Nexus requires Python 3.':'I would wait for a quiet week.'}
    }
    const job:Job={people:seats,summary:false,debate:true,chair:{id:'c',name:'Atlas',agent:'claude'}}
    const state=(await adaptiveMeeting({room:live,job,signal:new AbortController().signal,reply,
      consult:async(_:ChairRequest)=>({name:'Atlas',text:'[[research]] Check the requirement.'}),changed:()=>{},sources:()=>[]}))!
    return {live,state}
  }
  // The search tool ran and returned nothing usable. That search happened, and the meeting says so.
  const empty=await run({searched:true,text:'[]'})
  assert.equal(empty.state.requests.recheck,1)
  assert.equal(empty.state.stop,'no-progress')
  const record=empty.live.messages.find(m=>m.searched===true)
  assert.ok(record,'the search event is recorded')
  assert.match(record!.text,/^Recheck of “Nexus requires Python 3\.”\nA web search ran\. It found no new usable public source\.$/)
  assert.match(meetingTools(empty.live,{chair:'Atlas'}),/Web search: on for \w+ \(search ran\)/)
  assert.match(advisorLine(advisorReports(empty.live.messages)),/1 advisor ran/i)
  // The record is not evidence and not a claim: nothing is confirmed by it and the claim list is unchanged.
  assert.ok(empty.live.review!.findings.every(f=>f.state!=='confirmed'))
  assert.deepEqual(materialClaims(empty.live).map(c=>c.text),['Nexus requires Python 3.'])
  // A reply that only says it searched earns no record and no status.
  const said=await run({text:'I searched the web and found nothing.'})
  assert.equal(said.live.messages.some(m=>m.searched===true),false)
  assert.match(meetingTools(said.live,{chair:'Atlas'}),/no search seen in this meeting/)
  assert.match(said.state.reason,/did not confirm a search/)
})

const carded=(extra:Record<string,unknown>[]=[],second='GitHub lists v0.3.6 as the latest stable release, and Nexus requires Python 3.')=>{
  const head='GitHub lists v0.3.6 as the latest stable release.'
  const room=restore({people,web:true,notes:'',models:{},length:'adaptive',chairId:'c',autoChair:true,messages:[
    {by:'you',text:'Should we upgrade Nexus to v0.3.6?',at:1,dispatch:{people,debate:true}},
    {by:'codex',text:second,phase:'opening',at:2},{by:'claude',text:'I would wait a week.',phase:'opening',at:3},
    {by:'chair',chairName:'Atlas',phase:'synthesis',summary:true,at:4,text:'Recommendation - Upgrade now.\nSupporting evidence - GitHub lists v0.3.6 as the latest stable release.\nNext action - Upgrade today.'},
    ...extra]},people) as AdaptiveRoom
  room.review={status:'partial',at:1,reviewers:[],findings:[
    {id:'C1',state:'confirmed',kind:'fact',claim:head,by:'Codex',agent:'codex',message:1,reviewer:'Nexus direct read',quote:head,
      source:{kind:'web',title:'GitHub release · direct read',url:'https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.3.6',date:today,excerpt:head}},
    {id:'C2',state:'unsupported',kind:'fact',claim:second,by:'Codex',agent:'codex',message:1}]} as never
  room.adaptive={round:1,phase:'stopped',stop:'blocked',reason:'1 material claim is missing a direct source.',ms:1000,
    requests:{used:5,ceiling:9,discussion:4,review:0,recheck:0,challenge:0,chair:1}}
  return room
}
test('10 · a held card never says nothing is left to check, and advice the host has since overruled does not lead',()=>{
  const room=carded()
  const brief=atlasBrief(room)
  assert.equal(brief.held,true,JSON.stringify(brief.reasons))
  assert.ok(brief.plain,'the plain card is drawn')
  // Only the start of the sentence was confirmed. The rest is still open and is listed.
  assert.ok(brief.plain!.open.length>0,'something is listed as not checked yet')
  assert.match(brief.plain!.open.join(' | '),/Nexus requires Python 3/)
  assert.ok(!brief.plain!.open.join(' | ').includes('latest stable release'),'the confirmed part is not repeated as open')
  assert.notEqual(nothingOpen,brief.plain!.open.join(''))
  // A held card always names something to check, whatever the rows look like.
  const same=atlasBrief(carded([],'GitHub lists v0.3.6 as the latest stable release today.'))
  if(same.held) assert.ok(same.plain!.open.length>0,'held with nothing listed')
  // The host answers after the advice. The earlier advice is no longer the lead of the card.
  for(const reply of ['I changed my mind. Do not upgrade.','Do not upgrade. We stay on the current version.']){
    const later=atlasBrief(carded([{by:'you',text:reply,at:9}]))
    assert.equal(later.held,true,reply)
    assert.equal(later.provisional,'',reply)
    assert.ok(!later.plain || !/Upgrade now/.test(later.plain.advice),reply+' · '+later.plain?.advice)
    assert.match(later.note,/New messages arrived after this advice\. It is not shown as current\./,reply)
    assert.ok(!/Upgrade today/.test(later.next?.text ?? ''),reply)
  }
  // A note typed during the meeting is not a reply to the advice.
  const noted=atlasBrief(carded([{by:'you',text:'Wait for the audit.',note:'late',at:9}]))
  assert.match(noted.provisional,/Upgrade now/)
  assert.match(atlasBrief(carded()).provisional,/Upgrade now/)
})

test('8 · a note that would overflow the chair request is fitted or left unused, and the synthesis is still sent',async()=>{
  const chairLimit=protocol.chairRoom+100
  const run=async (noteTexts:string[])=>{
    const live=restore({sessionId:'s',people,chairId:'c',autoChair:true,web:false,notes:'',models:{},
      messages:[{by:'you',text:('Should the weekly sync move to Tuesday or stay on Thursday? Advice only. '+'Context for the choice follows. '.repeat(140)).slice(0,4000),at:1,dispatch:{people,debate:true}}]},people) as AdaptiveRoom
    let turns=0
    const reply=async (_:Turn):Promise<Answer>=>{
      turns++
      // Typed while the last advisor answers: no advisor request is left, so the chair request is the next step.
      if(turns===4) for(const [i,text] of noteTexts.entries()) live.messages.push({by:'you',text,note:'pending',at:50+i})
      return {text:('I would move it to Tuesday so the week starts with a plan. '+'We could also try it for a month and then decide. '.repeat(90)).slice(0,3900)}
    }
    const asked:ChairRequest[]=[]
    const job:Job={people,summary:false,debate:true,chair:{id:'c',name:'Atlas',agent:'claude'}}
    const state=(await adaptiveMeeting({room:live,job,signal:new AbortController().signal,reply,
      consult:async(request:ChairRequest)=>{asked.push(request);return request.discussion.length>chairLimit?{error:'Invalid chair request.'}:{name:'Atlas',text:'[[settled]] Recommendation - Move it to Tuesday.\nNext action - Tell the team.'}},
      changed:()=>{},sources:()=>[]}))!
    return {live,state,asked,turns}
  }
  const base=await run([])
  assert.equal(base.turns,4)
  assert.ok(base.asked[0].discussion.length>protocol.chairRoom*.9,'the discussion alone nearly fills the request: '+base.asked[0].discussion.length)
  // One short note used to push the request past the limit and lose the synthesis.
  const short=await run(['Wait'])
  assert.equal(short.asked.length,1)
  assert.ok(short.asked[0].discussion.length<=chairLimit,'request size '+short.asked[0].discussion.length)
  assert.match(short.asked[0].discussion,/\{"speaker":"Human","note":"Wait"\}$/)
  assert.equal(short.live.messages.find(m=>m.note)!.note,'used')
  assert.ok(short.live.messages.some(m=>m.by==='chair' && !m.error),'the synthesis arrived')
  assert.equal(short.state.requests.chair,1)
  assert.equal(short.state.requests.used,base.state.requests.used)
  // Notes are passed whole, the newest first, and one that does not fit is left unused and says so. The request is never lost.
  const long=await run(['First note. '+'a'.repeat(1900),'Second note. '+'b'.repeat(1900),'Third note. '+'c'.repeat(1900)])
  assert.equal(long.asked.length,1)
  assert.ok(long.asked[0].discussion.length<=chairLimit,'request size '+long.asked[0].discussion.length)
  assert.ok(long.live.messages.some(m=>m.by==='chair' && !m.error),'the synthesis arrived')
  assert.match(long.asked[0].discussion,/Third note\./)
  assert.equal(long.live.messages.filter(m=>m.note).at(-1)!.note,'used')
  for(const m of long.live.messages.filter(m=>m.note))
    assert.equal(m.note==='used',long.asked[0].discussion.includes(m.text.slice(0,11)),'a note is marked used exactly when the chair was given it')
  // Every advisor's words still reach the chair.
  assert.equal((long.asked[0].discussion.match(/"phase":"(?:opening|challenge)"/g) ?? []).length,4)
})

test('9 · the phone shows a round the desktop reports as running as running, and a closed one as stopped',()=>{
  const phone=mobile as unknown as {phoneRoom:(saved:unknown,running:boolean)=>AdaptiveRoom}
  assert.equal(typeof phone.phoneRoom,'function')
  const saved=(messages:Record<string,unknown>[],adaptive:Record<string,unknown>)=>JSON.parse(JSON.stringify({people,web:false,notes:'',models:{},length:'adaptive',
    messages:[{by:'you',text:'Should we upgrade Python?',at:100,dispatch:{people,debate:true}},...messages],
    adaptive:{round:1,phase:'discussion',reason:'Advisors are answering.',ms:1200,requests:{used:1,ceiling:9,discussion:1,review:0,recheck:0,challenge:0,chair:0},...adaptive}}))
  const view=(room:AdaptiveRoom)=>JSON.stringify(mobileView(room,'Atlas'))
  const editor=(room:AdaptiveRoom)=>composer(room,{send:async()=>true} as never) as {guiding:boolean;run?:number}
  for(const [name,messages] of [['mid-round',[{by:'codex',text:'I would wait.',phase:'opening',at:101}]],['during the openings',[]]] as [string,Record<string,unknown>[]][]){
    // The desktop panel that owns this phone session says the meeting is running.
    const live=phone.phoneRoom(saved(messages,{}),true)
    assert.equal(live.adaptive?.stop,undefined,name)
    assert.equal(live.adaptive?.phase,'discussion',name)
    assert.equal(live.length,'adaptive',name)
    assert.equal(editor(live).guiding,true,name)
    assert.equal(editor(live).run,100,name)
    assert.ok(!/Nexus closed|Stopped/.test(view(live)),name+' is not shown as stopped')
    // No such report, as after Nexus closed: shown as stopped, as before. Nothing resumes.
    const closed=phone.phoneRoom(saved(messages,{}),false)
    assert.notEqual(closed.adaptive?.phase,'discussion',name)
    assert.equal(editor(closed).guiding,false,name)
    if(closed.adaptive) assert.equal(closed.adaptive.stop,'cancelled',name)
  }
  // A finished meeting stays finished whatever is reported, and a damaged record is never shown as running.
  const done=phone.phoneRoom(saved([{by:'codex',text:'I would wait.',phase:'opening',at:101}],{phase:'stopped',stop:'no-progress',reason:'No new evidence.'}),true)
  assert.equal(done.adaptive?.stop,'no-progress')
  assert.equal(editor(done).guiding,false)
  const bad=phone.phoneRoom(saved([{by:'codex',text:'I would wait.',phase:'opening',at:101}],{requests:{used:99,ceiling:9,discussion:1,review:0,recheck:0,challenge:0,chair:0}}),true)
  assert.equal(bad.adaptive,undefined)
  const fixed=saved([{by:'codex',text:'I would wait.',phase:'opening',at:101}],{})
  fixed.length='fixed'
  assert.equal(phone.phoneRoom(fixed,true).adaptive?.stop,'cancelled')
  // The worker reloads the room when the desktop's report changes, for every phone session, not only one that may reply.
  assert.match(source('mobile.ts'),/room\.mobileActivity'[^\n]*\n(?:[^\n]*\n){0,8}?[^\n]*refresh\(\)/)
})

test('7 · Fixed Debate states a limit its requests stay within, and a message to the chair alone picks no advisor to search',async()=>{
  const limits=meetingModule as unknown as {debateRequests:(advisors:number,options:{chair:boolean;research:boolean})=>number}
  assert.equal(typeof limits.debateRequests,'function')
  // Two search advisors, Web on, no chair: one research request and four debate turns.
  const research=async (text:string,dispatch:Record<string,unknown>={})=>{
    const room=restore({sessionId:'s',people,web:true,notes:'',models:{},length:'fixed',
      messages:[{by:'you',text,at:42,dispatch:{people,debate:true,access:'web',...dispatch}}]},people)
    const asked:Agent[]=[]
    await researchSubmission({room,people,storage:{keys:async()=>[],get:async()=>null} as never,signal:new AbortController().signal,changed:()=>{},
      search:async(input:{agent:Agent})=>{asked.push(input.agent);return {searched:true,text:'[]'}}} as never)
    return {room,asked}
  }
  const open=await research('What is the latest Python version?')
  assert.equal(open.asked.length,1,'the automatic search is one advisor request')
  const turns=2*people.length
  assert.ok(open.asked.length+turns<=limits.debateRequests(people.length,{chair:false,research:true}),'the stated limit covers the search and both rounds')
  assert.equal(limits.debateRequests(2,{chair:false,research:true}),12)
  assert.equal(limits.debateRequests(2,{chair:true,research:true}),13)
  // Chat only: no search is possible, and the limit is the debate alone.
  assert.equal(limits.debateRequests(2,{chair:false,research:false}),4)
  assert.equal(limits.debateRequests(3,{chair:true,research:false}),7)
  // The start dialog states the limit from that one rule, in both places it is shown.
  assert.equal((source('panel.ts').match(/debateRequests\(count,\{chair:reviews,research:select\('newAccess'\)\.value!=='chat'\}\)/g) ?? []).length,2)
  assert.equal(/2\*count\+Number\(reviews\)/.test(source('panel.ts')),false)
  // Addressed to the chair alone: no advisor was asked, so none is picked to search.
  const direct=await research('@Atlas what is the latest Python version?',{directChair:'c',debate:false})
  assert.deepEqual(direct.asked,[])
  assert.match(direct.room.research?.note ?? '',/Web not checked\. The message is addressed to the chair only\./)
  // With an advisor named too, that advisor may search.
  const both=await research('@Atlas @Claude what is the latest Python version?',{directChair:'c',debate:false})
  assert.deepEqual(both.asked,['claude'])
})

test('known contradiction · the chair’s own sentences are not counted or listed as claims, and the held text says advice is not a decision',()=>{
  const reply='Recommendation - Wait on v0.3.6.\nSupporting evidence - GitHub lists v0.3.6 as the latest stable release. Migration requires no downtime.\nNext action - Compare the catalog entry with the release tag.'
  const room=carded()
  room.messages[3].text=reply
  const hold=evidenceHold(room.review,room.messages)!
  assert.deepEqual(hold.open.map(f=>[!!f.added,f.by]),[[false,'Codex'],[true,'Atlas']])
  // One advisor claim is open. Atlas's own sentence is not a claim anyone made in the discussion, and is not counted as one.
  assert.equal(hold.line,'1 material claim is missing a direct source. Atlas’s reply adds 1 statement without a direct source.')
  const brief=atlasBrief(room)
  // The card shows the advice as advice, and the meeting is still held.
  assert.equal(brief.held,true)
  assert.match(brief.provisional,/^Wait on v0\.3\.6\./)
  assert.equal(brief.plain!.advice,'Wait on v0.3.6.')
  assert.match(brief.plain!.label,/saved advice/)
  // One count everywhere: advisor claims only.
  assert.match(brief.status!.line,/1 of 2 claims confirmed/)
  assert.equal(brief.reviewLine,'Independent review (partial) · 1 confirmed · 1 unsupported')
  const view=atlasModule as unknown as {advisorClaims:(claims:typeof brief.claims)=>typeof brief.claims;ownClaims:(claims:typeof brief.claims)=>typeof brief.claims}
  assert.equal(typeof view.advisorClaims,'function')
  assert.deepEqual(view.advisorClaims(brief.claims).map(c=>c.by),['Codex','Codex'])
  assert.deepEqual(view.ownClaims(brief.claims).map(c=>[c.by,c.text]),[['Atlas','Migration requires no downtime.']])
  // The full answer says the same thing the card does: there is advice, it is not a decision, and why.
  const status=roomSections(room,room.messages[3]).find(s=>s.label==='Evidence status')!.text
  assert.match(status,/^1 material claim is missing a direct source\. Atlas’s reply adds 1 statement without a direct source\. The chair’s reply is advice\./)
  assert.equal(/2 material claims/.test(status),false)
  assert.match(status,/- Unsupported · Atlas: Migration requires no downtime\./)
  // Nothing is loosened: the decision is held, the statement is still open and nothing can be sent.
  assert.ok(executionPlan(room).problem)
  assert.equal(brief.heading,'To verify')
  assert.ok(brief.claims.every(c=>c.message!==undefined || c.state==='unsupported'))
  // Desktop and phone draw the chair's sentences apart from the claims.
  const phone=mobileView(room,'Atlas') as unknown as {atlas:{claims:{by:string;own?:boolean}[]}}
  assert.deepEqual(phone.atlas.claims.map(c=>[c.by,c.own===true]),[['Codex',false],['Codex',false],['Atlas',true]])
  assert.match(source('atlasPanel.ts'),/advisorClaims\(brief\.claims\)/)
  assert.match(source('atlasPanel.ts'),/ownClaims\(brief\.claims\)/)
  assert.match(source('mobile.html'),/own statements · not checked/)
  // With only the chair's sentence open, it is still not called a claim.
  const only=carded()
  only.messages[3].text=reply
  only.review!.findings=only.review!.findings.slice(0,1)
  assert.equal(evidenceHold(only.review,only.messages)!.line,'Atlas’s reply states 1 thing without a direct source.')
})

export type {Review}
