import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {appendBatch, validateArchive, validateReview, revisionFor, kstDate} from './review-history.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const string = {type:'string'};
const object = properties => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const evidence = {path:string,line:{type:'integer',minimum:1}};
export const reviewSchema = object({
  description:string,scope:string,summary:string,message:string,changeSummary:string,
  strengths:{type:'array',maxItems:3,items:object({title:string,text:string,...evidence})},
  findings:{type:'array',maxItems:3,items:object({
    id:string,kind:{type:'string',enum:['required','optional']},category:string,title:string,
    summary:string,...evidence,problem:string,before:string,hint:string,question:string,
    checks:{type:'array',minItems:1,items:string}
  })}
});

// Only public frontend source is sent to the model. Nothing from student repositories is executed.
export function sourcePaths(tree) {
  assert.equal(tree.truncated, false, 'GitHub tree is incomplete');
  return tree.tree.filter(item => item.type === 'blob' &&
    /^(?:index\.html|README(?:\.md)?|(?:html|css|scss|js)\/[^\n]+\.(?:html|css|scss|js|mjs))$/i.test(item.path) &&
    !/(?:^|\/)(?:node_modules|vendor|dist)\//i.test(item.path) &&
    !/\.min\.(?:css|js)$|\.map$/i.test(item.path)).map(item=>item.path).sort();
}

export function assembleReview(previous, head, generated, sources, at) {
  // Identity, commit and verification are controlled by the runner, never by the model.
  const keys=['description','scope','summary','message','changeSummary','strengths','findings'];
  assert.deepEqual(Object.keys(generated).sort(), keys.sort(), 'Unexpected model fields');
  const review={...previous,...generated,branch:head.branch,commit:head.sha,date:kstDate(at),unchanged:false,
    verification:'GitHub Actions에서 실제 기본 브랜치와 검토 커밋, 직전 커밋 대비 변경 목록 및 제공된 소스 파일을 확인한 AI 코드 리뷰입니다. 브라우저·HTTP 배포 상태·키보드 동작은 실행하지 않았습니다.',
    scopeNote:'검토 커밋에 고정된 소스와 이전 리뷰를 비교했습니다. 화면 동작은 코드상 판단이며 실행 관찰이 아닙니다. 과제 명세 없이 점수나 완성도를 판단하지 않습니다. 반응형 등 학습 범위에 따른 제안은 선택 사항입니다.'};
  delete review.revisionId;delete review.reviewedAt;delete review.previousRevision;
  validateReview(review);
  assert.ok(review.findings.length<=3 && review.strengths.length<=3);
  for(const item of [...review.strengths,...review.findings]) {
    const source=sources[item.path];
    assert.equal(typeof source,'string',`Evidence file not read: ${item.path}`);
    assert.ok(Number.isInteger(item.line) && item.line>0 && item.line<=source.split('\n').length, 'Invalid evidence line');
  }
  return review;
}

