// Visual pass on isolated fixtures: the typed-in reveal and the look of the desktop panel and the phone tab.
// Real panel and loopback phone page with synthetic providers. No app connection, model, external page,
// live meeting or stored user data. VISUAL_STAGE=before only takes the pictures, so the same script records
// the earlier look on earlier code. Pictures go to VISUAL_DIR or a temporary folder.
const {chromium}=require('playwright')
const {readFileSync,mkdirSync}=require('node:fs')
const {stripTypeScriptTypes}=require('node:module')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const assert=require('node:assert/strict')
const {registerResearch}=require('../src/researchWorker.ts')
const {materialClaims}=require('../src/evidenceReview.ts')
const {readNexusComparison}=require('../src/nexusMetadata.ts')
const {registerMeetingStore}=require('../src/meetingStore.ts')
const {openViewer}=require('../src/mobile.ts')
const {phoneOptions}=require('../src/phone.ts')
const {restore}=require('../src/meeting.ts')

const stage=process.env.VISUAL_STAGE==='before'?'before':'after'
const checks=stage==='after'
const out=process.env.VISUAL_DIR || join(tmpdir(),'nexus-visual-pass')
mkdirSync(out,{recursive:true})
const shots=[]
async function shot(page,name){
  const path=join(out,stage+'-'+name+'.png')
  await page.screenshot({path})
  shots.push(path)
}
const people=['codex','claude']
const bot={name:'Atlas',id:'atlas',agent:'codex'}
const key='meeting-v1'
const today=new Date().toISOString().slice(0,10)
const release='https://github.com/SOTAmachine/orca-roundtable/releases/tag/v1.2.3'
const listing='https://raw.githubusercontent.com/stablyai/orca-community-plugins/main/orca-catalog.json'
const github='https://api.github.com/repos/SOTAmachine/orca-roundtable/releases/latest'
const trial='Is next week a good time for the reading room to update Nexus, its discussion plugin for Orca, to its newest stable release? Weigh the official SOTAmachine/orca-roundtable GitHub release against the Orca community catalog, then say update or wait. Give dates for your sources and name the gaps.'
const kindOf=prompt=>prompt.includes('independent evidence reviewer')?'review':prompt.includes('read-only public fact checker')?'recheck':
  prompt.includes('Test that recheck')?'retest':prompt.includes('Anonymous peer review')?'challenge':prompt.includes('Final position round')?'position':'opening'
const rows=(prompt,tag)=>prompt.split('\n').filter(line=>new RegExp('^'+tag+'\\d+ ').test(line))
  .map(line=>({id:line.slice(0,line.indexOf(' ')),...JSON.parse(line.slice(line.indexOf(' ')+1))}))
// The live-shape fixture: advisor replies in markdown with inline links, reviewed claims that stayed reported,
// a blocked run and a tagged recommendation. Synthetic text only.
const codexText='**Facts:** [GitHub\'s latest stable release, Dec 18, 2026]('+release+') and the [community catalog, checked Dec 18, 2026]('+listing+') both list Nexus v1.2.3. '+
  'The `orca-plugin.json` manifest in the tagged release declares **minimum Orca host 0.9.4**, which is older than the host most installs run today. '+
  'Risk: the release notes mention a one-time migration of saved meetings that runs on first start and cannot be undone without a backup of the meeting store taken beforehand, so anyone who skips the backup has no supported way back to the previous version if the migration goes wrong. '+
  '_Recommendation:_ I would upgrade after a backup.'
const claudeText='## What I found\n\n- The [catalog entry]('+listing+') was last updated on Dec 18, 2026 and lists **1.2.3** as the newest version.\n'+
  '- The release assets were published by the __SOTAmachine__ account, see '+release+'.\n'+
  '- Version 1.2.2 remains listed in the catalog history as the previous release.\n\n**My view:** upgrade once the backup restores cleanly.'
const chairText='Recommendation - Upgrade Nexus to 1.2.3 this week, after exporting the meeting store. The two sources agree on the version.\n'+
  'Supporting evidence - GitHub and the catalog both list 1.2.3. The migration takes under a minute on a typical install. Earlier archives were tested against the new format. The previous version can be reinstalled from the catalog at any time.\n'+
  'Unresolved questions - Whether the one-time migration has been tested on archives older than 1.0.\n'+
  'Next action - Export the meeting store, then upgrade one machine first.'
