import { assert, test } from 'orca/testing'
import { atlasBrief, detailNote, evidenceLine, leadLimit, readResearch, shorten, sourceDate, summaryWords, unsafeNote, wordLimit } from './atlasView.ts'
import { planSections } from './brief.ts'
import { restore } from './meeting.ts'
import type { Message } from './protocol.ts'

// Synthetic meetings only. Each fixture mirrors a state the concise view must not misreport.
const ask:Message={by:'you',text:'Where should we hold the spring book swap?',at:1}
const views:Message[]=[
  {by:'codex',phase:'opening',text:'The library has step-free access.',at:2},
  {by:'claude',phase:'opening',text:'The park is free but weather dependent.',at:3}
]
const chair=(text:string,extra:Partial<Message>={}):Message=>({by:'chair',chairName:'Atlas',text,at:9,...extra})
const decided=chair(['Recommendation — Hold it at the library on Saturday.',
  'Supporting evidence — Observed: step-free access.\nObserved: seats 80.\nAssumed: the room is free that weekend.',
  'Disagreements — Claude prefers the park because it costs nothing.',
  'Unresolved questions — The booking fee could change the decision.',
  'Next action — Reserve the room.'].join('\n'),{summary:true,outcome:'decided'})
const room=(messages:Message[],extra:Record<string,unknown>={})=>restore({messages:structuredClone(messages),...extra},[])
const count=(text:string)=>text.split(/\s+/).filter(Boolean).length
const visible=(brief:ReturnType<typeof atlasBrief>)=>JSON.stringify([brief.text,brief.provisional,brief.reasons,brief.caveats,brief.next])

test('concise brief leads with the completed recommendation and needs no input',()=>{
  const brief=atlasBrief(room([ask,...views,decided]))
  assert.equal(brief.kind,'answer')
  assert.equal(brief.heading,'Recommendation')
  assert.equal(brief.goal,ask.text)
  assert.equal(brief.by,'Atlas')
  assert.equal(brief.source,3)
  assert.equal(brief.text,'Hold it at the library on Saturday.')
  assert.equal(brief.shortened,false)
  assert.deepEqual(brief.reasons,['Observed: step-free access.','Observed: seats 80.','Assumed: the room is free that weekend.'])
  assert.deepEqual(brief.caveats,[{label:'Open question',text:'The booking fee could change the decision.'},
    {label:'Disagreement',text:'Claude prefers the park because it costs nothing.'}])
  assert.deepEqual(brief.next,{kind:'step',text:'Reserve the room.'})
  assert.equal(brief.input,'none')
  assert.equal(brief.note,'')
})

test('concise brief reports nothing that the answer did not say',()=>{
  const brief=atlasBrief(room([ask,...views,chair('Recommendation — The library.',{summary:true,outcome:'decided'})]))
  assert.equal(brief.text,'The library.')
  assert.deepEqual(brief.reasons,[])
  assert.deepEqual(brief.caveats,[])
  assert.equal(brief.next,undefined)
  assert.equal(brief.input,'none')
  // Placeholders for absent sections stay out of the short view.
  assert.ok(!visible(brief).includes('No separate'))
  const plain=atlasBrief(room([ask,...views,chair('Go with the library. It is the only step-free venue.',{summary:true,outcome:'open'})]))
  assert.equal(plain.heading,'Recommendation')
  assert.equal(plain.text,'Go with the library. It is the only step-free venue.')
  // A passing chair comment is not a recommendation.
  const comment=atlasBrief(room([ask,...views,chair('Compare the two venues on cost first.',{outcome:'open'})]))
  assert.equal(comment.kind,'none')
  assert.equal(comment.text,'')
  const review=atlasBrief(room([ask,...views,chair('Compare the two venues on cost first.',{outcome:'open',phase:'synthesis'})]))
  assert.equal(review.heading,'Chair review')
  assert.equal(review.text,'Compare the two venues on cost first.')
  assert.equal(review.input,'unknown')
  const labelled=atlasBrief(room([ask,...views,chair('Next step — Reserve the room.',{summary:true,outcome:'decided'})]))
  assert.equal(labelled.text,'')
  assert.equal(labelled.heading,'Chair review')
  assert.deepEqual(labelled.next,{kind:'step',text:'Reserve the room.'})
  assert.deepEqual([labelled.note,labelled.plain?.advice,labelled.plain?.decision?.first],['','No explicit recommendation was recorded in this answer.','Reserve the room.'])
})