export async function runCloudReview({projectRoot=root,fetchImpl=fetch,env=process.env,now=()=>new Date()}={}) {
  const {latest}=await validateArchive(projectRoot);
  const at=now().toISOString();
  const revision=revisionFor(at);
  const outputDir=resolve(projectRoot,'.review-batches');
  await mkdir(outputDir,{recursive:true});
  const progress={reviewedAt:at,reviews:[],failures:[]};
  const request=async(url,init={})=>{
    let response;
    for(let attempt=0;attempt<2;attempt++) {
      try { response=await fetchImpl(url,{...init,signal:AbortSignal.timeout(180000)}); }
      catch { if(attempt===0)continue;throw new Error('Network request failed'); }
      if(attempt===0 && (response.status===429 || response.status>=500))continue;
      if(!response.ok)throw new Error(`Request failed: HTTP ${response.status} (${new URL(url).hostname})`);
      return response;
    }
  };
  const gh=async path=>(await request(`https://api.github.com/repos/${path}`,{headers:{
    Accept:'application/vnd.github+json',...(env.GITHUB_TOKEN?{Authorization:`Bearer ${env.GITHUB_TOKEN}`}:{})
  }})).json();
  const prompt=await readFile(resolve(projectRoot,'scripts/cloud-review-prompt.md'),'utf8');
  for(const previous of latest.values()) {
    try {
      const meta=await gh(previous.repository);
      const branch=await gh(`${previous.repository}/branches/${encodeURIComponent(meta.default_branch)}`);
      const head={branch:meta.default_branch,sha:branch.commit.sha};
      if(head.sha===previous.commit) {
        progress.reviews.push({id:previous.id,commit:head.sha,branch:head.branch,unchanged:true,
          verification:'GitHub Actions에서 실제 기본 브랜치와 최신 커밋을 정상 조회해 직전 검토와 동일함을 확인했습니다. 코드·브라우저·HTTP 동작은 재검증하지 않았습니다.',
          scopeNote:'이번 확인은 커밋 변경 여부입니다. 이전 코드·실행 관찰은 이전 시점의 기록이며 이번 실행 결과가 아닙니다.',
          changeSummary:'커밋 변경 없음. 기존 개선 제안을 보존하고 이번 확인 시각을 누적했습니다.'});
      } else {
        assert.ok(env.OPENAI_API_KEY, 'Set the OPENAI_API_KEY repository secret to review new commits');
        const comparison=await gh(`${previous.repository}/compare/${previous.commit}...${head.sha}`);
        const tree=await gh(`${previous.repository}/git/trees/${branch.commit.commit.tree.sha}?recursive=1`);
        const paths=sourcePaths(tree);
        assert.ok(paths.length>0 && paths.length<=60,'Source set exceeds review limits; manual review needed');
        const sources={};let size=0;
        for(const path of paths) {
          const file=await gh(`${previous.repository}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${head.sha}`);
          assert.equal(file.encoding,'base64','Unsupported source encoding');
          const content=Buffer.from(file.content,'base64').toString('utf8');
          size+=Buffer.byteLength(content);
          assert.ok(size<=250000,'Source set exceeds 250 KB; manual review needed');
          sources[path]=content;
        }
        const input={repository:previous.repository,head,previousReview:previous,
          changedFiles:comparison.files.map(f=>({path:f.filename,status:f.status,patch:f.patch||null})),
          sources:Object.fromEntries(Object.entries(sources).map(([path,text])=>[path,text.split('\n').map((line,i)=>`${i+1}: ${line}`).join('\n')]))};
        const response=await request('https://api.openai.com/v1/responses',{method:'POST',headers:{
          Authorization:`Bearer ${env.OPENAI_API_KEY}`,'Content-Type':'application/json'
        },body:JSON.stringify({model:env.OPENAI_REVIEW_MODEL||'gpt-5-mini',store:false,
          reasoning:{effort:'medium'},max_output_tokens:12000,
          instructions:prompt,input:JSON.stringify(input),
          text:{format:{type:'json_schema',name:'student_review',strict:true,schema:reviewSchema}}})});
        const result=await response.json();
        assert.equal(result.status,'completed','AI response incomplete; no review published');
        const text=(result.output||[]).flatMap(item=>item.content||[]).filter(item=>item.type==='output_text').map(item=>item.text).join('');
        progress.reviews.push(assembleReview(previous,head,JSON.parse(text),sources,at));
      }
      console.log(`${previous.id}: ${head.sha===previous.commit?'unchanged':'reviewed new commit'}`);
    } catch(error) {
      progress.failures.push({id:previous.id,message:error.message});
      console.error(`${previous.id}: ${error.message}`);
    }
    await writeFile(resolve(outputDir,`${revision}.progress.json`),JSON.stringify(progress,null,2)+'\n');
  }
  assert.equal(progress.failures.length,0,'Some reviews failed. Successful results saved; archive and deployment were not changed.');
  const batch={reviewedAt:at,reviews:progress.reviews};
  await writeFile(resolve(outputDir,`${revision}.json`),JSON.stringify(batch,null,2)+'\n',{flag:'wx'});
  const result=await appendBatch(projectRoot,batch);
  if(env.GITHUB_OUTPUT)await writeFile(env.GITHUB_OUTPUT,`revision=${result.revisionId}\n`,{flag:'a'});
  console.log(`Appended ${result.added} snapshots: ${result.revisionId}`);
  return result;
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  runCloudReview().catch(error=>{console.error(error.message);process.exitCode=1;});
}
