import { restore, transcript, type Room } from './meeting.ts'
import { ids, speaker } from './protocol.ts'
import { isCurrentBrief, brief, title, planResult } from './brief.ts'
import { meetingStatus } from './status.ts'
import { sendRequest, storable, storeArchive } from './transfer.ts'

const prefix='archive-v1-'
export function sessionId(){
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
}
// A snapshot can succeed even when saving the archived status fails. Late
// usage totals alone do not make the retry a new version of the discussion.
const preserved=new WeakMap<Room,string>()
function version(room:Room){
  const {archiveSource,sessionId,usage,chairId,autoChair,projectId,research,review,adaptive,length,state,...rest}=restore(room,[...ids])
  return JSON.stringify({...rest,state:state==='archived'?undefined:state})
}
export async function archive(room:Room,write:(key:string,value:Room)=>Promise<unknown>=storeArchive,
    read:(key:string)=>Promise<unknown>=key=>orca.storage.get(key)) {
  if(room.archiveSource){
    const source=await read(room.archiveSource)
    if(source && !room.projectId && version(room)===version(restore(source,[...ids]))) return
  }
  const contents=JSON.stringify({...room,usage:undefined})
  if(preserved.get(room)===contents) return
  // A restored meeting can hold optional fields set to undefined, which Orca refuses to store.
  await write(prefix+Date.now()+'-'+sessionId(),JSON.parse(storable(room).payload))
  preserved.set(room,contents)
}

// When the meeting last ran: its newest message. The key only records when it was moved to history, which is
// when the next meeting started. Older meetings without message times fall back to that.
export function archiveTime(key:string,room:{messages:{at?:number}[]}){
  const saved=parseInt(key.slice(prefix.length),10)
  const ran=Math.max(0,...room.messages.map(m=>typeof m.at==='number' && Number.isFinite(m.at) && m.at>0 && m.at<=saved?m.at:0))
  return ran || saved
}
export function matchesArchive(room:Room,query:string) {
  const words=query.trim().toLowerCase().split(/\s+/)
  const content=[title(room),room.notes,...room.messages.map(m=>speaker(m)+' '+m.text)].join('\n').toLowerCase()
  return words.every(word=>content.includes(word))
}

