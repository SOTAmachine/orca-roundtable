import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { pacificTest } from '../qa/pacific.ts'
import { adaptiveFooter } from './adaptive.ts'
import { archiveTime } from './archives.ts'
import { atlasBrief, countWords, factLine, moreNote, nothingChecked, openLimit, plainLimit, plainWords, uncheckedLabel, type AtlasBrief } from './atlasView.ts'
import { roomSections, planResult } from './brief.ts'
import { evidenceHold } from './evidenceGate.ts'
import { directReviewer, materialClaims, reviewLine, runReview, savedReview, splitByRecords, type Review, type ReviewSource } from './evidenceReview.ts'
import { executionPlan } from './execution.ts'
import { restore, type Room } from './meeting.ts'
import { mobileView } from './mobile.ts'
import { readNexusComparison } from './nexusMetadata.ts'
import { meetingState } from './outcomes.ts'
import { localDay } from './research.ts'
import type { Agent, Message, Research } from './protocol.ts'

// An invented meeting about a village library, in the shape the plugin saves: the host's question, both advisors' openings
// and challenges, Atlas's reply, the automatic research, a review and the run record. The saved review is in the form that
// earlier code wrote, with link labels and markdown in its rows, to show what such a meeting looks like when it is opened again.
const saved=JSON.parse(readFileSync(new URL('../qa/example-library.json',import.meta.url),'utf8')) as {people:string[];messages:(Message & {at:number})[];research:Research;review:Review & {at:number};adaptive:object}
type Saved=typeof saved
const people=[...saved.people] as Agent[]
const room=(change:Record<string,unknown>={})=>restore({sessionId:'library',...JSON.parse(JSON.stringify(saved)),...change},people) as Room
// The records as Nexus held them during the meeting: read directly in the same session, read on that day.
// The research record is dated for the run, so the test clock is the day of the run.
const readDay=saved.research.sources[0].read
const sources=(date?:string):ReviewSource[]=>saved.research.sources.map(source=>({...source,kind:'web' as const,direct:true,
  ...('date' in source && date?{date}:{})}))
