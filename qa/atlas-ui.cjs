// Concise meeting brief on isolated fixtures. Desktop renderer, real desktop panel and loopback phone tab.
// No app connection, provider, external page, live meeting or stored user data. Previews go to a temporary folder.
const {chromium}=require('playwright')
const {readFileSync,mkdirSync}=require('node:fs')
const {stripTypeScriptTypes}=require('node:module')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const assert=require('node:assert/strict')
const {atlasBrief,countWords,detailNote,leadLimit,summaryWords,wordLimit}=require('../src/atlasView.ts')
const {openViewer}=require('../src/mobile.ts')
const {restore}=require('../src/meeting.ts')
const {registerMeetingStore}=require('../src/meetingStore.ts')

const src=name=>join(__dirname,'..','src',name)
const out=process.env.ATLAS_PREVIEW_DIR || join(tmpdir(),'nexus-atlas-ui','previews')
mkdirSync(out,{recursive:true})
const shots=[]
async function shot(target,name){
  const path=join(out,name+'.png')
  await target.screenshot({path})
  shots.push(path)
}
const words=text=>text.split(/\s+/).filter(Boolean).length
// The summary as a reader sees it, read back from the rendered page. content leaves out section
// headings and the byline. all counts every visible word of the answer card.
const counts={}
async function rendered(page,card,parts,name){
  const seen=await page.evaluate(([card,parts])=>({
    content:[...document.querySelectorAll(parts)].filter(e=>e.offsetParent).map(e=>e.innerText).join('\n'),
    all:document.querySelector(card).innerText}),[card,parts])
  const result={text:seen.content,content:countWords(seen.content),all:countWords(seen.all)}
  counts[name]=result.content+' words, '+result.all+' with headings and byline'
  assert.ok(result.content<=wordLimit,name+' summary is '+result.content+' words')
  return result
}
// Typography review. Every section heading shares one style at body size or larger. Body text and
// links are regular and the same size. Only the main answer is stronger. Nothing is clipped.
async function typography(page,phone,name,minimum=2){
  const t=await page.evaluate(phone=>{
    const root=document.querySelector(phone?'.briefAnswer':'#atlasAnswer')
    const seen=e=>!!e.offsetParent
    const style=e=>{const s=getComputedStyle(e);return {size:parseFloat(s.fontSize),weight:Number(s.fontWeight),color:s.color,gap:s.marginBottom,transform:s.textTransform,spacing:s.letterSpacing}}
    const card=!!root.querySelector('.plainAdvice')
    const main=[...root.querySelectorAll(card?'.plainAdvice':phone?'.briefText':'#atlasAnswer>.atlasText, #atlas[data-kind=research] .atlasProvisional p')].filter(seen)
    const heads=[...root.querySelectorAll(card?'.plainRow strong':phone?'.briefPart h3':'.atlasPart h4')].filter(seen)
    const body=[...root.querySelectorAll(card?'.plainRow, .plainList li':phone?'.briefPart p, .briefPart li':'.atlasPart p, .atlasPart li')].filter(e=>seen(e) && !main.includes(e) && !e.classList.contains('fine') && !e.classList.contains('missing'))
    const next=root.querySelector(phone?'.briefNext':'.atlasNext')
    const kind=root.querySelector(phone?'.briefKind':'.atlasKind')
    const note=[...root.querySelectorAll(phone?'.briefNote':':scope > .fine')].filter(seen)
    const clipped=[...main,...heads,...body,...note,root].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.textContent.slice(0,40))
    return {heads:heads.map(e=>({text:e.textContent,...style(e)})),body:body.map(style),main:main.map(style),
      links:[...root.querySelectorAll('.atlasPart .source')].filter(seen).map(e=>({...style(e),line:getComputedStyle(e).textDecorationLine,cursor:getComputedStyle(e).cursor,parent:parseFloat(getComputedStyle(e.parentElement).fontSize),ink:getComputedStyle(e.parentElement).color})),
      border:next?parseFloat(getComputedStyle(next).borderTopWidth):0,kind:!!kind && seen(kind) && !!kind.textContent,
      notes:note.map(e=>parseFloat(getComputedStyle(e).fontSize)),clipped,card}
  },phone)
  // The approved card has bold inline labels and no section headings.
  assert.ok(t.heads.length>=(t.card?1:minimum),name+' headings '+t.heads.map(h=>h.text))
  const {text:_,...first}=t.heads[0]
  for(const {text,...head} of t.heads) assert.deepEqual(head,first,name+' heading '+text)
  assert.equal(first.weight,600,name+' heading weight')
  assert.equal(first.transform,'none',name)
  assert.ok(t.body.length>0 && t.main.length===1,name+' body and one main answer')
  for(const body of t.body){
    assert.equal(body.size,t.body[0].size,name+' body size')
    assert.equal(body.weight,400,name+' body weight')
  }
  assert.ok(first.size>=t.body[0].size,name+' heading '+first.size+'px is at least body '+t.body[0].size+'px')
  assert.ok(first.size>=14 && t.body[0].size>=14,name+' readable sizes')
  assert.ok(t.main[0].weight>=600 && t.main[0].size>=first.size && (phone || t.main[0].size>t.body[0].size),name+' main answer is the strongest text')
  for(const link of t.links){
    assert.equal(link.size,link.parent,name+' link size')
    assert.equal(link.weight,400,name+' link weight')
    assert.match(link.line,/underline/,name+' link underline')
    assert.equal(link.cursor,'pointer',name)
    assert.notEqual(link.color,link.ink,name+' link color')
  }
  assert.equal(t.border,0,name+' next step has no competing border')
  // The approved card has no byline or tag. A question and open research keep theirs.
  assert.equal(t.kind,!t.card,name+' kind label')
  assert.ok(t.notes.every(size=>size>=12),name+' note size')
  assert.deepEqual(t.clipped,[],name+' clipped')
  return name+' heading '+first.size+'px/'+first.weight+', body '+t.body[0].size+'px/400, answer '+t.main[0].size+'px/'+t.main[0].weight+(t.links.length?', '+t.links.length+' links '+t.links[0].size+'px':'')
}
const type=[]
const desktopSummary=(page,name)=>rendered(page,'#atlasAnswer','#atlasAnswer > p, #atlasAnswer .atlasPart p, #atlasAnswer .atlasPart li, #atlasAnswer .plainRow, #atlasAnswer .plainAdvice, #atlasAnswer .plainList li',name)
const phoneSummary=(page,name)=>rendered(page,'.briefAnswer','.briefAnswer > p, .briefAnswer .briefPart p, .briefAnswer .briefPart li, .briefAnswer .plainRow, .briefAnswer .plainAdvice, .briefAnswer .plainList li',name)
// Decision-critical lines of the long answer. Each must be on screen word for word.
const critical=answer=>['Hold it at the library.',late,'Assumed: the fee holds until March.','Claude prefers the park because it costs nothing.','Reserve the room.']
  .filter(line=>!answer.includes(line))

// Synthetic meeting. Every name, venue and source is fictional.
const now=Date.now()
const day=n=>new Date(now-n*86400000).toISOString().slice(0,10)
const people=['codex','claude']
const ask={by:'you',text:'Where should we hold the spring book swap?',at:now-900000,dispatch:{debate:true,people}}
const views=[
  {by:'codex',phase:'opening',text:'The library has step-free access and seats 80.',at:now-840000},
  {by:'claude',phase:'opening',text:'The park is free, but the event then depends on dry weather.',at:now-830000},
  {by:'codex',phase:'challenge',text:'A rain plan for the park would cost more than the library fee.',at:now-800000},
  {by:'claude',phase:'challenge',text:'The library room is only free if a member sponsors the booking.',at:now-790000}
]
const chair=(text,extra={})=>({by:'chair',chairName:'Atlas',text,at:now-60000,...extra})
const stale='Hold it at the library on Saturday.'
const decided=chair(['Recommendation — '+stale,
  'Supporting evidence — Observed: step-free access.\nObserved: seats 80.\nAssumed: the room is free that weekend.',
  'Disagreements — Claude prefers the park because it costs nothing.',
  'Unresolved questions — The booking fee could change the decision.',
  'Next action — Reserve the room.'].join('\n'),{summary:true,outcome:'decided',phase:'synthesis'})
