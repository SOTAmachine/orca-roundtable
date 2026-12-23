import { advisorsName, chairIdentity, ids, names, type Bot, type ChairAction, type ChairSetup } from './protocol.ts'

type Step = 'welcome' | 'pick' | 'name' | 'pending' | 'linked'

export function chairPanel(changed:(state:ChairSetup)=>void, finished:()=>void) {
  const el = (id:string)=>document.getElementById(id)!
  const btn = (id:string)=>el(id) as HTMLButtonElement
  const dialog = el('chairSetup') as HTMLDialogElement
  const name = el('chairName') as HTMLInputElement
  const automatic = el('autoChair') as HTMLInputElement
  const purpose = el('chairPurpose') as HTMLTextAreaElement
  const primary = btn('chairPrimary')
  const secondary = btn('chairSecondary')
  const error = el('chairError')
  let state:ChairSetup = {step:'welcome'}
  let step:Step = 'welcome'
  let bots:Bot[] = []
  let others = ''
  // Only a window Nexus just filled in is known to be open in Orca.
  let filled = false
  let waiting = false
  let polling:Promise<ChairSetup|undefined>|undefined
  let onboarding = false
  let timer:ReturnType<typeof setTimeout> | undefined

  function show(next:Step) {
    clearTimeout(timer)
    step = next
    const linked = state.step === 'linked' ? state : undefined
    const pending = state.step === 'pending' ? state : undefined
    const enabled = linked?.enabled
    const welcome = step === 'welcome'
    const connect = step === 'pending'
    const manage = step === 'linked'
    const lost = manage && enabled && !linked!.available
    el('chairHeading').textContent = welcome ? 'Welcome to Nexus'
      : manage ? linked!.bot.name + ' · Chairman' : connect ? filled ? 'Click Create in Orca' : 'Finish setup in Orca'
      : step === 'pick' ? 'Choose your chairman' : 'Name your chairman'
    el('chairIntro').hidden = !welcome
    el('chairPickStep').hidden = step !== 'pick'
    el('chairNameStep').hidden = step !== 'name'
    offer()
    el('chairCreateStep').hidden = !connect
    el('chairPreferences').hidden = welcome || connect
    el('chairExtra').textContent = welcome ? 'You can change this later in '+advisorsName+'.'
      : manage ? !enabled ? 'Choose Disconnect to use another bot. This one stays in Orca.'
        : lost ? 'Nexus cannot reach this bot. If it still exists in Orca and is not paused, choose Save to try again. Choose Disconnect to use another bot.'
        : 'Turning this off keeps your bot in Orca.'
      : connect ? 'Waiting for ' + pending!.name + '…' : step === 'name' && bots.length ? '' : others
    primary.textContent = welcome ? 'Yes, set it up' : connect ? 'Connect ' + pending!.name
      : manage ? enabled ? 'Save' : 'Turn on' : step === 'pick' ? 'Create a new bot' : 'Open in Orca'
    // On the list, the bots themselves are the main choice.
    primary.classList.toggle('primary',step !== 'pick')
    secondary.textContent = welcome ? 'No thanks' : manage ? enabled && !lost ? 'Turn off' : 'Disconnect'
      : connect ? 'Start over' : 'Back'
    if (connect) {
      el('chairNativeName').textContent = pending!.name
      purpose.value = chairIdentity(pending!.name)
      el('chairReview').textContent = filled ? 'Check the name in Orca’s New bot window, then click Create. Nexus connects your chairman by itself.'
        : 'If Orca’s New bot window is open, finish it there. If not, follow these steps.'
      ;(el('chairManual') as HTMLDetailsElement).open = !filled
      watch(Date.now()+120000)
    }
    error.textContent = ''
    if (!dialog.open) dialog.showModal()
    if (step === 'name') name.focus()
    else primary.focus()
  }

  // Offer the bot that already has the typed name.
  function offer(bot?:Bot) {
    btn('useMatch').hidden = !bot
    btn('useMatch').textContent = bot ? 'Use ' + bot.name : ''
    btn('useMatch').onclick = ()=>{ if (bot) void pick(bot) }
  }

  // List the person's own bots. With none to pick, go straight to creating one.
  async function choose(message = '') {
    bots = []
    others = ''
    el('chairBots').replaceChildren()
    el('chairPickHint').hidden = true
    show('pick')
    el('chairExtra').textContent = 'Looking for your Orca bots…'
    primary.disabled = true
    const list = await orca.plugin.request('room.chairBots',undefined,{timeoutMs:20000})
      .catch(()=>({bots:[],others:[],error:'Could not reach Orca. Try again.'}))
    primary.disabled = waiting
    if (!dialog.open || step !== 'pick') return
    bots = list.bots
    others = list.others?.length ? 'Not available: ' + list.others.join(', ') + '.' : ''
    if (!bots.length && !list.error) show('name')
    else {
      el('chairPickHint').hidden = !!list.error
      el('chairBots').replaceChildren(...bots.map(bot=>{
        const row = document.createElement('button')
        const label = document.createElement('strong')
        const agent = document.createElement('small')
        const use = document.createElement('span')
        row.type = 'button'
        label.textContent = bot.name
        agent.textContent = names[ids.find(id=>id === bot.agent)!] ?? bot.agent
        use.textContent = 'Use'
        row.append(label,agent,use)
        row.onclick = ()=>void pick(bot)
        return row
      }))
      el('chairExtra').textContent = others
      if (list.error) primary.textContent = 'Try again'
      primary.focus()
    }
    error.textContent = message || list.error || ''
  }

  async function pick(bot:Bot) {
    if (waiting) return
    if (await request({action:'pick',id:bot.id,automatic:automatic.checked})) close()
    else await choose(error.textContent!)
  }

  function close() {
    if (waiting) return
    clearTimeout(timer)
    dialog.close()
    if (onboarding) finished()
    onboarding = false
  }

  // Check only while this setup screen is open. Never replay the form automation.
  function watch(until:number) {
    timer = setTimeout(async ()=>{
      if (waiting || !dialog.open || step !== 'pending' || state.step !== 'pending') return
      polling=request({action:'check',name:state.name,automatic:state.automatic})
      const result=await polling
      polling=undefined
      if (result?.step === 'linked') return close()
      if (result?.step === 'pending' && Date.now() < until) return watch(until)
      el('chairExtra').textContent = 'Once the bot is in Orca, choose Connect.'
    },3000)
  }

  async function request(action:ChairAction) {
    if (waiting) return
    waiting = true
    error.textContent = ''
    offer()
    const controls = dialog.querySelectorAll<HTMLButtonElement|HTMLInputElement>('button,input')
    controls.forEach(control=>{ control.disabled = true })
    try {
      const result = await orca.plugin.request('room.chairSetup',action,{timeoutMs:action.action === 'prepare' ? 60000 : 20000})
      if ('error' in result) {
        if (action.action === 'status') throw new Error(result.error)
        error.textContent = result.error
        offer(result.bot)
        return
      }
      state = result
      if (action.action !== 'check' || state.step !== 'pending') changed(state)
      return state
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not reach Orca. Try again.'
      if (action.action === 'status') throw new Error(message)
      error.textContent = message
    } finally {
      waiting = false
      controls.forEach(control=>{ control.disabled = false })
    }
  }

  function open(first = false) {
    onboarding = first
    name.value = state.step === 'pending' ? state.name : ''
    automatic.checked = state.step === 'pending' || state.step === 'linked' ? state.automatic : true
    filled = false
    if (state.step === 'off') void choose()
    else show(state.step)
  }

  // Once the host interacts, even an automatic dialog belongs to them.
  let touched=false
  for(const event of ['pointerdown','keydown','input']) dialog.addEventListener(event,()=>{touched=true})
  purpose.onfocus = ()=>purpose.select()
  async function prepare(manual = false) {
    if (waiting || step !== 'name') return
    if (!name.value.trim()) { error.textContent = 'Enter a name for your chairman.'; name.focus(); return }
    el('chairExtra').textContent = manual ? 'Checking the name…' : 'Opening Orca’s New bot window. This can take up to a minute…'
    const result = await request({action:manual ? 'begin' : 'prepare',name:name.value,automatic:automatic.checked})
    if (result?.step === 'pending') {
      filled = !manual && !!result.prepared
      show('pending')
    } else el('chairExtra').textContent = ''
  }
  name.oninput = ()=>offer()
  btn('manualChair').onclick = ()=>prepare(true)
  btn('closeChair').onclick = close
  dialog.oncancel = event=>{ event.preventDefault(); close() }
  secondary.onclick = async ()=>{
    if (waiting) return
    if (step === 'welcome') {
      if (await request({action:'skip'})) close()
    } else if (step === 'name' && bots.length) void choose()
    else if (step === 'name' || step === 'pick') show('welcome')
    else if (step === 'pending') void choose()
    else if (state.step === 'linked') {
      if (!state.enabled || !state.available) {
        if (await request({action:'unlink',id:state.bot.id})) void choose()
      } else if (await request({action:'update',id:state.bot.id,enabled:false,automatic:state.automatic})) close()
    }
  }
  el('chairForm').onsubmit = async event=>{
    event.preventDefault()
    if (waiting) return
    if (step === 'welcome') return choose()
    if (step === 'pick') return bots.length ? show('name') : choose()
    if (step === 'name') return prepare()
    if (step === 'pending' && state.step === 'pending') {
      if (await request({action:'connect',name:state.name,automatic:automatic.checked})) close()
    } else if (state.step === 'linked') {
      if (await request({action:'update',id:state.bot.id,enabled:true,automatic:automatic.checked})) close()
    }
  }
  return {open,refresh(next:ChairSetup){if(!dialog.open) state=next},async defer(){
    if(onboarding && !touched && polling) await polling
    if(touched || !onboarding || waiting || !dialog.open || (step!=='pending' && step!=='welcome')) return
    clearTimeout(timer)
    onboarding=false
    dialog.close()
  },load:()=>request({action:'status'})}
}
