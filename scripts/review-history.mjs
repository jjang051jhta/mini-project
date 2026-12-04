import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {createHash, randomUUID} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {resolve, dirname} from 'node:path';

export const sha256 = text => createHash('sha256').update(text).digest('hex');
export const revisionFor = at => new Date(at).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'z').toLowerCase();
export const kstDate = at => new Date(new Date(at).getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
export function validateReview(review) {
  assert.match(review.id, /^[a-z0-9-]+$/);
  assert.match(review.repository, /^[\w.-]+\/[\w.-]+$/);
  assert.match(review.commit, /^[a-f0-9]{40}$/);
  for (const field of ['student','title','description','date','branch','scope','verification','scopeNote','summary','message']) assert.ok(typeof review[field] === 'string' && review[field].trim(), `Missing ${field}`);
  assert.ok(!Number.isNaN(Date.parse(review.date)));
  assert.ok(Array.isArray(review.tags) && review.tags.every(tag => typeof tag === 'string'));
  assert.ok(Array.isArray(review.strengths) && Array.isArray(review.findings));
  const ids = new Set();
  for (const finding of review.findings) {
    assert.match(finding.id, /^[a-z0-9-]+$/);
    assert.ok(!ids.has(finding.id), 'Duplicate finding ID'); ids.add(finding.id);
    assert.ok(['required','optional'].includes(finding.kind));
    for(const field of ['category','title','summary','problem','before','hint','question']) assert.ok(typeof finding[field] === 'string' && finding[field].trim(), `Missing finding ${field}`);
    assert.ok(Array.isArray(finding.checks) && finding.checks.length && finding.checks.every(check => typeof check === 'string' && check.trim()));
  }
  for (const item of [...review.strengths, ...review.findings, ...review.findings.flatMap(f => f.related || [])]) {
    assert.ok(typeof item.path === 'string' && item.path && !item.path.startsWith('/') && !item.path.includes('..'));
    if(item.fileOnly) assert.equal(item.line, undefined);
    else assert.ok(Number.isInteger(item.line) && item.line > 0);
  }
}
export async function loadBase(root) {
  const source = await readFile(resolve(root,'public/data/reviews.js'),'utf8');
  const expected = (await readFile(resolve(root,'tests/fixtures/review-baseline.sha256'),'utf8')).trim();
  assert.equal(sha256(source), expected, 'The original six reviews must remain unchanged');
  const context = {window:{}};
  runInNewContext(source, context, {timeout:1000});
  const reviews = context.window.REVIEW_DATA.reviews;
  assert.equal(reviews.length, 6, 'This hourly archive tracks the original six students');
  reviews.forEach(validateReview);
  return JSON.parse(JSON.stringify(reviews));
}
export async function loadIndex(root) {
  const source = await readFile(resolve(root,'public/data/history/index.json'),'utf8');
  const index = JSON.parse(source);
  assert.equal(index.schemaVersion,1);
  assert.ok(Array.isArray(index.entries));
  return {index, source};
}
export async function validateArchive(root) {
  const base = await loadBase(root);
  const {index} = await loadIndex(root);
  const latest = new Map(base.map(review => [review.id, review]));
  const keys = new Set();
  for(const entry of index.entries) {
    const previous = latest.get(entry.reviewId);
    assert.ok(previous, 'Unknown student in archive');
    assert.match(entry.revisionId, /^\d{8}t\d{6}z$/);
    assert.equal(entry.revisionId, revisionFor(entry.reviewedAt));
    const key = `${entry.reviewId}:${entry.revisionId}`;
    assert.ok(!keys.has(key), 'Duplicate archive revision'); keys.add(key);
    assert.equal(entry.file, `data/history/${entry.reviewId}/${entry.revisionId}.json`);
    assert.match(entry.sha256, /^[a-f0-9]{64}$/);
    const source = await readFile(resolve(root,'public',entry.file),'utf8');
    assert.equal(sha256(source), entry.sha256, 'Archived review contents changed');
    const review = JSON.parse(source);
    validateReview(review);
    assert.equal(review.id,entry.reviewId);
    assert.equal(review.repository,previous.repository);
    assert.equal(review.revisionId,entry.revisionId);
    assert.equal(review.reviewedAt,entry.reviewedAt);
    assert.equal(review.commit,entry.commit);
    assert.equal(review.date,kstDate(entry.reviewedAt));
    assert.equal(review.previousRevision,previous.revisionId || 'initial');
    assert.equal(review.unchanged,review.commit === previous.commit);
    assert.equal(entry.unchanged,review.unchanged);
    assert.equal(entry.requiredCount,review.findings.filter(finding=>finding.kind==='required').length);
    assert.ok(typeof review.changeSummary === 'string' && review.changeSummary.trim());
    if(previous.reviewedAt) assert.ok(Date.parse(review.reviewedAt) > Date.parse(previous.reviewedAt), 'Review times must increase');
    latest.set(review.id,review);
  }
  return {base,index,latest};
}
export async function appendBatch(root, batch) {
  const {base,index,latest} = await validateArchive(root);
  const {source: originalIndex} = await loadIndex(root);
  assert.ok(typeof batch.reviewedAt === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(batch.reviewedAt), 'Use a timestamp with timezone');
  const revisionId = revisionFor(batch.reviewedAt);
  assert.ok(!index.entries.some(entry => entry.revisionId === revisionId), 'This run already exists; do not overwrite or append it twice');
  assert.ok(Array.isArray(batch.reviews) && batch.reviews.length === base.length, 'Each run must contain all six students');
  assert.equal(new Set(batch.reviews.map(review=>review.id)).size,base.length);
  const prepared = batch.reviews.map(input => {
    const previous = latest.get(input.id);
    assert.ok(previous, 'Unknown student ID');
    assert.ok(typeof input.verification === 'string' && input.verification.trim(), 'Record what was actually checked this run');
    if(previous.reviewedAt) assert.ok(Date.parse(batch.reviewedAt) > Date.parse(previous.reviewedAt));
    if(input.unchanged === true) assert.equal(input.commit,previous.commit,'Changed commits need a complete new review');
    const review = input.unchanged === true ? {...previous,...input} : {...input};
    Object.assign(review, {revisionId,reviewedAt:batch.reviewedAt,date:kstDate(batch.reviewedAt),previousRevision:previous.revisionId || 'initial',unchanged:review.commit === previous.commit});
    review.changeSummary = input.changeSummary || (review.unchanged ? '검토 커밋 변경 없음. 기존 개선 과제를 재확인했습니다.' : '새 커밋의 변경 내용과 개선 과제를 검토했습니다.');
    assert.equal(review.repository,previous.repository);
    assert.equal(review.student,previous.student);
    validateReview(review);
    const file = `data/history/${review.id}/${revisionId}.json`;
    const source = JSON.stringify(review,null,2)+'\n';
    return {review,source,entry:{reviewId:review.id,revisionId,reviewedAt:review.reviewedAt,commit:review.commit,unchanged:review.unchanged,requiredCount:review.findings.filter(finding=>finding.kind==='required').length,file,sha256:sha256(source)}};
  });
  for(const item of prepared) {
    const path = resolve(root,'public',item.entry.file);
    await mkdir(dirname(path),{recursive:true});
    try { await writeFile(path,item.source,{encoding:'utf8',flag:'wx'}); }
    catch(error) {
      if(error.code !== 'EEXIST') throw error;
      assert.equal(await readFile(path,'utf8'),item.source,'An existing review file may never be overwritten');
    }
  }
  const indexPath = resolve(root,'public/data/history/index.json');
  assert.equal(await readFile(indexPath,'utf8'),originalIndex,'History changed during this run; reload before retrying');
  const next = {schemaVersion:1,entries:[...index.entries,...prepared.map(item=>item.entry)]};
  const temp = indexPath+'.tmp-'+randomUUID();
  await writeFile(temp,JSON.stringify(next,null,2)+'\n',{encoding:'utf8',flag:'wx'});
  assert.equal(await readFile(indexPath,'utf8'),originalIndex,'History changed during this run');
  await rename(temp,indexPath);
  return {revisionId,added:prepared.length,total:next.entries.length,files:prepared.map(item=>'public/'+item.entry.file)};
}
