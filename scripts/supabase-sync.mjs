import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateArchive,sha256} from './review-history.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
export function supabaseConfig(env=process.env) {
  const url=env.SUPABASE_URL;
  const key=env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url && !key)return null;
  assert.ok(url && key,'Set SUPABASE_URL and SUPABASE_SECRET_KEY together');
  const parsed=new URL(url);
  assert.ok(parsed.protocol==='https:' && /^[a-z0-9-]+\.supabase\.co$/.test(parsed.hostname) && !parsed.username && !parsed.password && parsed.pathname==='/' && !parsed.search && !parsed.hash,'Expected a hosted Supabase project HTTPS URL');
  if(!key.startsWith('sb_secret_')) {
    let role;
    try{role=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString('utf8')).role;}catch{}
    assert.equal(role,'service_role','Use a secret/service_role key, never an anon/publishable key');
  }
  return {url:parsed.origin,key};
}

export async function collectSnapshots(projectRoot=root) {
  const {base,index}=await validateArchive(projectRoot);
  const row=(review,revision,at,raw)=>({review_id:review.id,revision_id:revision,reviewed_at:at,
    repository:review.repository,commit_sha:review.commit,raw_json:raw,content_hash:sha256(raw)});
  const rows=base.map(review=>row(review,'initial',null,JSON.stringify(review,null,2)+'\n'));
  for(const entry of index.entries) {
    const raw=await readFile(resolve(projectRoot,'public',entry.file),'utf8');
    assert.equal(sha256(raw),entry.sha256);
    rows.push(row(JSON.parse(raw),entry.revisionId,entry.reviewedAt,raw));
  }
  return rows;
}

export async function syncSupabase({projectRoot=root,env=process.env,fetchImpl=fetch,required=true}={}) {
  const config=supabaseConfig(env);
  if(!config) {
    assert.ok(!required,'Supabase is not connected. Set SUPABASE_URL and SUPABASE_SECRET_KEY in the private .env file.');
    return {configured:false};
  }
  const rows=await collectSnapshots(projectRoot);
  let inserted=0,existing=0;
  const headers={apikey:config.key,'Content-Type':'application/json'};
  if(!config.key.startsWith('sb_secret_'))headers.Authorization=`Bearer ${config.key}`;
  for(let offset=0;offset<rows.length;offset+=200) {
    const chunk=rows.slice(offset,offset+200);
    let response;
    for(let attempt=0;attempt<2;attempt++) {
      try {
        response=await fetchImpl(`${config.url}/rest/v1/rpc/ingest_review_snapshots`,{
          method:'POST',headers,redirect:'error',signal:AbortSignal.timeout(60000),
          body:JSON.stringify({p_snapshots:chunk})
        });
      }catch{if(attempt===0)continue;throw new Error('Supabase network error. Local reviews are preserved; retry npm run db:sync.');}
      if(attempt===0 && (response.status===429 || response.status>=500))continue;
      break;
    }
    if(!response.ok)throw new Error(`Supabase HTTP ${response.status}. Check the migration, project and private key. Local reviews are preserved; retry npm run db:sync.`);
    const result=await response.json();
    assert.ok(Number.isInteger(result.inserted) && result.inserted>=0 && Number.isInteger(result.existing) && result.existing>=0 && result.inserted+result.existing===chunk.length,'Unexpected Supabase confirmation; sync not verified');
    inserted+=result.inserted;existing+=result.existing;
  }
  return {configured:true,total:rows.length,inserted,existing};
}

export function loadPrivateEnv(projectRoot=root) {
  try{process.loadEnvFile(resolve(projectRoot,'.env'));}catch(error){if(error.code!=='ENOENT')throw error;}
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  loadPrivateEnv();
  if(process.argv.includes('--check')) {
    collectSnapshots().then(rows=>console.log(JSON.stringify({snapshots:rows.length,students:new Set(rows.map(r=>r.review_id)).size}))).catch(error=>{console.error(error.message);process.exitCode=1;});
  }else syncSupabase().then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.message);process.exitCode=1;});
}
