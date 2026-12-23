import {test} from 'node:test'

// The examples include local read days. Replay their calendar even
// when the test runner lives east of the midnight boundary.
export function pacificTest(name:string,run:()=>void|Promise<void>){
  test(name,async()=>{
    const previous=process.env.TZ
    process.env.TZ='America/Los_Angeles'
    const now=Date.now
    Date.now=()=>Date.UTC(2026,11,19,20)
    try{await run()}finally{
      Date.now=now
      if(previous===undefined) delete process.env.TZ
      else process.env.TZ=previous
    }
  })
}
