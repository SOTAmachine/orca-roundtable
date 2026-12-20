import { boardFrom, libraryFrom, libraryKey, type Board, type Library, type LibraryEdit } from './project.ts'
import { handoff, planResult } from './brief.ts'
import { sessionId } from './archives.ts'
import type { Room } from './meeting.ts'
import { usageSummary } from './usage.ts'
import { copyText } from './editMenu.ts'

const el=(id:string)=>document.getElementById(id)!
const input=(id:string)=>el(id) as HTMLInputElement
const select=(id:string)=>el(id) as HTMLSelectElement
const button=(id:string)=>el(id) as HTMLButtonElement

export function toolsPanel(hooks:{
  room:()=>Room
  guardRecording:()=>boolean
  save:()=>void
  board:()=>Board
  useBoard:(board:Board)=>string
  notice:(text:string)=>void
}){
  let library:Library={boards:[],projects:[]}
  let draftId:string|undefined
  let busy=false
  let loaded=false
  const project=(id?:string)=>library.projects.find(p=>p.id===id)
  const choose=select('boardChoice')
  const projects=select('projects')
  const dialog=el('projectDialog') as HTMLDialogElement
  const draft=el('context') as HTMLTextAreaElement
  let setup=false
  const message=el('projectStatus')
  const boardStatus=el('boardStatus')
  function refreshBoards(){
    choose.replaceChildren(new Option('Select saved board',''),...library.boards.map(b=>new Option(b.name,b.name)))
    choose.onchange=()=>{
      input('boardName').value=choose.value
      button('applyBoard').disabled=button('forgetBoard').disabled=!choose.value
      button('forgetBoard').textContent='Delete'
    }
    choose.dispatchEvent(new Event('change'))
  }
  async function persist(edit:LibraryEdit,status:HTMLElement){
    if(busy || !loaded){status.textContent='Library unavailable. Reopen Ariadne’s Wake to retry.';return false}
    busy=true
    try{
      const result=await orca.plugin.request('room.libraryCommit',edit)
      if(result.changed){
        status.textContent='Another panel changed these settings. Reopen Ariadne’s Wake before saving.'
        return false
      }
      library=libraryFrom({...library,[edit.section]:edit.value})
      return true
    }catch{status.textContent='Could not save your changes locally.';return false}
    finally{busy=false}
  }
  function usage(){
    const output=el('usageRows')
    const rows=hooks.room().usage??[]
    output.replaceChildren()
    const total=document.createElement('strong')
    total.textContent=usageSummary(rows,library.rate)
    output.append(total)
    for(const row of rows){
      const entry=document.createElement('div')
      const detail=document.createElement('small')
      entry.textContent=row.name+' · '+(row.model||'Default model')
      detail.textContent=usageSummary([row],library.rate)+(row.failed?' · '+row.failed+' failed or interrupted':'')+
        (row.tokens?' · '+row.tokens.toLocaleString()+' reported tokens':'')
      entry.append(detail)
      output.append(entry)
    }
  }
  function sync(){
    const room=hooks.room()
    const current=project(room.projectId)
    const next=project(draftId)
    el('sharedProject').hidden=!current
    el('sharedProject').textContent=current?'Project memory on · '+current.name:''
    el('projectHint').textContent=current?'Shared with the board · '+current.name:'No project attached'
    el('editProject').textContent=current?'Review or change memory':'Choose or create a project'
    el('draftProject').hidden=!next
    el('draftProject').textContent=next?'Sharing project background · '+next.name:''
    button('handoff').disabled=!room.messages.length
    button('remember').disabled=!planResult(room)
    usage()
  }
  function link(id?:string){
    if(setup) draftId=id
    else{
      if(id) hooks.room().projectId=id
      else delete hooks.room().projectId
      hooks.save()
    }
    sync()
    dialog.close()
  }
  function populate(){
    const current=project(projects.value)
    input('projectName').value=current?.name??''
    draft.value=current?.context??''
    button('forgetProject').hidden=!current
    button('forgetProject').textContent='Delete project'
    message.textContent=''
  }
  function append(){
    const result=planResult(hooks.room())
    if(!result) return
    const text=[draft.value.trim(),result.text].filter(Boolean).join('\n\n')
    if(text.length>draft.maxLength){message.textContent='Shorten the background or paste a shorter excerpt. Limit 1,800 characters.';return}
    draft.value=text
    message.textContent='Brief added to the draft. Review before saving.'
  }
  function open(forNew:boolean,remember=false){
    if(hooks.guardRecording()) return
    setup=forNew
    projects.replaceChildren(new Option('New project',''),...library.projects.map(p=>new Option(p.name,p.id)))
    projects.value=project(setup?draftId:hooks.room().projectId)?.id??''
    button('appendDecision').hidden=!planResult(hooks.room())
    projects.onchange=()=>{populate();if(remember) append()}
    populate()
    if(remember) append()
    dialog.showModal()
  }
  function confirmRemoval(b:HTMLButtonElement){
    if(b.textContent==='Confirm delete') return true
    const label=b.textContent
    b.textContent='Confirm delete'
    setTimeout(()=>{if(b.textContent==='Confirm delete') b.textContent=label},4000)
    return false
  }
  async function init(){
    try{library=libraryFrom(await orca.storage.get(libraryKey));loaded=true}
    catch{hooks.notice('Local boards and project memory could not be opened.')}
    input('unitCost').value=library.rate===undefined?'':String(library.rate)
    refreshBoards()
    button('applyBoard').onclick=()=>{
      const board=library.boards.find(b=>b.name===choose.value)
      if(board) boardStatus.textContent=hooks.useBoard(board)
    }
    button('saveBoard').onclick=async()=>{
      const name=input('boardName').value.trim()
      const board=boardFrom({...hooks.board(),name})
      if(!name || board.people.length<2){boardStatus.textContent='Name the board and select at least two advisors.';return}
      const exists=library.boards.some(b=>b.name===name)
      if(exists && choose.value!==name){boardStatus.textContent='Select that board first to update it, or use another name.';return}
      const boards=library.boards.filter(b=>b.name!==name).concat(board)
      if(await persist({section:'boards',expected:library.boards,value:boards},boardStatus)){
        refreshBoards()
        choose.value=name
        choose.dispatchEvent(new Event('change'))
        boardStatus.textContent='Saved '+name+' · '+board.people.length+' advisors'
      }
    }
    button('forgetBoard').onclick=async()=>{
      if(!choose.value || !confirmRemoval(button('forgetBoard'))) return
      if(await persist({section:'boards',expected:library.boards,value:library.boards.filter(b=>b.name!==choose.value)},boardStatus)){
        refreshBoards()
        boardStatus.textContent='Board removed. Your current lineup is unchanged.'
      }
    }
    button('editProject').onclick=()=>open(false)
    button('sharedProject').onclick=()=>open(false)
    button('newProject').onclick=()=>open(true)
    button('remember').onclick=()=>open(false,true)
    button('appendDecision').onclick=append
    button('closeProject').onclick=()=>dialog.close()
    button('detach').onclick=()=>link()
    button('useProject').onclick=async()=>{
      const name=input('projectName').value.trim()
      const context=draft.value.trim()
      if(!name || !context){message.textContent='Enter a project name and background.';return}
      const id=projects.value || sessionId()
      if(library.projects.some(p=>p.id!==id && p.name===name)){message.textContent='Select the existing project or give this one a new name.';return}
      const next=library.projects.filter(p=>p.id!==id).concat({id,name,context})
      if(await persist({section:'projects',expected:library.projects,value:next},message)) link(id)
    }
    button('forgetProject').onclick=async()=>{
      const id=projects.value
      if(!id || !confirmRemoval(button('forgetProject'))) return
      if(await persist({section:'projects',expected:library.projects,value:library.projects.filter(p=>p.id!==id)},message)){
        if(hooks.room().projectId===id){delete hooks.room().projectId;hooks.save()}
        if(draftId===id) draftId=undefined
        sync()
        dialog.close()
      }
    }
    button('saveRate').onclick=async()=>{
      const field=input('unitCost')
      if(field.validity.badInput || !field.checkValidity()){hooks.notice('Enter a non-negative dollar amount.');return}
      const value=field.value?field.valueAsNumber:null
      if(await persist({section:'rate',expected:library.rate??null,value},el('usageRows'))) usage()
    }
    const sheet=el('handoffDialog') as HTMLDialogElement
    const text=el('handoffDraft') as HTMLTextAreaElement
    const status=el('handoffStatus')
    const help=status.textContent
    button('handoff').onclick=()=>{
      if(hooks.guardRecording()) return
      text.value=handoff(hooks.room(),project(hooks.room().projectId)?.name)
      status.textContent=help
      button('exportHandoff').disabled=!orca.files
      sheet.showModal()
    }
    button('closeHandoff').onclick=()=>sheet.close()
    sheet.onclose=()=>{text.value=''}
    button('copyHandoff').onclick=async()=>{
      if(await copyText(text.value)) status.textContent='Copied.'
      else{text.focus();text.select();status.textContent='Text selected. Use your system copy shortcut.'}
    }
    button('exportHandoff').onclick=async()=>{
      try{await orca.files?.saveAs({suggestedName:'Ariadne’s Wake handoff.md',mimeType:'text/markdown',data:text.value})}
      catch{status.textContent='Could not export. Use Copy instead.'}
    }
  }
  async function currentContext(id:string,context:string|undefined=project(id)?.context){
    if(!context) return false
    try{
      const saved=libraryFrom(await orca.storage.get(libraryKey))
      return saved.projects.some(p=>p.id===id && p.context===context)
    }catch{return false}
  }
  return {init,sync,usage,currentContext,context:()=>project(hooks.room().projectId)?.context,
    pending:()=>draftId,reset(){draftId=undefined;refreshBoards();sync()}}
}
