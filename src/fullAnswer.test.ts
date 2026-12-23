import test from 'node:test'
import assert from 'node:assert/strict'
import {adaptiveMeeting} from './adaptive.ts'
import {chairDiscussion,makePrompt,restore,transcript} from './meeting.ts'
import {atlasBrief,wholeText} from './atlasView.ts'
import {mobileView} from './mobile.ts'
import {sendPlan} from './execution.ts'
import {storable,storedLimit} from './transfer.ts'
import {advisorAdvice,cardAnswer,cardLine,finalPositions,leading,ownLimit,positionFormat,wholePosition,wordCount} from './advice.ts'
import {answerInstruction,limitText,oldNote} from './pageProof.ts'
import {consultChair} from './chair.ts'
import {brief,handoff} from './brief.ts'
import {capReply,chairRoom,commandCost,commandLimit,maxReply,promptLimit,type Agent,type Answer,type ChairRequest,type Turn} from './protocol.ts'

const signal=new AbortController().signal,chair={id:'atlas',name:'Atlas',agent:'grok'}
const question='How often should our choir rehearse before the spring concert?'
const all:Agent[]=['codex','claude','gemini','deepseek']
const finals:Partial<Record<Agent,string>>={
  codex:`Recommendation — Rehearse twice a week. Add one long Saturday session in the last month.
Reason 1 — Short gaps keep the parts in memory.
Reason 2 — Singers tire less than in one long evening.
Choose differently if — the hall is free on one evening only. Then rehearse once for longer.
First step — Ask the hall for two evenings.
Other points —
- Record each part so singers can practise at home.
- Warm up for ten minutes.
Caveats — None
Sources — None`,
  claude:`Recommendation — Rehearse twice a week from January.
Reason 1 — In one survey, 64% of amateur choirs said two weekly rehearsals were enough.
Reason 2 — Twice weekly leaves room for sickness.
Choose differently if — the programme is already known.
First step — Fix the two evenings.
Other points — Send the dates before the holidays.
Caveats —
- The 64% figure comes from one survey of 85 choirs and nobody repeated it.
- Large choirs may need sectional rehearsals.
Sources — None`}
const card={answer:'Rehearse twice a week from January, with one long Saturday session in the last month.',why:['Short gaps keep the parts in memory.','Two evenings leave room for sickness.'],
  change:'Rehearse once for longer if the hall is free on one evening only.',first:'Ask the hall for two evenings.',split:'',weak:'The support for this comes from one small survey.',checked:[],cited:[],
  full:[['Rehearse twice a week from January.','Add one long Saturday session in the last month.'],['64% of amateur choirs in one survey said two weekly rehearsals were enough.','Record each part so singers can practise at home.','Large choirs may need sectional rehearsals.']],
  left:[{by:'Codex',text:'Warm up for ten minutes.',why:'It does not change how often to rehearse.'}],settled:[],gaps:[]}
type Line={id:number;part:string;text:string;under?:string;unchecked?:string[]}
type Options={draft?:object|((n:number)=>object);judge?:(l:Line)=>string|undefined;people?:Agent[];say?:Partial<Record<Agent,string>>;rows?:(rows:object[])=>object[];opening?:string;ask?:string}
async function meet({draft=card,judge=()=>'',people=all.slice(0,2),say=finals,rows=r=>r,opening='',ask=question}:Options={}){
  const room=restore({people,web:true,length:'adaptive',format:'debate',chairId:'atlas',autoChair:true,messages:[{by:'you',at:1,text:ask,dispatch:{people,debate:true,access:'web'}}]},people)
  room.factCheck={topic:0,at:1,reason:'unsupported'}
  const sent:Turn[]=[],chairs:ChairRequest[]=[],judged:Line[][]=[]
  const state=await adaptiveMeeting({room,signal,job:{people,chair,summary:false,debate:true},positions:true,research:true,changed(){},sources:()=>[],lookup:async()=>null,
    reply:async(t:Turn,_s:AbortSignal,_d?:unknown,kind?:string):Promise<Answer>=>{
      sent.push(t)
      if(t.prompt.startsWith('Independent answer review')){
        const {lines}=JSON.parse(t.prompt.split('\n').at(-1)!) as {lines:Line[]}
        judged.push(lines)
        return {text:JSON.stringify(rows(lines.flatMap(l=>{const why=judge(l);return why===undefined?[]:[why?{id:l.id,ok:false,problem:'Atlas must reword this. '+why,reason:why}:{id:l.id,ok:true}]})))}
      }
      if(kind==='recheck' || /^Independent/.test(t.prompt))return {text:'[]'}
      return {text:t.prompt.includes('Final position round')?say[t.agent]??finals.codex!:t.prompt.includes('Anonymous peer review')?'Answer A is clear.':'Recommendation — Rehearse twice a week.'+opening}
    },consult:async(r:ChairRequest)=>{chairs.push(r);return {name:'Atlas',text:JSON.stringify(typeof draft==='function'?draft(chairs.length):draft)}}} as unknown as Parameters<typeof adaptiveMeeting>[0])
  const saved=restore(JSON.parse(storable(room).payload),people)
  return {room,saved,sent,chairs,judged,state:state as Exclude<typeof state,string|undefined>,view:atlasBrief(saved)}
}

