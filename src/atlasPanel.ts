import { topicMessages, type Room } from './meeting.ts'
import { fullTitles, joinedTitles, leftText, type Advice } from './advice.ts'
import { advisorLine, advisorReports, splitLinks } from './brief.ts'
import { sourceTitle, advisorClaims, atlasBrief, claimGroups, ownClaims, ownLabel, cutNote, evidenceLine, factLine, moreNote, nothingChecked, nothingOpen, plainClaim, readResearch, sourceDate, type AtlasBrief, type Evidence } from './atlasView.ts'
import { adaptiveSummary, shownAdaptive, usageLine } from './adaptive.ts'
import { stateLabels, type Review } from './evidenceReview.ts'
import { checkedRecords } from './checked.ts'
import {auditLabels} from './readAudit.ts'
import { renderBlocks } from './blocks.ts'

type Icon=(id:string)=>SVGSVGElement
type Paragraph=(text:string,links?:boolean)=>HTMLParagraphElement
type Hooks={
  room:()=>Room
  busy:()=>boolean
  // Plain tool status for the current topic, from the settings in force.
  tools?:()=>string
  jump:(index:number)=>void
  icon:Icon
  paragraph:Paragraph
  // Supplied by the panel. Cancels research for the meeting on screen only.
  cancelResearch?:()=>unknown
  recheck?:()=>unknown
}

function node<K extends keyof HTMLElementTagNameMap>(tag:K, style='', text='') {
  const element=document.createElement(tag)
  if(style) element.className=style
  element.textContent=text
  return element
}

export function meetingResearch(room:Room){
  return readResearch((room as {research?:unknown}).research)
}

// Research sources. Titles, dates and excerpts are plain text. Only a
// checked HTTPS address becomes a link, and only an explicit click opens it.
export function evidenceList(evidence:Evidence,checked:ReturnType<typeof checkedRecords>=[],paragraph?:Paragraph){
  const list=node('ul','evidence')
  for(const source of evidence.sources){
    const item=node('li',source.stale?'stale':'')
    const url=source.url
    if(url && orca.shell){
      const link=node('button','source',source.title)
      link.type='button'
      link.title=url
      link.onclick=async()=>{
        try { await orca.shell?.openExternal(url) }
        catch {
          if(item.querySelector('[role=alert]')) return
          const problem=node('p','fine','Could not open this source. Address · '+url)
          problem.setAttribute('role','alert')
          item.append(problem)
        }
      }
      item.append(link)
    } else item.append(node('strong','',source.title))
    const direct=checked.some(r=>r.url===source.url && r.date===source.date && r.title===source.title && r.excerpt===source.excerpt)
    const meta=node('small','evidenceMeta',source.kind==='project'?'Project':direct?'Web · version checked':'Web')
    const date=sourceDate(source.date)
    const when=node('time','',date.text)
    if(date.iso) when.dateTime=date.iso
    meta.append(' · ',when)
    if(source.stale) meta.append(' · ',node('span','staleMark','May be outdated'))
    item.append(meta)
    if(source.excerpt){
      const body=paragraph?paragraph(source.excerpt,true):renderBlocks(node('p'),source.excerpt)
      body.className='evidenceText'
      item.append(body)
    }
    if(url && !orca.shell) item.append(node('p','fine',url))
    list.append(item)
  }
  return list
}