test('concise brief keeps a long answer within the limit without dropping its conditions',()=>{
  const filler=Array.from({length:14},(_,i)=>'Point '+(i+1)+' covers access, seating, parking, power and cleaning for the venue.').join(' ')
  const late='Do this only if the lease allows weekend events.'
  const plainLate='Volunteers can bring folding tables.'
  const evidence=['Observed: A.','Observed: B.','Observed: C.','Observed: D.','Assumed: prices hold until March.']
  const text='Recommendation — Hold it at the library. '+filler+' '+late+' '+plainLate+
    '\nSupporting evidence — '+evidence.join('\n')+'\nNext action — Reserve the room.'
  const brief=atlasBrief(room([ask,...views,chair(text,{summary:true,outcome:'decided'})]))
  const original=planSections(chair(text,{summary:true,outcome:'decided'}))[0].text
  assert.ok(count(original)>wordLimit)
  assert.ok(brief.shortened)
  // One budget covers the answer, reasons, caveats, next step and note together.
  assert.ok(summaryWords(brief)<=wordLimit,String(summaryWords(brief)))
  assert.ok(count(brief.text.replace(/ …$/,''))<=leadLimit)
  assert.ok(brief.text.startsWith('Hold it at the library. '))
  assert.ok(brief.text.endsWith(' …'))
  // Shown text is an exact prefix of the answer that ends on a sentence.
  const shown=brief.text.replace(/ …$/,'')
  assert.ok(original.startsWith(shown))
  assert.ok(shown.endsWith('.'))
  assert.ok(!brief.text.includes(late))
  assert.ok(brief.caveats.some(c=>c.label==='Also noted' && c.text===late))
  assert.ok(!brief.caveats.some(c=>c.text===plainLate))
  // The conditional reason outranks a plain one. Reasons keep their original order.
  assert.deepEqual(brief.reasons,[evidence[0],evidence[1],evidence[4]])
  assert.deepEqual(brief.next,{kind:'step',text:'Reserve the room.'})
  // Only detail was left out. The full answer has its own button, so the card adds no note.
  assert.equal(brief.note,'')
  // Every finished answer uses the one approved card, with its conditions kept.
  assert.deepEqual(brief.plain?.decision?.why,[evidence[0],evidence[4]])
  assert.match(brief.plain?.decision?.change??'',/Do this only if the lease allows weekend events/)
  assert.equal(brief.plain?.decision?.first,'Reserve the room.')
  assert.deepEqual([brief.plain?.label,brief.plain?.checked,brief.plain?.step],['',[],''])
  // The full answer is still one click away, unchanged.
  assert.equal(brief.sections[0].text,original)
})

test('shortening never cuts inside a word and keeps a qualified tail',()=>{
  const long=Array.from({length:130},(_,i)=>'word'+i).join(' ')+' unless the venue cancels.'
  const cut=shorten(long)
  assert.equal(count(cut.text.replace(/ …$/,'')),wordLimit)
  assert.ok(cut.text.startsWith('word0 word1 '))
  assert.ok(cut.text.endsWith('word99 …'))
  assert.equal(cut.kept.length,1)
  assert.ok(cut.kept[0].endsWith('unless the venue cancels.'))
  const short='Choose the library. It costs 3.5 times less, e.g. on weekends.'
  assert.equal(cut.cut,true)
  assert.deepEqual(shorten(short),{text:short,shortened:false,cut:false,kept:[]})
  assert.deepEqual(shorten('  '),{text:'',shortened:false,cut:false,kept:[]})
})

test('concise brief says so when decision-critical conditions cannot fit the budget',()=>{
  const condition=(n:number)=>'Condition '+n+' applies only if the council confirms the permit, the insurer accepts the venue and the caretaker is on site.'
  const conditions=Array.from({length:8},(_,i)=>condition(i+1))
  const text='Recommendation — Hold it at the library. '+conditions.join(' ')+
    '\nSupporting evidence — Observed: seats 80.\nDisagreements — Claude prefers the park because it costs nothing.\nNext action — Do not book before the permit is confirmed.'
  const brief=atlasBrief(room([ask,...views,chair(text,{summary:true,outcome:'decided'})]))
  assert.ok(summaryWords(brief)<=wordLimit,String(summaryWords(brief)))
  assert.ok(brief.note.endsWith(unsafeNote))
  // What is shown is verbatim, in order, and the recommendation itself is never dropped.
  assert.ok(brief.text.startsWith('Hold it at the library.'))
  const kept=brief.caveats.filter(c=>c.label==='Also noted').map(c=>c.text)
  assert.ok(kept.length>=1 && kept.length<conditions.length)
  assert.deepEqual(kept,conditions.filter(c=>kept.includes(c)))
  // Nothing is lost. The full answer holds every condition.
  for(const item of conditions) assert.ok(brief.sections[0].text.includes(item))
  // A single sentence too long to show whole is cut at a word and flagged the same way.
  const run=atlasBrief(room([ask,chair('Recommendation — '+Array.from({length:140},(_,i)=>'word'+i).join(' ')+' unless it rains.',{summary:true,outcome:'decided'})]))
  assert.ok(summaryWords(run)<=wordLimit)
  assert.ok(run.note.endsWith(unsafeNote))
  // A question too long for the brief is flagged rather than trusted in part.
  const asked=atlasBrief(room([ask,chair(Array.from({length:12},(_,i)=>'Detail '+(i+1)+' matters to the choice of venue and date.').join(' ')+' Which budget applies to you?',{outcome:'waiting'})]))
  assert.equal(asked.kind,'question')
  assert.ok(summaryWords(asked)<=wordLimit)
  assert.ok(asked.note.endsWith(unsafeNote))
})

