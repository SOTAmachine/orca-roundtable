import { sourceTitle } from './atlasView.ts'
import { destination, draftProblem, editedMark, sendPlan, instruction, type Review, type Receipt, type Version } from './execution.ts'
import { checkScope } from './releaseCheck.ts'
import { title } from './brief.ts'
import type { Room } from './meeting.ts'
import { meetingState, pendingQuestion, type MeetingState } from './outcomes.ts'
import type { Status } from './status.ts'

const el=(id:string)=>document.getElementById(id)!
const button=(id:string)=>el(id) as HTMLButtonElement
const select=(id:string)=>el(id) as HTMLSelectElement

export function showStatus(room:Room,state:MeetingState,busy:boolean,status:Status){
  const question=pendingQuestion(room)
  const chip=el('meetingStatus')
  chip.hidden=!room.messages.length
  // A screen reader announces the chip when its text changes, so unchanged text is left alone.
  if(chip.textContent!==status) chip.dataset.status=chip.textContent=status
  const asked=status==='Needs you' && state==='waiting'
  for(const name of ['meeting','plan']){
    const hint=el(name+'Hint')
    const text=question?'Your input needed · '+question:asked?'The chair needs your input. Check the latest reply.':''
    hint.parentElement!.hidden=!room.messages.length || busy || (!text && !(name==='meeting' && state==='ready'))
    hint.hidden=!text
    if(hint.textContent!==text) hint.textContent=text
    hint.classList.toggle('question',!!question)
    hint.title=question
  }
  button('planQuestion').hidden=button('chatQuestion').hidden=!question || busy
  button('chatExecute').hidden=state!=='ready'
  // Open evidence closes review before it can be opened. The reason is the one the plan check gives.
  const guarded=!!(room.pageReview || room.factCheck || room.adaptive || room.review || checkScope(room)?.official)
  const reason=!busy && guarded?sendPlan(room).problem ?? '':''
  const held=!!reason
  const review=button('planExecute'),note=el('planExecuteNote')
  review.disabled=busy || !room.messages.length || state==='archived' || held
  if(note.textContent!==reason) note.textContent=reason
  note.hidden=!reason
  if(reason) review.setAttribute('aria-describedby','planExecuteNote')
  else review.removeAttribute('aria-describedby')
}

type Hooks={
  room:()=>Room
  version:()=>Version
  problem:()=>string
  saved:()=>Promise<boolean>
  mark:()=>Promise<boolean>
  // A send was started and its approval is still open.
  pending:(value:boolean)=>void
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
    const edited=!!review.ticket && draft.value!==review.draft
    el('execEdited').hidden=!edited
    el('execEdited').textContent=edited?'Edited by you. The plan is sent with this note: “'+editedMark+'”':''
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
    draft.setAttribute('aria-label',enabled?'Editable plan':'Plan to send')
    if(!enabled)el('execEdited').hidden=true
    if(!enabled)el('execEvidence').replaceChildren()
    el('recipientFields').hidden=el('execApproval').hidden=send.hidden=!enabled
    send.disabled=true
    approve.checked=false
    consent=''
    if(!enabled) review={draft:''}
  }
  function finish(receipt:Receipt){
    hooks.pending(false)
    fields(false)
    el('executeHeading').textContent='Delivery record'
    el('executeScope').textContent=title(original)
    mark.hidden=reload.hidden=el('execMessage').hidden=el('execWarning').hidden=true
    cancel.textContent='Close'
    const accepted=receipt.state==='sent'
    feedback((accepted?'Sent · Orca accepted the request. Check the chat for progress.':
      'Delivery unconfirmed. Check the chat before taking further action. Sending this plan again is locked.')+
      (receipt.edited?'\nEdited by you before sending.':'')+'\n'+receipt.destination+'\n'+new Date(receipt.time).toLocaleString()+
      (receipt.requestId?'\nReceipt · '+receipt.requestId:''),accepted?'sent':'warning')
  }
  function failed(text:string){
    hooks.pending(false)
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
      draft.value=data.draft
      const evidence=el('execEvidence')
      if(data.sources?.length){
        const label=document.createElement('strong')
        label.textContent='Sources'
        evidence.append(label)
        for(const link of new Set<string>(data.sources)){
          const url=new URL(link)
          if(url.protocol!=='https:' || url.username || url.password || url.port)continue
          const source=document.createElement('button')
          source.type='button'
          source.className='source'
          source.title=url.href
          source.textContent=sourceTitle(link,new Map(data.titles??[]))
          source.onclick=()=>{void orca.shell?.openExternal(link)}
          if(!orca.shell)source.textContent+=' ('+link+')'
          evidence.append(' ',source)
        }
      }
      if(data.omitted?.length){
        const details=document.createElement('details'),summary=document.createElement('summary')
        summary.textContent='Left out of the plan'
        details.append(summary)
        for(const row of data.omitted){
          const p=document.createElement('p')
          p.textContent=row
          details.append(p)
        }
        evidence.append(details)
      }
      draft.rows=Math.max(9,Math.min(18,draft.value.split('\n').length+2))
      el('execMessage').hidden=!draft.value
      mark.hidden=['ready','archived'].includes(meetingState(original))
      reload.hidden=false
      el('execWarning').textContent=data.warning??''
      el('execWarning').hidden=!data.warning
      if(data.problem || !data.ticket) return failed(data.problem || changed)
      review=data
      fields(true)
      hooks.pending(true)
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
    hooks.pending(false)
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
    const confirmation={ticket:review.ticket,target:chat.value,draft:draft.value,approved:true,...(draft.value!==review.draft?{edited:true}:{})}
    lock(true)
    hooks.pending(false)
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
