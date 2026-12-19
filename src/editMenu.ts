type Field=HTMLInputElement|HTMLTextAreaElement

// Copy synchronously on the user's gesture. Orca panel frames can lack the
// async Clipboard API. Never replace the selection or focus a hidden input.
export async function copyText(text:string){
  if(!text) return false
  let copied=false
  const write=(event:ClipboardEvent)=>{
    if(!event.clipboardData) return
    event.clipboardData.setData('text/plain',text)
    event.preventDefault()
    copied=true
  }
  document.addEventListener('copy',write,{once:true})
  try{if(document.execCommand('copy') && copied) return true}
  catch{/* Try the clipboard API if provided by the host. */}
  finally{document.removeEventListener('copy',write)}
  try{await navigator.clipboard.writeText(text);return true}
  catch{return false}
}

function editField(target:Element){
  if(target instanceof HTMLTextAreaElement ||
     (target instanceof HTMLInputElement && target.selectionStart!==null)) return target
}

function replace(field:Field,start:number,end:number,text:string){
  field.setSelectionRange(start,end)
  // Chromium records this as one undoable edit and delivers the normal input event.
  if(document.execCommand(text?'insertText':'delete',false,text)) return
  field.setRangeText(text,start,end,'end')
  field.dispatchEvent(new Event('input',{bubbles:true}))
}

export function bindEditMenu(){
  const menu=document.createElement('div')
  menu.id='editMenu'
  menu.popover='manual'
  menu.setAttribute('role','menu')
  menu.setAttribute('aria-label','Text actions')
  const hint=document.createElement('div')
  hint.id='editHint'
  hint.popover='manual'
  hint.setAttribute('role','status')
  let timer=0
  function report(message:string){
    clearTimeout(timer)
    if(hint.matches(':popover-open')) hint.hidePopover()
    const parent=document.activeElement?.closest('dialog')??document.body
    parent.append(hint)
    hint.textContent=message
    hint.showPopover()
    timer=window.setTimeout(()=>hint.hidePopover(),2500)
  }
  async function copy(text:string){
    const ok=await copyText(text)
    report(ok?'Copied':'Select the text and use your keyboard to copy.')
    return ok
  }
  const actions=new WeakMap<HTMLButtonElement,()=>unknown>()
  const close=()=>{
    if(menu.matches(':popover-open')) menu.hidePopover()
    menu.replaceChildren()
  }
  function add(label:string,action:()=>unknown,disabled=false){
    const item=document.createElement('button')
    item.type='button'
    item.setAttribute('role','menuitem')
    item.textContent=label
    item.disabled=disabled
    actions.set(item,action)
    item.onmousedown=e=>e.preventDefault()
    item.onclick=e=>{
      if(!e.isTrusted) return
      close()
      void action()
    }
    menu.append(item)
  }
  function edit(field:Field){
    field.focus({preventScroll:true})
    const start=field.selectionStart!,end=field.selectionEnd!
    const value=field.value
    const selected=value.slice(start,end)
    const editable=()=>document.activeElement===field && !field.disabled && !field.readOnly &&
      !field.closest('[inert]') && !!field.getClientRects().length &&
      field.value===value && field.selectionStart===start && field.selectionEnd===end
    if(field.type!=='password'){
      if(!field.readOnly) add('Cut',async()=>{
        if(await copy(selected) && editable()) replace(field,start,end,'')
      },!selected)
      add('Copy',()=>copy(selected),!selected)
    }
    if(!field.readOnly) add('Paste',async()=>{
      if(!editable()) return
      const result=await orca.plugin.request('room.pasteText',{}, {timeoutMs:5000}).catch(()=>null)
      if(!editable()) return
      if(!result?.text) return report('No text pasted. Try your keyboard paste shortcut.')
      const text=result.text.replace(/\r\n?/g,'\n')
      if(field.maxLength>=0 && value.length-(end-start)+text.length>field.maxLength)
        return report('Too much text to paste. Shorten it or select more text.')
      replace(field,start,end,text)
    })
    add('Select all',()=>field.select(),!value)
  }
  function selectText(node:Element){
    const range=document.createRange()
    range.selectNodeContents(node)
    const selection=window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }
  window.addEventListener('contextmenu',event=>{
    const target=event.target
    if(!(target instanceof Element) || menu.contains(target)) return
    close()
    const field=editField(target)
    if(field && !field.disabled) edit(field)
    else if(!field){
      const selection=window.getSelection()
      const text=selection?.containsNode(target,true)?selection.toString():''
      const link=target.closest<HTMLElement>('.source')
      const message=target.closest('article')?.querySelector('p')
      const block=message??target.closest('p,.prose,.preview')
      if(text) add('Copy',()=>copy(text))
      if(link?.title) add('Copy link address',()=>copy(link.title))
      if(message) add('Copy message',()=>copy(message.innerText))
      else if(block && !text) add('Copy',()=>copy(block.textContent??''))
      if(block) add(message?'Select message':'Select text',()=>selectText(block))
    }
    if(!menu.childElementCount) return
    event.preventDefault()
    if(hint.matches(':popover-open')) hint.hidePopover()
    const parent=target.closest('dialog')??document.body
    parent.append(menu)
    menu.showPopover()
    menu.style.left=Math.max(4,Math.min(event.clientX,innerWidth-menu.offsetWidth-4))+'px'
    menu.style.top=Math.max(4,Math.min(event.clientY,innerHeight-menu.offsetHeight-4))+'px'
  },true)
  document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target as Node)) close()},true)
  document.addEventListener('scroll',e=>{if(e.target!==menu) close()},true)
  document.addEventListener('close',close,true)
  window.addEventListener('blur',close)
  window.addEventListener('resize',close)
  document.addEventListener('keydown',e=>{
    if(!e.isTrusted || !menu.matches(':popover-open')) return
    const items=Array.from(menu.querySelectorAll<HTMLButtonElement>('button:enabled'))
    const index=items.findIndex(item=>item.classList.contains('current'))
    if(!['ArrowDown','ArrowUp','Enter','Escape'].includes(e.key)){close();return}
    e.preventDefault()
    e.stopImmediatePropagation()
    if(e.key==='Escape'){close();return}
    if(e.key==='Enter'){
      const action=actions.get(items[index])
      close()
      if(action && !e.repeat) void action()
      return
    }
    const next=e.key==='ArrowDown'?(index+1)%items.length:(index<1?items.length:index)-1
    items.forEach((item,i)=>item.classList.toggle('current',i===next))
    items[next]?.scrollIntoView({block:'nearest'})
  },true)
  return copy
}