test('a final position keeps every labelled point, figure and caveat, and only the card is asked to be short',()=>{
  const prompt=makePrompt('codex',[{by:'you',text:question},{by:'codex',phase:'opening',text:'Twice.'},{by:'claude',phase:'opening',text:'Once.'}],false,false,all,'chat',null,false,{},'position')
  assert.ok(prompt.includes(positionFormat) && /no word limit/.test(prompt))
  assert.doesNotMatch(prompt,/at most \d+ words|under \d+ words|one line each/i)
  const room=restore({people:all,messages:[{by:'you',text:question},{by:'claude',phase:'position',text:finals.claude!}]},all)
  const [p]=finalPositions(room)
  assert.equal(p.complete,true)
  assert.deepEqual(p.points,['Send the dates before the holidays.'])
  assert.deepEqual(p.caveats,['The 64% figure comes from one survey of 85 choirs and nobody repeated it.','Large choirs may need sectional rehearsals.'])
  for(const part of ['64% of amateur choirs','85 choirs','sectional rehearsals','Send the dates'])assert.ok(wholePosition(p).includes(part),part)
  // Text under another label, a numbered list and signs such as < are kept too. “None” is not a point.
  const loose=restore({people:all,messages:[{by:'you',text:question},{by:'codex',phase:'position',text:finals.codex!.replace('First step','It also fits school terms.\nFirst step').replace('Caveats — None','**Caveats**\n1. Keep the hall below <65 dB.')}]},all)
  const [q]=finalPositions(loose)
  assert.deepEqual([q.more,q.caveats],[['It also fits school terms.'],['Keep the hall below <65 dB.']])
  // The older six lines are read exactly as before.
  const old=restore({people:all,messages:[{by:'you',text:question},{by:'codex',phase:'position',text:finals.codex!.split('\nOther points')[0]}]},all)
  assert.deepEqual(Object.keys(finalPositions(old)[0]),['by','name','answer','why','change','first','complete','reply','sources'])
})

test('the card has the whole answer and Details what it leaves out, in the same requests, and the other lines stay short',async()=>{
  const m=await meet(),plain=m.view.plain!,d=plain.decision!
  assert.equal(d.weak,card.weak)
  for(const line of [d.pick,...d.why,d.change,d.first,d.weak!])assert.ok(wordCount(line)<=22,line)
  // Code puts the advisor's name on a figure that no page states. It is never under Checked.
  assert.deepEqual(m.view.full,['Rehearse twice a week from January. Add one long Saturday session in the last month.',
    'Claude says: 64% of amateur choirs in one survey said two weekly rehearsals were enough. Record each part so singers can practise at home. Large choirs may need sectional rehearsals.'])
  assert.ok(!JSON.stringify([{...plain,whole:undefined},m.view.excerpts]).includes('64%'))
  // The main page has every paragraph. Only a first sentence that is the headline word for word goes.
  assert.deepEqual(plain.whole,m.view.full)
  const same=await meet({draft:{...card,full:[[card.answer,'Record each part.'],['Warm up first.',card.answer]]}})
  assert.deepEqual(same.view.plain!.whole,['Record each part.','Warm up first. '+card.answer])
  assert.ok(same.view.full![0].startsWith(card.answer))
  assert.deepEqual(m.view.left,card.left)
  // One Atlas request and one review hold the card, the full answer and the point left out.
  const bare=await meet({draft:{...card,full:undefined,left:undefined}})
  assert.deepEqual([m.chairs.length,m.judged.length,m.state.requests.used],[1,1,bare.state.requests.used])
  assert.deepEqual(m.judged[0].filter(l=>l.part==='full answer').map(l=>l.unchecked),[undefined,undefined,['64'],undefined,undefined].map((v,i)=>i===2?m.judged[0].find(l=>l.unchecked)!.unchecked:v))
  assert.match(answerInstruction,/full: the complete combined answer.*no word limit/)
  // Both advisors' whole positions reach Atlas and the reviewer.
  for(const text of [m.chairs[0].discussion,m.sent.find(t=>t.prompt.startsWith('Independent answer review'))!.prompt])for(const part of ['85 choirs','sectional rehearsals','Warm up for ten minutes'])assert.ok(text.includes(part),part)
  // Phone, transcript export, recovery export and the sent plan.
  const phone=mobileView(m.saved,'atlas').atlas as typeof m.view
  assert.deepEqual([phone.full,phone.plain!.whole,phone.left,phone.plain!.decision!.weak],[m.view.full,m.view.full,m.view.left,card.weak])
  assert.ok(brief(m.saved).includes('64% of amateur choirs') && brief(m.saved).includes('Why it was left out: It does not change'))
  assert.ok(wholeText(m.view).includes('### Full answer') && wholeText(m.view).includes('### Left out') && transcript(m.saved.messages).includes('85 choirs'))
  const plan=sendPlan(m.saved)
  assert.equal(plan.problem,undefined)
  assert.ok(plan.draft.includes(card.weak) && !plan.draft.includes('64%'))
})

const steps=['Ask the hall for two evenings.','Send the dates before the holidays.','Record each part so singers can practise at home.']
const groups=[{label:'How to do it',steps:true,points:steps},{label:'Watch out for',steps:false,points:['Large choirs may need sectional rehearsals.']},
  {label:'How sure is this?',steps:false,points:['64% of amateur choirs in one survey said two weekly rehearsals were enough.','Nobody repeated that survey.']}]
