import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {documentRead,blocksOf} from './document.ts'
import {citations,checkPages,locate,backed,mayRead,savedPages} from './pageProof.ts'
import {restore,makePrompt} from './meeting.ts'
import {atlasBrief} from './atlasView.ts'
import {sendPlan} from './execution.ts'
import {mobileView} from './mobile.ts'
import {scenario,examples,site,context} from '../qa/passages.ts'
import type {Agent} from './protocol.ts'

const people:Agent[]=['codex','claude']
const url='https://primary.example.org/guide'
const statement='The Iris plan costs $12 per month.'
function setup(claim=statement,passage=statement){
  return restore({people,web:true,messages:[
    {by:'you',at:1,text:'Compare prices.',dispatch:{people,debate:true,access:'web'}},
    {by:'codex',at:2,text:'Source: '+url+' | '+claim+' | '+passage}
  ]},people)
}
test('page structure · intact context, table headings and list boundaries',()=>{
  const html='<main><h1>Products</h1><p>'+context+'</p><h2>Options</h2><ul><li>'+statement+'</li></ul><table><tr><th>Name</th><th>Price</th></tr><tr><td>Iris</td><td>$12</td></tr></table></main>'
  const blocks=documentRead(url,html)!.blocks
  assert.equal(blocks.find(b=>b.kind==='list')?.heading,'Products / Options')
  assert.equal(blocks.at(-1)?.text,'Iris | $12')
  assert.equal(blocks.at(-1)?.heading,'Products / Options / Name | Price')
  const c=citations(setup())[0]
  const passage=locate(documentRead(url,site(statement)),c)!
  assert.equal(passage.before,context)
  assert.equal(passage.heading,'Public information')
  assert.equal(passage.url,url)
  assert.ok(passage.readAt)
  assert.equal(documentRead(url,'<p>Loading...</p>'),null)
  assert.equal(documentRead(url,'<main><p>'+context+'</main>')?.blocks[0].text,context)
  assert.ok(makePrompt('codex',setup().messages,false,false,people,'web').includes('complete verbatim'))
})
test('page structure · excluded, quoted and misleading passages cannot become evidence',()=>{
  const c=citations(setup())[0]
  for(const wrapper of ['script','style','template','del','s','strike','div hidden','div aria-hidden="true"','div style="Display : NONE !important"','span style="visibility:hidden"','q','blockquote']){
    const name=wrapper.split(' ')[0]
    const html='<p>'+context+'</p><'+wrapper+'>'+statement+'</'+name+'>'
    assert.equal(locate(documentRead(url,html),c),null,wrapper)
    const matched=blocksOf(html).find(b=>b.text===statement)
    if(name==='q' || name==='blockquote')assert.equal(matched?.quoted,true)
    else assert.equal(matched,undefined,wrapper)
  }
  assert.equal(locate(documentRead(url,'<p>'+context+'</p><p>'+statement+'</p><p>'+statement+'</p>'),c)?.passage,statement)
  for(const html of [
    '<p>The Iris plan <del>never </del>costs $12 per month.</p>','<p><span hidden>wrong</span>'+statement+'</p>']){
    assert.equal(locate(documentRead(url,'<p>'+context+'</p>'+html),c),null,html)
  }
})
test('page review · a figure the page does not print never becomes a fact, and the page’s own sentence can',async()=>{
  for(const changed of ['The Iris plan costs $13 per month.','The Iris plan costs fifteen dollars per month.']){
    const room=setup(statement,changed)
    let reviews=0
    const check=await checkPages(room,people,new AbortController().signal,async c=>locate(documentRead(url,site(changed)),c),
      async turn=>{reviews++;assert.equal(turn.agent,'claude');assert.equal(turn.access,'chat');return {text:'[{"id":1,"verdict":"supports","caveat":false}]'}},()=>true,{left:()=>5-reviews})
    assert.equal(check.rows.length,1)
    assert.equal(backed(check.rows[0]),false)
    room.factCheck={topic:0,at:1,pages:check}
    assert.deepEqual(atlasBrief(room).plain?.checked.map(f=>f.text),['primary.example.org says “'+changed+'”'])
    assert.ok(atlasBrief(room).audit?.some(r=>r.text===statement))
  }
})
test('page review · no self-review, untrusted verdict, stale reference, private URL or unavailable page',async()=>{
  const room=setup(),signal=new AbortController().signal
  const doc=documentRead(url,site(statement))
  const lookup=async(c:ReturnType<typeof citations>[number])=>locate(doc,c)
  const no=async():Promise<never>=>{throw Error('Unexpected external action')}
  assert.equal((await checkPages(room,['codex'],signal,lookup,no)).batch,false)
  assert.equal((await checkPages(room,people,signal,async()=>null,no)).batch,false)
  for(const text of ['bad','[]','[{"id":1,"verdict":"contradicts"}]','[{"id":1,"verdict":"does not say"}]','[{"id":1,"verdict":"supports","caveat":false},{"id":1,"verdict":"supports","caveat":false}]']){
    const check=await checkPages(room,people,signal,lookup,async()=>({text}))
    assert.equal(check.rows.some(backed),false,text)
  }
  const ok=await checkPages(room,people,signal,lookup,async()=>({text:'[{"id":1,"verdict":"supports","caveat":false}]'}))
  assert.equal(savedPages(room,ok)?.rows.length,1)
  room.messages[1].text+=' extra'
  assert.equal(savedPages(room,ok)?.rows.length,0)
  room.messages[1].text='Source: '+url+'?token=Example | '+statement
  assert.deepEqual(citations(room),[])
  // Only the host turns page reads off. Private-looking words do not, and a meeting saved with the older stop still opens.
  room.messages[0].text+=' My password is: ExampleValue'
  assert.equal(mayRead(room),undefined)
  assert.equal(savedPages(room,{attempts:0,found:0,batch:false,rows:[],stop:'private'})?.stop,'private')
  room.messages.push({by:'you',at:3,note:'used',text:'Do not use the web.'})
  assert.equal(mayRead(room),'offline')
  assert.equal((await checkPages(room,people,signal,no,no)).stop,'offline')
})
test('general topics · real Adaptive dispatch, one independent batch, restore, Send holds, offline and conflict',async()=>{
  for(const example of examples){
    const {room,run,calls,chairs,reads}=await scenario(example)
    assert.equal(run?.requests.used,calls.length+chairs)
    assert.equal(run?.requests.ceiling,16)
    assert.ok(run.requests.used<=run.requests.ceiling)
    const review=calls.filter(t=>t.prompt.startsWith('Independent passage review.'))
    assert.equal(review.length,Number(!!example.claims.length))
    assert.ok(review.every(t=>t.access==='chat' && t.agent==='claude' && !t.prompt.includes(example.question)))
    assert.equal(reads.length,example.claims.length)
    for(const copy of [room,restore(structuredClone(room),people)]){
      const b=atlasBrief(copy)
      assert.deepEqual(mobileView(copy).atlas.plain,b.plain)
      assert.equal(b.plain?.checked.length,example.claims.length)
      assert.equal(b.pageLinks?.length,example.claims.length)
      assert.ok(!b.audit?.some(row=>example.claims.includes(row.text)))
      if(example.id==='conflict')assert.match(sendPlan(copy).problem??'',/sources disagree/)
      else assert.ok(sendPlan(copy).draft,example.id+' '+sendPlan(copy).problem)
      if(example.id==='conflict')assert.match(b.text,/disagree/)
      if(example.id==='price')assert.match(b.text,/choose Iris/)
      if(example.id==='taste')assert.match(b.text,/Blue/)
      assert.doesNotMatch(JSON.stringify([b.plain,b.sections]),/not fully checked|not checked yet|some claims could not be checked/i)
    }
    room.messages.push({by:'chair',chairName:'Atlas',summary:true,text:'Recommendation — The moon is made of cheese.'})
    assert.doesNotMatch(JSON.stringify(atlasBrief(room).plain),/cheese/)
    assert.equal(sendPlan(room).draft,'')
  }
  const {room,reads}=await scenario(examples[0],true)
  const b=atlasBrief(room)
  assert.equal(reads.length,0)
  // With web search off the advisors' answer is still written up, with nothing under Checked.
  assert.match(b.text,/choose Iris/)
  assert.deepEqual(b.plain?.checked,[])
  assert.doesNotMatch(JSON.stringify([b.plain,b.note]),/confirm|unverified/i)
})
test('finished UI · old fallback labels are absent from shipped renderers',()=>{
  for(const path of ['adaptive.ts','atlasView.ts','atlasPanel.ts','evidenceReview.ts','mobile.html','panel.html','pageProof.ts','releaseCheck.ts'])
    assert.doesNotMatch(readFileSync(new URL(path,import.meta.url),'utf8'),/not fully checked|not checked yet|some claims could not be checked/i,path)
})

