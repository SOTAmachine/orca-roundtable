export type Meter={tokens?:number;usd?:number}
export type UsageRow={name:string;model:string;requests:number;failed:number;tokens:number;reported:number;priced:number}
function amount(n:unknown):n is number {return typeof n==='number' && Number.isFinite(n) && n>=0}

export function meter(raw:any,usd?:unknown):{meter?:Meter}{
  const input=raw?.input_tokens??raw?.prompt_tokens
  const output=raw?.output_tokens??raw?.completion_tokens
  const tokens=raw?.total_tokens??(amount(input)&&amount(output)?input+output:undefined)
  const meter:Meter={}
  if(amount(tokens) && Number.isSafeInteger(tokens)) meter.tokens=tokens
  if(amount(usd)) meter.usd=usd
  return Object.keys(meter).length?{meter}:{}
}
export function validRows(value:unknown):UsageRow[]{
  return Array.isArray(value)?value.filter(r=>r && typeof r.name==='string' && typeof r.model==='string' &&
    [r.requests,r.failed,r.tokens,r.reported,r.priced].every(amount) && r.priced<=r.requests):[]
}
export function record(rows:UsageRow[],name:string,model:string){
  let row=rows.find(r=>r.name===name && r.model===model)
  if(!row){
    row={name,model,requests:0,failed:0,tokens:0,reported:0,priced:0}
    rows.push(row)
  }
  row.requests++
  let finished=false
  return (failed:boolean,usage?:Meter)=>{
    if(finished) return
    finished=true
    if(failed) row.failed++
    if(amount(usage?.tokens)) row.tokens+=usage.tokens
    if(amount(usage?.usd)){row.priced++;row.reported+=usage.usd}
  }
}

export function usageSummary(rows:UsageRow[],rate?:number){
  const count=rows.reduce((n,r)=>n+r.requests,0)
  const priced=rows.reduce((n,r)=>n+r.priced,0)
  const reported=rows.reduce((n,r)=>n+r.reported,0)
  const unpriced=count-priced
  const money=(n:number)=>'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:6})
  const parts=[count+' request'+(count===1?'':'s')]
  if(priced) parts.push(money(reported)+' reported')
  if(unpriced) parts.push(amount(rate)?money(unpriced*rate)+' estimated for '+unpriced:unpriced+' unpriced')
  if(priced && unpriced && amount(rate)) parts.push(money(reported+unpriced*rate)+' combined estimate')
  return parts.join(' · ')
}
