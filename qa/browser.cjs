// Real desktop panel and loopback phone tab. All Orca, AI, speech and web responses are fixtures.
const { stripTypeScriptTypes } = require('node:module'), { readFileSync } = require('node:fs')
const assert = require('node:assert/strict'), { randomUUID } = require('node:crypto')
const { mobileController } = require('../src/mobile.ts')
const { consultChair } = require('../src/chair.ts')
const { chromium } = require('playwright')

async function run() {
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
  let receipt
  const cli = async (args) => {
    switch (args[1]) {
      case 'list': return { bots: [bot] }
      case 'chats': return { bot: bot.name, chats: [{ id: session, home: true, homeOf: 'owner', closed: false }] }
      case 'read': return { ...chat, state: entries.at(-1)?.kind === 'error' ? undefined : 'done', entries: entries.slice(-Number(args.at(-1))) }
      case 'show': return { ...chat, places: [{ ...chat, hostId: 'local', agent: 'codex', state: 'done' }] }
      case 'send':
        tasks.push(args[3])
        receipt = { requestId: randomUUID(), orcaSessionId: session }
        entries.push({ kind: 'message', role: 'user', text: args[3] })
        return { status: 'accepted', receipt }
      case 'wait': {
        const fail = tasks.length % 2 === 1
        entries.push(fail ? { kind: 'error', text: 'Another Codex window, terminal or chat has this conversation open. hidden diagnostic' } : { kind: 'message', role: 'assistant', text: '[[settled]] Recommendation - Library\nNext step - Reserve the room.' })
        return { ...receipt, status: 'done', outcome: fail ? 'failed' : 'success', turn: 'own' }
      }
      default: throw Error('Unexpected CLI')
    }
  }
  let holdChairSave
  const storage = {
    get: async key => structuredClone(records[key]),
    set: async (key,value) => {
      if(holdChairSave && key==='meeting-v1' && value.messages.at(-1)?.by==='chair'){
        const gate=holdChairSave
        holdChairSave=undefined
        gate.started.resolve()
        await gate.release.promise
      }
      records[key] = structuredClone(value)
      storageListeners.forEach(f=>f({key}))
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
  require('../src/meetingStore.ts').registerMeetingStore(orca)
  const notesUrls=[]
  let listings=0, checks=0
  const installed=JSON.parse(readFileSync('orca-plugin.json','utf8')).version
  require('../src/updates.ts').registerUpdates(orca,async()=>{
    checks++
    return {plugins:[{id:'sotamachine.roundtable',releases:[{version:'0.1.10'}]}]}
  },Date.now,async()=>{listings++;return true})
  const close = mobileController(orca, async (args) => {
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
      if(n==='room.pasteText'){pasteReads++;return {text:pasteText}}
      if (handlers[n])
        return handlers[n](i, { panel: { id: 'test', contributionId: 'roundtable' }, signal: new AbortController().signal })
      if (n === 'room.roster')
        return roster
      if (n === 'room.chairStatus')
        return { ready: true, message: 'Ready and idle.' }
      if (n === 'room.chairSetup')
        return { step: 'linked', enabled: true, automatic: true, available: true, bot }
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
        return { text: 'The library.' }
      }
      if (n === 'room.chair')
        return consultChair(i, new AbortController().signal, cli)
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
    await desktop.waitForSelector('#updateNotice')
    assert.equal(await desktop.title(),'Parallax')
    assert.equal(await desktop.textContent('.mast .brand'),'Parallax')
    assert.equal(await desktop.textContent('#updateTitle'),'Update available · v0.1.10')
    assert.equal(await desktop.textContent('#installedVersion'),'Parallax v'+installed)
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
    assert.equal(await phone.title(),'Parallax · Start')
    assert((await phone.textContent('.brand')).includes('Parallax'))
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
    await phone.tap('#startMeeting')
    await phone.waitForSelector('text=Retry chair')
    await desktop.waitForSelector('text=Retry Atlas')
    assert.equal(turns.length, 4)
    assert.equal(tasks.length, 1)
    assert(turns.every(t => t.prompt.includes('Focus Mode')))
    assert(tasks[0].includes('Focus Mode'))
    assert(!(await phone.textContent('body')).includes('hidden diagnostic'))
    await phone.tap('#toggleRun')
    await phone.waitForSelector('text=Decision reached')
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
    await phone.waitForSelector('text=Decision reached')
    assert.equal(tasks.length, 2)
    assert.equal(turns.length, 4)
    console.log('Rejoin without replay passed')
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
    await desktop.waitForSelector('text=8 requests')
    await desktop.fill('#unitCost', '0.05')
    await desktop.click('#saveRate')
    await desktop.waitForSelector('text=$0.40 estimated')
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
    await desktop.locator('[aria-label="Read aloud"]').first().click()
    assert.equal(speech.at(-1).action,'speak')
    assert.equal(tasks.length, 4)
    assert.equal(turns.length, 4)
    await desktop.click('#new')
    await desktop.fill('#question','First')
    const question=await startMic('#dictateQuestion')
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
    assert.equal(await desktop.inputValue('#newFormat'), 'debate')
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
    assert.equal(turns.length, 8)
    assert(turns.slice(4).every(t => t.prompt.includes('There are 12 chairs') && !t.prompt.includes('Private raffle') && t.access === 'chat'))
    assert(tasks[4].includes('There are 12 chairs'))
    assert.equal(records['meeting-v1'].messages.at(-1)?.by,'chair')
    assert.equal(records['meeting-v1'].usage.reduce((n, r) => n + r.requests, 0), 5)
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
    await desktop.click('#presets summary')
    await desktop.selectOption('#boardChoice', 'Library advisors')
    await desktop.click('#applyBoard')
    assert(!await desktop.isVisible('#draftProject'))
    await desktop.fill('#question', 'An unrelated meeting')
    await desktop.click('#start')
    await desktop.waitForSelector('text=Ask Atlas')
    assert.equal(turns.length, 12)
    assert(!turns.at(-1).prompt.includes('12 chairs') && !tasks.at(-1).includes('12 chairs'))
    assert.deepEqual(errors, [])
    console.log('Project opt-in and isolation, board persistence, costs, export and simulated voice passed')
    // Account refresh with a pending addressed draft on desktop and the phone menu open.
    roster.states.gemini = 'ready'
    // Leave room for the desktop exchange and one last phone question to Atlas.
    const { capacity } = require('../src/meeting.ts')
    const messages=Array.from({length:capacity-5},(_,i)=>({by:i%2?'codex':'you',text:'Review the proposal '+i,at:123+i}))
    const passage='Next action — Reserve the reading room for two hours. Ask the librarian whether visitors can arrive early to help with the tables and chairs.'
    messages[messages.length-2]={by:'chair',chairName:'Atlas',at:1234,text:'Before.\n\n'+passage+'\n\nAfter.'}
    const points=['Codex, the library may be too small.','The latest count includes 72 guests and the reading room seats only 40, even with the additional benches.','I would change my mind if we could use the main hall.']
    messages[messages.length-3]={by:'antigravity',phase:'challenge',at:1233,text:points.join(' ')}
    records['meeting-v1'] = { people: ['codex', 'claude', 'gemini'], web: true, messages }
    await desktop.reload()
    await desktop.waitForSelector('#topic:enabled')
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
    const draft = 'Review https://example.org/'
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
    assert(await desktop.isDisabled('#send'))
    await desktop.press('#topic', 'Enter')
    await desktop.evaluate(() => document.querySelector('#composer').requestSubmit())
    assert.equal(await desktop.inputValue('#topic'), draft)
    assert.equal(turns.length, 12)
    await desktop.selectOption('#to', 'gemini')
    await desktop.click('#send')
    await desktop.waitForSelector('text=Retry Atlas')
    assert.deepEqual(turns.slice(12).map(t => t.agent), ['gemini'])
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
    assert.equal(turns.length,13)
    await desktop.click('#topicVoice .accept')
    complete({text:'Spoken words'})
    await desktop.waitForFunction(()=>document.querySelector('#topic').value==='Keep this draft Spoken words')
    assert(await desktop.isEnabled('#topic'))
    assert(await desktop.isDisabled('#dictate'))
    assert(await desktop.isDisabled('#send'))
    assert(!JSON.stringify(records).includes('Keep this draft'))
    assert.deepEqual(errors,[])
    console.log('Recorder visibility, navigation, playback and concurrent phone reply passed')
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
run().catch(error => { console.error(error); process.exitCode = 1; })