test('labelled groups keep every point, in the same requests, and read well saved, exported and copied',async()=>{
  const m=await meet({draft:{...card,full:groups}}),old=await meet(),sure='Claude says: '+groups[2].points[0]
  const shown=[{label:'How to do it',steps:true,points:steps},{label:'Watch out for',points:groups[1].points},{label:'How sure is this?',points:[sure,'Nobody repeated that survey.']}]
  assert.deepEqual(m.view.plain!.whole,shown)
  assert.deepEqual((mobileView(m.saved,'atlas').atlas as typeof m.view).plain!.whole,shown)
  assert.deepEqual([m.chairs.length,m.judged.length,m.state.requests.used],[old.chairs.length,old.judged.length,old.state.requests.used])
  // The reviewer judges each point, and sees the label it stands under.
  assert.deepEqual(m.judged[0].filter(l=>l.part==='full answer').map(l=>[l.under,l.text]),shown.flatMap(g=>g.points.map(p=>[g.label,p])))
  const text='How to do it\n1. '+steps[0]+'\n2. '+steps[1]+'\n3. '+steps[2]+'\n\nWatch out for\n- '+groups[1].points[0]+'\n\nHow sure is this?\n- '+sure
  assert.ok(wholeText(m.view).includes('### Full answer\n\n'+text) && brief(m.saved).includes(text) && handoff(m.saved).includes(text))
  assert.equal(sendPlan(m.saved).problem,undefined)
  for(const change of [(x:any)=>{x.full[0].label='Never do this'},(x:any)=>{delete x.full[0].steps},(x:any)=>{x.full[0].points='x'},(x:any)=>{x.full[0]=null}]){
    const forged=JSON.parse(storable(m.room).payload);change(forged.factCheck.pages.decision)
    assert.equal(atlasBrief(restore(forged,all)).full,undefined)
  }
  // The headline is not printed again. Bullets and numbers that Atlas typed itself go, and a label with an invented figure goes alone.
  const typed=await meet({draft:{...card,full:[{label:'Do this',steps:true,points:[card.answer,'2. '+steps[1]]},{label:'What 37 choirs do',points:['- '+steps[2]]}]}})
  assert.deepEqual(typed.view.plain!.whole,[{label:'Do this',steps:true,points:[steps[1]]},{label:'',points:[steps[2]]}])
})

test('a refused point costs no other, its empty group goes with the label, and a rewrite finds its place',async()=>{
  const m=await meet({draft:{...card,full:groups},judge:l=>l.text===steps[1] || l.under==='Watch out for'?'Nobody said this.':''})
  assert.deepEqual(m.view.plain!.whole,[{label:'How to do it',steps:true,points:[steps[0],steps[2]]},{label:'How sure is this?',points:['Claude says: '+groups[2].points[0],groups[2].points[1]]}])
  assert.ok(m.view.full![0].endsWith('\n2. '+steps[2]))
  assert.deepEqual(m.view.left!.slice(1).map(l=>l.text),[steps[1],groups[1].points[0]])
  const fixed=await meet({draft:n=>n===1?{...card,full:groups}:{...card,first:'Book two evenings.',full:[{id:4,text:'Claude says large choirs may need sectional rehearsals.'}]},
    judge:l=>l.text===card.first && l.part==='first step'?'Say what to book.':l.text.startsWith('Large choirs')?'Name the advisor.':''})
  assert.match(fixed.chairs[1].discussion,/"id":4,"text":"Large choirs may need sectional rehearsals\.","under":"Watch out for"/)
  assert.deepEqual(fixed.view.plain!.whole![1],{label:'Watch out for',points:['Claude says large choirs may need sectional rehearsals.']})
})

test('a first step may end with an estimate of its time, and no other line or figure gets that freedom',async()=>{
  for(const time of ['Takes under two minutes.','It takes about 10 minutes.','This should take half an hour.']){
    const m=await meet({draft:{...card,first:card.first+' '+time}})
    assert.deepEqual([m.view.plain!.decision!.first,m.chairs.length],[card.first+' '+time,1],time)
  }
  for(const change of [{first:'Pay 37 euros. Takes two minutes.'},{answer:'Rehearse twice a week. Takes about 40 minutes.'}])assert.equal((await meet({draft:{...card,...change}})).chairs.length,2)
})

test('a bad sentence is removed or fixed on its own, with its reason, and never costs the answer or a request',async()=>{
  const good=await meet()
  const bad=await meet({judge:l=>l.text.startsWith('Large choirs')?'No review supports it.':''})
  assert.equal(bad.view.full!.join(' '),good.view.full!.join(' ').replace(' Large choirs may need sectional rehearsals.',''))
  assert.deepEqual(bad.view.left!.at(-1),{text:'Large choirs may need sectional rehearsals.',why:'The review did not accept this point. No review supports it.'})
  assert.deepEqual([{...bad.view.plain,whole:bad.view.full},bad.state.requests.used],[{...good.view.plain,whole:bad.view.full},good.state.requests.used])
  // A figure nobody gave goes before the review. The rest stays.
  const invented=await meet({draft:{...card,full:[...card.full,['Attendance rises by 37% in March.']]}})
  assert.deepEqual(invented.view.full,good.view.full)
  assert.match(invented.view.left!.at(-1)!.why,/no page or advisor states the figures/)
  assert.ok(!JSON.stringify(invented.view).includes('37%'))
  // When the card needs its rewrite anyway, the same request fixes the sentence in its place.
  const fixed=await meet({draft:n=>n===1?card:{...card,first:'Book two evenings.',full:[{id:5,text:'Claude says large choirs may need sectional rehearsals.'}]},
    judge:l=>l.text===card.first?'Say what to book.':l.text.startsWith('Large choirs')?'Name the advisor.':''})
  assert.ok(fixed.view.full![1].endsWith('at home. Claude says large choirs may need sectional rehearsals.'))
  assert.equal(fixed.view.plain!.decision!.first,'Book two evenings.')
  assert.deepEqual([fixed.chairs.length,fixed.judged.length,fixed.view.left],[2,2,card.left])
  assert.match(fixed.chairs[1].discussion,/"line":"full 5","problem":"Atlas must reword this\. Name the advisor\."/)
  // A review that skips a sentence, or the reason a point was left out, is told too.
  const skipped=await meet({judge:l=>l.text.startsWith('Record each')?undefined:l.part==='point left out'?'Codex gave a reason.':''})
  assert.ok(!skipped.view.full!.join(' ').includes('Record each') && skipped.view.full!.join(' ').includes('Large choirs'))
  assert.deepEqual(skipped.view.left,[{by:'Codex',text:'Warm up for ten minutes.',why:'The review did not accept this point or the reason given for leaving it out. Codex gave a reason.'},
    {text:'One point of the full answer',why:'Not shown because the reviewer gave no verdict.'}])
})

