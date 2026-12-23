// Synthetic agent directory and delivery endpoint. Never invoke an Orca CLI here.
const assert=require('node:assert/strict')
const {join}=require('node:path')
const {randomUUID}=require('node:crypto')

module.exports=function executionFixture(){
  const sent=[]
  const id='44444444-4444-4444-8444-444444444444'
  const agent={kind:'chat',orcaSessionId:id,hostId:'local',worktreeId:'shop::main',agent:'Codex',
    paneKey:'shop-chat',title:'Checkout improvements',state:'done',updatedAt:1}
  const busy={...agent,orcaSessionId:randomUUID(),state:'working',title:'Running tests',paneKey:'busy'}
  const other={...agent,orcaSessionId:randomUUID(),worktreeId:'docs::main',title:'Docs',paneKey:'docs'}
  const rows=[other,agent,busy]
  let offline=false,unknown=false
  async function cli(args){
    if(offline) throw Error('unavailable')
    if(args[1]==='chats') return {chats:[{id:randomUUID()}]}
    if(args[1]==='ps') return {truncated:false,worktrees:['shop','docs'].map(name=>({
      workspaceKind:'git',hostId:'local',address:{environment:'local'},worktreeInstanceId:name,worktreeId:name+'::main',
      repo:name==='shop'?'Storefront':'Documentation',path:'C:/Projects/'+name,displayName:'main',isArchived:false,
      agents:rows.filter(row=>row.worktreeId===name+'::main').map(row=>({...row,agentType:row.agent}))
    }))}
    if(args[1]==='list') return {agents:rows,truncated:false}
    if(args[1]==='show') return {...agent,places:[agent]}
    if(args[1]!=='send') throw Error('Unexpected action')
    sent.push(args)
    if(unknown) throw Error('lost response')
    return {status:'accepted',receipt:{orcaSessionId:args[2],requestId:randomUUID()}}
  }
  async function check({desktop:d,phone,records,reset,pair,stopSharing,bot}){
    const key='meeting-v1'
    const ask={by:'chair',chairName:'Morgan',at:4,outcome:'waiting',text:'Should the new checkout show tax before payment?'}
    const decision={...ask,outcome:'decided',summary:true,at:5,
      text:'Recommendation — Show estimated tax in the cart.\nSupporting evidence — The cart already has a subtotal.\nNext action — Add the estimate and test local pickup.'}
    const seed={sessionId:'review',revision:'original',name:'Checkout review',web:false,format:'chat',
      chairId:bot.id,people:['codex','claude'],notes:'DO NOT SEND',pins:[1],
      messages:[{by:'you',text:'How can we make checkout totals clearer?',at:1},
        {by:'claude',text:'Pinned text stays local',at:2},decision]}
    const shot=async name=>{
      if(process.env.NEXUS_PREVIEWS) await d.screenshot({path:join(process.env.NEXUS_PREVIEWS,name+'.png')})
    }
    const wait=s=>d.waitForSelector(s)
    const select=(id,value)=>d.selectOption('#'+id,value)
    const click=id=>d.click('#'+id)
    const close=async()=>{await d.keyboard.press('Escape');await wait('body:not(:has(#executeDialog[open]))')}
    async function choose(){
      await wait('#execProject:visible')
      assert.equal(await d.inputValue('#execProject'),'')
      await select('execProject',agent.worktreeId)
      assert.equal(await d.inputValue('#execChat'),'')
      assert.equal(await d.locator('#execChat option:disabled').count(),1)
      await select('execChat',id)
      assert.match(await d.textContent('#execDestination'),/Storefront.*Checkout improvements/)
      await d.check('#approvePlan')
      assert.ok(await d.isEnabled('#sendExecution'))
    }
    await reset({...seed,messages:[...seed.messages.slice(0,2),ask]})
    const chip=d.locator('#meetingStatus')
    const word=()=>chip.textContent()
    assert.equal(await word(),'Needs you')
    // Plain announced text. Nothing to open, focus or click.
    assert.equal(await d.getByRole('status',{name:'Meeting status'}).count(),1)
    assert.equal(await d.locator('header select, header option').count(),1,'only the phone workspace picker')
    assert.deepEqual(await chip.evaluate(n=>[n.tagName,n.tabIndex,n.childElementCount]),['SPAN',-1,0])
    // Review stays on the Plan tab.
    const review=async()=>{
      if(!await d.isVisible('#planExecute')) await click('planTab')
      await click('planExecute')
    }
    const viewport=d.viewportSize()
    for(const width of [320,366,390,401,451,471,541,620,738,760,1100]){
      await d.setViewportSize({width,height:820})
      for(const text of ['Discussing','Checking facts','Needs you','Done']){
        await chip.evaluate((n,text)=>{n.dataset.status=n.textContent=text},text)
        const fit=await d.evaluate(()=>[...document.querySelectorAll('.mast,.mast>*,nav,nav>*')].filter(n=>{
          const r=n.getBoundingClientRect()
          return r.width && (r.left<-.5 || r.right>innerWidth+.5 || !n.matches('#title') && n.scrollWidth>n.clientWidth+1)
        }).map(n=>n.id||n.className||n.tagName))
        assert.deepEqual(fit,[],text+' fits at '+width)
      }
      assert.ok(await d.isVisible('#archive'))
      assert.equal(await d.innerText('#peopleTab'),'Advisors')
    }
    await d.setViewportSize(viewport)
    await reset({...seed,messages:[...seed.messages.slice(0,2),ask]})
    await click('planTab')
    assert.ok(await chip.isVisible())
    assert.ok((await d.textContent('#planHint')).includes(ask.text))
    await shot('waiting')
    await click('planQuestion')
    assert.equal(await d.evaluate(()=>document.activeElement.id),'topic')
    await review()
    await wait('#execFeedback:has-text("needs input")')
    assert.ok(await d.isHidden('#sendExecution'))
    await close()
    for(const next of [{by:'you',text:'Yes.'},{by:'you',text:'/topic Refunds',newTopic:true},decision]){
      await reset({...seed,state:'waiting',messages:[ask,next]})
      assert.equal(await word(),next===decision?'Done':'Discussing')
      assert.ok(await d.isHidden('#meetingHint'))
      assert.ok(await d.isHidden('#chatQuestion'))
      assert.equal(records[key].state,'waiting')
    }
    // Labels from older versions stay in the record. Each shows one of the four words and holds nothing.
    for(const state of ['open','waiting','research','decided','ready','archived']){
      await reset({...seed,state})
      assert.equal(await word(),'Done',state)
      assert.equal(records[key].state,state)
      assert.equal(await d.isDisabled('#topic'),state==='archived')
      assert.equal(await d.getAttribute('#archive','aria-label'),state==='archived'?'Reopen meeting':'Archive meeting')
    }
    // Archive saves a copy and pauses the chat. The same button reopens the meeting.
    await reset(seed)
    const copies=()=>Object.keys(records).filter(k=>k.startsWith('archive-v1-'))
    const kept=copies()
    await click('archive')
    await wait('#archive[aria-label="Reopen meeting"]:enabled')
    assert.equal(records[key].state,'archived')
    assert.ok(await d.isDisabled('#topic'))
    assert.equal(await d.evaluate(()=>document.activeElement.id),'archive')
    const made=copies().filter(k=>!kept.includes(k))
    assert.equal(made.length,1)
    assert.equal(records[made[0]].notes,'DO NOT SEND')
    await shot('archived')
    await d.keyboard.press('Enter')
    await wait('#topic:enabled')
    await wait('#archive[aria-label="Archive meeting"]:enabled')
    assert.equal(await word(),'Done')
    await d.waitForFunction(()=>true)
    assert.equal(records[key].state,undefined)
    // History still marks a meeting stored as archived.
    records[made[0]].state='archived'
    await click('history')
    await wait('#archiveList time')
    assert.ok((await d.locator('#archiveList time').allTextContents()).some(text=>text.endsWith(' · Archived')))
    await click('closeHistory')
    delete records[made[0]]
    await reset(seed)
    await review()
    await choose()
    const version=records[key].revision
    // The approval is open only while the review waits for it.
    assert.equal(await word(),'Needs you')
    await close()
    await d.waitForFunction(()=>document.querySelector('#meetingStatus').textContent==='Done')
    assert.equal(records[key].state,undefined)
    assert.equal(records[key].revision,version)
    assert.equal(sent.length,0)
    await click('chatTab')
    await d.fill('#topic','Unsent change')
    await review()
    await wait('#execFeedback:has-text("unsent")')
    await close()
    await click('chatTab')
    await d.fill('#topic','')
    await review()
    await wait('#readyOnly:visible')
    await click('cancelExecution')
    assert.equal(records[key].state,undefined)
    await review()
    // The browser can deliver a previous close event after reopening.
    await d.locator('#executeDialog').dispatchEvent('close')
    await wait('#readyOnly:visible')
    await wait('#execProject:visible')
    assert.ok((await d.inputValue('#execDraft')).includes('test local pickup'))
    await click('readyOnly')
    await wait('body:not(:has(#executeDialog[open]))')
    assert.equal(records[key].state,'ready')
    await reset(records[key])
    await pair()
    await phone.getByRole('button',{name:'Plan',exact:true}).tap()
    assert.equal(await phone.getByText('Send to agent',{exact:true}).count(),0)
    await stopSharing()
    assert.equal(sent.length,0)
    offline=true
    await click('chatExecute')
    await wait('#execFeedback:has-text("list Orca")')
    offline=false
    await click('reloadTargets')
    await choose()
    records[key].revision='different'
    await click('sendExecution')
    await wait('#execFeedback:has-text("Meeting changed")')
    assert.equal(await word(),'Done')
    assert.equal(sent.length,0)
    await close()
    await reset(records[key])
    await click('planTab')
    await shot('ready')
    await click('planExecute')
    await choose()
    agent.state='working'
    await click('sendExecution')
    await wait('#execFeedback:has-text("busy")')
    assert.equal(sent.length,0)
    agent.state='done'
    await click('reloadTargets')
    await choose()
    const draft=await d.inputValue('#execDraft')
    assert.ok(draft.includes('test local pickup') && !/DO NOT SEND|Pinned text/.test(draft))
    // The plan can be edited before sending. Any edit clears the approval and is marked as the host's own.
    assert.equal(await d.isEditable('#execDraft'),true)
    assert.equal(await d.isHidden('#execEdited'),true)
    assert.ok(await d.isEnabled('#sendExecution'))
    await d.fill('#execDraft',draft+'\nCheck desktop and mobile.')
    assert.ok(await d.isDisabled('#sendExecution'))
    assert.equal(await d.isChecked('#approvePlan'),false)
    assert.equal(await d.isVisible('#execEdited'),true)
    await d.fill('#execDraft',draft)
    assert.equal(await d.isHidden('#execEdited'),true)
    assert.ok(await d.isDisabled('#sendExecution'))
    await d.fill('#execDraft',draft+'\nCheck desktop and mobile.')
    await d.check('#approvePlan')
    assert.ok(await d.isEnabled('#sendExecution'))
    const {editedMark}=require('../src/execution.ts')
    const expected=await d.textContent('#execInstruction')+'\n\n'+editedMark+'\n\n'+draft+'\nCheck desktop and mobile.'
    for(const [width,height] of [[320,620],[465,820],[580,1000]]){
      await d.setViewportSize({width,height})
      assert.ok(await d.locator('#executeDialog').evaluate(e=>e.scrollWidth<=e.clientWidth+1))
    }
    await d.locator('#execDraft').evaluate(e=>{e.scrollTop=0})
    await shot('review')
    await d.dblclick('#sendExecution')
    await wait('#execFeedback:has-text("Orca accepted")')
    assert.deepEqual(sent,[['agent','send',id,expected]])
    assert.equal(await word(),'Done')
    await shot('receipt')
    await d.setViewportSize({width:465,height:820})
    await reset(records[key])
    await click('chatExecute')
    await wait('#execFeedback:has-text("Receipt")')
    assert.ok(await d.isHidden('#sendExecution'))
    assert.equal(sent.length,1)
    await close()
    await reset({...seed,pins:[],messages:[seed.messages[0]]})
    await review()
    await wait('#execFeedback:has-text("No current plan")')
    await close()
    await reset({...seed,messages:[...seed.messages,{by:'you',text:'Another detail'}]})
    await review()
    await wait('#execFeedback:has-text("Refresh the brief")')
    await close()
    unknown=true
    await reset({...seed,messages:[...seed.messages,{...decision,text:decision.text+' Check refunds.'}]})
    await review()
    await choose()
    await d.press('#sendExecution','Enter')
    await wait('#execFeedback:has-text("unconfirmed")')
    await reset(records[key])
    await review()
    await wait('#execFeedback:has-text("unconfirmed")')
    assert.equal(sent.length,2)
    await close()
    unknown=false
    await reset({...seed,messages:[...seed.messages,{...decision,text:decision.text+' Check shipping.'}]})
    await review()
    await choose()
    await select('execProject','docs::main')
    assert.ok(await d.isDisabled('#sendExecution'))
    assert.equal(await d.inputValue('#execChat'),'')
    await select('execProject',agent.worktreeId)
    await select('execChat',id)
    await d.check('#approvePlan')
    await click('sendExecution')
    await wait('#execFeedback:has-text("Orca accepted")')
    await wait('#cancelExecution:enabled')
    assert.equal(records[key].state,'ready')
    assert.equal(sent.length,3)
    assert.ok(sent.at(-1)[3].includes('Check shipping.'))
    const {scenario,examples}=require('./passages.ts')
    const {room}=await scenario(examples[0])
    await reset({...room,revision:'reviewed-price'})
    await click('planTab')
    await click('planExecute')
    await choose()
    assert.ok((await d.innerText('#execWarning')).includes('may be wrong'))
    assert.equal(await d.locator('#execEvidence button').count(),2)
    assert.ok((await d.innerText('#execEvidence')).includes('Left out'))
    await d.setViewportSize({width:760,height:1100})
    await shot('approval-pages')
    await d.setViewportSize({width:390,height:844})
    await shot('approval-pages-narrow')
    await close()
    console.log('Six statuses, actual and manual waiting, reply focus, cancellation, phone, unsent/stale/absent plans, recovery, edited payload, double click and persistent delivery locks passed')
  }
  return {cli,check}
}