// The whole review on demand: every checked claim with its author, state,
// source and reviewer. A source opens only on an explicit click.
// Every claim in full, grouped by what the review established. Drawn as plain text.
export function claimList(brief:AtlasBrief){
  const box=node('div','atlasClaims')
  const claims=advisorClaims(brief.claims),own=ownClaims(brief.claims)
  box.append(node('h4','',brief.claimHeading ?? 'Claims'))
  for(const [state,label] of [...claimGroups,['unparsed','Statements Nexus could not read'] as const]){
    const rows=claims.filter(claim=>(claim.unparsed?'unparsed':claim.state)===state)
    if(!rows.length) continue
    const group=node('div','claimGroup')
    group.dataset.state=state
    group.append(node('h5','',label+' · '+rows.length))
    const list=node('ul')
    for(const row of rows){
      const item=node('li')
      item.dataset.by=row.by
      item.append(node('span','claimLine',row.text+(row.cut?' …':'')),node('span','claimMeta',' — '+[row.by,row.date.startsWith('read ')?row.source.replace(/ · direct read$/,''):row.source,
        row.checked?row.date || 'undated':'',row.state==='confirmed'?'Matches a direct read':row.match,row.cut?cutNote:''].filter(Boolean).join(' · ')))
      list.append(item)
    }
    group.append(list)
    box.append(group)
  }
  // What the chair said on its own in its reply. Not a claim from the discussion, not reviewed, and it still holds the decision.
  if(own.length){
    const group=node('div','claimGroup')
    group.dataset.state='own'
    group.append(node('h5','',ownLabel(own[0].by)+' · '+own.length))
    const list=node('ul')
    for(const row of own){
      const item=node('li')
      item.dataset.by=row.by
      item.append(node('span','claimLine',row.text))
      list.append(item)
    }
    group.append(list)
    box.append(group)
  }
  return box
}

// The short lines of the card. With the full answer on the main page they stand in Details.
function shortLines(d:Advice){
  const list=node('ul','plainList'),lines:HTMLElement[]=d.why.length?[list]:[]
  for(const reason of d.why)list.append(node('li','',reason))
  if(d.split)lines.push(node('p','plainRow',d.split))
  if(d.weak){
    const line=node('p','plainRow',d.weak)
    line.dataset.part='evidence'
    lines.push(line)
  }
  if(d.change)lines.push(node('p','plainRow',d.change))
  return lines
}
// Details opens with these. Text only, like everything an advisor or Atlas wrote.
function fullAnswer(brief:AtlasBrief){
  const boxes:HTMLElement[]=[]
  const add=(part:'full'|'left',...rows:HTMLElement[])=>{
    const box=node('div','atlasClaims')
    box.dataset.part=part
    box.append(node('h4','',fullTitles[part]),...rows)
    boxes.push(box)
  }
  if(brief.plain?.whole) boxes.push(...shortLines({...brief.plain.decision!,split:undefined}))
  else if(brief.full) add('full',...brief.full.map(text=>node('p','fullText',text)))
  if(brief.left){
    const list=node('ul')
    for(const l of brief.left)list.append(node('li','',leftText(l)))
    add('left',list)
  }
  for(const text of brief.limits??[]) boxes.push(node('p','fine',text))
  return boxes
}
// The default card: the headline, then the full answer or four plain sentences' worth. Text only, so nothing an advisor wrote is ever drawn as markup.
export function plainCard(brief:AtlasBrief,paragraph?:Paragraph){
  const plain=brief.plain!, box=node('div','atlasPlain')
  const row=(label:string,text:string)=>{
    const line=node('p','plainRow')
    line.dataset.part=label
    line.append(node('strong','',label+':'),' '+text)
    box.append(line)
  }
  box.append(node('p','plainAdvice',plain.advice))
  if(plain.decision){
    const d=plain.decision
    for(const part of plain.whole??[]){
      if(typeof part==='string'){box.append(node('p','plainRow plainWhole',part));continue}
      const head=node('h4','plainRow plainWhole'),list=node(part.steps?'ol':'ul','plainList')
      head.append(node('strong','',part.label))
      list.append(...part.points.map(text=>node('li','',text)))
      box.append(...part.label?[head]:[],list)
    }
    box.append(...shortLines(plain.whole?{...d,why:[],weak:'',change:''}:d))
    if(d.first)row('First step',d.first)
  }
  // Where the advisors say a figure comes from. Kept apart from Checked.
  if(plain.cited?.length){
    const line=node('div','plainRow')
    line.dataset.part=plain.citedLabel ?? 'From the advisors'
    line.append(node('strong','',line.dataset.part+':'))
    for(const source of plain.cited){
      const p=paragraph?.(source.url,true)??node('p','',source.title)
      const links=p.querySelectorAll('button.source')
      if(!links.length)p.textContent=source.title
      for(const link of Array.from(links))link.textContent=source.title
      line.append(p)
    }
    box.append(line)
  }
  if(plain.label) box.append(node('p','plainLabel'+(plain.label.endsWith('saved advice')?' open':''),plain.label))
  if(brief.pageLinks?.length && paragraph){
    const line=node('div','plainRow')
    line.dataset.part='Checked'
    line.append(node('strong','','Checked'))
    for(const [i,fact] of plain.checked.entries()){
      const url=brief.pageLinks[i],host=new URL(url).hostname
      const p=paragraph(url,true)
      const label=(plain.decision?'':'['+(i+1)+'] ')+(brief.pageTitles?.[i]??sourceTitle(url))
      const links=p.querySelectorAll('button.source')
      if(!links.length)p.textContent=label
      for(const link of Array.from(links))link.textContent=label
      if(plain.decision)p.prepend(fact.text+' ')
      else p.append(document.createTextNode(fact.text.slice(host.length)))
      line.append(p)
    }
    box.append(line)
  }else if(!brief.audit && !plain.decision || plain.checked.length) row('Checked',plain.checked.length?plain.checked.map(factLine).join(' '):nothingChecked)
  // One open question per line, three at most. The rest are listed behind Details.
  if(plain.open.length){
    const part=node('div','plainRow')
    part.dataset.part='Saved questions'
    const list=node('ul','plainList')
    for(const line of plain.open) list.append(node('li','',line))
    part.append(node('strong','','Saved questions:'),list)
    if(plain.more.length) part.append(node('p','plainMore',moreNote(plain.more.length)))
    box.append(part)
  } else if(!brief.audit && !plain.decision) row('Saved questions',nothingOpen)
  if(plain.step) row('To decide',plain.step)
  return box
}
// Every open question, for Details, when the card could not show them all.
export function openList(brief:AtlasBrief,paragraph?:Paragraph){
  const all=[...brief.plain!.open,...brief.plain!.more], box=node('div','atlasOpenAll')
  box.append(node('h4','','Saved questions · '+all.length))
  const list=node('ul')
  for(const line of all){
    const item=node('li')
    if(paragraph) item.append(...Array.from(paragraph(line,true).childNodes))
    else item.append(line)
    list.append(item)
  }
  box.append(list)
  return box
}