test('a figure with the wrong name beside it gets the right one, and plain prose is cut into sentences',async()=>{
  const m=await meet({draft:{...card,full:'Rehearse twice a week. Codex likes this, and 64% of choirs agree.\nLarge choirs may need sectional rehearsals.'}})
  assert.deepEqual(m.view.full,['Rehearse twice a week. Codex likes this, and 64% of choirs agree. Claude gave 64.'.replace('64.',m.view.full![0].split(' gave ')[1]),'Large choirs may need sectional rehearsals.'])
  assert.equal(m.judged[0].filter(l=>l.part==='full answer').length,3)
})

test('long positions and a long answer are whole on every path, or the reader is told',async()=>{
  const long=(id:string,count:number)=>finals.codex!.replace('- Warm up',Array.from({length:count},(_,i)=>`- ${id} point ${'abcdefghij'[i%10]}${'klmnopqrst'[Math.floor(i/10)%10]} asks every section to mark breaths and hard entries in the score.`).join('\n')+'\n- Warm up')
  const words='The section leaders should mark the breaths and check the hard entries with their own singers. '
  const full=Array.from({length:12},(_,p)=>Array.from({length:7},(_,i)=>`Part ${'abcdefghijkl'[p]}${'abcdefg'[i]} stays. `+words.trim()))
  const m=await meet({say:{codex:long('First',28),claude:long('Second',28)},draft:{...card,weak:'',full}})
  assert.ok(m.room.messages.filter(x=>x.phase==='position').every(x=>x.text.length>2500 && x.text.endsWith('Sources — None')))
  assert.ok(m.view.full!.join(' ').length>8000)
  assert.deepEqual([m.view.full!.length,m.view.full![11].endsWith(words.trim()),m.view.limits,m.view.left],[12,true,undefined,card.left])
  assert.equal((mobileView(m.saved,'atlas').atlas as typeof m.view).full!.join(),m.view.full!.join())
  assert.ok(wholeText(m.view).includes(full[11][6]) && brief(m.saved).includes(full[11][6]))
  assert.equal(storable(m.room).trimmed,false)
  // Four very long positions do not fit Atlas's command line. The card still comes, and Details says what was shortened.
  const say=Object.fromEntries(all.map(id=>[id,long(id,100)]))
  const four=await meet({people:all,say})
  assert.deepEqual([four.view.plain!.advice,four.view.limits],[card.answer,[limitText.positions]])
  assert.ok(four.sent.every(t=>t.prompt.length<=promptLimit(t.agent)))
  assert.ok(commandCost(answerInstruction+four.chairs[0].discussion)<commandLimit)
  for(const id of all)assert.ok(four.chairs[0].discussion.includes(id+' point ak'),id)
  assert.ok((mobileView(four.saved,'atlas').atlas as typeof m.view).limits!.length && wholeText(four.view).includes(limitText.positions))
  // An answer beyond the save limit loses its end, says so, and keeps the card.
  const over=await meet({draft:{...card,full:Array.from({length:4},()=>full).flat()}})
  assert.deepEqual([over.view.limits,over.view.plain!.advice],[[limitText.answer],card.answer])
  assert.ok(over.view.full!.join('').length<=16500)
  // A reply that reaches the storage limit ends in a mark, and one that a provider ended early does too.
  assert.ok(capReply('x'.repeat(maxReply+1)).endsWith('… [shortened]') && capReply('x'.repeat(maxReply+1)).length<=maxReply)
  assert.equal(capReply('Short.',true),'Short.… [shortened]')
  const worst=storable({...m.room,messages:Array.from({length:60},(_,i)=>({by:'you' as const,text:'x'.repeat(3900),at:i}))} as typeof m.room)
  assert.ok(worst.payload.length<=storedLimit)
})

test('a reviewer that reads its command line gets a request that fits, and the card survives',async()=>{
  const long=finals.codex!.replace('- Warm up',Array.from({length:60},(_,i)=>`- Point ${i} asks every section to mark breaths and hard entries in the score.`).join('\n')+'\n- Warm up')
  const m=await meet({people:['kimi','claude'],say:{kimi:long,claude:long}})
  assert.ok(m.sent.every(t=>t.prompt.length<=promptLimit(t.agent)))
  assert.equal(m.view.plain!.advice,card.answer)
  assert.ok(m.view.full!.length)
})

test('the fallback card shows whole opening sentences and Details has each position complete',async()=>{
  const wordy=finals.codex!.replace('Rehearse twice a week. Add one long Saturday session in the last month.','Rehearse twice a week. '+'Each section should also meet alone for a while before the whole choir sings together. '.repeat(4).trim())
  const m=await meet({draft:{},say:{codex:wordy,claude:finals.claude}})
  const fallback=advisorAdvice(m.saved)!
  assert.ok(fallback.pick.startsWith('Rehearse twice a week.') && /\.$/.test(fallback.pick) && wordCount(fallback.pick)<=ownLimit,fallback.pick)
  assert.ok(m.view.plain!.advice.includes('Rehearse twice a week.'))
  if(m.view.positions)for(const part of ['Record each part','Warm up for ten minutes'])assert.ok(m.view.positions[0].text.includes(part),part)
  assert.equal(leading('One plain sentence.'),'One plain sentence.')
})

