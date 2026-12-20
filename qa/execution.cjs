// Synthetic agent directory and delivery endpoint. Never invoke an Orca CLI here.
const assert=require('node:assert/strict')
const {join}=require('node:path')
const {randomUUID}=require('node:crypto')

module.exports=function executionFixture(){
  const sent=[]
  const id='c2ad1ae1-6ab9-4092-b3ee-7d01d9c939a6'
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
    assert.equal(await d.inputValue('#meetingStatus'),'waiting')
    await click('planTab')
    assert.ok((await d.textContent('#planHint')).includes(ask.text))
    await shot('waiting')
    await click('planQuestion')
    assert.equal(await d.evaluate(()=>document.activeElement.id),'topic')
    await select('meetingStatus','ready')
    await wait('#execFeedback:has-text("needs input")')
    assert.ok(await d.isHidden('#sendExecution'))
    await close()
    for(const next of [{by:'you',text:'Yes.'},{by:'you',text:'/topic Refunds',newTopic:true},decision]){
      await reset({...seed,state:'waiting',messages:[ask,next]})
      assert.match(await d.textContent('#meetingHint'),/No question was recorded/)
      assert.ok(await d.isHidden('#chatQuestion'))
    }
    await reset(seed)
    for(const state of ['waiting','research','decided','archived','open']){
      await select('meetingStatus',state)
      await wait('#meetingStatus:enabled')
      assert.equal(await d.inputValue('#planStatus'),state)
      assert.equal(await d.isDisabled('#topic'),state==='archived')
      assert.ok((await d.textContent('#meetingHint')).length>12)
      if(state==='waiting') await shot('manual')
    }
    await select('meetingStatus','ready')
    await choose()
    const version=records[key].revision
    await close()
    assert.equal(records[key].state,'open')
    assert.equal(records[key].revision,version)
    assert.equal(sent.length,0)
    await d.fill('#topic','Unsent change')
    await select('meetingStatus','ready')
    await wait('#execFeedback:has-text("unsent")')
    await close()
    await d.fill('#topic','')
    await click('planTab')
    await select('planStatus','ready')
    await wait('#readyOnly:visible')
    await click('cancelExecution')
    assert.equal(records[key].state,'open')
    await select('planStatus','ready')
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
    await d.fill('#execDraft',draft+'\nCheck desktop and mobile.')
    assert.ok(await d.isDisabled('#sendExecution'))
    await d.check('#approvePlan')
    const expected=await d.textContent('#execInstruction')+'\n\n'+await d.inputValue('#execDraft')
    for(const [width,height] of [[320,620],[465,820],[580,1000]]){
      await d.setViewportSize({width,height})
      assert.ok(await d.locator('#executeDialog').evaluate(e=>e.scrollWidth<=e.clientWidth+1))
    }
    await d.locator('#execDraft').evaluate(e=>{e.scrollTop=0})
    await shot('review')
    await d.dblclick('#sendExecution')
    await wait('#execFeedback:has-text("Orca accepted")')
    assert.deepEqual(sent,[['agent','send',id,expected]])
    await shot('receipt')
    await d.setViewportSize({width:465,height:820})
    await reset(records[key])
    await click('chatExecute')
    await wait('#execFeedback:has-text("Receipt")')
    assert.ok(await d.isHidden('#sendExecution'))
    assert.equal(sent.length,1)
    await close()
    await reset({...seed,pins:[],messages:[seed.messages[0]]})
    await select('meetingStatus','ready')
    await wait('#execFeedback:has-text("No current plan")')
    await close()
    await reset({...seed,messages:[...seed.messages,{by:'you',text:'Another detail'}]})
    await select('meetingStatus','ready')
    await wait('#execFeedback:has-text("Refresh the brief")')
    await close()
    unknown=true
    await reset({...seed,messages:[...seed.messages,{...decision,text:decision.text+' Check refunds.'}]})
    await select('meetingStatus','ready')
    await choose()
    await d.press('#sendExecution','Enter')
    await wait('#execFeedback:has-text("unconfirmed")')
    await reset(records[key])
    await select('meetingStatus','ready')
    await wait('#execFeedback:has-text("unconfirmed")')
    assert.equal(sent.length,2)
    await close()
    unknown=false
    await reset({...seed,messages:[...seed.messages,{...decision,text:decision.text+' Check shipping.'}]})
    await select('meetingStatus','ready')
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
    console.log('Six statuses, actual and manual waiting, reply focus, cancellation, phone, unsent/stale/absent plans, recovery, edited payload, double click and persistent delivery locks passed')
  }
  return {cli,check}
}
