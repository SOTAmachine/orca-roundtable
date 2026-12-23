// A brand-new user with empty storage: welcome, chairman, advisors and the first Start, on the desktop
// panel and the phone Start tab. The setup code is real. Orca, its bots and every reply are invented.
const {chromium}=require('playwright')
const {readFileSync,mkdirSync}=require('node:fs')
const {stripTypeScriptTypes}=require('node:module')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const assert=require('node:assert/strict')
const {registerMeetingStore}=require('../src/meetingStore.ts')
const {mobileController}=require('../src/mobile.ts')
const {setupChair,listChairs}=require('../src/chair.ts')
const {apiIds,chairIdentity,ids,names}=require('../src/protocol.ts')

const out=process.env.SETUP_PREVIEW_DIR || join(tmpdir(),'nexus-setup-previews')
mkdirSync(out,{recursive:true})
const uuid=n=>`${String(n).repeat(8)}-1111-4111-8111-111111111111`
const bot=(n,name,extra={})=>({id:uuid(n),name,agent:'claude',paused:false,chats:{home:true},linked:[],specialty:'',...extra})
const willow=bot(1,'Willow',{linked:['garden','library'],specialty:'Plans my week'}),ember=bot(2,'Ember',{paused:true})
const juniper=bot(3,'Juniper',{agent:'codex'}),rook=bot(4,'Rook',{server:{name:'Studio'}})

