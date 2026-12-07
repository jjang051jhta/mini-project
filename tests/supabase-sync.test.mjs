import test from 'node:test';
import assert from 'node:assert/strict';
import {collectSnapshots,supabaseConfig,syncSupabase} from '../scripts/supabase-sync.mjs';
import {sha256} from '../scripts/review-history.mjs';
const root=new URL('../',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1');
const env={SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_test-only'};

test('Supabase export retains every original and archived snapshot with exact hashes',async()=>{
  const rows=await collectSnapshots(root);
  assert.equal(rows.filter(r=>r.revision_id==='initial').length,6);
  assert.equal(new Set(rows.map(r=>r.review_id+':'+r.revision_id)).size,rows.length);
  for(const r of rows){assert.equal(sha256(r.raw_json),r.content_hash);assert.equal(JSON.parse(r.raw_json).id,r.review_id);}
});
test('Supabase retries have stable payloads and duplicates are confirmed as existing',async()=>{
  const requests=[];
  const fetchImpl=async(url,init)=>{
    requests.push({url,init});
    if(requests.length===1)return new Response('',{status:503});
    const count=JSON.parse(init.body).p_snapshots.length;
    return Response.json({inserted:0,existing:count});
  };
  const result=await syncSupabase({projectRoot:root,env,fetchImpl});
  assert.equal(result.total,result.existing);
  assert.equal(result.inserted,0);
  assert.equal(requests[0].init.body,requests[1].init.body);
  assert.equal(requests[0].url,'https://example.supabase.co/rest/v1/rpc/ingest_review_snapshots');
  assert.equal(requests[0].init.headers.Authorization,undefined);
});
test('missing configuration and rejected database writes never report success',async()=>{
  assert.deepEqual(await syncSupabase({env:{},required:false}),{configured:false});
  await assert.rejects(syncSupabase({env:{}}),/not connected/);
  await assert.rejects(syncSupabase({projectRoot:root,env,fetchImpl:async()=>new Response('',{status:403})}),/HTTP 403/);
  await assert.rejects(syncSupabase({projectRoot:root,env,fetchImpl:async()=>Response.json({inserted:0,existing:0})}),/not verified/);
});
test('browser keys and insecure project URLs are rejected before sending reviews',()=>{
  assert.equal(supabaseConfig({}),null);
  assert.throws(()=>supabaseConfig({...env,SUPABASE_SECRET_KEY:'sb_publishable_test'}),/service_role/);
  assert.throws(()=>supabaseConfig({...env,SUPABASE_URL:'http://example.supabase.co'}),/HTTPS/);
  assert.throws(()=>supabaseConfig({...env,SUPABASE_URL:'https://example.supabase.co.evil.com'}),/HTTPS/);
});
