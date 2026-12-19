const el=(id:string)=>document.getElementById(id)!
const btn=(id:string)=>el(id) as HTMLButtonElement
type Field='question'|'topic'

export function voicePanel(notice:(s:string)=>void,changed:(field:Field)=>void){
  let running:AbortController|undefined
  let playing:HTMLButtonElement|undefined
  let listening:Field|undefined
  const finishFirst='Finish or cancel dictation first.'
  function guardRecording(){
    if(!listening) return false
    if(listening==='question'){
      el('questionVoice').querySelector<HTMLButtonElement>('.discard')?.focus()
      el('startHint').textContent=finishFirst
    }else notice(finishFirst)
    return true
  }
  const mic=(field:Field)=>btn(field==='topic'?'dictate':'dictateQuestion')
  let recorder:{id:string;timer:number;start?:number;bars:HTMLElement[];finish:boolean;draft?:string;received?:boolean;truncated?:boolean}|undefined
  function indicator(field:Field,active:boolean){
    const button=mic(field)
    button.setAttribute('aria-pressed',String(active))
    const status=el(field+'Voice')
    status.classList.toggle('listening',active)
    status.replaceChildren()
    status.hidden=!active
    if(active){
      const template=el('recorder') as HTMLTemplateElement
      status.append(template.content.cloneNode(true))
      const discard=status.querySelector<HTMLButtonElement>('.discard')!
      const accept=status.querySelector<HTMLButtonElement>('.accept')!
      discard.onclick=()=>{stop();button.focus()}
      accept.onclick=()=>void finish(field)
      discard.focus({preventScroll:true})
      const id=crypto.getRandomValues(new Uint32Array(4)).join('-')
      recorder={id,timer:0,finish:false,bars:Array.from(status.querySelectorAll('i'))}
    }else{
      clearInterval(recorder?.timer)
      recorder=undefined
    }
    changed(field)
  }
  function meter(id:string,level:number){
    if(!listening || !recorder || recorder.id!==id || recorder.finish || recorder.draft) return
    const status=el(listening+'Voice')
    if(recorder.start===undefined){
      const start=recorder.start=performance.now()
      status.querySelector('.voiceState')!.textContent='Listening…'
      const elapsed=status.querySelector('.elapsed')!.firstChild!
      recorder.timer=window.setInterval(()=>{
        if(!recorder || recorder.id!==id || recorder.finish || recorder.draft) return
        const seconds=Math.min(90,Math.round((performance.now()-start)/1000))
        const label=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')
        if(elapsed.nodeValue!==label) elapsed.nodeValue=label
      },1000)
    }
    const bars=recorder.bars
    // Move only the waveform. Never resize the bar or replace its children.
    const peak=level>1 ? Math.min(6,1+Math.round(Math.sqrt(level)*0.8)) : 1
    for(let i=0;i<bars.length;i++){
      const value=i===bars.length-1 ? (peak===1?'':'scaleY('+peak+')') : bars[i+1].style.transform
      if(bars[i].style.transform!==value) bars[i].style.transform=value
    }
  }
  async function finish(field:Field){
    const current=recorder
    if(!current || current.finish || listening!==field) return
    if(current.draft){insert(field,current.draft);return}
    current.finish=true
    const status=el(field+'Voice')
    status.querySelector<HTMLButtonElement>('.accept')!.disabled=true
    status.querySelector('.voiceState')!.textContent='Finishing…'
    const result=await orca.plugin.request('room.speech',{action:'finish',id:current.id},{timeoutMs:5000})
      .catch(()=>({error:'Could not finish dictation.'}))
    if(current===recorder && result.error){
      current.finish=false
      status.querySelector<HTMLButtonElement>('.accept')!.disabled=false
      status.querySelector('.voiceState')!.textContent='Try ✓ again'
    }
  }
  function stop(){
    if(recorder && !recorder.received){
      // Discard by panel and recording ID even if the host only cancels
      // the pending request on the renderer side.
      void orca.plugin.request('room.speech',{action:'cancel',id:recorder.id},{timeoutMs:3000}).catch(()=>{})
    }
    running?.abort()
    running=undefined
    if(listening){
      const field=listening
      listening=undefined
      indicator(field,false)
      if(el('notice').textContent===finishFirst) notice('')
    }
    if(playing){
      playing.setAttribute('aria-pressed','false')
      playing.title='Read aloud'
      playing=undefined
    }
  }
  function feedback(field:Field,message:string,permissionDenied=false){
    const status=el(field+'Voice')
    status.textContent=message
    status.hidden=false
    if(!permissionDenied) return
    const settings=document.createElement('button')
    settings.type='button'
    settings.textContent='Microphone settings'
    settings.onclick=async()=>{
      settings.disabled=true
      const result=await orca.plugin.request('room.speech',{action:'microphoneSettings'})
        .catch(()=>({error:'Open Windows Settings → Privacy & security → Microphone.'}))
      if(settings.isConnected && result.error) status.textContent=result.error
      settings.disabled=false
    }
    status.append(settings)
  }
  function canListen(field:Field){
    const input=el(field) as HTMLTextAreaElement
    return !document.hidden && !input.closest('[inert]') && !input.disabled && !input.readOnly && !mic(field).disabled &&
      (listening===field?el(field+'Voice'):input).getClientRects().length>0 && Array.from(document.querySelectorAll('dialog[open]')).every(d=>d.contains(input))
  }
  function clearFeedback(field:Field){
    const status=el(field+'Voice')
    status.hidden=true
    status.replaceChildren()
  }
  function reset(){
    stop()
    clearFeedback('topic')
    clearFeedback('question')
  }
  function insert(field:Field,text:string){
    if(!canListen(field)){stop();return}
    const truncated=recorder?.truncated
    stop()
    const input=el(field) as HTMLTextAreaElement
    const end=input.value.length
    const insertion=(end && !/\s$/.test(input.value)?' ':'')+text
    if(truncated || end+insertion.length>input.maxLength){
      feedback(field,truncated ? 'Transcript shortened. Copy the available text below.' : 'Draft full. Copy what you need from the transcript.')
      const transcript=document.createElement('textarea')
      transcript.readOnly=true
      transcript.setAttribute('aria-label','Dictation outside the draft')
      transcript.value=text
      const dismiss=document.createElement('button')
      dismiss.type='button'
      dismiss.textContent='Dismiss'
      dismiss.onclick=()=>{clearFeedback(field);input.focus()}
      el(field+'Voice').append(transcript,dismiss)
      transcript.select()
      return
    }
    input.setRangeText(insertion,end,end,'end')
    input.dispatchEvent(new Event('input',{bubbles:true}))
    input.focus()
  }
  async function dictate(field:Field){
    if(listening || !canListen(field)) return
    stop()
    const controller=running=new AbortController()
    listening=field
    indicator(field,true)
    const current=recorder!
    try{
      const result=await orca.plugin.request('room.speech',{action:'listen',id:current.id},{signal:controller.signal,timeoutMs:119000})
      current.received=true
      if(running!==controller) return
      if(!canListen(field)){stop();return}
      const text=result.text?.trim()
      current.truncated=result.truncated
      if(!text){
        stop()
        feedback(field,result.error??'No speech recognized. Try again.',result.permissionDenied)
      }else if(current.finish){
        insert(field,text)
      }else{
        // Even at the recording limit the host must choose whether to keep it.
        current.draft=text
        el(field+'Voice').querySelector('.voiceState')!.textContent='Ready'
      }
    }catch{
      if(running!==controller) return
      stop()
      feedback(field,'Dictation stopped. Try your keyboard microphone.')
    }
  }
  function bind(){
    orca.plugin.on('room.speechLevel',({id,level})=>meter(id,level))
    for(const field of ['topic','question'] as const){
      mic(field).onclick=()=>void dictate(field)
      el(field).addEventListener('input',()=>{
        if(listening!==field && !el(field+'Voice').querySelector('textarea')) clearFeedback(field)
      })
    }
    // Closing setup, archiving or opening another dialog ends capture immediately.
    new MutationObserver(()=>{
      if(listening && !canListen(listening)) stop()
    }).observe(document.body,{subtree:true,attributes:true,attributeFilter:['open','disabled','readonly','hidden','inert']})
    el('setup').addEventListener('close',()=>{if(!el('setup').hasAttribute('open')) clearFeedback('question')})
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape' && listening){
        event.preventDefault()
        event.stopPropagation()
        stop()
      }
    },true)
    document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()})
    window.addEventListener('pagehide',stop)
  }
  async function read(b:HTMLButtonElement,text:string){
    if(guardRecording()) return
    const cancel=playing===b
    stop()
    if(cancel) return
    const controller=running=new AbortController()
    playing=b
    b.setAttribute('aria-pressed','true')
    b.title='Stop reading'
    try{
      const result=await orca.plugin.request('room.speech',{action:'speak',text},{signal:controller.signal,timeoutMs:175000})
      if(result.error && running===controller) notice(result.error)
    }catch{if(running===controller) notice('Playback stopped.')}
    finally{if(running===controller) stop()}
  }
  return {bind,read,reset,guardRecording,get listening(){return listening}}
}
