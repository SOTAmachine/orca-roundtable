export type Meter={tokens?:number;usd?:number}
export type UsageRow={name:string;model:string;requests:number;failed:number;tokens:number;reported:number;priced:number;tokenRequests?:number;legacyRequests?:number}
function amount(n:unknown):n is number {return typeof n==='number' && Number.isFinite(n) && n>=0}
function count(n:unknown):n is number {return amount(n) && Number.isSafeInteger(n)}

export function meter(raw:any,usd?:unknown):{meter?:Meter}{
  const input=raw?.input_tokens??raw?.prompt_tokens
  const output=raw?.output_tokens??raw?.completion_tokens
  const tokens=raw?.total_tokens??(count(input)&&count(output)?input+output:undefined)
  const meter:Meter={}
  if(count(tokens)) meter.tokens=tokens
  if(amount(usd)) meter.usd=usd
  return Object.keys(meter).length?{meter}:{}
}
export function validRows(value:unknown):UsageRow[]{
  return Array.isArray(value)?value.filter(r=>r && typeof r.name==='string' && typeof r.model==='string' &&
    [r.requests,r.failed,r.tokens,r.priced,r.tokenRequests??0,r.legacyRequests??0].every(count) &&
    amount(r.reported) && r.failed<=r.requests && r.priced<=r.requests &&
    (r.tokenRequests??0)+(r.legacyRequests??0)<=r.requests):[]
}
export function record(rows:UsageRow[],name:string,model:string){
  let row=rows.find(r=>r.name===name && r.model===model)
  if(!row){
    row={name,model,requests:0,failed:0,tokens:0,reported:0,priced:0,tokenRequests:0}
    rows.push(row)
  }
  // Earlier snapshots stored a token sum but no count of metered requests.
  if(row.tokenRequests===undefined){
    row.legacyRequests=row.requests
    row.tokenRequests=0
  }
  row.requests++
  let finished=false
  return (failed:boolean,usage?:Meter)=>{
    if(finished) return
    finished=true
    if(failed) row.failed++
    if(count(usage?.tokens)){row.tokenRequests=(row.tokenRequests??0)+1;row.tokens+=usage.tokens}
    if(amount(usage?.usd)){row.priced++;row.reported+=usage.usd}
  }
}

export function usageSummary(rows:UsageRow[],rate?:number){
  const count=rows.reduce((n,r)=>n+r.requests,0)
  const priced=rows.reduce((n,r)=>n+r.priced,0)
  const reported=rows.reduce((n,r)=>n+(r.priced?r.reported:0),0)
  const failed=rows.reduce((n,r)=>n+r.failed,0)
  const tokens=rows.reduce((n,r)=>n+r.tokens,0)
  const metered=rows.reduce((n,r)=>n+(r.tokenRequests??0),0)
  const legacy=rows.reduce((n,r)=>n+(r.tokenRequests===undefined?r.requests:r.legacyRequests??0),0)
  const unpriced=count-priced
  const money=(n:number)=>n>0 && n<1e-10 ? '<$0.0000000001' :
    '$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:10})
  const parts=[count+' request'+(count===1?'':'s')]
  if(!count) return parts[0]
  if(failed) parts.push(failed+' failed or interrupted')
  parts.push(priced+'/'+count+' priced')
  if(priced) parts.push(money(reported)+' reported subtotal')
  if(unpriced) parts.push(unpriced+' unpriced (cost unknown)')
  if(metered || tokens) parts.push(tokens.toLocaleString('en-US')+' reported tokens')
  if(count>legacy) parts.push('Token coverage '+metered+'/'+(count-legacy)+(legacy?' newer requests':''))
  if(legacy) parts.push('Token coverage unknown for '+legacy+' earlier request'+(legacy===1?'':'s'))
  if(unpriced && amount(rate)) parts.push(money(unpriced*rate)+' estimated for '+unpriced+' unpriced')
  if(priced && unpriced && amount(rate)) parts.push(money(reported+unpriced*rate)+' combined estimate')
  return parts.join(' · ')
}
