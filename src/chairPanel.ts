import { chairIdentity, type ChairAction, type ChairSetup } from './protocol.ts'

type Step = 'welcome' | 'name' | 'pending' | 'linked'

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
    el('chairHeading').textContent = welcome ? 'Welcome to Parallax'
      : manage ? linked!.bot.name + ' · Chairman' : connect ? pending?.prepared ? 'Confirm in Orca' : 'Finish setup in Orca' : 'Name your chairman'
    el('chairIntro').hidden = !welcome
    el('chairNameStep').hidden = step !== 'name'
    el('chairCreateStep').hidden = !connect
    el('chairPreferences').hidden = welcome || connect
    el('chairExtra').textContent = welcome ? 'You can change this later in People.'
      : manage ? !enabled ? 'Disconnect to set up a new bot. This leaves the original bot in Orca and removes its link to Parallax.'
        : !linked!.available ? 'This bot is unavailable. Check its Home Chat in Orca, then save to retry.'
        : 'Turning this off keeps your bot in Orca.'
      : connect ? pending?.prepared ? 'Waiting for ' + pending.name + '…' : 'Check for an open form in Orca before starting another.' : ''
    primary.textContent = welcome ? 'Yes, set it up' : connect ? 'Connect ' + pending!.name
      : manage ? enabled ? 'Save' : 'Turn on' : 'Open in Orca'
    secondary.textContent = welcome ? 'No thanks' : manage ? enabled ? 'Turn off' : 'Disconnect'
      : connect ? 'Change name' : 'Back'
    if (connect) {
      el('chairNativeName').textContent = pending!.name
      purpose.value = chairIdentity(pending!.name)
      el('chairReview').hidden = !pending!.prepared
      const manual = el('chairManual') as HTMLDetailsElement
      manual.open = !pending!.prepared
      if (pending!.prepared) watch(Date.now()+120000)
    }
    error.textContent = ''
    if (!dialog.open) dialog.showModal()
    if (step === 'name') name.focus()
    else primary.focus()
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
      el('chairExtra').textContent = 'After creating your bot, choose Connect to finish.'
    },3000)
  }

  async function request(action:ChairAction) {
    if (waiting) return
    waiting = true
    error.textContent = ''
    primary.disabled = secondary.disabled = automatic.disabled = name.disabled = btn('manualChair').disabled = btn('relinkChair').disabled = btn('closeChair').disabled = true
    try {
      const result = await orca.plugin.request('room.chairSetup',action,{timeoutMs:action.action === 'prepare' ? 105000 : 20000})
      if ('error' in result) throw new Error(result.error)
      state = result
      if (action.action !== 'check' || state.step !== 'pending') changed(state)
      return state
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not reach Orca. Try again.'
      if (action.action === 'status') throw new Error(message)
      error.textContent = message
    } finally {
      waiting = false
      primary.disabled = secondary.disabled = automatic.disabled = name.disabled = btn('manualChair').disabled = btn('relinkChair').disabled = btn('closeChair').disabled = false
    }
  }

  function open(first = false) {
    onboarding = first
    name.value = state.step === 'pending' ? state.name : ''
    automatic.checked = state.step === 'pending' || state.step === 'linked' ? state.automatic : true
    show(state.step === 'off' ? 'name' : state.step)
  }

  // Once the host interacts, even an automatic dialog belongs to them.
  let touched=false
  for(const event of ['pointerdown','keydown','input']) dialog.addEventListener(event,()=>{touched=true})
  purpose.onfocus = ()=>purpose.select()
  async function prepare(manual = false) {
    if (waiting || step !== 'name') return
    if (!name.value.trim()) { error.textContent = 'Enter a name for your chairman.'; name.focus(); return }
    el('chairExtra').textContent = manual ? 'Checking the name…' : 'Opening Orca’s New bot form…'
    const result = await request({action:manual ? 'begin' : 'prepare',name:name.value,automatic:automatic.checked})
    if (result?.step === 'pending') {
      show('pending')
      if (!manual && !result.prepared) el('chairExtra').textContent = 'Couldn’t finish filling in Orca’s form. Check for an open draft before creating a bot.'
    } else el('chairExtra').textContent = ''
  }
  btn('relinkChair').onclick=async()=>{
    if(waiting || step!=='name') return
    if(await request({action:'relink',name:name.value,automatic:automatic.checked})) close()
  }
  btn('manualChair').onclick = ()=>prepare(true)
  btn('closeChair').onclick = close
  dialog.oncancel = event=>{ event.preventDefault(); close() }
  secondary.onclick = async ()=>{
    if (waiting) return
    if (step === 'welcome') {
      if (await request({action:'skip'})) close()
    } else if (step === 'name') show('welcome')
    else if (step === 'pending') show('name')
    else if (state.step === 'linked') {
      const action:ChairAction = state.enabled ? {action:'update',id:state.bot.id,enabled:false,automatic:state.automatic}
        : {action:'unlink',id:state.bot.id}
      if (await request(action)) close()
    }
  }
  el('chairForm').onsubmit = async event=>{
    event.preventDefault()
    if (waiting) return
    if (step === 'welcome') return show('name')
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
