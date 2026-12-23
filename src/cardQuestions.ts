import {instruction,suggestedChecks} from './claimBlocks.ts'
import {claimFact,sameFact} from './facts.ts'
import {tableAt} from './blocks.ts'
import type {Message} from './protocol.ts'
import type {CheckedRecord} from './checked.ts'

// Display only. Questions, advisor text and suggested checks never close evidence.
export function versionMatch(text:string,records:CheckedRecord[]){
  const fact=claimFact(text)
  if(fact && records.some(r=>sameFact(fact,r))) return 'Matches a direct read'
}
const settings=/\b(?:web switch|(?:web (?:search|access)|search|browsing) (?:is |was )?(?:off|disabled|unavailable)|(?:enable|turn on) (?:the )?(?:web|search))\b/i
const command=/\x60|\b(?:git|npm|npx|curl|gh|powershell|bash|wget)\s|https?:\/\/|--\w/i
export const displayable=(s:string)=>!!s && !settings.test(s) && !command.test(s) && !/unparsed statement|suggested check|[|…]/i.test(s)
export function howToCheck(messages:Message[]){
  const options=messages.filter(m=>m.by!=='you' && m.by!=='chair' && !m.error).flatMap(m=>suggestedChecks(m.text))
    .filter(s=>!settings.test(s) && s.length<300)
  const line=options.find(s=>command.test(s)) ?? options[0]
  if(!line) return
  const code=/\x60([^\x60]+)\x60/.exec(line)
  return code && /\b(?:git|npm|curl|gh)\s/i.test(code[1])?'Run '+code[0]+'.':line
}

// The original comparison stays available beside the review. It is not a direct read.
export function advisorTable(messages:Message[]){
  for(const m of messages){
    if(m.by==='you'||m.by==='chair'||m.error) continue
    const lines=m.text.split(/\r?\n/)
    for(let i=0;i<lines.length;i++){
      const table=tableAt(lines,i)
      if(table?.rows.length) return lines.slice(i,table.end).join('\n')
    }
  }
}

const several=/^(.+?)\s+(?:all\s+|each\s+|still\s+|currently\s+)*(?:remain|remains|stay|stays|are|is)\s+(?:all\s+|still\s+|currently\s+)*(?:unverified|unconfirmed|untested|unchecked|unknown|unresolved|open|not\s+(?:yet\s+)?(?:verified|confirmed|tested|checked|known))\.?$/i
function parts(sentence:string){
  const listed=several.exec(sentence)?.[1]
  if(!listed) return [sentence]
  const values=listed.split(/\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+/).map(v=>v.trim()).filter(Boolean)
  return values.every(part=>part.split(/\s+/).length<=6 && !/[.;:!?]/.test(part))?values:[sentence]
}
const subjects:[RegExp,string][]=[
  [/^commit matching$/i,'Do the release and catalog point to the same commit?'],
  [/^release checksums?$/i,'Does the download match the published checksum?'],
  [/^minimum Orca requirements$/i,'Which Orca version does the update require?'],
  [/^(?:installed )?compatibility$/i,'Is your installation compatible?'],
  [/^package integrity$/i,'Is the package itself intact?'],
  [/^(?:live )?(?:handoff|delivery) reliability$/i,'Do agent handoffs work reliably in a live meeting?'],
  [/^runtime(?: stability)?$/i,'Is the update stable in use?'],
  [/^live tag$/i,'Does the release tag still point to the expected commit?'],
  [/^independent verification$/i,'Has an independent check confirmed this?']
]
// Keep decision blockers ahead of secondary questions, preserving the
// chair's order within a group. A contradicted finding always goes first.
function impact(text:string){
  if(/\b(?:unsafe|data loss|irreversible|permission|consent|legal|security|blocked)\b/i.test(text)) return 0
  if(/\b(?:commits?|tags?|compatibility|compatible|integrity|checksums?|minimum|required|costs?|budget|deadlines?)\b/i.test(text)) return 1
  return 2
}
function asQuestion(input:string){
  const text=input.trim().replace(/[.!]+$/,'')
  if(!displayable(text) || instruction(text)) return ''
  const match=subjects.find(([re])=>re.test(text))
  if(match) return match[1]
  if(/^whether /i.test(text)){
    const part=text.slice(8)
    const invert=/^(.+?) (is|are|was|were|has|have|can|will) (.+)$/i.exec(part)
    if(invert) return invert[2][0].toUpperCase()+invert[2].slice(1)+' '+invert[1]+' '+invert[3]+'?'
    const verb=/^(.+?) (matches|supports|meets|works|requires) (.+)$/i.exec(part)
    if(verb) return 'Does '+verb[1]+' '+verb[2].replace(/ches$/,'ch').replace(/s$/,'')+' '+verb[3]+'?'
  }
  const short=/^([\w.-]+) (crashes|works|fails|starts|runs)$/i.exec(text)
  if(short) return 'Does '+short[1]+' '+short[2].replace(/ches$/,'ch').replace(/s$/,'')+'?'
  const long=/^([\w.-]+ requires [\w.-]+ [\d.]+)\s.+/i.exec(text)
  if(long && text.split(/\s+/).length>17) return 'Can we verify whether '+long[1]+'?'
  if(text.endsWith('?') && text.split(/\s+/).length>=3) return text
  if(text.split(/\s+/).length>17 || text.length>125 || /[:—]$/.test(text)) return ''
  if(text.split(/\s+/).length<3 || !/\b(?:[\w-]{3,}(?:s|ed)|is|are|has|have|will|can|may|could|should|must|was|were|does|did|do)\b/i.test(text)) return ''
  return 'Can we verify “'+text+'”?'
}
export function decisionQuestions(records:CheckedRecord[],lines:string[],context:string,risks:string[],held:boolean){
  const list:string[]=[]
  const put=(q:string)=>{if(q && !list.includes(q)) list.push(q)}
  for(const risk of risks) put(asQuestion(risk) || 'Which source resolves the conflict in Details?')
  const tag=records.find(r=>r.kind==='release')?.version
  const pair=tag && records.some(r=>r.kind==='catalog' && r.version===tag)
  const concerns=lines.filter(displayable).flatMap(parts).sort((a,b)=>impact(a)-impact(b))
  // A live tag check is distinct from the commit printed on a release page.
  const live=pair && /\blive (?:release )?tag\b/i.test(context) && /\b(?:pinned|pin|lock|commits?)\b/i.test(context)
  const minimums=new Set([...context.matchAll(/\b(?:Orca (?:is )?at least |minimum Orca version |requiring Orca |Orca (?=\d+\.\d+\.\d+ (?:or later|minimum))|reported (?=\d+\.\d+\.\d+ minimum))(\d+\.\d+\.\d+)\b/gi)].map(hit=>hit[1]))
  const minimum=minimums.size===1?[...minimums][0]:undefined
  if(live){
    put("Does the catalog's pinned commit match the v"+tag+" tag?")
    if(minimum) put('Does your Orca meet the '+minimum+' minimum?')
    if(/\b(?:package integrity|payload|checksum)\b/i.test(context)) put('Is the package itself intact?')
  }
  for(const concern of concerns){
    if(live && (/\b(?:commit|commits|live tag|catalog pin)\b/i.test(concern) || (minimum && /compatib|minimum/i.test(concern)))) continue
    put(asQuestion(concern))
  }
  if(!list.length && held) put('What evidence would justify this recommendation?')
  return {list,step:live && !risks.length?'Compare the release tag’s commit with the catalog pin.':''}
}