const late='Do this only if a member sponsors the booking.'
const longText='Recommendation — Hold it at the library. '+
  Array.from({length:13},(_,i)=>'Point '+(i+1)+' covers access, seating, parking, power and cleaning for the venue.').join(' ')+' '+late+
  '\nSupporting evidence — Observed: step-free access.\nObserved: seats 80.\nObserved: parking for 30 cars.\nObserved: two power outlets.\nAssumed: the fee holds until March.'+
  '\nDisagreements — Claude prefers the park because it costs nothing.\nNext action — Reserve the room.'
const fixtures={
  completed:[ask,...views,decided],
  long:[ask,...views,...views.map((m,i)=>({...m,phase:undefined,at:now-700000+i*1000,text:m.text+' Follow-up '+(i+1)+'.'})),
    chair(longText,{summary:true,outcome:'decided'})],
  pending:[ask,...views,chair('Before deciding I need one detail.\nWhich budget applies to you?',{outcome:'waiting',phase:'synthesis'})],
  blocked:[ask,...views,chair('Research required — Verify drainage at the north park.\nRecommendation — North park.',{outcome:'research',phase:'synthesis'})],
  // The provisional case from the typography review: link reasons, a checklist, a next step and a warning.
  pictured:[ask,...views,chair(['Research required — Verify the listed venue fee against the council’s latest published rates.\nOpening hours, step-free access, booking terms and parking remain unverified. Four same-day notices warrant caution.',
    'Recommendation — Provisionally hold the library room until the fee and access checks pass.',
    'Supporting evidence — https://example.org/venue-guide\nhttps://example.org/parks\nThe search brought back no usable citations. What the advisors found has not been confirmed by anyone else.',
    'Next action — Check the booking terms. Before paying, confirm a refund path. Book once a visit confirms step-free access and a working projector.'].join('\n'),{outcome:'research',phase:'synthesis'})],
  noInput:[ask,...views,chair('Recommendation — The library.',{summary:true,outcome:'decided',phase:'synthesis'})],
  superseded:[ask,...views,decided,{by:'you',text:'The library just told us Saturday is taken.',at:now-30000,dispatch:{debate:false,people}}],
  supersededQuestion:[ask,...views,chair('Which budget applies to you?',{outcome:'waiting'}),{by:'you',text:'We have 200 dollars.',at:now-30000,dispatch:{debate:false,people}}]
}
const partial={status:'partial',note:'Catalog listing unconfirmed.',sources:[
  {title:'Venue guide',kind:'web',url:'https://example.org/venue-guide',date:day(3),excerpt:'The library room seats 80 and has step-free access.'},
  {title:'Parks calendar',kind:'web',url:'https://example.org/parks',date:day(90),excerpt:'The north park is closed for drainage work in spring.',stale:true},
  {title:'Autumn swap decision',kind:'project',date:day(240),excerpt:'We chose the library because the park flooded.',stale:true},
  {title:'Volunteer list',kind:'project',excerpt:'Six volunteers signed up.'}
]}
const room=(name,extra={})=>restore({sessionId:'atlas-'+name,people,chairId:'atlas',autoChair:true,messages:structuredClone(fixtures[name]),...extra},people)
const roots=new Map([['http://atlas.test','']])
async function serve(page,bootstrap){
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(!roots.has(url.origin) || !/^\/[\w.-]+\.(ts|html|css)$/.test(url.pathname)) return route.abort()
    const ts=url.pathname.endsWith('.ts')
    let body=readFileSync(src(url.pathname.slice(1).replace(/^fixture\.html$/,'panel.html')),'utf8')
    if(url.pathname==='/fixture.html') body=body.replace('<script type="module" src="./panel.ts"></script>',()=>'<script type="module">'+bootstrap+'</script>')
    return route.fulfill({contentType:ts?'application/javascript':url.pathname.endsWith('.css')?'text/css':'text/html',body:ts?stripTypeScriptTypes(body):body})
  })
}

