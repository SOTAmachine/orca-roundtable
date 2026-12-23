import { advisorsName, freeDeepSeek, names, providerNames, providerOrder, modelDefaults, validModel, type Agent, type Catalog, type Models, type Preferences, type Tuning } from './protocol.ts'

type Commit = (agent:Agent, model:string|null, settings:Tuning)=>void

export function modelMenu(icon:(id:string)=>SVGSVGElement) {
  const el = (id:string)=>document.getElementById(id)!
  const button = (id:string)=>el(id) as HTMLButtonElement
  const menu = el('modelMenu') as HTMLDialogElement
  const search = el('modelSearch') as HTMLInputElement
  const results = el('modelResults')
  const rail = el('agentRail')
  const effort = el('effort') as HTMLInputElement
  const fast = button('fastMode')
  const cache = new Map<Agent,Catalog>()
  const pending = new Map<Agent,Promise<Catalog>>()
  let generation = 0

  function open(first:Agent, available:Agent[], invited:Agent[], models:Models, preferences:Preferences, commit:Commit) {
    const session = ++generation
    let agent = first
    let model = models[first]
    let settings = {...preferences[first]}
    const fallbackLabel = (id:Agent)=>id==='minimax' || id==='opencodego' || id==='glm' ? 'Default · '+modelDefaults[id] : 'Provider default'
    const tabs = new Map<Agent,HTMLButtonElement>()
    function load(id:Agent) {
      if (cache.has(id)) return
      let task = pending.get(id)
      if (!task) {
        task = orca.plugin.request('room.models',{agent:id},{timeoutMs:30000})
          .catch(():Catalog=>({models:[],source:'suggestions'}))
        pending.set(id,task)
      }
      task.then(data=>{
        if (pending.get(id)===task) {
          pending.delete(id)
          cache.set(id,data)
        }
        if (menu.open && session===generation && (agent===id || search.value.trim())) render()
      })
    }
    function select(id:Agent, value=id===agent ? model : models[id]) {
      if(id!==agent || value!==model) settings = value===models[id] ? {...preferences[id]} : {}
      agent = id
      model = value
      search.value = ''
      load(id)
      results.scrollTop = 0
      render()
    }
    function tools() {
      const rows = cache.get(agent)?.models
      const row = rows?.find(item=>model ? item.id===model : item.isDefault)
      const levels = row?.efforts ?? []
      const level = settings.effort ?? row?.defaultEffort
      const steps = row?.defaultEffort ? levels : [undefined,...levels]
      const showEffort = levels.length>0 && steps.length>1
      el('modelTools').hidden = !showEffort && !row?.fast
      el('effortGroup').hidden = !showEffort
      const index = Math.max(0,steps.indexOf(level))
      const title = steps[index] || 'default'
      const label = title==='xhigh' ? 'Extra high' : title[0].toUpperCase()+title.slice(1)
      el('effortLabel').textContent = label
      effort.max = String(steps.length-1)
      effort.value = String(index)
      effort.setAttribute('aria-valuetext',label)
      effort.style.setProperty('--step',100/steps.length+'%')
      effort.oninput = ()=>{
        if (!row) return
        model = row.id
        const value=steps[Number(effort.value)]
        if(value===undefined) delete settings.effort
        else settings.effort=value
        tools()
      }
      fast.hidden = !row?.fast
      fast.setAttribute('aria-pressed',String(!!settings.fast))
      fast.onclick = ()=>{
        if (!row) return
        model = row.id
        settings.fast = !settings.fast
        tools()
      }
      const summary = el('modelSummary')
      summary.textContent = settings.fast ? 'Fast · May cost more' : model || fallbackLabel(agent)
      summary.title = names[agent] + ' · ' + (model || fallbackLabel(agent))
    }
    function hint(text:string) {
      const p = document.createElement('p')
      p.textContent = text
      results.append(p)
    }
    function render() {
      for (const [id,tab] of tabs) tab.setAttribute('aria-pressed',String(agent===id))
      const query = search.value.trim()
      const match = query.toLowerCase()
      results.replaceChildren()
      let matches = 0
      for (const id of query ? [agent,...available.filter(a=>a!==agent)] : [agent]) {
        const data = cache.get(id)
        const rows = data?.models ?? []
        const current = id===agent ? model : models[id]
        if (!query && id==='opencode' && current===freeDeepSeek) {
          hint('DeepSeek Free uses your OpenCode seat. Shared text only. Free usage limits apply. No paid fallback.')
        }
        const defaultId = rows.find(row=>row.isDefault)?.id
        const options = rows.map(row=>({id:row.id,label:row.label}))
        if (current && !rows.some(row=>row.id===current)) options.unshift({id:current,label:current})
        const fallback = {id:'',label:fallbackLabel(id)}
        if (defaultId) options.push(fallback)
        else options.unshift(fallback)
        for (const item of options) {
          if (!(providerNames[id]+' '+item.label+' '+item.id).toLowerCase().includes(match)) continue
          matches++
          const b = document.createElement('button')
          b.title = names[id]+' · '+(item.id || item.label)
          const checked = id===agent && item.id===current
          b.setAttribute('aria-pressed',String(checked))
          if (query) b.append(icon(id))
          b.append(item.label)
          if (checked) b.append(icon('check'))
          b.onclick = ()=>{ select(id,item.id); tabs.get(id)?.scrollIntoView({block:'nearest'}) }
          results.append(b)
        }
        if (!query && !data) hint('Loading models from '+(id==='deepseek' || id==='opencodego' || id==='minimax' ? names[id] : 'Orca')+'…')
        if (!query && data?.source==='suggestions') hint('Live list unavailable. Choose a suggestion or enter a model ID above.')
      }
      if (query) for (const id of providerOrder) {
        if (available.includes(id) || !providerNames[id].toLowerCase().includes(match)) continue
        const b = document.createElement('button')
        b.disabled = true
        b.append(icon(id),providerNames[id]+' · Set up in '+advisorsName)
        results.append(b)
        matches++
      }
      if (query && available.some(id=>!cache.has(id))) hint('Searching other agents…')
      if (query && validModel(query) && !providerOrder.some(id=>id===match) && !cache.get(agent)?.models.some(m=>m.id===query)) {
        const b = document.createElement('button')
        b.className = 'custom'
        b.textContent = 'Use “'+query+'” with '+names[agent]
        b.onclick = ()=>select(agent,query)
        results.append(b)
      } else if (!matches) hint('No matches. Try another name or model ID.')
      button('removeAgent').hidden = !invited.includes(agent)
      const label = agent==='opencode' && model===freeDeepSeek ? 'DeepSeek' : names[agent]
      button('commitModel').textContent = (invited.includes(agent)?'Save':'Invite')+' '+label
      tools()
    }
    rail.replaceChildren()
    for (const id of providerOrder) {
      const tab = document.createElement('button')
      tab.className = id
      tab.disabled = !available.includes(id)
      tab.title = providerNames[id]+(tab.disabled ? ' · Connect in '+advisorsName : '')
      tab.setAttribute('aria-label',tab.disabled ? tab.title : tab.title+' models')
      tab.append(icon(id))
      tab.onclick = ()=>select(id)
      rail.append(tab)
      tabs.set(id,tab)
    }
    search.oninput = ()=>{
      if (search.value.trim()) for (const id of available) if (!pending.has(id)) load(id)
      results.scrollTop = 0
      render()
    }
    button('closeModels').onclick = ()=>menu.close()
    button('removeAgent').onclick = ()=>{ menu.close(); commit(agent,null,{}) }
    button('commitModel').onclick = ()=>{ menu.close(); commit(agent,model,settings) }
    select(first)
    menu.showModal()
    tabs.get(first)?.scrollIntoView({block:'nearest'})
    search.focus()
  }
  return {open,clear(){generation++;cache.clear();pending.clear()}}
}