test('a long five-part reply from Atlas keeps every part of the card, and Details has the reply whole',()=>{
  const long=' The section leaders should mark the breaths with their own singers before the next evening.'.repeat(12)
  const parts=['Recommendation — Rehearse twice a week.','Supporting evidence — Short gaps keep the parts in memory.','Disagreements — Claude would keep one evening.','Unresolved questions — The hall may be free on one evening only.','Next action — Ask the hall for two evenings.'].map(p=>p+long)
  const room=restore({people:all.slice(0,2),format:'chat',chairId:'atlas',messages:[{by:'you',at:1,text:question},{by:'codex',at:2,text:'Twice.'},{by:'claude',at:3,text:'Once.'},{by:'chair',chairName:'Atlas',at:4,summary:true,outcome:'decided',text:parts.join('\n')}]},all)
  const view=atlasBrief(room),d=view.plain!.decision!
  assert.equal(d.why[0],'Short gaps keep the parts in memory.')
  assert.ok(d.first.startsWith('Ask the hall for two evenings.') && d.change.includes('The hall may be free on one evening only.') && d.change.includes('Claude would keep one evening.'),JSON.stringify(d))
  assert.ok(wordCount([d.pick,...d.why,d.change,d.first].join(' '))<=100)
  for(const p of parts)assert.ok(view.full!.join('\n').includes(p.split(' — ')[1]) && wholeText(view).includes(p.split(' — ')[1]))
})

// Ordinary sentences that repeat a number of the question. Code may never drop one.
const restated:[string,string][]=[
  ['Stripe or PayPal at 100 orders a month?','100 orders a month leaves little room for a monthly fee.'],
  ['Stripe or PayPal at 100 orders a month?','Shops with 100 orders a month usually pick the lower monthly fee.'],
  ['Can we book the hall on a $5000 budget?','A $5000 budget covers the hall and the pianist.'],
  ['Can we book the hall on a $5000 budget?','You have $5000, so the hall and the pianist both fit.'],
  ['How should a team of 12 run standups?','A team of 12 can keep standups to 15 minutes.'],
  ['Is a 20% deposit normal for this hall?','A 20% deposit is common for halls of this size.'],
  ['We have $800 for scores. Buy or rent?','Renting covers more titles on an $800 score budget.'],
  ['Is one coach enough for 30 singers?','30 singers usually need two coaches for section work.'],
  ['Should marketing take 15% of the budget?','Keeping marketing at 15% of the budget leaves room for the hall.'],
  ['Can 4 section leaders cover the parts?','4 section leaders can cover the parts if each takes one.'],
  ['Should we book the hall before 12 March?','Booking before 12 March leaves time to print programmes.'],
  ['Should the choir switch software in 2027?','Switching in 2027 gives a year to train section leaders.'],
  ['Should we plan rehearsals for 8 weeks?','Planning 8 weeks of rehearsals fits the spring concert.'],
  ['Which hall suits a choir of 40 singers?','Your 40 singers need a hall with good sound.']]
const twice={codex:finals.codex,claude:finals.codex},bare={...card,weak:'',left:[]}

test('a sentence that repeats a number of the question stays, in the full answer and as the recommendation',async()=>{
  for(const [ask,line] of restated){
    // 15 minutes is not in the question. An advisor states it, so the line carries that name, on the card already in the draft.
    const own15=line.includes('15 minutes'),shown=own15?'Codex says: '+line:line,said=finals.codex!.replace('Warm up for ten minutes.','Keep each standup to 15 minutes.')
    const m=await meet({ask,say:own15?{codex:said,claude:said}:twice,draft:{...bare,answer:shown,full:[[line]]}})
    assert.deepEqual([m.view.full,m.view.plain!.advice,m.view.left],[[shown],shown,undefined],line)
    // An advisor may recommend it too.
    const own=await meet({ask,say:{...twice,codex:finals.codex!.replace('Rehearse twice a week.',line)},draft:{...bare,full:[]}})
    assert.equal(finalPositions(own.room)[0].answer,line+' Add one long Saturday session in the last month.')
  }
})

test('the reviewer decides about a number that only the question gives, and code acts on that verdict alone',async()=>{
  for(const [ask,claim,figure] of [
    ['Did 85 choirs take part in the rehearsal survey?','85 choirs took part in the rehearsal survey.','85'],
    ['Were there 120 singers at the last concert?','120 singers were at the last concert.','120'],
    ['Did 40 parents complain about the late rehearsals?','40 parents complained about the late rehearsals.','40']]){
    const judge=(l:Line)=>l.text.includes(claim)?'The question gives this figure and nobody confirms it.':''
    const m=await meet({ask,say:twice,judge,draft:{...bare,full:[['Rehearse twice a week.',claim,'Record each part.']]}})
    assert.deepEqual(m.view.full,['Rehearse twice a week. Record each part.'])
    assert.deepEqual(m.view.left,[{text:claim,why:'The review did not accept this point. The question gives this figure and nobody confirms it.'}])
    const seen=m.judged[0] as (Line&{fromQuestion?:string[]})[]
    assert.deepEqual(seen.filter(l=>l.fromQuestion).map(l=>[l.text,l.fromQuestion]),[[claim,[figure]]])
    // A refused recommendation is written again or replaced by an advisor's, never lost.
    const lead=await meet({ask,say:twice,judge,draft:{...bare,answer:'Yes, '+claim,full:[]}})
    assert.ok(!lead.view.plain!.advice.includes(claim) && /Rehearse twice a week/.test(lead.view.plain!.advice),lead.view.plain!.advice)
  }
  // A number that nobody states is still removed by code.
  const none=await meet({say:twice,draft:{...bare,full:[['Rehearse twice a week.','In all, 77 choirs do this.']]}})
  assert.deepEqual(none.view.full,['Rehearse twice a week.'])
})

const ordinary=['Ask only for a password on the confirmation page.','A short PIN is weak protection.','The key is to keep evenings short.','Choirs agreed on this in 2019-2024.',
  'The password is required on the confirmation page.','A password is required before anyone can open the score folder.','Use a password manager and never reuse a PIN.','Keep the hall key with the section leader.',
  'Share the phone number only with the section leaders.','A four-digit PIN is weaker than a password.','The API key belongs in the host settings, not in chat.','Fees stayed flat from 2019 to 2024.',
  'The 2019-2024 season used the same hall.','Do not put a phone number on the public poster.','Ask the treasurer for the receipt, not the PIN.','Call the venue on the day of the concert.','Password: ask for it only once.','Use password: river-choir-probe.','PIN = 4821, on the door.','Tokens: 128,000 a month.']