// added: statements the chair made that no advisor made and nobody reviewed. They are listed with the reviewed
// claims, so the list and the count line above it agree.
export function reviewList(review:Review,added:{text:string;by:string}[]=[],claims:AtlasBrief['claims']=[]){
  const list=node('ul','evidence review')
  for(const f of review.findings){
    // Saved claims can hold an advisor's markdown. Drawn as plain words, and a row that states nothing is left out.
    const claim=plainClaim(f.claim).text
    if(!claim || f.unparsed) continue
    const match=claims.find(c=>c.message===f.message && c.text===claim)?.match
    const state=match?'reported':f.state
    const item=node('li','claim')
    item.dataset.state=state
    const head=node('p','claimHead')
    head.append(node('span','claimState',stateLabels[state]),' · '+f.by)
    item.append(head,node('p','evidenceText',claim))
    if(f.source){
      const meta=node('small','evidenceMeta','Source · ')
      const url=f.source.url
      if(url && orca.shell){
        const link=node('button','source',f.source.title)
        link.type='button'
        link.title=url
        link.onclick=()=>{void orca.shell?.openExternal(url).catch(()=>{})}
        meta.append(link)
      } else meta.append(f.source.title+(url?' · '+url:''))
      if(f.source.date) meta.append(' · '+sourceDate(f.source.date).text)
      else if(f.source.read) meta.append(' · read '+sourceDate(f.source.read).text)
      item.append(meta)
    }
    if(f.state==='confirmed' || match) item.append(node('small','evidenceMeta',match || 'Matches a direct read'))
    if(f.quote) item.append(node('small','evidenceMeta','Quote · “'+f.quote+'”'))
    if(f.reviewer) item.append(node('small','evidenceMeta','Reviewed by '+f.reviewer))
    if(f.note && !match) item.append(node('small','evidenceMeta',f.note==='No held evidence addresses this.'?
      'No source verified this whole statement.':f.note))
    list.append(item)
  }
  for(const row of added){
    const item=node('li','claim')
    item.dataset.state='own'
    const head=node('p','claimHead')
    head.append(node('span','claimState',ownLabel(row.by)))
    item.append(head,node('p','evidenceText',row.text),node('small','evidenceMeta','Stated in the final reply. No advisor said it and nobody reviewed it.'))
    list.append(item)
  }
  return list
}