const silent=async(turn:{prompt:string})=>({text:JSON.stringify(turn.prompt.split('\n').filter(line=>/^C\d+ /.test(line)).map(line=>({claim:line.split(' ')[0],verdict:'none'})))})
const lacks=(text:string,pattern:RegExp,name='')=>assert.ok(!pattern.test(text),name+' · '+pattern+' in '+text)
const markup=/\*\*|__|\]\(|\[[^\]]*\]|https?:|www\.|[a-z]\.(?:com|dev|org)\b|`/
// The review as the fixed code produces it from the same messages and records. No model is asked anything real:
// the stub reviewer finds no support for any claim.
async function reviewed(date?:string){
  const now=Date.now
  Date.now=()=>saved.review.at
  try{
    const r=room()
    const before={...r,messages:r.messages.slice(0,5)} as Room
    const held=sources(date)
    const claims=splitByRecords(materialClaims(before),held,saved.messages[0].text)
    const review=(await runReview({room:before,claims,sources:held,seats:people,signal:new AbortController().signal,current:()=>true,ask:silent as never}))!
    return {claims,review,room:room({review,research:{...saved.research,sources:held.map(({direct,...source})=>source)}})}
  } finally { Date.now=now }
}
const oldLabels=/Claims ·|\d+ confirmed|claims confirmed|Unsupported|Reported only|Reported, not verified|Round \d|research partial|Contradicted|Stale|Saved advice · check sources again|What would change it|Next step/
const defaultText=(b:AtlasBrief)=>[b.plain!.advice,b.plain!.label,'Checked:',...b.plain!.checked.length?b.plain!.checked.map(factLine):[nothingChecked],
  'Saved questions:',...b.plain!.open,...b.plain!.more.length?[moreNote(b.plain!.more.length)]:[],'To decide:',b.plain!.step,b.footer ?? '','Details'].join(' ')
const openAll=['Is your installation compatible?','Does the download match the published checksum?','Do the release and catalog point to the same commit?','Do agent handoffs work reliably in a live meeting?','Can we verify “No record shows a trial with a real agent”?']

test('library example: only advisor statements are claims, never a label with a date, a heading or Atlas on the review',()=>{
  const r=room()
  const claims=materialClaims({...r,messages:r.messages.slice(0,5)} as Room,12)
  assert.deepEqual(claims.filter(c=>!c.unparsed).map(c=>[c.by,c.text]),[
    ['Claude','GitHub marks Nexus v0.3.6 as Latest, dated 18 Dec, commit 3ac91e7.'],
    ['Claude','The Orca catalog also lists 0.3.6, same commit, updated Dec 18, 2026.'],
    ['Claude','Its trials used simulated delivery, and no real helper took part.'],
    ['Claude','v0.3.6 was the third version that Friday, and its task handoffs, which may run up a bill, were only ever tried in a simulated run.']])
  assert.ok(claims.some(c=>c.unparsed && c.text==='No extra permissions are requested.'))
  assert.ok(claims.some(c=>c.unparsed && c.text==='Task handoffs can trigger billed work.'))
  for(const c of claims){
    lacks(c.text,markup,'claim')
    lacks(c.text,/^(?:GitHub release|Orca community catalog) —|^Facts:|^Unverified|^Assumption|^Sources/,'label')
  }
  // Atlas's instruction is not a claim. The lines it offered as evidence state things without a direct source: they are listed
  // under Atlas's own name, after the advisors' claims, and never counted as advisor claims.
  const hold=evidenceHold(r.review,r.messages)!
  assert.deepEqual(hold.open.filter(f=>f.added).map(f=>f.claim),['Automatic research on December 18, 2026 found one version number in both places, which nobody else has confirmed.',
    'GitHub — v0.3.6, dated December 17, 2026.','Orca catalog — v0.3.6, no publication date given and possibly out of date.'])
  const rows=atlasBrief(r).claims
  lacks(JSON.stringify(rows),/Check the download, the/,'Atlas instruction')
  lacks(JSON.stringify(rows.filter(row=>row.message!==undefined)),/Automatic research on|Atlas/,'advisor rows')
})

test('library example: what the direct read holds is confirmed with its source and date, and the rest of each sentence stays open',async()=>{
  // As saved: the release record carries the shifted day, so the advisor's "dated 18 Dec" is not confirmed by it.
  const stored=await reviewed()
  assert.deepEqual(stored.review.findings.filter(f=>!f.unparsed).map(f=>[f.state,f.claim]),[
    ['confirmed','GitHub marks Nexus v0.3.6 as Latest.'],
    ['reported','GitHub marks Nexus v0.3.6 as Latest, dated 18 Dec, commit 3ac91e7.'],
    ['confirmed','The Orca catalog also lists 0.3.6.'],
    ['reported','The Orca catalog also lists 0.3.6, same commit, updated Dec 18, 2026.'],
    ['unsupported','Its trials used simulated delivery, and no real helper took part.'],
    ['reported','v0.3.6 was the third version that Friday, and its task handoffs, which may run up a bill, were only ever tried in a simulated run.']])
  // With the publication day the fixed reader records, the date the advisor gave is confirmed too. The commit never is.
  const fixed=await reviewed('2026-12-18')
  const f=fixed.review.findings
  assert.deepEqual(f.map(x=>x.state),['confirmed','reported','confirmed','reported','unsupported','reported','unsupported','unsupported'])
  assert.ok(f.slice(6).every(x=>x.unparsed && !x.source && !x.reviewer))
  assert.deepEqual([f[0].claim,f[0].source?.title,f[0].source?.date,f[0].quote,f[0].reviewer],
    ['GitHub marks Nexus v0.3.6 as Latest, dated 18 Dec.','GitHub release · direct read','2026-12-18','GitHub lists v0.3.6 as the latest stable release.',directReviewer])
  assert.deepEqual([f[2].claim,f[2].source?.title,f[2].source?.date,f[2].source?.read,f[2].reviewer],
    ['The Orca catalog also lists 0.3.6.','Orca community catalog · direct read',undefined,readDay,directReviewer])
  assert.ok(f.filter(x=>x.state!=='confirmed').every(x=>!x.source),'nothing else gains a source')
  assert.equal(f[4].kind,'action')
  lacks(JSON.stringify(f.filter(x=>x.state==='confirmed').map(x=>x.claim)),/commit|same commit|updated|third|simulated/,'only what the record states')
  // The same records as a model's citations, or from a saved meeting, confirm nothing.
  const r=room()
  const before={...r,messages:r.messages.slice(0,5)} as Room
  for(const held of [sources('2026-12-18').map(({direct,...s})=>s),sources('2026-12-18').map(s=>({...s,supplier:'codex' as Agent}))]){
    assert.deepEqual(splitByRecords(materialClaims(before),held,saved.messages[0].text).length,6)
    const review=(await runReview({room:before,claims:materialClaims(before),sources:held,seats:people,signal:new AbortController().signal,current:()=>true,ask:silent as never}))!
    assert.ok(review.findings.every(x=>x.state!=='confirmed'))
  }
  // A saved copy restores both rows of a split sentence.
  const again=savedReview(JSON.parse(JSON.stringify(fixed.review)),fixed.room.messages)!
  assert.deepEqual(again.findings.map(x=>[x.state,x.claim]),f.map(x=>[x.state,x.claim]))
  // Advice stays advice: the decision is still held and nothing can be sent.
  assert.equal(meetingState(fixed.room),'research')
  assert.ok(executionPlan(fixed.room).problem,'Review and send stays blocked')
  assert.equal(evidenceHold(fixed.room.review,fixed.room.messages)!.open.filter(x=>!x.added).length,6)
})

pacificTest('library example: the card is four plain parts and a footer, with one count behind Details',async()=>{
  const {room:r}=await reviewed('2026-12-18')
  const b=atlasBrief(r)
  const p=b.plain!
  assert.deepEqual([b.kind,b.held,b.heading],['research',true,'To verify'])
  // The chair wrote "Provisionally wait on Nexus v0.3.6." The label carries the hedge, and the rest is its wording.
  assert.equal(p.advice,'Wait on Nexus v0.3.6.')
  assert.equal(b.provisional,'Provisionally wait on Nexus v0.3.6.')
  assert.equal(p.label,"Atlas's saved advice")
  assert.equal(p.label,uncheckedLabel('Atlas'))
  assert.deepEqual(p.checked.map(factLine),['Saved read, Dec 18, 2026 — GitHub marked v0.3.6 as the latest release (Dec 18, 2026).','Saved read, Dec 18, 2026 — The Orca catalog listed 0.3.6.'])
  // One open question per line, three at most. The rest are kept for Details.
  assert.deepEqual([p.open,p.more],[openAll.slice(0,3),openAll.slice(3)])
  assert.equal(openLimit,3)
  assert.equal(p.step,'Compare the listing’s pinned commit and checksum with the official release page.')
  assert.equal(b.footer,'Stopped after 1:08. The extra search found nothing new.')
  // The whole default view: under the cap, whole sentences, no markup, no address, none of the old categories.
  const text=defaultText(b)
  assert.equal(plainWords(p,b.footer),countWords(text))
  assert.ok(countWords(text)<=plainLimit && plainLimit<=90,String(countWords(text)))
  lacks(text,markup,'default view')
  lacks(text,oldLabels,'default view')
  lacks(text,/\b(?:Codex|Claude)\b|No held evidence|…/,'default view')
  for(const line of [p.advice,...p.checked.map(factLine),p.step]) assert.match(line,/^[A-Zv].*[.!?]$/,line)
  for(const line of [...p.open,...p.more]) assert.match(line,/^[A-Zv].*[^.]$/,line)
  // The hedge leaves the advice only under the label that carries it. A fully checked recommendation keeps its words.
  const sure=room({review:{status:'reviewed',reviewers:['Codex'],findings:[{state:'confirmed',kind:'fact',by:'Claude',agent:'claude',message:2,
    claim:'The Orca catalog also lists 0.3.6.',source:{title:'Orca community catalog · direct read',kind:'web',url:'https://raw.githubusercontent.com/stablyai/orca-community-plugins/main/orca-catalog.json',read:readDay},quote:'The catalog lists 0.3.6 for sotamachine.roundtable.',reviewer:directReviewer}]},
    messages:[...saved.messages.slice(0,5),{...saved.messages[5],outcome:'decided',text:'Recommendation — Provisionally wait on Nexus v0.3.6.\n\nNext action — Check again tomorrow.'}]})
  // The original challenge replies contain new assertions outside this
  // single-row review. Only a discussion limited to the reviewed fact clears.
  assert.ok(evidenceHold(sure.review,sure.messages))
  assert.equal(executionPlan(sure).draft,'')
  const checkedOnly=room({review:sure.review,messages:[saved.messages[0],
    {...saved.messages[1],text:'I would wait.'},{...saved.messages[2],text:'The Orca catalog also lists 0.3.6.'},
    {...sure.messages.at(-1),outcome:'decided'}]})
  const s=atlasBrief(checkedOnly).plain
  assert.deepEqual([s?.label,s?.advice,s?.decision?.first],['','Provisionally wait on Nexus v0.3.6.','Check again tomorrow.'])
  // One source of truth for the counts: the claim rows, the status line and the review line.
  // The counts are of advisor claims. What Atlas added is listed after them under its own name and is not a claim.
  const advised=b.claims.filter(c=>c.message!==undefined)
  const count=(state:string)=>advised.filter(c=>c.state===state).length
  assert.deepEqual([advised.length,count('confirmed'),count('reported'),count('unsupported')],[8,2,3,3])
  assert.ok(b.claims.filter(c=>c.message===undefined).every(c=>c.by==='Atlas' && c.state==='unsupported'))
  assert.equal(b.status!.line,'No new evidence · 2 facts checked directly · Round 2 of 3 · 1:08 · research partial')
  assert.equal(b.reviewLine,'2 facts checked directly, 4 reported by advisors, 2 statements not readable')
  assert.ok(b.checks.includes(b.reviewLine!))
  assert.deepEqual(b.claims.slice(0,2).map(c=>[c.by,c.source,c.date]),[['Claude','GitHub release · direct read','Dec 18, 2026'],['Claude','Orca community catalog · direct read','read Dec 18, 2026']])
  for(const c of b.claims) lacks(c.text,markup,'claim row')
  // Evidence status in the full answer and exports is plain as well.
  const status=roomSections(r,planResult(r)!).find(section=>section.label==='Evidence status')!.text
  lacks(status,markup,'evidence status')
  assert.match(status,/^6 material claims are missing a direct source\./)
  // The phone gets the same four parts, including the public dates but without private source data.
  const phone=mobileView(r,'Atlas')
  const pp=phone.atlas.plain!
  assert.deepEqual([pp.advice,pp.label,pp.open,pp.more,pp.step],[p.advice,p.label,p.open,p.more,p.step])
  assert.deepEqual(pp.checked,p.checked)
  assert.equal(phone.review!.line,b.reviewLine)
  assert.deepEqual(phone.review!.rows.map(row=>row.claim),b.claims.filter(c=>!c.unparsed).map(c=>c.text))
  assert.equal(phone.atlas.claims.filter(c=>c.unparsed).length,2)
  lacks(JSON.stringify([phone.atlas.plain,phone.atlas.claims,phone.review]),/direct read|github\.com|(?<!Saved )read Dec 18, 2026|\*\*|\]\(/,'phone')
})

pacificTest('library example: the meeting as it was saved opens with plain rows, no fragments and counts that agree',()=>{
  const r=room()
  // Six rows were saved. Two are link labels with a date and one carries a heading in markdown.
  assert.equal(saved.review.findings.length,6)
  assert.deepEqual(r.review!.findings.map(f=>f.claim),[
    'GitHub marks Nexus v0.3.6 as Latest, dated 18 Dec, commit 3ac91e7.',
    'The Orca catalog also lists 0.3.6, same commit, updated Dec 18, 2026.',
    'Its trials used simulated delivery, and no real helper took part.',
    'v0.3.6 was the third version that Friday, and its task handoffs, which may run up a bill, were only ever tried in a simulated run.'])
  // Nothing saved becomes confirmed by being opened again.
  assert.ok(r.review!.findings.every(f=>f.state!=='confirmed'))
  const b=atlasBrief(r)
  assert.deepEqual(b.plain!.checked.map(factLine),['Saved read, Dec 18, 2026 — GitHub marked v0.3.6 as the latest release (Dec 17, 2026).','Saved read, Dec 18, 2026 — The Orca catalog listed 0.3.6.'])
  assert.equal(b.plain!.label,"Atlas's saved advice")
  assert.deepEqual([b.plain!.advice,b.plain!.open,b.plain!.more],['Wait on Nexus v0.3.6.',openAll.slice(0,3),openAll.slice(3)])
  assert.ok(plainWords(b.plain!,b.footer)<=plainLimit)
  lacks(defaultText(b),oldLabels,'default view')
  assert.equal(b.claims.filter(c=>c.message!==undefined).length,4)
  assert.equal(b.status!.line,'No new evidence · 2 facts checked directly · Round 2 of 3 · 1:08 · research partial')
  assert.equal(b.reviewLine,'2 facts checked directly, 4 reported by advisors')
  assert.equal(reviewLine(r.review),'Independent review (partial) · 3 reported · 1 unsupported')
  assert.equal(evidenceHold(r.review,r.messages)!.open.filter(f=>!f.added).length,4)
  assert.equal(meetingState(r),'research')
  assert.ok(executionPlan(r).problem)
})

test('library example: a publication time keeps its own calendar day, and only the read is stamped with the local day',async()=>{
  // GitHub publishes in UTC. Early on Dec 18 UTC is still Dec 17 in the Americas, and stays Dec 18 on the card.
  for(const [published,day] of [['2026-12-18T03:10:00Z','2026-12-18'],['2026-12-18T23:50:00Z','2026-12-18'],['2026-12-17T23:59:59Z','2026-12-17']]){
    const read=(async(url:string|URL|Request)=>Response.json(String(url).includes('api.github.com')?
      {tag_name:'v0.3.6',html_url:saved.research.sources[0].url,draft:false,prerelease:false,published_at:published}:{})) as typeof fetch
    const rows=JSON.parse((await readNexusComparison(new AbortController().signal,read) as {text:string}).text)
    assert.equal(rows[0].date,day,published)
    assert.ok(rows[0].excerpt.endsWith('Retrieved '+localDay()+'.'),rows[0].excerpt)
  }
})

test('library example: the footer says in plain words how the run ended, and history shows when a meeting ran',()=>{
  const run=room().adaptive!
  assert.equal(adaptiveFooter(run),'Stopped after 1:08. The extra search found nothing new.')
  assert.equal(adaptiveFooter({...run,stop:'settled'}),'Finished in 1:08.')
  assert.equal(adaptiveFooter({...run,stop:'time'}),'Stopped after 1:08. The meeting reached its time limit.')
  assert.equal(adaptiveFooter({...run,stop:'host'}),'Paused after 1:08. Waiting for your answer.')
  for(const stop of ['blocked','budget','capacity','incomplete','cancelled','replaced'] as const)
    assert.match(adaptiveFooter({...run,stop}),/^Stopped after 1:08\. [A-Z][^·]+\.$/,stop)
  // An archive is keyed by when it was put away, which is when the next meeting started.
  const last=Math.max(...saved.messages.map(m=>m.at))
  const key='archive-v1-'+(last+13*3600000)+'-'+'f'.repeat(32)
  assert.equal(archiveTime(key,saved as unknown as {messages:{at?:number}[]}),last)
  // Without message times, or with one later than the archive, the archive time is what is known.
  assert.equal(archiveTime(key,{messages:[{},{at:last+99*3600000}]}),last+13*3600000)
})
