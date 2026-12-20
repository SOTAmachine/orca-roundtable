import { destination, draftProblem, instruction, type Review, type Receipt, type Version } from './execution.ts'
import { title } from './brief.ts'
import type { Room } from './meeting.ts'
import { meetingState, pendingQuestion, statusHints, type MeetingState } from './outcomes.ts'

const el=(id:string)=>document.getElementById(id)!
const button=(id:string)=>el(id) as HTMLButtonElement
const select=(id:string)=>el(id) as HTMLSelectElement

export function showStatus(room:Room,state:MeetingState,busy:boolean){
  const question=pendingQuestion(room)
  const text=state!=='waiting'?statusHints[state]:question?'Your input needed · '+question:
    'No question was recorded. This status only flags a need for input.'
  for(const name of ['meeting','plan']){
    const field=select(name+'Status')
    field.value=state
    field.disabled=busy || !room.messages.length
    field.parentElement!.dataset.state=state
    field.title=statusHints[state]
    const hint=el(name+'Hint')
    if(hint.textContent!==text) hint.textContent=text
    hint.classList.toggle('question',!!question)
    hint.title=question
  }
  el('meetingState').hidden=!room.messages.length || busy
  button('planQuestion').hidden=button('chatQuestion').hidden=!question || busy
  button('chatExecute').hidden=state!=='ready'
  button('planExecute').disabled=busy || !room.messages.length || state==='archived'
}

type Hooks={
  room:()=>Room
  version:()=>Version
  problem:()=>string
  saved:()=>Promise<boolean>
  mark:()=>Promise<boolean>
}

