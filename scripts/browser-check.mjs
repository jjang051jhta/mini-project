// Optional local browser QA. Uses an isolated headless Edge profile and no packages.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { createHash } from 'node:crypto';

const reviewContext = {window:{}};
runInNewContext(await readFile(new URL('../public/data/reviews.js', import.meta.url), 'utf8'), reviewContext);
const expectedReviews = reviewContext.window.REVIEW_DATA.reviews;

const executable = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = await mkdtemp(join(tmpdir(), 'review-notes-qa-'));
const browser = spawn(executable, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let ws;
let id = 0;
const pending = new Map();
const errors = [];
const fixtureRoutes = new Map();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
try {
  let port;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const { readFile } = await import('node:fs/promises');
      port = Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]);
      if (port) break;
    } catch {}
    await sleep(100);
  }
  assert.ok(port, 'Headless Edge should start');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  ws = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = ({data}) => {
    const message = JSON.parse(data);
    if(message.method === 'Fetch.requestPaused') {
      const fixture = fixtureRoutes.get(new URL(message.params.request.url).pathname);
      const operation = fixture === undefined
        ? send('Fetch.continueRequest',{requestId:message.params.requestId})
        : send('Fetch.fulfillRequest',{requestId:message.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify(fixture)).toString('base64')});
      operation.catch(error=>errors.push(error.message));
    }
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
    if (message.id) {
      const entry = pending.get(message.id);
      if (!entry) return;
      clearTimeout(entry.timeout);
      pending.delete(message.id);
      message.error ? entry.reject(new Error(message.error.message)) : entry.resolve(message.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const request = ++id;
    const timeout = setTimeout(() => { pending.delete(request); reject(new Error(`Timed out: ${method}`)); }, 15000);
    pending.set(request, { resolve, reject, timeout });
    ws.send(JSON.stringify({id: request, method, params}));
  });
  const inspect = async (expression) => {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text);
    return response.result.value;
  };
  const click = async (selector) => {
    const { root } = await send('DOM.getDocument');
    const { nodeId } = await send('DOM.querySelector', {nodeId:root.nodeId, selector});
    await send('DOM.scrollIntoViewIfNeeded', {nodeId});
    const box = await inspect(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x:r.x+r.width/2, y:r.y+r.height/2 }; })()`);
    await send('Input.dispatchMouseEvent', {type: 'mousePressed', button: 'left', clickCount: 1, ...box});
    await send('Input.dispatchMouseEvent', {type: 'mouseReleased', button: 'left', clickCount: 1, ...box});
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {width:1440, height:1080, deviceScaleFactor:1, mobile:false});
  await send('Page.navigate', {url:'http://127.0.0.1:4173/mini-project/#review=gik'});
  for (let attempt=0;attempt<80;attempt++) {
    if (await inspect('Boolean(document.querySelector(".review-hero")) && historyReady')) break;
    await sleep(100);
  }
  assert.equal(await inspect('document.querySelector(".hero-main h2").textContent'), 'GIK 브랜드 웹사이트');
  await click('[data-filter="required"]');
  assert.equal(await inspect('document.querySelectorAll(".finding:not([hidden])").length'), 2);
  await click('[data-filter="optional"]');
  assert.equal(await inspect('document.querySelectorAll(".finding:not([hidden])").length'), 1);
  assert.equal(await inspect('document.querySelector(".finding:not([hidden])").open'), true);
  await click('[data-filter="all"]');
  await click('[data-task]');
  assert.equal(await inspect('document.querySelector("#progress-done").textContent'), '1');
  await send('Page.reload');
  await sleep(500);
  assert.equal(await inspect('document.querySelector("[data-task]").checked'), true);
  assert.equal(await inspect('document.querySelector("#progress-done").textContent'), '1');
  await click('[data-task]');
  await click('#search');
  await send('Input.insertText', {text: '존재하지않는학생'});
  assert.equal(await inspect('document.querySelector("#search-empty").hidden'), false);
  await send('Page.reload');
  await sleep(500);
  await click('#share-button');
  for (let attempt=0;attempt<30;attempt++) {
    if (await inspect('!document.querySelector("#toast").hidden || document.querySelector("#copy-dialog").open')) break;
    await sleep(100);
  }
  assert.ok(await inspect('!document.querySelector("#toast").hidden || document.querySelector("#copy-dialog").open'), 'Share should copy the URL or offer manual copy');
  if (await inspect('document.querySelector("#copy-dialog").open')) {
    assert.match(await inspect('document.querySelector("#copy-value").value'), /#review=gik&revision=initial$/);
    await click('#copy-dialog button');
  }
  await send('Page.navigate', {url:'http://127.0.0.1:4173/mini-project/?preview=1#review=gik'});
  await sleep(500);
  await mkdir('.preview', {recursive:true});
  for (const width of [1440, 1024, 768, 375, 320]) {
    await send('Emulation.setDeviceMetricsOverride', {width, height:1080, deviceScaleFactor:1, mobile:width<700});
    await sleep(150);
    assert.ok(await inspect('document.documentElement.scrollWidth <= window.innerWidth'), `No horizontal overflow at ${width}px`);
    const screenshot = await send('Page.captureScreenshot', {format:'png', captureBeyondViewport:false});
    await writeFile(`.preview/review-${width}.png`, Buffer.from(screenshot.data,'base64'));
  }
  await send('Page.navigate', {url:'http://127.0.0.1:4173/mini-project/#review=missing'});
  await sleep(500);
  assert.equal(await inspect('document.querySelector(".hero-main h2").textContent'), 'GIK 브랜드 웹사이트');
  await send('Emulation.setDeviceMetricsOverride', {width:1440, height:1080, deviceScaleFactor:1, mobile:false});
  await click('.student-link[href="#review=aimos"]');
  await sleep(200);
  assert.equal(await inspect('document.querySelector(".hero-main h2").textContent'), 'AIMOS 기업 웹사이트');
  assert.equal(await inspect('document.querySelectorAll(".student-link").length'), expectedReviews.length);
  assert.equal(await inspect('document.querySelector("[data-filter=required]").disabled'), true);
  assert.match(await inspect('document.querySelector("[data-filter=optional]").textContent'), /다음 구현/);
  assert.match(await inspect('document.querySelector(".progress-caption").textContent'), /다음 구현/);
  await click('[data-filter="optional"]');
  assert.equal(await inspect('document.querySelectorAll(".finding:not([hidden])").length'), 3);
  assert.equal(await inspect('document.querySelectorAll("[data-task]").length'), 6);
  assert.ok(await inspect('[...document.querySelectorAll(".source-link")].every(a => a.href.includes("fortykal/aimos/blob/080ca579c158168b3b09727b2e34ef742c66f96b/"))'));
  await click('[data-task]');
  assert.equal(await inspect('document.querySelector("#progress-done").textContent'), '1');
  await click('.student-link[href="#review=gik"]');
  await sleep(200);
  assert.equal(await inspect('document.querySelector("#progress-done").textContent'), '0');
  await click('.student-link[href="#review=aimos"]');
  await sleep(200);
  assert.equal(await inspect('document.querySelector("#progress-done").textContent'), '1');
  await send('Page.reload');
  await sleep(500);
  assert.equal(await inspect('document.querySelector("#progress-done").textContent'), '1');
  await click('[data-task]');
  await send('Page.navigate', {url:'http://127.0.0.1:4173/mini-project/?preview=aimos#review=aimos'});
  await sleep(500);
  for (const width of [1440, 768, 375, 320]) {
    await send('Emulation.setDeviceMetricsOverride', {width, height:1080, deviceScaleFactor:1, mobile:width<700});
    await sleep(150);
    assert.ok(await inspect('document.documentElement.scrollWidth <= window.innerWidth'), `AIMOS should not overflow at ${width}px`);
    const screenshot = await send('Page.captureScreenshot', {format:'png', captureBeyondViewport:false});
    await writeFile(`.preview/aimos-${width}.png`, Buffer.from(screenshot.data,'base64'));
  }
  for (const review of expectedReviews.filter(review => !['gik', 'aimos'].includes(review.id))) {
    await send('Emulation.setDeviceMetricsOverride', {width:1440, height:1080, deviceScaleFactor:1, mobile:false});
    await send('Page.navigate', {url:`http://127.0.0.1:4173/mini-project/#review=${encodeURIComponent(review.id)}`});
    await sleep(500);
    assert.equal(await inspect('document.querySelector(".hero-main h2").textContent'), review.title);
    const evidencePrefix = `https://github.com/${review.repository}/blob/${review.commit}/`;
    assert.ok(await inspect(`[...document.querySelectorAll('.source-link')].every(link => link.href.startsWith(${JSON.stringify(evidencePrefix)}))`));
    const expectedTaskCount = review.findings.filter(f => f.kind === (review.checklistKind || 'required')).reduce((total,f) => total + f.checks.length,0);
    assert.equal(await inspect('document.querySelectorAll("[data-task]").length'), expectedTaskCount);
    if(expectedTaskCount) {
      await click('[data-task]');
      await send('Page.reload');
      await sleep(500);
      assert.equal(await inspect('document.querySelector("#progress-done").textContent'), '1');
      await click('[data-task]');
    }
    for(const width of [1440,375,320]) {
      await send('Emulation.setDeviceMetricsOverride', {width,height:1080,deviceScaleFactor:1,mobile:width<700});
      await sleep(150);
      assert.ok(await inspect('document.documentElement.scrollWidth <= window.innerWidth'), `${review.id} should not overflow at ${width}px`);
      const screenshot = await send('Page.captureScreenshot', {format:'png',captureBeyondViewport:false});
      await writeFile(`.preview/review-${review.id}-${width}.png`,Buffer.from(screenshot.data,'base64'));
    }
  }
  // Inject a synthetic archive through browser request interception only.
  // These fixtures never enter public/data or the repository history.
  const revisionId='20261204t090000z';
  const snapshot={...expectedReviews[0],revisionId,reviewedAt:'2026-12-04T09:00:00Z',previousRevision:'initial',unchanged:true,changeSummary:'브라우저 검증용 이력 · 실제 게시되지 않음',verification:'브라우저 테스트 픽스처',message:'검토 시점 선택과 체크 기록 분리 검증용 문구입니다.'};
  const fixtureFile=`data/history/gik/${revisionId}.json`;
  const entry={reviewId:'gik',revisionId,reviewedAt:snapshot.reviewedAt,commit:snapshot.commit,unchanged:true,requiredCount:snapshot.findings.filter(f=>f.kind==='required').length,file:fixtureFile,sha256:createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')};
  fixtureRoutes.set('/mini-project/data/history/index.json',{schemaVersion:1,entries:[entry]});
  fixtureRoutes.set('/mini-project/'+fixtureFile,snapshot);
  await send('Fetch.enable',{patterns:[{urlPattern:'http://127.0.0.1:4173/mini-project/data/history/*'}]});
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1080,deviceScaleFactor:1,mobile:false});
  await send('Page.navigate',{url:'http://127.0.0.1:4173/mini-project/?history-fixture=1#review=gik'});
  for(let attempt=0;attempt<80;attempt++){
    if(await inspect(`document.querySelector('#review-version')?.value === '${revisionId}'`))break;
    await sleep(100);
  }
  assert.equal(await inspect('document.querySelectorAll("#review-version option").length'),2);
  assert.equal(await inspect('document.querySelector(".teacher-note h2").textContent'),'수정해보면 좋은 점');
  assert.equal(await inspect('document.querySelector(".teacher-note>p").textContent'),snapshot.message);
  await click('[data-task]');
  const chooseVersion=async key=>{
    await click('#review-version');
    const keyCode=key==='End'?35:36;
    await send('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode:keyCode});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:keyCode});
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await sleep(300);
  };
  await chooseVersion('End');
  assert.equal(await inspect('document.querySelector("#review-version").value'),'initial');
  assert.equal(await inspect('document.querySelector(".teacher-note>p").textContent'),expectedReviews[0].message);
  assert.equal(await inspect('document.querySelector("#progress-done").textContent'),'0');
  assert.ok(await inspect('location.hash.includes("revision=initial")'));
  await chooseVersion('Home');
  assert.equal(await inspect('document.querySelector("#review-version").value'),revisionId);
  assert.equal(await inspect('document.querySelector("#progress-done").textContent'),'1');
  await send('Page.reload');await sleep(500);
  assert.equal(await inspect('document.querySelector("#progress-done").textContent'),'1');
  for(const width of [1440,375,320]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:1080,deviceScaleFactor:1,mobile:width<700});await sleep(150);
    assert.ok(await inspect('document.documentElement.scrollWidth <= window.innerWidth'),`History should not overflow at ${width}px`);
    const screenshot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    await writeFile(`.preview/history-${width}.png`,Buffer.from(screenshot.data,'base64'));
  }
  fixtureRoutes.set('/mini-project/data/history/index.json',{schemaVersion:999,entries:[]});
  await send('Page.reload');await sleep(500);
  assert.equal(await inspect('document.querySelector("#review-version").value'),'initial');
  assert.match(await inspect('document.querySelector(".history-error").textContent'),/최초 리뷰/);
  await send('Fetch.disable');fixtureRoutes.clear();
  assert.deepEqual(errors, [], 'No unhandled browser exceptions');
  console.log(`PASS: ${expectedReviews.length} reviews; history selection, latest/initial permalinks, per-version checklist persistence and invalid-index fallback; filters, search, sharing and responsive layouts; fixtures not published.`);
} finally {
  ws?.close();
  for (const entry of pending.values()) clearTimeout(entry.timeout);
  browser.kill();
  await sleep(300);
  // Only remove this script-created, random temporary browser profile.
  const resolvedTemp = join(tmpdir(), 'review-notes-qa-');
  if (profile.startsWith(resolvedTemp)) await rm(profile, {recursive:true, force:true, maxRetries:5, retryDelay:200}).catch(() => {});
}