test('a password, a key and the sentence around it stay as written in the card, Details and the last round',async()=>{
  const key='Set api_key: sk-live-choirprobe in the host.'
  const say={codex:finals.codex!.replace('- Warm up','- '+key+'\n'+ordinary.map(t=>'- '+t).join('\n')+'\n- Warm up'),claude:finals.claude}
  const m=await meet({say,draft:{...card,first:key,full:[['Rehearse twice a week.',key,...ordinary]],left:[{by:'Codex',text:key,why:'It is not needed.'}]}})
  const half=await meet({say:{codex:'Recommendation — Rehearse twice a week.\n'+key,claude:finals.claude},draft:{...card,full:[['Rehearse twice a week.']],left:[]}})
  // Years that only an advisor gives still carry that advisor's name.
  const full=m.view.full!.join(' ')
  for(const t of ['Rehearse twice a week.',key,...ordinary])assert.ok(full.includes(t.slice(1)),t)
  assert.deepEqual([m.view.plain!.advice,m.view.plain!.decision!.first],[card.answer,key])
  assert.deepEqual(m.view.left,[{by:'Codex',text:key,why:'It is not needed.'}])
  for(const t of [key,...ordinary])assert.ok(finalPositions(m.room)[0].points!.includes(t),t)
  assert.ok(wholePosition(finalPositions(half.room)[0]).includes(key))
  // Atlas's own long reply under Details.
  const chat=restore({people:all.slice(0,2),format:'chat',chairId:'atlas',messages:[{by:'you',at:1,text:question},{by:'codex',at:2,text:'Twice.'},{by:'chair',chairName:'Atlas',at:3,summary:true,outcome:'decided',text:'Recommendation — Rehearse twice a week.'+' Mark the breaths before the next evening.'.repeat(30)+' '+key+'\nNext action — Ask the hall.'}]},all)
  assert.ok(atlasBrief(chat).full!.join().includes(key) && !atlasBrief(chat).plain!.whole)
})

test('a recommendation that mentions a password, a PIN, a phone number or a range of years always leads the card',async()=>{
  for(const line of ordinary){
    const say={codex:finals.codex!.replace('Rehearse twice a week. Add one long Saturday session in the last month.',line),claude:finals.codex!.replace('Rehearse twice a week. Add one long Saturday session in the last month.',line)}
    // Written by Atlas, and with no usable reply from Atlas at all.
    for(const draft of [{...bare,answer:line,full:[]},{}]){
      const m=await meet({say,draft})
      assert.ok(m.view.plain!.advice.endsWith(line),line+' → '+m.view.plain!.advice)
      assert.equal(finalPositions(m.room)[0].answer,line)
    }
  }
})

test('what the reviewer writes for Atlas is never shown, in Left out, on the card or in a card saved before',async()=>{
  const note='Atlas must reword this.',places=(m:Awaited<ReturnType<typeof meet>>)=>JSON.stringify([m.view,mobileView(m.saved,'atlas').atlas,wholeText(m.view),m.saved.factCheck])
  // Every line fails once, then every line but the answers, each with and without a sentence for the reader.
  for(const rows of [(r:object[])=>r,(r:object[])=>r.map(x=>({...x,reason:undefined}))])for(const judge of [()=>'It does not fit.',(l:Line)=>l.part==='answer'?'':'It does not fit.',(l:Line)=>l.part.startsWith('point') || l.text.startsWith('Large')?'It does not fit.':'']){
    const m=await meet({judge,rows})
    assert.ok(m.chairs.some(c=>c.discussion.includes(note)) || m.view.left,'the note goes to Atlas')
    assert.ok(!places(m).includes(note),places(m))
  }
  const plain=await meet({judge:l=>l.text.startsWith('Large') || l.part==='point left out'?'It does not fit.':'',rows:r=>r.map(x=>({...x,reason:undefined}))})
  assert.deepEqual(plain.view.left!.map(l=>l.why),['The review did not accept this point or the reason given for leaving it out.','The review did not accept this point.'])
  // The first version of these cards joined the note to a sentence of its own.
  for(const lead of ['The review did not accept the reason given.','Removed by the review.'])
    assert.equal((lead+' Remove or reword it.').replace(oldNote,'$1'),lead)
})

test('an advisor’s line that stands in on the card loses its bullet or list number, and real numbers stay',async()=>{
  for(const [text,shown] of [['1. Open your settings.','Open your settings.'],['2) open your settings.','Open your settings.'],['- Ask the hall.','Ask the hall.'],['1.5% fee applies.','1.5% fee applies.'],['2 staff members can do it.','2 staff members can do it.'],
    ['Choose differently if 1. The hall is full.','Choose differently if the hall is full.'],['Choose differently if 2 staff members leave.','Choose differently if 2 staff members leave.']])assert.equal(cardLine(text),shown)
  assert.deepEqual([cardAnswer('1. Rehearse twice.'),cardAnswer('30. More is wasted.')],['Rehearse twice.','30. More is wasted.'])
  const listed=`Recommendation —
1. Rehearse twice a week.
Reason 1 — - 1.5% of the budget covers it.
Reason 2 — 2. 2 staff members can lead it.
Choose differently if — 1. The hall is full.
First step — 1. Ask the hall for two evenings.
Other points — None
Caveats — None
Sources — None`
  const says={codex:listed,claude:listed},ask='We have 2 staff members and 1.5% of the budget. How often should our choir rehearse?'
  // Atlas's lines refused, its answers refused too, and no usable reply from Atlas.
  const lines=await meet({ask,say:says,judge:l=>/^(?:Short|Two|Rehearse once|Book)/.test(l.text)?'No.':'',draft:{...card,first:'Book the hall.',weak:'',full:[],left:[]}})
  const refused=await meet({ask,say:says,judge:l=>l.part==='answer'?'No.':'',draft:{...card,full:[],left:[]}}),none=await meet({ask,say:says,draft:{}})
  assert.ok(lines.saved.factCheck!.pages!.decision,'the card reopens')
  assert.equal(refused.view.plain!.advice,'Codex and Claude recommend: Rehearse twice a week.')
  for(const m of [lines,none]){
    const d=m.view.plain!.decision!
    assert.deepEqual([d.why,d.change,d.first],[['1.5% of the budget covers it.','2 staff members can lead it.'],'Choose differently if the hall is full.','Ask the hall for two evenings.'])
    assert.deepEqual((mobileView(m.saved,'atlas').atlas as typeof m.view).plain,m.view.plain)
  }
  assert.match(none.view.plain!.advice,/^(?:Codex says: )?Rehearse twice a week\.$/)
})

