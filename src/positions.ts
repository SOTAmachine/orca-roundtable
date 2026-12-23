import {lastHost,speaker,type Message} from './protocol.ts'
import {briefLabel} from './outcomes.ts'
import {plainClaim,sentences,versions} from './claimText.ts'
import {checkedRecords} from './checked.ts'
import type {Room} from './meeting.ts'

function field(text:string,pattern:RegExp){
  for(const line of text.split('\n')){
    const match=briefLabel(line)
    if(match && pattern.test(match[1])) return match[2]?.trim() ?? ''
  }
  return ''
}
const recommendation=(text:string)=>field(text,/^recommendation$/i)
function direction(text:string){
  const line=text.replace(/^[*_]+|[*_]+$/g,'').replace(/^(?:(?:provisionally|tentatively|for now|on balance),?\s+|I (?:would |recommend ))+/i,'')
  if(/^(?:update|upgrade|install)(?:\s|[.,!]|$)/i.test(line)) return 'update'
  if(/^(?:wait|defer|hold off|postpone|stay on|do not (?:upgrade|update|install)|don['’]t (?:upgrade|update|install))\b/i.test(line)) return 'wait'
}

function positions(room:Room){
  const host=lastHost(room.messages)
  if(host<0) return []
  const seats=new Map<string,Message>()
  for(const m of room.messages.slice(host+1)){
    if(m.phase==='position' && !m.error && m.by!=='chair' && m.by!=='you') seats.set(m.by,m)
  }
  return [...seats.values()].map(m=>{
    const advice=recommendation(m.text) || m.text.split('\n')[0]
    return {name:speaker(m),advice,choice:direction(advice),text:m.text}
  })
}

// Put the final positions and the separate public records ahead of the
// per-claim review. Do not let a long opening crowd out a final vote.
export function decisionContext(room:Room){
  const finals=positions(room)
  const checked=checkedRecords(room).map(f=>f.text)
  if(!finals.length && !checked.length) return ''
  const choices=finals.map(({name,choice,advice})=>{
    const said=advice.length<=180?advice:sentences(advice)[0]??''
    return {name,choice,...(said && said.length<=180?{advice:said}:{})}
  })
  const header='Checked by Nexus (direct reads only): '+JSON.stringify(checked)+'\nFinal positions (quoted advice): '
  const full=JSON.stringify(choices)
  return header+(full.length<=760?full:JSON.stringify(choices.map(({name,choice})=>({name,choice}))))
}

// For an explicit upgrade decision, flag a chair reply that contradicts what
// every advisor concluded. When the advisors differ, the chair's answer stands.
export function reconcile(room:Room,result:Message){
  if(result.by!=='chair' || result.error || result.phase!=='synthesis' || result.outcome==='waiting') return
  const host=room.messages[lastHost(room.messages)]
  if(!host || !/\b(?:upgrade|update|install)\b/i.test(host.text)) return
  const finals=positions(room)
  if(finals.length<2 || finals.some(f=>!f.choice)) return
  if(finals.some(f=>f.choice!==finals[0].choice))return
  const vote=finals[0].choice!
  const answer=direction(recommendation(result.text))
  const disagreement=field(result.text,/^disagreement/i)
  const described=/\b(?:both|all)(?: advisors)? (?:favou?r|recommend|support|prefer) (upgrad\w*|updat\w*|wait\w*|deferr\w*)/i.exec(disagreement)
  const stated=described?(/^up/i.test(described[1])?'update':'wait'):undefined
  const next=field(result.text,/^next/i)
  const reads=checkedRecords(room)
  const version=reads[0]?.version
  const sameVersion=version && reads.length===2 && reads.every(r=>r.version===version) &&
    finals.every(f=>[...versions(f.advice)].every(v=>v===version))
  const contested=finals.some(f=>[...versions(f.advice)].some(v=>finals.some(other=>versions(other.advice).size && !versions(other.advice).has(v))))
  if(contested)return
  const wrongVersion=sameVersion && [...versions(recommendation(result.text))].some(v=>v!==version)
  const commits=finals.map(f=>/\b(?:agree|match)\s+(?:on\s+)?(?:v[\d.]+\s+and\s+)?commit\s+[\x60*]*([a-f0-9]{7,40})\b/i.exec(f.text)?.[1])
  const common=commits[0] && commits.every(c=>c===commits[0])?commits[0]:undefined
  const wrongGap=common && /\bcommit matching\b/i.test(field(result.text,/^(?:unresolved|open)/i))
  if(answer===vote && !wrongVersion && !wrongGap && (!stated || stated===vote) && (!direction(next) || direction(next)===vote)) return
  const details=finals.map(f=>f.name+' — '+plainClaim(f.advice).text).join('\n')
  const reports=common?'Advisors report that the release, catalog and lock file agree on commit '+common+'. Nexus did not check the lock file.':''
  const all=finals.map(f=>f.text).join('\n')
  const gaps=[/\b(?:compatib\w*|minimum|installed Orca|Orca version)\b/i.test(all)?'Installed compatibility':'',
    /\b(?:integrity|checksum|content[- ]hash)\b/i.test(all)?'Package integrity':'',
    /\b(?:delivery|reliability|runtime)\b/i.test(all)?'Live delivery reliability':''].filter(Boolean)
  const advice=vote==='update' && sameVersion && finals.every(f=>/\b(?:Orca community catalog|Orca catalog)\b/i.test(f.advice))?
      'Update to Nexus v'+version+' through the Orca catalog if your installation is older and compatible.':
    plainClaim(sentences(finals[0].advice)[0]??'').text
  const step=gaps.includes('Installed compatibility')?'Check your installed Orca version against the catalog minimum.':
    'Check the remaining risk before acting.'
  const open=gaps.length?gaps.join(', ')+(gaps.length===1?' remains':' remain')+' unverified.':'The conditions in the final positions need checking.'
  const evidence=[...reads.map(r=>r.text),reports].filter(Boolean).join(' ')
  const text=['Recommendation — '+advice,'Supporting evidence — '+(evidence||'See the final positions.'),
    'Disagreements — '+details,
    'Unresolved questions — '+open,'Next action — '+step].join('\n')
  return {text,by:'Advisor consensus'}
}
