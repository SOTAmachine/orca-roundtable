import {readFileSync} from 'node:fs'
import {pacificTest as test} from '../qa/pacific.ts'
import assert from 'node:assert/strict'
import {restore} from './meeting.ts'
import {atlasBrief,advisorClaims,plainWords} from './atlasView.ts'
import {mobileView} from './mobile.ts'
import {materialClaims,reviewLine,runReview} from './evidenceReview.ts'
import {executionPlan} from './execution.ts'
import {evidenceHold} from './evidenceGate.ts'
import {claimBlocks,instruction,suggestedChecks} from './claimBlocks.ts'
import {tableAt,sourceLines} from './blocks.ts'

const saved=()=>JSON.parse(readFileSync(new URL('../qa/example-pottery.json',import.meta.url),'utf8'))
const junk=/Version comparison|Risks and limitations|Official release\. GitHub|Catalog listing\. It|\||ls-remote|\.\.$/i
test('pottery example · whole sentences without table syntax, headings or proposed commands on reload and fresh review',()=>{
  const room=restore(saved(),[])
  for(const claims of [room.review!.findings.map(f=>f.claim),materialClaims(room,100).map(c=>c.text)]){
    for(const claim of claims) assert.doesNotMatch(claim,junk)
    assert.ok(claims.some(c=>c.includes('PluginShelf')))
    assert.ok(claims.some(c=>c.includes('two commit hashes match')))
  }
})
const summary='The two places show the same number.'
test('pottery example · two matching version facts with independent counts and remaining holds on both screens',async()=>{
  const input=saved(), room=restore(input,[])
  const check=()=>{
    const brief=atlasBrief(room), rows=advisorClaims(brief.claims)
    assert.equal(brief.plain?.checked.length,2)
    const matched=rows.filter(c=>c.state==='confirmed')
    assert.equal(matched.length,2)
    assert.ok(matched.every(c=>c.text.includes('0.3.6') && !/commit|1\.2\.40/.test(c.text)))
    assert.equal(rows.length,room.review!.findings.length)
    if(rows.some(c=>c.unparsed)){
      assert.equal(brief.claimHeading,'2 facts checked directly, 3 reported by advisors, 1 statement not readable')
      assert.equal(brief.reviewLine,brief.claimHeading)
      assert.ok(brief.status?.line.includes('2 facts checked directly'))
    }else{
      assert.equal(brief.claimHeading,'Claims · '+rows.length+' · 2 confirmed')
      assert.equal(brief.reviewLine,reviewLine(room.review))
      assert.ok(brief.status?.line.includes('2 of '+rows.length+' claims confirmed'))
    }
    assert.equal(mobileView(room).atlas.claimHeading,brief.claimHeading)
    // A summary in Atlas's own words is never read as checked, and it holds Send.
    assert.equal(brief.claims.find(c=>c.text===summary)?.state,'unsupported')
    assert.ok(evidenceHold(room.review,room.messages)?.open.some(f=>f.claim===summary))
    assert.ok(executionPlan(room).problem)
  }
  check()
  const now=Date.now
  Date.now=()=>input.review.at
  try{
    room.review=await runReview({room,claims:materialClaims(room),sources:input.review.records.sources.map((s:object)=>({...s,direct:true})),
      seats:[],signal:new AbortController().signal,current:()=>true,ask:async()=>{throw Error('No provider call')}})
    check()
  }finally{Date.now=now}
})
test('pottery example · open questions and the complete suggested check retain the advisor URL',()=>{
  const room=restore(saved(),[])
  const b=atlasBrief(room), p=b.plain!
  assert.equal(p.open[0],'Can we verify “Each reply names 3ac91e7 as the commit”?')
  assert.ok(p.open.every(q=>q.endsWith('?')))
  assert.ok(p.more.every(q=>q.endsWith('?') && !q.includes('git ls-remote')))
  assert.match(p.how!,/git ls-remote --tags https:\/\/github.com\/SOTAmachine\/orca-roundtable v0\.3\.6\*/)
  assert.ok(plainWords(p,b.footer)<=100)
})
test('pottery example · only exact version and status cells can restate the two direct reads',()=>{
  const input=saved()
  const text=input.messages[2].text
  for(const [from,to] of [['v0.3.6 |','v0.3.6 only |'],['Latest stable','Not latest stable'],
    ['Version comparison','Hypothetical comparison'],['| GitHub |','| Other GitHub |'],
    ['v0.3.6 |','~~v0.3.6~~ |'],['v0.3.6 |','[v0.3.6](https://example.org) |']]){
    const changed=saved()
    changed.messages[2].text=text.replace(from,to)
    const room=restore(changed,[])
    assert.ok(!room.review!.findings.some(f=>f.state==='confirmed'),to)
    assert.equal(atlasBrief(room).plain?.checked.length,2)
    assert.ok(executionPlan(room).problem)
  }
  const first=restore(input,[])
  const again=restore(structuredClone(first),[])
  assert.deepEqual(again.review!.findings.map(f=>[f.state,f.claim]),first.review!.findings.map(f=>[f.state,f.claim]))
  const stale=saved()
  stale.review.records.at++
  const invalid=restore(stale,[])
  assert.ok(!invalid.review!.findings.some(f=>f.state==='confirmed'))
  assert.ok(evidenceHold(invalid.review,invalid.messages)!.open.some(f=>f.claim===summary))
})
test('pottery example · blocks reject markup as evidence and keep complete links and command arguments',()=>{
  const lines=['Name | Result',':---|---:','Build | passes','Next | <b>passes</b>','Later | [link](https://example.org)']
  assert.equal(tableAt(lines)?.rows.length,3)
  assert.deepEqual(claimBlocks(lines.join('\n')).facts,['Result lists build as passes.'])
  assert.equal(tableAt(['A | B','---','x | y']),undefined)
  const target='https://example.org/path?part=1&n=2'
  assert.equal(sourceLines('GitHub, December 18, 2026 — '+target),'GitHub release, Dec 18, 2026 [link]('+target+')')
  for(const prefix of ['Run ','Next action: run ','Execute ','']){
    const line=prefix+'git ls-remote --tags '+target+' v1.2.3*'
    assert.ok(instruction(line))
    assert.ok(suggestedChecks(line)[0]?.includes(target))
  }
  assert.ok(!instruction('I installed Nexus.'))
  assert.ok(!instruction('The catalog lists 0.3.6.'))
})