test('concise brief stays within one budget for every fixture shape',()=>{
  const section=(label:string,size:number)=>label+' — '+Array.from({length:size},(_,i)=>label.split(' ')[0]+' item '+(i+1)+' is noted here.').join('\n')
  for(const size of [1,3,6,12,20]) for(const outcome of ['decided','open','research'] as const){
    const text=['Recommendation',' Supporting evidence','Disagreements','Unresolved questions','Next action'].map(l=>section(l.trim(),size)).join('\n')
    const brief=atlasBrief(room([ask,...views,chair(text,{summary:true,outcome,phase:'synthesis'})]))
    assert.ok(summaryWords(brief)<=wordLimit,outcome+' '+size+' '+summaryWords(brief))
    assert.ok(brief.text,'lead kept '+outcome+' '+size)
  }
})

test('concise brief asks the pending clarification and nothing else',()=>{
  const question=chair('Before deciding I need one detail.\nWhich budget applies to you?',{outcome:'waiting'})
  const brief=atlasBrief(room([ask,...views,question]))
  assert.equal(brief.kind,'question')
  assert.equal(brief.heading,'Your input needed')
  assert.equal(brief.text,'Before deciding I need one detail.\nWhich budget applies to you?')
  assert.deepEqual(brief.next,{kind:'reply',text:''})
  assert.equal(brief.input,'needed')
  assert.equal(brief.provisional,'')
  const mixed=atlasBrief(room([ask,...views,chair('Unresolved questions — Which budget applies to you?\nRecommendation — The library, for now.',{outcome:'waiting'})]))
  assert.equal(mixed.text,'Which budget applies to you?')
  assert.equal(mixed.provisional,'The library, for now.')
  assert.ok(!mixed.caveats.some(c=>c.label==='Open question'))
})

test('a superseded Atlas question or answer is never shown as current',()=>{
  const question=chair('Which budget applies to you?',{outcome:'waiting'})
  const reply:Message={by:'you',text:'We have 200 dollars.',at:10}
  for(const [last,heading,word] of [[question,'Earlier question','Which budget'],[decided,'Earlier answer','library on Saturday']] as const){
    const brief=atlasBrief(room([ask,...views,last,reply]))
    assert.equal(brief.kind,'earlier')
    assert.equal(brief.heading,heading)
    assert.equal(brief.text,'')
    assert.equal(brief.input,'unknown')
    assert.equal(brief.next?.kind,'refresh')
    assert.ok(!visible(brief).includes(word))
    assert.match(brief.note,/not shown as current/)
    // The earlier text stays available behind the labelled expansion only.
    assert.ok(JSON.stringify(brief.sections).includes(word))
    assert.equal(brief.source,3)
  }
  const late=atlasBrief(room([ask,...views,{...decided,earlierReview:true}]))
  assert.equal(late.kind,'earlier')
  assert.equal(late.text,'')
  const advisor=atlasBrief(room([ask,...views,decided,{by:'codex',text:'One more point about parking.',at:11}]))
  assert.equal(advisor.kind,'earlier')
})

test('concise brief shows blocked meetings as blocked',()=>{
  const research=chair('Research required — Verify drainage at the north park.\nRecommendation — North park.',{outcome:'research'})
  const brief=atlasBrief(room([ask,...views,research]))
  assert.equal(brief.kind,'research')
  assert.equal(brief.heading,'To verify')
  assert.equal(brief.text,'Verify drainage at the north park.')
  assert.equal(brief.provisional,'North park.')
  assert.equal(brief.input,'unknown')
  assert.equal(brief.next,undefined)
  const failed:Message={by:'chair',chairName:'Atlas',text:'The chair did not respond.',error:true,at:12}
  const none=atlasBrief(room([ask,...views,failed]))
  assert.equal(none.kind,'none')
  assert.match(none.note,/latest request failed/)
  const after=atlasBrief(room([ask,...views,decided,failed]))
  assert.equal(after.kind,'earlier')
  assert.equal(after.text,'')
  assert.match(after.note,/latest request failed/)
  assert.ok(!visible(after).includes('library on Saturday'))
})

