const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto')
const root=process.env.INCOME_SNAPSHOT_DIR=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'income-check-'))
process.env.NEXT_PUBLIC_SUPABASE_URL='https://example.test'
process.env.SUPABASE_SERVICE_ROLE_KEY='mock-service'
const {refresh}=require('../lib/income-snapshot.cjs')
let calls=0,fail=false,batch=1,historyDown=false,now=Date.now()
Date.now=()=>now
global.fetch=async u=>{
 const url=new URL(u)
 if(url.pathname.endsWith('/upload_batches')){
  assert.equal(url.searchParams.get('status'),'eq.success')
  return Response.json([{id:batch,uploaded_at:'2026-12-30T05:02:27Z'}],{status:historyDown?503:200})
 }
 calls++
 return Response.json([{id:url.searchParams.get('agent_code'),calls,batch}],{status:fail?503:200})
}
const db=require('../lib/income-supabase.ts').getSupabaseAdmin()
const read=async code=>(await db.from('revenue_records').select('*').eq('agent_code',code)).data
const revision=()=> 'generation-'+randomUUID()
;(async()=>{
 await refresh(revision())
 const [a,b]=await Promise.all([read('A'),read('A')])
 assert.deepEqual(a,b);assert.equal(calls,1)
 assert.notDeepEqual(a,await read('B'));assert.deepEqual(a,await read('A'));assert.equal(calls,2)
 fail=true;await assert.rejects(refresh(revision()));assert.deepEqual(a,await read('A'));fail=false
 const next=revision();await refresh(next);const count=calls
 assert.notDeepEqual(a,await read('A'));await read('B');await refresh(next);assert.equal(calls,count)
 await db.from('authorized_users').select('id');await db.from('authorized_users').select('id');assert.equal(calls,count+2)
 for(batch of [2,3]){
  now+=14_999
  assert.equal((await read('A'))[0].batch,batch-1)
  now+=1
  const updated=await read('A')
  assert.equal(updated[0].batch,batch)
  assert.deepEqual(await read('A'),updated)
 }
 const cached=await read('A')
 now+=301000
 assert.notDeepEqual(await read('A'),cached)
 historyDown=true;now+=15_000
 assert.notDeepEqual(await read('A'),await read('A'))
 for(const f of fs.readdirSync(root+'/queries'))assert(!fs.readFileSync(root+'/queries/'+f,'utf8').includes('mock-service'))
 console.log('PASS: isolation, concurrency, refresh, rollback, live auth, successive uploads, expiry, history outage')
})().catch(e=>{console.error(e);process.exitCode=1})
