// The status chip, Archive and the Advisors panel, on the real desktop panel, meeting store and phone page.
// Synthetic meeting and providers. Pictures go to a temporary folder.
const {chromium}=require('playwright')
const {readFileSync,mkdirSync}=require('node:fs')
const {stripTypeScriptTypes}=require('node:module')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const assert=require('node:assert/strict')
const {registerMeetingStore}=require('../src/meetingStore.ts')
const {mobileController}=require('../src/mobile.ts')
const {advisorsName}=require('../src/protocol.ts')

const out=process.env.STATUS_PREVIEW_DIR || join(tmpdir(),'nexus-status-previews')
mkdirSync(out,{recursive:true})
const widths=[320,700,1100]
const key='meeting-v1',at=Date.now()-600000,panel={id:'test',contributionId:'roundtable'}
const bot={id:'22222222-2222-4222-8222-222222222222',name:'Atlas'}
const ask={by:'you',text:'Which day suits the book swap?',at,dispatch:{debate:false,people:['codex','claude'],access:'chat'}}
const views=[{by:'codex',text:'Saturday suits families.',at:at+1},{by:'claude',text:'Sunday is quieter, but the library closes early.',at:at+2}]
const chair={by:'chair',chairName:'Atlas',at:at+3}
const upgrade={by:'you',text:'Compare the latest Nexus GitHub release with the Orca community catalog listing. Should we upgrade?',at,dispatch:{debate:true,people:['codex','claude'],access:'web'}}
const base={sessionId:'status',people:['codex','claude'],chairId:bot.id,autoChair:true,web:false,format:'chat',notes:'',pins:[]}
const meetings={
  discussing:{...base,messages:[ask,...views]},
  question:{...base,messages:[ask,...views,{...chair,outcome:'waiting',text:'Which budget applies to you?'}]},
  plan:{...base,messages:[ask,...views,{...chair,outcome:'decided',summary:true,text:'Recommendation — Choose Saturday.\nNext action — Reserve the room.'}]},
  done:{...base,messages:[ask,...views,{...chair,outcome:'decided',summary:true,text:'Recommendation — Saturday, because more families can come.\nNext action — Reserve the room.'}]},
  checking:{...base,web:true,messages:[upgrade,...views.map(m=>({...m,text:'Upgrade after a backup.'})),
    {...chair,outcome:'decided',summary:true,text:'Recommendation — Upgrade after a backup.\nNext action — Take the backup.'}],
    factCheck:{topic:0,at,reason:'unavailable'}}
}