module.exports=async function(){
  const browser=await chromium.launch({headless:true,executablePath:process.env.ROUNDTABLE_CHROMIUM||undefined})
  const desktop=await browser.newPage({viewport:{width:465,height:820},colorScheme:'dark'})
  const phone=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,colorScheme:'dark'})
  const errors=[],handlers={},listeners=[],panel={id:'test',contributionId:'roundtable'}
  for(const page of [desktop,phone]){page.setDefaultTimeout(9000);page.on('pageerror',e=>errors.push(e.message))}
  let records={},bots=[],down=false,screens,closed=new Set(),failing=[],calls=[]
  // A computer where only the named tools were ever set up.
  const only=states=>({...Object.fromEntries(ids.map(id=>[id,apiIds.includes(id)?'connect':'missing'])),...states})
  const ready=only({codex:'ready',claude:'ready'}),roster={states:{...ready},synced:true,deepSeekInOrca:false}
  const storage={get:async k=>structuredClone(records[k] ?? null),delete:async k=>{delete records[k]},
    set:async(k,v)=>{records[k]=structuredClone(v);listeners.forEach(f=>f({key:k}))},onDidChange:f=>{listeners.push(f);return {dispose(){}}}}
  const orca={storage,panels:{handle:(name,f)=>handlers[name]=f,
    post:(name,data)=>void desktop.evaluate(([n,p])=>window.events[n]?.(p),[name,data]).catch(()=>{})}}
  // Any other command would be a message or a change to a bot, so it fails the check.
  async function cli(args){
    calls.push(args[0]+' '+args[1])
    if(args[0]==='bot' && down) throw Error('private diagnostic')
    if(args[0]==='bot' && args[1]==='list') return {bots:structuredClone(bots)}
    if(args[0]==='bot' && args[1]==='chats'){
      const id=args[3]
      return {bot:bots.find(b=>b.id===id)?.name,chats:[{id,home:true,homeOf:'owner',closed:closed.has(id)}]}
    }
    if(args[0]==='computer'){
      const rows=screens?.shift()
      if(!rows) throw Error('Window not found')
      return {snapshot:{window:{id:'main'},treeText:rows.join('\n')}}
    }
    if(args[0]==='tab' && args[1]==='show') return {tab:{worktreeId:'test'}}
    if(args[0]==='tab' && args[1]==='create'){await phone.goto(args[args.indexOf('--url')+1]);return {browserPageId:'page'}}
    throw Error('Unexpected command '+args.slice(0,2).join(' '))
  }
  // Orca's New bot window as the desktop controls see it, up to but never including Create.
  function newBotWindow(name){
    const form=(a,b)=>['31 dialog New bot','32 heading New bot','35 edit Name'+a+', Secondary Actions: SetValue','36 edit Identity'+b+', Secondary Actions: SetValue',
      '39 text Local Windows','45 button Link to a project, Secondary Actions: Expand','46 button Create']
    screens=[['0 window Orca','21 button Workspaces'],['36 text Bots','40 button New bot or group, Secondary Actions: Expand'],
      ['31 menu New bot or group','32 menu item New bot, Secondary Actions: Expand'],form('',''),form(' '+name,''),form(' '+name,' '+chairIdentity(name))]
  }
  registerMeetingStore(orca,require('./execution.cjs')().cli)
  const close=mobileController(orca,cli,async()=>structuredClone(roster),async()=>({models:[]}))
  const text=id=>desktop.innerText(id)
  const shot=async(name,page=desktop)=>{
    // Let button colours finish changing.
    await page.waitForTimeout(250)
    await page.screenshot({path:join(out,(page===phone?'phone-':'desktop-')+name+'.png')})
  }
  const step=heading=>desktop.waitForFunction(t=>document.querySelector('#chairSetup[open] #chairHeading')?.textContent===t,heading)
  const press=name=>desktop.locator('#chairSetup').getByRole('button',{name,exact:true}).click()
  const reload=async()=>{await desktop.goto('http://fixture.test/panel.html');await desktop.waitForSelector('dialog[open]')}
  // Brand-new: nothing saved at all.
  const fresh=async(list=[])=>{records={};bots=list;down=false;screens=undefined;closed.clear();calls=[];await reload();await step('Welcome to Nexus')}
  const linked=()=>records['chairman-v1']?.step==='linked' ? records['chairman-v1'].bot.name : undefined
  const connected=async name=>{
    await desktop.waitForSelector('#setup[open]')
    assert.equal(linked(),name)
    assert.equal(await text('#newChairHint'),name+' will chair this meeting.')
    assert(calls.every(call=>['bot list','bot chats','computer get-app-state','computer click','computer perform-secondary-action','computer set-value'].includes(call)),calls.join())
  }
  const says=(id,pattern)=>desktop.waitForFunction(([i,p])=>new RegExp(p).test(document.querySelector(i).textContent),[id,pattern])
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
      const signal=new AbortController().signal
      if(name==='room.chairSetup') return setupChair(storage,input,signal,cli)
      if(name==='room.chairBots') return listChairs(signal,cli)
      if(name==='room.roster') return structuredClone(roster)
      if(name==='room.openAccounts') return true
      if(name==='room.updates') return {installed:'0.1.9',nextCheck:Date.now()+60000,laterUntil:0}
      if(name==='room.models') return {models:[],source:'suggested'}
      if(name==='room.reply') return failing.includes(input.agent)?{error:names[input.agent]+' exited (1). Sign in to '+names[input.agent]+' again, then retry.'}:{text:'Saturday morning suits most families.'}
      if(name==='room.chair') return {name:linked(),text:'[[settled]] Recommendation - Saturday morning.\nNext action - Ask the library for the room.'}
      if(handlers[name]) return handlers[name](input,{panel,signal})
      return {}
    })
    await desktop.addInitScript(()=>{
      window.events={}
      window.orca={files:{},storage:{get:window.read,set:window.store,keys:window.keys},plugin:{request:(name,input)=>window.bridge(name,input),on:(name,f)=>{window.events[name]=f}}}
    })

    // Someone with bots already: pick one, connected by its ID in one click.
    await fresh([willow,ember,juniper,rook])
    await shot('1-welcome')
    await press('Yes, set it up')
    await step('Choose your chairman')
    await desktop.waitForSelector('#chairBots button')
    assert.deepEqual((await desktop.locator('#chairBots strong').allInnerTexts()),['Willow','Juniper'])
    assert.equal(await text('#chairExtra'),'Not available: Ember is paused in Orca, Rook is on another server.')
    assert.match(await text('#chairPreferences'),/keeps its own instructions, projects and permissions, and meeting text can stay in its Home Chat/)
    await shot('2-pick-a-bot')
    await desktop.setViewportSize({width:320,height:640})
    assert.equal(await desktop.evaluate(()=>{const d=document.querySelector('#chairSetup');return d.scrollWidth>d.clientWidth}),false,'The list fits a narrow panel')
    await shot('2-pick-a-bot-narrow')
    await desktop.setViewportSize({width:465,height:820})
    await desktop.click('#chairBots button:has-text("Willow")')
    await connected('Willow')
    assert.equal(records['chairman-v1'].bot.id,willow.id)
    await shot('3-connected')
    // The link survives a restart, even when the bot is renamed, and nothing asks again.
    bots[0]={...willow,name:'Willow Two'}
    await reload()
    await connected('Willow Two')
    assert.equal(records['chairman-v1'].bot.id,willow.id)

    // The bot vanishes between the list and the click, or was never opened. Setup says so and stays usable.
    await fresh([willow,juniper])
    await press('Yes, set it up')
    await desktop.waitForSelector('#chairBots button')
    bots=[juniper]
    await desktop.click('#chairBots button:has-text("Willow")')
    await says('#chairError','no longer available in Orca')
    assert.deepEqual((await desktop.locator('#chairBots strong').allInnerTexts()),['Juniper'])
    closed.add(juniper.id)
    await desktop.click('#chairBots button')
    await says('#chairError','^Open Juniper’s Home Chat in Orca once')
    closed.clear()
    await desktop.click('#chairBots button:enabled')
    await connected('Juniper')

    // Typing the name of an existing bot offers it. A paused one says what to do.
    await fresh([willow,ember])
    await press('Yes, set it up')
    await desktop.waitForSelector('#chairBots button')
    await press('Create a new bot')
    await desktop.fill('#chairName','ember')
    await press('Open in Orca')
    await says('#chairError','already have a bot called ember, but it is paused in Orca')
    assert.equal(await desktop.isVisible('#useMatch'),false)
    await desktop.fill('#chairName','willow')
    await press('Open in Orca')
    await desktop.waitForSelector('#useMatch:visible')
    assert.equal(await text('#chairError'),'You already have a bot called Willow.')
    await shot('4-name-already-used')
    await press('Use Willow')
    await connected('Willow')

    // No bots: straight to creating one. Orca's window opens and the new bot connects by itself.
    await fresh()
    await press('Yes, set it up')
    await step('Name your chairman')
    await shot('5-no-bots')
    await press('Open in Orca')
    await says('#chairError','Enter a name')
    await desktop.fill('#chairName','Atlas')
    newBotWindow('Atlas')
    await press('Open in Orca')
    await step('Click Create in Orca')
    assert.equal(await desktop.isVisible('#chairPurpose'),false)
    await shot('6-window-opened')
    bots=[bot(5,'Atlas',{specialty:'I reworded this'})]
    await connected('Atlas')

    // Orca's window does not open, then setup is closed halfway. Coming back shows steps that still work.
    await fresh()
    await press('Yes, set it up')
    await step('Name your chairman')
    await desktop.fill('#chairName','Atlas')
    await press('Open in Orca')
    await step('Finish setup in Orca')
    assert(await desktop.isVisible('#chairPurpose'))
    await shot('7-window-did-not-open')
    await desktop.click('#closeChair:enabled')
    await desktop.waitForSelector('#setup[open]')
    await reload()
    await step('Finish setup in Orca')
    // The bot got another name in Orca. Start over lists it.
    bots=[bot(6,'Atlas the Second')]
    await desktop.click('#chairSecondary:has-text("Start over"):enabled')
    await desktop.click('#chairBots button:has-text("Atlas the Second")')
    await connected('Atlas the Second')

    // Orca cannot be reached while listing. Try again, then change your mind and skip.
    await fresh([willow])
    down=true
    await press('Yes, set it up')
    await says('#chairError','could not get your bots from Orca')
    assert(!(await text('#chairSetup')).includes('private'))
    down=false
    await press('Try again')
    await desktop.waitForSelector('#chairBots button')
    await press('Back')
    await press('No thanks')
    await desktop.waitForSelector('#setup[open]')
    assert.deepEqual(records['chairman-v1'],{step:'off'})
    await desktop.click('#back')
    // Later, from Advisors: straight to the list. A deleted bot can be replaced from Manage.
    await desktop.click('#peopleTab')
    await desktop.click('#manageChair')
    await desktop.click('#chairBots button')
    await desktop.waitForSelector('#chairSetup',{state:'hidden'})
    bots=[juniper]
    await desktop.click('#syncPeople')
    await says('#chairHint','^Unavailable')
    assert.equal(linked(),'Willow')
    await desktop.click('#manageChair')
    await press('Disconnect')
    await desktop.click('#chairBots button:has-text("Juniper")')
    await desktop.waitForSelector('#chairSetup',{state:'hidden'})
    assert.equal(linked(),'Juniper')

    // No advisor is ready: one not installed, one signed out. Both the panel and the phone say what to do.
    roster.states=only({claude:'signin'})
    await fresh()
    await press('No thanks')
    await desktop.waitForSelector('#setup[open]')
    await desktop.fill('#question','Which day suits the book swap?')
    assert.equal(await text('#startHint'),'A meeting needs two advisors. Choose one under Advisors or More providers to connect it.')
    assert(await desktop.isDisabled('#start'))
    await shot('8-no-advisors')
    await desktop.click('#inviteMore .codex, #invite .codex')
    await says('#accountInstructions','could not find Codex on this computer')
    await says('#accountStatus','^After installing it')
    assert.equal(await desktop.isVisible('#openAccounts'),false)
    await shot('9-not-installed')
    await desktop.click('#closeAccountHelp')
    await desktop.click('#inviteMore .claude, #invite .claude')
    await says('#accountInstructions','Sign in to Claude')
    await says('#accountStatus','^After signing in')
    assert(await desktop.isVisible('#openAccounts'))
    await desktop.click('#closeAccountHelp')
    await desktop.fill('#question','')
    await handlers['room.phone']({action:'enable'},{panel,signal:new AbortController().signal})
    await phone.waitForSelector('#opening')
    await phone.waitForSelector('#startHint:has-text("On your computer, open Nexus")')
    await shot('1-no-advisors',phone)
    // The person connects both and refreshes on the phone. A chairman picked on the desktop shows too.
    roster.states={...ready}
    bots=[willow]
    await setupChair(storage,{action:'pick',id:willow.id,automatic:true},new AbortController().signal,cli)
    await phone.tap('#refreshOptions')
    await phone.waitForSelector('#chair:has-text("Willow")')
    for(const box of await phone.locator('#seats input').all()) if(!await box.isChecked()) await box.check()
    assert.equal(await phone.innerText('#startHint'),'')
    await phone.fill('#opening','Which day suits the book swap?')
    await shot('2-ready',phone)
    await reload()
    await phone.tap('#startMeeting:enabled')
    await phone.waitForSelector('#chat .message, #chat article',{state:'attached'})
    await desktop.waitForSelector('#new:enabled')
    assert.equal(records['meeting-v1'].messages[0].text,'Which day suits the book swap?')
    assert.equal(records['meeting-v1'].chairId,willow.id)
    await shot('3-first-meeting',phone)

    // Defaults avoid a tool that would need Full tools. A signed-out tool in the first meeting says so and can be retried.
    roster.states=only({claude:'ready',cursor:'ready'})
    await fresh()
    await press('No thanks')
    await desktop.waitForSelector('#setup[open]')
    assert.match(await text('#optionsSummary'),/^1 advisor · /)
    assert.match(await text('#startHint'),/^Invite at least two advisors/)
    roster.states.codex='ready'
    await fresh()
    await press('No thanks')
    await desktop.waitForSelector('#setup[open]')
    assert.match(await text('#optionsSummary'),/^2 advisors/)
    failing=['codex']
    await desktop.fill('#question','Which day suits the book swap?')
    await desktop.click('#start:enabled')
    await desktop.waitForSelector('#messages article:has-text("Sign in to Codex again")',{state:'attached'})
    await desktop.waitForSelector('#new:enabled')
    assert.deepEqual(records['meeting-v1'].people,['codex','claude'])
    await says('#notice','Sign in to Codex again')
    await shot('10-signed-out-in-meeting')
    failing=['codex','claude']
    await fresh()
    await press('No thanks')
    await desktop.fill('#question','Which day suits the book swap?')
    await desktop.click('#start:enabled')
    await says('#notice','two advisors to finish.*Sign in to Codex again.*Sign in to Claude again')
    await desktop.waitForSelector('#new:enabled')
    await shot('11-both-signed-out')
    failing=[]
    for(const name of ['Codex','Claude']){
      await desktop.click('#retries button:has-text("Retry '+name+'"):enabled')
      await desktop.waitForSelector('#messages article.'+name.toLowerCase()+':has-text("Saturday morning")',{state:'attached'})
      await desktop.waitForSelector('#new:enabled')
    }
    await shot('12-recovered')
    assert.deepEqual(errors,[])
    console.log('First setup passed: pick, vanished, same name, no bots, window not opening, closed halfway, Orca unreachable, replaced bot, no advisors, signed out and first Start on desktop and phone')
  }catch(error){
    await shot('failure').catch(()=>{})
    throw error
  }finally{close();await browser.close()}
}
if(require.main===module) module.exports().then(()=>console.log('Pictures: '+out),error=>{console.error(error);process.exitCode=1})