// 1. The brief renderer alone, with fixture hooks in place of the panel.
const bootstrap=`
import {atlasPanel} from './atlasPanel.ts'
import {renderPlan} from './planView.ts'
import {splitLinks} from './brief.ts'
const state={room:null,busy:false,jumps:[],opened:[],cancels:0,cancel:null,failOpen:false}
window.fixture=state
window.orca={files:{},shell:{openExternal:async url=>{if(state.failOpen) throw Error('blocked');state.opened.push(url)}}}
function icon(id){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS('http://www.w3.org/2000/svg','use')
  use.setAttribute('href','#'+id);svg.setAttribute('aria-hidden','true');svg.append(use);return svg
}
function paragraph(text,links=false){
  const p=document.createElement('p')
  if(!links){p.textContent=text;return p}
  for(const part of splitLinks(text)){
    if(!part.url){p.append(part.text);continue}
    const b=document.createElement('button');b.className='source';b.textContent=part.text;b.title=part.url
    b.onclick=()=>orca.shell.openExternal(part.url);p.append(b)
  }
  return p
}
const jump=i=>state.jumps.push(i)
const panel=atlasPanel({room:()=>state.room,busy:()=>state.busy,jump,icon,paragraph,cancelResearch:()=>{state.cancels++;return state.cancel?.()}})
window.mount=(room,options={})=>{
  state.room=room;state.busy=!!options.busy
  document.getElementById('status').textContent=options.status??''
  panel.render()
}
window.plan=()=>{
  for(const id of ['side','planPane']) document.getElementById(id).hidden=false
  renderPlan(state.room,jump,icon,paragraph)
}
// The real panel enables the composer once a meeting is open.
document.getElementById('topic').disabled=false
window.ready=true
`
async function renderer(browser){
  const page=await browser.newPage({viewport:{width:465,height:820},colorScheme:'dark'})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await serve(page,bootstrap)
  await page.goto('http://atlas.test/fixture.html')
  await page.waitForFunction(()=>window.ready)
  const mount=(value,options)=>page.evaluate(([r,o])=>window.mount(r,o),[value,options??{}])
  const text=selector=>page.locator(selector).innerText()
  const brief=()=>text('#atlas')

  await mount(restore({messages:[]},people))
  assert.equal(await page.isHidden('#atlas'),true)

  await mount(room('completed'))
  assert.equal(await page.getAttribute('#atlas','aria-label'),'Meeting brief')
  assert.equal(await text('#atlasGoal'),ask.text)
  // One card for every finished answer: answer, two reasons, when to choose differently, one first step.
  assert.equal(await text('.plainAdvice'),stale)
  assert.deepEqual(await page.locator('.plainList li').allInnerTexts(),['Observed: step-free access.','Assumed: the room is free that weekend.'])
  assert.match(await brief(),/Open question: The booking fee could change the decision\. Disagreement: Claude prefers the park because it costs nothing\./)
  assert.equal(await text('.plainRow[data-part="First step"]'),'First step: Reserve the room.')
  assert.equal(await page.locator('.atlasBy, .atlasNext, .atlasQuiet').count(),0)
  assert.equal(await page.locator('#atlasReply').count(),0)
  assert.equal(await page.isHidden('#atlasStatus'),true)
  assert.equal(await page.isHidden('#atlasFull'),true)
  assert.equal(await page.getAttribute('#atlasMore','aria-expanded'),'false')
  // A current answer stands alone. The discussion waits behind one labelled toggle.
  assert.equal(await page.isHidden('#scroll'),true)
  assert.equal(await text('#atlasTalk'),'Show discussion · '+fixtures.completed.length+' messages')
  assert.equal(await page.getAttribute('#atlasTalk','aria-expanded'),'false')
  assert.equal(await page.locator('#atlas button:visible').count(),2)
  await page.focus('#atlasTalk')
  await page.keyboard.press('Enter')
  assert.equal(await page.isVisible('#scroll'),true)
  assert.equal(await page.getAttribute('#atlasTalk','aria-expanded'),'true')
  assert.equal(await text('#atlasTalk'),'Hide discussion')
  assert.equal(await page.evaluate(()=>document.activeElement.id),'atlasTalk')
  // With the discussion open the brief shrinks to the goal and one label, so nothing is shown twice.
  assert.equal(await page.isHidden('#atlasAnswer'),true)
  assert.equal(await page.isHidden('#atlasMore'),true)
  assert.equal((await text('#atlasChip')).toLowerCase(),'recommendation')
  assert.ok(await page.evaluate(()=>document.getElementById('atlas').offsetHeight<=110))
  await shot(page.locator('#atlas'),'brief-discussion-open')
  await page.keyboard.press('Enter')
  assert.equal(await page.isHidden('#scroll'),true)
  assert.equal(await page.isVisible('#atlasAnswer'),true)
  assert.equal(await page.isHidden('#atlasChip'),true)
  // One click reaches the sources and the whole answer.
  await page.click('#atlasMore')
  assert.equal(await page.getAttribute('#atlasMore','aria-expanded'),'true')
  assert.match(await text('#atlasFull'),/No sources were recorded for this topic\./)
  assert.match(await text('#atlasFull'),/Full answer · Atlas/i)
  for(const label of ['Recommendation','Supporting evidence','Disagreements','Unresolved questions','Next action'])
    assert.ok((await page.locator('#atlasFull h5').allInnerTexts()).includes(label),label)
  await page.click('#atlasFull .planLink')
  assert.deepEqual(await page.evaluate(()=>window.fixture.jumps),[5])
  await page.click('#atlasMore')
  assert.equal(await page.isHidden('#atlasFull'),true)
  await shot(page.locator('#atlas'),'brief-completed')

  await mount(room('noInput'))
  assert.equal(await text('#atlasAnswer'),'The library.')
  assert.ok(!/No separate|No next action/.test(await brief()))
  await shot(page.locator('#atlas'),'brief-no-input-needed')

  await mount(room('long'))
  const shown=await text('.plainAdvice')
  assert.ok(shown.endsWith(' …'))
  assert.ok(shown.startsWith('Hold it at the library. Point 1 covers'))
  assert.ok(countWords(shown)<=leadLimit)
  assert.ok(!shown.includes(late) && !shown.includes('Point 3'))
  // The whole summary shares one budget, and the lines a decision turns on are all still there.
  const longSummary=await desktopSummary(page,'renderer long')
  assert.deepEqual(critical(longSummary.text),[])
  assert.ok((await brief()).includes('Also noted: '+late))
  assert.deepEqual(await page.locator('.plainList li').allInnerTexts(),['Observed: step-free access.','Assumed: the fee holds until March.'])
  assert.equal(await text('.plainRow[data-part="First step"]'),'First step: Reserve the room.')
  assert.equal(await page.locator('#atlasAnswer > p.fine').count(),0)
  await page.click('#atlasMore')
  assert.ok((await text('#atlasFull')).includes(late))
  assert.ok((await text('#atlasFull')).includes('Point 13 covers access'))
  await shot(page.locator('#atlas'),'brief-long-expanded')
  await page.click('#atlasMore')
  await shot(page.locator('#atlas'),'brief-long')
  type.push(await typography(page,false,'renderer long'))
  await mount(room('pictured'))
  assert.deepEqual(await page.locator('#atlasAnswer .atlasPart h4').allInnerTexts(),['Provisional recommendation','What needs checking','Why','Next step'])
  type.push(await typography(page,false,'renderer provisional',4))
  await desktopSummary(page,'renderer provisional')
  await shot(page.locator('#atlas'),'brief-provisional')

  await mount(room('pending'))
  assert.match(await text('.atlasBy'),/Your input needed/i)
  assert.equal(await text('.atlasText'),'Before deciding I need one detail.\nWhich budget applies to you?')
  assert.equal(await page.locator('.atlasNext').count(),0)
  assert.ok(!/No input needed/.test(await brief()))
  // The question is the brief. The composer and the status row own the reply, so the brief adds no button.
  assert.equal(await page.locator('#atlasAnswer button').count(),0)
  assert.equal((await brief()).split('Which budget applies to you?').length,2)
  await shot(page.locator('#atlas'),'brief-pending-clarification')

  await mount(room('blocked'))
  assert.match(await text('.atlasBy'),/To verify/i)
  assert.equal(await text('.atlasText'),'Verify drainage at the north park.')
  assert.match(await brief(),/Provisional recommendation\s+North park\./i)
  await shot(page.locator('#atlas'),'brief-blocked')

  // A later host reply supersedes the answer and the question alike.
  for(const [name,line,heading] of [['superseded',stale,'Earlier answer'],['supersededQuestion','Which budget applies to you?','Earlier question']]){
    await mount(room(name))
    assert.equal(await page.isHidden('#atlasAnswer'),true)
    assert.match(await text('#atlasStatus'),/not shown as current/)
    assert.ok(!(await brief()).includes(line))
    // Nothing current to show, so the discussion is open and the earlier answer is two steps back.
    assert.equal(await page.isVisible('#scroll'),true)
    assert.equal(await page.isHidden('#atlasMore'),true)
    await page.click('#atlasTalk')
    assert.equal(await page.isHidden('#scroll'),true)
    assert.equal(await page.isHidden('#atlasAnswer'),true)
    assert.equal(await text('#atlasMoreLabel'),'Sources and earlier answer')
    await page.click('#atlasMore')
    assert.ok((await text('#atlasFull h4 >> nth=1')).toLowerCase().startsWith((heading+' · Atlas · not current').toLowerCase()))
    assert.ok((await text('#atlasFull')).includes(line))
    if(name==='superseded') await shot(page.locator('#atlas'),'brief-superseded-expanded')
    await page.click('#atlasMore')
  }
  await mount(room('superseded'))
  await shot(page.locator('#atlas'),'brief-superseded')

  // One status while a discussion runs. The earlier answer stays out of view.
  await mount(room('superseded'),{busy:true,status:'Atlas is reviewing the discussion…'})
  // Progress is written once, beside the composer. The brief only marks the meeting as working.
  assert.equal(await page.isHidden('#atlasStatus'),true)
  assert.equal((await text('#atlasChip')).toLowerCase(),'working')
  assert.equal(await page.isHidden('#atlasAnswer'),true)
  assert.equal(await page.isVisible('#scroll'),true)
  assert.ok(!(await brief()).includes('Atlas is reviewing'))
  assert.equal(await page.locator('#atlas [role=status]:visible').count(),0)
  await shot(page.locator('#atlas'),'brief-running')
  await mount(room('completed'),{busy:true})
  assert.equal(await page.isHidden('#atlasStatus'),true)

  // Optional research evidence. Dates, stale marks and missing dates come from the data.
  const evidence={...room('completed'),research:partial}
  await mount(evidence)
  assert.equal(await page.getAttribute('#atlasEvidence','data-status'),'partial')
  assert.equal(await text('#atlasEvidenceText'),'Partial evidence · 4 sources · unverified · 2 may be outdated')
  assert.equal(await page.isHidden('#atlasCancel'),true)
  // The limit on the evidence is readable without opening the sources.
  assert.equal(await text('#atlasEvidenceNote'),'Catalog listing unconfirmed.')
  await page.click('#atlasMore')
  assert.equal(await page.locator('#atlasFull .evidence li').count(),4)
  assert.equal(await page.locator('#atlasFull .staleMark').count(),2)
  assert.deepEqual(await page.locator('#atlasFull .evidence time').evaluateAll(n=>n.map(e=>e.dateTime)),[day(3),day(90),day(240),''])
  assert.equal(await text('#atlasFull .evidence li >> nth=3 >> time'),'Undated')
  assert.deepEqual(await page.locator('#atlasFull .evidence button.source').allInnerTexts(),['Venue guide','Parks calendar'])
  assert.match(await text('#atlasFull .evidence li >> nth=2'),/Autumn swap decision\s+Project · .+ · May be outdated\s+We chose the library because the park flooded\./)
  assert.match(await text('#atlasFull'),/Catalog listing unconfirmed\./)
  await page.click('#atlasFull .evidence button.source >> nth=0')
  assert.deepEqual(await page.evaluate(()=>window.fixture.opened),['https://example.org/venue-guide'])
  await page.evaluate(()=>{window.fixture.failOpen=true})
  await page.click('#atlasFull .evidence button.source >> nth=1')
  assert.match(await text('#atlasFull .evidence li >> nth=1 >> [role=alert]'),/Could not open this source\. Address · https:\/\/example\.org\/parks/)
  await shot(page.locator('#atlas'),'brief-partial-evidence-expanded')
  await page.evaluate(()=>window.plan())
  assert.equal(await text('#boardEvidence summary'),'Automatic research4')
  await page.click('#boardEvidence summary')
  assert.equal(await page.locator('#boardEvidence .evidence li').count(),4)
  assert.equal(await page.locator('#planLead .decision .finding').count(),5)
  await page.evaluate(()=>{for(const id of ['side','planPane']) document.getElementById(id).hidden=true})
  await page.click('#atlasMore')
  await shot(page.locator('#atlas'),'brief-partial-evidence')

  // Hostile or malformed evidence is reduced to plain text or dropped.
  await mount({...room('completed'),research:{status:'ready',sources:[
    {title:'<img src=x onerror=alert(1)>',kind:'web',url:'javascript:alert(1)',date:'<b>soon</b>',excerpt:'<script>alert(1)</script>'},
    {title:'Local file',kind:'project',url:'file:///C:/notes.md'},{title:'Unknown kind',kind:'other'},{kind:'web'}]}})
  await page.click('#atlasMore')
  assert.equal(await page.locator('#atlasFull .evidence li').count(),2)
  assert.equal(await page.locator('#atlas img,#atlas script,#atlas a,#atlas b').count(),0)
  assert.equal(await page.locator('#atlasFull .evidence button').count(),0)
  assert.equal(await text('#atlasFull .evidence li >> nth=0 >> time'),'<b>soon</b>')
  await page.click('#atlasMore')

  for(const [status,line] of [['unavailable','Unavailable'],['cancelled','Cancelled'],['ready','No sources found']]){
    await mount({...room('completed'),research:{status,sources:[],...(status==='unavailable'?{note:'Search timed out.'}:{})}})
    assert.equal(await text('#atlasEvidenceText'),line)
    assert.equal(await page.isHidden('#atlasCancel'),true)
    assert.equal(await page.isHidden('#atlasEvidenceNote'),status!=='unavailable')
    if(status==='unavailable'){
      assert.equal(await text('#atlasEvidenceNote'),'Search timed out.')
      await page.click('#atlasMore')
      assert.match(await text('#atlasFull'),/Search timed out\./)
      await shot(page.locator('#atlas'),'brief-research-unavailable')
      await page.click('#atlasMore')
    }
  }
  await mount({...room('completed'),research:{status:'broken',sources:[]}})
  assert.equal(await page.isHidden('#atlasEvidence'),true)

  // Cancel is offered only while searching, runs once per click and reports a failure.
  const searching={...room('superseded'),research:{status:'searching',sources:[]}}
  await mount(searching,{busy:true,status:'Checking public sources…'})
  assert.equal(await text('#atlasEvidenceText'),'Checking sources…')
  assert.equal(await page.isVisible('#atlasCancel'),true)
  assert.equal(await page.isHidden('#atlasEvidenceNote'),true)
  await shot(page.locator('#atlas'),'brief-research-searching')
  await page.evaluate(()=>{window.fixture.cancel=()=>new Promise(resolve=>{window.finishCancel=resolve})})
  await page.click('#atlasCancel')
  assert.equal(await page.isDisabled('#atlasCancel'),true)
  assert.equal(await text('#atlasCancel'),'Cancelling…')
  await page.evaluate(()=>window.finishCancel())
  await page.waitForSelector('#atlasCancel:enabled')
  assert.equal(await page.evaluate(()=>window.fixture.cancels),1)
  await page.evaluate(()=>{window.fixture.cancel=()=>Promise.reject(Error('offline'))})
  await page.click('#atlasCancel')
  await page.waitForFunction(()=>document.getElementById('atlasEvidenceText').textContent.includes('Could not cancel. Try again.'))
  assert.equal(await page.evaluate(()=>window.fixture.cancels),2)
  await mount({...searching,research:{status:'cancelled',sources:[]}})
  assert.equal(await text('#atlasEvidenceText'),'Cancelled')
  assert.equal(await page.isHidden('#atlasCancel'),true)

  // Model text stays text.
  await mount(restore({people,messages:[ask,chair('Recommendation — <img src=x onerror=alert(1)> library',{summary:true,outcome:'decided'})]},people))
  assert.ok(!(await page.locator('#atlasAnswer img').count()))
  assert.match(await text('.plainAdvice'),/library$/)
  assert.equal(await page.locator('#atlas img').count(),0)

  // A link remains click-only, with its full destination intact. A late
  // evidence update must preserve focus and the answer a reader selected.
  const linked=room('completed')
  linked.messages.at(-1).text='Recommendation — Check the calendar.\n\nhttps://example.org/calendar'
  await page.evaluate(()=>{window.fixture.failOpen=false;window.fixture.opened=[]})
  await mount(linked)
  const source=page.locator('#atlasAnswer button.source')
  assert.equal(await source.innerText(),'example.org')
  assert.equal(await source.getAttribute('title'),'https://example.org/calendar')
  await source.focus()
  await mount({...linked,research:partial})
  assert.ok(await source.evaluate(e=>document.activeElement===e))
  assert.deepEqual(await page.evaluate(()=>window.fixture.opened),[])
  await source.click()
  assert.deepEqual(await page.evaluate(()=>window.fixture.opened),['https://example.org/calendar'])

  // Names and layout.
  await mount(room('completed'))
  for(const id of ['atlasTalk','atlasMore']){
    const target=await page.getAttribute('#'+id,'aria-controls')
    assert.equal(await page.locator('#'+target).count(),1)
  }
  await mount(evidence)
  await page.click('#atlasMore')
  for(const [width,height] of [[320,568],[465,820],[737,700],[920,820]]){
    await page.setViewportSize({width,height})
    const box=await page.evaluate(()=>{
      const a=document.getElementById('atlas'),r=document.getElementById('room')
      return {wide:a.scrollWidth-a.clientWidth,page:document.documentElement.scrollWidth-innerWidth}
    })
    assert.ok(box.wide<=1 && box.page<=0,'overflow at '+width)
  }
  assert.deepEqual(errors,[])
  await page.close()
  console.log('PASS renderer · completed, no input, long, pending, blocked, superseded answer and question, running, partial and stale evidence, unavailable, cancelled, cancel, hostile text, discussion toggle and four sizes')
}