export function atlasPanel(hooks:Hooks){
  const el=(id:string)=>document.getElementById(id)!
  const box=el('atlas'), feed=el('scroll')
  const talk=el('atlasTalk') as HTMLButtonElement, more=el('atlasMore') as HTMLButtonElement
  const statusMore=el('atlasStatusMore') as HTMLDetailsElement
  const cancel=el('atlasCancel') as HTMLButtonElement
  // choice is the reader's own pick for this topic. Until they pick, a current
  // answer or question stands alone and anything else shows the discussion.
  let choice:boolean|undefined, open=false, cancelling=false, cancelError='', drawn='', subject='', meeting=''
  let drawnAnswer=''

  function rich(target:HTMLElement,text:string){
    // Long bare addresses interrupt the short answer. Keep the original
    // link action, tooltip and the complete address in Sources.
    const compact=text.replace(/\n+\s*(?=https:\/\/)/gi,' ')
    const paragraph=hooks.paragraph(orca.shell?compact:splitLinks(compact)
      .map(part=>part.url && part.url===part.text?new URL(part.url).hostname:part.text).join(''),true)
    for(const link of Array.from(paragraph.querySelectorAll<HTMLButtonElement>('button.source'))){
      if(link.textContent!==link.title || !link.title.startsWith('https://')) continue
      link.textContent=new URL(link.title).hostname
      link.setAttribute('aria-label','Open '+link.title)
    }
    target.append(...Array.from(paragraph.childNodes))
    return target
  }
  function block(parent:HTMLElement,title:string,style:string){
    const part=node('div',style)
    part.append(node('h4','',title))
    parent.append(part)
    return part
  }

  function comparison(parent:HTMLElement,brief:AtlasBrief,where:string){
    if(!brief.comparison) return
    const box=node('details',where+'Comparison')
    box.append(node('summary','','Advisor comparison · unverified'),hooks.paragraph(brief.comparison,true))
    parent.append(box)
  }

  function render(){
    const room=hooks.room()
    const brief=atlasBrief(room)
    const evidence=meetingResearch(room)
    const reports=advisorLine(advisorReports(room.messages))
    const busy=hooks.busy()
    const topic=topicMessages(room.messages)
    const links=[...new Set(topic.filter(m=>!m.error).flatMap(m=>splitLinks(m.text).flatMap(part=>part.url?[part.url]:[])))]
    // A new topic or meeting starts with the short view again.
    const current=room.sessionId+'\n'+brief.goal
    if(current!==subject){subject=current;open=false;cancelError=''}
    // The pick lasts for the meeting. A new meeting opens on its answer again.
    if((room.sessionId ?? '')!==meeting){meeting=room.sessionId ?? '';choice=undefined}
    const checking=busy && !!(room.factCheck || room.pageReview)
    const shown=!checking && (brief.kind==='answer' || brief.kind==='question' || brief.kind==='research')
    const discussion=brief.kind==='empty' || (choice ?? !shown)
    // Progress has its own line beside the composer. The brief never repeats it.
    const status=checking?'Checking facts...':busy ? '' : brief.kind==='none' ? (brief.note || 'No recommendation yet.') : brief.kind==='earlier' ? brief.note : ''
    // A failed cancel is only worth reporting while the search is still running.
    if(evidence?.status!=='searching') cancelError=''
    const review=room.review, run=shownAdaptive(room)
    const state=JSON.stringify([brief,evidence,reports,busy,status,links,discussion,room.messages.length,open,cancelling,cancelError,!!orca.shell,!!hooks.cancelResearch,review,run])
    if(state===drawn) return
    drawn=state
    const turned=feed.hidden===discussion
    box.hidden=brief.kind==='empty'
    box.classList.toggle('brief',!discussion)
    feed.hidden=!discussion
    box.dataset.kind=brief.kind
    box.dataset.state=brief.state
    const question=brief.goal.length>100 && /^[^?\n]{12,140}\?(?=\s)/.exec(brief.goal)?.[0]
    const goal=question || brief.goal
    if(el('atlasGoal').textContent!==goal) el('atlasGoal').textContent=goal
    el('atlasGoal').title=brief.goal
    el('atlasChip').textContent=busy?'Working':brief.heading || (brief.kind==='none'?'No answer yet':'')
    talk.setAttribute('aria-expanded',String(discussion))
    const count=room.messages.length
    el('atlasTalkLabel').textContent=discussion ? 'Hide discussion' : 'Show discussion · '+count+(count===1?' message':' messages')

    const line=el('atlasStatus')
    line.textContent=status
    line.hidden=!status

    el('atlasAdvisorEvidence').hidden=!reports
    el('atlasAdvisorEvidence').textContent=reports
    // Round, reason and time, then what the independent review established.
    const runLine=adaptiveSummary(run), checked=brief.reviewLine ?? ''
    el('atlasRun').hidden=!runLine
    el('atlasRun').textContent=runLine?'Adaptive · '+runLine:''
    el('atlasRun').dataset.stop=run?.stop ?? ''
    el('atlasReview').hidden=!!brief.audit || !checked
    el('atlasReview').textContent=checked+(checked && review?.reviewers.length?' · Reviewed by '+review.reviewers.join(', '):'')
    el('atlasReview').dataset.status=review?.status ?? ''
    el('atlasReview').classList.toggle('attention',!!review && (review.status!=='reviewed' ||
      review.findings.some(f=>f.state==='contradicted' || f.state==='unsupported' || f.state==='stale')))
    // One status line stands for the lines above once the meeting is at rest. They open from it.
    const merged=!!brief.status && !busy && evidence?.status!=='searching'
    statusMore.hidden=!merged
    if(!merged) statusMore.open=false
    statusMore.parentElement!.classList.toggle('merged',merged)
    const compact=merged && !!brief.pageLinks
    if(compact){
      el('atlasAdvisorEvidence').hidden=true
      el('atlasRun').hidden=true
    }
    const statusLine=merged && !compact?brief.status!.line:''
    if(el('atlasStatusLine').textContent!==statusLine) el('atlasStatusLine').textContent=statusLine
    const tools=merged && !compact?hooks.tools?.() ?? '':''
    if(el('atlasTools').textContent!==tools) el('atlasTools').textContent=tools
    const foot=merged?brief.footer ?? '':''
    if(el('atlasFoot').textContent!==foot) el('atlasFoot').textContent=foot
    // Authors, sources and counts for every claim sit behind Details, with the status line.
    const claimKey=merged?JSON.stringify([brief.audit,brief.full,brief.left,brief.limits,brief.positions,brief.joined,brief.excerpts,brief.records,brief.claims,brief.plain,brief.comparison,brief.claimHeading]):''
    if(el('atlasClaimBox').dataset.key!==claimKey){
      el('atlasClaimBox').dataset.key=claimKey
      el('atlasClaimBox').replaceChildren(...merged && brief.plain?.more.length?[openList(brief,hooks.paragraph)]:[],...merged && brief.claims.length?[claimList(brief)]:[])
      if(merged && brief.audit){
        const box=el('atlasClaimBox')
        if(!compact)for(const detail of brief.records??[]) box.append(node('p','fine',detail))
        for(const label of auditLabels){
          const rows=brief.audit.filter(r=>r.outcome===label)
          if(!rows.length) continue
          const group=node('div','claimGroup'),list=node('ul')
          group.dataset.state=label==='Confirmed'?'confirmed':label==='Corrected'?'contradicted':label==='Advice'?'advice':'omitted'
          for(const row of rows){
            const item=node('li')
            item.dataset.by=row.by
            item.append(node('span','claimLine',row.text),node('span','claimMeta',' — '+row.by))
            list.append(item)
          }
          group.append(node('h5','',compact?'Other advisor statements':label+' · '+rows.length),list)
          const audit=node('div','atlasClaims')
          audit.append(group)
          box.append(audit)
        }
      }
      if(merged && brief.positions?.length){
        const box=node('div','atlasClaims'),list=node('ul')
        box.dataset.part='positions'
        for(const p of brief.positions){
          const [first,...rest]=p.text.split('\n'),item=node('li','',p.by+' · '+first)
          for(const line of rest)item.append(node('p','fullText',line))
          list.append(item)
        }
        box.append(node('h4','','Final positions'),list)
        el('atlasClaimBox').prepend(box)
      }
      if(merged && brief.joined){
        const boxes=(['added','settled','gaps'] as const).filter(part=>brief.joined![part].length).map(part=>{
          const box=node('div','atlasClaims'),list=node('ul')
          box.dataset.part=part
          for(const row of brief.joined![part])list.append(node('li','',typeof row==='string'?row:row.by+' · '+row.text))
          box.append(node('h4','',joinedTitles[part]),list)
          return box
        })
        el('atlasClaimBox').prepend(...boxes)
      }
      if(merged && brief.plain?.how) el('atlasClaimBox').append(node('h4','','How to check'),hooks.paragraph(brief.plain.how,true))
      if(merged) comparison(el('atlasClaimBox'),brief,'detail')
      if(merged && brief.plain && (brief.excerpts?.length || brief.plain.checked.length)){
        const box=node('div','atlasChecked'),list=node('ul')
        for(const [i,text] of (brief.excerpts?.map(p=>p.text)??brief.plain.checked.map(factLine)).entries()){
          const li=node('li','',text)
          const url=brief.excerpts?.[i]?.url
          if(url){
            const link=hooks.paragraph(url,true)
            const button=link.querySelector('button.source')
            if(button){ button.textContent=brief.excerpts?.[i].title??sourceTitle(url); li.append(' ',button) }
          }
          list.append(li)
        }
        box.append(node('h4','','Checked'),list)
        el('atlasClaimBox').prepend(box)
      }
      // The short lines come first, then what the full answer leaves out.
      if(merged && (brief.full || brief.left || brief.limits)) el('atlasClaimBox').prepend(...fullAnswer(brief))
    }
    statusMore.dataset.stop=run?.stop ?? ''
    const strip=el('atlasEvidence')
    strip.hidden=compact || !evidence
    if(evidence){
      strip.dataset.status=evidence.status
      el('atlasEvidenceText').textContent=evidenceLine(evidence)+(cancelError?' · '+cancelError:'')
      cancel.hidden=evidence.status!=='searching' || !hooks.cancelResearch
      cancel.disabled=cancelling
      cancel.textContent=cancelling?'Cancelling…':'Cancel research'
      // A limit on the evidence is visible without opening the sources.
      const limited=evidence.status==='partial' || evidence.status==='unavailable'
      el('atlasEvidenceNote').textContent=limited ? evidence.note ?? '' : ''
      el('atlasEvidenceNote').hidden=!!brief.audit || !limited || !evidence.note
    }

    const answer=el('atlasAnswer')
    answer.hidden=!shown || discussion
    const nextAnswer=shown?JSON.stringify([meeting,brief,!!orca.shell]):''
    if(drawnAnswer!==nextAnswer) answer.replaceChildren()
    if(shown && drawnAnswer!==nextAnswer && brief.plain){
      answer.append(plainCard(brief,hooks.paragraph))
      if(brief.note) answer.append(node('p','fine',brief.note))
    } else if(shown && drawnAnswer!==nextAnswer){
      const by=node('div','atlasBy')
      // The recommendation is the chair's. Without one, the card is Nexus's own statement of what is open.
      const lead=!!brief.held && !!brief.label && !!brief.provisional
      by.append(hooks.icon(brief.chair?'logo':'sparkIcon'),node('strong','',brief.held && !lead?'Nexus evidence check':brief.by),node('span','atlasKind',brief.heading))
      if(brief.input==='none') by.append(node('span','atlasQuiet','No input needed'))
      if(brief.at){
        const time=node('time','',new Date(brief.at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}))
        time.dateTime=new Date(brief.at).toISOString()
        by.append(time)
      }
      answer.append(by)
      // A requested human answer still comes first. When research blocks a
      // decision, show the provisional advice together with its conditions.
      const provisionalFirst=!lead && brief.kind==='research' && !!brief.provisional
      const provisional=()=>rich(block(answer,'Provisional recommendation','atlasPart atlasProvisional').appendChild(node('p')),brief.provisional)
      if(lead){
        answer.append(node('p','atlasFlag',brief.label!),rich(node('p','atlasText'),brief.provisional))
        // The one next step sits with the answer, above the evidence, so it is read without scrolling.
        if(brief.next?.kind==='step'){
          const next=node('p','atlasChange atlasStep')
          next.append(node('strong','','Next step · '),brief.next.text)
          answer.append(next)
        }
        if(brief.change){
          const change=node('p','atlasChange')
          change.append(node('strong','','What would change it · '),brief.change)
          answer.append(change)
        }
      }
      if(provisionalFirst) provisional()
      if(brief.text && !lead){
        const lead=rich(node('p','atlasText'),brief.text)
        if(provisionalFirst) block(answer,'What needs checking','atlasPart').append(lead)
        else answer.append(lead)
      }
      if(brief.provisional && !provisionalFirst && !lead) provisional()
      if(brief.reasons.length && !brief.held){
        const list=block(answer,'Why','atlasPart').appendChild(node('ul'))
        for(const reason of brief.reasons) rich(list.appendChild(node('li')),reason)
      }
      if(brief.caveats.length){
        const single=brief.caveats.length===1
        const part=block(answer,single?brief.caveats[0].label:'Uncertainty','atlasPart caveats')
        for(const caveat of brief.caveats){
          const row=node('p')
          if(!single) row.append(node('strong','',caveat.label+' · '))
          part.append(rich(row,caveat.text))
        }
      }
      // With a status line the order is answer, claims, status, next step. Otherwise the step stays with the answer.
      if(brief.next?.kind==='step' && !brief.status) rich(block(answer,'Next step','atlasPart atlasNext').appendChild(node('p')),brief.next.text)
      if(brief.note) answer.append(node('p','fine',brief.note))
    }
    if(shown && drawnAnswer!==nextAnswer && brief.retryRead && hooks.recheck && !busy){
      const retry=node('button','planLink',brief.retryRead)
      retry.id='retryFacts'
      if(brief.retryCost){
        retry.title=brief.retryCost
        retry.setAttribute('aria-description',brief.retryCost)
      }
      retry.onclick=()=>void hooks.recheck!()
      if(brief.plain?.decision && merged){
        for(const old of Array.from(el('atlasClaimBox').querySelectorAll('#retryFacts, .retryCost')))old.remove()
        el('atlasClaimBox').prepend(retry,...(brief.retryCost?[node('p','fine retryCost',brief.retryCost)]:[]))
      }else answer.append(retry)
    }
    drawnAnswer=nextAnswer
    const stepBox=el('atlasNextStep')
    const step=shown && !discussion && !brief.plain && brief.status && brief.next?.kind==='step' && !(brief.held && brief.label && brief.provisional)?brief.next.text:''
    stepBox.hidden=!step
    stepBox.className=step?'atlasPart atlasNext':''
    if(stepBox.dataset.text!==step){
      stepBox.dataset.text=step
      stepBox.replaceChildren()
      if(step){
        stepBox.append(node('h4','','Next step'))
        rich(stepBox.appendChild(node('p')),step)
      }
    }

    const expandable=brief.source>=0 || !!evidence?.sources.length || links.length>0 || !!evidence?.note || !!review || !!run
    // Sources and the whole answer sit one action from the brief.
    more.hidden=(brief.audit?!brief.recordSources?.length:!expandable) || discussion
    more.setAttribute('aria-expanded',String(open && !more.hidden))
    el('atlasMoreLabel').textContent=brief.audit?'Sources':brief.kind==='earlier'?'Sources and earlier answer':'Sources and full answer'
    const full=el('atlasFull')
    full.replaceChildren()
    full.hidden=!open || more.hidden
    if(!full.hidden){
      if(brief.retryCost && !merged) full.append(node('p','fine retryCost',brief.retryCost))
      const sources=block(full,'Sources','atlasPart')
      if(goal!==brief.goal) sources.append(node('h5','','Full question'),node('p','',brief.goal))
      for(const url of new Set(brief.recordSources??[])){
        const p=hooks.paragraph(url,true)
        const buttons=Array.from(p.querySelectorAll('button.source'))
        if(!buttons.length)p.textContent=sourceTitle(url)
        for(const button of buttons)button.textContent=sourceTitle(url)
        sources.append(p)
      }
      if(!brief.audit && evidence?.sources.length) sources.append(node('h5','','Automatic research'),evidenceList(evidence,checkedRecords(room),hooks.paragraph))
      if(!brief.audit && evidence?.note) sources.append(node('p','fine',evidence.note))
      if(!brief.audit && links.length){
        sources.append(node('h5','','Links shared in the discussion'))
        for(const link of links) sources.append(hooks.paragraph(link,true))
      }
      if(!brief.recordSources?.length && !evidence?.sources.length && !links.length) sources.append(node('p','fine',
        evidence?.status==='searching'?'Sources are still being checked.':'No sources were recorded for this topic.'))
      comparison(sources,brief,'source')
      if(!brief.audit && (review || run)){
        const part=block(full,'Independent evidence review','atlasPart')
        if(review && !brief.audit){
          part.append(node('p','fine',checked+(review.reviewers.length?' · Reviewed by '+review.reviewers.join(', '):'')))
          if(review.note) part.append(node('p','fine',review.note))
          const added=brief.claims.filter(claim=>claim.message===undefined).map(({text,by})=>({text,by}))
          if(review.findings.length || added.length) part.append(reviewList(review,added,brief.claims))
        }
        if(run) part.append(node('h5','','Adaptive meeting'),node('p','',runLine),node('p','fine',usageLine(run)))
      }
      if(!brief.audit && brief.source>=0){
        const part=block(full,brief.kind==='earlier'?brief.heading+' · '+brief.by+' · not current':'Full answer · '+brief.by,'atlasPart')
        if(brief.claimHeading && (brief.headline || brief.claims.some(c=>c.state==='confirmed'))) part.append(node('p','fine',brief.claimHeading))
        for(const section of brief.sections){
          part.append(node('h5','',section.label))
          const text=hooks.paragraph(section.text,!brief.pageLinks)
          if(section.missing) text.className='fine'
          part.append(text)
        }
        comparison(part,brief,'answer')
        const view=node('button','planLink','View in chat')
        view.type='button'
        view.append(hooks.icon('reply'))
        view.onclick=()=>hooks.jump(brief.source)
        part.append(view)
      }
    }
    if(brief.next?.kind==='refresh' && !busy && !shown){
      // Shown with the status line. The existing controls below still own the request.
      line.textContent=status+' '+brief.next.text
    }
    if(turned){
      if(discussion) feed.scrollTop=feed.scrollHeight
      else box.scrollTop=0
    }
  }

  // Jumping to a message or searching needs the discussion on screen.
  function reveal(){
    if(box.hidden || !feed.hidden) return
    choice=true
    render()
  }
  talk.onclick=()=>{choice=!feed.hidden ? false : true;render()}
  more.onclick=()=>{open=!open;render()}
  cancel.onclick=async()=>{
    if(cancelling || !hooks.cancelResearch) return
    cancelling=true
    cancelError=''
    render()
    try { await hooks.cancelResearch() }
    catch { cancelError='Could not cancel. Try again.' }
    finally { cancelling=false;render() }
  }
  return {render,reveal}
}
