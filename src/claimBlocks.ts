import {tableAt} from './blocks.ts'
import {operationClaim} from './claimText.ts'

// Instructions are suggestions, not reports of completed work. Preserve
// their original inline code and URLs for the reader in Details.
const imperative=/^(?:please\s+)?(?:run|execute|compare|verify|check|recheck|test|inspect|confirm|open|download|install|update|upgrade|wait|look up|review|read|try|use|fetch|click|select|ensure|make sure|validate|ask|find|determine|visit|go to|copy|paste|keep|avoid|do not|don['’]t)\s+(?!(?:is|was|has|had|requires|supports|failed|succeeded|completed|remains|shows|lists|says|reports)\b)/i
const command=/^(?:[$>]\s*)?(?:git|npm|npx|pnpm|yarn|curl|wget|python3?|pip3?|cargo|node|powershell|bash|sh|docker|gh)\s+\S/i
export function instruction(line:string){
  const text=line.replace(/^\s*(?:[-*+•]\s+|\d+[.)]\s+)?(?:\*\*|\x60)*/,'').replace(/^(?:next (?:step|action)|suggested check|command)\s*[:—-]\s*\**/i,'')
  return !operationClaim(text) && (imperative.test(text) || command.test(text))
}
export function suggestedChecks(text:string){
  return text.split(/\r?\n/).map(s=>s.trim().replace(/^(?:[-*+•]|\d+[.)])\s+/,'').replace(/^next action:\s*/i,''))
    .filter(s=>instruction(s) && (command.test(s.replace(/^\x60/,'')) || /\x60(?:git|npm|curl|gh|node)\s|^(?:run|execute|inspect|verify|recheck|validate|compare|check|test)\s+/i.test(s)))
}
const simple=(s:string)=>/^[\p{L}\p{N} .,:%+’'()/-]+$/u.test(s) && !/https?:|www\.|[!?]/i.test(s) && !instruction(s)
const version=/^v?\d+\.\d+\.\d+$/
export function claimBlocks(text:string){
  const raw=text.split(/\r\n?|\n|\u2028|\u2029/).map(s=>s.trim())
  const lines:string[]=[],facts:string[]=[],unparsed:string[]=[]
  for(let i=0;i<raw.length;){
    const table=tableAt(raw,i)
    if(!table){if(raw[i]) lines.push(raw[i]);i++;continue}
    const {header,rows,end}=table
    i=end
    const prior=lines.at(-1)
    // A boundary still prevents unrelated lines either side of a table
    // from becoming one unqualified assertion.
    lines.push('## Sources')
    const readable=header.every(simple)
    const one=(label:string)=>rows.filter(row=>row[0].toLowerCase()===label).length===1
    const status=rows.find(row=>row[0].toLowerCase()==='status')
    // Only this closed comparison states the two exact version facts. No
    // inferred status from a column title, a link or a qualified cell.
    const comparison=readable && (!prior || /^#{1,6} (?:Verified )?(?:release |version )?comparison$/i.test(prior)) &&
      /^Record\|(?:Official )?GitHub\|Orca (?:community )?catalog$/i.test(header.join('|')) &&
      one('version') && one('status') && /^Status\|Latest stable\|Listed$/i.test(status?.join('|')??'') &&
      rows.every(r=>/^(?:Version|Status|Publication|Commit|Minimum Orca)$/i.test(r[0]))
    for(const row of rows){
      if(comparison && /^version$/i.test(row[0]) && row.slice(1).every(v=>version.test(v))){
        facts.push('GitHub lists v'+row[1].replace(/^v/,'')+' as the latest stable release.',
          'The Orca catalog lists '+row[2].replace(/^v/,'')+'.')
      }else if(comparison && row===status) continue
      else if(readable && row.every(simple)){
        facts.push(row.slice(1).map((value,j)=>header[j+1]+' lists '+row[0].toLowerCase()+' as '+value).join(', and ')+'.')
      }else if(row.slice(1).some(value=>/[\p{L}\p{N}]/u.test(value))){
        // Never infer a fact from formatting. Retain the entire row for human review.
        unparsed.push(row.map((value,j)=>header[j]+' — '+value).join(' · '))
      }
    }
  }
  return {lines,facts,unparsed}
}
