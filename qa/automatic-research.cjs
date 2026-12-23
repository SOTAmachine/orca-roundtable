// Isolated desktop integration. No app connection, provider, external page or real meeting.
const {chromium}=require('playwright')
const {readFileSync}=require('node:fs')
const {stripTypeScriptTypes}=require('node:module')
const assert=require('node:assert/strict')
const {registerResearch}=require('../src/researchWorker.ts')
const {readNexusComparison}=require('../src/nexusMetadata.ts')
const {parseOutput}=require('../src/providers.ts')
const {registerMeetingStore}=require('../src/meetingStore.ts')

async function check(){
  const browser=await chromium.launch({headless:true,executablePath:process.env.ROUNDTABLE_CHROMIUM||undefined})
  try{
    const page=await browser.newPage({viewport:{width:540,height:900}})
    page.setDefaultTimeout(5000)
    const errors=[],searches=[],reviews=[],calls=[],signals=[]
    page.on('pageerror',e=>errors.push(e.message))
    const people=['codex','claude']
    const bot={name:'Atlas',id:'atlas',agent:'codex'}
    const key='meeting-v1'
    const prior='Upgrade on Tuesday to preserve recovery time.'
    const records={
      [key]:{sessionId:'example',people,chairId:bot.id,autoChair:true,web:true,projectId:'p',format:'chat',
        messages:[{by:'you',text:'Earlier',at:10}],notes:'NEVER_SEARCH',research:{status:'searching',sources:[]}},
      ['archive-v1-1800000000000-'+'a'.repeat(32)]:{sessionId:'old',projectId:'p',chairId:bot.id,
        messages:[{by:'chair',chairName:'Atlas',summary:true,at:Date.now(),text:prior}]},
      'roundtable-library-v1':{projects:[{id:'p',name:'Example',context:'Upgrade goal BACKGROUND_MARKER'}]}
    }
    const handlers={}
    const api={storage:{get:async k=>structuredClone(records[k]),set:async(k,v)=>{records[k]=structuredClone(v)}},
      panels:{handle:(name,handler)=>handlers[name]=handler}}
    registerMeetingStore(api,async()=>{throw Error('Execution is out of scope')})
    let hold,trialMode
    const replies=[]
    const release='https://github.com/SOTAmachine/orca-roundtable/releases/tag/v1.2.3'
    const listing='https://raw.githubusercontent.com/stablyai/orca-community-plugins/main/orca-catalog.json'
    const reads=[],today=new Date().toISOString().slice(0,10)
    const github='https://api.github.com/repos/SOTAmachine/orca-roundtable/releases/latest'
    registerResearch(api,async (turn,signal)=>{
      searches.push(turn)
      signals.push(signal)
      if(hold) await hold.promise
      const urls=trialMode==='empty'?[]:[release,listing]
      const sources=urls.map(url=>({title:url===release?'Release':'Catalog',date:today,url,excerpt:'Nexus version 1.2.3.'}))
      const text=JSON.stringify({sources})
      const events=[{type:'item.completed',item:{type:'agent_message',text}}]
      if(trialMode!=='unconfirmed') events.unshift({type:'item.completed',item:{type:'web_search'}})
      return parseOutput('codex',events.map(row=>JSON.stringify(row)).join('\n'),true)
    },signal=>readNexusComparison(signal,async url=>{
      reads.push(url)
      if(trialMode==='offline' || (url===listing && trialMode==='partial')) return new Response('',{status:503})
      return Response.json(url===github?
        {tag_name:'v1.2.3',draft:false,prerelease:false,html_url:release,published_at:today+'T00:00:00Z'}:
        {plugins:[{id:'sotamachine.roundtable',releases:[{version:'1.2.3',publishedAt:today}]}]})
    }))
    await page.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.origin!=='http://fixture.test' || !/^\/[\w.-]+\.(ts|html|css)$/.test(url.pathname)) return route.abort()
      const data=readFileSync('src'+url.pathname,'utf8')
      const ts=url.pathname.endsWith('.ts')
      return route.fulfill({contentType:ts?'application/javascript':url.pathname.endsWith('.css')?'text/css':'text/html',
        body:ts?stripTypeScriptTypes(data):data})
    })
    await page.exposeFunction('read',api.storage.get)
    await page.exposeFunction('keys',()=>Object.keys(records))
    await page.exposeFunction('bridge',async(name,input)=>{
      calls.push(name)
      if(name.startsWith('room.execution')){errors.push(name);throw Error(name)}
      if(handlers[name]) return handlers[name](input,{panel:{id:'test',contributionId:'roundtable'},signal:new AbortController().signal})
      if(name==='room.roster') return {states:{codex:'ready',claude:'ready'},synced:true,deepSeekInOrca:false}
      if(name==='room.chairSetup') return {step:'linked',enabled:true,automatic:true,available:true,bot}
      if(name==='room.chairStatus') return {ready:true,message:'Idle'}
      if(name==='room.mobile') return {active:false}
      if(name==='room.phone') return {enabled:false,ready:false}
      if(name==='room.mobileActivity') return true
      if(name==='room.updates') return {installed:'0.1.8',nextCheck:Date.now()+60000,laterUntil:0}
      if(name==='room.reply'){
        replies.push(input)
        if(trialMode) return {searched:input.access==='web',text:'See '+(input.agent==='codex'?release:listing)+' https://example.org/'+input.agent}
        return {text:'Check the constraints with '+input.agent}
      }
      if(name==='room.chair'){reviews.push(input);return {name:'Atlas',text:'[[settled]] Recommendation - Proceed in stages.'}}
      errors.push(name)
      throw Error(name)
    })
    await page.addInitScript(()=>{
      window.orca={storage:{get:window.read,keys:window.keys},plugin:{request:window.bridge,on(){}}}
    })
    const ready=()=>page.waitForSelector('body:not([inert]):not(.busy) #topic:enabled')
    const draft='Should we upgrade the Nexus plugin for Orca to the latest release?'
    const submit=async(text)=>{await page.fill('#topic',text);await page.click('#send')}
    // A label saved by an older version starts nothing.
    records['meeting-v1'].state='research'
    await page.goto('http://fixture.test/panel.html')
    await ready()
    await page.fill('#topic',draft)
    await page.reload()
    await ready()
    assert.equal(searches.length,0)
    assert.equal(reviews.length,0)
    assert.ok(!calls.includes('room.reply'))
    await submit(draft)
    await ready()
    assert.equal(searches.length,1)
    assert.ok(!JSON.stringify(searches).includes('BACKGROUND_MARKER'))
    assert.ok(!JSON.stringify(searches).includes('NEVER_SEARCH'))
    assert.equal(records[key].research.status,'ready')
    assert.ok(reviews[0].research.sources.some(s=>s.excerpt===prior))
    assert.ok(reviews[0].research.sources.some(s=>s.url===listing))
    assert.equal(records[key].usage.find(row=>row.name.includes('Research')).requests,1)
    await page.reload()
    await ready()
    assert.equal(searches.length,1)
    await page.click('#recap')
    await ready()
    assert.equal(searches.length,1)
    const previousReviews=reviews.length
    hold=Promise.withResolvers()
    await submit(draft)
    await page.waitForFunction(async()=> (await window.read('meeting-v1')).research?.status==='searching')
    await page.click('#atlasCancel')
    await ready()
    assert.equal(signals[1].aborted,true,'Cancel must abort the worker provider signal')
    assert.equal(records[key].research.status,'cancelled')
    assert.ok(reviews.length>previousReviews)
    assert.ok(!reviews.at(-1).research)
    hold.resolve()
    hold=Promise.withResolvers()
    await submit(draft)
    await page.waitForFunction(async()=> (await window.read('meeting-v1')).research?.status==='searching')
    await page.click('#stop')
    await ready()
    assert.equal(signals[2].aborted,true,'Stop must abort the worker provider signal')
    assert.equal(records[key].research.status,'cancelled')
    await submit('Discuss lunch plans instead.')
    await ready()
    hold.resolve()
    await page.reload()
    await ready()
    assert.ok(!JSON.stringify(records[key].research??{}).includes(listing))
    assert.equal(searches.length,3)
    assert.equal(calls.filter(n=>n==='room.cancelResearch').length,2)
    // A private-looking word never stops the lookup. The query leaves it out.
    await submit('What is the latest official Zephyrite upgrade guidance? password=hunter2')
    await ready()
    assert.equal(searches.length,4)
    assert.match(searches[3].prompt,/Zephyrite/)
    assert.ok(!searches[3].prompt.includes('hunter2'))
    assert.doesNotMatch(await page.innerText('#atlasEvidenceNote'),/Web not checked/)
    const trial='Is next week a good time for the reading room to update Nexus, its discussion plugin for Orca, to its newest stable release? Weigh the official SOTAmachine/orca-roundtable GitHub release against the Orca community catalog, then say update or wait. Give dates for your sources and name the gaps. No action needed.'
    hold=undefined
    for(const mode of ['exact','variant','partial','offline','empty','unconfirmed','ordinary-private','private','chat']){
      trialMode=mode
      records[key]={sessionId:mode,people,chairId:bot.id,autoChair:true,web:mode!=='chat',format:'debate',messages:[]}
      await page.reload()
      await page.waitForSelector('#setup[open]')
      const before=searches.length,replyCount=replies.length,priorReads=reads.length
      const provider=['variant','empty','unconfirmed'].includes(mode)
      const direct=['exact','partial','offline','ordinary-private','private'].includes(mode)
      await page.fill('#question',provider?'Should we upgrade the Orca Meeting Plugin to its latest stable release?':
        // Neither a word such as private nor something that looks like a key stops the web.
        mode==='private'?trial+' Use token=HIDDEN12345.':mode==='ordinary-private'?trial+' Compare private and public plans.':trial)
      await page.click('#start')
      await ready()
      const research=records[key].research
      assert.equal(records[key].projectId,undefined)
      assert.equal(records[key].messages[0].dispatch.debate,true)
      assert.equal(searches.length-before,provider?1:0,mode+' '+research?.note)
      assert.deepEqual(reads.slice(priorReads),direct?[github,listing]:[])
      assert.equal(replies.length-replyCount,6,'Two openings, two challenges, two final positions')
      assert.ok(replies.slice(-2).every(t=>t.access==='chat' && t.prompt.includes('Final position round')))
      assert.equal(records[key].usage.some(row=>row.name.includes('Research')),provider)
      if(provider){
        assert.ok(!searches.at(-1).prompt.includes(trial))
        assert.match(searches.at(-1).prompt,/SOTAmachine\/orca-roundtable/)
      }
      assert.equal(research.status,['exact','variant','ordinary-private','private'].includes(mode)?'ready':mode==='partial'?'partial':'unavailable')
      assert.match(await page.innerText('#atlasEvidence'),/Automatic research/)
      if(research.sources.length) assert.match(await page.innerText('#atlasEvidence'),/unverified/)
      const reports=await page.innerText('#atlasAdvisorEvidence')
      assert.match(reports,/4 advisor links$/)
      // Only Chat only turns the web off.
      const withheld=mode==='chat'
      if(withheld){
        assert.doesNotMatch(reports,/ran web searches/)
        assert.ok(replies.slice(replyCount).every(turn=>turn.access==='chat'))
        assert.match(await page.innerText('#atlasEvidenceNote'),/Chat only/)
      }else assert.match(reports,/2 advisors ran web searches/)
      if(mode==='private') assert.ok(replies.slice(replyCount).every(turn=>turn.prompt.includes('Use token=HIDDEN12345.')))
      if(mode==='partial') assert.match(await page.innerText('#atlasEvidenceNote'),/Catalog listing unconfirmed/)
      if(mode==='exact'){
        assert.equal(research.sources.length,2)
        assert.match(await page.innerText('#atlasEvidenceText'),/direct metadata/)
        assert.ok(reviews.at(-1).research.sources.every(row=>row.title.includes('direct read')))
      }
      if(mode==='offline') assert.match(await page.innerText('#atlasEvidenceNote'),/Official sources unavailable/)
      if(mode==='empty'){
        assert.match(await page.innerText('#atlasEvidenceNote'),/Search reported.*No citations returned/)
        assert.match(await page.innerText('#atlasEvidenceText'),/No usable citations/)
      }
      if(mode==='unconfirmed') assert.match(await page.innerText('#atlasEvidenceNote'),/Search unconfirmed/)
      assert.deepEqual(reviews.at(-1).advisorEvidence,{searches:withheld?0:2,links:4})
      assert.equal(reviews.at(-1).research.status,research.status)
    }
    assert.deepEqual(errors,[])
    console.log('PASS · desktop save, draft, label, reload, Atlas, usage, summary, Cancel research, Stop, replacement, no execution, Nexus trial, public alias, partial, empty, unconfirmed, private and Chat only')
  }finally{await browser.close()}
}
check().catch(error=>{console.error(error);process.exitCode=1})