// The host can edit this excerpt. Private notes and routing mentions stay out.
export function decisionReference(room:Room){
  const result=planResult(room)
  if(!result) return ''
  const excerpt=result.text.length>1100?result.text.slice(0,1099)+'…':result.text
  return ('Prior meeting “'+title(room)+'” ('+speaker(result)+', '+(isCurrentBrief(room,result)?'brief':'earlier brief')+')\n'+excerpt)
    .replaceAll('@','＠').replace(/https:\/\//gi,'https∶//')
}

type Actions={
  rename:(name:string)=>Promise<void>
  reopen:(saved:Room)=>Promise<void>
  insert:(reference:string)=>void
}

export async function openHistory(current:Room,actions:Actions){
  const dialog=document.getElementById('historyDialog') as HTMLDialogElement
  const list=document.getElementById('archiveList')!
  const info=document.getElementById('historyInfo')!
  const query=document.getElementById('historySearch') as HTMLInputElement
  const name=document.getElementById('meetingName') as HTMLInputElement
  const save=document.getElementById('saveName') as HTMLButtonElement
  const close=document.getElementById('closeHistory') as HTMLButtonElement
  close.onclick=()=>dialog.close()
  const entries:{key:string;room:Room;expected:unknown}[]=[]
  let keys:string[]=[]
  let failed=0
  async function perform(fn:()=>Promise<void>|void) {
    dialog.inert=true
    try {await fn()}
    catch(e){info.textContent=e instanceof HistoryError?e.message:'Could not complete that change. Check local storage and try again.'}
    finally {dialog.inert=false}
  }
  name.value=title(current)
  document.getElementById('currentTitle')!.hidden=!current.messages.length
  save.onclick=()=>void perform(async()=>{
    if(!name.value.trim()) throw new HistoryError('Enter a meeting name first.')
    await actions.rename(name.value.trim())
    info.textContent='Meeting renamed.'
  })
  list.replaceChildren()
  query.value=''
  info.textContent='Loading local meetings…'
  dialog.showModal()
  query.focus()
  // Closing the dialog cancels any remaining reads and drops private previews.
  let disposed=false
  dialog.onclose=()=>{disposed=true;list.replaceChildren();query.value='';name.value='';entries.length=0}
  function render(){
    list.replaceChildren()
    const found=entries.filter(item=>matchesArchive(item.room,query.value))
    info.textContent=(found.length?found.length+' saved '+(found.length===1?'meeting':'meetings') :
      entries.length?'No matches.':'Meetings appear here when you archive or replace them.')+
      (failed?' · '+failed+' unreadable':'')
    for(const entry of found){
      const {key,room}=entry
      const item=document.createElement('details')
      const heading=document.createElement('summary')
      const date=document.createElement('time')
      date.textContent=new Date(archiveTime(key,room)).toLocaleString()+' · '+(room.state==='archived'?'Archived':meetingStatus(room))
      const snippet=document.createElement('div')
      snippet.className='fine'
      snippet.textContent=(planResult(room)?.text || room.messages[0]?.text || '').replace(/\s+/g,' ').slice(0,120)
      heading.append(title(room),date,snippet)
      const content=document.createElement('div')
      item.append(heading,content)
      list.append(item)
      item.ontoggle=()=>{
        content.replaceChildren()
        if(!item.open) return
        function button(label:string,fn:()=>void|Promise<void>){
          const b=document.createElement('button')
          b.type='button'
          b.textContent=label
          b.onclick=()=>void perform(fn)
          content.append(b)
          return b
        }
        const reference=decisionReference(room)
        const help=document.createElement('p')
        help.className='fine'
        help.textContent='Reopen saves your current meeting first. A reference goes into an editable draft. No requests are sent.'
        content.append(help)
        button('Reopen copy',async()=>{await actions.reopen({...room,archiveSource:key});dialog.close()})
        if(reference) button('Reference in new meeting',()=>{actions.insert(reference);dialog.close()})
        const rename=button('Rename',()=>{
          rename.disabled=true
          const field=document.createElement('input')
          field.maxLength=90
          field.value=title(room)
          field.setAttribute('aria-label','Saved meeting name')
          content.prepend(field)
          const commit=button('Save name',async()=>{
            const value=field.value.trim()
            if(!value) throw new HistoryError('Enter a meeting name first.')
            const result=await sendRequest('room.archiveEdit',{key,expected:entry.expected,name:value})
            if(result.changed) throw new HistoryError('This copy changed. Reopen history to review it.')
            entry.expected={...entry.expected as object,name:value}
            room.name=value
            render()
          })
          field.after(commit)
          field.focus()
          field.select()
        })
        for(const type of ['Brief','Transcript'] as const){
          const exportButton=button('Export '+type.toLowerCase(),async()=>{
            await orca.files?.saveAs({suggestedName:type+'.md',mimeType:'text/markdown',
              data:type==='Brief'?brief(room):transcript(room.messages)})
          })
          exportButton.disabled=!orca.files
        }
        const remove=button('Delete copy',()=>{
          remove.disabled=true
          const confirm=button('Permanently delete this saved copy',async()=>{
            const result=await sendRequest('room.archiveEdit',{key,expected:entry.expected,confirmDelete:true})
            if(result.changed) throw new HistoryError('This copy changed. Reopen history to review it.')
            if(disposed) return
            preserved.delete(current)
            entries.splice(entries.indexOf(entry),1)
            render()
          })
          const cancel=button('Cancel deletion',()=>{confirm.remove();cancel.remove();remove.disabled=false})
          cancel.focus()
        })
        const preview=document.createElement('div')
        preview.className='savedPreview'
        const add=(heading:string,text:string)=>{
          const who=document.createElement('strong')
          who.textContent=heading
          const body=document.createElement('p')
          body.textContent=text
          preview.append(who,body)
        }
        const decision=planResult(room)
        if(decision) add(isCurrentBrief(room,decision)?'Decision brief':'Earlier brief',decision.text)
        if(room.notes) add('Private notes',room.notes)
        room.messages.forEach((m,i)=>{
          if(m!==decision) add(speaker(m)+(m.error?' · Unavailable':'')+(room.pins.includes(i)?' · Pinned':''),m.text)
        })
        content.append(preview)
      }
    }
    if(keys.length){
      const more=document.createElement('button')
      more.textContent='Load more · '+keys.length+' remaining'
      more.onclick=()=>void loadPage()
      list.append(more)
      info.textContent+=' · Search covers loaded meetings'
    }
  }
  let loading=false
  async function loadPage(){
    if(loading || disposed) return
    loading=true
    const page=keys.splice(0,20)
    for(let i=0;i<page.length && !disposed;i+=4){
      const rows=await Promise.all(page.slice(i,i+4).map(async key=>{
        try{
          const expected=await orca.storage.get(key)
          if(!expected) throw Error()
          return {key,expected,room:restore(expected,[...ids])}
        }catch{failed++}
      }))
      if(disposed) return
      for(const row of rows) if(row) entries.push(row)
    }
    loading=false
    if(!disposed) render()
  }
  query.oninput=render
  try{
    keys=(await orca.storage.keys()).filter(k=>k.startsWith(prefix)).sort().reverse()
    await loadPage()
  } catch {info.textContent='Could not load your local archive.'}
}

export class HistoryError extends Error {}
