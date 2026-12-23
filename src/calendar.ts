// The host's calendar is distinct from a publication timestamp in a source.
export function localDay(at=Date.now(),zone?:string){
  const d=new Date(at)
  if(zone){
    const parts=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d)
    return ['year','month','day'].map(key=>parts.find(p=>p.type===key)?.value).join('-')
  }
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')
}
export function today(at=Date.now()){
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone
  return 'Today is '+localDay(at)+' in the host’s time zone ('+zone+'). Keep source dates in their original time zones.'
}