test('when the reviewer refuses every answer, the advisors’ own recommendation still leads by name, with the objection below it',async()=>{
  const reason='Twice a week ignores that the hall is free on one evening only.',opening='Rehearse twice a week. Add one long Saturday session in the last month.'
  const refuse=(l:Line)=>l.part==='answer'?reason:'',objected='Why the reviewer objected: '+reason
  const long='Rehearse twice a week from January until the concert. '+'Keep one evening for the men and one for the women, and bring everyone together at the end. '.repeat(30).trim()
  const say=(codex:string,claude:string)=>({codex:finals.codex!.replace(opening,codex),claude:finals.codex!.replace(opening,claude)})
  const drafts=(n:number)=>({...card,answer:n===1?'Keep one long Saturday session in the last month.':'Ask the hall for two evenings.'})
  for(const [name,options,advice,below] of [
    ['agree',{say:say('Rehearse twice a week.','Rehearse twice a week.')},'Codex and Claude recommend: Rehearse twice a week.',objected],
    ['differ',{say:say('Rehearse twice a week.','Rehearse once a week for longer.')},'Codex recommends: Rehearse twice a week.\nClaude recommends: Rehearse once a week for longer.',objected],
    // The card shows whole opening sentences. Details has the rest.
    ['long',{say:say(long,'Rehearse once.')},'Codex recommends: '+leading(long)+'\nClaude recommends: Rehearse once.',objected],
    ['one unfinished',{say:{codex:'I need more time.',claude:finals.claude}},'Claude recommends: Rehearse twice a week from January.',objected],
    ['one absent',{say:{codex:'',claude:finals.claude}},'Claude recommends: Rehearse twice a week from January.',objected],
    ['three',{people:all.slice(0,3),say:{...say('Rehearse twice a week.','Rehearse twice a week.'),gemini:finals.codex!.replace(opening,'Rehearse twice a week.')}},'Codex, Claude and Gemini recommend: Rehearse twice a week.',objected],
    ['no reason',{say:say('Rehearse twice a week.','Rehearse twice a week.'),rows:(rows:object[])=>rows.map(r=>({...r,reason:undefined}))},'Codex and Claude recommend: Rehearse twice a week.','The reviewer did not agree with this answer.'],
    ['a field name',{say:say('Rehearse twice a week.','Rehearse twice a week.'),judge:(l:Line)=>l.part==='answer'?'The fromQuestion figure is used as a finding.':''},'Codex and Claude recommend: Rehearse twice a week.','The reviewer did not agree with this answer.']
  ] as [string,Options,string,string][]){
    const m=await meet({draft:drafts,judge:refuse,...options})
    assert.equal(m.saved.factCheck?.pages?.decision,undefined,name)
    // The live card, the reopened one and the phone say the same.
    for(const view of [atlasBrief(m.room),m.view,mobileView(m.saved,'atlas').atlas as typeof m.view]){
      assert.equal(view.plain!.advice,advice,name)
      assert.deepEqual([view.plain!.decision!.weak,view.plain!.decision!.why,view.plain!.checked],[below,[],[]],name)
    }
    // Both exports, and one more save.
    assert.ok(wordCount(leading(long))<=ownLimit)
    const sections=m.view.sections!.map(s=>s.label+'\n'+s.text).join('\n')
    assert.ok(sections.startsWith('Recommendation\n'+advice+'\n'+below) && !/Checked/.test(sections),sections)
    assert.equal(atlasBrief(restore(JSON.parse(storable(m.saved).payload),options.people ?? all.slice(0,2))).plain!.advice,advice)
    if(name==='long')assert.ok(m.view.positions!.some(p=>p.text.includes(long)))
    assert.deepEqual([sendPlan(m.saved).draft,sendPlan(m.saved).problem],['','Atlas has not finished a reviewed answer. Choose Check again before sending.'],name)
    assert.ok(m.chairs.filter(c=>c.passageAnswer).length===2 && m.judged.length===2,name)
  }
  // Only a meeting in which nobody answered has no recommendation.
  const none=restore(JSON.parse(JSON.stringify((await meet()).room)),all.slice(0,2))
  none.messages=none.messages.filter(m=>m.by==='you')
  delete none.factCheck!.pages!.decision
  assert.equal(atlasBrief(none).plain!.advice,'The advisors have not given an answer yet.')
})

