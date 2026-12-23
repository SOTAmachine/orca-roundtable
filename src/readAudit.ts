import {claimFact,sameFact} from './facts.ts'
import {compareRead,type ReleaseRead} from './releaseCheck.ts'
import type {GateFinding} from './evidenceGate.ts'

// This comparison is for the audit in Details only. No prose from a finding
// can become the recommendation, populate a record, or release execution.
export const auditLabels=['Confirmed','Corrected','Left out, no direct source','Advice'] as const
export type AuditLabel=typeof auditLabels[number]
export type AuditRow={by:string;text:string;outcome:AuditLabel}
export function auditOutcome(row:GateFinding,d?:ReleaseRead):AuditLabel{
  const text=row.claim??''
  const [yes,no,omit,opinion]=auditLabels
  if(row.kind==='action' || !text || /[\r\n<>*_~\[\]]/.test(text)) return omit
  if(/^(?:(?:I (?:recommend|prefer|would)|We recommend) (?:waiting|upgrading|updating|wait|update|upgrade))\.?$/iu.test(text)) return opinion
  if(row.unparsed || !d) return omit
  const {version}=compareRead(d)
  const fact=claimFact(text)
  if(fact){
    const v=fact.kind==='release'?version:d.catalog
    const date=fact.kind==='release'?d.published?.slice(0,10):undefined
    if(!v || (fact.day && !date)) return omit
    return sameFact(fact,{kind:fact.kind,version:v,date})?yes:no
  }
  return omit
}

export function auditRows(rows:GateFinding[],d?:ReleaseRead){
  const listed=new Map<string,AuditRow>()
  for(const row of rows){
    const text=row.claim?.trim()
    if(!text) continue
    const by=row.by??'Advisor'
    const prior=listed.get(text)
    const outcome=auditOutcome(row,d)
    if(!prior) listed.set(text,{by,text,outcome})
    else{
      if(!prior.by.split(', ').includes(by)) prior.by+=', '+by
      if(outcome!==prior.outcome) prior.outcome='Left out, no direct source'
    }
  }
  return [...listed.values()]
}