const liveShape=()=>{
  const messages=[
    {by:'you',text:trial,at:Date.UTC(2026,11,18,14,0),dispatch:{people,debate:true}},
    {by:'codex',phase:'opening',searched:true,at:Date.UTC(2026,11,18,14,1),text:codexText},
    {by:'claude',phase:'opening',searched:true,at:Date.UTC(2026,11,18,14,1),text:claudeText},
    {by:'codex',phase:'challenge',at:Date.UTC(2026,11,18,14,2),text:'I agree with the version. The migration risk is the open point.'},
    {by:'claude',phase:'challenge',at:Date.UTC(2026,11,18,14,2),text:'Agreed. Nobody here has checked the migration on old archives.'},
    {by:'chair',chairName:'Atlas',phase:'synthesis',outcome:'research',at:Date.UTC(2026,11,18,14,4),text:chairText}]
  const findings=materialClaims({people,messages,models:{}}).map(c=>({state:'reported',kind:c.kind,by:c.by,agent:c.agent,message:c.message,claim:c.text}))
  return {sessionId:'live-shape',length:'adaptive',format:'debate',messages,
    review:{status:'partial',reviewers:['Claude','Codex'],note:'No current public source addressed these claims.',findings},
    adaptive:{round:2,phase:'stopped',stop:'blocked',reason:'The chair reply states something no confirmed source supports. No decision is recorded.',ms:184000,
      requests:{used:10,ceiling:13,discussion:4,review:2,recheck:1,challenge:1,chair:2}}}
}
// What a reader sees of an advisor message while it is being written: the text of every part already revealed.
const visible=`(article=>{const p=article.querySelector('p').cloneNode(true);p.querySelectorAll('.unwritten').forEach(e=>e.remove());return p.textContent})`
// Markup the renderer turns into bold, code, headings and links. None of it may ever be on screen as characters.
const raw=/\*\*|`|\]\(|^#{1,6} /m

async function desktop(browser,width,height,options={}){
  const name='desktop-'+width+(options.scheme==='light'?'-light':'')+(options.reduced?'-reduced-motion':'')
  const page=await browser.newPage({viewport:{width,height},colorScheme:options.scheme??'dark',reducedMotion:options.reduced?'reduce':'no-preference'})
  page.setDefaultTimeout(8000)
  const errors=[],replies=[]
  page.on('pageerror',e=>errors.push(e.message))
  const records={},handlers={}
  const api={storage:{get:async k=>structuredClone(records[k]),set:async(k,v)=>{records[k]=structuredClone(v)}},
    panels:{handle:(name,handler)=>handlers[name]=handler}}
  registerMeetingStore(api,async()=>{throw Error('Execution is out of scope')})
  registerResearch(api,async()=>{throw Error('No model search is expected')},signal=>readNexusComparison(signal,async url=>Response.json(url===github?
    {tag_name:'v1.2.3',draft:false,prerelease:false,html_url:release,published_at:today+'T00:00:00Z'}:
    {plugins:[{id:'sotamachine.roundtable',releases:[{version:'1.2.3',publishedAt:today}]}]})))
  // gate holds everything after the opening views, so the meeting can be looked at while requests are in flight.
  let gate,slow
  async function reply(input){
    const kind=kindOf(input.prompt)
    replies.push({agent:input.agent,kind})
    if(kind==='opening'){
      if(slow) await slow.promise
      return {text:input.agent==='codex'?codexText:claudeText,searched:input.access==='web'}
    }
    if(gate) await gate.promise
    if(kind==='position') return {text:'I recommend a backup first.'}
    if(kind==='challenge') return {text:'I agree on the backup. I would still rehearse the rollback first.'}
    if(kind==='review') return {text:JSON.stringify(rows(input.prompt,'C').map(c=>({claim:c.id,verdict:'none'})))}
    if(kind==='recheck') return {searched:true,text:'[]'}
    return {text:'The source is the official repository and it is dated today.'}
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
  await page.exposeFunction('bridge',async(name,input)=>{
    if(handlers[name]) return handlers[name](input,{panel:{id:'test',contributionId:'roundtable'},signal:new AbortController().signal})
    if(name==='room.roster') return {states:{codex:'ready',claude:'ready'},synced:true,deepSeekInOrca:false}
    if(name==='room.chairSetup') return {step:'linked',enabled:true,automatic:true,available:true,bot}
    if(name==='room.chairStatus') return {ready:true,message:'Idle'}
    if(name==='room.mobile') return {active:false}
    if(name==='room.phone') return {enabled:false,ready:false}
    if(name==='room.mobileActivity') return true
    if(name==='room.mobileClaim') return undefined
    if(name==='room.updates') return {installed:'0.3.6',nextCheck:Date.now()+60000,laterUntil:0}
    if(name==='room.reply') return reply(input)
    if(name==='room.chair'){
      if(gate) await gate.promise
      return {name:'Atlas',text:chairText}
    }
    errors.push(name)
    throw Error(name)
  })
  await page.addInitScript(()=>{
    window.orca={shell:{openExternal:async()=>{}},storage:{get:window.read,keys:window.keys,set:window.write},plugin:{on(){},request:(name,input,options)=>{
      const pending=window.bridge(name,input)
      if(!options?.signal) return pending
      return Promise.race([pending,new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}))])
    }}}
  })
  const ready=()=>page.waitForSelector('body:not([inert]):not(.busy) #topic:enabled')
  const advisors=()=>page.locator('#messages article:not(.you)')

  // 1. The new meeting dialog.
  records[key]={sessionId:'visual-'+width,people,chairId:bot.id,autoChair:true,web:true,messages:[],notes:''}
  await page.goto('http://fixture.test/panel.html')
  await page.waitForSelector('#setup[open]')
  await page.fill('#question',trial)
  await page.waitForSelector('#start:enabled')
  await shot(page,name+'-new-meeting')

  // 2. A meeting in progress. Both opening requests are out. The two views are published together.
  gate=Promise.withResolvers()
  slow=Promise.withResolvers()
  if(checks) await page.evaluate(visible=>{
    // Every frame: what is on screen of each advisor message, and whether the status line and Stop are there.
    window.frames=[]
    const read=new Function('return '+visible)()
    const tick=()=>{
      window.frames.push({at:performance.now(),texts:[...document.querySelectorAll('#messages article:not(.you)')].map(read),
        status:document.getElementById('status').textContent,stop:!document.getElementById('stop').hidden,
        writing:document.getElementById('writing')?.innerText ?? ''})
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  },visible)
  await page.click('#start')
  await page.waitForFunction(()=>!document.getElementById('setup').open && document.querySelectorAll('#messages article').length===1)
  await page.waitForFunction(()=>!document.getElementById('stop').hidden && document.getElementById('status').textContent)
  await page.waitForTimeout(700)
  await shot(page,name+'-mid-meeting-writing')
  if(checks){
    assert.deepEqual((await page.locator('#writing .writer').allInnerTexts()).map(t=>t.replace(/\s+/g,' ').trim()),['Codex is writing…','Claude is writing…'])
    assert.equal(await page.getAttribute('#writing','aria-hidden'),'true','The status line already tells a screen reader who is working')
  }
  slow.resolve()
  await page.waitForFunction(()=>document.querySelectorAll('#messages article:not(.you)').length===2)
  if(checks && !options.reduced){
    // The first frames: some of the first reply, never all of it. The second waits its turn.
    const early=await page.evaluate(visible=>[...document.querySelectorAll('#messages article:not(.you)')].map(new Function('return '+visible)()),visible)
    assert.ok(early[0].length<codexText.length/2,'The reply is still being written when it appears')
    assert.equal(early[1],'','Two replies that arrive together are written one after the other')
    // A reader with a screen reader, or who copies now, gets all of it at once.
    assert.match(await advisors().first().locator('p').evaluate(p=>p.textContent),/I would upgrade after a backup\.$/)
    assert.equal(await advisors().first().locator('p').getAttribute('aria-live'),'off','Later steps are not announced one by one')
    if(options.away){
      // A reader who scrolled up is left where they are. A key press then finishes the writing.
      await page.waitForFunction(()=>{const f=document.getElementById('scroll');return f.scrollHeight-f.clientHeight>160})
      await page.evaluate(()=>{document.getElementById('scroll').scrollTop=0})
      await page.waitForTimeout(250)
      assert.ok(await page.locator('#messages .typing').count()>0,'Still writing')
      assert.equal(await page.evaluate(()=>document.getElementById('scroll').scrollTop),0,'The view does not follow a reader who scrolled up')
      await page.keyboard.press('Shift')
      assert.equal(await page.locator('#messages .typing,#messages .unwritten').count(),0,'Any key finishes the writing')
      assert.equal(await page.evaluate(()=>document.getElementById('scroll').scrollTop),0)
    }
    if(options.skip){
      // A click on a message finishes everything that is still being written.
      await advisors().first().locator('p').click({position:{x:4,y:4}})
      assert.equal(await page.locator('#messages .typing').count(),0,'A click on the message finishes it')
      assert.equal(await page.locator('#messages .unwritten').count(),0)
    }
  }
  await page.waitForFunction(()=>!document.querySelector('#messages .typing'))
  await page.waitForTimeout(250)
  await shot(page,name+'-mid-meeting')
  if(checks){
    const frames=await page.evaluate(()=>window.frames)
    const first=frames.map(f=>f.texts[0]).filter(t=>t!==undefined)
    const sizes=[...new Set(first.map(t=>t.length))]
    if(options.reduced) assert.equal(sizes.length,1,'With reduced motion the whole reply is there at once')
    else{
      if(!options.skip && !options.away) assert.ok(sizes.length>=8,'The reply came in many small steps, got '+sizes.length)
      assert.ok(first.every((t,i)=>!i || t.startsWith(first[i-1])),'Text already written never moves or changes')
      const last=frames.at(-1).texts
      const start=frames.find(f=>f.texts.length)?.at,done=frames.find(f=>f.texts.length===2 && f.texts.every((t,i)=>t.length===last[i].length))?.at
      assert.ok(done-start<4000,'Replies are finished within four seconds, took '+Math.round(done-start))
      if(!options.skip && !options.away) assert.ok(done-start>600,'It is not instant either, took '+Math.round(done-start))
      // A reader at the bottom is kept at the bottom while the text grows.
      if(!options.skip && !options.away) assert.ok(await page.evaluate(()=>{const f=document.getElementById('scroll');return f.scrollHeight-f.clientHeight-f.scrollTop<80}),'The view follows the text for a reader at the bottom')
      // Words are whole at every step.
      const full=first.at(-1)
      assert.ok(first.every(t=>!t || t.length===full.length || /\s$/.test(t) || /^\s/.test(full.slice(t.length))),'No step ends inside a word')
    }
    assert.ok(frames.every(f=>f.texts.every(t=>!raw.test(t))),'Markdown is never shown as typed characters')
    // Nothing waits for the writing: the status line and Stop are there from the first frame of the first reply.
    const arrival=frames.find(f=>f.texts.length)
    assert.ok(arrival.stop && arrival.status,'Stop and the status line do not wait for the text')
    assert.equal(await page.locator('#messages p[aria-live]').count(),0)
    assert.equal(await page.locator('#messages .ink').count(),0,'A finished message is plain text again')
    assert.equal(await advisors().first().locator('p code').innerText(),'orca-plugin.json')
    assert.equal(await advisors().first().locator('p strong').first().innerText(),'Facts:')
  }
  // 3. The rest of the meeting runs. Its result does not wait for any text.
  gate.resolve()
  gate=undefined
  await ready()
  await page.waitForFunction(()=>document.getElementById('stop').hidden)
  if(checks) assert.equal(await page.innerText('#writing'),'','Nobody is writing once the meeting has stopped')
  await shot(page,name+'-meeting-done')

  // 4. A finished meeting, opened from storage. Nothing is typed in again.
  await page.goto('about:blank')
  records[key]={people,chairId:bot.id,autoChair:true,web:true,notes:'',...liveShape()}
  if(checks) await page.addInitScript(()=>{
    window.replayed=0
    new MutationObserver(()=>{if(document.querySelector('.typing,.ink,.unwritten')) window.replayed++}).observe(document,{subtree:true,childList:true,attributes:true})
  })
  await page.goto('http://fixture.test/panel.html')
  await ready()
  await page.waitForSelector('#atlasAnswer:not([hidden])')
  await shot(page,name+'-finished')
  await page.click('#atlasTalk')
  await page.waitForSelector('#messages article')
  await page.waitForTimeout(150)
  await shot(page,name+'-finished-discussion')
  if(checks){
    assert.equal(await page.evaluate(()=>window.replayed),0,'A restored meeting is never typed in again')
    // Reading width, the composer and the controls.
    const look=await page.evaluate(()=>{
      const box=e=>e.getBoundingClientRect()
      const advisor=document.querySelector('#messages article:not(.you):not(.chair)')
      const host=document.querySelector('#messages article.you')
      const style=e=>getComputedStyle(e)
      const p=advisor.querySelector('p')
      return {line:box(p).width,size:parseFloat(style(p).fontSize),leading:parseFloat(style(p).lineHeight)/parseFloat(style(p).fontSize),
        advisorBorder:style(advisor).borderTopWidth,advisorBack:style(advisor).backgroundColor,
        chairBorder:style(document.querySelector('#messages article.chair')).borderTopWidth,
        hostRadius:parseFloat(style(host).borderTopLeftRadius),hostBack:style(host).backgroundColor,
        footer:box(document.querySelector('footer')),view:innerHeight,
        send:box(document.getElementById('send')),web:document.querySelector('label.mode').innerText,
        overflow:document.documentElement.scrollWidth>innerWidth,
        small:[...document.querySelectorAll('#room footer button,#room footer select')].filter(e=>e.checkVisibility() && box(e).height<24).map(e=>e.id || e.className || e.textContent)}
    })
    assert.ok(look.size>=14.5 && look.leading>=1.55,'Comfortable body text, got '+look.size+' / '+look.leading)
    assert.ok(look.line<=760,'Lines stay a readable length, got '+look.line)
    assert.equal(look.advisorBorder,'0px','An advisor reply is flowing text, not a boxed card')
    assert.equal(look.advisorBack,'rgba(0, 0, 0, 0)')
    assert.equal(look.chairBorder,'0px','The chair reply is flowing text too')
    assert.ok(look.hostRadius>=14 && look.hostBack!=='rgba(0, 0, 0, 0)','The host message is a soft rounded bubble')
    assert.ok(look.view-look.footer.bottom<2,'The composer is anchored at the bottom')
    assert.ok(look.send.width>=32 && look.send.height>=32)
    assert.match(look.web,/Web search on/)
    assert.equal(look.overflow,false,'Nothing runs off the side')
    assert.deepEqual(look.small,[],'Every control is big enough to hit')
    // Keyboard: the composer and Send are reachable and show focus.
    await page.focus('#to')
    await page.keyboard.press('Tab')
    const ring=await page.evaluate(()=>{const e=document.activeElement;return {id:e.id,outline:getComputedStyle(e).outlineStyle}})
    assert.notEqual(ring.outline,'none','Keyboard focus is visible on '+ring.id)
    // Contrast of body text, quiet text and the accent against the page.
    const contrast=await page.evaluate(()=>{
      const canvas=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
      const rgb=value=>{canvas.clearRect(0,0,1,1);canvas.fillStyle=value;canvas.fillRect(0,0,1,1);return [...canvas.getImageData(0,0,1,1).data].slice(0,3)}
      const light=c=>{const [r,g,b]=c.map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b}
      const ratio=(a,b)=>{const [x,y]=[light(rgb(a)),light(rgb(b))].sort((m,n)=>n-m);return (x+.05)/(y+.05)}
      const v=name=>{const probe=document.createElement('i');probe.style.color='var('+name+')';document.body.append(probe);const c=getComputedStyle(probe).color;probe.remove();return c}
      const bubble=getComputedStyle(document.querySelector('#messages article.you')).backgroundColor
      return {ink:ratio(v('--ink'),v('--bg')),sub:ratio(v('--sub'),v('--bg')),accent:ratio(v('--accent'),v('--bg')),onAccent:ratio(v('--on'),v('--accent')),
        warm:ratio(v('--warm'),v('--bg')),good:ratio(v('--good'),v('--bg')),bubble:ratio(v('--ink'),bubble)}
    })
    for(const [name,value] of Object.entries(contrast)) assert.ok(value>=4.5,name+' contrast '+value.toFixed(2))
    // Inside Orca the page, text, borders and font come from the active Orca theme.
    const themed=await page.evaluate(()=>{
      const root=document.documentElement.style
      root.setProperty('--orca-background','rgb(10, 20, 30)')
      root.setProperty('--orca-foreground','rgb(200, 210, 220)')
      root.setProperty('--orca-border','rgb(50, 60, 70)')
      root.setProperty('--orca-card','rgb(20, 30, 40)')
      root.setProperty('--orca-font-sans','Georgia')
      const style=e=>getComputedStyle(e)
      return [style(document.body).backgroundColor,style(document.querySelector('#messages article:not(.you) p')).color,
        style(document.querySelector('header')).borderBottomColor,style(document.getElementById('composer')).backgroundColor,style(document.body).fontFamily]
    })
    assert.deepEqual(themed,['rgb(10, 20, 30)','rgb(200, 210, 220)','rgb(50, 60, 70)','rgb(20, 30, 40)','Georgia'])
  }
  assert.deepEqual(errors,[])
  await page.close()
  return replies
}

async function phone(browser,options={}){
  const name='phone-390'+(options.scheme==='light'?'-light':'')+(options.reduced?'-reduced-motion':'')
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,colorScheme:options.scheme??'dark',reducedMotion:options.reduced?'reduce':'no-preference'})
  page.setDefaultTimeout(8000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(/Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text())})
  await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
  // 1. The new meeting screen.
  {
    const roster={states:{codex:'ready',claude:'ready'},synced:true,deepSeekInOrca:false}
    const old=restore({people,messages:[]},people)
    const lobby=await openViewer(undefined,()=>{},60000,undefined,{options:phoneOptions(old,roster,'Atlas'),ready(){},joined(){},left(){},async restorePage(){},
      async models(){return {source:'orca',models:[]}},async start(){return undefined}})
    await page.goto(lobby.url)
    await page.waitForSelector('#setup:not([hidden])')
    await page.fill('#opening',trial)
    await shot(page,name+'-new-meeting')
    if(checks){
      const small=await page.evaluate(()=>[...document.querySelectorAll('button,select,#seats label')].filter(e=>e.checkVisibility() && e.getBoundingClientRect().height<40).map(e=>e.id || e.textContent))
      assert.deepEqual(small.filter(id=>id!=='size'),[],'Large tap targets on the new meeting screen')
    }
    lobby.stop()
  }
  // 2. A running meeting the phone may reply to. A new reply arrives while the page is open.
  {
    const shape=liveShape()
    const running=restore({sessionId:'phone-visual',people,chairId:'atlas',autoChair:true,web:true,format:'debate',length:'adaptive',notes:'',messages:shape.messages.slice(0,2)},people)
    running.adaptive={round:1,phase:'discussion',ms:20000,requests:{used:2,ceiling:13,discussion:2,review:0,recheck:0,challenge:0,chair:0}}
    const live=await openViewer(running,()=>{},60000,{chair:'Atlas',people,activity:'running',async control(){return true},async send(){return true}})
    if(checks) await page.addInitScript(visible=>{
      window.frames=[]
      window.replayed=0
      const read=new Function('return '+visible)()
      const tick=()=>{
        const chat=document.getElementById('chat')
        if(chat){
          const items=[...chat.querySelectorAll('article:not(.host)')]
          if(items.length===1 && chat.querySelector('.typing,.ink,.unwritten')) window.replayed++
          window.frames.push({at:performance.now(),texts:items.map(read)})
        }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    },visible)
    await page.goto(live.url)
    await page.waitForSelector('#chat article.advisor')
    await page.waitForSelector('#composer:not([hidden])')
    await page.waitForTimeout(300)
    if(checks){
      assert.equal(await page.evaluate(()=>window.replayed),0,'What was already there when the phone opened is not typed in')
      assert.equal((await page.innerText('#writingNow')).trim(),'Writing…')
    }
    await shot(page,name+'-mid-meeting-writing')
    running.messages.push(shape.messages[2])
    live.update(running)
    await page.waitForFunction(()=>document.querySelectorAll('#chat article.advisor').length===2)
    if(checks && !options.reduced){
      const early=await page.evaluate(visible=>new Function('return '+visible)()(document.querySelectorAll('#chat article.advisor')[1]),visible)
      assert.ok(early.length<claudeText.length/2,'The new reply is being written on the phone')
    }
    await page.waitForFunction(()=>!document.querySelector('#chat .typing'),undefined,{timeout:5000})
    await page.waitForTimeout(250)
    await shot(page,name+'-mid-meeting')
    if(checks){
      const frames=await page.evaluate(()=>window.frames)
      const second=frames.map(f=>f.texts[1]).filter(t=>t!==undefined)
      const sizes=[...new Set(second.map(t=>t.length))]
      if(options.reduced) assert.equal(sizes.length,1)
      else{
        assert.ok(sizes.length>=6,'The reply came in steps on the phone, got '+sizes.length)
        assert.ok(second.every((t,i)=>!i || t.startsWith(second[i-1])),'Text already written never changes')
      }
      assert.ok(frames.every(f=>f.texts.every(t=>!raw.test(t))),'No raw markdown on the phone')
      assert.ok(frames.every(f=>!f.texts.length || f.texts[0]===frames.at(-1).texts[0]),'The earlier reply is left alone')
      // A status update that changes nothing in the chat does not write anything again.
      running.adaptive.ms=30000
      live.update(running)
      await page.waitForTimeout(400)
      assert.equal(await page.locator('#chat .typing,#chat .ink').count(),0)
      const look=await page.evaluate(()=>{
        const box=e=>e.getBoundingClientRect(),style=e=>getComputedStyle(e)
        const advisor=document.querySelector('#chat article.advisor'),host=document.querySelector('#chat article.host'),p=advisor.querySelector('p')
        return {size:parseFloat(style(p).fontSize),leading:parseFloat(style(p).lineHeight)/parseFloat(style(p).fontSize),left:box(p).left,
          hostRadius:parseFloat(style(host).borderTopLeftRadius),composer:box(document.getElementById('composer')),view:innerHeight,
          send:box(document.getElementById('send')),overflow:document.documentElement.scrollWidth>innerWidth,
          web:document.getElementById('webChip')?.innerText,
          small:[...document.querySelectorAll('#composer button,nav button,#actions button')].filter(e=>e.checkVisibility() && box(e).height<40).map(e=>e.id || e.textContent)}
      })
      assert.ok(look.size>=15 && look.leading>=1.55)
      assert.ok(look.left<=32,'Replies use the full width of the phone, text starts at '+look.left)
      assert.ok(look.hostRadius>=14)
      assert.ok(look.view-look.composer.bottom<=24,'The composer sits at the bottom')
      assert.ok(look.send.width>=44 && look.send.height>=44,'Send is a full tap target')
      assert.equal(look.overflow,false)
      assert.deepEqual(look.small,[])
      assert.match(look.web,/Web search on/)
      // Safe area: the page keeps clear of the home indicator.
      assert.match(await page.content(),/safe-area-inset-bottom/)
    }
    live.stop()
  }
  // 3. A finished meeting, read only.
  {
    const value=restore({people,chairId:'atlas',autoChair:true,web:true,notes:'',...liveShape()},people)
    const viewer=await openViewer(value,()=>{},60000)
    await page.goto(viewer.url)
    await page.waitForSelector('#chat article',{state:'attached'})
    await page.waitForSelector('#brief:not([hidden])')
    await shot(page,name+'-finished')
    await page.tap('#briefTalk')
    await page.waitForSelector('#chat article')
    await page.waitForTimeout(150)
    await shot(page,name+'-finished-discussion')
    if(checks){
      assert.equal(await page.locator('#chat .typing,#chat .ink').count(),0,'A phone that opens a finished meeting types nothing in')
      assert.equal(await page.isHidden('#composer'),true,'Read only stays read only')
    }
    viewer.stop()
  }
  assert.deepEqual(errors,[])
  await page.close()
}

async function run(){
  const browser=await chromium.launch({headless:true,executablePath:process.env.ROUNDTABLE_CHROMIUM||undefined})
  try{
    await desktop(browser,760,900)
    await desktop(browser,390,844,{skip:true})
    await phone(browser)
    if(checks){
      await desktop(browser,760,900,{scheme:'light',away:true})
      await phone(browser,{scheme:'light'})
      await desktop(browser,760,900,{reduced:true})
      await phone(browser,{reduced:true})
      console.log('PASS reveal · replies are written in whole words within four seconds, a click or a key finishes them, the view follows only a reader at the bottom, restored and already seen messages are never written again, reduced motion is instant, markdown never shows, the status line and Stop do not wait')
      console.log('PASS look · flowing advisor text, rounded host bubble, bottom composer, readable size and width, contrast, focus and tap targets on desktop and phone, dark and light')
    }
    console.log('Pictures\n  '+shots.join('\n  '))
  }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
