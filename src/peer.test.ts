import {test} from 'node:test'
import assert from 'node:assert/strict'
import {adaptiveBounds,adaptiveMeeting,challengeTurn,recheckTurn,type AdaptiveOptions} from './adaptive.ts'
import {atlasBrief} from './atlasView.ts'
import {brief} from './brief.ts'
import {chairDiscussion,debateRequests,discuss,restore,transcript,type Job,type Room} from './meeting.ts'
import {mobileView} from './mobile.ts'
import {sendPlan} from './execution.ts'
import {aboutTools,answerKey,answersOf,blind,shuffled,withNames} from './peer.ts'
import {answerInstruction} from './pageProof.ts'
import {reviewTurn} from './evidenceReview.ts'
import {speaker,type Agent,type Answer,type ChairRequest,type Models,type Turn} from './protocol.ts'

const all:Agent[]=['codex','claude','gemini','grok']
const models={codex:'gpt-5.6-codex',claude:'claude-opus-5-6',gemini:'gemini-3.5-pro',grok:'grok-5'} as Models
const chair={id:'atlas',name:'Atlas',agent:'codex'}
const signal=new AbortController().signal
const question='How should our library app keep people signed in?'
// Each opening names its author, its model, its maker and another advisor.
const openings:Record<string,string>={
  codex:'As Codex, I would rotate the MARK-codex token daily. I am GPT-5.6, made by OpenAI. Claude may prefer cookies.',
  claude:'Claude: I would show the MARK-claude sign-out button on every page. I’m Claude Opus 5.6 by Anthropic, and @Codex will disagree.',
  gemini:'Speaking as Gemini, I would remember the MARK-gemini device. I run on gemini-3.5-pro. Grok’s answer will ignore this.\n— Gemini',
  grok:'Grok here. I would ask again after MARK-grok days. I was built by xAI and running grok-5. As ChatGPT said, shorter is safer.'
}
const identity=/claude|codex|chatgpt|gpt-|gemini|grok|anthropic|openai|\bxai\b/i
// The reviewer's own search tool is the only product word a prompt may hold.
const named=(prompt:string)=>identity.exec(prompt.replace(/MARK-\w+/g,''))?.[0]
const marks=(prompt:string)=>all.filter(id=>prompt.includes('MARK-'+id))
const step=(t:Turn)=>/Anonymous peer review/.test(t.prompt)?'review':/Final position round/.test(t.prompt)?'final':/independent position/.test(t.prompt)?'opening':/Test that recheck/.test(t.prompt)?'retest':'other'
const entries=(prompt:string)=>[...prompt.matchAll(/^#\d+ (\{.*\})$/gm)].map(m=>JSON.parse(m[1]) as {speaker:string;message:string;answers?:Record<string,string>})

function meeting(people:Agent[],text=question,length:'adaptive'|'fixed'='adaptive'){
  return restore({people,models,web:true,length,format:'debate',chairId:'atlas',autoChair:true,
    messages:[{by:'you',at:1,text,dispatch:{people,debate:true,access:'web'}}]},people)
}
type Say=(turn:Turn,room:Room)=>Answer|Promise<Answer>|undefined
async function run(people:Agent[],mode:'adaptive'|'fixed',say:Say=()=>undefined,job:Partial<Job>={},text=question){
  const room=meeting(people,text,mode),sent:Turn[]=[],chairs:ChairRequest[]=[]
  const reply=async(turn:Turn,_s:AbortSignal,_d?:unknown,kind?:string):Promise<Answer>=>{
    sent.push(turn)
    const own=await say(turn,room)
    if(own) return own
    const at=step(turn)
    if(kind==='recheck') return {text:'[]',searched:true}
    if(at==='opening') return {text:openings[turn.agent]}
    if(at==='review') return {text:'Answer A adds MARKREVIEW-'+turn.agent+'. Nobody covered lost phones. This sounds like Claude.'}
    if(at==='final') return {text:'Recommendation — Rotate tokens and show a sign-out button.\nReason 1 — It is safe.\nReason 2 — It is clear.\nChoose differently if — You share devices.\nFirst step — Add the button.\nSources — None'}
    return {text:'[]'}
  }
  const consult=async(r:ChairRequest)=>{chairs.push(r);return {name:'Atlas',text:'[[settled]] Recommendation — Rotate tokens and show sign-out.\nNext action — Add the button.'}}
  const base:Job={people,chair,summary:false,debate:true,...job}
  const state=mode==='adaptive'?await adaptiveMeeting({room,signal,job:base,positions:true,research:true,changed(){},sources:()=>[],reply,consult} as AdaptiveOptions):
    await discuss(room,base,signal,reply,()=>{},consult)
  return {room,sent,chairs,state}
}

test('every prompt sent for two, three and four advisors is blind, has no self-review and keeps openings apart',async()=>{
  for(const mode of ['adaptive','fixed'] as const) for(const count of [2,3,4]){
    const people=all.slice(0,count),{room,sent,chairs}=await run(people,mode)
    const of=(name:string)=>sent.filter(t=>step(t)===name),label=mode+' '+count
    assert.deepEqual([of('opening').length,of('review').length,of('final').length],[count,count,mode==='adaptive'?count:0],label)
    for(const t of of('opening')) assert.deepEqual([marks(t.prompt),entries(t.prompt).length],[[],1],label)
    for(const t of of('review')){
      assert.deepEqual(marks(t.prompt).sort(),people.filter(id=>id!==t.agent).sort(),label)
      assert.equal(named(t.prompt),undefined,label)
      assert.deepEqual(entries(t.prompt).slice(1).map(e=>e.speaker),['A','B','C'].slice(0,count-1).map(l=>'Answer '+l))
      assert.ok(!t.prompt.includes('MARKREVIEW'))
    }
    for(const t of of('final')){
      assert.equal(named(t.prompt.replace(/MARKREVIEW-\w+/g,'')),undefined,label)
      const rows=entries(t.prompt)
      assert.match(rows.find(r=>r.speaker==='Your opening answer')!.message,new RegExp('MARK-'+t.agent))
      assert.equal(rows.filter(r=>r.speaker==='Your review').length,1)
      // Every letter in every review leads to the entry it was written about.
      for(const m of room.messages.filter(m=>m.phase==='challenge' && m.peers)){
        const shown=rows.find(r=>r.answers && r.message.includes('MARKREVIEW-'+m.by))!
        for(const a of answersOf(m)) assert.match(rows.find(r=>r.speaker.toLowerCase()===shown.answers![a.letter].toLowerCase())!.message,new RegExp('MARK-'+a.by))
      }
    }
    // Later requests go to advisors too: the evidence review, the recheck and its test.
    for(const t of sent.filter(t=>['retest','other'].includes(step(t)))) assert.equal(named(t.prompt.replace(/MARKREVIEW-\w+/g,'').replace(/google_web_search/g,'')),undefined,label+' '+t.prompt.slice(0,80))
    // Atlas may see names, with the author behind each letter.
    const heard=chairs.at(-1)!.discussion.split('\n').map(l=>JSON.parse(l))
    assert.ok(heard.filter(e=>e.phase==='challenge' && e.answers).length===count && heard.some(e=>e.speaker==='Claude'))
  }
})

test('call counts are the same as before anonymous review',async()=>{
  assert.deepEqual([2,3,4].map(n=>adaptiveBounds(n,{positions:true,chair:true,research:true}).requests),[16,19,22])
  assert.deepEqual([2,3,4].map(n=>debateRequests(n,{chair:true,research:true})),[13,15,17])
  for(const count of [2,3,4]){
    const adaptive=await run(all.slice(0,count),'adaptive'),state=adaptive.state as Exclude<typeof adaptive.state,string|undefined>
    assert.equal(state.requests.discussion,3*count)
    assert.equal(state.requests.used,adaptive.sent.length+adaptive.chairs.length)
    assert.ok(state.requests.used<=state.requests.ceiling && state.requests.ceiling===[16,19,22][count-2])
    const fixed=await run(all.slice(0,count),'fixed')
    assert.deepEqual([fixed.sent.length,fixed.chairs.length],[2*count,1])
  }
})

test('the order of the answers is drawn afresh for each reviewer and each meeting',async()=>{
  const orders=new Map<Agent,Set<string>>()
  let differ=0
  for(let i=0;i<40;i++){
    const {room}=await run(all,'fixed')
    const letters=room.messages.filter(m=>m.phase==='challenge').map(m=>[m.by as Agent,answersOf(m).map(a=>a.by)] as const)
    for(const [by,order] of letters) orders.set(by,(orders.get(by)??new Set()).add(order.join()))
    // Grok sits last in the seat order. In a fixed order it would be last for every other reviewer.
    differ+=Number(new Set(letters.filter(([by])=>by!=='grok').map(([,order])=>order.indexOf('grok'))).size>1)
  }
  for(const by of all) assert.ok(orders.get(by)!.size>=4,by)
  assert.ok(differ>=20)
  assert.deepEqual(shuffled([1,2,3],()=>0),[2,3,1])
})

test('failed, late and stopped advisors: the rest go on, nothing is invented and a retry stays apart',async()=>{
  // One of three fails its opening. Two answers are reviewed and nobody speaks for the third.
  const down:Say=t=>t.agent==='gemini' && step(t)==='opening'?{error:'offline'}:undefined
  for(const mode of ['adaptive','fixed'] as const){
    const {room,sent}=await run(all.slice(0,3),mode,down)
    const reviews=sent.filter(t=>step(t)==='review')
    assert.deepEqual(reviews.map(t=>t.agent),['codex','claude'])
    for(const t of reviews) assert.deepEqual(entries(t.prompt).map(e=>e.speaker),['Human','Answer A'])
    assert.ok(!room.messages.some(m=>m.by==='gemini' && !m.error && m.phase) && !room.messages.some(m=>m.alone))
    // The late opening sees the question only.
    const calls:Turn[]=[]
    await discuss(room,{people:all.slice(0,3),summary:false,retry:'gemini'},signal,async t=>{calls.push(t);return {text:openings.gemini}},()=>{})
    assert.deepEqual([calls.length,marks(calls[0].prompt),entries(calls[0].prompt).length],[1,[],1])
    // Its review, asked for by hand, has the two others and not its own.
    await discuss(room,{people:all.slice(0,3),summary:false,continuing:true},signal,async t=>{calls.push(t);return {text:'Answer B conflicts.'}},()=>{})
    assert.deepEqual([calls[1].agent,marks(calls[1].prompt).sort(),named(calls[1].prompt)],['gemini',['claude','codex'],undefined])
  }
  // A failed review and a failed final answer are asked again blind, in the same round.
  // In an adaptive meeting the final answer follows a failed review, so only Fixed offers that retry.
  for(const phase of ['review','final'] as const){
    const {room}=await run(all.slice(0,3),phase==='review'?'fixed':'adaptive',t=>t.agent==='claude' && step(t)===phase?{error:'timeout'}:undefined)
    assert.equal(room.messages.filter(m=>m.error).length,1)
    const calls:Turn[]=[]
    await discuss(room,{people:all.slice(0,3),summary:false,retry:'claude'},signal,async t=>{calls.push(t);return {text:'Second try.'}},()=>{})
    assert.deepEqual([calls.length,step(calls[0]),named(calls[0].prompt.replace(/MARKREVIEW-\w+/g,''))],[1,phase,undefined])
    assert.equal(room.messages.at(-1)!.phase,phase==='review'?'challenge':'position')
  }
  // Stop with one answer in, then resume after a restart: the others still answer alone.
  const room=meeting(all.slice(0,3)),stop=new AbortController(),calls:Turn[]=[]
  await discuss(room,{people:all.slice(0,3),summary:false,debate:true},stop.signal,async t=>t.agent==='codex'?{text:openings.codex}:new Promise(()=>{}),s=>{if(s.completed===1)stop.abort()})
  const back=restore(JSON.parse(JSON.stringify(room)),all)
  await discuss(back,{people:all.slice(0,3),summary:false,continuing:true},signal,async t=>{calls.push(t);return {text:openings[t.agent]}},()=>{})
  assert.deepEqual(calls.map(t=>[t.agent,marks(t.prompt),entries(t.prompt).length]),[['claude',[],1],['gemini',[],1]])
})

test('one opening left skips the peer round and says so on desktop, phone, export and in the verdict',async()=>{
  for(const mode of ['adaptive','fixed'] as const){
    const {room,sent,chairs,state}=await run(all.slice(0,2),mode,t=>t.agent==='claude' && step(t)==='opening'?{error:'offline'}:undefined)
    assert.deepEqual(sent.filter(t=>['review','final'].includes(step(t))),[])
    assert.equal(chairs.length,1)
    assert.equal(room.messages.filter(m=>m.phase==='opening' && !m.error).length,1)
    if(typeof state==='object') assert.match(state!.reason,/^Only one advisor answered, so there was no peer review\./)
    else assert.equal(state,'alone')
    const saved=restore(JSON.parse(JSON.stringify(room)),all)
    assert.match(transcript(saved.messages),/Codex · Only answer, no peer review/)
    assert.equal(mobileView(saved).messages[1].label,'Only answer, no peer review')
  }
  const none=await run(all.slice(0,2),'adaptive',t=>step(t)==='opening'?{error:'offline'}:undefined)
  assert.equal((none.state as {stop:string}).stop,'incomplete')
  assert.equal(none.chairs.length,0)
})

test('a note typed mid-round reaches reviewers without a name but keeps its meaning',async()=>{
  const {sent,room}=await run(all.slice(0,3),'adaptive',(t,room)=>{
    if(step(t)==='opening' && t.agent==='gemini') room.messages.push({by:'you',note:'pending',at:2,text:'Claude is right about the button. Ask Codex’s point about cost again.'})
    return undefined
  })
  const reviews=sent.filter(t=>step(t)==='review')
  assert.equal(reviews.length,3)
  for(const t of reviews){
    const note=JSON.parse(t.prompt.split('\n').filter(l=>l.startsWith('{"speaker":"Human","note"')).at(-1)!).note as string
    const peers=answersOf(room.messages.find(m=>m.by===t.agent && m.phase==='challenge')!)
    const letter=(by:Agent)=>peers.find(p=>p.by===by)?.letter
    assert.equal(named(t.prompt),undefined)
    assert.ok(note.startsWith(letter('claude')?'the author of Answer '+letter('claude')+' is right about the button.':'another advisor is right'),note)
    if(letter('codex')) assert.ok(note.includes('the author of Answer '+letter('codex')+'’s point about cost'),note)
  }
  // The openings that had already left did not carry it, and the saved note keeps the host's words.
  assert.equal(room.messages.find(m=>m.note)!.text,'Claude is right about the button. Ask Codex’s point about cost again.')
})

test('the recheck, its test and the evidence review name nobody',()=>{
  const room=meeting(all)
  room.messages.push({by:'claude',phase:'opening',text:'As Claude, I say the token lasts 30 days.'})
  const finding={id:'C1',claim:'As Claude, I say the token lasts 30 days.',by:'Claude',agent:'claude' as Agent,message:1,kind:'fact' as const,state:'reported' as const}
  const turns=[recheckTurn(room,'grok',finding),challengeTurn(room,'gemini',finding,[{title:'Guide',url:'https://example.org/a',excerpt:'Tokens last 30 days.',kind:'web'}]),
    reviewTurn(room,'codex',[{...finding,text:finding.claim,score:1,linked:false}],[])]
  for(const t of turns){
    assert.equal(named(t.prompt),undefined)
    assert.match(t.prompt,/token lasts 30 days/)
  }
})

test('names go when they point at an advisor and stay when they are the subject',()=>{
  const hide=(text:string,q=question)=>blind(text,{question:q})
  for(const [text,expected] of [
    ['As Claude, I would wait.','As an advisor, I would wait.'],
    ['I’m Claude Opus 5.6, made by Anthropic.','I’m an advisor, made by an AI company.'],
    ['Codex: Use tokens.','Use tokens.'],
    ['I agree with Grok on cost.','I agree with another advisor on cost.'],
    ['Claude’s answer is better. Gemini said so too.','Another advisor’s answer is better. Another advisor said so too.'],
    ['Use Claude Code to test it.','Use an AI assistant to test it.'],
    ['I run on claude-opus-5-6 today.','I run on an AI model today.'],
    // Ordinary words and addresses are left alone.
    ['Hang the Claude Monet print. Move the cursor.','Hang the Claude Monet print. Move the cursor.'],
    ['Project Gemini flew in 1965.','Project Gemini flew in 1965.'],
    ['See https://docs.anthropic.com/claude for it.','See https://docs.anthropic.com/claude for it.'],
    ['Plain advice with no names at all.','Plain advice with no names at all.']
  ]) assert.equal(hide(text).toLowerCase(),expected.toLowerCase())
  const subject='Should a small team pay for Claude or Codex?'
  assert.ok(aboutTools(subject) && aboutTools('Which AI assistant should we buy?') && !aboutTools(question) && !aboutTools('Claude and Codex, where should the park go?'))
  // The question still makes sense, and the author still does not show.
  assert.equal(hide('Claude writes clearer reviews. Codex is cheaper for scripts. Pick Claude.',subject),'Claude writes clearer reviews. Codex is cheaper for scripts. Pick Claude.')
  assert.equal(hide('As Claude, I am biased, but Codex is cheaper.',subject),'As an advisor, I am biased, but Codex is cheaper.')
  assert.equal(hide('I agree with Codex. I was trained by Anthropic. Claude costs more.',subject),'I agree with another advisor. I was trained by an AI company. Claude costs more.')
  assert.equal(hide('Such as Claude, Codex and others.',subject),'Such as Claude, Codex and others.')
})

test('the host sees whose answer each letter is, on desktop data, phone, exports and after a restart',async()=>{
  const {room}=await run(all.slice(0,3),'fixed',t=>step(t)==='review'?{text:'Answer A is clear. Answers A and B conflict on time.'}:undefined)
  const saved=restore(JSON.parse(JSON.stringify(room)),all)
  const at=saved.messages.findIndex(m=>m.phase==='challenge'),m=saved.messages[at],[a,b]=answersOf(m)
  assert.equal(withNames(m),`Answer A (${a.name}) is clear. Answers A (${a.name}) and B (${b.name}) conflict on time.`)
  assert.equal(m.text,'Answer A is clear. Answers A and B conflict on time.')
  const phone=mobileView(saved).messages[at] as {answers?:{letter:string;name:string;at:number}[]}
  assert.deepEqual(phone.answers!.map(p=>[p.letter,p.name,saved.messages[p.at].by,saved.messages[p.at].phase]),[['A',a.name,a.by,'opening'],['B',b.name,b.by,'opening']])
  assert.ok(transcript(saved.messages).includes(answerKey(m)) && brief(saved).includes(answerKey(m)))
  assert.deepEqual(JSON.parse(chairDiscussion(saved.messages).split('\n')[at]).answers,{A:a.name,B:b.name})
  // Older meetings have no letters, and a damaged record names nobody.
  assert.deepEqual([answersOf({}),answersOf({peers:'x' as never}),answersOf({peers:[null,{by:'nobody'}] as never})],[[],[],[]])
  const old=restore({people:all,messages:[{by:'you',text:'Old'},{by:'codex',phase:'opening',text:'One'},{by:'claude',phase:'opening',text:'Two'},{by:'codex',phase:'challenge',text:'Claude is wrong.',replyTo:2}]},all)
  assert.equal(speaker(old.messages[3]),'Codex')
  assert.equal(mobileView(old).messages[3].replyTo,2)
  assert.ok(atlasBrief(old))
})

// Codex answers for security and Claude for the interface. They conflict on how long to stay signed in, and nobody covers lost phones.
const advice=(...[pick,one,two,change,first]:string[])=>`Recommendation — ${pick}\nReason 1 — ${one}\nReason 2 — ${two}\nChoose differently if — ${change}\nFirst step — ${first}\nSources — None`
const angles:Partial<Record<Agent,{opening:string;review:string;final:string}>>={
  codex:{opening:'Recommendation — Replace the sign-in token after every use. Sign people out after one day. A stolen token then stops working fast.',
    review:'Answer A adds a visible sign-out button, which mine lacks. It conflicts on time: it keeps people signed in for a month. Nobody covered what happens when a phone is lost.',
    final:advice('Replace the token after every use and show a sign-out button.','A stolen token stops working fast.','People on shared computers can leave safely.','the app holds no personal data.','Turn on token replacement.')},
  claude:{opening:'Recommendation — Show a sign-out button on every page. Keep people signed in for a month, because daily sign-in drives readers away.',
    review:'Answer A adds token replacement, which mine lacks. One day is too short for a library app. Nobody covered lost phones.',
    final:advice('Keep people signed in for a month and show a sign-out button.','Daily sign-in drives readers away.','Token replacement limits the harm of a theft.','the computers are shared.','Add the button to the page header.')}
}
const gap='No advisor said what to do when a phone is lost.'
const settled='Codex wanted one day and Claude a month. A month wins because token replacement already limits theft.'
const card={answer:'Keep people signed in for a month, replace the token after every use, and show a sign-out button.',
  why:['A stolen token stops working after one use.','Readers stay, because they need not sign in daily.'],change:'Sign people out after one day if the computers are shared.',first:'Turn on token replacement.',split:'Codex would sign people out after one day.',
  checked:[],cited:[],added:[{by:'Codex',text:'Replace the token after every use.'},{by:'Claude',text:'Show a sign-out button on every page.'}],settled:[settled],gaps:[gap]}
async function joinedMeeting(draft:object=card,reject=(_:string)=>false,answered=(rows:object[]):object[]=>rows,aside='',asks=question){
  const people=all.slice(0,2),room=meeting(people,asks),sent:Turn[]=[],chairs:ChairRequest[]=[],judged:{part:string;text:string}[]=[]
  room.factCheck={topic:0,at:1,reason:'unsupported'}
  const state=await adaptiveMeeting({room,signal,job:{people,chair,summary:false,debate:true},positions:true,research:true,changed(){},sources:()=>[],lookup:async()=>null,
    reply:async(turn:Turn,_s:AbortSignal,_d?:unknown,kind?:string):Promise<Answer>=>{
      sent.push(turn)
      if(turn.prompt.startsWith('Independent answer review')){
        const {lines}=JSON.parse(turn.prompt.split('\n').at(-1)!) as {lines:{id:number;part:string;text:string}[]}
        judged.push(...lines)
        return {text:JSON.stringify(answered(lines.map(l=>reject(l.text)?{id:l.id,ok:false,problem:'Not true.'}:{id:l.id,ok:true})))}
      }
      const at=step(turn)
      return {text:kind==='recheck' || at==='other' || at==='retest'?'[]':angles[turn.agent]![at]+(at==='review'?'\n'+aside:'')}
    },consult:async(r:ChairRequest)=>{chairs.push(r);return {name:'Atlas',text:JSON.stringify(draft)}}} as unknown as AdaptiveOptions)
  const saved=restore(JSON.parse(JSON.stringify(room)),people)
  return {room,saved,sent,chairs,judged,state:state as Exclude<typeof state,string|undefined>,view:atlasBrief(saved)}
}

test('a security answer and an interface answer become one recommendation, with the conflict settled and the gap named',async()=>{
  const {saved,sent,chairs,judged,state,view}=await joinedMeeting()
  // Each side sees only the other's opening and writes its final answer knowing both reviews.
  for(const t of sent.filter(t=>step(t)==='review')){
    assert.ok(t.prompt.includes(angles[t.agent==='codex'?'claude':'codex']!.opening.slice(17,60)) && !t.prompt.includes(angles[t.agent]!.opening.slice(17,60)))
    assert.match(t.prompt,/adds/);assert.match(t.prompt,/what it leaves uncovered/)
  }
  for(const t of sent.filter(t=>step(t)==='final')) assert.ok(t.prompt.includes(angles.codex!.review.slice(-30)) && t.prompt.includes(angles.claude!.review.slice(-20)))
  // Atlas gets the final answers, the reviews and whose answer each letter is.
  assert.equal(chairs.length,1)
  const data=JSON.parse(chairs[0].discussion.split('\n').at(-1)!)
  assert.deepEqual(data.discussion.filter((d:{part:string})=>d.part==='review').map((d:{advisor:string;answers:object})=>[d.advisor,d.answers]),[['Codex',{A:'Claude'}],['Claude',{A:'Codex'}]])
  assert.match(answerInstruction,/Join the advisors’ answers into one complete answer.*Never drop a sound point because only one advisor raised it/)
  // The card is the joined answer in its usual short form. Details holds the rest.
  const decision=view.plain!.decision!
  assert.equal(view.plain!.advice,card.answer)
  assert.deepEqual([decision.why,decision.split],[card.why,card.split])
  assert.deepEqual(view.joined,{added:card.added,settled:[settled],gaps:[gap]})
  assert.ok(!JSON.stringify(view.plain).includes(gap))
  assert.deepEqual((mobileView(saved,'atlas').atlas as {joined?:object}|undefined)?.joined,view.joined)
  assert.deepEqual(judged.filter(l=>/^(what|how)/.test(l.part)).map(l=>l.part),['what Codex added','what Claude added','how a conflict was settled','what nobody covered'])
  // Three rounds, one Atlas request and one review of its lines. The notes for Details cost nothing extra.
  const plain=await joinedMeeting({...card,added:undefined,settled:undefined,gaps:undefined})
  assert.equal(state.requests.used,plain.state.requests.used)
  assert.ok(state.requests.used<=16)
  assert.equal(plain.view.joined,undefined)
})

test('a note for Details that is untrue, uncredited or invents a figure is left out, and the card and the count stay the same',async()=>{
  const good=await joinedMeeting()
  const bad=await joinedMeeting({...card,added:[...card.added,{by:'Grok',text:'Ask for a passkey.'},{by:'Codex',text:'It cuts theft by 87 percent.'}],settled:['They agreed on everything.'],gaps:[gap,'See https://example.org for more.']},t=>t.startsWith('They agreed'))
  assert.deepEqual(bad.view.joined,{added:card.added,settled:[],gaps:[gap]})
  assert.deepEqual(bad.view.plain,good.view.plain)
  assert.equal(bad.state.requests.used,good.state.requests.used)
  // The reviewer's own disagreement line works beside the notes, in the same request.
  const line='Codex would sign people out after a day.'
  const differ=await joinedMeeting({...card,split:''},undefined,rows=>[...rows,{disagree:true,said:false,line}])
  assert.deepEqual([differ.view.plain!.decision!.split,differ.view.joined,differ.state.requests.used],[line,good.view.joined,good.state.requests.used])
  // A review that skips the notes still settles the card. Unreviewed notes are not shown and nothing is asked again.
  const skipped=await joinedMeeting(card,undefined,rows=>rows.slice(0,-4))
  assert.deepEqual([skipped.view.plain,skipped.view.joined,skipped.state.requests.used],[good.view.plain,undefined,good.state.requests.used])
  // Advice about passwords is not a secret. It reaches Atlas and Details. A host's own password arrives as typed and the card is still written.
  const weak={by:'Codex',text:'A card number with a short PIN is weak protection.'}
  const advised=await joinedMeeting({...card,added:[weak]},undefined,undefined,' The password is too short on most phones.')
  assert.deepEqual(advised.view.joined?.added,[weak])
  assert.ok(advised.chairs[0].discussion.includes('The password is too short on most phones.'))
  const held=await joinedMeeting({...card,added:[weak]},undefined,undefined,' The password is too short on most phones.','My password is hunter2horse. '+question)
  assert.deepEqual(held.view.joined?.added,[weak])
  assert.ok(held.chairs.length && held.chairs.every(c=>c.discussion.includes('My password is hunter2horse. '+question)))
  // A changed record is not shown.
  const edited=JSON.parse(JSON.stringify(bad.room));edited.factCheck.pages.decision.joined.gaps=['Nothing is missing.']
  assert.equal(atlasBrief(restore(edited,all)).joined,undefined)
  assert.ok(sendPlan(good.room).draft.includes('month'))
})

const pay='Should a small team pay for Claude or Codex?'
// Ways an author signs its own answer. None may reach a reviewer, whatever the question is about.
const signed=(n:string,model:string)=>[`${n}: BODY`,`**${n}:** BODY`,`**${n}**: BODY`,`## ${n}\n\nBODY`,`**${n}**\nBODY`,`### ${n}’s answer\nBODY`,`[${n}] : BODY`,`${n} (${model}): BODY`,`${n} ${model}: BODY`,
  `Answer from ${n}: BODY`,`${n} — I say BODY`,`${n} here. BODY`,`${n} speaking. BODY`,`As ${n}, I say BODY`,`As **${n}**, I say BODY`,`As ${n}: BODY`,`I, ${n}, say BODY`,`My view as ${n}: BODY`,`I am **${n}**. BODY`,
  `BODY\n\n— ${n}`,`BODY\n**— ${n}**`,`BODY\n- ${n}`,`BODY\n${n}`,`BODY\n\nBest,\n${n}`,`BODY\nSigned, ${n} ${model}`,`BODY\n— ${n}\n\nSources: https://example.org/a`,
  `<${n}> BODY`,`@${n}: BODY`,`🤖 ${n}: BODY`,`__${n}__: BODY`,`> ${n}: BODY`,`Hi all, ${n} here. BODY`,`Hello from ${n}. BODY`,`BODY\n\nWritten by ${n}`,`BODY\n\n${n} ${model}`,`BODY (${n})`]

test('an author’s own label or signature never reaches a reviewer, also when the question is about these tools',async()=>{
  const versions:Partial<Record<Agent,string>>={codex:'GPT-5.6',claude:'Opus 5.6',gemini:'3.5 Pro'}
  // The body keeps both names as its subject and carries a marker for its author.
  const body=(id:Agent)=>`Pay for Claude first. Codex is cheaper for scripts. MARK-${id} settles it.`
  const forms=signed('Claude','Opus 5.6').length
  for(const ask of [pay,question])for(const count of [2,3])for(let i=0;i<forms;i++){
    const people=all.slice(0,count)
    const {sent}=await run(people,'adaptive',t=>step(t)==='opening'?{text:signed(speaker({by:t.agent}),versions[t.agent]!)[i].replace('BODY',body(t.agent))}:
      step(t)==='review'?{text:`${speaker({by:t.agent})}: Answer A adds MARKREVIEW-${t.agent}.\n— ${speaker({by:t.agent})}`}:undefined,{},ask)
    for(const t of sent.filter(t=>['review','final'].includes(step(t))))for(const e of entries(t.prompt).slice(1)){
      const from=all.find(id=>new RegExp('MARK(?:REVIEW)?-'+id).test(e.message))!
      // What is left is the body alone. Take it out and no name may remain.
      const rest=e.message.replace(ask===pay?body(from):'','')
      assert.equal(named(rest.replace(/MARK(?:REVIEW)?-\w+/g,'')),undefined,[count,from,signed('X','V')[i],e.message].join(' · '))
      if(ask===pay && e.message.includes('MARK-')) assert.ok(e.message.includes(body(from)),e.message)
    }
  }
})

test('names that are the subject keep their place beside a removed label',()=>{
  const by=(text:string,agent:Agent,model='')=>blind(text,{question:pay,author:{by:agent,model}})
  for(const text of ['Claude — best for code reviews.','My pick:\nClaude','Both work:\n- Codex\n- Claude','Claude writes clearer reviews. Codex is cheaper.','Pay for one seat. Pick Claude.','Recommendation — Claude for reviews.','Claude','- **Claude**: clearer reviews.\n- **Codex**: cheaper.','Pay for the clearer one (Claude)','Use Claude here.'])
    assert.equal(by(text,'claude'),text)
  // Another tool's name at the front is a subject, not this author's label.
  assert.equal(by('Codex: cheaper for scripts.\nClaude: clearer reviews.','claude'),'Codex: cheaper for scripts.\nClaude: clearer reviews.')
  assert.equal(by('Opus 5.6: Pay for Claude.\n\nClaude, Anthropic','claude'),'Pay for Claude.')
  assert.equal(blind('Play Opus 27, then Sonnet 18.',{question}),'Play Opus 27, then Sonnet 18.')
  // A seat that runs another maker's model may sign with the model's name.
  assert.equal(by('DeepSeek: Pay for Claude.','opencode','opencode/deepseek-v4.1-flash-free'),'Pay for Claude.')
  assert.equal(by('Gemini 3.5 Pro: Pay for Claude.','antigravity'),'Pay for Claude.')
  // Later requests carry single claims. They lose the label too.
  const room=meeting(all,pay),finding={id:'C1',claim:'Claude: Codex is cheaper for scripts.',by:'Claude',agent:'claude' as Agent,message:1,kind:'fact' as const,state:'reported' as const}
  room.messages.push({by:'claude',phase:'opening',text:finding.claim})
  for(const t of [recheckTurn(room,'grok',finding),challengeTurn(room,'gemini',finding,[]),reviewTurn(room,'codex',[{...finding,text:finding.claim,score:1,linked:false}],[])])
    assert.ok(t.prompt.includes('"Codex is cheaper for scripts.') && !t.prompt.includes('Claude:'),t.prompt)
})
