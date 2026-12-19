// Limit the encoded length without cutting off a JSON escape, closing
// delimiter or the second half of a Unicode character.
export function fitEvidence(text:string, limit:number, encode:(part:string)=>string, suffix='…'){
  const whole=encode(text)
  if(whole.length<=limit) return whole
  let low=0,high=Math.min(text.length,limit)
  while(low<high){
    const middle=Math.ceil((low+high)/2)
    if(encode(text.slice(0,middle)+suffix).length<=limit) low=middle
    else high=middle-1
  }
  if(low && /[\uD800-\uDBFF]/.test(text[low-1])) low--
  return encode(text.slice(0,low)+suffix)
}