async function run(){
  const browser=await chromium.launch({headless:true,executablePath:process.env.ROUNDTABLE_CHROMIUM||undefined})
  const desktop=await browser.newPage({viewport:{width:700,height:820}}),phone=await browser.newPage({viewport:{width:320,height:720},hasTouch:true})
  const errors=[],handlers={},listeners=[],records={}
  let gate
  for(const page of [desktop,phone]){page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(e.stack.split('\n').slice(0,4).join(' ')))}
  const storage={get:async k=>structuredClone(records[k]),delete:async k=>{delete records[k]},
    set:async(k,v)=>{records[k]=structuredClone(v);listeners.forEach(f=>f({key:k}))},onDidChange:f=>{listeners.push(f);return {dispose(){}}}}
  const orca={storage,panels:{handle:(name,f)=>handlers[name]=f,
    post:(name,data)=>void desktop.evaluate(([n,p])=>window.events[n]?.(p),[name,data]).catch(()=>{})}}
  // The chat list comes from the Send fixture. Nothing is sent here.
  registerMeetingStore(orca,require('./execution.cjs')().cli)
  const close=mobileController(orca,async args=>{
    if(args[1]==='show') return {tab:{worktreeId:'test'}}
    await phone.goto(args[args.indexOf('--url')+1])
    return {browserPageId:'page'}
  },async()=>({states:{codex:'ready',claude:'ready'},synced:true}))
  const word=()=>desktop.textContent('#meetingStatus')
  const both=async text=>{
    await desktop.waitForFunction(t=>document.querySelector('#meetingStatus').textContent===t,text)
    await phone.waitForFunction(t=>{const e=document.querySelector('#outcome');return e.textContent===t && e.dataset.status===t},text)
  }
  const fits=(page,name)=>page.evaluate(()=>[...document.querySelectorAll('header,header>*,.mast>*,nav>*,#status>*,aside:not([hidden])')].filter(n=>{
    const r=n.getBoundingClientRect()
    return r.width && (r.left<-.5 || r.right>innerWidth+.5)
  }).map(n=>n.id||n.className||n.tagName)).then(bad=>assert.deepEqual(bad,[],name))
  async function shots(name,pages=[['desktop',desktop],['phone',phone]]){
    for(const [kind,page] of pages) for(const width of widths){
      await page.setViewportSize({width,height:kind==='phone'?720:820})
      await page.waitForTimeout(80)
      await fits(page,kind+' '+name+' at '+width)
      await page.screenshot({path:join(out,kind+'-'+name+'-'+width+'.png')})
    }
    await desktop.setViewportSize({width:700,height:820})
  }
  const ready=()=>desktop.waitForSelector('body:not([inert]) #messages article',{state:'attached'})
  async function open(name,manage=true){
    records[key]={...structuredClone(meetings[name]),revision:name}
    await desktop.goto('http://fixture.test/panel.html')
    await ready()
    await desktop.click('#phone')
    if(manage) await desktop.check('#mobileReply')
    await desktop.click('#mobileToggle:enabled')
    await phone.waitForFunction(()=>document.querySelector('#outcome')?.textContent)
    await desktop.click('#hideMobile')
  }
  async function stop(){
    await desktop.click('#phone')
    await desktop.click('#mobileToggle:has-text("Stop sharing")')
    await desktop.waitForSelector('#mobileBar',{state:'hidden'})
  }
  try{
    await phone.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
    await desktop.route('**/*',r=>{
      const url=new URL(r.request().url())
      if(url.origin!=='http://fixture.test' || !/^\/[\w.-]+\.(ts|html|css)$/.test(url.pathname)) return r.abort()
      const code=readFileSync('src'+url.pathname,'utf8'),ts=url.pathname.endsWith('.ts')
      return r.fulfill({contentType:ts?'application/javascript':url.pathname.endsWith('.css')?'text/css':'text/html',body:ts?stripTypeScriptTypes(code):code})
    })
    await desktop.exposeFunction('read',storage.get)
    await desktop.exposeFunction('store',storage.set)
    await desktop.exposeFunction('keys',()=>Object.keys(records))
    await desktop.exposeFunction('bridge',async(name,input)=>{
      // These two are the slow work a meeting waits for. The check decides when they answer.
      if(name==='room.reply' || name==='room.checkFacts'){await gate.promise;return name==='room.reply'?{text:'Saturday.'}:{official:true}}
      if(handlers[name]) return handlers[name](input,{panel,signal:new AbortController().signal})
      if(name==='room.roster') return {states:{codex:'ready',claude:'ready'},synced:true,deepSeekInOrca:false}
      if(name==='room.chair') return {name:'Atlas',text:'[[pass]]'}
      if(name==='room.chairSetup') return {step:'linked',enabled:true,automatic:true,available:true,bot}
      if(name==='room.chairStatus') return {ready:true,message:'Idle'}
      if(name==='room.phone') return {enabled:false,ready:false}
      if(name==='room.updates') return {installed:'0.1.9',nextCheck:Date.now()+60000,laterUntil:0}
      return {}
    })
    await desktop.addInitScript(()=>{
      window.events={}
      window.orca={files:{},storage:{get:window.read,set:window.store,keys:window.keys},plugin:{request:(name,input)=>window.bridge(name,input),on:(name,f)=>{window.events[name]=f}}}
      window.said=[]
      addEventListener('DOMContentLoaded',()=>new MutationObserver(()=>window.said.push(document.querySelector('#meetingStatus').textContent))
        .observe(document.querySelector('#meetingStatus'),{childList:true}))
    })

    // Discussing, open and with an advisor replying. The phone is view-only, so it has the word and no controls.
    gate=Promise.withResolvers()
    await open('discussing',false)
    await both('Discussing')
    await stop()
    await open('discussing')
    await desktop.fill('#topic','@Codex which day?')
    await desktop.click('#send')
    await desktop.waitForSelector('#stop:visible')
    await both('Discussing')
    await phone.waitForSelector('#toggleRun:has-text("Pause")')
    await shots('discussing')
    gate.resolve()
    await desktop.waitForSelector('#stop',{state:'hidden'})
    await stop()

    // Checking facts while a check runs, then back to the answer. The phone follows without a reload.
    await open('checking')
    await both('Done')
    gate=Promise.withResolvers()
    await desktop.evaluate(()=>{window.said.length=0})
    await desktop.click('#atlasStatusMore summary')
    await desktop.click('#retryFacts')
    await both('Checking facts')
    await phone.waitForSelector('#toggleRun:has-text("Pause")')
    await shots('checking')
    gate.resolve()
    await both('Done')
    // Each change is announced once. Redrawing the header repeats nothing.
    assert.deepEqual(await desktop.evaluate(()=>window.said),['Checking facts','Done'])
    await stop()

    await open('question')
    await both('Needs you')
    assert.match(await desktop.textContent('#meetingHint'),/Which budget applies to you\?/)
    await shots('needs-you')
    await stop()
    await open('plan')
    // A plan that could be sent is a finished answer. Only a started send waits for approval.
    await both('Done')
    await desktop.click('#planTab')
    await desktop.click('#planExecute')
    await both('Needs you')
    await shots('approval')
    await desktop.click('#cancelExecution')
    await both('Done')
    await desktop.click('#planExecute')
    await both('Needs you')
    await desktop.click('#readyOnly:visible')
    await both('Done')
    assert.equal(records[key].state,'ready')
    await stop()

    await open('done')
    await both('Done')
    await shots('done')
    // Archive is one click beside Meeting history. It ends phone replies, and Reopen brings the chat back.
    await desktop.click('#archive')
    await desktop.waitForSelector('#archive[aria-label="Reopen meeting"]:enabled')
    assert.equal(records[key].state,'archived')
    assert.equal(Object.keys(records).filter(k=>k.startsWith('archive-v1-')).length,1)
    assert.equal(await word(),'Done')
    await phone.waitForFunction(()=>document.querySelector('#outcome').textContent==='Done' && document.querySelector('#actions').hidden)
    await shots('archived')
    for(const width of widths){
      await desktop.setViewportSize({width,height:820})
      assert.ok(await desktop.isVisible('#archiveLabel:text("Reopen")'),'Reopen is written out at '+width)
    }
    await desktop.click('#archive')
    await desktop.waitForSelector('#topic:enabled')
    await stop()
    await shots('archive',[['desktop',desktop]])

    // The Advisors panel: button, tooltip, accessible name and title. Atlas is the Chair there.
    assert.equal(await desktop.innerText('#peopleTab'),advisorsName)
    assert.equal(await desktop.getAttribute('#peopleTab','aria-label'),advisorsName+' and models')
    await desktop.click('#peopleTab')
    assert.equal(await desktop.innerText('#sideTitle'),advisorsName)
    assert.equal(await desktop.innerText('#chairTitle'),'Chair · Atlas')
    assert.doesNotMatch(await desktop.innerText('body'),/\bPeople\b/)
    await shots('advisors',[['desktop',desktop]])
    assert.deepEqual(errors,[])
    console.log('PASS four statuses live on desktop and phone, announced once each, approval, Archive, Reopen and the Advisors panel at '+widths.join(', ')+' px')
    console.log('Pictures: '+out)
  }finally{close();await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
