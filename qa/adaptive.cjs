// Isolated fixtures for independent evidence review and adaptive meeting length.
// Real desktop panel and loopback phone tab with synthetic providers. No app connection,
// model, external page, live meeting or stored user data. Previews go to a temporary folder.
// Match the calendar recorded in the desktop and phone fixtures.
const timezoneId='America/Los_Angeles'
process.env.TZ=timezoneId
const {chromium}=require('playwright')
const {readFileSync,mkdirSync}=require('node:fs')
const {stripTypeScriptTypes}=require('node:module')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const assert=require('node:assert/strict')
const {registerResearch}=require('../src/researchWorker.ts')
const {materialClaims,runReview}=require('../src/evidenceReview.ts')
const {readNexusComparison}=require('../src/nexusMetadata.ts')
const {registerMeetingStore}=require('../src/meetingStore.ts')
const {openViewer,mobileView,MobileError}=require('../src/mobile.ts')
const {handoff}=require('../src/brief.ts')
const {executionPlan}=require('../src/execution.ts')
const {meetingState}=require('../src/outcomes.ts')
const {meetingStatus}=require('../src/status.ts')
const {restore,webBack,controlStamp}=require('../src/meeting.ts')
const {atlasBrief,countWords,factLine,plainLimit,summaryWords,wordLimit}=require('../src/atlasView.ts')
// What the default card must not show: the old counts and categories, markup, or an address as text.
const oldLabels=/Claims ·|\d+ confirmed|claims confirmed|Unsupported|Reported only|Reported, not verified|Round \d|research (?:partial|unavailable)|Provisional, not independently confirmed|What would change it|Next step|Blocked ·/
const markup=/\*\*|__|`|\]\(|\[|\]|https?:|www\.|…/
const plainOrder=['plainAdvice','plainLabel','Checked','Saved questions','To decide','atlasFoot','atlasMore']

const out=process.env.ADAPTIVE_PREVIEW_DIR || join(tmpdir(),'nexus-adaptive','previews')
mkdirSync(out,{recursive:true})
const shots=[]
async function shot(target,name){
  const path=join(out,name+'.png')
  await target.screenshot({path})
  shots.push(path)
}
const {officialResponses}=require('./official.ts')
const {examples,scenario,simulatedDraft,approve,position}=require('./passages.ts')
const pageCases=new Map()
// A disagreement sits after the reasons and before when to choose differently. A full answer takes the place of the
// short lines, which stand in Details, and never repeats the headline.
async function splitPlace(page,room,name){
  const {decision:d,whole}=atlasBrief(room).plain
  if(name.endsWith(' how'))assert.deepEqual(whole,['It works in every window.','Close the pane the same way.'],name)
  if(name.endsWith('price'))assert.deepEqual(whole,[{label:'How to do it',steps:true,points:['Open the plan page.','Try it before you commit.']},{label:'Watch out for',points:['Both plans cover the basics.']}],name)
  if(name.endsWith('conflict'))assert.ok(d.split,name)
  if(!d.split && !whole)return
  const rows=await page.locator('.plainAdvice').first().evaluate(e=>[...e.parentElement.querySelectorAll('.plainAdvice,.plainList li,.plainRow')].map(n=>n.textContent))
  if(!whole)return assert.deepEqual(rows.slice(0,5),[d.pick,...d.why,d.split,d.change],name)
  const parts=whole.flatMap(p=>typeof p==='string'?[p]:[p.label,...p.points])
  assert.deepEqual(rows.slice(0,parts.length+2),[d.pick,...parts,'First step: '+d.first],name)
  // Real headings, and numbers only on steps.
  for(const {label,steps,points} of whole.filter(p=>p.label)){
    const list=page.getByRole('heading',{name:label,exact:true}).locator('xpath=following-sibling::*[1]')
    assert.deepEqual([await list.evaluate(e=>e.tagName),await list.getByRole('listitem').allTextContents()],[steps?'OL':'UL',points],name)
  }
  const [foot,box]=name.startsWith('phone')?['.briefFoot','.briefStatusMore']:['#atlasStatusMore > summary','#atlasClaimBox']
  await page.click(foot)
  const details=await page.innerText(box)
  for(const line of [...d.why,d.change])assert.ok(details.includes(line),name+' '+line)
  assert.doesNotMatch(details,/Full answer|Both plans cover|every window/)
  await page.click(foot)
}
const people=['codex','claude']
const bot={name:'Atlas',id:'atlas',agent:'codex'}
const key='meeting-v1'
const today=new Date().toISOString().slice(0,10)
const release='https://github.com/SOTAmachine/orca-roundtable/releases/tag/v1.2.3'
const listing='https://raw.githubusercontent.com/stablyai/orca-community-plugins/main/orca-catalog.json'
const github='https://api.github.com/repos/SOTAmachine/orca-roundtable/releases/latest'
const trial='Is next week a good time for the reading room to update Nexus, its discussion plugin for Orca, to its newest stable release? Weigh the official SOTAmachine/orca-roundtable GitHub release against the Orca community catalog, then say update or wait. Give dates for your sources and name the gaps. No action needed.'
const overclaim='[[settled]] Recommendation - Upgrade now.\nSupporting evidence - The release is confirmed. The catalog listing is confirmed.\nNext action - Upgrade today.'
const kindOf=prompt=>prompt.includes('independent evidence reviewer')?'review':prompt.includes('read-only public fact checker')?'recheck':
  prompt.includes('Test that recheck')?'retest':prompt.includes('Anonymous peer review')?'challenge':prompt.includes('Final position round')?'position':'opening'
const rows=(prompt,tag)=>prompt.split('\n').filter(line=>new RegExp('^'+tag+'\\d+ ').test(line))
  .map(line=>({id:line.slice(0,line.indexOf(' ')),...JSON.parse(line.slice(line.indexOf(' ')+1))}))

// The shape of the saved meeting: advisor replies in markdown with inline links, six reviewed claims that
// stayed reported, three more facts added by Atlas, a blocked run and a tagged recommendation. Synthetic text only.
const liveShape=()=>{
  const codex='**Facts:** [GitHub\'s latest stable release, Dec 18, 2026]('+release+') and the [community catalog, checked Dec 18, 2026]('+listing+') both list Nexus v1.2.3. '+
    'The `orca-plugin.json` manifest in the tagged release declares **minimum Orca host 0.9.4**, which is older than the host most installs run today. '+
    'Risk: the release notes mention a one-time migration of saved meetings that runs on first start and cannot be undone without a backup of the meeting store taken beforehand, so anyone who skips the backup has no supported way back to the previous version if the migration misreads an older archive. '+
    '_Recommendation:_ I would upgrade after a backup.'
  const claude='## What I found\n\n- The [catalog entry]('+listing+') was last updated on Dec 18, 2026 and lists **1.2.3** as the newest version.\n'+
    '- The release assets were published by the __SOTAmachine__ account, see '+release+'.\n'+
    '- Version 1.2.2 remains listed in the catalog history as the previous release.\n\n**My view:** upgrade once the backup restores cleanly.'
  const chair='Recommendation - Upgrade Nexus to 1.2.3 this week, after exporting the meeting store. The two sources agree on the version.\n'+
    'Supporting evidence - GitHub and the catalog both list 1.2.3. The migration takes under a minute on a typical install. Earlier archives were tested against the new format. The previous version can be reinstalled from the catalog at any time.\n'+
    'Unresolved questions - Whether the one-time migration has been tested on archives older than 1.0.\n'+
    'Next action - Export the meeting store, then upgrade one machine first.'
  const messages=[
    {by:'you',text:trial,at:Date.UTC(2026,11,20,14,0),dispatch:{people,debate:true}},
    {by:'codex',phase:'opening',searched:true,at:Date.UTC(2026,11,20,14,1),text:codex},
    {by:'claude',phase:'opening',searched:true,at:Date.UTC(2026,11,20,14,1),text:claude},
    {by:'codex',phase:'challenge',at:Date.UTC(2026,11,20,14,2),text:'I agree with the version. The migration risk is the open point.'},
    {by:'claude',phase:'challenge',at:Date.UTC(2026,11,20,14,2),text:'Agreed. Nobody here has checked the migration on old archives.'},
    {by:'chair',chairName:'Atlas',phase:'synthesis',outcome:'research',at:Date.UTC(2026,11,20,14,4),text:chair}]
  // Claims exactly as the review picks and stores them from these messages: one complete sentence each.
  const findings=materialClaims({people,messages,models:{}}).map(c=>({state:'reported',kind:c.kind,by:c.by,agent:c.agent,message:c.message,claim:c.text}))
  return {sessionId:'live-shape',length:'adaptive',format:'debate',messages,
    review:{status:'partial',reviewers:['Claude','Codex'],note:'No current public source addressed these claims.',findings},
    adaptive:{round:2,phase:'stopped',stop:'blocked',reason:'The chair reply states something no confirmed source supports. No decision is recorded.',ms:184000,
      requests:{used:10,ceiling:13,discussion:4,review:2,recheck:1,challenge:1,chair:2}}}
}
// A sample meeting as a regression fixture. Synthetic text only. Two advisors repeat the
// same two facts that the direct read of GitHub and the catalog holds, the chair recommends waiting, gives a source
// address on its own line and names the next step. The claims and their states are whatever the review code under
// test makes of these messages and records, so the same fixture shows the earlier result on earlier code.
const pad=n=>String(n).padStart(2,'0')
const now=new Date()
const localToday=now.getFullYear()+'-'+pad(now.getMonth()+1)+'-'+pad(now.getDate())
const saidToday=now.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})
const release8='https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.3.6'
const sampleMeetingSources=()=>[
  {kind:'web',title:'GitHub release · direct read',url:release8,date:localToday,read:localToday,excerpt:'GitHub lists v0.3.6 as the latest stable release. Retrieved '+localToday+'.'},
  {kind:'web',title:'Orca community catalog · direct read',url:listing,read:localToday,stale:true,excerpt:'The catalog lists 0.3.6 for sotamachine.roundtable. Retrieved '+localToday+'. No publication date supplied.'}]
async function sampleMeetingShape(){
  const codex='**Facts:** GitHub marks [v0.3.6]('+release8+') as Latest, published '+saidToday+'. The Orca community catalog lists Nexus 0.3.6. The catalog entry pins commit 4f2a9c1 for 0.3.6.\n\n'+
    '**Unverified:** I could not confirm that the commit in the listing matches the v0.3.6 tag.\n\n**Recommendation:** I would wait until the pinned commit is checked.'
  const claude='- The catalog lists 0.3.6 and GitHub marks v0.3.6 Latest.\n- The v0.3.6 release notes list a fix for the phone tab and no breaking changes.\n'+
    '- Release integrity is unverified: no checksum or signature is listed for the v0.3.6 assets.\n- Nexus 0.3.6 requires Orca 1.4.0 or newer according to its manifest.\n\nI would wait one day.'
  const chair='Recommendation - Provisionally wait on Nexus v0.3.6.\nSupporting evidence - See the release page.\n'+release8+'\n'+
    'Unresolved questions - Whether the commit in the listing matches the v0.3.6 tag.\n'+
    'Next action - Confirm the pinned commit, the download and the Orca version before updating.'
  const at=minute=>Date.UTC(2026,11,20,14,minute)
  const messages=[
    {by:'you',text:trial,at:at(0),dispatch:{people,debate:true}},
    {by:'codex',phase:'opening',searched:true,at:at(1),text:codex},
    {by:'claude',phase:'opening',searched:true,at:at(1),text:claude},
    {by:'codex',phase:'challenge',at:at(2),text:'I agree on the version. The pinned commit is the open point.'},
    {by:'claude',phase:'challenge',at:at(2),text:'Agreed. Nobody here has checked the commit or the assets.'}]
  const room={people,models:{},preferences:{},messages}
  const review=await runReview({room,claims:materialClaims(room),sources:sampleMeetingSources().map(s=>({...s,direct:true})),seats:people,signal:new AbortController().signal,current:()=>true,
    ask:async turn=>({text:JSON.stringify(rows(turn.prompt,'C').map(c=>({claim:c.id,verdict:'none'})))})})
  return {sessionId:'run-3',length:'adaptive',format:'debate',
    messages:[...messages,{by:'chair',chairName:'Atlas',phase:'synthesis',outcome:'research',at:at(4),text:chair}],review,
    research:{status:'partial',sources:sampleMeetingSources(),note:'Official metadata read directly. Compatibility and release integrity remain unverified. Some dates are old or unknown.'},
    adaptive:{round:2,phase:'stopped',stop:'blocked',reason:'4 material claims are missing a direct source. No decision is recorded.',ms:212000,
      requests:{used:9,ceiling:14,discussion:4,review:2,recheck:1,challenge:1,chair:1}}}
}
const liveOnly=!!process.env.LIVE_SHAPE_ONLY

// Five invented meetings in the shape the plugin saves: messages, automatic research, review and run record.
// The groups, the release and every message in them are made up.
const librarySaved=()=>JSON.parse(readFileSync(join(__dirname,'example-library.json'),'utf8'))
const choirSaved=()=>JSON.parse(readFileSync(join(__dirname,'example-choir.json'),'utf8'))
const potterySaved=()=>JSON.parse(readFileSync(join(__dirname,'example-pottery.json'),'utf8'))
function birdwalkSaved(follow){
  const {followup,...main}=JSON.parse(readFileSync(join(__dirname,'example-birdwalk.json'),'utf8'))
  return follow?{...main,messages:[...main.messages,...followup.messages],research:followup.research}:main
}
async function birdwalkScreen(page,phone,follow){
  const card=phone?'#brief':'#atlasAnswer'
  const foot=phone?'.briefFoot':'#atlasStatusMore > summary'
  const text=await page.innerText(card)
  assert.match(text,/Update through Orca when the commits agree/)
  assert.match(text,/Compare the release tag’s commit with the catalog pin/)
  assert.doesNotMatch(text,/Live tag|Runtime|Web switch|git ls-remote|Suggested check|five walk stages|Refresh brief/)
  assert.deepEqual(await page.locator(card+' .plainList li').allTextContents(),[
    "Does the catalog's pinned commit match the v0.3.6 tag?",'Does your Orca meet the 1.2.40 minimum?','Is the package itself intact?'])
  await shot(page,(phone?'phone':'desktop')+'-birdwalk'+(follow?'-follow':''))
  await page.click(foot)
  const details=await page.innerText(phone?'.briefStatusMore':'#atlasStatusMore')
  assert.match(details,/2 facts checked directly, 5 reported by advisors, 1 statement not readable/)
  assert.match(details,/Statements Nexus could not read · 1/)
  assert.doesNotMatch(details,/Matches a direct read/)
  assert.match(details,/How to check\s+Run .*git ls-remote/)
  assert.doesNotMatch(details,/Web switch/)
  await page.click(foot)
  await page.click(phone?'.briefMore':'#atlasMore')
  const full=await page.innerText(phone?'.briefFull':'#atlasFull')
  assert.match(full,/2 facts checked directly, 5 reported by advisors, 1 statement not readable/)
  assert.doesNotMatch(full,/five walk stages|Unparsed statement/i)
  if(!follow) assert.match(full,/GitHub release v0\.3\.6, Dec 18, 2026/)
}
async function comparisonScreen(page,where){
  const box=page.locator('.'+where+'Comparison')
  await box.locator('summary').click()
  const table=box.locator('.replyTable table')
  assert.ok(await table.isVisible())
  assert.deepEqual(await table.locator('th').allTextContents(),['Record','GitHub','Orca catalog'])
  assert.equal(await table.locator('tbody tr').count(),5)
  assert.deepEqual(await table.locator('tbody tr').first().locator('td').allTextContents(),['Version','v0.3.6','0.3.6'])
  assert.ok(await table.evaluate(el=>el.parentElement.getBoundingClientRect().width<=innerWidth))
  await box.locator('summary').click()
}
async function potteryScreen(page,phone=false){
  const where=phone?'phone':'desktop'
  const talk=phone?'#briefTalk':'#atlasTalk'
  const detail=phone?'.briefFoot':'#atlasStatusMore > summary'
  const more=phone?'.briefMore':'#atlasMore'
  const full=phone?'.briefFull':'#atlasFull'
  const log=phone?'#chat':'#messages'
  await page.click(detail)
  const box=await page.innerText(phone?'.briefFootLine >> xpath=../..':'#atlasStatusMore')
  assert.match(box,/2 of 9 claims confirmed/)
  assert.match(box,/Claims · 9 · 2 confirmed/)
  assert.equal(box.match(/Matches a direct read/g)?.length,2)
  for(const line of sevenReads) assert.ok(box.includes(line),line)
  assert.match(box,/Can we verify “Each reply names 3ac91e7 as the commit”\?/)
  assert.match(box,/The two places show the same number\./)
  assert.ok(box.includes('https://github.com/SOTAmachine/orca-roundtable v0.3.6*'))
  assert.doesNotMatch(box,/Version comparison|Risks and limitations|Undated catalog, read/)
  await comparisonScreen(page,'detail')
  await shot(page,where+'-pottery-details')
  await page.click(detail)
  await page.click(more)
  const answer=await page.innerText(full)
  await comparisonScreen(page,'source')
  await comparisonScreen(page,'answer')
  assert.match(answer,/Claims · 9 · 2 confirmed/)
  assert.match(answer,/GitHub release, Dec 18, 2026/)
  assert.match(answer,/Orca catalog, read Dec 19/)
  assert.doesNotMatch(answer,/No held evidence addresses this|December 18, 2026 —/)
  assert.equal(await page.locator(full+' ul.replyList').count()>0,true)
  await page.click(more)
  await page.click(talk)
  const table=page.locator(log+' .replyTable table').first()
  await table.scrollIntoViewIfNeeded()
  assert.deepEqual(await table.locator('th').allTextContents(),['Record','GitHub','Orca catalog'])
  assert.deepEqual(await table.locator('tbody tr').first().locator('td').allTextContents(),['Version','v0.3.6','0.3.6'])
  assert.equal(await table.locator('tbody tr').count(),5)
  assert.ok(await page.locator(log+' ul.replyList li').count()>=4)
  assert.ok(await page.locator(log+' ol.replyList li').count()>=3)
  assert.match(await page.innerText(log),/GitHub release page, 18 Dec 2026/)
  assert.doesNotMatch(await page.innerText(log),/\|---\||\| Version \|/)
  assert.ok(await table.evaluate(t=>getComputedStyle(t.parentElement).overflowX==='auto' && t.parentElement.clientWidth<=innerWidth))
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  await shot(page,where+'-pottery-table')
  console.log('PASS pottery example '+where+' · comparison table, lists, complete links, two direct matches, open questions and suggested check')
}
const sevenReads=require('../src/calendar.ts').localDay()==='2026-12-19'?
  ['GitHub marks v0.3.6 as the latest release (Dec 18, 2026).','The Orca catalog lists 0.3.6 (read Dec 19).']:
  ['Saved read, Dec 19, 2026 — GitHub marked v0.3.6 as the latest release (Dec 18, 2026).','Saved read, Dec 19, 2026 — The Orca catalog listed 0.3.6.']
const sevenFacts=sevenReads.join(' ')
function assertChoir(card){
  assert.equal(card.checked,sevenFacts)
  assert.match(card.advice,/^Update to Nexus v0\.3\.6/)
  assert.match(card.label,/Advisor consensus/)
  assert.equal(card.open,'Is your installation compatible? | Is the package itself intact? | Do agent handoffs work reliably in a live meeting?')
  assert.match(card.step,/^Check your installed Orca version/)
}
// The same meeting with the review worked out again by the code under test, from the same messages and the same
// two records, flagged as the direct reads they were. The stub reviewer finds nothing.
// The release record carries the publication day the fixed reader records. Nothing is sent anywhere.
async function libraryShape(){
  return reviewedShape(librarySaved(),'2026-12-18')
}
async function reviewedShape(saved,publicationDay){
  const code=require('../src/evidenceReview.ts')
  if(typeof code.splitByRecords!=='function') return saved
  const now=Date.now
  Date.now=()=>saved.review.at
  try{
    const room=restore({sessionId:'fixture',...structuredClone(saved)},saved.people)
    const before={...room,messages:room.messages.slice(0,5)}
    const sources=saved.research.sources.map(source=>({...source,direct:true,...(source.date && publicationDay?{date:publicationDay}:{})}))
    const claims=code.splitByRecords(code.materialClaims(before),sources,saved.messages[0].text)
    const review=await code.runReview({room:before,claims,sources,seats:saved.people,signal:new AbortController().signal,current:()=>true,
      ask:async turn=>({text:JSON.stringify(turn.prompt.split('\n').filter(line=>/^C\d+ /.test(line)).map(line=>({claim:line.split(' ')[0],verdict:'none'})))})})
    return {...saved,review,research:{...saved.research,sources:sources.map(({direct,...source})=>source)}}
  } finally { Date.now=now }
}
// The chair wrote "Provisionally wait on Nexus v0.3.6." The hedge is carried by the label.
const libraryAdvice='Wait on Nexus v0.3.6.'
// One open question per line, three at most. The other two are behind Details.
const libraryOpen='Is your installation compatible? | Does the download match the published checksum? | Do the release and catalog point to the same commit?'
const libraryOpenAll=['Is your installation compatible?','Does the download match the published checksum?','Do the release and catalog point to the same commit?','Do agent handoffs work reliably in a live meeting?','Can we verify “No record shows a trial with a real agent”?']
const libraryStep='Compare the listing’s pinned commit and checksum with the official release page.'
const libraryFoot='Stopped after 1:08. The extra search found nothing new.'
const libraryChecked='Saved read, Dec 18, 2026 — GitHub marked v0.3.6 as the latest release (Dec 18, 2026). Saved read, Dec 18, 2026 — The Orca catalog listed 0.3.6.'

async function desktop(browser){
  const page=await browser.newPage({timezoneId,viewport:{width:760,height:900},colorScheme:'dark'})
  page.setDefaultTimeout(6000)
  const errors=[],calls=[],replies=[],chairs=[],aborted=[],reads=[]
  page.on('pageerror',e=>errors.push(e.message))
  const records={},writes=[]
  const handlers={}
  const api={storage:{get:async k=>structuredClone(records[k]),set:async(k,v)=>{writes.push(k);records[k]=structuredClone(v)}},
    panels:{handle:(name,handler)=>handlers[name]=handler}}
  registerMeetingStore(api,async()=>{throw Error('Execution is out of scope')})
  // offline: both official reads fail, as in the trial with zero automatic citations.
  let replay=false,reading,publicTopic=false
  const publicReads=[]
  const publicExample=examples[0]
  let offline=false,hold,holdChallenge,stale=false,found=true,answered=false,recap,chairSay
  // A paired phone, as the panel sees it: one claimed message and the receipt the panel sends back.
  let phoneClaim,failPost
  const acks=[]
  registerResearch(api,async()=>{
    if(publicTopic)return {text:'[]',searched:true}
    throw Error('No model search is expected for the explicit comparison')
  },signal=>readNexusComparison(signal,async url=>{
    reads.push(url)
    if(offline) return new Response('',{status:503})
    if(reading) await reading.promise
    const data=replay?officialResponses():officialResponses('1.2.3',stale?'1.2.2':'1.2.3',today+'T00:00:00Z')
    if(!data[url]) throw Error('Unexpected URL '+url)
    return Response.json(data[url])
  },7000,true,'1.4.318'),async url=>{
    publicReads.push(url)
    const i=['https://primary.example.org/price','https://second.example.org/price'].indexOf(url)
    return i<0?null:require('../src/document.ts').documentRead(url,require('./passages.ts').site(publicExample.claims[i]))
  })
  // Each opening states exactly what a direct read holds, with links, and then gives advice. Only that wording can be confirmed,
  // and only by a record Nexus read itself. Any added word, such as "as of this morning", leaves the sentence reported.
  const openings={
    codex:'GitHub lists v1.2.3 as the latest stable release, see '+release+' and https://github.com/SOTAmachine/orca-roundtable/releases. I would take a backup before upgrading.',
    claude:'The community catalog lists 1.2.3 for Nexus, see '+listing+' and https://github.com/stablyai/orca-community-plugins. Upgrade once the backup restores cleanly.'}
  let followupClaim=''
  async function reply(input){
    if(publicTopic && input.prompt.startsWith('Independent answer review.'))return approve(input.prompt)
    if(publicTopic && input.prompt.startsWith('Independent passage review.')){
      assert.equal(input.agent,'claude')
      assert.equal(input.access,'chat')
      return {text:'[{"id":1,"verdict":"supports","caveat":false},{"id":2,"verdict":"supports","caveat":false}]'}
    }
    const kind=kindOf(input.prompt)
    if(publicTopic && kind==='opening')return {text:input.agent==='codex'?'Source: https://primary.example.org/price | '+publicExample.claims[0]+'\nSource: https://second.example.org/price | '+publicExample.claims[1]:'I prefer comparing the rates.'}
    replies.push({...input,kind})
    if(publicTopic && kind==='position')return {text:position(publicExample.id)}
    if(kind==='position') return {text:'I recommend a backup first.'}
    if(kind==='opening') return {text:followupClaim || openings[input.agent],searched:input.access==='web'}
    if(kind==='challenge'){
      if(holdChallenge) await holdChallenge.promise
      return {text:'I agree on the backup. I would still rehearse the rollback first.'}
    }
    if(kind==='review'){
      const claims=rows(input.prompt,'C'),evidence=rows(input.prompt,'E')
      return {text:'```json\n'+JSON.stringify(claims.map(claim=>{
        const wanted=claim.text.match(/\d+\.\d+\.\d+/)?.[0]
        const topic=/catalog/i.test(claim.text)?/catalog/i:/release/i
        const hit=evidence.find(e=>topic.test(e.title))
        if(!hit) return {claim:claim.id,verdict:'none'}
        return hit.excerpt.includes(wanted)?{claim:claim.id,verdict:'supported',evidence:hit.id,quote:hit.excerpt.match(/lists [^.]*\d+\.\d+\.\d+/)[0]}:
          {claim:claim.id,verdict:'contradicted',evidence:hit.id,quote:hit.excerpt.match(/lists [^.]*\d+\.\d+\.\d+/)[0]}
      }))+'\n```'}
    }
    if(kind==='recheck'){
      if(hold) await hold.promise
      if(!found) return {searched:true,text:'[]'}
      const catalog=/catalog/i.test(input.prompt.split('\n')[3])
      return {searched:true,text:JSON.stringify([catalog?
        {title:'Orca community catalog',url:listing,date:today,excerpt:'The catalog lists 1.2.3 for sotamachine.roundtable.'}:
        {title:'Nexus v1.2.3 release',url:release,date:today,excerpt:'GitHub lists v1.2.3 as the latest stable release.'}])}
    }
    return {text:'The source is the official repository and it is dated today. My remaining doubt is whether the tag is final.'}
  }
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin!=='http://fixture.test' || !/^\/[\w.-]+\.(ts|html|css)$/.test(url.pathname)) return route.abort()
    const data=readFileSync(join(__dirname,'..','src',url.pathname),'utf8')
    const ts=url.pathname.endsWith('.ts')
    return route.fulfill({contentType:ts?'application/javascript':url.pathname.endsWith('.css')?'text/css':'text/html',
      body:ts?stripTypeScriptTypes(data):data})
  })
  await page.exposeFunction('read',api.storage.get)
  await page.exposeFunction('keys',()=>Object.keys(records))
  await page.exposeFunction('write',api.storage.set)
  await page.exposeFunction('aborted',(name,agent)=>{aborted.push(name+':'+agent)})
  let rejectCommit=false
  await page.exposeFunction('bridge',async(name,input)=>{
    if(rejectCommit && name==='room.commit')throw Error('Disk full.')
    calls.push(name)
    if(name.startsWith('room.execution')){errors.push(name);throw Error(name)}
    if(name==='room.commit' && failPost){
      const gate=failPost
      failPost=undefined
      gate.entered.resolve()
      await gate.promise
      throw Error('Simulated failed post')
    }
    if(handlers[name]) return handlers[name](input,{panel:{id:'test',contributionId:'roundtable'},signal:new AbortController().signal})
    if(name==='room.roster') return {states:{codex:'ready',claude:'ready'},synced:true,deepSeekInOrca:false}
    if(name==='room.chairSetup') return {step:'linked',enabled:true,automatic:true,available:true,bot}
    if(name==='room.chairStatus') return {ready:true,message:'Idle'}
    if(name==='room.mobile') return {active:false}
    if(name==='room.phone') return {enabled:false,ready:false}
    if(name==='room.mobileActivity') return true
    if(name==='room.mobileClaim') return phoneClaim
    if(name==='room.phoneConfirm') return true
    if(name==='room.mobileAck'){acks.push(input);return true}
    if(name==='room.updates') return {installed:'0.3.6',nextCheck:Date.now()+60000,laterUntil:0}
    if(name==='room.reply') return reply(input)
    if(name==='room.chair'){
      chairs.push(input)
      if(publicTopic && input.passageAnswer)return {name:'Atlas',text:simulatedDraft(publicExample,input.discussion)}
      // A chair that overclaims on purpose. It tags its reply settled and calls open claims confirmed.
      // The product, not this text, decides what the brief and the meeting state may say.
      if(input.purpose==='summary' && recap) return {name:'Atlas',text:recap}
      if(input.purpose!=='summary' && chairSay) return {name:'Atlas',text:chairSay}
      const unverified=!answered && /"state":"(?:reported|unsupported|stale|contradicted)"/.test(input.review??'')
      return {name:'Atlas',text:unverified?overclaim:
        '[[settled]] Recommendation - Upgrade to 1.2.3 after a verified backup.\nSupporting evidence - GitHub lists 1.2.3 as the latest stable release, and the catalog lists 1.2.3.\nNext action - Take the backup, then upgrade.'}
    }
    errors.push(name)
    throw Error(name)
  })
  await page.addInitScript(()=>{
    window.orca={...(location.hash==='#quoted'?{shell:{openExternal:async()=>{}}}:{}),storage:{get:window.read,keys:window.keys,set:window.write},plugin:{on(name,handler){(window.phoneEvents??={})[name]=handler},request:(name,input,options)=>{
      // Stop must reach the request itself, not only the screen.
      const pending=window.bridge(name,input)
      if(name==='room.reply' && options?.signal){
        const stop=()=>window.aborted(name,input.agent)
        options.signal.addEventListener('abort',stop,{once:true})
        pending.finally(()=>options.signal.removeEventListener('abort',stop)).catch(()=>{})
      }
      if(!options?.signal) return pending
      return Promise.race([pending,new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}))])
    }}}
  })
  const ready=()=>page.waitForSelector('body:not([inert]):not(.busy) #topic:enabled')
  // What the saved meeting stands at, whatever the status chip says.
  const standing=()=>meetingState(restore(structuredClone(records[key]),people))
  const idle=async()=>{
    await ready()
    await page.waitForFunction(()=>document.getElementById('stop').hidden)
  }
  async function saveLayout(){
    const view=page.viewportSize()
    rejectCommit=true
    await page.evaluate(()=>{const el=document.querySelector('#notes');el.value+=' ';el.dispatchEvent(new Event('input'))})
    await page.waitForSelector('#unsaved:not([hidden])')
    assert.match(await page.innerText('#saveFailure'),/meeting isn't saved yet.*disk full/i)
    await page.evaluate(()=>{
      const details=document.getElementById('atlasStatusMore')
      details.open=true
      const list=document.querySelector('#atlasClaimBox ul')??document.getElementById('atlasClaimBox')
      for(let i=0;i<30;i++){
        const li=document.createElement('li')
        li.textContent='The annual plan covers '+(i+1)+' additional accounts.'
        list.append(li)
      }
      const link=document.createElement('a')
      link.textContent=link.href='https://example.org/'+'document'.repeat(75)
      list.prepend(link)
    })
    for(const width of [320,480,700,1100])for(const height of [900,400]){
      await page.setViewportSize({width,height})
      await page.evaluate(()=>{
        const a=document.querySelector('#atlas')
        a.scrollTop=a.scrollHeight
        document.querySelector('#topic').focus()
      })
      await page.waitForTimeout(70)
      const layout=await page.evaluate(()=>{
        const rect=s=>document.querySelector(s).getBoundingClientRect()
        const [pane,composer,bar,box]=['#atlas','#composer','#unsaved','#topic'].map(rect)
        const clipped=['.brand','nav','#atlas','#atlasGoal','#composer','#topic','#unsaved','#saveFailure','#retrySave','#exportLocal'].filter(s=>{
          const r=rect(s)
          return r.left<-.5 || r.right>innerWidth+.5 || !r.height || s!=='#atlasGoal' && (r.bottom>innerHeight+.5 || r.y<-.5)
        })
        const overflow=['body','#workspace','#room','#atlas','#unsaved'].filter(s=>{
          const e=document.querySelector(s)
          return e.scrollWidth>e.clientWidth+1
        })
        return {clipped,overflow,ok:pane.height>30 && pane.bottom<=composer.top+1 && composer.bottom<=bar.top+1 && box.height>=22 && document.activeElement.id==='topic'}
      })
      await shot(page,'warning-'+width+'x'+height)
      assert.deepEqual(layout,{clipped:[],overflow:[],ok:true},width+'x'+height+' '+JSON.stringify(layout))
    }
    const download=page.waitForEvent('download')
    await page.click('#exportLocal')
    const file=readFileSync(await (await download).path(),'utf8')
    assert.ok(file.includes(await page.innerText('#atlasAnswer .plainAdvice')))
    assert.ok(file.includes('## Final card') && file.includes('## Complete meeting record'))
    assert.deepEqual(JSON.parse(file.split('## Complete meeting record\n\n').at(-1)).messages.map(m=>m.text),records[key].messages.map(m=>m.text))
    await page.setViewportSize(view)
    rejectCommit=false
    await page.click('#retrySave')
    await page.waitForSelector('#unsaved[hidden]',{state:'attached'})
  }
  const fresh=async(extra={})=>{
    records[key]={sessionId:'p3-'+Math.random().toString(36).slice(2),people,chairId:bot.id,autoChair:true,web:true,messages:[],notes:'PRIVATE_NOTE',...extra}
    await page.goto('http://fixture.test/panel.html')
    await page.waitForSelector('#setup[open]')
  }
  const choose=(id,value)=>page.evaluate(([id,value])=>{const s=document.getElementById(id);s.value=value;s.onchange()},[id,value])
  const start=async(question=trial)=>{
    await page.fill('#question',question)
    await page.click('#start')
    // Starting archives the previous meeting first. Wait for the saved host message.
    await page.waitForFunction(()=>!document.getElementById('setup').open && document.getElementById('messages').childElementCount>0)
  }
  const since=mark=>replies.slice(mark).map(r=>r.kind)
  // A restored panel must pass the same archive and replacement checks as a
  // fresh one, even if the evidence gate changed how it reads an old outcome.
  async function restartChecks(){
    const seven={sessionId:'saved-seven',revision:'seven-revision',notes:'',pins:[],chairId:bot.id,...choirSaved()}
    const old={people,name:'  Old room  ',pins:[0,99],messages:[{by:'you',text:'Legacy meeting',at:10},{by:'codex',text:'An old reply.',at:11}]}
    async function reopen(saved){
      await page.goto('about:blank')
      records[key]=structuredClone(saved)
      const mark=writes.length
      await page.goto('http://fixture.test/panel.html')
      await idle()
      await page.reload()
      await idle()
      assert.deepEqual(writes.slice(mark),[],'opening and reopening must not write')
      assert.deepEqual(records[key],saved)
    }
    const mobile=async()=>{
      phoneClaim={start:{text:'From the phone',people,web:false,format:'chat',models:{}},firstAt:Date.now(),expires:Date.now()+60000}
      const mark=acks.length
      await page.evaluate(()=>window.phoneEvents['room.mobileMessage']({id:'restart-phone'}))
      assert.equal(acks.length,mark+1)
      return acks.at(-1)
    }
    async function replace(label,refuse=false){
      const prior=structuredClone(records[key]),mark=writes.length,requests=replies.length+chairs.length
      await page.click('#new')
      await page.waitForSelector('#setup[open]')
      await choose('newAccess','chat')
      await choose('newFormat','chat')
      const question='New meeting after '+label
      await page.fill('#question',question)
      await page.click('#start')
      await page.waitForFunction(()=>!document.querySelector('#setup').open || /another panel|could not/i.test(document.querySelector('#startHint').textContent))
      const hint=await page.textContent('#startHint')
      assert.equal(await page.isVisible('#setup'),refuse,label+' · '+hint)
      if(refuse){
        assert.match(hint,/another panel/i)
        assert.deepEqual(records[key],prior)
        assert.deepEqual(writes.slice(mark),[])
        assert.equal(replies.length+chairs.length,requests)
        return
      }
      await idle()
      const archives=writes.slice(mark).filter(k=>k.startsWith('archive-v1-'))
      assert.equal(archives.length,1,label)
      assert.deepEqual(records[archives[0]].messages.map(m=>m.text),prior.messages.map(m=>m.text))
      assert.equal(records[key].messages[0].text,question)
      assert.notEqual(records[key].sessionId,prior.sessionId)
      assert.ok(records[key].revision && records[key].revision!==prior.revision)
    }
    await reopen(seven)
    await replace('choir example')
    await reopen(librarySaved())
    await replace('the saved library example meeting')
    await reopen(old)
    await replace('an older save without a revision')
    const overclaim=structuredClone(seven)
    Object.assign(overclaim.messages.at(-1),{summary:true,outcome:'decided'})
    await reopen(overclaim)
    await replace('a decision downgraded on restore')
    const archived=records[writes.filter(k=>k.startsWith('archive-v1-')).at(-1)]
    assert.equal(archived.messages.at(-1).outcome,'research')
    assert.ok(!archived.messages.at(-1).summary)
    await reopen(overclaim)
    records[key].messages=structuredClone(archived.messages)
    await replace('a concurrent change to the same downgraded decision',true)
    await reopen(seven)
    assert.equal((await mobile()).accepted,true)
    await idle()
    assert.equal(records[key].messages[0].text,'From the phone')
    const phone=structuredClone(records[key])
    await reopen(phone)
    await replace('a phone start')
    await reopen(seven)
    // Another panel saves the same content under a fresh worker revision.
    const {revision,...room}=seven
    const next=await handlers['room.commit']({expected:revision,room},{panel:{contributionId:'roundtable'},signal:new AbortController().signal})
    assert.ok(next.revision && next.revision!==revision)
    const mark=writes.length
    assert.equal((await mobile()).issue,'changed')
    assert.equal(writes.length,mark)
    await reopen(seven)
    records[key]=phone
    await replace('a concurrent phone replacement',true)
    // A legacy writer can change content without a new revision. Do not
    // normalize away a real change, even one with the same displayed value.
    for(const field of ['messages','sessionId','notes','pins','name']){
      await reopen(seven)
      if(field==='messages') delete records[key].messages.at(-1).summary
      else records[key][field]=field==='pins'?[0]:'external'
      await replace('external '+field,true)
    }
    const post={by:'you',text:'Choose a day',at:100,postId:'ab'.repeat(16),dispatch:{people,debate:false,access:'web'}}
    const pending={sessionId:'phone-actions',people,web:true,format:'chat',messages:[post]}
    const stamp=controlStamp(restore(pending,people))
    const answered={...pending,messages:[post,{by:'codex',text:'Monday.',at:101},{by:'claude',text:'Tuesday.',at:102}]}
    async function deliver(claim){
      phoneClaim={firstAt:100,expires:Date.now()+60000,...claim}
      const mark=acks.length
      await page.evaluate(()=>window.phoneEvents['room.mobileMessage']({id:'pending-phone'}))
      assert.equal(acks.length,mark+1)
      return acks.at(-1)
    }
    const charged=replies.length+chairs.length
    for(const saved of [answered,{...pending,messages:[{...post,postId:'cd'.repeat(16)}]}]){
      await reopen(saved)
      assert.equal((await deliver({control:'answer',stamp})).issue,'changed')
      assert.equal(replies.length+chairs.length,charged)
    }
    await reopen(answered)
    const gate=failPost={...Promise.withResolvers(),entered:Promise.withResolvers()}
    const text='Do not use the web.'
    const attempt=deliver({text})
    await gate.entered.promise
    try{
      assert.ok(await page.isVisible('#webBack'))
      assert.ok(await page.isDisabled('#webBack'))
      await page.evaluate(()=>document.querySelector('#webBack').onclick())
    }finally{gate.resolve()}
    assert.equal((await attempt).issue,'save')
    await idle()
    assert.ok(!(await page.innerText('#messages')).includes(text))
    assert.deepEqual(records[key].messages,answered.messages)
    assert.equal(replies.length+chairs.length,charged)
    assert.equal((await deliver({text})).accepted,true)
    await idle()
    assert.equal(records[key].messages.filter(m=>m.text===text).length,1)
    const start=replies.length,pages=count(calls,'room.page')
    await page.fill('#topic','Review https://example.org/test')
    await page.click('#send')
    await idle()
    assert.equal(records[key].messages.filter(m=>m.by==='you').at(-1).newTopic,false)
    assert.equal(count(calls,'room.page'),pages)
    assert.ok(replies.length>start && replies.slice(start).every(r=>r.access==='chat'))
    assert.ok(await page.isVisible('#webBack'))
    console.log('PASS phone dispatch, rollback and same-topic link audit')
    console.log('PASS restart · choir example, legacy, phone, read-only reopen and conflicting desktop and phone writes')
  }
  const count=(list,kind)=>list.filter(k=>k===kind).length
  // Open evidence holds the decision on every default surface. The chair's words stay in the transcript only.
  // The card as drawn. lead: everything except the claim list. claims: one "State · Author: claim" line per row.
  const card=()=>page.evaluate(()=>{
    const answer=document.getElementById('atlasAnswer')
    const label={omitted:'Left out',advice:'Advice',own:'Chair statement, not checked',contradicted:'Contradicted',unsupported:'Unsupported',stale:'Outdated source',reported:'Reported, not verified',confirmed:'Confirmed'}
    // The claim list, the status line and the counts sit behind Details. Read whether or not it is open.
    const claims=[...document.querySelectorAll('#atlasClaimBox .atlasClaims li')].map(li=>label[li.closest('.claimGroup').dataset.state]+' · '+li.dataset.by+': '+li.querySelector('.claimLine').textContent)
    // Open questions are drawn one per line. They are read here joined by " | ".
    const lines=e=>[...e.querySelectorAll('.plainList li')].map(li=>li.textContent)
    const row=part=>{
      const e=answer.querySelector('.plainRow[data-part="'+part+'"]')
      return !e?'':lines(e).length?lines(e).join(' | '):e.textContent.replace(/^[^:]+:\s*/,'')
    }
    const more=document.getElementById('atlasStatusMore')
    return {chip:document.getElementById('atlasChip').textContent,
      lead:[...answer.querySelectorAll('.plainAdvice,.plainLabel,.plainRow,.atlasBy,.atlasFlag,.atlasText,.atlasChange,.atlasPart,p.fine')].map(e=>e.matches('.plainRow') && lines(e).length?'Saved questions: '+lines(e).join(' | '):e.textContent).join('\n'),claims,
      more:answer.querySelector('.plainMore')?.textContent ?? '',openAll:[...document.querySelectorAll('#atlasClaimBox .atlasOpenAll li')].map(li=>li.textContent),
      advice:answer.querySelector('.plainAdvice')?.textContent ?? '',label:answer.querySelector('.plainLabel')?.textContent ?? '',
      checked:row('Checked'),open:row('Saved questions'),step:row('To decide'),foot:document.getElementById('atlasFoot').textContent,
      // Everything a reader sees before opening anything.
      shown:[answer.hidden?'':answer.innerText,more.hidden?'':more.querySelector('summary').innerText].join('\n'),
      claimsInView:[...document.querySelectorAll('.atlasClaims li')].filter(e=>e.checkVisibility()).length,
      status:more.hidden?'':document.getElementById('atlasStatusLine').textContent,
      next:document.getElementById('atlasNextStep').hidden?'':document.getElementById('atlasNextStep').textContent,
      order:[...document.querySelectorAll('#atlasAnswer .plainAdvice, #atlasAnswer .plainLabel, #atlasAnswer .plainRow, #atlasAnswer .atlasFlag, #atlasAnswer .atlasText, #atlasFoot, #atlasNextStep, #atlasMore')]
        .filter(e=>e.offsetParent).map(e=>e.dataset.part || e.id || e.className.split(' ')[0])}
  })
  // The default view: advice, its label, Checked, Saved questions, To decide, one footer line. Nothing else.
  const plainOnScreen=async name=>{
    const drawn=await card()
    assert.deepEqual(drawn.order,plainOrder,name)
    assert.ok(countWords(drawn.shown)<=plainLimit && plainLimit<=90,name+' default card is '+countWords(drawn.shown)+' words')
    assert.ok(!oldLabels.test(drawn.shown),name+': old labels in '+drawn.shown)
    assert.ok(!markup.test(drawn.shown),name+': markup in '+drawn.shown)
    assert.equal(drawn.claimsInView,0,name+': claims are behind Details')
    assert.match(drawn.shown,/Details\s*$/,name)
    for(const line of [drawn.advice,drawn.checked,drawn.step]) assert.match(line,/^\S.*[.!?]$/,name+': a whole sentence: '+line)
    // Open questions: one per line, three at most, each short enough to read at a glance.
    const open=drawn.open.split(' | ')
    assert.ok(open.length>=1 && open.length<=3,name+': '+drawn.open)
    for(const line of open) assert.ok(/^\S/.test(line) && !/\.$/.test(line) && countWords(line)<=32,name+': '+line)
    assert.equal(await page.locator('#atlasAnswer .plainList li').count(),drawn.open==='Nothing left to check.'?0:open.length,name)
    return drawn
  }
  const details='#atlasStatusMore > summary'
  const heldOnScreen=async(name,rows)=>{
    const saved=records[key]
    const last=saved.messages.at(-1)
    assert.equal(last.by,'chair',name)
    assert.match(last.text,/The catalog listing is confirmed\./,name+': the transcript keeps the chair reply word for word')
    assert.equal(last.outcome,'research',name)
    assert.ok(!last.summary,name)
    assert.equal(standing(),'research',name)
    const drawn=await card()
    assert.equal(drawn.chip,'Advice',name)
    assert.equal(drawn.label,'')
    assert.equal(drawn.open,'')
    assert.equal(drawn.advice,name==='stale catalog'?'Wait. The release and catalog versions differ.':'Wait before acting.')
    assert.equal(await page.isVisible('#retryFacts'),true)
    assert.ok(!/not fully checked|Not checked yet|Upgrade now/.test(drawn.lead))
    assert.equal(drawn.claimsInView,0)
    for(const row of rows) assert.ok(drawn.claims.some(line=>row.test(line)),name+' '+row+' in '+drawn.claims.join(' | '))
    assert.ok(!/is confirmed|Upgrade today|Decision reached|No decision yet|stays in the discussion/.test(drawn.lead),name+': '+drawn.lead)
    assert.ok(!/Recommendation/.test(await page.innerText('#atlasAnswer .atlasHead, #atlasAnswer h3').catch(()=>'')),name)
    assert.match(await page.innerText('#messages'),/The catalog listing is confirmed\./,name)
  }
  const summaryOnScreen=async name=>{
    const drawn=await card()
    // The plain card counts every word on screen. A card without one keeps the earlier summary limit.
    const text=drawn.advice?drawn.shown:await page.evaluate(()=>[...document.querySelectorAll('#atlasAnswer > p, #atlasAnswer .atlasPart p, #atlasAnswer .atlasPart li, #atlasRun, #atlasReview, #atlasFoot, #atlasNextStep p')]
      .filter(e=>e.offsetParent).map(e=>e.innerText).join('\n'))
    assert.ok(countWords(text)<=(drawn.advice?plainLimit:wordLimit),name+' summary is '+countWords(text)+' words')
    return countWords(text)
  }

  const sampleMeetingDesktop=async()=>{
    const model=atlasBrief(restore(structuredClone(records[key]),people))
    const drawn=await plainOnScreen('sample meeting')
    // The advice, what was checked, what was not and the one step to decide, in that order, as plain sentences.
    assert.deepEqual([drawn.chip,drawn.advice,drawn.label],['To verify','Wait on Nexus v0.3.6.',"Atlas's saved advice"])
    assert.equal(drawn.checked,model.plain.checked.map(factLine).join(' '))
    assert.match(drawn.checked,/^GitHub marks v0\.3\.6 as the latest release \([A-Z][a-z]{2} \d{1,2}, \d{4}\)\. The Orca catalog lists 0\.3\.6 \(read [A-Z][a-z]{2} \d{1,2}(?:, \d{4})?\)\.$/)
    assert.equal(drawn.open,'Does the commit in the listing match the v0.3.6 tag?')
    assert.equal(drawn.step,"Confirm the pinned commit, the download and the Orca version before updating.")
    assert.match(drawn.foot,/^Stopped after 3:32\. [A-Z][^·]+\.$/)
    // The rest is behind Details.
    await page.click(details)
    assert.ok(!/Confirming or refuting|could change it|No decision yet|Nexus evidence check/.test(await page.innerText('#atlasAnswer')))
    // Six claims, not nine. No address, no fragment. What the direct read holds is confirmed with its source and date.
    // The one line Atlas offered as evidence is listed apart, under its own name, and is not counted as a claim.
    assert.equal(model.claims.filter(c=>c.message!==undefined).length,6)
    assert.equal(await page.innerText('.atlasClaims h4'),'Claims · 6 · 2 confirmed')
    assert.deepEqual(await page.locator('.atlasClaims .claimGroup h5').allInnerTexts(),['Confirmed · 2','Reported only · 4','Atlas’s own statements · not checked · 1'])
    assert.deepEqual(drawn.claims.slice(6),['Chair statement, not checked · Atlas: See the release page.'])
    assert.deepEqual(drawn.claims.slice(0,6),['Confirmed · Codex, Claude: GitHub marks v0.3.6 as Latest, published '+saidToday+'.','Confirmed · Codex, Claude: The Orca community catalog lists Nexus 0.3.6.',
      'Reported, not verified · Codex: The catalog entry pins commit 4f2a9c1 for 0.3.6.','Reported, not verified · Claude: The v0.3.6 release notes list a fix for the phone tab and no breaking changes.',
      'Reported, not verified · Claude: Release integrity is unverified: no checksum or signature is listed for the v0.3.6 assets.','Reported, not verified · Claude: Nexus 0.3.6 requires Orca 1.4.0 or newer according to its manifest.'])
    assert.ok(!/\/\/|github\.com\/|Provisionally wait|Confirm the catalog/.test(drawn.claims.join('\n')))
    assert.deepEqual(await page.locator('.atlasClaims .claimMeta').allInnerTexts().then(list=>list.map(text=>text.trim()).slice(0,6)),
      ['— Codex, Claude · GitHub release · direct read · '+saidToday+' · Matches a direct read','— Codex, Claude · Orca community catalog · read '+saidToday+' · Matches a direct read','— Codex','— Claude','— Claude','— Claude'])
    // One status line. Research, run and review lines are behind it.
    assert.equal(drawn.status,'Blocked · 2 of 6 claims confirmed · Round 2 of 3 · 3:32 · research partial')
    const lines=()=>page.evaluate(()=>[...document.querySelectorAll('.atlasReports > *')].filter(e=>e.offsetParent).map(e=>e.id))
    assert.deepEqual(await lines(),['atlasStatusMore','atlasEvidence','atlasAdvisorEvidence','atlasRun','atlasReview'])
    assert.equal(await page.isVisible('#atlasStatusLine'),true)
    await page.click(details)
    assert.deepEqual(await lines(),['atlasStatusMore'])
    assert.equal(await page.isVisible('#atlasEvidenceNote'),false)
    assert.equal(await page.isVisible('#atlasStatusLine'),false)
    await page.click(details)
    assert.match(await page.innerText('#atlasEvidence'),/Partial evidence · 2 sources[\s\S]*Official metadata read directly\. Compatibility and release integrity remain unverified\. Some dates are old or unknown\./)
    assert.match(await page.innerText('#atlasReview'),/^Independent review \(partial\) · 2 confirmed · 4 reported · Reviewed by Nexus direct read, /)
    await page.click(details)
    // One next step, with the answer. Nothing on the card is cut off or needs scrolling at the normal window size.
    assert.equal(drawn.next,'')
    assert.equal((await page.innerText('#atlas')).match(/To decide:/g).length,1)
    assert.ok(!/Next step/.test(await page.innerText('#atlas')))
    assert.ok(await page.evaluate(()=>{
      const inView=e=>{
        const box=e.getBoundingClientRect()
        for(let p=e.parentElement;p;p=p.parentElement){
          const frame=p.getBoundingClientRect()
          if(getComputedStyle(p).overflowY!=='visible' && (box.top<frame.top-1 || box.bottom>frame.bottom+1)) return false
        }
        return box.top>=0 && box.bottom<=innerHeight
      }
      return [...document.querySelectorAll('.plainAdvice,.plainLabel,.plainRow,#atlasFoot,#atlasMore')].every(inView)
    }),'the whole card is in view at 760 by 900')
    assert.ok(await summaryOnScreen('sample meeting')<=wordLimit)
    assert.ok(summaryWords(model)<=wordLimit)
    // The hold and the gates are as before.
    assert.equal(standing(),'research')
    await page.click('#planTab')
    assert.equal(await page.locator('#planExecute').isDisabled(),true)
    await page.click('#chatTab')
    assert.equal(replies.length+chairs.length,0,'Drawing the card sends nothing')
  }
  // 0. The sample meeting. Captured at the normal window size before anything is asserted, so the same step records the
  //    earlier card when run against earlier code.
  const sampleMeeting=await sampleMeetingShape()
  await page.goto('about:blank')
  records[key]={people,chairId:bot.id,autoChair:true,web:true,notes:'PRIVATE_NOTE',...structuredClone(sampleMeeting)}
  await page.goto('http://fixture.test/panel.html')
  await ready()
  await page.waitForSelector('#atlasAnswer:not([hidden])')
  await shot(page,'desktop-sampleMeeting')
  await page.evaluate(()=>document.querySelector('#atlasMore').scrollIntoView({block:'end'}))
  await shot(page,'desktop-sampleMeeting-scrolled')
  await page.evaluate(()=>document.querySelector('#atlasAnswer').scrollIntoView({block:'start'}))
  if(!liveOnly) await sampleMeetingDesktop()

  // 0b. The result card for the full meeting shape, with long and marked-up claims.
  await page.goto('about:blank')
  records[key]={people,chairId:bot.id,autoChair:true,web:true,notes:'PRIVATE_NOTE',...liveShape()}
  await page.goto('http://fixture.test/panel.html')
  await ready()
  await page.waitForSelector('#atlasAnswer:not([hidden])')
  await shot(page,'desktop-live-shape')
  // The whole card in one picture.
  const view=page.viewportSize()
  await page.setViewportSize({width:view.width,height:1500})
  await shot(page,'desktop-live-shape-full')
  await page.setViewportSize(view)
  // 0c. Saved library example. First exactly as it was saved, then with the review worked out
  //     again by this code. Captured before anything is asserted.
  const library=await libraryShape()
  const load4=async value=>{
    await page.goto('about:blank')
    records[key]={chairId:bot.id,notes:'PRIVATE_NOTE',...structuredClone(value)}
    await page.goto('http://fixture.test/panel.html'+(value.factCheck?.pages?'#quoted':''))
    await ready()
    await page.waitForSelector('#atlasAnswer:not([hidden])')
  }
  if(!liveOnly){
    for(const example of examples){
      const {room,run,calls,chairs,reads}=await scenario(example)
      pageCases.set(example.id,room)
      await load4(room)
      const visible=await page.innerText('#atlasAnswer')
      assert.doesNotMatch(visible,/not fully checked|Not checked yet|Some claims could not be checked/i)
      assert.ok(visible.includes(atlasBrief(room).plain.advice))
      await page.waitForSelector('#meetingStatus')
      assert.equal(await page.innerText('#meetingStatus'),meetingStatus(room))
      assert.match(meetingStatus(room),/^Done$/)
      for(const claim of example.claims)assert.ok(visible.includes(claim))
      await splitPlace(page,room,'desktop '+example.id)
      assert.deepEqual(await page.locator('#atlasAnswer .plainRow button.source').evaluateAll(items=>items.map(e=>e.title)),reads)
      assert.equal(run.requests.used,calls.length+chairs)
      assert.equal(reads.length,example.claims.length)
      await shot(page,'desktop-page-'+example.id)
      if(example===examples[0])await saveLayout()
    }
    // The desktop asks the real worker for a new comparison. This does not
    // resume discussion or replace the older review or its saved observations.
    replay=true
    for(const id of ['library','allotment','choir','pottery','birdwalk']){
      const original=JSON.parse(readFileSync(join(__dirname,'example-'+id+'.json'),'utf8'))
      await load4(original)
      const before=structuredClone(records[key])
      assert.equal(await page.innerText('#retryFacts'),'Check again')
      assert.deepEqual(records[key],before)
      await page.click('#retryFacts')
      await idle()
      await page.waitForFunction(()=>document.querySelector('#atlasAnswer .plainAdvice')?.textContent.startsWith('Upgrade Nexus to v0.3.6'))
      const rebuilt=records[key]
      assert.equal(rebuilt.factCheck.read.commit,require('./official.ts').commit)
      assert.equal(rebuilt.messages.length,before.messages.length)
      assert.deepEqual(rebuilt.messages.map(m=>m.text),before.messages.map(m=>m.text))
      assert.deepEqual(rebuilt.adaptive.requests,before.adaptive.requests)
      assert.doesNotMatch(await page.innerText('#atlasAnswer'),/not fully checked|Not checked yet|when the commits agree/i)
      assert.ok(await page.isHidden('#atlasClaimBox'))
      await shot(page,'desktop-checked-'+id)
      if(id==='birdwalk'){
        await page.click('#atlasStatusMore > summary')
        assert.match(await page.innerText('#atlasClaimBox'),/Left out, no direct source/)
        await shot(page,'desktop-checked-details')
      }
      checkedMeetings.set(id,structuredClone(rebuilt))
    }
    const follow=birdwalkSaved(true)
    follow.factCheck=checkedMeetings.get('birdwalk').factCheck
    await load4(follow)
    assert.equal(await page.innerText('#atlasAnswer .plainAdvice'),'Upgrade Nexus to v0.3.6 through Orca.')
    const requests=reads.length
    await page.click('#retryFacts')
    assert.equal(reads.length,requests,'An offline follow-up cannot re-enable direct reads')
    await shot(page,'desktop-checked-follow')
    checkedMeetings.set('follow',structuredClone(follow))
    await load4(potterySaved())
    reading=Promise.withResolvers()
    await page.click('#retryFacts')
    await page.waitForSelector('#stop:visible')
    assert.match(await page.innerText('#atlasStatus'),/Checking facts/)
    assert.ok(await page.isHidden('#atlasAnswer'))
    await page.click('#stop')
    await idle()
    reading.resolve()
    reading=undefined
    assert.match(await page.innerText('#atlasAnswer'),/stopped the check/)
    assert.equal(await page.innerText('#retryFacts'),'Retry')
    assert.equal(replies.length+chairs.length,0,'Record checks use no advisor or chair requests')
    reads.length=0
    replay=false
    for(const follow of [false,true]){
      await load4(birdwalkSaved(follow))
      await birdwalkScreen(page,false,follow)
      if(follow){
        const before=await page.innerText('#atlasAnswer')
        await page.click('#webBack')
        await page.waitForSelector('#webBack',{state:'hidden'})
        assert.equal(standing(),'research')
        assert.doesNotMatch(await page.innerText('#retries'),/Refresh brief/)
        assert.equal(await page.innerText('#atlasAnswer'),before)
        assert.equal(replies.length+chairs.length,0)
      }
    }
    await load4(potterySaved())
    await potteryScreen(page)
    const hostile=potterySaved()
    const blocks='\n\n| **Record** | Detail |\n|---|---|\n| Test | <img src="bad" onerror="window.injected=1"> |\n\n- **First**\n- Second'
    hostile.messages[2].text+=blocks
    hostile.messages.at(-1).text+=blocks
    await load4(hostile)
    await page.click('#atlasMore')
    const hostileTable=page.locator('#atlasFull .replyTable table:visible').last()
    assert.match(await hostileTable.innerText(),/<img src="bad"/)
    assert.equal(await hostileTable.locator('th strong').count(),1)
    assert.equal(await page.locator('#atlasFull table img,#messages table img').count(),0)
    assert.ok(!await page.evaluate(()=>window.injected))
    await load4(choirSaved())
    const drawn=await plainOnScreen('choir example')
    assertChoir(drawn)
    await shot(page,'desktop-choir')
    await page.click(details)
    assert.equal(await page.innerText('.atlasClaims h4'),'2 facts checked directly, 7 reported by advisors')
    assert.match(await page.innerText('#atlasReview'),/7 reported/)
    await page.click(details)
    await page.click('#atlasMore')
    const full=await page.innerText('#atlasFull')
    assert.ok(full.includes(drawn.advice) && full.includes(drawn.step))
    assert.match(full,/2 facts checked directly, 7 reported by advisors/)
    assert.doesNotMatch(full,/wait until after|GitHub release · Lock file · Catalog specification|What I compared 1\./i)
    assert.equal(replies.length+chairs.length,0)
  }
  await load4(librarySaved())
  await shot(page,'desktop-library-saved')
  const savedCard=liveOnly?undefined:await plainOnScreen('library example as saved')
  await load4(library)
  await shot(page,'desktop-library')
  if(await page.locator('#atlasStatusMore > summary').count()){
    await page.click('#atlasStatusMore > summary')
    await page.setViewportSize({width:view.width,height:1300})
    await shot(page,'desktop-library-details')
    await page.click('#atlasStatusMore > summary')
    await page.click('#atlasMore')
    await page.setViewportSize({width:view.width,height:2600})
    await shot(page,'desktop-library-sources')
    await page.click('#atlasMore')
    await page.setViewportSize(view)
  }
  if(liveOnly) return
  {
    // As saved by the earlier code: nothing was confirmed, and the card says so in plain words.
    assert.deepEqual([savedCard.chip,savedCard.advice,savedCard.label,savedCard.checked,savedCard.open,savedCard.step,savedCard.foot],
      ['To verify',libraryAdvice,"Atlas's saved advice",libraryChecked.replace('(Dec 18','(Dec 17'),libraryOpen,libraryStep,libraryFoot])
    assert.equal(savedCard.status,'No new evidence · 2 facts checked directly · Round 2 of 3 · 1:08 · research partial')
    // What Atlas offered as evidence is listed apart under its own name. No advisor row carries a label, Atlas's words or markup.
    const ownRow=/^Chair statement, not checked · Atlas: /
    assert.ok(!savedCard.claims.filter(line=>!ownRow.test(line)).some(line=>/GitHub release —|Orca community catalog —|Atlas|\*\*|\]\(/.test(line)),savedCard.claims.join('\n'))
    assert.ok(!savedCard.claims.some(line=>/\*\*|\]\(|Check the download, the/.test(line)),savedCard.claims.join('\n'))
    // Reviewed by this code: the two facts the direct read holds are checked, with the day.
    const model=atlasBrief(restore(structuredClone(records[key]),people))
    const drawn=await plainOnScreen('library example')
    assert.deepEqual([drawn.chip,drawn.advice,drawn.label,drawn.open,drawn.step,drawn.foot],['To verify',libraryAdvice,"Atlas's saved advice",libraryOpen,libraryStep,libraryFoot])
    assert.equal(drawn.checked,libraryChecked)
    assert.equal(drawn.more,'2 more under Details.')
    assert.deepEqual(drawn.openAll,libraryOpenAll,'every open question is listed behind Details')
    assert.equal(await page.locator('#atlasClaimBox .atlasOpenAll li').evaluateAll(list=>list.filter(e=>e.checkVisibility()).length),0)
    assert.equal(drawn.checked,model.plain.checked.map(factLine).join(' '))
    assert.ok(!/Check the download, the|Automatic research on|GitHub release —|Orca community catalog —|No held evidence/.test(drawn.shown+drawn.claims.filter(line=>!ownRow.test(line)).join('\n')),'no Atlas sentence and no label is an advisor claim')
    assert.ok(!/Check the download, the/.test(drawn.claims.join('\n')),'the instruction is not listed')
    assert.ok(!/\b(?:Codex|Claude)\b/.test(drawn.shown),'no author labels in the default view')
    assert.ok(await page.evaluate(()=>[...document.querySelectorAll('.plainAdvice,.plainLabel,.plainRow,#atlasFoot,#atlasMore')].every(e=>{
      const box=e.getBoundingClientRect()
      return box.top>=0 && box.bottom<=innerHeight
    })),'the whole card is in view at 760 by 900')
    assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.plainAdvice')).fontWeight>=600),true,'the advice is bold')
    // Details: the old status line, every claim with its author and source, and one count.
    await page.click(details)
    assert.equal(drawn.status,'No new evidence · 2 facts checked directly · Round 2 of 3 · 1:08 · research partial')
    assert.equal(await page.innerText('#atlasStatusLine'),drawn.status)
    assert.equal(await page.innerText('.atlasClaims h4'),'2 facts checked directly, 4 reported by advisors, 2 statements not readable')
    assert.deepEqual(await page.locator('.atlasClaims .claimGroup h5').allInnerTexts(),['Confirmed · 2','Unsupported · 1','Reported only · 3','Statements Nexus could not read · 2','Atlas’s own statements · not checked · 3'])
    assert.deepEqual(drawn.claims.slice(0,2),['Confirmed · Claude: GitHub marks Nexus v0.3.6 as Latest, dated 18 Dec.','Confirmed · Claude: The Orca catalog also lists 0.3.6.'])
    assert.deepEqual(await page.locator('.atlasClaims .claimMeta').allInnerTexts().then(list=>list.slice(0,2).map(text=>text.trim())),
      ['— Claude · GitHub release · direct read · Dec 18, 2026 · Matches a direct read','— Claude · Orca community catalog · read Dec 18, 2026 · Matches a direct read'])
    for(const line of drawn.claims) assert.ok(!markup.test(line) && /[.!?]$/.test(line),line)
    assert.equal(await page.innerText('#atlasReview'),'2 facts checked directly, 4 reported by advisors, 2 statements not readable · Reviewed by Nexus direct read, Codex')
    assert.match(await page.innerText('#atlasRun'),/^Adaptive · Round 2 of 3 · No new evidence · 1:08 · /)
    await page.click(details)
    // Sources: the release keeps its publication day, the review rows are plain words, and the counts are the same.
    await page.click('#atlasMore')
    const full=await page.innerText('#atlasFull')
    assert.match(full,/GitHub release · direct read\s+Web · version checked · Dec 18, 2026/)
    assert.ok(!/Dec 17/.test(full),'the publication day is not shifted')
    const part=name=>page.evaluate(name=>[...document.querySelectorAll('#atlasFull .atlasPart')].find(e=>e.querySelector('h4')?.textContent.startsWith(name))?.innerText ?? '',name)
    const review=await part('Independent evidence review')
    assert.match(review,/2 facts checked directly, 4 reported by advisors, 2 statements not readable · Reviewed by/)
    // Six readable advisor rows (the two unreadable statements stay in Details), plus the three lines Atlas offered as evidence, which are marked as its own.
    assert.equal(await page.locator('#atlasFull .review li.claim').count(),9)
    assert.equal((review.match(/Stated in the final reply\. No advisor said it and nobody reviewed it\./g) ?? []).length,3,review)
    assert.ok(!/\*\*|__|\]\(|\[|Facts:/.test(review),'no raw markdown in the review: '+review)
    assert.match(review,/Confirmed · Claude\s+GitHub marks Nexus v0\.3\.6 as Latest, dated 18 Dec\.\s+Source · GitHub release · direct read · [^\n]*Dec 18, 2026/)
    const answer=await part('Full answer')
    const status=answer.slice(answer.indexOf('Evidence status'),answer.indexOf('Original reply ·'))
    assert.match(status,/^Evidence status\s+2 facts checked directly, 4 reported by advisors, 2 statements not readable\./)
    assert.ok(!/\*\*|\]\(|\[|\(\s*-|\(\s*$|https?:/m.test(status),'no markdown or broken link in the evidence status: '+status)
    await page.click('#atlasMore')
    // The hold and the gates are as before, and drawing the card sends nothing.
    assert.equal(standing(),'research')
    await page.click('#planTab')
    assert.equal(await page.locator('#planExecute').isDisabled(),true)
    await page.click('#chatTab')
    assert.equal(replies.length+chairs.length,0,'Drawing the card sends nothing')
  }
  {
    // allotment example keeps the original publication and retrieval dates, including the undated catalog.
    const saved=JSON.parse(readFileSync(join(__dirname,'example-allotment.json'),'utf8'))
    await load4(await reviewedShape(saved))
    const drawn=await plainOnScreen('allotment example')
    assert.equal(drawn.checked,sevenFacts)
    assert.equal(drawn.foot,'Stopped after 1:19. '+saved.adaptive.reason)
    assert.equal(await page.isHidden('.atlasClaims h4'),true)
    await shot(page,'desktop-allotment')
    await page.click(details)
    assert.equal(await page.innerText('.atlasClaims h4'),'2 facts checked directly, 5 reported by advisors, 1 statement not readable')
    assert.match(await page.innerText('#atlasReview'),/Reviewed by Nexus direct read, Codex/)
    assert.ok((await page.innerText('#atlasRun')).includes(saved.adaptive.reason))
    assert.doesNotMatch(await page.innerText('.atlasClaims'),/pivotal assumption/)
    await page.click(details)
    await page.click('#atlasMore')
    const list=await page.innerText('#atlasFull .review')
    assert.match(list,/Atlas’s own statements · not checked/)
    assert.doesNotMatch(list,/Unsupported · Atlas|pivotal assumption|Claims · \d/)
    assert.equal(await page.isHidden('.atlasClaims h4'),true)
    assert.equal(standing(),'research')
    assert.equal(replies.length+chairs.length,0)
    await page.click('#atlasMore')
  }
  {
    await page.goto('about:blank')
    records[key]={people,chairId:bot.id,autoChair:true,web:true,notes:'PRIVATE_NOTE',...liveShape()}
    await page.goto('http://fixture.test/panel.html')
    await ready()
    await page.waitForSelector('#atlasAnswer:not([hidden])')
    const model=atlasBrief(restore(structuredClone(records[key]),people))
    const drawn=await plainOnScreen('live shape')
    // 1. The advice first, in the chair's words, under its label. Nothing was confirmed, and the card says so.
    assert.deepEqual([drawn.chip,drawn.advice,drawn.label,drawn.checked],['To verify','Upgrade Nexus to 1.2.3 this week, after exporting the meeting store.',"Atlas's saved advice",'No source was saved.'])
    assert.equal(drawn.open,'Has the one-time migration been tested on archives older than 1.0?')
    assert.match(drawn.step,/^Check a primary source for “[^\n”]{10,110}”, or reply with what you know\.$/)
    assert.equal(drawn.foot,'Stopped after 3:04. The discussion review stopped here.')
    assert.ok(!/Nexus evidence check|No decision yet|stays in the discussion|Open claims|Confirming or refuting/.test(drawn.lead+(await page.innerText('#atlasAnswer'))))
    await page.click(details)
    // 2. All nine claims, whole, grouped, without markdown or half a link, and none clipped by the layout.
    assert.equal(drawn.claims.length,9)
    assert.equal(model.claims.length,9)
    assert.deepEqual(await page.locator('.atlasClaims .claimGroup h5').allInnerTexts(),['Reported only · 6','Atlas’s own statements · not checked · 3'])
    // The chair's sentences are listed apart and are not counted as claims.
    assert.equal(await page.innerText('.atlasClaims h4'),'Claims · 6 · 0 confirmed')
    for(const line of drawn.claims){
      assert.ok(!/\*\*|__|`|\]\(|\[|\]|https?:|…|\.\.\./.test(line),'markdown or a cut in: '+line)
      assert.match(line,/[.!?]$/,'whole sentence: '+line)
    }
    assert.ok(drawn.claims.includes('Reported, not verified · Codex: GitHub\'s latest stable release, Dec 18, 2026 and the community catalog, checked Dec 18, 2026 both list Nexus v1.2.3.'),drawn.claims.join('\n'))
    assert.ok(drawn.claims.some(line=>/^Reported, not verified · Codex: The release notes mention a one-time migration .{200,}misreads an older archive\./.test(line)),'the long claim is stored and shown whole')
    assert.ok(drawn.claims.includes('Reported, not verified · Claude: The catalog entry was last updated on Dec 18, 2026 and lists 1.2.3 as the newest version.'))
    assert.equal(await page.locator('.atlasClaims :is(strong,b,em,code,a,button)').count(),0,'claims are plain text')
    assert.ok(await page.evaluate(()=>[...document.querySelectorAll('.atlasClaims li')].every(li=>li.scrollWidth<=li.clientWidth+1 && getComputedStyle(li).textOverflow!=='ellipsis' &&
      !getComputedStyle(li).webkitLineClamp.match(/\d/))),'no claim is clipped')
    // The status prefix is said once per group, not on every row. Each row names its author and what is on record.
    assert.equal((await page.innerText('.atlasClaims')).match(/Reported/g).length,1)
    assert.deepEqual(await page.locator('.atlasClaims .claimMeta').allInnerTexts().then(list=>list.map(text=>text.trim())),
      ['— Codex · Advisor link · github.com','— Codex','— Codex',
       '— Claude · Advisor link · raw.githubusercontent.com','— Claude · Advisor link · github.com','— Claude'])
    // 3. One status line. The four earlier lines open from it.
    assert.equal(drawn.status,'Blocked · 0 of 6 claims confirmed · Round 2 of 3 · 3:04')
    for(const id of ['atlasRun','atlasReview','atlasAdvisorEvidence','atlasStatusLine']) assert.equal(await page.isVisible('#'+id),true,id+' opens from Details')
    await page.click(details)
    for(const id of ['atlasRun','atlasReview','atlasAdvisorEvidence','atlasStatusLine']) assert.equal(await page.isVisible('#'+id),false,id+' is behind Details')
    await page.click(details)
    assert.equal(await page.innerText('#atlasRun'),'Adaptive · Round 2 of 3 · Blocked · 3:04 · The chair reply states something no confirmed source supports. No decision is recorded.')
    // The count line is the count of the rows listed, Atlas's own three included.
    assert.equal(await page.innerText('#atlasReview'),'Independent review (partial) · 6 reported · Reviewed by Claude, Codex')
    await shot(page,'desktop-live-shape-status-open')
    await page.focus(details)
    await page.keyboard.press('Enter')
    assert.equal(await page.isVisible('#atlasRun'),false,'Details closes from the keyboard')
    // 4. One next step, with the answer. The summary keeps its word limit without counting the evidence list.
    assert.equal(drawn.next,'')
    assert.equal(await page.locator('#atlasAnswer .plainRow[data-part="To decide"]').count(),1)
    assert.ok(!/Next step/.test(await page.innerText('#atlas')))
    assert.ok(await summaryOnScreen('live shape')<=wordLimit)
    assert.ok(summaryWords(model)<=wordLimit)
    // Sources, the full answer and the transcript stay one click away. Review stays closed.
    await page.click('#atlasMore')
    const full=await page.innerText('#atlasFull')
    assert.match(full,/Full answer · Atlas[\s\S]*Original reply · Supporting evidence[\s\S]*The migration takes under a minute on a typical install\./)
    assert.match(full,/Independent evidence review/)
    await page.click('#atlasMore')
    await page.click('#atlasTalk')
    assert.match(await page.innerText('#messages'),/minimum Orca host 0\.9\.4/)
    await page.click('#atlasTalk')
    await page.click('#planTab')
    assert.equal(await page.locator('#planExecute').isDisabled(),true)
    await page.click('#chatTab')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no sideways scroll')
    assert.equal(replies.length+chairs.length,0,'Drawing the card sends nothing')
  }
  await page.goto('about:blank')
  delete records[key]
  await page.goto('http://fixture.test/panel.html')
  await page.waitForSelector('#setup[open]')

  // 1. Adaptive is offered for a fresh meeting, with its ceiling and time limit stated before Start.
  await fresh()
  assert.equal(await page.inputValue('#newFormat'),'adaptive')
  assert.equal(await page.innerText('#optionsSummary'),'2 advisors · Adaptive debate, up to 16 requests, 10 min limit · Web search')
  await page.click('#meetingOptions > summary')
  const hint=await page.innerText('#formatHint')
  assert.match(hint,/an advisor who did not make a claim checks it against the evidence before Atlas recommends\./)
  assert.match(hint,/Up to 16 requests\. Stops within 10 minutes\. Up to 2 automatic rounds check the most important gaps\./)
  await shot(page.locator('#setup'),'desktop-adaptive-bounds')
  // Chat only has no automatic search, so the ceiling drops by one.
  await choose('newAccess','chat')
  assert.match(await page.innerText('#formatHint'),/Up to 15 requests/)
  await choose('newAccess','web')
  assert.equal(replies.length+chairs.length,0,'Nothing is sent before Start')

  // 2. Resolved case. The direct reads confirm both claims themselves. No review request and no round is added.
  let mark=replies.length
  await start()
  await idle()
  let saved=records[key]
  assert.deepEqual(reads.slice(0,2),[github,listing])
  assert.deepEqual([...reads].sort(),Object.keys(officialResponses('1.2.3')).sort())
  assert.deepEqual(since(mark),['opening','opening','challenge','challenge','position','position'])
  assert.equal(chairs.length,1)
  assert.equal(saved.length,'adaptive')
  assert.equal(saved.adaptive.stop,'settled')
  assert.ok(await page.isHidden('#again'),'Settled meetings do not solicit another paid request')
  assert.equal(saved.adaptive.round,1)
  assert.deepEqual(saved.adaptive.requests,{used:7,ceiling:16,discussion:6,review:0,recheck:0,challenge:0,chair:1})
  assert.deepEqual(saved.review.findings.map(f=>[f.by,f.state,f.reviewer]),[['Codex','confirmed','Nexus direct read'],['Claude','confirmed','Nexus direct read']])
  assert.equal(saved.review.findings[0].source.url,release)
  assert.equal(saved.review.findings[1].source.url,listing)
  // Atlas is advisory and tool-free: text fields only, with the review as quoted data.
  assert.deepEqual(Object.keys(chairs[0]).sort(),['advisorEvidence','botId','discussion','focus','purpose','remaining','research','review'])
  assert.match(chairs[0].review,/Independent evidence review \(reviewed\) by /)
  assert.ok(!chairs[0].review.includes('PRIVATE_NOTE'))
  for(const r of replies.slice(mark).filter(r=>r.kind==='review')){
    assert.equal(r.access,'chat')
    assert.ok(!r.prompt.includes('PRIVATE_NOTE'))
    assert.ok(rows(r.prompt,'C').every(c=>c.by!==(r.agent==='codex'?'Codex':'Claude')),'Nobody reviews their own claim')
  }
  // Usage accounting: every request is recorded once, labelled by purpose.
  const usage=name=>saved.usage.filter(row=>row.name===name).reduce((n,row)=>n+row.requests,0)
  assert.equal(saved.usage.reduce((n,row)=>n+row.requests,0),saved.adaptive.requests.used)
  assert.deepEqual([usage('Codex'),usage('Claude'),usage('Codex · Evidence review'),usage('Claude · Evidence review'),usage('Atlas · Chair')],[3,3,0,0,1])
  assert.match(await page.innerText('#atlasRun'),/^Adaptive · Round 1 of 3 · Settled · \d+:\d\d · Evidence reviewed and a recommendation was given\.$/)
  assert.equal(await page.innerText('#atlasReview'),'Independent review · 2 confirmed · Reviewed by Nexus direct read')
  assert.equal(await page.innerText('#status'),'','The brief carries the final line once')
  assert.equal(await page.innerText('#atlasAnswer .plainAdvice'),'Upgrade Nexus to v1.2.3 through Orca.')
  const words={resolved:await summaryOnScreen('resolved')}
  assert.ok(summaryWords(atlasBrief(restore(saved,people)))<=wordLimit)
  await shot(page,'desktop-adaptive-resolved')
  // Full evidence on demand: claim, author, state, source, quote and reviewer.
  await page.click('#atlasMore')
  const full=await page.innerText('#atlasFull')
  assert.doesNotMatch(full,/Independent evidence review|Full answer · Nexus|after a verified backup|requests/)
  assert.ok(saved.factCheck.read.manifest)
  assert.ok(saved.adaptive.requests.used===7 && saved.adaptive.requests.ceiling===16)
  assert.ok(full.includes('Sources'))
  await shot(page,'desktop-adaptive-resolved-evidence')
  await page.click('#atlasMore')

  // 3. Restart, Archive and Reopen start nothing. The saved run is a record.
  const before=replies.length+chairs.length+reads.length
  await page.reload()
  await ready()
  await page.click('#archive')
  await page.waitForSelector('#archive[aria-label="Reopen meeting"]:enabled')
  await page.click('#archive')
  await page.waitForSelector('#archive[aria-label="Archive meeting"]:enabled')
  await page.waitForTimeout(150)
  assert.equal(replies.length+chairs.length+reads.length,before,'Restore, Archive and Reopen send nothing')
  assert.equal(records[key].adaptive.stop,'settled')
  assert.equal(await page.innerText('#atlasReview'),'Independent review · 2 confirmed · Reviewed by Nexus direct read')

  // 3b. The real Summarize button after every advisor claim was confirmed. A summary that only restates
  //     the evidence is a decision. One that adds a fact nobody supplied is not, on any surface or after a reload.
  const summarize=async text=>{
    recap=text
    const n=chairs.length
    await page.click('#recap')
    await page.waitForFunction(t=>document.getElementById('messages').textContent.includes(t),text.split('\n')[1].slice(22,60))
    await idle()
    assert.equal(chairs.length,n+1,'Summarize is one chair request')
    assert.equal(chairs.at(-1).purpose,'summary')
    assert.ok(!JSON.stringify(chairs.at(-1)).includes('PRIVATE_NOTE'))
    recap=undefined
    return records[key]
  }
  // Step 3 left a hand-set Open label. Clear it so the status shown is the one Nexus derives.
  await page.goto('about:blank')
  delete records[key].state
  await page.goto('http://fixture.test/panel.html')
  await ready()
  assert.equal(standing(),'decided')
  mark=replies.length
  saved=await summarize('[[settled]] Recommendation - Upgrade to 1.2.3 after a verified backup.\nSupporting evidence - GitHub lists 1.2.3 as the latest stable release, and the catalog lists 1.2.3.\nNext action - Take the backup, then upgrade.')
  assert.deepEqual(saved.review.findings.map(f=>f.state),['confirmed','confirmed'])
  assert.equal(saved.messages.at(-1).outcome,'decided')
  assert.equal(standing(),'decided')
  assert.equal(await page.innerText('#atlasAnswer .plainAdvice'),'Upgrade Nexus to v1.2.3 through Orca.')
  const added='GitHub lists 1.2.3 as the latest stable release, and migration requires no downtime.'
  saved=await summarize('[[settled]] Recommendation - Upgrade now.\nSupporting evidence - '+added+'\nNext action - Upgrade today.')
  assert.equal(replies.length,mark,'Summarize adds no advisor, review or recheck request')
  assert.deepEqual(saved.review.findings.map(f=>f.state),['confirmed','confirmed'])
  const heldSummary=async name=>{
    const last=records[key].messages.at(-1)
    assert.equal(last.by,'chair',name)
    assert.ok(last.text.includes(added),name+': the transcript keeps the summary word for word')
    assert.equal(last.outcome,'research',name)
    assert.ok(!last.summary,name)
    assert.equal(standing(),'research',name)
    const drawn=await card()
    assert.equal(drawn.chip,'Advice',name)
    assert.equal(drawn.advice,'Upgrade Nexus to v1.2.3 through Orca.',name)
    assert.ok(drawn.claims.includes('Left out · Atlas: '+added),name+': '+drawn.claims.join(' | '))
    assert.equal(drawn.claims.filter(line=>line.startsWith('Confirmed · ')).length,2,name)
    // What Atlas added is named only as not checked, never as advice, as checked or as the step.
    assert.ok(!/Upgrade today|Decision reached|Ready for execution|downtime/.test(drawn.advice+drawn.checked+drawn.step+drawn.foot),name+': '+drawn.lead)
    assert.equal(drawn.open,'',name)
    assert.match(await page.evaluate(()=>document.getElementById('atlasReview').textContent),/^Independent review · 2 confirmed · Reviewed by /,name)
    // Before any reload, the adaptive line and the review control already show the hold.
    assert.match(await page.innerText('#atlasRun'),/^Adaptive · Round 1 of 3 · Blocked · \d+:\d\d · Atlas’s reply states 1 thing without a direct source\.$/,name)
    await page.click('#planTab')
    assert.equal(await page.locator('#planExecute').isDisabled(),true,name+': review is disabled')
    assert.match(await page.innerText('#planExecuteNote'),/^Atlas’s reply states 1 thing without a direct source\. /,name)
    await page.click('#chatTab')
  }
  await heldSummary('summarize')
  for(const label of ['decided','ready']){
    records[key].state=label
    await page.reload()
    await ready()
    assert.equal(standing(),'research',label)
    assert.equal(await page.innerText('#meetingStatus'),'Done',label)
    assert.equal(await page.locator('#planExecute').isDisabled(),true,label)
    delete records[key].state
  }
  await page.click('#planTab')
  assert.match(await page.innerText('#planLead'),/Upgrade Nexus to v1\.2\.3 through Orca/)
  assert.doesNotMatch(await page.innerText('#planLead'),/downtime|Upgrade now/)
  await shot(page,'desktop-adaptive-summarize-held-plan')
  await page.click('#chatTab')
  await shot(page,'desktop-adaptive-summarize-held')
  const silent=replies.length+chairs.length
  await page.reload()
  await ready()
  await heldSummary('summarize after restart')
  assert.equal(replies.length+chairs.length,silent,'Restore sends nothing')
  assert.ok(!calls.some(name=>name.startsWith('room.execution')),'No execution review is opened for an unsupported summary')

  // 3c. Attribution. GitHub says 1.2.3 is the latest stable release. The catalog only lists 1.2.3.
  //     A reply that moves the qualifier onto the catalog uses only confirmed words and is still not a decision,
  //     through Summarize and through an ordinary Atlas reply, on every surface and after a reload.
  const moved='The catalog lists 1.2.3 as the latest stable release.'
  const movedText='[[settled]] Recommendation - Upgrade now.\nSupporting evidence - '+moved+'\nNext action - Upgrade today.'
  const trueText='[[settled]] Recommendation - Upgrade to 1.2.3 after a verified backup.\nSupporting evidence - GitHub lists 1.2.3 as the latest stable release, and the catalog lists 1.2.3.\nNext action - Take the backup, then upgrade.'
  const heldEverywhere=async name=>{
    const stored=records[key],last=stored.messages.at(-1)
    assert.equal(last.by,'chair',name)
    assert.ok(last.text.includes(moved),name+': the transcript keeps the reply word for word')
    assert.equal(last.outcome,'research',name)
    assert.ok(!last.summary,name)
    assert.deepEqual(stored.review.findings.map(f=>f.state),['confirmed','confirmed'],name)
    assert.equal(standing(),'research',name)
    const drawn=await card()
    assert.equal(drawn.chip,'Advice',name)
    assert.equal(drawn.advice,'Upgrade Nexus to v1.2.3 through Orca.',name)
    assert.ok(drawn.claims.includes('Left out · Atlas: '+moved),name)
    assert.ok(!/Upgrade today|Decision reached|Ready for execution|Recommendation/.test(drawn.lead),name+': '+drawn.lead)
    assert.ok(!drawn.checked.includes(moved) && !drawn.advice.includes(moved),name+': '+drawn.lead)
    assert.match(drawn.status,/2 confirmed · 0 corrected · 1 left out/,name)
    // Plan: evidence status first, and the chair's own sections are marked unverified.
    // The adaptive line states the hold at once. It never reads Settled beside "No decision yet".
    const line=await page.innerText('#atlasRun')
    assert.match(line,/^Adaptive · Round 1 of 3 · Blocked · \d+:\d\d · Atlas’s reply states 1 thing without a direct source\.$/,name)
    assert.equal(await page.getAttribute('#atlasRun','data-stop'),'blocked',name)
    await page.click('#planTab')
    // Review is unavailable while held, and says why in words a screen reader reaches.
    const gate=page.locator('#planExecute')
    assert.equal(await gate.isDisabled(),true,name+': review is disabled')
    assert.equal(await gate.getAttribute('aria-describedby'),'planExecuteNote',name)
    assert.equal(await page.isVisible('#planExecuteNote'),true,name)
    assert.equal(await page.innerText('#planExecuteNote'),'Atlas’s reply states 1 thing without a direct source. Resolve the evidence in Chat and refresh the brief first.',name)
    await gate.click({force:true}).catch(()=>{})
    await page.evaluate(()=>document.getElementById('planExecute').click())
    assert.equal(await page.isVisible('#executeDialog'),false,name)
    assert.equal(await page.isHidden('#chatExecute'),true,name)
    assert.ok(!calls.some(call=>call.startsWith('room.execution')),name+': no review request while blocked')
    const plan=await page.innerText('#planLead')
    assert.match(plan,/Advice[\s\S]*Upgrade Nexus to v1\.2\.3 through Orca/,name)
    assert.ok(!plan.includes(moved),name)
    assert.ok(!/(?<!Original reply · )Supporting evidence\s+The catalog lists/i.test(plan),name+': '+plan)
    await page.click('#chatTab')
    // Phone, handoff and execution eligibility read the same stored room.
    const room=restore(structuredClone(stored),people)
    assert.equal(meetingState(room),'research',name)
    const phone=mobileView(room,'Atlas')
    assert.equal(phone.status,'Done',name)
    assert.equal(phone.atlas.heading,'Advice',name)
    assert.match(phone.atlas.checks[0],/^Round 1 of 3 · Blocked · /,name+' phone')
    assert.ok(!phone.atlas.checks.some(row=>/Settled/.test(row)),name+' phone')
    assert.ok(!JSON.stringify([phone.atlas.text,phone.atlas.next]).includes('Upgrade now'),name)
    const pack=handoff(room)
    assert.match(pack,/Status · Research required/,name)
    assert.match(pack,/## Advice[\s\S]*Upgrade Nexus to v1\.2\.3 through Orca/,name)
    assert.ok(!pack.includes(moved),name)
    assert.ok(executionPlan(room).problem,name)
    for(const state of ['decided','ready']) assert.ok(executionPlan({...room,state}).problem,name+' '+state)
  }
  const settledEverywhere=async name=>{
    const room=restore(structuredClone(records[key]),people)
    assert.equal(standing(),'decided',name)
    assert.equal(meetingState(room),'decided',name)
    assert.equal(mobileView(room,'Atlas').status,'Done',name)
    assert.match(mobileView(room,'Atlas').atlas.checks[0],/^Round 1 of 3 · Settled · /,name+' phone')
    assert.match(await page.innerText('#atlasRun'),/^Adaptive · Round 1 of 3 · Settled · \d+:\d\d · Evidence reviewed and a recommendation was given\.$/,name)
    await page.click('#planTab')
    assert.equal(await page.locator('#planExecute').isDisabled(),false,name+': review is available')
    assert.equal(await page.getAttribute('#planExecute','aria-describedby'),null,name)
    assert.equal(await page.isHidden('#planExecuteNote'),true,name)
    await page.click('#chatTab')
    assert.equal(executionPlan(room).problem,undefined,name)
    assert.ok(!/Original reply · |Evidence status/.test(handoff(room)),name)
    assert.equal(await page.innerText('#atlasAnswer .plainAdvice'),'Upgrade Nexus to v1.2.3 through Orca.',name)
  }
  const reloadQuiet=async check=>{
    const n=replies.length+chairs.length
    await page.reload()
    await ready()
    await check()
    assert.equal(replies.length+chairs.length,n,'Restore sends nothing')
  }
  const say=async(text,reply)=>{
    chairSay=reply
    const n=chairs.length
    await page.fill('#topic',text)
    await page.keyboard.press('Enter')
    await page.waitForFunction(t=>document.getElementById('messages').textContent.includes(t),text.slice(0,24))
    await idle()
    assert.ok(chairs.length-n<=1,'At most the usual chair turn')
    assert.equal(chairs.length,n+1,'The follow-up reaches Atlas')
    chairSay=undefined
  }
  mark=replies.length
  await summarize(movedText)
  assert.equal(replies.length,mark,'Summarize adds no advisor, review or recheck request')
  await heldEverywhere('summarize moved qualifier')
  await shot(page,'desktop-adaptive-attribution-held')
  await page.click('#planTab')
  await shot(page,'desktop-adaptive-attribution-held-plan')
  await page.click('#chatTab')
  await reloadQuiet(()=>heldEverywhere('summarize moved qualifier after restart'))
  // The same summary with each fact left with its own source is a decision.
  await summarize(trueText)
  await settledEverywhere('summarize true attribution')
  await shot(page,'desktop-adaptive-attribution-supported')
  await page.click('#planTab')
  await shot(page,'desktop-adaptive-attribution-supported-plan')
  await page.click('#chatTab')
  // An ordinary Atlas reply is read the same way.
  mark=replies.length
  await say('Please review the upgrade again.',movedText)
  assert.equal(count(since(mark),'review')+count(since(mark),'recheck'),0,'A follow-up adds no review or recheck')
  await heldEverywhere('atlas moved qualifier')
  await reloadQuiet(()=>heldEverywhere('atlas moved qualifier after restart'))
  await say('And once more, please.',trueText)
  await settledEverywhere('atlas true attribution')
  await reloadQuiet(()=>settledEverywhere('atlas true attribution after restart'))
  followupClaim='Nexus 1.2.3 deletes saved meetings when upgrading from 1.2.2.'
  await say('Anything else we should know before installing?',trueText)
  followupClaim=''
  await summarize(trueText)
  const checkUnreviewed=async()=>{
    const room=restore(structuredClone(records[key]),people)
    assert.equal(executionPlan(room).draft,'')
    assert.match(executionPlan(room).problem,/not reviewed/)
    assert.equal(standing(),'research')
    await page.click('#planTab')
    assert.ok(await page.isDisabled('#planExecute'))
    await page.click('#chatTab')
  }
  await checkUnreviewed()
  await reloadQuiet(checkUnreviewed)
  assert.ok(!calls.some(name=>name.startsWith('room.execution')),'No execution review is opened by any of this')

  // 4. The trial shape: zero automatic citations and four advisor links. The first gap is rechecked by a
  //    different seat, challenged and reviewed. What an advisor found is a pointer, not a confirmation: the claim
  //    stays reported, the run stops instead of spending on a second recheck, and the decision is held.
  offline=true
  await fresh()
  mark=replies.length
  const chairMark=chairs.length
  hold=Promise.withResolvers()
  await start()
  await page.waitForFunction(()=>/Round 2 of 3 · Targeted recheck/.test(document.getElementById('status').textContent))
  assert.match(await page.innerText('#status'),/^Round 2 of 3 · Targeted recheck · \d+:\d\d · 7 of 16 requests$/)
  assert.match(await page.innerText('#atlasRun'),/^Adaptive · Round 2 of 3 · Targeted recheck · \d+:\d\d · Open gap \(reported\)\. Rechecking the highest-impact claim\.$/)
  assert.match(await page.innerText('#atlasAdvisorEvidence'),/2 advisors ran web searches · 4 advisor links$/)
  assert.match(await page.innerText('#atlasReview'),/^Independent review \(partial\) · 2 reported/)
  assert.equal(chairs.length,chairMark,'No recommendation while a material gap is open')
  await shot(page,'desktop-adaptive-running')
  hold.resolve()
  hold=undefined
  await idle()
  saved=records[key]
  assert.equal(saved.research.sources.length,0)
  assert.deepEqual(since(mark),['opening','opening','challenge','challenge','position','position','recheck','retest','review','recheck','retest','review'])
  assert.equal(saved.adaptive.stop,'no-progress')
  assert.equal(saved.adaptive.reason,'The new source did not settle the claim.')
  assert.equal(saved.adaptive.round,3)
  assert.deepEqual(saved.adaptive.requests,{used:13,ceiling:16,discussion:6,review:2,recheck:2,challenge:2,chair:1})
  assert.equal(saved.usage.reduce((n,row)=>n+row.requests,0),13)
  assert.deepEqual(saved.review.findings.map(f=>[f.state,f.note ?? '']),[['reported','A reviewer pointed to this source. Nexus has not confirmed it.'],['reported','A reviewer pointed to this source. Nexus has not confirmed it.']])
  assert.equal(saved.review.findings[0].source.url,release)
  for(const f of saved.review.findings.filter(f=>f.reviewer)) assert.notEqual(f.reviewer,f.by)
  assert.equal(saved.messages.at(-1).outcome,'research')
  assert.equal(standing(),'research')
  const rounds=replies.slice(mark).filter(r=>r.kind==='recheck')
  assert.ok(rounds.every(r=>r.access==='web' && !r.prompt.includes('PRIVATE_NOTE') && !r.prompt.includes('Advice only')))
  assert.equal(rounds.length,2)
  assert.equal(chairs.length,chairMark+1,'Atlas is asked once, after the review')
  assert.ok(!/ask-host/.test(JSON.stringify(saved.messages)))
  assert.equal(saved.messages.filter(m=>m.text.startsWith('Recheck of')).length,2)
  words.trial=await summaryOnScreen('trial')
  await shot(page,'desktop-adaptive-trial-resolved')

  // 5. No progress. Neither recheck finds anything, the run stops and Atlas is told the claims are unverified.
  found=false
  await fresh()
  mark=replies.length
  await start()
  await idle()
  saved=records[key]
  assert.equal(count(since(mark),'recheck'),2)
  assert.equal(count(since(mark),'retest'),0)
  assert.equal(saved.adaptive.stop,'no-progress')
  assert.equal(saved.adaptive.requests.used,9)
  assert.deepEqual(saved.review.findings.map(f=>f.state),['reported','reported'])
  assert.match(chairs.at(-1).review,/"state":"reported"/)
  assert.ok(!/"state":"confirmed"/.test(chairs.at(-1).review))
  assert.match(await page.innerText('#atlasRun'),/Round 3 of 3 · No new evidence · \d+:\d\d · The recheck found no new usable public source\./)
  await heldOnScreen('no progress',[/Left out · Codex: GitHub lists v1\.2\.3/,/Left out · Claude: The community catalog lists 1\.2\.3/])
  // The full view leads with the evidence status, and a reload keeps the hold without sending anything.
  assert.ok(await page.isHidden('#atlasMore'))
  assert.match(await page.innerText('#atlasAnswer'),/official records did not respond/)
  assert.doesNotMatch(await page.innerText('#atlasAnswer'),/Upgrade now|The catalog listing is confirmed/)
  const quiet=replies.length+chairs.length
  await page.reload()
  await ready()
  await heldOnScreen('no progress after restart',[/Left out · Codex/])
  assert.equal(replies.length+chairs.length,quiet)
  words.noProgress=await summaryOnScreen('no progress')
  await shot(page,'desktop-adaptive-no-progress')
  assert.ok(await page.isHidden('#again'))
  // Restore the same partial evidence at a time cutoff. The optional
  // extension must use the previous evidence and only the displayed budget.
  const partial=structuredClone(records[key])
  records[key].adaptive.stop='time'
  records[key].adaptive.reason='Time limit reached.'
  await page.reload()
  await ready()
  assert.equal((await page.innerText('#again')).trim(),'Go deeper · up to 4 more requests · 4 min')
  assert.equal(replies.length+chairs.length,quiet)
  mark=replies.length
  await page.click('#again')
  await idle()
  assert.deepEqual(since(mark),['recheck'])
  assert.equal(records[key].adaptive.requests.ceiling,partial.adaptive.requests.used+4)
  assert.equal(records[key].adaptive.requests.used,partial.adaptive.requests.used+2)
  assert.equal(records[key].adaptive.extended,true)
  assert.ok(await page.isHidden('#again'))
  records[key]=partial
  await page.reload()
  await ready()
  found=true

  // 5b. The real follow-up path. A thank-you keeps the review. The chair is asked again, overclaims again,
  //     and nothing becomes a decision. No review, recheck or extra chair turn is added.
  const send=async text=>{
    await page.fill('#topic',text)
    await page.keyboard.press('Enter')
    await page.waitForFunction(t=>[...document.querySelectorAll('#messages article, #messages > *')].some(e=>e.textContent.includes(t)),text.slice(0,24))
    await idle()
  }
  mark=replies.length
  let chairCount=chairs.length
  await send('Thanks.')
  saved=records[key]
  assert.equal(saved.messages.filter(m=>m.by==='you').at(-1).text,'Thanks.')
  assert.ok(saved.review && saved.adaptive,'A thank-you keeps the review and the run record')
  assert.deepEqual(saved.review.findings.map(f=>f.state),['reported','reported'])
  assert.ok(since(mark).every(kind=>kind==='opening'),'Only ordinary chat replies: '+since(mark))
  assert.equal(count(since(mark),'review')+count(since(mark),'recheck'),0)
  assert.ok(chairs.length-chairCount<=1,'At most the usual chair turn')
  if(chairs.length>chairCount) assert.match(chairs.at(-1).review,/"state":"reported"/,'The follow-up chair request carries the review')
  await heldOnScreen('after a thank-you',[/Left out · Codex/,/Left out · Claude/])
  assert.match(await page.innerText('#atlasReview'),/^Independent review \(partial\) · 2 reported/)
  // A label saved by an older version does not lift the hold.
  for(const label of ['decided','ready']){
    records[key].state=label
    await page.reload()
    await ready()
    assert.equal(standing(),'research',label)
    assert.equal(await page.innerText('#meetingStatus'),'Done',label)
    assert.equal(await page.locator('#planExecute').isDisabled(),true,label)
    delete records[key].state
  }
  assert.ok(!calls.some(name=>name.startsWith('room.execution')),'No execution review is opened while evidence is open')
  // Plan and the exported handoff say the same thing.
  await page.click('#planTab')
  const planText=await page.innerText('#planLead')
  assert.match(planText,/Wait before acting/)
  assert.doesNotMatch(planText,/Upgrade now/)
  await shot(page,'desktop-adaptive-followup-held-plan')
  await page.click('#chatTab')
  await shot(page,'desktop-adaptive-followup-held')
  // A reload keeps all of it and sends nothing.
  const still=replies.length+chairs.length
  await page.reload()
  await ready()
  await heldOnScreen('thank-you after restart',[/Left out · Codex/])
  assert.equal(replies.length+chairs.length,still)
  // The host answers both open claims. That is real input: the hold ends and a supported reply is a decision.
  answered=true
  chairCount=chairs.length
  await send('I checked both myself. GitHub lists v1.2.3 as the latest stable release. The community catalog lists 1.2.3 for Nexus.')
  saved=records[key]
  assert.equal(chairs.length,chairCount+1)
  assert.equal(saved.messages.at(-1).outcome,'decided')
  assert.equal(standing(),'decided')
  assert.equal(await page.innerText('#atlasAnswer .plainAdvice'),'Wait before acting.','The host is not a direct source')
  await shot(page,'desktop-adaptive-followup-answered')
  answered=false

  // 6. The catalog trails the release. The reviewer says the record differs from the claim. That is a pointer for the
  //    host and not a verdict: the claim is reported, with the source, and the decision is held.
  offline=false
  stale=true
  await fresh()
  mark=replies.length
  await start()
  await idle()
  saved=records[key]
  assert.deepEqual(saved.review.findings.map(f=>f.state),['confirmed','reported'])
  assert.equal(saved.review.findings[1].note,'A reviewer says this source differs. Nexus has not confirmed either.')
  assert.match(await page.innerText('#atlasReview'),/2 facts checked directly, 1 reported by advisors/)
  assert.match(chairs.at(-1).review,/"state":"reported"/)
  assert.ok(!/"state":"(?:stale|contradicted)"/.test(chairs.at(-1).review))
  assert.equal(saved.adaptive.stop,'no-progress')
  await heldOnScreen('stale catalog',[/Contradicted · Claude: The community catalog lists 1\.2\.3/])
  words.stale=await summaryOnScreen('stale')
  await shot(page,'desktop-adaptive-stale-catalog')
  stale=false

  // 7. Stop aborts the request in flight. A late result is discarded and nothing restarts.
  offline=true
  await fresh()
  mark=replies.length
  const chairsBefore=chairs.length
  hold=Promise.withResolvers()
  aborted.length=0
  await start()
  await page.waitForFunction(()=>/Targeted recheck/.test(document.getElementById('status').textContent))
  await page.click('#stop')
  await idle()
  assert.equal(aborted.length,1,'Stop must abort the in-flight request')
  assert.equal(await page.innerText('#status'),'Stopped · Reply to continue')
  saved=records[key]
  assert.equal(saved.adaptive.stop,'cancelled')
  const size=saved.messages.length
  hold.resolve()
  hold=undefined
  await page.waitForTimeout(200)
  assert.equal(records[key].messages.length,size,'Late result discarded')
  assert.equal(chairs.length,chairsBefore)
  assert.equal(replies.length-mark,7)
  await page.reload()
  await ready()
  await page.waitForTimeout(150)
  assert.equal(replies.length-mark,7,'Nothing resumes after a restart')
  assert.equal(chairs.length,chairsBefore)
  assert.match(await page.innerText('#atlasRun'),/Round 2 of 3 · Stopped/)
  await shot(page,'desktop-adaptive-stopped')

  // 8. Chat only: no web request, and the reason is shown.
  await fresh({web:false})
  mark=replies.length
  await start()
  await idle()
  saved=records[key]
  assert.ok(replies.slice(mark).every(r=>r.access==='chat'))
  assert.equal(count(since(mark),'recheck'),0)
  assert.equal(saved.adaptive.stop,'blocked')
  assert.match(await page.innerText('#atlasRun'),/Round 1 of 3 · Blocked · \d+:\d\d · Chat only is on\. No web recheck was made\./)
  await heldOnScreen('chat only',[/Left out · Codex/])
  await shot(page,'desktop-adaptive-chat-only')

  // 10. A message typed during an Adaptive meeting is a note. It guides the next steps, adds no request and
  //     never ends the meeting. Ending it always asks first, a phone cannot end it, and Stop still stops it.
  const toolStatus='Web search: enabled for Codex and Claude, confirmed when a search runs. Say “don’t use the web” to keep it local. Files and commands: off. Atlas: asked to use no tools. Nexus cannot switch its tools off.'
  const toolsAfter='Web search: on for Codex and Claude (search ran). Say “don’t use the web” to keep it local. Files and commands: off. Atlas: asked to use no tools. Nexus cannot switch its tools off.'
  const noteText='Focus on rollback cost, not speed.'
  const noteQuote=JSON.stringify({speaker:'Human',note:noteText})
  const type=async text=>{
    await page.fill('#topic',text)
    await page.click('#send')
  }
  const fromPhone=async text=>{
    phoneClaim={text,firstAt:records[key].messages[0].at,expires:Date.now()+60000}
    const before=acks.length
    await page.evaluate(()=>window.phoneEvents['room.mobileMessage']({id:'phone-message'}))
    await page.waitForFunction(()=>true)
    while(acks.length===before) await page.waitForTimeout(20)
    return acks.at(-1)
  }
  offline=true
  await fresh()
  // The start dialog states what the advisors can reach, from the settings chosen there.
  assert.equal(await page.innerText('#toolHint'),toolStatus)
  await choose('newAccess','chat')
  assert.equal(await page.innerText('#toolHint'),'Web search: off. Files and commands: off. Atlas: asked to use no tools. Nexus cannot switch its tools off.')
  await choose('newAccess','web')
  assert.equal(await page.innerText('#toolHint'),toolStatus)
  await shot(page,'desktop-start-tools')
  mark=replies.length
  const noteChairs=chairs.length
  hold=Promise.withResolvers()
  aborted.length=0
  await start()
  await page.waitForFunction(()=>/Round 2 of 3 · Targeted recheck/.test(document.getElementById('status').textContent))
  assert.match(await page.innerText('#privacy'),/^Your message is added as a note for the next step\. The meeting keeps running\./)
  const sentBefore=replies.length
  await type(noteText)
  await page.waitForSelector('article.note')
  assert.equal(await page.innerText('article.note .noteBadge'),'Your note · will guide the next step')
  assert.equal(await page.innerText('#notice'),'Note added. It will guide the next step. The meeting keeps running.')
  assert.equal(await page.inputValue('#topic'),'')
  assert.equal(await page.isVisible('#stop'),true,'The meeting keeps running')
  assert.equal(await page.isVisible('#replaceDialog'),false)
  assert.equal(aborted.length,0,'A note aborts nothing')
  assert.equal(replies.length,sentBefore,'A note sends nothing')
  assert.match(await page.innerText('#status'),/^Round 2 of 3 · Targeted recheck · \d+:\d\d · 7 of 16 requests$/)
  await shot(page,'desktop-note-added')
  // A new topic asks before it ends the meeting. Keeping the meeting keeps the draft and the run.
  await type('New topic: should we rename the plugin?')
  await page.waitForSelector('#replaceDialog[open]')
  assert.equal(await page.innerText('#replaceHeading'),'This will end the current meeting. Continue?')
  assert.equal(aborted.length,0,'Nothing is aborted while the question is open')
  await shot(page,'desktop-replace-confirm')
  await page.click('#replaceKeep')
  assert.equal(await page.isVisible('#replaceDialog'),false)
  assert.equal(await page.inputValue('#topic'),'New topic: should we rename the plugin?')
  assert.equal(aborted.length,0)
  // A message to one advisor would start a new exchange, so it asks as well.
  await type('@Codex what about cost?')
  await page.waitForSelector('#replaceDialog[open]')
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>!document.getElementById('replaceDialog').open)
  await page.fill('#topic','')
  assert.equal(aborted.length,0)
  assert.equal(records[key].messages.filter(m=>m.by==='you').length,2,'Only the question and the note were saved')
  // The phone adds a note the same way, and is refused when its message would end the meeting.
  let ack=await fromPhone('Also weigh the downtime.')
  assert.equal(ack.accepted,true)
  await page.waitForFunction(()=>document.querySelectorAll('article.note').length===2)
  ack=await fromPhone('New topic: something else entirely')
  assert.deepEqual([ack.accepted,ack.issue],[false,'meeting'])
  ack=await fromPhone('@Codex answer me directly')
  assert.deepEqual([ack.accepted,ack.issue],[false,'meeting'])
  assert.equal(aborted.length,0,'The phone ends nothing')
  assert.equal(replies.length,sentBefore)
  assert.equal(await page.isVisible('#stop'),true)
  hold.resolve()
  hold=undefined
  await idle()
  saved=records[key]
  // The same requests, rounds and ceiling as the same meeting without a note (step 4).
  assert.deepEqual(since(mark),['opening','opening','challenge','challenge','position','position','recheck','retest','review','recheck','retest','review'])
  assert.deepEqual(saved.adaptive.requests,{used:13,ceiling:16,discussion:6,review:2,recheck:2,challenge:2,chair:1})
  assert.equal(saved.adaptive.stop,'no-progress')
  assert.equal(saved.adaptive.round,3)
  assert.equal(chairs.length,noteChairs+1)
  // Requests already sent never saw the notes. Every later one quotes both, and so does the chair.
  for(const [i,r] of replies.slice(mark).entries()){
    assert.equal(r.prompt.includes(noteQuote),i>6,r.kind+' '+i)
    assert.equal(r.prompt.includes('Also weigh the downtime.'),i>6,r.kind+' '+i)
  }
  assert.ok(chairs.at(-1).discussion.includes(noteQuote))
  assert.ok(replies.slice(mark).every(r=>r.access!=='full'),'No request gains tools')
  assert.deepEqual(saved.messages.filter(m=>m.note).map(m=>[m.text,m.note]),[[noteText,'used'],['Also weigh the downtime.','used']])
  assert.deepEqual(await page.locator('article.note .noteBadge').allInnerTexts(),['Your note · shared with the advisors','Your note · shared with the advisors'])
  assert.equal(saved.messages[0].dispatch.access,'web')
  await shot(page,'desktop-note-used')
  // Details states the tool access that was in force.
  await page.click(details)
  assert.equal(await page.innerText('#atlasTools'),toolsAfter)
  await shot(page,'desktop-details-tools')
  await page.click(details)
  // After a restart the notes are still notes, and nothing is sent.
  const afterNotes=replies.length
  await page.reload()
  await ready()
  await page.waitForTimeout(150)
  assert.equal(replies.length,afterNotes)
  assert.deepEqual(await page.locator('article.note .noteBadge').allInnerTexts(),['Your note · shared with the advisors','Your note · shared with the advisors'])
  assert.equal(await page.locator('article.note.boundary').count(),0)
  assert.equal(records[key].adaptive.stop,'no-progress')

  // Confirming ends the meeting and sends the new topic. In the new meeting a note is added, then Stop stops it.
  await fresh()
  mark=replies.length
  hold=Promise.withResolvers()
  aborted.length=0
  await start()
  await page.waitForFunction(()=>/Targeted recheck/.test(document.getElementById('status').textContent))
  await type('New topic: should we upgrade Nexus on the second machine as well? Compare the GitHub release with the catalog.')
  await page.waitForSelector('#replaceDialog[open]')
  assert.equal(aborted.length,0)
  await page.click('#replaceConfirm')
  await page.waitForFunction(()=>document.querySelectorAll('article.you.boundary').length===1)
  assert.equal(aborted.length,1,'Confirming ends the request in flight')
  await page.waitForFunction(()=>/Targeted recheck/.test(document.getElementById('status').textContent))
  assert.equal(records[key].messages.filter(m=>m.by==='you' && !m.note).length,2)
  await type('Mail fixture@example.org. '+noteText)
  await page.waitForSelector('article.note')
  assert.ok((await page.innerText('article.note')).includes('Mail fixture@example.org. '+noteText),'The note reads as typed')
  assert.equal(aborted.length,1)
  await page.click('#stop')
  await idle()
  assert.equal(aborted.length,2,'Stop aborts the request in flight after a note')
  assert.doesNotMatch(await page.innerText('#notice'),/Note added|keeps running/)
  assert.equal(await page.innerText('#status'),'Stopped · Reply to continue')
  saved=records[key]
  assert.equal(saved.adaptive.stop,'cancelled')
  assert.equal(saved.messages.find(m=>m.note).note,'late')
  assert.equal(await page.innerText('article.note .noteBadge'),'Your note · arrived after the last step, not used')
  const noteSize=saved.messages.length,noteReplies=replies.length
  hold.resolve()
  hold=undefined
  await page.waitForTimeout(200)
  assert.equal(records[key].messages.length,noteSize,'Late result discarded')
  assert.equal(replies.length,noteReplies)
  await shot(page,'desktop-note-stopped')

  // Web search and notes. An ordinary note that mentions the docs or a local install leaves web search on and says how to
  // turn it off. A note that says not to use the web turns it off and says so. One click turns it back on. Nothing is sent.
  offline=true
  await fresh()
  hold=Promise.withResolvers()
  await start()
  await page.waitForFunction(()=>/Targeted recheck/.test(document.getElementById('status').textContent))
  assert.equal(await page.isHidden('#webHintRow'),true,'No line until a note touches on it')
  const webSent=replies.length
  await type('Check the local install and update the docs.')
  await page.waitForFunction(()=>document.querySelectorAll('article.note').length===1)
  assert.equal(await page.innerText('#webHint'),'Web search is on. Say “don’t use the web” to turn it off.')
  assert.equal(await page.isHidden('#webBack'),true)
  await shot(page,'desktop-web-hint-on')
  await type('Do not use the web.')
  await page.waitForFunction(()=>document.querySelectorAll('article.note').length===2)
  assert.equal(await page.innerText('#webHint'),'Web search turned off by your note.')
  assert.equal(await page.isVisible('#webBack'),true)
  assert.equal(await page.innerText('#webBack'),'Turn web search back on')
  await shot(page,'desktop-web-hint-off')
  await page.click('#webBack')
  await page.waitForFunction(()=>document.querySelectorAll('article.note').length===3)
  assert.equal(await page.innerText('#webHint'),'Web search is on. Say “don’t use the web” to turn it off.')
  assert.equal(await page.isHidden('#webBack'),true)
  assert.deepEqual([records[key].messages.at(-1).text,records[key].messages.at(-1).web],['Web search back on.','on'])
  assert.equal(replies.length,webSent,'Neither the notes nor the control send anything')
  await page.click('#stop')
  await idle()
  hold.resolve()
  hold=undefined
  await page.waitForTimeout(200)

  // A fixed debate is as before: a message interrupts at once, with no note and no question.
  offline=false
  await fresh()
  await choose('newFormat','debate')
  holdChallenge=Promise.withResolvers()
  aborted.length=0
  await start()
  await page.waitForFunction(()=>/^Challenges/.test(document.getElementById('status').textContent))
  assert.equal(await page.innerText('#privacy'),'Sending interrupts pending replies.')
  await type('Thanks. Also consider the cost.')
  await page.waitForFunction(()=>document.querySelectorAll('article.you').length===2)
  assert.equal(await page.isVisible('#replaceDialog'),false)
  assert.equal(await page.locator('article.note').count(),0)
  assert.ok(aborted.length>=1,'A fixed debate is interrupted as before')
  holdChallenge.resolve()
  holdChallenge=undefined
  await idle()
  assert.ok(!records[key].messages.some(m=>m.note))
  assert.equal(records[key].adaptive,undefined)

  // 9. The fixed structured debate is unchanged, and an explicit choice is kept for the next meeting.
  offline=false
  await fresh()
  await choose('newFormat','debate')
  assert.equal(await page.innerText('#optionsSummary'),'2 advisors · Structured debate, up to 13 requests · Web search')
  mark=replies.length
  await start()
  await idle()
  saved=records[key]
  assert.deepEqual(since(mark),['opening','opening','challenge','challenge'])
  assert.equal(saved.length,'fixed')
  assert.equal(saved.adaptive,undefined)
  assert.equal(saved.review,undefined)
  assert.equal(chairs.at(-1).review,undefined)
  assert.equal(await page.isHidden('#atlasRun'),true)
  assert.equal(await page.isHidden('#atlasReview'),true)
  await page.click('#new')
  await page.waitForSelector('#setup[open]')
  assert.equal(await page.inputValue('#newFormat'),'debate','A saved fixed choice is kept')
  await page.click('#back')
  // A meeting saved before adaptive rounds keeps its format and offers Adaptive only for a fresh one.
  records[key]={sessionId:'legacy',people,chairId:bot.id,autoChair:true,web:true,format:'debate',messages:[{by:'you',text:'Earlier',at:5},{by:'codex',text:'Noted.',at:6}]}
  await page.reload()
  await ready()
  await page.click('#newTopic')
  assert.equal(await page.inputValue('#topicFormat'),'debate')
  assert.equal(await page.innerText('#topicHint'),'')
  await page.selectOption('#topicFormat','adaptive')
  assert.equal(await page.innerText('#topicHint'),'Up to 16 requests · 10 min limit')
  await page.click('#cancelTopic')
  await restartChecks()
  publicTopic=true
  hold=holdChallenge=chairSay=undefined
  found=false
  await fresh()
  await start(publicExample.question)
  await idle()
  await page.waitForSelector('#atlasAnswer .plainAdvice')
  assert.match(await page.innerText('#atlasAnswer'),/choose Iris/)
  assert.equal(publicReads.length,2)
  const spent=records[key].adaptive.requests.used
  // The cost stays off the card. It is in Details, the tooltip and the accessible description.
  assert.doesNotMatch(await page.innerText('#atlasAnswer'),/requests|Check again/)
  await page.evaluate(()=>{document.getElementById('atlasStatusMore').open=true})
  assert.equal(await page.innerText('#retryFacts'),'Check again')
  assert.match(await page.getAttribute('#retryFacts','title'),/up to 7 requests/)
  assert.match(await page.getAttribute('#retryFacts','aria-description'),/up to 7 requests/)
  assert.match(await page.innerText('#atlasClaimBox'),/Checking again uses up to 7 requests\./)
  assert.equal(spent,records[key].usage.reduce((n,r)=>n+r.requests,0))
  await page.click('#retryFacts')
  await idle()
  assert.equal(publicReads.length,4)
  assert.equal(records[key].adaptive.requests.used,spent+3)
  for(const format of ['debate','chat']){
    const priorReads=publicReads.length
    await fresh()
    await choose('newFormat',format)
    await start(publicExample.question)
    await idle()
    if(format==='chat'){
      assert.equal(publicReads.length,priorReads,'Chat replies stay conversational')
      await page.click('#planTab')
      await page.click('#planAction')
      await idle()
      await page.click('#chatTab')
    }
    assert.equal(publicReads.length,priorReads+2,format)
    assert.ok((records[key].factCheck??records[key].pageReview)?.pages?.decision,format)
    await page.waitForSelector('#atlasAnswer:not([hidden]) .plainAdvice')
    assert.match(await page.innerText('#atlasAnswer'),/choose Iris/,format)
    assert.ok(records[key].usage.reduce((n,r)=>n+r.requests,0)<=13)
    await shot(page,'desktop-checked-'+format)
  }
  assert.match(await page.innerText('#atlasAnswer'),/choose Iris/)
  assert.ok(!calls.some(name=>name.startsWith('room.execution')))
  assert.deepEqual(errors,[])
  await page.close()
  console.log('PASS desktop · default and bounds before Start, resolved, restart and labels, Summarize supported and unsupported with reload, moved qualifier held with Blocked line and review disabled, true attribution settled with review available, through Summarize and Atlas with reload, trial shape held after two rechecks, optional Go deeper and its request limit, no progress, follow-up and hand-set label held, host answer released, stale catalog, Stop with late result, Chat only, fixed and legacy formats · summary words '+
    Object.entries(words).map(([name,value])=>name+' '+value).join(', '))
  return records
}

// The phone card as drawn: the same four parts as the desktop, and what is visible before Details is opened.
const phoneCard=page=>page.evaluate(()=>{
  const card=document.querySelector('.briefPlain')
  const lines=e=>[...e.querySelectorAll('.plainList li')].map(li=>li.textContent)
  const row=part=>{
    const e=card?.querySelector('.plainRow[data-part="'+part+'"]')
    return !e?'':lines(e).length?lines(e).join(' | '):e.textContent.replace(/^[^:]+:\s*/,'')
  }
  return {advice:card?.querySelector('.plainAdvice')?.textContent ?? '',label:card?.querySelector('.plainLabel')?.textContent ?? '',
    checked:row('Checked'),open:row('Saved questions'),step:row('To decide'),foot:document.querySelector('.briefFootLine')?.textContent ?? '',
    parts:[...document.querySelectorAll('.briefPlain .plainRow')].filter(e=>e.checkVisibility()).map(e=>e.dataset.part),
    shown:[card?.innerText ?? '',document.querySelector('.briefFoot')?.innerText ?? ''].join('\n'),
    claimsInView:[...document.querySelectorAll('.briefClaims li')].filter(e=>e.checkVisibility()).length,
    status:document.querySelector('.briefStatusLine')?.textContent ?? ''}
})
async function phonePlain(page,name){
  const drawn=await phoneCard(page)
  assert.deepEqual(drawn.parts,['Checked','Saved questions','To decide'],name)
  assert.ok(drawn.advice && drawn.foot,name)
  assert.ok(countWords(drawn.shown)<=plainLimit,name+' phone card is '+countWords(drawn.shown)+' words')
  assert.ok(!oldLabels.test(drawn.shown),name+': old labels in '+drawn.shown)
  assert.ok(!markup.test(drawn.shown),name+': markup in '+drawn.shown)
  assert.equal(drawn.claimsInView,0,name+': claims are behind Details')
  assert.match(drawn.shown,/Details\s*$/,name)
  return drawn
}
async function sampleMeetingPhone(page){
  const drawn=await phonePlain(page,'sample meeting')
  assert.deepEqual([drawn.advice,drawn.label,drawn.checked,drawn.open,drawn.step],['Wait on Nexus v0.3.6.',"Atlas's saved advice",
    'GitHub marks v0.3.6 as the latest release ('+saidToday+'). The Orca catalog lists 0.3.6 (read '+saidToday.split(',')[0]+').','Does the commit in the listing match the v0.3.6 tag?',
    "Confirm the pinned commit, the download and the Orca version before updating."])
  assert.match(drawn.foot,/^Stopped after 3:32\. /)
  await page.tap('.briefFoot')
  assert.equal(await page.innerText('.briefClaims h3'),'Claims · 6 · 2 confirmed')
  assert.deepEqual(await page.locator('.briefClaims .claimGroup h4').allInnerTexts(),['Confirmed · 2','Reported only · 4','Atlas’s own statements · not checked · 1'])
  const rows=await page.locator('.briefClaims .claimLine').allInnerTexts()
  assert.equal(rows.length,7)
  assert.equal(rows[6],'See the release page.')
  assert.ok(!/\/\/|github\.com|Provisionally wait|Confirm the catalog/.test(rows.join('\n')))
  assert.deepEqual(await page.locator('.briefClaims .claimMeta').allInnerTexts().then(list=>list.slice(0,3).map(text=>text.trim())),
    ['— Codex, Claude · source on desktop · Matches a direct read','— Codex, Claude · source on desktop · Matches a direct read','— Codex'])
  // One status line. The research line and its note open from it.
  assert.equal(await page.innerText('.briefStatusLine'),'Blocked · 2 of 6 claims confirmed · Round 2 of 3 · 3:32 · research partial')
  assert.ok(await page.locator('.briefStatusMore .briefEvidence').isVisible())
  await page.tap('.briefFoot')
  assert.equal(await page.locator('.briefEvidence, .briefEvidenceNote, .briefCheck, .briefStatusLine').evaluateAll(list=>list.filter(e=>e.checkVisibility()).length),0)
  assert.equal((await page.innerText('#brief')).match(/To decide:/g).length,1)
  assert.ok(!/Next step/.test(await page.innerText('#brief')))
  for(const hidden of ['github.com','direct read','PRIVATE_NOTE','orca-catalog.json','read '+saidToday]) assert.ok(!(await page.innerText('#brief')).includes(hidden),hidden+' stays on the desktop')
  await page.evaluate(()=>scrollTo(0,0))
  assert.ok(await page.evaluate(()=>[...document.querySelectorAll('.plainAdvice,.plainLabel,.plainRow,.briefFoot,.briefMore')].every(e=>{
    const box=e.getBoundingClientRect()
    return box.top>=0 && box.bottom<=innerHeight
  })),'the whole card is in view at 390 by 844')
  assert.equal(await page.isHidden('#composer'),true)
}
// The loopback phone tab under its real content policy. Read only: counts, states and claims
// that the chat already shows. Sources, quotes and links from the review stay on the desktop.
const checkedMeetings=new Map()
async function livePhone(browser){
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,colorScheme:'dark'})
  page.setDefaultTimeout(8000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
  if(!liveOnly){
    for(const [id,snapshot] of pageCases){
      const run=await openViewer(restore(snapshot,people),()=>{},60000)
      try{
        await page.goto(run.url)
        await page.waitForSelector('#brief:not([hidden]) .plainAdvice')
        const text=await page.innerText('#brief')
        assert.ok(text.includes(atlasBrief(snapshot).plain.advice),id+' '+text)
        await splitPlace(page,snapshot,'phone '+id)
        assert.doesNotMatch(text,/not fully checked|Not checked yet|Some claims could not be checked/i)
        const links=atlasBrief(snapshot).pageLinks
        assert.deepEqual(await page.locator('.plainRow a').evaluateAll(items=>items.map(e=>e.href)),links)
        // Sources opens the same pages, as on the desktop.
        const sources=page.locator('.briefActions .briefMore')
        assert.equal(await sources.count(),links.length?1:0)
        if(links.length){
          assert.equal(await sources.innerText(),'Sources')
          await sources.tap()
          assert.deepEqual(await page.locator('.briefFull a').evaluateAll(items=>items.map(e=>e.href)),links)
          await sources.tap()
        }
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
        await shot(page,'phone-page-'+id)
      }finally{run.stop()}
    }
    for(const [id,snapshot] of checkedMeetings){
      const run=await openViewer(restore(snapshot,people),()=>{},60000)
      try{
        await page.goto(run.url)
        await page.waitForSelector('#brief:not([hidden]) .plainAdvice')
        const text=await page.innerText('#brief')
        assert.match(text,/Upgrade Nexus to v0\.3\.6 through Orca/)
        assert.doesNotMatch(text,/not fully checked|Not checked yet/i)
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
        await shot(page,'phone-checked-'+id)
      }finally{run.stop()}
    }
    for(const follow of [false,true]){
      const run=await openViewer(restore({chairId:'atlas',...birdwalkSaved(follow)},people),()=>{},60000)
      try{
        await page.goto(run.url)
        await page.waitForSelector('#brief:not([hidden])')
        await birdwalkScreen(page,true,follow)
      }finally{run.stop()}
    }
    const viewer=await openViewer(restore({chairId:'atlas',...potterySaved()},people),()=>{},60000)
    try{
      await page.goto(viewer.url)
      await page.waitForSelector('#brief:not([hidden])')
      await potteryScreen(page,true)
    }finally{viewer.stop()}
  }
  if(!liveOnly){
    const viewer=await openViewer(restore({chairId:'atlas',...choirSaved()},people),()=>{},60000)
    await page.goto(viewer.url)
    await page.waitForSelector('#brief:not([hidden])')
    assertChoir(await phonePlain(page,'choir example'))
    await shot(page,'phone-choir')
    await page.tap('.briefFoot')
    assert.equal(await page.innerText('.briefClaims h3'),'2 facts checked directly, 7 reported by advisors')
    viewer.stop()
  }
  // The sample meeting at the normal phone size.
  {
    const sampleMeeting=restore({people,chairId:'atlas',autoChair:true,web:true,notes:'PRIVATE_NOTE',...await sampleMeetingShape()},people)
    const viewer=await openViewer(sampleMeeting,()=>{},60000)
    await page.goto(viewer.url)
    await page.waitForSelector('#chat article',{state:'attached'})
    await page.waitForSelector('#brief:not([hidden])')
    await shot(page,'phone-sampleMeeting')
    await page.evaluate(()=>document.querySelector('.briefMore').scrollIntoView({block:'end'}))
    await shot(page,'phone-sampleMeeting-scrolled')
    if(!liveOnly) await sampleMeetingPhone(page)
    viewer.stop()
  }
  // Saved library example, reviewed by this code.
  {
    const library=restore({chairId:'atlas',notes:'PRIVATE_NOTE',...await libraryShape()},people)
    const viewer=await openViewer(library,()=>{},60000)
    await page.goto(viewer.url)
    await page.waitForSelector('#chat article',{state:'attached'})
    await page.waitForSelector('#brief:not([hidden])')
    await shot(page,'phone-library')
    if(!liveOnly){
      const drawn=await phonePlain(page,'library example')
      // Both views include the public day of the direct read.
      assert.deepEqual([drawn.advice,drawn.label,drawn.checked,drawn.open,drawn.step,drawn.foot],
        [libraryAdvice,"Atlas's saved advice",libraryChecked,libraryOpen,libraryStep,libraryFoot])
      assert.ok(await page.evaluate(()=>[...document.querySelectorAll('.plainAdvice,.plainLabel,.plainRow,.briefFoot,.briefMore')].every(e=>{
        const box=e.getBoundingClientRect()
        return box.top>=0 && box.bottom<=innerHeight
      })),'the whole card is in view at 390 by 844')
      assert.equal(await page.innerText('.briefPlain .plainMore'),'2 more under Details.')
      await page.tap('.briefFoot')
      await shot(page,'phone-library-details')
      assert.deepEqual(await page.locator('.briefOpenAll li').allInnerTexts(),libraryOpenAll)
      assert.equal(await page.innerText('.briefStatusLine'),'No new evidence · 2 facts checked directly · Round 2 of 3 · 1:08 · research partial')
      // Tool access for this meeting, from its settings and the searches Nexus saw.
      assert.equal(await page.innerText('.briefTools'),'Web search: on for Codex and Claude (search ran). Say “don’t use the web” to keep it local. Files and commands: off. Atlas: asked to use no tools. Nexus cannot switch its tools off.')
      assert.equal(await page.innerText('.briefClaims h3'),'2 facts checked directly, 4 reported by advisors, 2 statements not readable')
      assert.match(await page.innerText('.briefStatusMore'),/2 facts checked directly, 4 reported by advisors, 2 statements not readable/)
      await page.tap('.briefFoot')
      await page.tap('.briefMore')
      const full=await page.innerText('.briefFull')
      assert.ok(!/\*\*|\]\(|Facts:|GitHub release —/.test(full.slice(full.indexOf('Independent evidence review'))),'plain review rows on the phone')
      for(const hidden of ['direct read','PRIVATE_NOTE','· read Dec 18, 2026','SECRET']) assert.ok(!(await page.innerText('#brief')).includes(hidden),hidden+' stays on the desktop')
      assert.equal(await page.isHidden('#composer'),true)
    }
    viewer.stop()
  }
  const value=restore({people,chairId:'atlas',autoChair:true,web:true,notes:'PRIVATE_NOTE',...liveShape()},people)
  const viewer=await openViewer(value,()=>{},60000)
  await page.goto(viewer.url)
  await page.waitForSelector('#chat article',{state:'attached'})
  await page.waitForSelector('#brief:not([hidden])')
  await shot(page,'phone-live-shape')
  await page.setViewportSize({width:390,height:1700})
  await shot(page,'phone-live-shape-full')
  await page.setViewportSize({width:390,height:844})
  if(!liveOnly){
    const drawn=await phonePlain(page,'live shape')
    assert.deepEqual([drawn.advice,drawn.label,drawn.checked,drawn.open],['Upgrade Nexus to 1.2.3 this week, after exporting the meeting store.',"Atlas's saved advice",
      'No source was saved.','Has the one-time migration been tested on archives older than 1.0?'])
    assert.match(drawn.step,/^Check a primary source for “[^\n”]{10,110}”, or reply with what you know\.$/)
    assert.equal(drawn.foot,'Stopped after 3:04. The discussion review stopped here.')
    assert.equal(await page.locator('.briefCheck').first().isVisible(),false)
    // Every claim, the status line and the counts open from Details.
    await page.tap('.briefFoot')
    const brief=await page.innerText('#brief')
    assert.ok(!/Nexus evidence check|No decision yet|stays in the discussion|Open claims/.test(brief),brief)
    const rows=await page.locator('.briefClaims .claimLine').allInnerTexts()
    assert.equal(rows.length,9)
    assert.deepEqual(await page.locator('.briefClaims .claimGroup h4').allInnerTexts(),['Reported only · 6','Atlas’s own statements · not checked · 3'])
    for(const row of rows){
      assert.ok(!/\*\*|__|`|\]\(|\[|\]|https?:|…|\.\.\./.test(row),'markdown or a cut in: '+row)
      assert.match(row,/[.!?]$/,'whole sentence: '+row)
    }
    assert.ok(rows.some(row=>/^The release notes mention a one-time migration .{200,}misreads an older archive\./.test(row)))
    assert.equal(await page.locator('.briefClaims :is(strong,b,em,code,a,button)').count(),0)
    assert.ok(await page.evaluate(()=>[...document.querySelectorAll('.briefClaims li')].every(li=>li.scrollWidth<=li.clientWidth+1)),'no claim is clipped')
    // One status line. Its detail opens with a tap. Source names and addresses stay on the desktop.
    assert.equal(drawn.status,'Blocked · 0 of 6 claims confirmed · Round 2 of 3 · 3:04')
    assert.match(await page.innerText('.briefStatusMore'),/Blocked · 0 of 6 claims confirmed[\s\S]*Round 2 of 3 · Blocked · 3:04 · The chair reply states something no confirmed source supports\.[\s\S]*Independent review \(partial\) · 6 reported/)
    await page.tap('.briefFoot')
    assert.equal(await page.locator('.briefNext').count(),0)
    assert.ok(await page.evaluate(()=>{
      const y=s=>document.querySelector(s).getBoundingClientRect().top
      return y('.plainAdvice')<y('.plainRow[data-part="Checked"]') && y('.plainRow[data-part="Checked"]')<y('.plainRow[data-part="Saved questions"]') &&
        y('.plainRow[data-part="Saved questions"]')<y('.plainRow[data-part="To decide"]') && y('.plainRow[data-part="To decide"]')<y('.briefFoot') && y('.briefFoot')<y('.briefMore')
    }),'order: advice, checked, not checked, to decide, footer, full answer')
    for(const hidden of ['github.com','Advisor link','PRIVATE_NOTE','orca-catalog.json']) assert.ok(!(await page.innerText('#brief')).includes(hidden),hidden+' stays on the desktop')
    assert.equal(await page.isHidden('#composer'),true,'The phone tab stays read only')
    assert.equal(await page.locator('#brief button').count(),2,'Only Full answer and Show discussion')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no sideways scroll')
    await page.tap('.briefMore')
    assert.match(await page.innerText('.briefFull'),/Full answer · Atlas[\s\S]*The migration takes under a minute/)
  }
  viewer.stop()
  await page.close()
  assert.deepEqual(errors,[])
}

async function phone(browser){
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,colorScheme:'dark'})
  page.setDefaultTimeout(8000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(/Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text())})
  await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
  const messages=[
    {by:'you',text:trial,at:1,dispatch:{people,debate:true}},
    {by:'codex',phase:'opening',at:2,text:'GitHub lists v1.2.3 as the latest stable release.'},
    {by:'claude',phase:'opening',at:3,text:'The community catalog lists 1.2.3 for Nexus.'},
    // A saved copy that claims a decision and whose chair calls an outdated listing confirmed.
    {by:'chair',chairName:'Atlas',phase:'synthesis',outcome:'decided',summary:true,at:4,text:overclaim.replace('[[settled]] ','')}]
  const value=restore({sessionId:'phone',people,chairId:'atlas',autoChair:true,web:true,format:'debate',length:'adaptive',notes:'PRIVATE_NOTE',messages,
    adaptive:{round:2,phase:'stopped',stop:'no-progress',reason:'The recheck found no new usable public source.',ms:72000,
      requests:{used:9,ceiling:13,discussion:4,review:3,recheck:1,challenge:0,chair:1}},
    review:{status:'reviewed',reviewers:['Claude','Codex'],findings:[
      {state:'confirmed',claim:'GitHub lists v1.2.3 as the latest stable release.',by:'Codex',agent:'codex',message:1,kind:'fact',
        source:{title:'GitHub release · direct read',kind:'web',url:release,date:today},quote:'GitHub lists v1.2.3 as the latest stable release.',reviewer:'Nexus direct read'},
      {state:'stale',claim:'The community catalog lists 1.2.3 for Nexus.',by:'Claude',agent:'claude',message:2,kind:'fact',
        source:{title:'Orca community catalog · direct read',kind:'web',url:listing,date:today},quote:'SECRET_QUOTE lists 1.2.2',reviewer:'Codex',
        note:'Only an outdated source addresses this, and it differs.'}]}},people)
  assert.ok(summaryWords(atlasBrief(value))<=wordLimit)
  assert.equal(value.messages.at(-1).outcome,'research','Restore does not keep a decision over open evidence')
  const sent=[]
  const viewer=await openViewer(value,()=>{},60000)
  await page.goto(viewer.url)
  await page.waitForSelector('#chat article',{state:'attached'})
  const drawn=await phonePlain(page,'phone')
  assert.deepEqual([drawn.advice,drawn.label,drawn.checked,drawn.open,drawn.step,drawn.foot],['Upgrade now.',"Atlas's saved advice",'No source was saved.',
    'Can we verify “The community catalog lists 1.2.3 for Nexus”?','Check a primary source for “The community catalog lists 1.2.3 for Nexus”, or reply with what you know.','Stopped after 1:12. The extra search found nothing new.'])
  assert.equal(drawn.status,'No new evidence · 1 of 2 claims confirmed · Round 2 of 3 · 1:12')
  await page.tap('.briefFoot')
  const brief=await page.innerText('#brief')
  assert.match(brief,/Round 2 of 3 · No new evidence · 1:12 · The recheck found no new usable public source\./)
  assert.match(brief,/Independent review · 1 confirmed · 1 outdated/)
  await page.tap('.briefFoot')
  assert.match(brief,/Confirmed · 1\s+GitHub lists v1\.2\.3 as the latest stable release\. — Codex · source on desktop · Matches a direct read\s+Stale · 1\s+The community catalog lists 1\.2\.3 for Nexus\. — Claude · source on desktop/)
  // The chair's certainty is never on the card. Behind Details its two sentences are listed once, under a heading identifying them as the chair’s own statements.
  assert.ok(!/is confirmed|Upgrade today|No decision yet|Decision reached/.test(drawn.shown),drawn.shown)
  assert.match(brief,/Atlas’s own statements · not checked · 2\s+The release is confirmed\.\s+The catalog listing is confirmed\./)
  assert.ok(!/is confirmed|Upgrade today|No decision yet|Decision reached/.test(brief.replace(/Atlas’s own statements · not checked · 2\s+The release is confirmed\.\s+The catalog listing is confirmed\./,'')),brief)
  assert.equal((await page.innerText('#status, .status, header')).includes('Decision reached'),false)
  assert.equal(await page.innerText('#outcome'),'Done')
  assert.equal(await page.isHidden('#composer'),true,'The phone tab stays read only')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no sideways scroll')
  await shot(page,'phone-adaptive')
  await page.tap('.briefMore')
  const full=await page.innerText('.briefFull')
  assert.match(full,/Independent evidence review\s+Confirmed · Codex\s+GitHub lists v1\.2\.3 as the latest stable release\.[\s\S]*Outdated source · Claude/)
  const body=await page.innerText('body')
  for(const hidden of ['SECRET_QUOTE','PRIVATE_NOTE','orca-catalog.json','direct read']) assert.ok(!body.includes(hidden),hidden+' stays on the desktop')
  assert.equal(await page.locator('.briefFull button, .briefFull a').count(),await page.locator('.briefFull .source, .briefFull .planLink, .briefFull button').count())
  await shot(page,'phone-adaptive-evidence')
  viewer.stop()
  // A paired phone while an Adaptive meeting runs. A message is added as a note or refused, and the meeting is never ended from here.
  {
    const running=restore({sessionId:'phone-note',people,chairId:'atlas',autoChair:true,web:true,format:'debate',length:'adaptive',notes:'PRIVATE_NOTE',messages:[
      {by:'you',text:trial,at:1,dispatch:{people,debate:true,access:'web'}},
      {by:'codex',phase:'opening',searched:true,at:2,text:'GitHub lists v1.2.3 as the latest stable release.'},
      {by:'claude',phase:'opening',at:3,text:'I searched the web and the community catalog lists 1.2.3 for Nexus.'}]},people)
    // As the panel holds it mid-run. A saved copy would be shown stopped.
    running.adaptive={round:1,phase:'review',reason:'Checking the claims against the evidence.',ms:20000,
      requests:{used:3,ceiling:14,discussion:2,review:1,recheck:0,challenge:0,chair:0}}
    const got=[],asked=[]
    let live
    live=await openViewer(running,()=>{},60000,{chair:'Atlas',activity:'running',async control(action){
      asked.push(action)
      // As the desktop does for this control.
      if(action==='webOn'){running.messages.push(webBack(true));live.update(running)}
      return true
    },async send(text){
      got.push(text)
      // The desktop decides. A new topic or a mention would end the meeting, so it is refused.
      if(/^New topic|^@/i.test(text)) throw new MobileError('meeting')
      running.messages.push({by:'you',text,note:'pending',at:Date.now()})
      live.update(running)
      return true
    }})
    await page.goto(live.url)
    await page.waitForSelector('#composer:not([hidden]) #draft')
    assert.match(await page.innerText('#feedback'),/Sending adds a note for the next step\. The meeting keeps running/)
    // Web use is shown from tool events. A reply that only says it searched is marked as such.
    assert.deepEqual(await page.locator('#chat .searched').allInnerTexts(),['Used the web · verified','Says it searched · not verified'])
    await page.fill('#draft','Focus on rollback cost, not speed.')
    await page.tap('#send')
    await page.waitForSelector('#chat article.note')
    assert.equal(await page.innerText('#chat article.note .noteBadge'),'Your note · will guide the next step')
    assert.equal(await page.innerText('#receipt'),'✓ Note added. The meeting keeps running')
    assert.equal(await page.inputValue('#draft'),'')
    await shot(page,'phone-note-added')
    await page.fill('#draft','New topic: something else entirely')
    await page.tap('#send')
    await page.waitForFunction(()=>/would end the running meeting/.test(document.getElementById('feedback').textContent))
    assert.equal(await page.innerText('#feedback'),'Not sent. It would end the running meeting. A new topic or an @mention during a meeting needs the desktop.')
    assert.equal(await page.inputValue('#draft'),'New topic: something else entirely','The refused draft is kept')
    assert.equal(await page.locator('#chat article.note').count(),1)
    assert.equal(running.messages.filter(m=>m.by==='you' && !m.note).length,1,'The meeting was not replaced')
    await shot(page,'phone-note-refused')
    // Web search on the phone: nothing until a note touches on it, the reminder after an unclear note, the off line with
    // the way back after a restriction. The button asks the desktop, which adds its own fixed line.
    assert.equal(await page.isHidden('#webRow'),true)
    const note=async(text,count)=>{
      await page.fill('#draft',text)
      await page.tap('#send')
      await page.waitForFunction(n=>document.querySelectorAll('#chat article.note').length===n,count)
    }
    await note('Check the local install and update the docs.',2)
    assert.equal(await page.innerText('#webLine'),'Web search is on. Say “don’t use the web” to turn it off.')
    assert.equal(await page.isHidden('#webBack'),true)
    await note('Do not use the web.',3)
    assert.equal(await page.innerText('#webLine'),'Web search turned off by your note.')
    assert.equal(await page.innerText('#webBack'),'Turn web search back on')
    await shot(page,'phone-web-off')
    await page.tap('#webBack')
    await page.waitForFunction(()=>document.getElementById('webBack').hidden)
    assert.equal(await page.innerText('#webLine'),'Web search is on. Say “don’t use the web” to turn it off.')
    assert.deepEqual(asked,['webOn'])
    assert.deepEqual([running.messages.at(-1).text,running.messages.at(-1).web],['Web search back on.','on'])
    assert.deepEqual(got,['Focus on rollback cost, not speed.','New topic: something else entirely','Check the local install and update the docs.','Do not use the web.'])
    const body=await page.innerText('body')
    for(const hidden of ['PRIVATE_NOTE','orca-catalog.json','direct read']) assert.ok(!body.includes(hidden),hidden+' stays on the desktop')
    live.stop()
  }
  assert.deepEqual(sent,[])
  assert.deepEqual(errors,[])
  await page.close()
  console.log('PASS phone · provisional lead, every claim in full, one status line with round, reason, time and review counts behind it, no quotes, sources, links, notes or controls')
}

async function run(){
  const browser=await chromium.launch({headless:true,executablePath:process.env.ROUNDTABLE_CHROMIUM||undefined})
  try{
    await desktop(browser)
    await livePhone(browser)
    if(!liveOnly) console.log('PASS library example · the saved meeting on desktop and phone: advice, Checked, Saved questions, To decide and one footer line within '+plainLimit+' words, no old category label, markup, address or fragment, both direct-read facts checked with their day, claims and one count behind Details, publication day not shifted, plain review rows and evidence status\nPASS sample meeting · six claims, two confirmed by direct read with source and date, no advice, address or fragment listed, specific missing fact, one status line, nothing clipped at the normal window size\nPASS result card · full meeting shape on desktop and phone: recommendation first and marked provisional, nine claims whole and grouped without markdown, one status line, one next step, sources and transcript one click away')
    if(liveOnly) return
    await phone(browser)
    if(process.env.ADAPTIVE_PREVIEW_LIST) console.log('Previews\n  '+shots.join('\n  '))
  }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
