const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto')
const root=process.env.INCOME_SNAPSHOT_DIR=fs.mkdtempSync('/tmp/income-check-')
process.env.NEXT_PUBLIC_SUPABASE_URL='https://example.test'
process.env.SUPABASE_SERVICE_ROLE_KEY='mock-service'
const {refresh}=require('../lib/income-snapshot.cjs')
let calls=0,fail=false
global.fetch=async u=>{calls++;return Response.json([{id:new URL(u).searchParams.get('agent_code'),calls}],{status:fail?503:200})}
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
 for(const f of fs.readdirSync(root+'/queries'))assert(!fs.readFileSync(root+'/queries/'+f,'utf8').includes('mock-service'))
 console.log('PASS: isolated filters, concurrent reuse, refresh, rollback, live auth')
})().catch(e=>{console.error(e);process.exitCode=1})
