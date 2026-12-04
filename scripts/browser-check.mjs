// Optional local browser QA. Uses an isolated headless Edge profile and no packages.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';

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
    if (await inspect('Boolean(document.querySelector(".review-hero"))')) break;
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
    assert.match(await inspect('document.querySelector("#copy-value").value'), /#review=gik$/);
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
  assert.deepEqual(errors, [], 'No unhandled browser exceptions');
  console.log(`PASS: ${expectedReviews.length} reviews, student navigation, setup-stage labels, source links, isolated checklist persistence, filters, search and sharing; no horizontal overflow; screenshots saved in .preview/`);
} finally {
  ws?.close();
  for (const entry of pending.values()) clearTimeout(entry.timeout);
  browser.kill();
  await sleep(300);
  // Only remove this script-created, random temporary browser profile.
  const resolvedTemp = join(tmpdir(), 'review-notes-qa-');
  if (profile.startsWith(resolvedTemp)) await rm(profile, {recursive:true, force:true, maxRetries:5, retryDelay:200}).catch(() => {});
}
