import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {appendBatch,loadBase,validateArchive} from '../scripts/review-history.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'review-history-test-'));
  await mkdir(join(dir,'public/data/history'),{recursive:true});
  await mkdir(join(dir,'tests/fixtures'),{recursive:true});
  await writeFile(join(dir,'public/data/reviews.js'),await readFile(join(root,'public/data/reviews.js')));
  await writeFile(join(dir,'tests/fixtures/review-baseline.sha256'),await readFile(join(root,'tests/fixtures/review-baseline.sha256')));
  await writeFile(join(dir,'public/data/history/index.json'),JSON.stringify({schemaVersion:1,entries:[]}));
  t.after(async()=>{
    const target=resolve(dir),temp=resolve(tmpdir());
    if(target.startsWith(temp+sep)&&target.split(sep).at(-1).startsWith('review-history-test-'))await rm(target,{recursive:true,force:true});
  });
  return dir;
}
const unchangedBatch=(base,reviewedAt)=>({reviewedAt,reviews:base.map(review=>({id:review.id,commit:review.commit,unchanged:true,verification:'테스트 픽스처: 이번 실행의 확인 방법'}))});

test('the original six reviews and all published archive snapshots retain their integrity',async()=>{
  const {base}=await validateArchive(root);
  assert.equal(base.length,6);
});
test('hourly batches append six complete snapshots without changing previous reviews',async(t)=>{
  const dir=await fixture(t);
  const base=await loadBase(dir);
  const original=await readFile(join(dir,'public/data/reviews.js'),'utf8');
  const first=await appendBatch(dir,unchangedBatch(base,'2026-12-04T10:00:00+09:00'));
  const firstContents=await Promise.all(first.files.map(file=>readFile(join(dir,file),'utf8')));
  const originalIndex=JSON.parse(await readFile(join(dir,'public/data/history/index.json'),'utf8'));
  const next=unchangedBatch(base,'2026-12-04T11:00:00+09:00');
  next.reviews[0]={...base[0],commit:'a'.repeat(40),verification:'테스트 픽스처: 새 커밋 코드 검토',changeSummary:'테스트용 새 커밋'};
  const second=await appendBatch(dir,next);
  assert.equal(first.added,6);assert.equal(second.total,12);
  assert.equal(await readFile(join(dir,'public/data/reviews.js'),'utf8'),original);
  assert.deepEqual(await Promise.all(first.files.map(file=>readFile(join(dir,file),'utf8'))),firstContents);
  const archive=await validateArchive(dir);
  assert.deepEqual(archive.index.entries.slice(0,6),originalIndex.entries);
  assert.equal(archive.latest.get(base[0].id).unchanged,false);
  assert.equal(archive.latest.get(base[1].id).unchanged,true);
  assert.equal(archive.latest.get(base[0].id).previousRevision,first.revisionId);
});
test('duplicate runs, incomplete batches and altered old snapshots are rejected',async(t)=>{
  const dir=await fixture(t);const base=await loadBase(dir);
  const batch=unchangedBatch(base,'2026-12-04T10:00:00+09:00');
  const result=await appendBatch(dir,batch);
  const path=join(dir,'public/data/history/index.json');const before=await readFile(path,'utf8');
  await assert.rejects(()=>appendBatch(dir,batch),/already exists/);
  await assert.rejects(()=>appendBatch(dir,{reviewedAt:'2026-12-04T11:00:00+09:00',reviews:batch.reviews.slice(1)}),/all six/);
  assert.equal(await readFile(path,'utf8'),before);
  await writeFile(join(dir,result.files[0]),'{}\n');
  await assert.rejects(()=>validateArchive(dir),/contents changed/);
});
test('a push cannot remove or rewrite published review history',async(t)=>{
  const before=process.env.REVIEW_BASE_SHA;
  if(!before || !/^[a-f0-9]{40}$/.test(before) || /^0+$/.test(before)){t.skip('No previous push commit in this local run');return;}
  const diff=execFileSync('git',['diff','--name-status',before,'HEAD','--','public/data/history'],{cwd:root,encoding:'utf8'});
  for(const line of diff.trim().split('\n').filter(Boolean)) {
    const [status,path]=line.split('\t');
    assert.ok(status==='A' || (status==='M' && path==='public/data/history/index.json'),'Only new review files and an appended index are allowed');
  }
  let oldIndex;
  try{oldIndex=JSON.parse(execFileSync('git',['show',`${before}:public/data/history/index.json`],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}));}
  catch(error){
    const oldFiles=execFileSync('git',['ls-tree','--name-only',before,'public/data/history/index.json'],{cwd:root,encoding:'utf8'}).trim();
    if(oldFiles)throw error;
    oldIndex={entries:[]};
  }
  const current=JSON.parse(await readFile(join(root,'public/data/history/index.json'),'utf8'));
  assert.deepEqual(current.entries.slice(0,oldIndex.entries.length),oldIndex.entries,'Existing history index entries must be retained exactly');
});
