// Real desktop panel and loopback phone tab. All Orca, AI, speech and web responses are fixtures.
const { stripTypeScriptTypes } = require('node:module'), { readFileSync } = require('node:fs')
const assert = require('node:assert/strict'), { randomUUID } = require('node:crypto')
const { mobileController } = require('../src/mobile.ts')
const { consultChair } = require('../src/chair.ts')
const { chromium } = require('playwright')

async function run(recoveryOnly=false) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.ROUNDTABLE_CHROMIUM || undefined })
  const desktop = await browser.newPage({ viewport: { width: 465, height: 820 }, colorScheme: 'dark' })
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' })
  for (const p of [desktop, phone]) {
    p.setDefaultTimeout(9000)
    p.on('pageerror', e => errors.push(e.message))
  }
  const outs = [], speech = [], errors = [], released = []
  let dictation
  let pasteReads=0, pasteText='inside'
  const menuItem=name=>desktop.locator('#editMenu').getByRole('menuitem',{name,exact:true})
  const copied=()=>desktop.evaluate(()=>window.copied)
  // A current chair answer opens with the discussion closed behind its toggle. The whole history
  // stays in the page, and the toggle is the way to it.
  let closedBriefs=0
  const discuss=async(page=desktop)=>{
    await page.waitForSelector('body:not([inert]) #messages article',{state:'attached'})
    if(await page.isVisible('#atlasTalk[aria-expanded=false]')){
      assert.equal(await page.isHidden('#scroll'),true)
      assert.equal(await page.isVisible('#atlasAnswer'),true)
      assert.match(await page.innerText('#atlasTalk'),/^Show discussion · \d+ messages?$/)
      await page.click('#atlasTalk')
      assert.equal(await page.getAttribute('#atlasTalk','aria-expanded'),'true')
      closedBriefs++
    }
    await page.waitForSelector('#messages article')
  }
  // New meeting opens on the question alone. Advanced options start closed and open from their summary.
  let closedOptions=0
  const options=async()=>{
    await desktop.waitForSelector('#setup[open] #meetingOptions')
    if(await desktop.evaluate(()=>document.getElementById('meetingOptions').open)) return
    for(const id of ['#invite','#newFormat','#newFocus','#newAccess','#presets']) assert.equal(await desktop.isVisible(id),false,id)
    assert.match(await desktop.innerText('#optionsSummary'),/^\d+ advisors? · .+ · (Chat only|Web search|Full tools)$/)
    await desktop.click('#meetingOptions > summary')
    for(const id of ['#newFormat','#newFocus','#newAccess']) assert.equal(await desktop.isVisible(id),true,id)
    closedOptions++
  }
  async function startMic(id){
    dictation=Promise.withResolvers()
    const called=Promise.withResolvers()
    dictation.onListen=called.resolve
    await desktop.click(id)
    await desktop.waitForSelector(id+'[aria-pressed=true]',{state:'attached'})
    await Promise.race([called.promise,require('node:timers/promises').setTimeout(3000,null,{ref:false}).then(()=>{throw Error('Mic did not start')})])
    return dictation.resolve
  }
  const records = { 'meeting-v1': { messages: [{ by: 'you', text: 'Earlier', at: 6 }], people: ['codex', 'claude'], web: false, format: 'debate' } }
  const roster = { states: { codex: 'ready', claude: 'ready' }, synced: true, deepSeekInOrca: false }
  const bot = { name: 'Atlas', id: randomUUID(), agent: 'codex', paused: false, chats: { home: true } }
  const session = randomUUID(), chat = { kind: 'chat', orcaSessionId: session }
  const tasks = [], turns = [], entries = [], handlers = {}, storageListeners = []
  let receipt,card=false,botDeleted=false
  const cli = async (args) => {
    switch (args[1]) {
      case 'list': return { bots: botDeleted?[]:[bot] }
      case 'chats': return { bot: bot.name, chats: [{ id: session, home: true, homeOf: 'owner', closed: false }] }
      case 'read': return { ...chat, state: entries.at(-1)?.kind === 'error' ? undefined : 'done', entries: entries.slice(-Number(args.at(-1))) }
      case 'show': return { ...chat, places: [{ ...chat, hostId: 'local', agent: 'codex', state: 'done' }] }
      case 'send':
        // This fixture's Atlas cannot write the final card. The advisors' lines are used instead.
        card=args[3].includes('Write the final answer as Atlas.')
        if(!card)tasks.push(args[3])
        receipt = { requestId: randomUUID(), orcaSessionId: session }
        entries.push({ kind: 'message', role: 'user', text: args[3] })
        return { status: 'accepted', receipt }
      case 'wait': {
        const fail = card || tasks.length % 2 === 1
        entries.push(fail ? { kind: 'error', text: 'Another Codex window, terminal or chat has this conversation open. hidden diagnostic' } : { kind: 'message', role: 'assistant', text: '[[settled]] Recommendation - Library\nNext step - Reserve the room.' })
        return { ...receipt, status: 'done', outcome: fail ? 'failed' : 'success', turn: 'own' }
      }
      default: throw Error('Unexpected CLI')
    }
  }
  let holdChairSave,chairOverride,loseAck=false,failReplySave=false,rosterFailure=false
  let saves=0,archiveReads=0,heldView
  let delayedWrite,rosterGate,pollGate,passChallenges=false,holdChallenge=false,waitPending=false
  const storage = {
    get: async key => {if(key.startsWith('archive-v1-')) archiveReads++;return structuredClone(records[key])},
    delete:async key=>{assert(key.startsWith('archive-v1-'));delete records[key]},
    set: async (key,value) => {
      if(holdChairSave && key==='meeting-v1' && value.messages.at(-1)?.by==='chair'){
        const gate=holdChairSave
        holdChairSave=undefined
        gate.started.resolve()
        await gate.release.promise
      }
      if(key==='meeting-v1'){
        if(delayedWrite && value.revision===delayedWrite.id){
          delayedWrite.started.resolve()
          await delayedWrite.release.promise
        }
        saves++
        if(failReplySave && value.messages.at(-1)?.by!=='you') throw Error('Disk full')
      }
      records[key] = structuredClone(value)
      storageListeners.forEach(f=>f({key}))
      if(loseAck && key==='meeting-v1'){loseAck=false;throw Error('Acknowledgement lost')}
    },
    onDidChange: f => {storageListeners.push(f); return {dispose(){}}}
  }
  const orca = {storage, panels:{
    handle: (name,handler) => handlers[name]=handler,
    post: (name,payload) => {
      desktop.evaluate(([n,p])=>window.events[n]?.(p),[name,payload]).catch(error=>{
        if(!desktop.isClosed()) errors.push(error.message)
      })
    }
  }}
  let testingExecution=false
  const execution=require('./execution.cjs')()
  require('../src/meetingStore.ts').registerMeetingStore(orca,execution.cli)
  const notesUrls=[]
  let listings=0, checks=0
  const installed=JSON.parse(readFileSync('orca-plugin.json','utf8')).version
  require('../src/updates.ts').registerUpdates(orca,async()=>{
    checks++
    return {plugins:[{id:'sotamachine.roundtable',releases:[{version:'0.1.10'}]}]}
  },Date.now,async()=>{listings++;return true})
  const close = mobileController(orca, async (args) => {
    if (args[0]==='bot') return cli(args)
    if (args[1] === 'show')
      return { tab: { worktreeId: 'test' } }
    assert.equal(args[1], 'create')
    await phone.goto(args[args.indexOf('--url') + 1])
    return { browserPageId: 'page' }
  }, async () => roster)
  try {
    // Only the actual loopback viewer and the local panel fixture may load.
    await phone.route('**/*', r=>new URL(r.request().url()).hostname==='127.0.0.1' ? r.continue() : r.abort())
    await desktop.route('**/*', r => {
      if(new URL(r.request().url()).origin!=='http://rt.test') return r.abort()
      const file = 'src/' + new URL(r.request().url()).pathname.slice(1)
      if (!/\.(ts|html|css)$/.test(file))
        return r.abort()
      const code = readFileSync(file, 'utf8')
      return r.fulfill({ contentType: file.endsWith('ts') ? 'application/javascript' : file.endsWith('css') ? 'text/css' : 'text/html', body: file.endsWith('ts') ? stripTypeScriptTypes(code) : code })
    })
    await desktop.exposeFunction('filesTest', async (v) => { outs.push(v); })
    await desktop.exposeFunction('loadTest', storage.get)
    await desktop.exposeFunction('notesTest',url=>{notesUrls.push(url);return {opened:true}})
    await desktop.exposeFunction('keysTest', () => Object.keys(records))
    await desktop.exposeFunction('saveTest', storage.set)
    await desktop.exposeFunction('requestTest', async (n, i) => {
      if(testingExecution && n==='room.updates') return {installed,nextCheck:Date.now()+60000,laterUntil:0}
      if(n==='room.commit' && delayedWrite){
        if(!delayedWrite.id){
          delayedWrite.id=i.writeId
          delayedWrite.done=handlers[n](i,{panel:{contributionId:'roundtable'},signal:new AbortController().signal})
          await delayedWrite.started.promise
          throw Error('Panel timeout before write completed')
        }
        delayedWrite.retry=i.writeId
        if(delayedWrite.second && !delayedWrite.queued){
          delayedWrite.queued=handlers[n](i,{panel:{contributionId:'roundtable'},signal:new AbortController().signal})
          delayedWrite.second.resolve(i.writeId)
          throw Error('Second panel timeout while queued')
        }
      }
      if(n==='room.roster' && rosterGate) await rosterGate.promise
      if(n==='room.chairSetup' && i.action==='check' && pollGate) await pollGate.promise
      if(n==='room.pasteText'){pasteReads++;return {text:pasteText}}
      if (handlers[n])
        return handlers[n](i, { panel: { id: 'test', contributionId: 'roundtable' }, signal: new AbortController().signal })
      if(n==='room.roster' && rosterFailure) throw Error('Timed out')
      if (n === 'room.roster')
        return roster
      if (n === 'room.chairStatus')
        return { ready: true, message: 'Ready and idle.' }
      if (n === 'room.chairSetup')
        return chairOverride ?? { step: 'linked', enabled: true, automatic: true, available: true, bot }
      if (n === 'room.page')
        return { url: i.url, text: 'PUBLIC_EXCERPT', capture: 'test-capture' }
      if (n === 'room.release') {
        released.push(i.capture)
        return {}
      }
      if (n === 'room.speech') {
        speech.push(i)
        if(i.action==='finish'){
          assert.equal(i.id,dictation.id)
          return {}
        }
        if(i.action!=='listen') return {}
        dictation.id=i.id
        dictation.onListen()
        return dictation.promise
      }
      if (n === 'room.reply') {
        turns.push(i)
        if(holdChallenge && i.agent==='gemini' && i.prompt.includes('Anonymous peer review')) return holdChallenge.promise
        if(passChallenges && i.prompt.includes('Anonymous peer review')) return {text:'[[pass]].'}
        if(heldView && i.agent==='gemini') return heldView.promise
        return { text: 'The library.', meter: i.agent==='claude'?{usd:0.0125,tokens:25}:{tokens:10} }
      }
      if (n === 'room.chair')
        return consultChair(i, new AbortController().signal, args=>waitPending && args[1]==='wait' ? Promise.resolve({status:'timed_out'}) : cli(args))
      errors.push(n)
      throw Error(n)
    })
    await desktop.addInitScript(() => {
      // Keep the OS clipboard untouched. Exercise real selections, input events and undo.
      const exec=document.execCommand.bind(document)
      document.execCommand=(command,...args)=>{
        if(command!=='copy') return exec(command,...args)
        const clipboardData=new DataTransfer()
        const event=new ClipboardEvent('copy',{clipboardData,cancelable:true,bubbles:true})
        document.dispatchEvent(event)
        window.copied=clipboardData.getData('text/plain')
        return event.defaultPrevented
      }
      Object.defineProperty(navigator,'clipboard',{value:undefined})
      window.events={}
      window.orca={
        shell:{openExternal:window.notesTest},
        files:{saveAs:window.filesTest},
        storage:{get:window.loadTest,set:window.saveTest,keys:window.keysTest},
        plugin:{
          request(name,input){
            if(input && Object.values(input).includes(undefined)) throw Error('Non-JSON payload '+name)
            return window.requestTest(name,input)
          },
          on(name,fn){window.events[name]=fn}
        }
      }
    })
    await desktop.goto('http://rt.test/panel.html')
    if(recoveryOnly){
      await discuss(desktop)
      const reset=async room=>{
        records['meeting-v1']=structuredClone(room)
        await desktop.reload()
        await discuss(desktop)
      }
      const pair=async()=>{
        await desktop.click('#phone')
        await desktop.check('#mobileReply')
        await desktop.click('#mobileToggle')
        await phone.waitForSelector('#finish:enabled')
        await desktop.click('#hideMobile')
      }
      const stopSharing=async()=>{
        await desktop.click('#phone')
        await desktop.click('#mobileToggle:has-text("Stop sharing")')
        await desktop.waitForSelector('#mobileBar',{state:'hidden'})
      }
      const seed=structuredClone(records['meeting-v1'])
      testingExecution=true
      await execution.check({desktop,phone,records,reset,pair,stopSharing,bot})
      testingExecution=false
      assert.deepEqual(errors,[])
      if(process.argv.includes('--execution')) return
      await reset(seed)
      const observations=[]
      chairOverride={step:'off'}
      roster.states.gemini='ready'
      holdChallenge=Promise.withResolvers()
      await reset({...seed,people:[...seed.people,'gemini']})
      await desktop.fill('#topic','/topic Venue')
      await desktop.click('#send')
      await desktop.waitForSelector('#status:has-text("Challenges · 2 of 3 received")')
      await desktop.click('#stop')
      await desktop.waitForSelector('#again:has-text("Run missing challenges")')
      assert.equal(turns.length,6)
      const stopped=structuredClone(records['meeting-v1'])
      assert.deepEqual(stopped.messages.slice(-5).map(m=>m.phase),['opening','opening','opening','challenge','challenge'])
      holdChallenge.resolve({text:'Stale'})
      holdChallenge=false
      for(const removed of [false,true]){
        roster.states.gemini=removed?'ready':'signin'
        await reset({...stopped,people:removed?seed.people:stopped.people})
        await pair()
        for(const surface of ['desktop','phone']){
          const start=turns.length
          const visible=await (surface==='desktop'?desktop:phone).isVisible(surface==='desktop'?'#again':'#toggleRun')
          observations.push([removed?'removed':'offline',surface,visible,turns.slice(start)])
        }
        await stopSharing()
      }
      console.log('Stop after 6 requests, then explicit actions',JSON.stringify(observations))
      roster.states.gemini='ready'
      await reset(stopped)
      await pair()
      await phone.waitForSelector('#toggleRun:has-text("Run challenges")')
      const reconnected=turns.length
      passChallenges=true
      await phone.tap('#toggleRun')
      await phone.waitForSelector('#toggleRun',{state:'hidden'})
      assert.deepEqual(turns.slice(reconnected).map(t=>t.agent),['gemini'])
      assert(turns.at(-1).prompt.includes('Anonymous peer review'))
      assert(records['meeting-v1'].messages.find(m=>m.by==='gemini').passedChallenge)
      await stopSharing()
      await reset(records['meeting-v1'])
      await desktop.waitForSelector('#new:enabled')
    assert.ok(await desktop.isHidden('#again'))
      console.log('Reconnect, one challenge pass and reload',turns.length-reconnected)
      // One unfinished challenger remains connected. Hold the mobile tap
      // until desktop has finished to verify it can't buy an extra round.
      roster.states.gemini='signin'
      await reset({...stopped,messages:stopped.messages.slice(0,-1)})
      await pair()
      await phone.waitForSelector('#toggleRun:has-text("Run challenges")')
      const tap=Promise.withResolvers(),release=Promise.withResolvers()
      await phone.route('**/control',async route=>{
        tap.resolve()
        await release.promise
        await route.continue()
      },{times:1})
      const pending=phone.waitForResponse(r=>r.url().endsWith('/control'))
      await phone.tap('#toggleRun')
      await tap.promise
      const partial=turns.length
      await desktop.click('#again:has-text("Run missing challenges")')
      await desktop.waitForSelector('#new:enabled')
    assert.ok(await desktop.isHidden('#again'))
      release.resolve()
      assert.equal((await pending).status(),409)
      assert.deepEqual(turns.slice(partial).map(t=>t.agent),['claude'])
      assert(turns.at(-1).prompt.includes('Anonymous peer review'))
      assert.equal(records['meeting-v1'].messages.find(m=>m.by==='claude' && m.phase==='opening').passedChallenge,true)
      await stopSharing()
      console.log('Partial recovery, one Claude pass and zero extra calls on stale phone tap')
      for(const rival of [false,true]){
        await reset(seed)
        const before=saves
        delayedWrite={started:Promise.withResolvers(),release:Promise.withResolvers(),second:Promise.withResolvers()}
        for(const text of ['W1','W2']){
          await desktop.click('#notesTab')
          await desktop.fill('#notes',text)
          await desktop.click('#closeSide')
          await desktop.waitForSelector('#unsaved')
        }
        const second=await delayedWrite.second.promise
        assert.notEqual(delayedWrite.id,second)
        delayedWrite.release.resolve()
        await delayedWrite.done
        assert.deepEqual(await delayedWrite.queued,{changed:true})
        if(rival) await handlers['room.commit']({expected:delayedWrite.id,room:{...seed,notes:'Other panel'}},
          {panel:{contributionId:'roundtable'},signal:new AbortController().signal})
        await desktop.click('#retrySave')
        await desktop.waitForFunction(()=>document.querySelector('#unsaved').hidden || document.querySelector('#retrySave').hidden)
        console.log('Double timeout after retry',records['meeting-v1'].notes,saves-before,'writes, conflict',await desktop.isVisible('#unsaved'))
        assert.equal(records['meeting-v1'].notes,rival?'Other panel':'W2')
        if(!rival) assert.equal(records['meeting-v1'].revision,second)
        assert.equal(saves-before,2)
        assert.equal(await desktop.isVisible('#unsaved'),rival)
        assert.equal(await desktop.inputValue('#notes'),'W2')
      }
      assert.deepEqual(observations,['offline','removed'].flatMap(mode=>['desktop','phone'].map(surface=>[mode,surface,false,[]])))
      delayedWrite=undefined
      passChallenges=false
      const legacy={...seed,messages:[{by:'you',at:100,text:'Old https://old.example/'},
        {by:'codex',text:'Earlier answer'},{by:'you',text:'/topic Budget',replyTo:1},
        {by:'you',text:'@Board Lead new topic: Hosting',replyTo:1},
        {by:'chair',chairName:'Board Lead',text:'Review'},
        {by:'codex',text:'Ask @DeepSeek and @DeepSeek (OpenCode), also @OpenCode and @OpenCode Go, test@Claude.example.org and @Claude.\n**See [guide](https://example.org/p)**'}]}
      await reset(legacy)
      await pair()
      assert.equal(await desktop.locator('#messages .boundary').count(),2)
      assert.equal(await phone.locator('#chat .topic').count(),2)
      assert.equal(await desktop.locator('#messages .quote').count(),0)
      assert.equal(await phone.locator('#chat .source').count(),0)
      assert.deepEqual(await phone.locator('#chat mark').allTextContents(),['@Board Lead','@DeepSeek','@DeepSeek (OpenCode)','@OpenCode','@OpenCode Go','@Claude'])
      const link=phone.locator('#chat strong').filter({hasText:'See guide'})
      assert.equal(await link.textContent(),'See guide (https://example.org/p)')
      const samePage=phone.url()
      await link.tap()
      assert.equal(phone.url(),samePage)
      assert.equal(await phone.locator('#chat a').count(),0)
      await desktop.click('#planTab')
      await phone.getByRole('button',{name:'Plan',exact:true}).tap()
      for(const [page,selector] of [[desktop,'#planLead'],[phone,'aside']]){
        assert((await page.textContent(selector)).includes(legacy.messages[3].text))
        assert(!(await page.textContent(selector)).includes('old.example'))
      }
      await desktop.click('#closeSide')
      await phone.tap('#chatTab')
      await desktop.locator('[aria-label="Reply to Codex"]').last().click()
      await desktop.fill('#topic','/topic Fresh')
      await desktop.click('#send')
      await desktop.waitForSelector('#new:enabled')
      await phone.waitForSelector('#chat .topic:has-text("Fresh")')
      const fresh=records['meeting-v1'].messages[legacy.messages.length]
      assert(fresh.newTopic && !Object.hasOwn(fresh,'replyTo'))
      assert(!turns.at(-1).prompt.includes('Hosting'))
      assert.equal(await phone.locator('#chat .topic .source').count(),0)
      assert.equal(await desktop.locator('#messages .boundary .quote').count(),0)
      await stopSharing()
      console.log('Restored dividers, Plan, quotes, longest mobile mentions and non-navigating bold link passed')
      chairOverride={step:'linked',enabled:true,automatic:false,available:true,bot}
      await reset({...seed,messages:[...seed.messages,{by:'codex',text:'Prior answer'}]})
      for(const text of ['@Zed should we, new topic for the blog','@Unknown, switch gears','@Unknown: new topic','@Zed new topic: pricing']){
        const start=turns.length
        await desktop.fill('#topic',text)
        await desktop.click('#send')
        await desktop.waitForSelector('#new:enabled')
        const boundary=text.endsWith('pricing')
        assert.equal(records['meeting-v1'].messages.find(m=>m.text===text).newTopic,boundary)
        const calls=turns.slice(start)
        assert.equal(calls.length,boundary?4:2)
        assert(calls.every(t=>t.prompt.includes('Prior answer')!==boundary))
      }
      assert.equal(await desktop.locator('#messages .boundary').count(),1)
      console.log('Three contextual follow-ups, 2 calls each, and one explicit new debate, 4 calls')
      waitPending=true
      const check={headerId:randomUUID(),requestId:randomUUID()}
      await reset({...seed,chairId:bot.id,messages:[...seed.messages,
        {by:'chair',chairName:'Atlas',text:'Check',error:true,chairRetry:{purpose:'guide',botId:bot.id,check}},
        {by:'claude',text:'New evidence'}]})
      await pair()
      await desktop.click('#guide:has-text("Check late reply")')
      await desktop.waitForSelector('#notice:has-text("No verified reply yet")')
      await desktop.waitForSelector('#new:enabled')
      assert.equal(await desktop.textContent('#status'),'')
      await phone.waitForSelector('#toggleRun:has-text("Check reply")')
      waitPending=false
      receipt={requestId:check.requestId,orcaSessionId:session}
      entries.push({kind:'message',role:'user',text:'Parallax chair request '+check.headerId})
      await phone.tap('#toggleRun')
      await phone.waitForSelector('#chat .badge:has-text("Earlier review")')
      await desktop.waitForSelector('#guide:has-text("Ask Atlas")')
      const last=desktop.locator('#messages article').last()
      assert.equal(await last.locator('.chairBadge').textContent(),'Earlier review')
      assert.equal(await last.locator('.searched').count(),0)
      assert.equal(tasks.length,0)
      await stopSharing()
      console.log('Pending late check and verified earlier review on phone, zero chair sends')
      assert.deepEqual(errors,[])
      return
    }
    await desktop.waitForSelector('#updateNotice')
    assert.equal(await desktop.title(),'Nexus')
    assert.equal(await desktop.textContent('.mast .brand'),'Nexus')
    assert.equal(await desktop.textContent('#updateTitle'),'Update available · v0.1.10')
    assert.equal(await desktop.textContent('#installedVersion'),'Nexus v'+installed)
    for(const width of [320,366,390,391,401,451,467,480,541,738,465]){
      await desktop.setViewportSize({width,height:820})
      assert(await desktop.locator('.mast').evaluate(n=>n.scrollWidth<=n.clientWidth+1),'Toolbar overflow at '+width)
      assert(await desktop.locator('#updateNotice').evaluate(n=>n.scrollWidth===n.clientWidth && n.scrollHeight===n.clientHeight))
    }
    await desktop.click('#updateNotes')
    await desktop.click('#updateOpen')
    await desktop.waitForSelector('#updateHelp')
    assert.deepEqual(notesUrls,['https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.1.10'])
    assert.equal(listings,1)
    assert.equal(tasks.length+turns.length,0)
    await desktop.fill('#topic','Keep this draft')
    assert(!await desktop.isVisible('#updateNotice'))
    await desktop.fill('#topic','')
    await desktop.waitForSelector('#updateNotice')
    await desktop.click('#phone')
    await desktop.click('#enablePhone')
    await phone.waitForSelector('#opening')
    assert.equal(await phone.title(),'Nexus · Start')
    assert((await phone.textContent('.brand')).includes('Nexus'))
    // Both pages use the same palette even though the phone has a standalone CSP.
    const theme=page=>page.evaluate(()=>{
      const paint=el=>getComputedStyle(el)
      return [paint(document.querySelector('header')).backgroundColor,
        paint(document.querySelector('.brand')).color,paint(document.querySelector('.brand svg')).color]
    })
    const dark=await theme(desktop)
    for(const colorScheme of ['light','dark']){
      await Promise.all([desktop,phone].map(page=>page.emulateMedia({colorScheme})))
      const palette=await theme(desktop)
      assert.deepEqual(palette,await theme(phone))
      assert.equal(palette[0]===dark[0],colorScheme==='dark')
      assert(!palette.includes('rgba(0, 0, 0, 0)'))
      assert.notEqual(palette[1],palette[2])
    }
    await phone.fill('#opening', 'Where should we hold our book swap?')
    records['chairman-v1']={step:'linked',enabled:true,automatic:true,bot}
    for(const state of ['active','paused','active','deleted','active']){
      bot.paused=state==='paused'
      const paused=state!=='active'
      botDeleted=state==='deleted'
      await phone.tap('#refreshOptions')
      await phone.waitForFunction(paused=>document.querySelector('#chair').textContent.includes('Atlas')!==paused,paused)
      await phone.waitForSelector('#startMeeting:enabled')
      assert.equal(await phone.inputValue('#opening'),'Where should we hold our book swap?')
    }
    console.log('Fixture chair refresh hides paused or deleted bots and preserves Start draft')
    roster.states.gemini='ready'
    await phone.tap('#refreshOptions')
    await phone.waitForSelector('#seats input[value=gemini]')
    assert.equal(await phone.isChecked('#seats input[value=gemini]'),false)
    delete roster.states.gemini
    await phone.tap('#refreshOptions')
    await phone.waitForSelector('#seats input[value=gemini]',{state:'detached'})
    assert.equal(await phone.inputValue('#focusMode'), 'all')
    const sizes = [[320, 568], [390, 844], [594, 368], [669, 867], [951, 585], [330, 345], [814, 977], [860, 390], [1440, 960], [390, 844]]
    const resize = async (width, height) => {
      await phone.setViewportSize({ width, height })
      await phone.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
      const info = await phone.evaluate(() => [...document.querySelectorAll('body,main,#setup,.settings,fieldset,.seat,#startBar,header,#discussion,aside,#composer,#chat')].filter(e => e.clientWidth && e.scrollWidth > e.clientWidth + 1).map(e => [e.id || e.className || e.tagName, e.scrollWidth, e.clientWidth]))
      if (info.length)
        console.log('overflow', width, info)
      assert.equal(info.length, 0)
    }
    for (const [w, h] of sizes) {
      await resize(w, h)
      assert.equal((await phone.locator('#setup').boundingBox()).width, w)
      assert.equal(await phone.inputValue('#opening'), 'Where should we hold our book swap?')
      assert((await phone.locator('#startMeeting').boundingBox()).y < h)
    }
    assert.equal(await phone.inputValue('#format'),'adaptive')
    assert.match(await phone.innerText('#usage'),/requests.*10 min/)
    await phone.selectOption('#format','debate')
    await phone.tap('#startMeeting')
    await phone.waitForSelector('text=Retry chair')
    await desktop.waitForSelector('text=Retry Atlas')
    assert.equal(turns.length, 4)
    assert.equal(tasks.length, 1)
    assert(turns.every(t => t.prompt.includes('Focus Mode')))
    assert(tasks[0].includes('Focus Mode'))
    assert(!(await phone.textContent('body')).includes('hidden diagnostic'))
    await phone.tap('#toggleRun')
    // The advisors' lines already fill the card, so wait for the retried review itself.
    for(let i=0;i<100 && tasks.length<2;i++)await phone.waitForTimeout(50)
    await phone.waitForFunction(()=>document.querySelector('#outcome').textContent==='Done')
    assert.equal(tasks.length, 2)
    assert.equal(turns.length, 4)
    assert.equal(tasks[0].split('\n').slice(1).join('\n'), tasks[1].split('\n').slice(1).join('\n'))
    console.log('Phone retry delivered the original debate once. No extra advisor calls.')
    assert(turns.every(t => t.prompt.split('Where should we hold our book swap?').length === 2))
    await phone.fill('#draft', '@')
    await phone.press('#draft', 'ArrowDown')
    await phone.press('#draft', 'Enter')
    assert.equal(await phone.inputValue('#draft'), '@Codex ')
    await phone.fill('#draft', 'An unsent draft')
    await phone.getByRole('button', { name: 'Plan', exact: true }).tap()
    await phone.waitForSelector('text=Next action')
    assert((await phone.textContent('.decision .nextStep')).includes('Reserve the room.'))
    assert.equal(await phone.locator('.decision .missing').count(),3)
    assert(await phone.locator('.decision .missing').first().evaluate(e=>getComputedStyle(e).backgroundColor==='rgba(0, 0, 0, 0)' && Number(getComputedStyle(e.querySelector('p')).fontWeight)<600))
    for (const [width, height] of sizes) {
      await resize(width, height)
      assert.equal(await phone.inputValue('#draft'), 'An unsent draft')
      assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && document.documentElement.scrollHeight <= innerHeight + 1))
      if (width >= 640 && height >= 390) {
        const panes = await phone.evaluate(() => [document.querySelector('#discussion').clientWidth, document.querySelector('aside').clientWidth])
        assert(panes[0] > width * .5 && panes[1] > width * .4 && panes[0] + panes[1] >= width - 2)
        await phone.tap('#chatTab')
        assert.equal((await phone.locator('#discussion').boundingBox()).width, width)
        await phone.getByRole('button', { name: 'Plan', exact: true }).tap()
      }
    }
    console.log('Setup, split chat, full chat, keyboard mentions and draft retention passed at 9 sizes')
    await phone.setViewportSize({ width: 390, height: 844 })
    await phone.tap('#chatTab')
    await phone.tap('#leave')
    await phone.waitForSelector('text=Discard draft?')
    await phone.tap('#leave')
    await phone.waitForSelector('#rejoin')
    assert(!(await phone.textContent('body')).includes('book swap'))
    await phone.tap('#rejoin')
    await phone.waitForFunction(()=>document.querySelector('#outcome').textContent==='Done')
    assert.equal(tasks.length, 2)
    assert.equal(turns.length, 4)
    console.log('Rejoin without replay passed')
    await desktop.click('#history')
    await phone.fill('#draft','Keep this draft')
    await phone.tap('#send')
    await phone.waitForSelector('#feedback:has-text("dialog on desktop")')
    assert.equal(await phone.inputValue('#draft'),'Keep this draft')
    assert.equal(tasks.length+turns.length,6)
    await desktop.click('#closeHistory')
    rosterGate=Promise.withResolvers()
    await desktop.click('#peopleTab')
    await desktop.click('#syncPeople')
    await phone.fill('#draft','Keep during sync')
    await phone.tap('#send')
    await phone.waitForSelector('#feedback:has-text("still working")')
    assert.equal(await phone.inputValue('#draft'),'Keep during sync')
    rosterGate.resolve()
    rosterGate=undefined
    await desktop.waitForSelector('#syncPeople:enabled')
    await desktop.click('#closeSide')
    failReplySave=true
    await desktop.click('#notesTab')
    await desktop.fill('#notes','Temporary local edit')
    await desktop.click('#closeSide')
    await desktop.waitForSelector('#unsaved')
    await phone.evaluate(()=>control('brief'))
    await phone.waitForSelector('#controlError:has-text("save")')
    failReplySave=false
    await desktop.click('#retrySave')
    await desktop.waitForSelector('#unsaved',{state:'hidden'})
    assert.equal(tasks.length+turns.length,6)
    console.log('Phone distinguishes roster refresh and unsaved meeting with no new requests')
    await phone.fill('#draft', 'Normal mode')
    await phone.tap('#send')
    await phone.waitForSelector('text=Focus off')
    assert.equal(records['meeting-v1'].focus, 'off')
    assert.equal(tasks.length, 2)
    await phone.evaluate(() => {
      const original = window.fetch
      let drop = true
      window.fetch = async (...args) => {
        const res = await original(...args)
        if (args[0] === '/message' && drop) {
          drop = false
          return new Promise(() => { })
        }
        return res
      }
    })
    await phone.fill('#draft', '@Atlas Why?')
    await phone.tap('#send')
    await phone.waitForSelector('text=✓ Delivered')
    await phone.waitForFunction(() => !document.querySelector('#draft').readOnly)
    await phone.waitForSelector('text=Retry chair')
    assert.equal(tasks.length, 3)
    assert.equal(await phone.inputValue('#draft'), '')
    await desktop.waitForSelector('text=Retry Atlas')
    await phone.waitForFunction(() => document.querySelector('#draft').value === '')
    assert.equal(tasks.length, 3)
    assert.equal(records['meeting-v1'].messages.filter(m => m.by === 'you' && m.text === '@Atlas Why?').length, 1)
    console.log('Suppressed duplicate after dropped mobile acknowledgement')
    await desktop.click('#guide')
    await desktop.waitForSelector('text=Ask Atlas')
    assert.equal(tasks.length, 4)
    assert(!tasks[2].includes('Focus Mode') && !tasks[3].includes('Focus Mode'))
    assert.equal(turns.length, 4)
    assert.equal(records['meeting-v1'].messages.at(-1).by, 'chair')
    assert.equal(records['meeting-v1'].messages.at(-1).replyTo, 7)
    console.log('Desktop mention retry and normal mode passed')
    await desktop.fill('#topic', 'Focus mode')
    await desktop.press('#topic', 'Enter')
    await phone.waitForSelector('text=Focus on everyone')
    assert.equal(tasks.length, 4)
    assert.equal(turns.length, 4)
    await desktop.click('#peopleTab')
    assert(!await desktop.isVisible('#updateNotice'))
    assert(await desktop.isVisible('#installedVersion'))
    await desktop.click('#checkChair')
    await desktop.waitForSelector('text=Ready and idle.')
    assert.equal(tasks.length, 4)
    await desktop.selectOption('#meetingFocus', 'chair')
    await phone.waitForSelector('text=Focus on chair')
    assert(!records['meeting-v1'].messages.some(m => m.text === 'Normal mode' || m.text === 'Focus mode'))
    assert.deepEqual(errors, [])
    console.log('Standalone focus commands used no requests, style changes synchronized.')
    await desktop.click('#closeSide')
    await desktop.click('#new')
    await options()
    await desktop.waitForSelector('#newFocus')
    assert.equal(await desktop.inputValue('#newFocus'), 'all')
    console.log('Verified default Everyone on desktop and mobile and across the first 4 advisor prompts plus Atlas.')
    await desktop.click('#back')
    await desktop.click('#history')
    await desktop.fill('#meetingName', 'Campfire')
    await desktop.click('#saveName')
    await desktop.waitForSelector('text=Meeting renamed.')
    await desktop.click('#closeHistory')
    await desktop.click('#notesTab')
    await desktop.fill('#notes', 'Private raffle')
    await desktop.click('#closeSide')
    await desktop.click('#history')
    await desktop.fill('#historySearch', 'earlier')
    await desktop.click('#archiveList summary')
    await desktop.getByRole('button', { name: 'Reopen copy' }).click()
    await desktop.waitForSelector('#historyDialog', { state: 'hidden' })
    await phone.waitForSelector('#opening')
    assert.equal(records['meeting-v1'].messages[0].text, 'Earlier')
    assert.equal(records['meeting-v1'].notes, '')
    assert.equal(await phone.isVisible('#rejoin'), false)
    await desktop.click('#history')
    await desktop.fill('#historySearch', 'raffle campfire')
    await desktop.click('#archiveList summary')
    await desktop.locator('#archiveList').getByRole('button', { name: 'Rename' }).click()
    await desktop.fill('#archiveList input', 'Neighborhood books')
    await desktop.click('text=Save name')
    await desktop.waitForSelector('text=No matches')
    await desktop.fill('#historySearch', 'Neighborhood')
    await desktop.click('#archiveList summary')
    await desktop.getByRole('button', { name: 'Reference in new meeting' }).click()
    await desktop.waitForSelector('#question')
    assert((await desktop.inputValue('#question')).includes('Library'))
    assert(!(await desktop.inputValue('#question')).includes('Private raffle'))
    await desktop.click('#back')
    await desktop.click('#history')
    await desktop.fill('#historySearch', 'Neighborhood')
    await desktop.click('#archiveList summary')
    await desktop.getByRole('button', { name: 'Reopen copy' }).click()
    await desktop.waitForSelector('#historyDialog', { state: 'hidden' })
    assert.equal(records['meeting-v1'].name, 'Neighborhood books')
    assert.equal(records['meeting-v1'].notes, 'Private raffle')
    if (!await desktop.isVisible('#mobileBar'))
      await desktop.click('#phone')
    await desktop.click('#offerPhone')
    await phone.waitForSelector('#rejoin')
    assert(!(await phone.textContent('body')).includes('Private raffle'))
    await phone.tap('#rejoin')
    await phone.waitForSelector('text=Live · Read only')
    assert(!await phone.isVisible('#draft'))
    await phone.tap('#leave')
    await phone.tap('#leave')
    await phone.waitForSelector('#rejoin')
    await desktop.click('#mobileToggle')
    await phone.waitForSelector('#opening')
    assert.equal(tasks.length, 4)
    assert.equal(turns.length, 4)
    console.log('History search, rename, draft reference, safe replacement, desktop sharing and revocation passed')
    if (await desktop.isVisible('#mobileBar'))
      await desktop.click('#hideMobile')
    await desktop.click('#planTab')
    await desktop.click('#usagePanel summary')
    await desktop.waitForSelector('text=9 requests')
    const usageText=await desktop.innerText('#usageRows')
    assert.match(usageText,/2\/9 priced.*\$0.025 reported subtotal.*7 unpriced.*70 reported tokens.*Token coverage 4\/9/)
    assert.match(usageText,/Atlas · Chair[^\n]*\n5 requests.*3 failed or interrupted.*0\/5 priced.*Token coverage 0\/5/)
    assert.match(usageText,/Claude[^\n]*\n2 requests.*2\/2 priced.*50 reported tokens/)
    await desktop.fill('#unitCost', '0.05')
    await desktop.click('#saveRate')
    await desktop.waitForSelector('text=$0.35 estimated for 7 unpriced')
    assert.match(await desktop.innerText('#usageRows strong'),/\$0.375 combined estimate/)
    console.log('Restored chair, advisor and meeting pricing, token coverage and separate estimates passed')
    await desktop.click('#handoff')
    const task = await desktop.inputValue('#handoffDraft')
    assert(task.includes('Library') && task.includes('Acceptance criteria') && !task.includes('Private raffle'))
    await desktop.fill('#handoffDraft', task + '\nDeliver by Friday')
    await desktop.click('#handoffDraft',{button:'right'})
    await menuItem('Select all').click()
    await desktop.click('#handoffDraft',{button:'right',position:{x:20,y:19}})
    await menuItem('Copy').click()
    assert.equal(await copied(),task+'\nDeliver by Friday')
    await desktop.click('#exportHandoff')
    await desktop.waitForFunction(() => !document.querySelector('#exportHandoff').disabled)
    assert(outs[0].data.includes('Deliver by Friday'))
    await desktop.click('#closeHandoff')
    await desktop.click('#remember')
    await desktop.fill('#projectName', 'Library launch')
    assert(!(await desktop.inputValue('#context')).includes('Private raffle'))
    await desktop.fill('#context', 'Project background example. There are 12 chairs.')
    await desktop.click('#useProject')
    await desktop.waitForSelector('#projectDialog', { state: 'hidden' })
    await desktop.click('#closeSide')
    await desktop.fill('#topic','before after')
    await desktop.click('#topic',{button:'right',position:{x:8,y:8}})
    await desktop.keyboard.press('Escape')
    assert.equal(pasteReads,0)
    await desktop.click('#topic',{button:'right'})
    await menuItem('Select all').click()
    await desktop.click('#topic',{button:'right',position:{x:15,y:12}})
    await menuItem('Cut').click()
    assert.equal(await copied(),'before after')
    assert.equal(await desktop.inputValue('#topic'),'')
    assert(await desktop.isDisabled('#send'))
    await desktop.keyboard.press('Control+z')
    assert.equal(await desktop.inputValue('#topic'),'before after')
    await desktop.evaluate(()=>document.querySelector('#topic').setSelectionRange(7,7))
    await desktop.keyboard.press('Shift+F10')
    await menuItem('Paste').click()
    await desktop.waitForFunction(()=>document.querySelector('#topic').value==='before insideafter')
    assert.equal(pasteReads,1)
    await desktop.keyboard.press('Control+z')
    assert.equal(await desktop.inputValue('#topic'),'before after')
    await desktop.fill('#topic','Typed draft')
    const listen=await startMic('#dictate')
    assert.equal(await desktop.locator('dialog[open]').count(),0)
    assert(await desktop.isVisible('#topicVoice'))
    assert(await desktop.isDisabled('#send'))
    assert(!await desktop.isVisible('#topic'))
    await desktop.evaluate(id=>window.events['room.speechLevel']({id,level:25}),dictation.id)
    await desktop.waitForSelector('#topicVoice .elapsed:text("0:01")')
    assert.equal(await desktop.textContent('#topicVoice .voiceState'),'Listening…')
    assert(await desktop.locator('#topicVoice i').last().evaluate(el=>el.getBoundingClientRect().height>3))
    const stable=await desktop.evaluate(async id=>{
      const bar=document.querySelector('#topicVoice')
      const controls=Array.from(bar.querySelectorAll('button,.elapsed,.voiceState,.levels'))
      const bounds=()=>JSON.stringify([bar,...controls].map(el=>el.getBoundingClientRect().toJSON()))
      const before=bounds()
      const timer=bar.querySelector('.elapsed').firstChild
      let changes=0
      const observer=new MutationObserver(records=>{changes+=records.length})
      observer.observe(bar,{childList:true,subtree:true,characterData:true})
      for(const level of [0,9,55,1,7,35,90,0,0,0,0,0,0,0,0,0]){
        window.events['room.speechLevel']({id,level})
        await new Promise(resolve=>setTimeout(resolve,85))
        if(bounds()!==before || !bar.checkVisibility() || !timer.isConnected) return false
      }
      observer.disconnect()
      return changes<=2 && Array.from(bar.querySelectorAll('i')).every(el=>!el.style.transform)
    },dictation.id)
    assert(stable,'Recording controls moved, disappeared or repainted text between timer ticks')
    await desktop.click('#topicVoice .accept')
    await desktop.waitForSelector('#topicVoice .accept:disabled')
    listen({text:'Spoken words'})
    await desktop.waitForSelector('#send:enabled')
    assert.equal(await desktop.inputValue('#topic'),'Typed draft Spoken words')
    await desktop.fill('#topic','Edited draft Spoken words')
    const late=await startMic('#dictate')
    await desktop.click('#topicVoice .discard')
    assert.deepEqual(speech.at(-1),{action:'cancel',id:dictation.id})
    late({text:'Discarded late transcript'})
    const denied=await startMic('#dictate')
    denied({permissionDenied:true,error:'Microphone blocked'})
    await desktop.waitForSelector('#topicVoice button')
    assert.equal(speech.length,5)
    await desktop.click('#topicVoice button')
    await desktop.waitForSelector('#topicVoice button:enabled')
    assert.equal(speech.at(-1).action,'microphoneSettings')
    assert.equal(await desktop.inputValue('#topic'),'Edited draft Spoken words')
    await desktop.fill('#topic','x'.repeat(1999))
    const full=await startMic('#dictate')
    await desktop.click('#topicVoice .accept')
    full({text:'too long'})
    await desktop.waitForSelector('text=Draft full')
    assert.equal((await desktop.inputValue('#topic')).length,1999)
    assert.equal(await desktop.inputValue('#topicVoice textarea'),'too long')
    await desktop.fill('#topic', '')
    assert.equal(await desktop.inputValue('#topicVoice textarea'),'too long')
    await desktop.click('#topicVoice button:text("Dismiss")')
    assert.equal(await desktop.locator('#topicVoice textarea').count(),0)
    const long=await startMic('#dictate')
    long({text:'private partial transcript'.repeat(155),truncated:true})
    await desktop.waitForSelector('#topicVoice .voiceState:text("Ready")')
    await desktop.click('#topicVoice .accept')
    await desktop.waitForSelector('text=Transcript shortened')
    assert.equal(await desktop.inputValue('#topic'),'')
    assert.equal(await desktop.inputValue('#topicVoice textarea'),'private partial transcript'.repeat(155))
    await discuss()
    await desktop.locator('[aria-label="Read aloud"]').first().click()
    assert.equal(speech.at(-1).action,'speak')
    assert.equal(tasks.length, 4)
    assert.equal(turns.length, 4)
    await desktop.click('#new')
    await desktop.fill('#question','First')
    const question=await startMic('#dictateQuestion')
    await options()
    await desktop.locator('#invite button').first().click()
    assert(!await desktop.isVisible('#modelMenu'))
    assert(await desktop.isVisible('#questionVoice .accept'))
    assert.equal(await desktop.locator('dialog[open]').count(),1)
    assert(await desktop.isDisabled('#start'))
    question({text:'question'})
    await desktop.waitForSelector('#questionVoice .voiceState:text("Ready")')
    assert.equal(await desktop.inputValue('#question'),'First')
    await desktop.click('#questionVoice .accept')
    await desktop.waitForSelector('#start:enabled')
    assert.equal(await desktop.inputValue('#question'),'First question')
    const cancelled=await startMic('#dictateQuestion')
    await desktop.keyboard.press('Escape')
    cancelled({text:'Do not insert'})
    await desktop.waitForSelector('#dictateQuestion[aria-pressed=false]',{state:'attached'})
    assert.equal(await desktop.inputValue('#question'),'First question')
    const closed=await startMic('#dictateQuestion')
    assert(await desktop.isDisabled('#setupHistory'))
    await desktop.click('#back')
    await desktop.click('#new')
    closed({text:'Stale draft'})
    await options()
    await desktop.click('#presets summary')
    assert.equal(await desktop.inputValue('#question'),'')
    assert.equal(turns.length,4)
    console.log('One-click setup and chat dictation, denial, draft retention and cancellation passed')
    await desktop.fill('#boardName', 'Library advisors')
    await desktop.click('#saveBoard')
    await desktop.waitForSelector('text=Saved Library advisors')
    await desktop.selectOption('#newFormat', 'chat')
    await desktop.selectOption('#newAccess', 'chat')
    await desktop.click('#applyBoard')
    // The board was saved with the offered default, which is now Adaptive debate.
    assert.equal(await desktop.inputValue('#newFormat'), 'adaptive')
    assert.equal(await desktop.inputValue('#newAccess'), 'chat')
    await desktop.click('#newProject')
    assert.equal(await desktop.inputValue('#projects'), '')
    await desktop.selectOption('#projects', { label: 'Library launch' })
    await desktop.click('#useProject')
    await desktop.waitForSelector('#projectDialog', { state: 'hidden' })
    await desktop.fill('#question', 'Where should the chairs go?')
    const gate=holdChairSave={started:Promise.withResolvers(),release:Promise.withResolvers()}
    await desktop.click('#start')
    await Promise.race([gate.started.promise,require('node:timers/promises').setTimeout(5000,null,{ref:false}).then(()=>{throw Error('Chair save did not start')})])
    try {
      assert(!await desktop.isVisible('#guide'),'Retry appeared before the chair reply was saved')
      assert(!await desktop.isVisible('#updateNotice'))
      assert(await desktop.isDisabled('#new'))
    } finally {gate.release.resolve()}
    await desktop.waitForSelector('text=Retry Atlas')
    assert.equal(tasks.length, 5)
    assert.equal(turns.length, 10)
    assert(turns.slice(4).every(t => t.prompt.includes('There are 12 chairs') && !t.prompt.includes('Private raffle') && t.access === 'chat'))
    assert(tasks[4].includes('There are 12 chairs'))
    assert.equal(records['meeting-v1'].messages.at(-1)?.by,'chair')
    assert.equal(records['meeting-v1'].usage.reduce((n, r) => n + r.requests, 0), 8)
    await desktop.click('#updateLater')
    await desktop.waitForFunction(()=>window.loadTest('catalog-update-v1').then(v=>v.laterUntil>Date.now()))
    await desktop.reload()
    await desktop.waitForSelector('text=Retry Atlas')
    assert(!await desktop.isVisible('#updateNotice'))
    assert.equal(checks,1)
    console.log('Idle update actions, meeting suppression and persistent deferral passed')
    const old = desktop.viewportSize()
    for (const width of [320, 390, 465]) {
      await desktop.setViewportSize({ width, height: 620 })
      await desktop.waitForSelector('#sharedProject')
      await desktop.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
      if (await desktop.evaluate(() => document.documentElement.scrollWidth) !== width) {
        console.log('out of view', await desktop.evaluate(() => Array.from(document.querySelectorAll('*')).filter(el => el.getBoundingClientRect().right > innerWidth + 1).slice(0, 12).map(el => el.id || el.tagName)))
      }
      assert.equal(await desktop.evaluate(() => document.documentElement.scrollWidth), width)
      assert(await desktop.evaluate(() => ['send', 'dictate', 'history'].every(id => document.getElementById(id).getBoundingClientRect().right <= innerWidth + 1)))
    }
    await desktop.setViewportSize(old)
    await desktop.click('#notesTab')
    await desktop.waitForSelector('text=Shared with the board')
    await desktop.click('#closeSide')
    await desktop.click('#new')
    await options()
    await desktop.click('#presets summary')
    await desktop.selectOption('#boardChoice', 'Library advisors')
    await desktop.click('#applyBoard')
    assert(!await desktop.isVisible('#draftProject'))
    await desktop.fill('#question', 'An unrelated meeting')
    await desktop.click('#start')
    await desktop.waitForSelector('text=Ask Atlas')
    assert.equal(turns.length, 16)
    assert(!turns.at(-1).prompt.includes('12 chairs') && !tasks.at(-1).includes('12 chairs'))
    assert.deepEqual(errors, [])
    console.log('Project opt-in and isolation, board persistence, costs, export and simulated voice passed')
    // Account refresh with a pending addressed draft on desktop and the phone menu open.
    roster.states.gemini = 'ready'
    // Leave room for the desktop exchange and one last phone question to Atlas.
    const { capacity } = require('../src/meeting.ts')
    const messages=Array.from({length:capacity-5},(_,i)=>({by:i%2?'codex':'you',text:'Review the proposal '+i,at:123+i}))
    const passage='Next action — Reserve the reading room for two hours. Ask the librarian whether visitors can arrive early to help with the tables and chairs.'
    messages[2].text='@Claude hello test@Claude.example.org and @unknown'
    messages[3].text='### Heading\nSee [guide](https://example.org/path)'
    messages[messages.length-2]={by:'chair',chairName:'Atlas',at:1234,text:'Before.\n\n'+passage+'\n\nAfter.'}
    const points=['Codex, the library may be too small.','The latest count includes 72 guests and the reading room seats only 40, even with the additional benches.','I would change my mind if we could use the main hall.']
    messages[messages.length-3]={by:'antigravity',phase:'challenge',at:1233,text:points.join(' ')}
    records['meeting-v1'] = { people: ['codex', 'claude', 'gemini'], web: true, messages }
    await desktop.reload()
    await desktop.waitForSelector('#topic:enabled')
    await discuss()
    const chair=desktop.locator('#messages article.chair')
    await desktop.locator('#messages article').first().scrollIntoViewIfNeeded()
    await desktop.waitForSelector('#latest')
    assert(await desktop.evaluate(()=>document.querySelector('#latest').getBoundingClientRect().top>=
      document.querySelector('main').getBoundingClientRect().bottom-1),'Latest obscures the discussion')
    await desktop.click('#latest')
    await desktop.waitForSelector('#latest',{state:'hidden'})
    await chair.locator('[aria-label="Copy message"]').focus()
    assert.equal(await chair.locator('[aria-label="Copy message"]').evaluate(b=>getComputedStyle(b).opacity),'1')
    const point=await chair.locator('p').evaluate((p,text)=>{
      p.scrollIntoView({block:'center'})
      const node=p.firstChild, range=document.createRange()
      range.setStart(node,node.data.indexOf(text))
      range.setEnd(node,node.data.indexOf(text)+text.length)
      const lines=range.getClientRects()
      const last=lines[lines.length-1]
      return {x:lines[0].x,y:lines[0].y+6,right:last.right,bottom:last.y+6,count:lines.length}
    },passage)
    assert(point.count>1)
    await desktop.mouse.move(point.x+1,point.y)
    await desktop.mouse.down()
    await desktop.mouse.move(point.right-0.25,point.bottom,{steps:8})
    await desktop.mouse.up()
    assert.equal(await desktop.evaluate(()=>window.getSelection().toString()),passage)
    await desktop.mouse.click(point.x+15,point.y,{button:'right'})
    await menuItem('Copy').click()
    assert.equal(await copied(),passage)
    await desktop.mouse.click(point.x+15,point.y,{button:'right'})
    await menuItem('Copy message').click()
    assert.equal(await copied(),'Before.\n\n'+passage+'\n\nAfter.')
    await chair.locator('[aria-label="Copy message"]').click()
    assert.equal(await copied(),'Before.\n\n'+passage+'\n\nAfter.')
    await desktop.click('#notesTab')
    pasteText='One\r\nTwo'
    await desktop.click('#notes',{button:'right'})
    await menuItem('Paste').click()
    await desktop.waitForFunction(()=>document.querySelector('#notes').value==='One\nTwo')
    await desktop.click('#closeSide')
    assert.equal(pasteReads,2)
    console.log('Wrapped selection, message copy, handoff, cut, paste, undo and notes passed')
    await desktop.click('#phone')
    await desktop.check('#mobileReply')
    await desktop.click('#offerPhone')
    await phone.waitForSelector('#rejoin')
    await phone.tap('#rejoin')
    await phone.waitForSelector('#draft:enabled')
    await phone.fill('#draft', '@')
    await phone.waitForSelector('#mentions button:has-text("Claude")')
    await desktop.click('#hideMobile')
    const dense=desktop.locator('#messages article.antigravity p')
    const paired=phone.locator('#chat article p').filter({hasText:'the library may be too small'})
    assert.deepEqual(await phone.locator('#chat article.host mark').allTextContents(),['@Claude'])
    assert.equal(await phone.textContent('#chat article:nth-child(4) strong'),'Heading')
    assert.match(await phone.textContent('#chat article:nth-child(4) p'),/guide \(https:\/\/example.org\/path\)/)
    assert.equal(await phone.locator('#chat a').count(),0)
    for(const reply of [dense,paired]){
      assert.equal(await reply.textContent(),points.join('\n\n'))
      assert.equal(await reply.locator('strong').textContent(),points[0])
    }
    assert.equal(records['meeting-v1'].messages.at(-3).text,points.join(' '))
    await desktop.click('#peopleTab')
    await desktop.selectOption('#meetingFocus','off')
    assert.equal(await dense.textContent(),points.join(' '))
    await paired.locator('strong').waitFor({state:'detached'})
    assert.equal(await paired.textContent(),points.join(' '))
    await desktop.selectOption('#meetingFocus','all')
    await paired.locator('strong').waitFor({state:'attached'})
    await desktop.click('#closeSide')
    assert.equal(await dense.textContent(),points.join('\n\n'))
    console.log('Focused challenge reflow and original wording verified on desktop and phone')
    await desktop.selectOption('#to', 'claude')
    // Earlier turns include a private address. Start a separate public audit explicitly.
    const draft = '/topic Review https://example.org/'
    await desktop.fill('#topic', draft)
    await desktop.click('#peopleTab')
    roster.states.claude = 'signin'
    await desktop.click('#syncPeople')
    await phone.waitForSelector('#mentions button:has-text("Claude")', { state: 'detached' })
    await phone.waitForSelector('#mentions button:has-text("Gemini")')
    assert.equal(await phone.inputValue('#draft'), '@')
    await desktop.click('#closeSide')
    await desktop.waitForSelector('#recipientWarning')
    assert.equal(await desktop.inputValue('#to'), 'claude')
    assert.match(await desktop.textContent('#to option:checked'),/unavailable/)
    assert(await desktop.isDisabled('#send'))
    await desktop.press('#topic', 'Enter')
    await desktop.evaluate(() => document.querySelector('#composer').requestSubmit())
    assert.equal(await desktop.inputValue('#topic'), draft)
    assert.equal(turns.length, 16)
    await desktop.selectOption('#to', 'gemini')
    await desktop.click('#send')
    await desktop.waitForSelector('text=Retry Atlas')
    assert(records['meeting-v1'].people.includes('claude'))
    assert.deepEqual(turns.slice(16).map(t => t.agent), ['gemini'])
    assert.equal(turns.at(-1).capture, 'test-capture')
    assert.match(turns.at(-1).prompt, /PUBLIC_EXCERPT/)
    assert.deepEqual(released, ['test-capture'])
    assert.doesNotMatch(JSON.stringify(records), /PUBLIC_EXCERPT|test-capture/)
    assert.deepEqual(errors, [])
    console.log('Idle roster refresh, addressed drafts, web evidence and capture release passed')
    assert.equal(await desktop.locator('#topicVoice textarea').count(),0)
    assert(!JSON.stringify(records).includes('private partial transcript'))
    await desktop.waitForSelector('#new:enabled')
    await desktop.fill('#topic','Keep this draft')
    const complete=await startMic('#dictate')
    for(const id of ['notesTab','peopleTab','planTab','new','history']){
      await desktop.click('#'+id)
      assert(!await desktop.isVisible('#side'))
      assert.equal(await desktop.locator('dialog[open]').count(),0)
      assert(await desktop.isVisible('#topicVoice .accept'))
    }
    await desktop.setViewportSize({width:920,height:820})
    await desktop.click('#planTab')
    await desktop.waitForSelector('#side')
    await desktop.click('#handoff')
    assert.equal(await desktop.locator('dialog[open]').count(),0)
    await desktop.setViewportSize({width:465,height:820})
    await desktop.waitForSelector('#side',{state:'hidden'})
    assert(await desktop.evaluate(()=>!document.querySelector('#room').inert))
    await desktop.locator('[aria-label="Read aloud"]').first().click()
    assert.equal(speech.at(-1).action,'listen')
    await phone.fill('#draft','@Atlas Why this venue?')
    await phone.tap('#send')
    await phone.waitForFunction(()=>document.querySelector('#draft').value==='')
    await desktop.waitForSelector('#new:enabled')
    assert.equal(records['meeting-v1'].messages.length,capacity)
    assert.equal(speech.at(-1).action,'listen')
    assert.equal(tasks.length,8)
    assert.equal(turns.length,17)
    await desktop.click('#topicVoice .accept')
    complete({text:'Spoken words'})
    await desktop.waitForFunction(()=>document.querySelector('#topic').value==='Keep this draft Spoken words')
    assert(await desktop.isEnabled('#topic'))
    assert(await desktop.isDisabled('#dictate'))
    assert(await desktop.isDisabled('#send'))
    assert(!JSON.stringify(records).includes('Keep this draft'))
    assert.deepEqual(errors,[])
    console.log('Recorder visibility, navigation, playback and concurrent phone reply passed')
    // Disposable records only. A rejected final write leaves the rendered answer available.
    const reset=async(room)=>{
      records['meeting-v1']=room
      await desktop.reload()
      await discuss(desktop)
    }
    const example={people:['codex','claude'],notes:'Private recovery note',web:false,format:'debate',
      messages:[{by:'you',text:'Previous',at:990},{by:'chair',chairName:'Atlas',summary:true,text:'Supporting evidence: Test only.'}]}
    roster.states.claude='ready'
    rosterGate=Promise.withResolvers()
    records['meeting-v1']=example
    await desktop.reload()
    await desktop.waitForSelector('body[inert] #messages article:has-text("Previous")',{state:'attached'})
    rosterGate.resolve()
    rosterGate=undefined
    await discuss(desktop)
    delayedWrite={started:Promise.withResolvers(),release:Promise.withResolvers()}
    const preWrite=saves
    await desktop.click('#notesTab')
    await desktop.fill('#notes','Delayed worker write')
    await desktop.click('#closeSide')
    await desktop.waitForSelector('#unsaved')
    assert.notEqual(records['meeting-v1'].revision,delayedWrite.id)
    delayedWrite.release.resolve()
    await delayedWrite.done
    await desktop.click('#retrySave')
    await desktop.waitForSelector('#unsaved',{state:'hidden'})
    assert.equal(delayedWrite.retry,delayedWrite.id)
    assert.equal(records['meeting-v1'].notes,'Delayed worker write')
    assert.equal(saves,preWrite+1)
    delayedWrite=undefined
    console.log('Early transcript and late write after failed readback reconciled with one exact commit')
    rosterFailure=true
    await reset(example)
    await desktop.click('#save')
    assert(outs.at(-1).data.includes('Previous'))
    assert(!outs.at(-1).data.includes('Private recovery note'))
    await desktop.click('#planTab')
    await desktop.waitForSelector('.finding.missing.nextStep')
    assert(await desktop.locator('.finding.missing.nextStep').evaluate(e=>getComputedStyle(e).backgroundColor==='rgba(0, 0, 0, 0)'))
    assert(await desktop.locator('.finding.missing').first().evaluate(e=>Number(getComputedStyle(e.querySelector('p')).fontWeight)<600))
    rosterFailure=false
    await reset(example)
    await desktop.click('#notesTab')
    const before=saves
    loseAck=true
    await desktop.locator('#notes').pressSequentially('Updated')
    await desktop.click('#closeSide')
    await desktop.waitForFunction(async()=> (await window.loadTest('meeting-v1')).notes.includes('Updated'))
    assert.equal(saves,before+1)
    failReplySave=true
    await desktop.fill('#topic','/topic Choose a venue')
    await desktop.click('#send')
    await desktop.waitForSelector('#unsaved')
    await desktop.waitForSelector('#new:enabled')
    assert.equal(records['meeting-v1'].messages.at(-1).by,'you')
    assert.equal(await desktop.locator('#messages article').count(),8)
    await desktop.click('#exportLocal')
    assert(outs.at(-1).data.includes('The library.') && outs.at(-1).data.includes('Updated'))
    const requests=tasks.length+turns.length
    failReplySave=false
    await desktop.click('#retrySave')
    await desktop.waitForSelector('#unsaved',{state:'hidden'})
    assert.equal(records['meeting-v1'].messages.length,8)
    assert.equal(tasks.length+turns.length,requests)
    assert.deepEqual(records['meeting-v1'].messages.slice(3,7).map(m=>m.phase),['opening','opening','challenge','challenge'])
    for(const text of ['New topic Travel','Review https://example.org/test']){
      if(text.startsWith('Review ')) await desktop.click('#newTopic')
      await desktop.fill('#topic',text)
      await desktop.click('#send')
      await desktop.waitForFunction(async text=>(await window.loadTest('meeting-v1')).messages.some(m=>m.text===text && m.newTopic),text)
      await desktop.waitForSelector('#new:enabled')
      assert.deepEqual(records['meeting-v1'].messages.slice(-5,-1).map(m=>m.phase),['opening','opening','challenge','challenge'])
    }
    console.log('Roster timeout export, neutral placeholders, notes flush, lost ack, final save recovery and three topic boundaries passed')
    for(let i=0;i<24;i++) records['archive-v1-'+(9999999999900+i)+'-'+'a'.repeat(32)]={...example,name:'Preview '+i}
    archiveReads=0
    await desktop.click('#history')
    await desktop.waitForSelector('#archiveList button:has-text("Load more")')
    assert.equal(archiveReads,20)
    await desktop.locator('#archiveList summary').first().click()
    const count=()=>Object.keys(records).filter(key=>key.startsWith('archive-v1-')).length
    const copies=count()
    const del=desktop.getByRole('button',{name:'Delete copy',exact:true})
    await del.click()
    await desktop.getByRole('button',{name:'Cancel deletion'}).click()
    assert.equal(count(),copies)
    await del.click()
    await desktop.getByRole('button',{name:'Permanently delete this saved copy'}).click()
    await desktop.waitForFunction(()=>document.querySelectorAll('#archiveList summary').length===19)
    assert.equal(count(),copies-1)
    await desktop.click('#closeHistory')
    await desktop.click('#notesTab')
    records['meeting-v1'].revision='other-panel'
    await desktop.fill('#notes','Keep local edit')
    await desktop.click('#closeSide')
    await desktop.waitForSelector('#unsaved')
    assert(!await desktop.isVisible('#retrySave'))
    assert.equal(records['meeting-v1'].revision,'other-panel')
    console.log('Archive page bound, cancelled and confirmed deletion, conflicting save lockout passed')
    await phone.waitForSelector('#opening')
    for(const step of ['welcome','pending']){
      chairOverride=step==='welcome'?{step}:{step,name:'Pending',automatic:false,prepared:true}
      if(step==='pending') pollGate=Promise.withResolvers()
      await reset({...example,messages:[{by:'you',text:'Old',at:Date.now()}]})
      await desktop.waitForSelector('#chairSetup[open]')
      if(pollGate) await desktop.waitForSelector('#chairPrimary:disabled')
      await phone.fill('#opening','Start from '+step)
      await phone.tap('#startMeeting')
      if(pollGate){
        assert(await desktop.isDisabled('#closeChair'))
        await desktop.waitForTimeout(200)
        pollGate.resolve()
        pollGate=undefined
      }
      await phone.waitForSelector('#finish:enabled')
      await phone.waitForSelector('#toggleRun',{state:'hidden'})
      assert(!await desktop.isVisible('#chairSetup'))
      assert.equal(records['meeting-v1'].messages[0].text,'Start from '+step)
      await phone.tap('#leave')
      await phone.tap('#leave')
      await phone.waitForSelector('#forget')
      await phone.tap('#forget')
      await phone.waitForSelector('#opening')
    }
    console.log('Untouched automatic welcome and pending chair prompts defer on phone launch')
    await desktop.click('#new')
    await phone.fill('#opening','Keep the phone draft')
    await phone.tap('#startMeeting')
    await phone.waitForSelector('#startHint:has-text("dialog on desktop")')
    await desktop.fill('#question','Hold this question')
    await phone.tap('#startMeeting')
    await phone.waitForSelector('#startHint:has-text("unsent draft")')
    assert.equal(await desktop.inputValue('#question'),'Hold this question')
    assert.equal(await phone.inputValue('#opening'),'Keep the phone draft')
    await desktop.click('#back')
    chairOverride={step:'off'}
    heldView=Promise.withResolvers()
    await reset({...example,people:['codex','claude','gemini']})
    await desktop.fill('#topic','/topic Independent views')
    await desktop.click('#send')
    await desktop.waitForSelector('#status:has-text("2 of 3 received")')
    assert.equal(await desktop.locator('#messages article').count(),3)
    await desktop.click('#stop')
    await desktop.waitForSelector('#again:has-text("Resume views")')
    assert.equal(records['meeting-v1'].messages.length,5)
    assert.deepEqual(records['meeting-v1'].messages.slice(-2).map(m=>m.by),['codex','claude'])
    const total=turns.length
    heldView.resolve({text:'Ignore this late result'})
    heldView=undefined
    await desktop.click('#again')
    await desktop.waitForSelector('#again:has-text("Run missing challenges")')
    assert.deepEqual(turns.slice(total).map(t=>t.agent),['gemini'])
    assert(!JSON.stringify(records).includes('Ignore this late result'))
    await desktop.click('#again')
    await desktop.waitForSelector('#new:enabled')
    assert.ok(await desktop.isHidden('#again'))
    assert.equal(turns.length,total+4)
    console.log('Manual dialogs, desktop and phone drafts, Stop at 2/3, reloadable results and targeted recovery passed')
    roster.states.gemini='signin'
    const interrupted={...example,people:['codex','claude','gemini'],messages:[
      {by:'you',text:'Choose',interrupted:['gemini'],at:995},
      {by:'codex',phase:'opening',text:'One'},{by:'claude',phase:'opening',text:'Two'}]}
    await reset(interrupted)
    await desktop.click('#new')
    await desktop.click('#inviteStatus button:has-text("Remove Gemini")')
    await desktop.waitForSelector('#inviteStatus button',{state:'detached'})
    await desktop.click('#back')
    await desktop.click('#peopleTab')
    await desktop.click('#missing button:has-text("Remove Gemini")')
    await desktop.click('#closeSide')
    await desktop.click('#again:has-text("Run missing challenges")')
    await desktop.waitForSelector('#new:enabled')
    assert.deepEqual(turns.slice(-2).map(t=>t.agent),['codex','claude'])
    assert.deepEqual(records['meeting-v1'].people,['codex','claude'])
    passChallenges=true
    await desktop.fill('#topic','/topic Challenge passes')
    await desktop.click('#send')
    await desktop.waitForSelector('#new:enabled')
    assert(records['meeting-v1'].messages.slice(-2).every(m=>m.passedChallenge))
    await desktop.reload()
    await desktop.waitForSelector('body:not([inert]) #new:enabled')
    assert.ok(await desktop.isHidden('#again'))
    const paid=turns.length
    const restored=structuredClone(records['meeting-v1'])
    restored.messages.push({by:'you',text:'What about backups?',dispatch:{debate:false,people:['codex','claude']}})
    await reset(restored)
    await desktop.click('#again')
    await desktop.waitForSelector('#new:enabled')
    assert.equal(turns.length,paid+2)
    assert(turns.slice(paid).every(t=>t.prompt.includes('The library.') && t.prompt.includes('live group chat')))
    console.log('Unanswered follow-up in restored debate uses two context-aware chat turns')
    const countBefore=tasks.length+turns.length
    chairOverride=undefined
    await reset({...example,chairId:bot.id,messages:[example.messages[0],
      {by:'chair',chairName:'Atlas',text:'Check',error:true,chairRetry:{purpose:'guide',botId:bot.id,
        check:{requestId:randomUUID(),headerId:randomUUID()}}}]})
    await desktop.click('#guide:has-text("Check late reply")')
    await desktop.waitForSelector('#guide:has-text("Ask Atlas")')
    assert.equal(tasks.length+turns.length,countBefore)
    assert(!records['meeting-v1'].messages.at(-1).chairRetry)
    console.log('Draft and People removal, remaining challenges, saved all-pass batch and terminal chair check passed')
    assert.deepEqual(errors,[])
    assert.ok(closedBriefs>0 && closedOptions>0,'default views were not exercised')
    console.log('Default views opened through their own controls · closed discussion '+closedBriefs+', closed meeting options '+closedOptions)
  }
  catch (e) {
    console.log('State', tasks.length, turns.length, errors, await desktop.textContent('#notice').catch(() => ''))
    throw e
  }
  finally {
    close()
    await browser.close()
  }
}
run(true).then(()=>process.argv.some(arg=>['--recovery','--execution'].includes(arg))?undefined:run()).catch(error => { console.error(error); process.exitCode = 1; })
