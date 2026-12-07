import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,copyFile,rm,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runCloudReview,sourcePaths,assembleReview} from '../scripts/cloud-review.mjs';
import {loadBase,validateArchive} from '../scripts/review-history.mjs';

const root=new URL('../',import.meta.url);
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'cloud-review-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  for(const path of ['public/data','tests/fixtures','scripts'])await mkdir(join(dir,path),{recursive:true});
  for(const path of ['public/data/reviews.js','tests/fixtures/review-baseline.sha256','scripts/cloud-review-prompt.md'])await copyFile(new URL(path,root),join(dir,path));
  const {writeFile}=await import('node:fs/promises');
  await mkdir(join(dir,'public/data/history'),{recursive:true});
  await writeFile(join(dir,'public/data/history/index.json'),'{"schemaVersion":1,"entries":[]}\n');
  return {dir,base:await loadBase(dir)};
}
const response=data=>new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
function mockFetch(base,{changed=false,fail=false}={}) {
  const seen=[];
  const generated={description:'새 코드 검토',scope:'HTML',summary:'구조를 추가했어요.',message:'문서 제목을 확인해 보세요.',changeSummary:'새 문서 구성 확인',strengths:[{title:'본문 구성',text:'본문을 작성했습니다.',path:'index.html',line:1}],findings:[]};
  const fetchImpl=async(url,init={})=>{
    seen.push(url);
    if(url==='https://api.openai.com/v1/responses') {
      const body=JSON.parse(init.body);
      assert.equal(body.store,false);
      assert.equal(body.text.format.strict,true);
      assert.equal(body.tools,undefined);
      return response({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(generated)}]}]});
    }
    const item=base.find(r=>url.startsWith(`https://api.github.com/repos/${r.repository}`));
    assert.ok(item,'No unexpected network host or repository');
    const path=url.slice(`https://api.github.com/repos/${item.repository}`.length);
    if(!path)return response({default_branch:item.branch});
    if(path.startsWith('/branches/')) {
      if(fail && item.id===base[0].id)return new Response('',{status:404});
      return response({commit:{sha:changed&&item.id===base[0].id?'a'.repeat(40):item.commit,commit:{tree:{sha:'b'.repeat(40)}}}});
    }
    if(path.startsWith('/compare/'))return response({files:[{filename:'index.html',status:'modified',patch:'+<main>hello</main>'}]});
    if(path.startsWith('/git/trees/'))return response({truncated:false,tree:[{type:'blob',path:'index.html'}]});
    if(path.startsWith('/contents/'))return response({encoding:'base64',content:Buffer.from('<main>hello</main>\n').toString('base64')});
    throw new Error(`Unexpected path: ${path}`);
  };
  return {fetchImpl,seen,generated};
}

test('unchanged cloud run appends all six without API calls or touching original data',async t=>{
  const {dir,base}=await fixture(t);const original=await readFile(join(dir,'public/data/reviews.js'),'utf8');
  const mock=mockFetch(base);
  await runCloudReview({projectRoot:dir,fetchImpl:mock.fetchImpl,env:{},now:()=>new Date('2026-12-08T00:00:00Z')});
  const archive=await validateArchive(dir);
  assert.equal(archive.index.entries.length,6);
  assert.ok(archive.index.entries.every(x=>x.unchanged));
  assert.equal(mock.seen.filter(url=>url.includes('api.openai.com')).length,0);
  assert.equal(await readFile(join(dir,'public/data/reviews.js'),'utf8'),original);
});

test('new commit calls AI with pinned source, validated evidence and fixed student identity',async t=>{
  const {dir,base}=await fixture(t);const mock=mockFetch(base,{changed:true});
  await runCloudReview({projectRoot:dir,fetchImpl:mock.fetchImpl,env:{OPENAI_API_KEY:'test-only'},now:()=>new Date('2026-12-08T02:00:00Z')});
  const archive=await validateArchive(dir);const review=archive.latest.get(base[0].id);
  assert.equal(review.repository,base[0].repository);
  assert.equal(review.commit,'a'.repeat(40));
  assert.equal(review.unchanged,false);
  assert.equal(mock.seen.filter(url=>url.includes('api.openai.com')).length,1);
  assert.ok(mock.seen.some(url=>url.includes('?ref='+'a'.repeat(40))));
  assert.throws(()=>assembleReview(base[0],{branch:'main',sha:'a'.repeat(40)},{...mock.generated,strengths:[{title:'bad',text:'bad',path:'not-read.js',line:1}]},{'index.html':'hello'},'2026-12-08T02:00:00Z'),/not read/);
});

test('failed student lookup is not recorded as unchanged and other students are still checked',async t=>{
  const {dir,base}=await fixture(t);const mock=mockFetch(base,{fail:true});
  await assert.rejects(runCloudReview({projectRoot:dir,fetchImpl:mock.fetchImpl,env:{},now:()=>new Date('2026-12-08T04:00:00Z')}),/Some reviews failed/);
  assert.equal((await validateArchive(dir)).index.entries.length,0);
  const progress=JSON.parse(await readFile(join(dir,'.review-batches',(await readdir(join(dir,'.review-batches')))[0]),'utf8'));
  assert.equal(progress.reviews.length,5);
  assert.equal(progress.failures[0].id,base[0].id);
});

test('only frontend source is eligible and incomplete trees are rejected',()=>{
  const tree={truncated:false,tree:['.env','private.key','index.html','js/main.js','css/main.min.css','node_modules/a.js','README.md'].map(path=>({type:'blob',path}))};
  assert.deepEqual(sourcePaths(tree),['README.md','index.html','js/main.js']);
  assert.throws(()=>sourcePaths({...tree,truncated:true}),/incomplete/);
});