test('a saved status label does not invent, hide or settle anything',()=>{
  const plain=atlasBrief(room([ask,...views,decided]))
  const waiting=atlasBrief(room([ask,...views,decided],{state:'waiting'}))
  assert.deepEqual(waiting,plain)
  const marked=atlasBrief(room([ask,...views,chair('Which budget applies to you?',{outcome:'waiting'})],{state:'decided'}))
  assert.equal(marked.input,'needed')
  assert.notEqual(marked.heading,'Recommendation')
  const flagged=atlasBrief(room([ask,...views,decided],{state:'research'}))
  assert.deepEqual(flagged,plain)
})

test('concise brief starts empty and follows only the current topic',()=>{
  assert.equal(atlasBrief(room([])).kind,'empty')
  const open=atlasBrief(room([ask,...views]))
  assert.equal(open.kind,'none')
  assert.equal(open.source,-1)
  assert.equal(open.note,'')
  const next:Message={by:'you',text:'/topic Which caterer should we use?',newTopic:true,at:20}
  const fresh=atlasBrief(room([ask,...views,decided,next]))
  assert.equal(fresh.goal,next.text)
  assert.equal(fresh.kind,'none')
  assert.ok(!JSON.stringify(fresh).includes('library'))
})

test('concise brief carries no private or internal meeting data',()=>{
  const value=room([ask,...views,decided],{notes:'PRIVATE_NOTE',projectId:'PRIVATE_PROJECT',pins:[1],
    usage:[{name:'PRIVATE_USAGE',model:'PRIVATE_MODEL',requests:1,failed:0,tokens:1,reported:0,priced:0}],
    research:{status:'ready',sources:[{title:'PRIVATE_SOURCE',kind:'project',excerpt:'PRIVATE_EXCERPT'}]}})
  const text=JSON.stringify(atlasBrief(value))
  assert.ok(!/PRIVATE_/.test(text))
  assert.ok(!('research' in atlasBrief(value)))
})

test('research evidence is checked before it is drawn',()=>{
  assert.equal(readResearch(undefined),undefined)
  assert.equal(readResearch({status:'done',sources:[]}),undefined)
  assert.deepEqual(readResearch({status:'searching'}),{status:'searching',sources:[]})
  const partial=readResearch({status:'partial',note:'  Two pages   did not load. ',sources:[
    {title:'Venue guide',kind:'web',url:'https://example.org/guide',date:'2026-11-03',excerpt:'Seats 80.'},
    {title:'Last year’s decision',kind:'project',date:'2025-04-18',stale:true,url:'file:///C:/private/notes.md'},
    {title:'Scripted',kind:'web',url:'javascript:alert(1)'},
    {title:'Plain',kind:'web',url:'http://example.org/'},
    {title:'Signed',kind:'web',url:'https://user:pass@example.org/'},
    {title:'',kind:'web'},{title:'Other',kind:'internal'},null,'text'
  ]})!
  assert.equal(partial.note,'Two pages did not load.')
  assert.deepEqual(partial.sources,[
    {title:'Venue guide',kind:'web',url:'https://example.org/guide',date:'2026-11-03',excerpt:'Seats 80.'},
    {title:'Last year’s decision',kind:'project',date:'2025-04-18',stale:true},
    {title:'Scripted',kind:'web'},{title:'Plain',kind:'web'},{title:'Signed',kind:'web'}
  ])
  assert.equal(evidenceLine(partial),'Partial evidence · 5 sources · unverified · 1 may be outdated')
  assert.equal(evidenceLine({status:'searching',sources:[]}),'Checking sources…')
  assert.equal(evidenceLine({status:'ready',sources:[]}),'No sources found')
  assert.equal(evidenceLine({status:'ready',sources:[{title:'Public',kind:'web'}]}),'1 source returned · unverified')
  assert.equal(evidenceLine({status:'ready',sources:[{title:'Local',kind:'project'}]}),'1 source returned')
  assert.equal(evidenceLine({status:'unavailable',sources:[]}),'Unavailable')
  assert.equal(evidenceLine({status:'cancelled',sources:[partial.sources[1]]}),'Cancelled · 1 source kept · 1 may be outdated')
  const many=readResearch({status:'ready',sources:Array.from({length:80},(_,i)=>({title:'S'+i,kind:'web',excerpt:'x'.repeat(900)}))})!
  assert.equal(many.sources.length,50)
  assert.equal(many.sources[0].excerpt?.length,600)
})

test('source dates are shown as given and never invented',()=>{
  assert.deepEqual(sourceDate(undefined),{text:'Undated'})
  assert.deepEqual(sourceDate('2026-11-03','en-US'),{text:'Nov 3, 2026',iso:'2026-11-03'})
  assert.deepEqual(sourceDate('2026-11-03T23:30:00-08:00','en-US'),{text:'Nov 3, 2026',iso:'2026-11-03'})
  assert.deepEqual(sourceDate('2026-02-31','en-US'),{text:'2026-02-31'})
  assert.deepEqual(sourceDate('last spring'),{text:'last spring'})
})