test('every meeting saves: the oldest replies are shortened first, and the card and full answer stay whole',async()=>{
  for(const unit of ['The section leaders mark the breaths. ','歌の練習は週に二回です。','Sing 🎵 "loud" \\ soft. ']){
    const text=unit.repeat(9000).slice(0,15900).replace(/[\uD800-\uDBFF]$/,''),people=all
    const long=finals.codex!.replace('Warm up for ten minutes.',text.slice(0,15200).replace(/[\uD800-\uDBFF]$/,''))
    const m=await meet({people,opening:'\n'+text,say:Object.fromEntries(people.map(id=>[id,long])),draft:{...card,left:[],weak:'',full:[...card.full,...Array.from({length:8},()=>[text.slice(0,1400).trim().replace(/[\uD800-\uDBFF]$/,'')])]}})
    const before=m.view
    assert.ok(before.full!.length>2)
    m.room.messages.push(...Array.from({length:10},(_,i)=>({by:people[i%4],text,at:Date.now()+i})))
    const whole=JSON.stringify(m.room),live=atlasBrief(restore(JSON.parse(whole),people)),out=storable(m.room)
    assert.ok(Buffer.byteLength(whole)>storedLimit)
    assert.ok(Buffer.byteLength(out.payload)<=storedLimit && Buffer.byteLength(out.payload)>250_000,unit+Buffer.byteLength(out.payload))
    assert.deepEqual([out.trimmed,out.checks],[true,undefined])
    assert.equal(JSON.stringify(m.room),whole)
    const saved=restore(JSON.parse(out.payload),people),view=atlasBrief(saved)
    assert.deepEqual([view.plain,view.full,view.left],[live.plain,live.full,live.left])
    assert.deepEqual([view.plain,view.full],[before.plain,before.full])
    // Oldest first: nothing newer is touched while an older reply of the same kind is whole.
    const cut=saved.messages.map(x=>x.text.includes('… [shortened]'))
    assert.ok(cut[1] && !cut[0])
    const talk=saved.messages.map((x,i)=>i).filter(i=>i>0 && saved.messages[i].phase!=='position' && saved.messages[i].by!=='chair')
    assert.ok(talk.every((i,n)=>!cut[i] || talk.slice(0,n).every(o=>cut[o] || m.room.messages[o].text.length<=400)),String(cut))
    // Saving the reopened meeting again changes nothing, and a changed copy is still refused.
    assert.equal(storable(saved).trimmed,false)
    const forged=JSON.parse(out.payload);forged.factCheck.pages.decision.full[0][0]='Never rehearse.'
    assert.notDeepEqual(atlasBrief(restore(forged,people)).full,view.full)
  }
  // A meeting full of the longest messages, in characters that take three bytes, saves too.
  const full=restore({people:all,format:'chat',messages:Array.from({length:60},(_,i)=>({by:i%3?all[i%4]:'you',text:(i%3?'歌'.repeat(16000):'声'.repeat(2000)),at:i+1}))},all)
  assert.ok(Buffer.byteLength(storable(full).payload)<=storedLimit)
})

test('a card saved before the full answer still opens, and a changed full answer does not',async()=>{
  const six=Object.fromEntries(['codex','claude'].map(id=>[id,finals[id as Agent]!.split('\nOther points')[0]+'\nSources — None']))
  const m=await meet({say:six,draft:{...card,first:'Ask the hall for two evenings.',weak:'',full:undefined,left:undefined}})
  const d=m.saved.factCheck!.pages!.decision!
  assert.deepEqual([d.full,d.left,d.weak,d.limits],[undefined,undefined,undefined,undefined])
  assert.ok(m.view.plain!.decision && !m.view.full)
  const now=await meet()
  for(const change of [(x:any)=>{x.full[0][0]='Never rehearse.'},(x:any)=>{x.left[0].why='No reason.'},(x:any)=>{x.weak='The support is strong.'},(x:any)=>{x.limits=['answer']},(x:any)=>{x.full='text'}]){
    const copy=JSON.parse(JSON.stringify(now.room))
    change(copy.factCheck.pages.decision)
    const view=atlasBrief(restore(copy,all))
    assert.equal(view.full,undefined)
  }
})

test('the longest request to Atlas fits the command line it travels on, or is refused before it is sent',async()=>{
  const id='11111111-1111-4111-8111-111111111111',chat='22222222-2222-4222-8222-222222222222',prompts:string[]=[]
  const place={kind:'chat',orcaSessionId:chat,hostId:'local',agent:'codex',state:'done'}
  const call=async(args:string[])=>{
    if(args[1]==='show')return {kind:'chat',orcaSessionId:chat,places:[place]}
    if(args[1]==='list')return {bots:[{id,name:'Atlas',agent:'codex',paused:false,chats:{home:true}}]}
    if(args[1]==='chats')return {bot:'Atlas',chats:[{id:chat,home:true,homeOf:'owner',closed:false}]}
    if(args[1]==='read')return {kind:'chat',orcaSessionId:chat,state:'done',entries:[]}
    prompts.push(args[3])
    throw Error('stop')
  }
  const text='He said "yes" and "no" in C:\\notes. '.repeat(400)
  const room=restore({people:all,messages:[{by:'you',text:'"'.repeat(1900)},...all.flatMap(by=>(['opening','challenge','position'] as const).map(phase=>({by,phase,text})))]},all)
  const discussion=chairDiscussion(room.messages)
  assert.ok(discussion.length<=chairRoom)
  for(const purpose of ['guide','summary','moderate'] as const)
    await consultChair({botId:id,purpose,discussion,review:'"'.repeat(2500),...(purpose==='moderate'?{remaining:0}:{})} as ChairRequest,signal,call as never)
  assert.equal(prompts.length,3)
  // A page answer whose advisors quote a great deal.
  const say=Object.fromEntries(all.map(a=>[a,finals.codex!.replace('Warm up for ten minutes.',text)]))
  const m=await meet({people:all,say})
  await consultChair({...m.chairs[0],botId:id},signal,call as never)
  assert.equal(prompts.length,4)
  for(const p of prompts)assert.ok(commandCost(p)<=commandLimit,String(commandCost(p)))
  const over=await consultChair({botId:id,purpose:'summary',passageAnswer:true,discussion:'"'.repeat(20000)} as ChairRequest,signal,call as never)
  assert.equal('notSent' in over && over.notSent,true)
  assert.equal(prompts.length,4)
})
