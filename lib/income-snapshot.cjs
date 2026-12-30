const fs=require('node:fs/promises')
const {join}=require('node:path')
const {createHash,randomUUID}=require('node:crypto')
const root=process.env.INCOME_SNAPSHOT_DIR || '/var/lib/income-reports'
const active=join(root,'active')
const inflight=new Map()
// Read the commit marker directly, never through the snapshot being validated.
let marker, expires=0
async function latestUpload(){
 if(marker && Date.now()<expires)return marker
 expires=Date.now()+15_000
 marker=(async()=>{
  const secret=process.env.SUPABASE_SERVICE_ROLE_KEY
  const url=new URL('/rest/v1/upload_batches',process.env.NEXT_PUBLIC_SUPABASE_URL)
  url.search='select=id,uploaded_at&status=eq.success&file_name=ilike.*BC02*&order=uploaded_at.desc,id.desc&limit=1'
  const res=await fetch(url.href,{headers:{apikey:secret,authorization:'Bearer '+secret},
   cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)})
  if(!res.ok)throw Error('Upload history unavailable')
  const [row]=await res.json()
  if(!row?.id || !Number.isFinite(Date.parse(row.uploaded_at)))return null
  return {revision:hash([row.id,row.uploaded_at]),uploadedAt:row.uploaded_at}
 })().catch(()=>null)
 return marker
}
const valid=path=>/^\/rest\/v1\/(revenue_records|upload_batches|tvv_reward_policy_records|star_viet_records)\?/.test(path)
const isBc02=path=>/^\/rest\/v1\/(revenue_records|upload_batches)\?/.test(path)
const hash=q=>createHash('sha256').update(JSON.stringify(q)).digest('hex')
async function atomic(file,body){
 const tmp=file+'.'+randomUUID()
 await fs.writeFile(tmp,body,{mode:0o600})
 await fs.rename(tmp,file)
}
async function store(dir,key,response,revision){
 if(!response.ok||![200,206].includes(response.status))return
 const body=await response.text()
 JSON.parse(body)
 const headers={}
 for(const name of ['content-type','content-range','range-unit'])if(response.headers.has(name))headers[name]=response.headers.get(name)
 await atomic(join(dir,key),JSON.stringify({body,status:response.status,headers,revision,savedAt:Date.now()}))
}
async function reportFetch(input,init={}){
 const direct=()=>fetch(input,{...init,cache:'no-store'})
 if(typeof input!=='string'&&!(input instanceof URL)|| (init.method||'GET')!=='GET')return direct()
 const url=new URL(input),path=url.pathname+url.search
 const h=new Headers(init.headers)
 if(!valid(path)||url.origin!==process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')||
 h.get('authorization')!=='Bearer '+process.env.SUPABASE_SERVICE_ROLE_KEY)return direct()
 const generation=await fs.readFile(active,'utf8').catch(()=>null)
 if(!generation)return direct()
 const bc02=isBc02(path)
 const revision=bc02?(await latestUpload())?.revision:undefined
 if(bc02&&!revision)return direct()
 const headers={}
 for(const name of ['accept','accept-profile','prefer','range','range-unit'])if(h.has(name))headers[name]=h.get(name)
 const q={path,headers},key=hash(q),dir=join(root,generation)
 try{
  const data=JSON.parse(await fs.readFile(join(dir,key),'utf8'))
  if(!bc02 || (data.revision===revision && Date.now()-data.savedAt<300000))
   return new Response(data.body,data)
 }catch{}
 const id=generation+key+(revision||'')
 if(!inflight.has(id)){
  const job=(async()=>{
   const res=await direct()
   if(res.ok)try{
    await atomic(join(root,'queries',key),JSON.stringify(q))
    await store(dir,key,res.clone(),revision)
   }catch{console.error('Income snapshot write failed')}
   return res
  })().finally(()=>inflight.delete(id))
  inflight.set(id,job)
 }
 return (await inflight.get(id)).clone()
}
async function refresh(generation){
 if(!/^generation-[a-f0-9-]{36}$/.test(generation))throw Error('Invalid revision')
 const dir=join(root,generation),registry=join(root,'queries')
 await fs.mkdir(registry,{recursive:true,mode:0o700})
 await fs.mkdir(dir,{recursive:true,mode:0o700})
 const previous=await fs.readFile(active,'utf8').catch(()=>null)
 if(previous!==generation){
  const secret=process.env.SUPABASE_SERVICE_ROLE_KEY
  const revision=(await latestUpload())?.revision
  for(const key of await fs.readdir(registry)){
   if(!/^[a-f0-9]{64}$/.test(key))continue
   const q=JSON.parse(await fs.readFile(join(registry,key),'utf8'))
   if(!valid(q.path)||hash(q)!==key)throw Error('Invalid query')
   if(!isBc02(q.path)&&await fs.stat(join(dir,key)).catch(()=>null))continue
   const res=await fetch(process.env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/,'')+q.path,{
    headers:{...q.headers,apikey:secret,authorization:'Bearer '+secret},redirect:'error',signal:AbortSignal.timeout(45000)})
   if(![200,206].includes(res.status))throw Error('Income refresh HTTP '+res.status)
   await store(dir,key,res,isBc02(q.path)?revision:undefined)
  }
  await atomic(active,generation)
 }
 const versions=[]
 for(const d of await fs.readdir(root,{withFileTypes:true})){
  if(d.isDirectory()&&/^generation-[a-f0-9-]{36}$/.test(d.name)&&d.name!==generation)
   versions.push({name:d.name,time:(await fs.stat(join(root,d.name))).mtimeMs})
 }
 for(const v of versions.sort((a,b)=>b.time-a.time).slice(2))await fs.rm(join(root,v.name),{recursive:true})
}
module.exports={reportFetch,refresh,latestUpload}