// 2. The real desktop panel on stored fixtures. Every request is answered locally.
async function desktop(browser){
  const page=await browser.newPage({viewport:{width:465,height:820},colorScheme:'dark'})
  page.setDefaultTimeout(8000)
  const errors=[],calls=[],handlers={}
  page.on('pageerror',e=>errors.push(e.message))
  const key='meeting-v1'
  const records={'roundtable-library-v1':{projects:[{id:'p',name:'Book swap',context:'Community events'}]}}
  const bot={name:'Atlas',id:'atlas',agent:'codex'}
  const api={storage:{get:async k=>structuredClone(records[k]),set:async(k,v)=>{records[k]=structuredClone(v)},delete:async k=>{delete records[k]}},
    panels:{handle:(name,handler)=>{handlers[name]=handler},post(){}}}
  registerMeetingStore(api,async()=>{throw Error('Execution is out of scope')})
  let hold,solo=false,rosterGate
  await serve(page,'')
  await page.exposeFunction('read',api.storage.get)
  await page.exposeFunction('keys',()=>Object.keys(records))
  await page.exposeFunction('bridge',async(name,input)=>{
    calls.push(name)
    if(name.startsWith('room.execution')){errors.push(name);throw Error(name)}
    if(handlers[name]) return handlers[name](input,{panel:{id:'test',contributionId:'roundtable'},signal:new AbortController().signal})
    if(name==='room.roster'){
      if(rosterGate) await rosterGate.promise
      return {states:solo?{codex:'ready'}:{codex:'ready',claude:'ready'},synced:true,deepSeekInOrca:false}
    }
    if(name==='room.chairSetup') return {step:'linked',enabled:true,automatic:true,available:true,bot}
    if(name==='room.chairStatus') return {ready:true,message:'Idle'}
    if(name==='room.mobile') return {active:false}
    if(name==='room.phone') return {enabled:false,ready:false}
    if(name==='room.mobileActivity') return true
    if(name==='room.updates') return {installed:'0.1.8',nextCheck:Date.now()+60000,laterUntil:0}
    if(name==='room.reply' && hold) return hold.promise
    errors.push(name)
    throw Error(name)
  })
  await page.addInitScript(()=>{window.orca={storage:{get:window.read,keys:window.keys},plugin:{request:window.bridge,on(){}}}})
  const stored=(name,extra)=>({...room(name,extra),revision:'r-'+name})
  const open=async value=>{
    if(value) records[key]=structuredClone(value)
    else delete records[key]
    await page.goto('http://atlas.test/panel.html')
    await page.waitForSelector(value?'body:not([inert]) #messages article':'#setup[open]',{state:value?'attached':'visible'})
  }
  const pinned=()=>page.evaluate(()=>{const f=document.getElementById('scroll');return f.scrollHeight-f.clientHeight-f.scrollTop<80})

  // Calm entry. One question and Start. The options are closed but their consequences are stated.
  await open()
  assert.equal(await page.evaluate(()=>document.activeElement.id),'question')
  const order=await page.evaluate(()=>['question','start','meetingOptions'].map(id=>document.getElementById(id).getBoundingClientRect().top))
  assert.deepEqual([...order].sort((a,b)=>a-b),order)
  const options=['#invite button','#newFormat','#newFocus','#newAccess','#setupHistory','#presets summary']
  assert.equal(await page.evaluate(()=>document.getElementById('meetingOptions').open),false)
  for(const id of options) assert.equal(await page.locator(id).first().isVisible(),false,id)
  // Adaptive is offered first. Its ceiling and time limit are stated before Start, and the fixed format is one choice away.
  assert.equal(await page.inputValue('#newFormat'),'adaptive')
  assert.equal(await page.innerText('#optionsSummary'),'2 advisors · Adaptive debate, up to 16 requests, 10 min limit · Web search')
  assert.match(await page.evaluate(()=>document.getElementById('formatHint').textContent),/Up to 16 requests\. Stops within 10 minutes\. Up to 2 automatic rounds check the most important gaps/)
  await page.evaluate(()=>{const s=document.getElementById('newFormat');s.value='debate';s.onchange()})
  assert.equal(await page.innerText('#optionsSummary'),'2 advisors · Structured debate, up to 13 requests · Web search')
  await page.evaluate(()=>{const s=document.getElementById('newFormat');s.value='adaptive';s.onchange()})
  assert.equal(await page.innerText('#newChairHint'),'Atlas will chair this meeting.')
  assert.equal(await page.innerText('#startHint'),'Each participant uses its own account and usage limits.')
  assert.equal(await page.isHidden('#atlas'),true)
  await page.fill('#question','Where should we hold the spring book swap?')
  assert.equal(await page.isEnabled('#start'),true)
  assert.ok(await page.evaluate(()=>{const d=document.getElementById('setup');return d.scrollHeight<=d.clientHeight+1}),'entry fits without scrolling')
  await shot(page,'desktop-entry')
  // One keyboard action opens every option.
  await page.focus('#meetingOptions > summary')
  await page.keyboard.press('Enter')
  for(const id of options) assert.equal(await page.locator(id).first().isVisible(),true,id)
  await shot(page,'desktop-entry-options')
  // Wider tool access is spelled out beside Start, with the options open or closed.
  await page.selectOption('#newAccess','full')
  await page.click('#meetingOptions > summary')
  assert.match(await page.innerText('#startHint'),/^Full tools for one discussion\. Files and connected services may be accessible/)
  assert.match(await page.innerText('#optionsSummary'),/ · Full tools$/)
  await page.click('#meetingOptions > summary')
  await page.selectOption('#newAccess','web')
  // A lineup that cannot start names the blocker and reopens the options where it is fixed.
  solo=true
  await open()
  await page.waitForFunction(()=>document.getElementById('meetingOptions').open)
  await page.fill('#question','Where should we hold the spring book swap?')
  assert.equal(await page.innerText('#startHint'),'A meeting needs two advisors. Choose one under Advisors or More providers to connect it.')
  assert.equal(await page.isDisabled('#start'),true)
  assert.match(await page.innerText('#optionsSummary'),/^1 advisor · Adaptive debate · /)
  await page.evaluate(()=>{const s=document.getElementById('newFormat');s.value='debate';s.onchange()})
  assert.match(await page.innerText('#optionsSummary'),/^1 advisor · Structured debate · /)
  await page.evaluate(()=>{const s=document.getElementById('newFormat');s.value='adaptive';s.onchange()})
  assert.equal(await page.locator('#invite button').first().isVisible(),true)
  await shot(page,'desktop-entry-blocked')
  solo=false
  assert.ok(!calls.includes('room.reply') && !calls.includes('room.chair'))

  // A saved brief must be the first visible pane even when account checks
  // are slow. Keep its actual text nodes across setup and source toggles.
  const example=stored('blocked',{research:{status:'unavailable',sources:[],note:'Web not checked. The public topic is unclear.'}})
  example.messages[0].text='Should we move the spring book swap to the north park? Compare the parks calendar with the latest venue guide and recommend moving or waiting. Give your view only and leave the bookings alone.'
  example.messages[1].searched=example.messages[2].searched=true
  example.messages[1].text+=' https://example.org/parks'
  example.messages[2].text+=' https://example.org/venue'
  example.messages.at(-1).text=['Research required — Confirm the park drainage work and the permit date before moving the event.',
    'Recommendation — Keep the library booking until the park is confirmed.',
    'Disagreements — The park costs less, but the event would depend on dry weather.\n\nhttps://example.org/parks',
    'Next action — Ask the parks office for the completion date and written confirmation of the permit.'].join('\n')
  await page.setViewportSize({width:888,height:1028})
  records[key]=example
  rosterGate=Promise.withResolvers()
  await page.goto('http://atlas.test/panel.html')
  await page.waitForSelector('body[inert] #messages article',{state:'attached'})
  const before=await page.evaluate(()=>{
    window.firstAnswer=document.querySelector('#atlasAnswer .atlasText')
    return {discussion:!document.querySelector('#scroll').hidden,answer:!!window.firstAnswer}
  })
  rosterGate.resolve()
  rosterGate=undefined
  await page.waitForSelector('body:not([inert]) #atlasAnswer')
  await shot(page,'desktop-research-review')
  assert.deepEqual(before,{discussion:false,answer:true})
  assert.ok(await page.evaluate(()=>window.firstAnswer===document.querySelector('#atlasAnswer .atlasText')))
  assert.ok(await page.evaluate(()=>document.querySelector('.atlasProvisional').getBoundingClientRect().top<
    document.querySelector('.atlasText').getBoundingClientRect().top &&
    document.querySelector('#atlasAnswer').getBoundingClientRect().bottom<=document.querySelector('#atlasEvidence').getBoundingClientRect().top))
  assert.match(await page.innerText('#atlasGoal'),/^Should we move the spring book swap to the north park\?$/)
  assert.equal(await page.isVisible('#atlasEvidenceNote'),true)
  await page.click('#atlasMore')
  assert.ok(await page.evaluate(()=>window.firstAnswer===document.querySelector('#atlasAnswer .atlasText')))
  assert.ok((await page.innerText('#atlasFull')).includes(example.messages[0].text))
  assert.ok((await page.innerText('#atlasFull')).includes('https://example.org/parks'))
  await page.click('#atlasMore')
  await page.setViewportSize({width:465,height:820})

  for(const name of ['completed','long','pending','blocked','noInput','superseded']){
    await open(stored(name))
    assert.equal(await page.isVisible('#atlas'),true,name)
    assert.equal(await page.innerText('#atlasGoal'),ask.text)
    assert.equal(await page.isVisible('#topic:enabled'),true)
    // The whole history is kept either way.
    assert.equal(await page.locator('#messages article').count(),fixtures[name].length)
    const seen=await page.innerText('body')
    if(name==='superseded'){
      assert.equal(await page.isVisible('#scroll'),true)
      assert.equal(await pinned(),true,name+' feed pinned')
      assert.ok(await page.evaluate(()=>document.getElementById('scroll').clientHeight>=200),name+' feed height')
    } else {
      // Default view. One answer, the discussion closed, nothing clipped and nothing said twice.
      assert.equal(await page.isHidden('#scroll'),true,name)
      assert.equal(await page.innerText('#atlasTalk'),'Show discussion · '+fixtures[name].length+' messages')
      const answer=await page.innerText('.atlasText, .plainAdvice')
      assert.equal(seen.split(answer).length,2,name+' answer shown once')
      assert.equal(seen.split(ask.text).length,2,name+' goal shown once')
      await desktopSummary(page,'desktop '+name)
      assert.ok(await page.evaluate(()=>{
        const a=document.getElementById('atlas');return a.scrollHeight<=a.clientHeight+1
      }),name+' brief fits without scrolling')
    }
    await shot(page,'desktop-'+name)
  }
  assert.equal(await page.isHidden('#atlasAnswer'),true)
  assert.ok(!(await page.innerText('#atlas')).includes(stale))

  // The pending question leads to the composer. Nothing is sent.
  // The question is asked once and there is one reply action besides the composer.
  for(const name of ['pictured','long']){
    await open(stored(name))
    type.push(await typography(page,false,'desktop '+(name==='pictured'?'provisional':name),name==='pictured'?4:2))
    if(name==='pictured') await shot(page,'desktop-provisional')
  }
  await open(stored('pending'))
  assert.equal((await page.innerText('body')).split('Which budget applies to you?').length,2)
  assert.equal(await page.isHidden('#meetingHint'),true)
  assert.equal(await page.getAttribute('#topic','placeholder'),'Answer the open question…')
  assert.equal(await page.locator('#atlas button:visible,#meetingState button:visible').count(),3)
  await page.click('#chatQuestion')
  assert.equal(await page.evaluate(()=>document.activeElement.id),'topic')
  assert.equal(await page.inputValue('#topic'),'')
  // Replying opens the discussion at the question, where the status row states it in full.
  assert.equal(await page.isVisible('#scroll'),true)
  assert.match(await page.innerText('#meetingHint'),/Your input needed · Which budget applies to you\?/)

  // Long transcript. One click opens the full answer, and the feed keeps its place.
  await open(stored('long'))
  assert.deepEqual(critical((await desktopSummary(page,'desktop long')).text),[])
  // Nothing decision-critical is below the fold at the default size.
  for(const selector of ['.plainAdvice','.plainRow[data-part="First step"]','#atlasMore','#atlasTalk']) assert.ok(await page.locator(selector).evaluate(e=>{
    const r=e.getBoundingClientRect(),pane=document.getElementById('atlas').getBoundingClientRect()
    return r.top>=pane.top && r.bottom<=pane.bottom+1
  }),selector+' visible without scrolling')
  await page.click('#atlasMore')
  assert.ok((await page.innerText('#atlasFull')).includes(late))
  await shot(page,'desktop-long-expanded')
  // View in chat opens the discussion at that message. Find does the same.
  await page.click('#atlasFull .planLink')
  await page.waitForSelector('#messages article.flash')
  assert.equal(await page.getAttribute('#atlasTalk','aria-expanded'),'true')
  await shot(page,'desktop-long-discussion')
  await page.click('#atlasTalk')
  assert.equal(await page.isHidden('#scroll'),true)
  assert.equal(await page.isVisible('.plainAdvice'),true)
  await page.click('#find')
  assert.equal(await page.isVisible('#scroll'),true)
  await page.click('#closeFind')

  // Partial and stale research through the stored contract, in the brief and in Plan.
  await open(stored('completed',{projectId:'p',research:partial}))
  assert.equal(await page.getAttribute('#atlasEvidence','data-status'),'partial')
  assert.match(await page.innerText('#atlasEvidenceText'),/^Partial evidence · 4 sources · unverified · \d may be outdated$/)
  await page.click('#atlasMore')
  assert.equal(await page.locator('#atlasFull .evidence li').count(),4)
  assert.ok(await page.locator('#atlasFull .staleMark').count()>=2)
  await shot(page,'desktop-partial-evidence')
  await page.setViewportSize({width:920,height:820})
  await page.click('#planTab')
  await page.click('#boardEvidence summary')
  assert.equal(await page.locator('#boardEvidence .evidence li').count(),4)
  assert.equal(await page.locator('#planLead .decision .finding').count(),5)
  await shot(page,'desktop-wide-plan-evidence')
  await page.setViewportSize({width:465,height:820})
  await page.click('#chatTab')
  // A reload never resumes a search. The saved snapshot comes back cancelled, with no Cancel button.
  await open(stored('completed',{research:{status:'searching',sources:[]}}))
  assert.equal(await page.innerText('#atlasEvidenceText'),'Cancelled')
  assert.equal(await page.isHidden('#atlasCancel'),true)

  // While advisors work the brief shows the live status and hides the superseded answer.
  await open(stored('completed'))
  hold=Promise.withResolvers()
  await page.fill('#topic','What about the school hall?')
  await page.click('#send')
  await page.waitForSelector('body.busy #status:not(:empty)')
  // The reader's message and the replies are on screen, with one progress line.
  assert.equal(await page.isVisible('#scroll'),true)
  assert.equal(await page.isHidden('#atlasStatus'),true)
  assert.equal((await page.innerText('#atlasChip')).toLowerCase(),'working')
  assert.equal((await page.innerText('body')).split(await page.innerText('#status')).length,2)
  assert.equal(await page.isHidden('#atlasAnswer'),true)
  assert.ok(!(await page.innerText('#atlas')).includes(stale))
  assert.equal(await pinned(),true)
  await shot(page,'desktop-running')
  await page.click('#stop')
  await page.waitForSelector('body:not(.busy) #topic:enabled')
  hold.resolve({text:'Too late.'})
  assert.match(await page.innerText('#atlasStatus'),/not shown as current/)
  assert.equal(await page.isVisible('#stop'),false)

  await page.emulateMedia({colorScheme:'light'})
  await open(stored('completed'))
  await shot(page,'desktop-completed-light')
  for(const [width,height] of [[320,568],[360,640],[594,368]]){
    await page.setViewportSize({width,height})
    // The composer overlay realigns from a resize observer on the next frame.
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'page overflow at '+width)
    assert.equal(await page.isVisible('#topic'),true)
  }
  // The brief scrolls independently. The composer remains available below it.
  await page.evaluate(()=>{document.getElementById('room').scrollTop=0})
  await shot(page,'desktop-short-594x368')
  assert.equal(await page.evaluate(()=>getComputedStyle(document.getElementById('atlas')).overflowY),'auto')
  for(const selector of ['#atlasGoal','.plainAdvice','.plainRow[data-part="First step"]','#atlasTalk','#topic']){
    await page.locator(selector).scrollIntoViewIfNeeded()
    assert.ok(await page.locator(selector).evaluate(e=>{
      const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+Math.min(r.height,20)/2)
      return r.top>=0 && r.bottom<=innerHeight+1 && (e===hit || e.contains(hit))
    }),selector+' reachable at 594×368')
  }
  await shot(page,'desktop-short-594x368-scrolled')
  assert.ok(!calls.some(name=>name.startsWith('room.execution')))
  assert.deepEqual(errors,[])
  await page.close()
  console.log('PASS desktop panel · closed and opened options, six fixtures, single reply action, discussion toggle, one-click full answer, evidence in brief and Plan, running status, light theme and small sizes')
}