test('page review · one batch per independent reviewer, excess citations remain visible, aborted reads never dispatch',async()=>{
  const room=setup()
  room.messages[1].text=Array.from({length:7},(_,i)=>'Source: '+url+'/'+i+' | Item '+i+' costs $12 per month.').join('\n')
  room.messages.push({by:'claude',text:'Source: '+url+'/other | The Lark plan costs $15 per month.'})
  let reviews=0
  const signal=new AbortController()
  const lookup=async(c:ReturnType<typeof citations>[number])=>locate(documentRead(c.url,site(c.passage)),c)
  const pages=await checkPages(room,people,signal.signal,lookup,async turn=>{
    reviews++
    const count=JSON.parse(turn.prompt.split('\n').at(-1)!).length
    return {text:JSON.stringify(Array.from({length:count},(_,i)=>({id:i+1,verdict:'supports',caveat:false})))}
  })
  const batches=reviews
  assert.ok(batches<=2)
  assert.equal(pages.attempts,6)
  room.factCheck={topic:0,at:1,pages}
  const b=atlasBrief(room)
  // Six reads for eight citations. The two unread claims stay listed, and never under Checked.
  const unread=['The Lark plan costs $15 per month.',...Array.from({length:7},(_,i)=>'Item '+i+' costs $12 per month.')].filter(text=>!pages.rows.some(r=>r.claim===text))
  assert.equal(unread.length,2)
  for(const text of unread){
    assert.ok(b.audit?.some(r=>r.text===text))
    assert.ok(!JSON.stringify(b.plain).includes(text))
  }
  assert.equal(sendPlan(room).draft,'')
  const aborted=await checkPages(room,people,signal.signal,async c=>{signal.abort();return lookup(c)},async()=>{reviews++;return {text:'[]'}})
  assert.equal(reviews,batches)
  assert.equal(aborted.stop,'stopped')
})
