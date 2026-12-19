// Shared response style for every advisor and chairman.
// No access to local skill files, tools or account preferences is needed.
import type { Message } from './protocol.ts'
export type FocusMode = 'chair'|'all'|'off'
export const defaultFocus:FocusMode='all'
export function isFocusMode(value:unknown):value is FocusMode {
  return value==='chair' || value==='all' || value==='off'
}

export function focusCommand(input:string):FocusMode|undefined {
  switch(input.trim().toLowerCase()){
    case 'normal mode': case 'stop adhd mode': return 'off'
    case 'focus mode': case '$i-have-adhd': return defaultFocus
    case 'focus mode all': return 'all'
  }
}

export function focusGuidance(mode:FocusMode=defaultFocus,forChairOrBrief=true){
  if(!focused(mode,forChairOrBrief)) return ''
  const style='Focus Mode. Keep your own voice and independent judgment. After any required control tag, lead with the answer, key objection or smallest useful action on its own line. Use short sentences. Separate distinct points with a blank line. Number action steps. Skip filler and repetition. Preserve material evidence, dissent, risks and uncertainty. Separate observations from guesses. Respect requests for detail or a specific format within the task rules.'
  if(!forChairOrBrief) return style+' Stay on the current question. Consider practical alternatives before declaring something impossible or recommending a purchase. If the host needs to act, end with one practical next step they can start in under two minutes. Avoid repeating another advisor’s step.'
  return style+' Compare practical alternatives before recommending a purchase or ruling an option out. Distinguish untested from impossible. For a handoff, state what was verified and what remains open. Explain failures plainly and give the next check. Number steps when useful, usually five or fewer. If the host needs to act, end with one concrete step they can start in under two minutes. Otherwise finish with the result. Keep the required tags and brief labels. This style grants no additional permissions.'
}

export function focused(mode:FocusMode=defaultFocus,chairOrBrief=false){
  return mode==='all' || (mode==='chair' && chairOrBrief)
}

// This is a view of the reply only. Never rewrite saved text, quotes, prompts
// or exports. Respect existing formatting, lists, code and machine-readable data.
const sentences=new Intl.Segmenter('en',{granularity:'sentence'})
export function focusLayout(m:Message,mode?:FocusMode):{text:string;lead?:number}{
  const {text}=m
  if(m.error || m.by==='you' || !focused(mode,m.by==='chair' || m.summary) ||
    text.length<150 || /[\n\r\x60|]|\*\*|^\s*(?:[-*#>•]|\d+[.)]\s|[[{<])/.test(text)) return {text}
  const points:string[]=[]
  for(const {segment} of sentences.segment(text)){
    const prev=points.at(-1)
    if(prev && /(?:\b(?:Mr|Dr|Mrs|Ms|Prof|St|vs|e\.g|i\.e|etc)|\b[A-Z]|\b(?:[A-Z]\.)+[A-Z])\.$/.test(prev.trimEnd())){
      points[points.length-1]+=segment
    }else points.push(segment)
  }
  if(points.length<2) return {text}
  const lead=points[0].trimEnd().length
  return {text:points.map(s=>s.trimEnd()).join('\n\n'),...(lead<=220?{lead}:{})}
}