// 3. The loopback phone tab under its real content policy.
async function phone(browser){
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,colorScheme:'dark'})
  page.setDefaultTimeout(8000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(/Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text())})
  await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
  const sent=[]
  const join=async(value,reply)=>{
    const viewer=await openViewer(value,()=>{},60000,reply?{chair:'Atlas',people,activity:'idle',control:async()=>true,send:async text=>{sent.push(text);return true}}:undefined)
    await page.goto(viewer.url)
    await page.waitForSelector('#chat article',{state:'attached'})
    return viewer
  }
  const text=selector=>page.locator(selector).innerText()
  const fits=()=>page.evaluate(()=>{
    const b=document.getElementById('brief'),d=document.getElementById('discussion')
    // One pane at a time: the brief or the discussion, never both squeezed together.
    const h=document.getElementById('history')
    return document.documentElement.scrollWidth<=innerWidth+1 && document.documentElement.scrollHeight<=innerHeight+1 &&
      b.scrollWidth<=b.clientWidth+1 && (h.hidden ? b.clientHeight>=d.clientHeight*.5 : b.offsetHeight<=120 && h.clientHeight>=d.clientHeight*.5)
  })

  const displayed=room('completed',{notes:'PRIVATE_NOTE',projectId:'p',research:partial})
  displayed.messages=displayed.messages.map((m,i)=>i===1?{...m,searched:true,text:m.text+' https://example.org/reference'}:m)
  let viewer=await join(displayed,false)
  assert.equal(await text('#briefGoal'),ask.text)
  assert.equal(await text('.plainAdvice'),stale)
  assert.deepEqual(await page.locator('#brief .plainList li').allInnerTexts(),['Observed: step-free access.','Assumed: the room is free that weekend.'])
  assert.equal(await text('.plainRow[data-part="First step"]'),'First step: Reserve the room.')
  assert.equal(await page.locator('.briefBy, .briefNext, .briefQuiet').count(),0)
  assert.equal(await page.isHidden('#composer'),true)
  // The question is shown once, as the goal above the answer. The answer is shown once.
  assert.equal(await page.isHidden('#history'),true)
  assert.equal(await page.isVisible('#briefGoal'),true)
  assert.equal(await page.isHidden('#title'),true)
  const seen=await page.innerText('body')
  assert.equal(seen.split(ask.text).length,2)
  assert.equal(seen.split(stale).length,2)
  assert.equal(await text('#briefTalk'),'Show discussion · '+fixtures.completed.length+' messages')
  assert.equal(await page.getAttribute('#briefTalk','aria-expanded'),'false')
  // The phone gets public web citations only: site name, address, date and stale mark.
  // Project sources, raw titles, excerpts and the desktop note never arrive.
  const internal=['Venue guide','Parks calendar','Autumn swap decision','Volunteer list','Catalog listing','seats 80 and has','drainage work','park flooded','Six volunteers','PRIVATE_NOTE']
  const leaked=async()=>{const body=await page.evaluate(()=>document.body.textContent);return internal.filter(value=>body.includes(value))}
  assert.deepEqual(await leaked(),[])
  assert.equal(await page.getAttribute('.briefEvidence','data-status'),'partial')
  assert.match(await text('.briefEvidence'),/^Automatic research · Partial evidence · \d sources? · unverified( · \d may be outdated)?$/)
  assert.equal(await text('.briefEvidenceNote'),'Public evidence may be incomplete or out of date.')
  assert.equal(await text('.advisorEvidence'),'1 advisor ran a web search · 1 advisor link')
  assert.equal(await page.locator('#brief button:not(#briefTalk):not(.briefMore),#brief a,#brief input').count(),0)
  assert.ok(await fits())
  await phoneSummary(page,'phone completed')
  await shot(page,'phone-completed')
  await page.tap('.briefMore')
  assert.match(await text('.briefFull'),/Full answer · Atlas/i)
  assert.ok((await text('.briefFull')).includes('The booking fee could change the decision.'))
  const cited=await page.locator('.briefSources li').allInnerTexts()
  assert.ok(cited.length>=1 && cited.length<=3)
  for(const row of cited) assert.match(row,/^example\.org · Web · .+\n+https:\/\/example\.org\//)
  assert.deepEqual(await leaked(),[])
  assert.ok(await fits())
  await shot(page,'phone-completed-expanded')
  // The page itself also refuses anything beyond public web metadata, whatever the stream carries.
  await page.evaluate(()=>{
    data.research={status:'partial',note:'<b>Web not checked.</b>',sources:[
      {kind:'project',title:'HOSTILE_PROJECT',url:'https://example.org/p',excerpt:'HOSTILE_EXCERPT'},
      {kind:'web',title:'<img src=x onerror=alert(1)>',url:'javascript:alert(1)',date:'2026-02-31',excerpt:'HOSTILE_EXCERPT'},
      {kind:'web',title:'example.net',url:'https://user:pass@example.net/a',date:'2026-03-04',stale:true},
      {kind:'web',title:'example.com',url:'https://example.com/guide',date:'2026-03-04'},{kind:'web'},null]}
    renderBrief()
  })
  assert.equal(await text('.briefEvidence'),'Automatic research · Partial evidence · 3 sources · unverified · 1 may be outdated')
  assert.equal(await text('.briefEvidenceNote'),'<b>Web not checked.</b>')
  assert.deepEqual(await page.locator('.briefSources li').allInnerTexts(),['<img src=x onerror=alert(1)> · Web · 2026-02-31','example.net · Web · Mar 4, 2026 · May be outdated','example.com · Web · Mar 4, 2026\n\nhttps://example.com/guide'])
  assert.equal(await page.locator('#brief img,#brief b,#brief a,#brief script').count(),0)
  assert.ok(!(await page.evaluate(()=>document.body.textContent)).match(/HOSTILE|javascript:|user:pass/))
  for(const [status,line] of [['searching','Checking sources…'],['cancelled','Cancelled'],['unavailable','Unavailable'],['ready','No sources found']]){
    await page.evaluate(status=>{data.research={status,sources:[],note:'Web not checked.'};renderBrief()},status)
    assert.equal(await text('.briefEvidence'),'Automatic research · '+line)
    assert.equal(await page.locator('.briefEvidenceNote').count(),status==='unavailable'?1:0)
    assert.equal(await page.locator('#brief button:not(#briefTalk):not(.briefMore):not(.briefFull button)').count(),0)
    if(status==='unavailable') await shot(page,'phone-research-unavailable')
  }
  await page.evaluate(()=>{data.research={status:'unavailable',sources:[],note:'Search reported. No public citations available.'};renderBrief()})
  assert.equal(await text('.briefEvidence'),'Automatic research · No usable citations')
  await page.evaluate(()=>{data.research={status:'other',sources:[]};renderBrief()})
  assert.equal(await page.locator('.briefEvidence').count(),0)
  // Plan keeps the existing decision card.
  await page.getByRole('button',{name:'Plan',exact:true}).tap()
  await page.waitForSelector('aside .decision .nextStep')
  assert.equal(await page.locator('aside .decision section').count(),5)
  assert.equal(await page.isHidden('#brief'),true)
  await page.tap('#chatTab')
  // One toggle swaps the brief for the whole discussion and back.
  await page.tap('#briefTalk')
  assert.equal(await page.isVisible('#history'),true)
  assert.equal(await page.locator('#chat article:visible').count(),fixtures.completed.length)
  assert.equal(await page.locator('.briefAnswer,.briefMore').count(),0)
  assert.equal(await text('#briefTalk'),'Hide discussion')
  assert.equal(await page.getAttribute('#briefTalk','aria-expanded'),'true')
  assert.equal((await page.innerText('body')).split(stale).length,2)
  assert.ok(await fits())
  await shot(page,'phone-discussion-open')
  await page.tap('#briefTalk')
  assert.equal(await page.isHidden('#history'),true)
  assert.equal(await page.isVisible('.plainAdvice'),true)
  viewer.stop()

  viewer=await join(room('long'),false)
  const shown=await text('.plainAdvice')
  assert.ok(shown.endsWith(' …') && countWords(shown)<=leadLimit && !shown.includes('Point 3'))
  const longSummary=await phoneSummary(page,'phone long')
  assert.deepEqual(critical(longSummary.text),[])
  assert.ok((await text('#brief')).includes('Also noted: '+late))
  assert.ok(await page.evaluate(()=>{const b=document.getElementById('brief');return b.scrollHeight<=b.clientHeight+1}),'phone long brief fits without scrolling')
  assert.ok(await fits())
  type.push(await typography(page,true,'phone long'))
  await shot(page,'phone-long')
  // The full answer and every dropped detail are one tap away, unchanged.
  await page.tap('.briefMore')
  assert.ok((await text('.briefFull')).includes('Point 13 covers access') && (await text('.briefFull')).includes(late))
  await page.tap('.briefMore')
  for(const [width,height] of [[320,568],[594,368],[860,390]]){
    await page.setViewportSize({width,height})
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    assert.ok(await fits(),'phone layout at '+width+'×'+height)
    assert.equal(await page.isHidden('aside'),true,'Plan waits to be opened at '+width+'×'+height)
    if(width===320) await shot(page,'phone-long-320x568')
  }
  await page.setViewportSize({width:390,height:844})
  viewer.stop()

  viewer=await join(room('pictured'),false)
  assert.deepEqual(await page.locator('.briefAnswer .briefPart h3').allInnerTexts(),['Provisional recommendation','Why','Next step'])
  type.push(await typography(page,true,'phone provisional',3))
  await phoneSummary(page,'phone provisional')
  assert.ok(await fits())
  await shot(page,'phone-provisional')
  await page.setViewportSize({width:320,height:568})
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  type.push(await typography(page,true,'phone provisional 320',3))
  await shot(page,'phone-provisional-320x568')
  await page.setViewportSize({width:390,height:844})
  viewer.stop()

  // Replies are offered only when the desktop allowed them for this tab.
  viewer=await join(room('pending'),true)
  assert.match(await text('.briefBy'),/Your input needed/i)
  assert.equal(await text('.briefText'),'Before deciding I need one detail.\nWhich budget applies to you?')
  // The composer under the question is the one reply action.
  assert.equal(await page.locator('#brief button:not(#briefTalk):not(.briefMore)').count(),0)
  assert.equal(await page.isVisible('#composer #draft:enabled'),true)
  assert.equal((await page.innerText('body')).split('Which budget applies to you?').length,2)
  assert.deepEqual(sent,[])
  await shot(page,'phone-pending-clarification')
  viewer.stop()
  viewer=await join(room('pending'),false)
  assert.match(await text('#brief'),/Reply on desktop\. This tab is read only\./)
  assert.equal(await page.isHidden('#composer'),true)
  viewer.stop()

  viewer=await join(room('blocked'),false)
  assert.match(await text('.briefBy'),/To verify/i)
  assert.match(await text('#brief'),/Provisional recommendation\s+North park\./i)
  await shot(page,'phone-blocked')
  viewer.stop()

  for(const [name,line] of [['superseded',stale],['supersededQuestion','Which budget applies to you?']]){
    viewer=await join(room(name),true)
    assert.equal(await page.locator('.briefAnswer').count(),0)
    assert.match(await text('.briefStatus'),/not shown as current/)
    assert.ok(!(await text('#brief')).includes(line))
    assert.equal(await page.isVisible('#history'),true)
    assert.equal(await page.locator('.briefMore').count(),0)
    if(name==='superseded'){
      await shot(page,'phone-superseded')
      viewer.setActivity('running')
      await page.waitForFunction(()=>document.querySelector('.briefStatus')?.textContent==='Discussing…')
      assert.ok(!(await text('#brief')).includes(line))
      await shot(page,'phone-running')
    }
    await page.tap('#briefTalk')
    await page.tap('.briefMore')
    assert.match(await text('.briefFull'),/· Atlas · not current/i)
    viewer.stop()
  }
  assert.deepEqual(sent,[])
  assert.deepEqual(errors,[])
  await page.close()
  console.log('PASS phone tab · completed, long, pending with and without replies, blocked, superseded, running, discussion toggle, no repeated goal or answer, public citations only, Plan intact and four sizes')
}

async function run(){
  // The brief is built once and reused by both surfaces.
  for(const name of Object.keys(fixtures)) assert.ok(summaryWords(atlasBrief(room(name)))<=wordLimit,name)
  // The long input itself is far over the budget. It is never shortened to pass.
  assert.ok(countWords(longText)>180)
  const browser=await chromium.launch({headless:true,executablePath:process.env.ROUNDTABLE_CHROMIUM||undefined})
  try{
    await renderer(browser)
    await desktop(browser)
    await phone(browser)
    console.log('PASS typography · '+type.join(' · '))
    console.log('PASS rendered summary word counts, limit '+wordLimit+' · '+Object.entries(counts).map(([name,value])=>name+' '+value).join(' · '))
    console.log('Previews · '+out+'\n'+shots.map(path=>'  '+path).join('\n'))
  }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