export function executionPanel(hooks:Hooks){
  const dialog=el('executeDialog') as HTMLDialogElement
  const project=select('execProject'),chat=select('execChat')
  const draft=el('execDraft') as HTMLTextAreaElement
  const approve=el('approvePlan') as HTMLInputElement
  const message=el('execFeedback'),address=el('execDestination')
  const cancel=button('cancelExecution'),send=button('sendExecution'),reload=button('reloadTargets'),mark=button('readyOnly')
  let generation=0,busy=false
  let review:Review={draft:''},version:Version
  let original:Room
  let consent=''
  const selected=()=>review.targets?.find(t=>!t.busy && t.id===chat.value && t.workspace===project.value)
  const identity=()=>JSON.stringify([review.ticket,project.value,chat.value,draft.value])
  const stale=()=>original!==hooks.room() || JSON.stringify(version)!==JSON.stringify(hooks.version())
  const changed='Meeting changed. Close and review again.'
  function feedback(text:string,kind=''){
    message.textContent=text
    message.dataset.kind=kind
  }
  function validate(){
    const target=selected()
    const path=review.targets?.find(t=>t.workspace===project.value)?.path
    address.textContent=[path,target && destination(target)].filter(Boolean).join('\n')
    const issue=hooks.problem() || (stale()?changed:'') || draftProblem(draft.value)
    const reason=issue || (!project.value?'Choose a local Git workspace.':!target?
      (review.targets?.some(t=>t.workspace===project.value && !t.busy)?'Choose a receiving chat.':'All chats here are busy. Wait and refresh.'):'')
    approve.disabled=!!reason
    send.disabled=busy || !review.ticket || !!reason || !approve.checked || identity()!==consent
    feedback(reason || 'Sending can start work and use the chat’s permissions and quota.',issue?'warning':'')
  }
  function reset(){
    if(!review.ticket) return
    approve.checked=false
    consent=''
    validate()
  }
  project.onchange=()=>{
    chat.replaceChildren(new Option('Choose an agent chat…',''))
    for(const target of review.targets??[]) if(target.workspace===project.value){
      const option=new Option(target.agent+' · '+target.title+' · '+target.id.slice(0,8)+(target.busy?' (busy)':''),target.id)
      option.disabled=target.busy
      chat.add(option)
    }
    chat.disabled=!project.value
    reset()
  }
  chat.onchange=draft.oninput=reset
  approve.onchange=()=>{consent=approve.checked?identity():'';validate()}
  function fields(enabled:boolean){
    draft.readOnly=!enabled
    el('recipientFields').hidden=el('execApproval').hidden=send.hidden=!enabled
    send.disabled=true
    approve.checked=false
    consent=''
    if(!enabled) review={draft:''}
  }
  function finish(receipt:Receipt){
    fields(false)
    el('executeHeading').textContent='Delivery record'
    el('executeScope').textContent=title(original)
    mark.hidden=reload.hidden=el('execMessage').hidden=el('execWarning').hidden=true
    cancel.textContent='Close'
    const accepted=receipt.state==='sent'
    feedback((accepted?'Sent · Orca accepted the request. Check the chat for progress.':
      'Delivery unconfirmed. Check the chat before taking further action. Sending this plan again is locked.')+
      '\n'+receipt.destination+'\n'+new Date(receipt.time).toLocaleString()+
      (receipt.requestId?'\nReceipt · '+receipt.requestId:''),accepted?'sent':'warning')
  }
  function failed(text:string){
    fields(false)
    reload.hidden=false
    feedback(text,'warning')
  }
  async function load(refresh=false){
    const current=++generation
    fields(false)
    reload.hidden=mark.hidden=el('execWarning').hidden=true
    feedback('Checking the saved plan and local Orca chats…')
    try{
      const problem=hooks.problem()
      if(problem) return failed(problem)
      const saved=await hooks.saved()
      if(current!==generation || !dialog.open) return
      if(!saved || original!==hooks.room() || refresh && stale()) return failed(changed)
      version=hooks.version()
      const data=await orca.plugin.request('room.executionReview',version,{timeoutMs:20000})
      if(current!==generation || !dialog.open) return
      if(stale()) return failed(changed)
      if(data.receipt) return finish(data.receipt)
      if(!refresh || !draft.value) draft.value=data.draft
      draft.rows=Math.max(9,Math.min(18,draft.value.split('\n').length+2))
      el('execMessage').hidden=!draft.value
      mark.hidden=['ready','archived'].includes(meetingState(original))
      reload.hidden=false
      el('execWarning').textContent=data.warning??''
      el('execWarning').hidden=!data.warning
      if(data.problem || !data.ticket) return failed(data.problem || changed)
      review=data
      fields(true)
      project.replaceChildren(new Option('Choose a workspace…',''))
      const seen=new Set<string>()
      for(const t of review.targets??[]) if(!seen.has(t.workspace)){
        seen.add(t.workspace)
        project.add(new Option(t.project+' · '+t.path,t.workspace))
      }
      project.dispatchEvent(new Event('change'))
      project.focus()
    }catch{
      if(current===generation && dialog.open) failed('Could not verify the saved plan. Retry unsaved changes or reopen Nexus.')
    }
  }
  function open(){
    if(dialog.open || busy) return
    original=hooks.room()
    el('executeHeading').textContent='Review & send to agent'
    cancel.textContent='Cancel'
    draft.value=''
    el('execMessage').hidden=true
    el('executeScope').textContent=title(original)+' · Nothing is sent until you choose Send to agent.'
    el('execInstruction').textContent=instruction
    dialog.showModal()
    void load()
  }
  cancel.onclick=()=>{if(!busy) dialog.close()}
  dialog.oncancel=e=>{if(busy) e.preventDefault()}
  // The native close event is queued. A second review can already be open.
  dialog.onclose=()=>{
    if(dialog.open) return
    generation++
    draft.value=''
    fields(false)
  }
  reload.onclick=()=>void load(true)
  function lock(value:boolean){
    busy=value
    for(const control of [project,chat,draft,approve,mark,cancel,reload]) control.disabled=value
    send.disabled=true
  }
  mark.onclick=async()=>{
    if(busy || stale() || hooks.problem()) return failed(hooks.problem() || changed)
    lock(true)
    try{
      if(await hooks.mark()) dialog.close()
      else failed('Could not save Ready. Close and retry the meeting save.')
    }finally{lock(false)}
  }
  send.onclick=async event=>{
    if(!event.isTrusted || busy || send.disabled) return
    validate()
    if(send.disabled || !review.ticket || !selected()) return
    const confirmation={ticket:review.ticket,target:chat.value,draft:draft.value,approved:true}
    lock(true)
    feedback('Checking destination and sending…')
    try{
      const result=await orca.plugin.request('room.executionSend',confirmation,{timeoutMs:30000})
      if('error' in result) return failed('Not sent. '+result.error)
      finish(result.receipt)
      if(result.receipt.state==='sent' && !stale() && meetingState(original)!=='ready'){
        if(!await hooks.mark()) message.textContent+='\nCould not save Ready. Your request was accepted.'
      }
    }catch{
      failed('Delivery unknown. Check '+address.textContent+'. Refresh to look for a receipt without resending.')
    }finally{lock(false)}
  }
  return open
}
