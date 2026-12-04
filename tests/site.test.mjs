import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { runInNewContext, Script } from 'node:vm';

const publicRoot = new URL('../public/', import.meta.url);
const context = { window: {} };
runInNewContext(await readFile(new URL('data/reviews.js', publicRoot), 'utf8'), context);
const data = context.window.REVIEW_DATA;

test('published reviews have unique share IDs and commit-pinned source evidence', () => {
  assert.ok(data.reviews.length > 0);
  const ids = new Set();
  for (const review of data.reviews) {
    assert.match(review.id, /^[a-z0-9-]+$/);
    assert.ok(!ids.has(review.id), `Duplicate review ID: ${review.id}`);
    ids.add(review.id);
    assert.match(review.repository, /^[\w.-]+\/[\w.-]+$/);
    assert.match(review.commit, /^[a-f0-9]{40}$/);
    assert.ok(!Number.isNaN(Date.parse(review.date)));
    assert.ok(review.verification && review.message && review.scopeNote);
    if (review.checklistKind) assert.ok(['required', 'optional'].includes(review.checklistKind));
    if (review.optionalLabel) assert.equal(typeof review.optionalLabel, 'string');
    const findingIds = new Set();
    for (const finding of review.findings) {
      assert.ok(!findingIds.has(finding.id));
      findingIds.add(finding.id);
      assert.ok(['required', 'optional'].includes(finding.kind));
      assert.ok(finding.checks.length > 0);
      assert.ok(finding.problem && finding.hint && finding.question && finding.before);
    }
    const evidence = [...review.strengths, ...review.findings, ...review.findings.flatMap((f) => f.related || [])];
    for (const item of evidence) {
      assert.ok(item.path && !item.path.startsWith('/') && !item.path.includes('..'));
      if (item.fileOnly === true) assert.equal(item.line, undefined);
      else assert.ok(Number.isInteger(item.line) && item.line > 0);
    }
  }
});

test('page assets use working relative paths under project Pages URLs', async () => {
  const html = await readFile(new URL('index.html', publicRoot), 'utf8');
  assert.match(html, /<html lang="ko">/);
  const relativeAssets = [...html.matchAll(/(?:src|href)="(\.\/[^"#]+)"/g)].map((match) => match[1]);
  assert.ok(relativeAssets.length >= 4);
  for (const path of relativeAssets) await access(new URL(path, publicRoot));
  assert.ok(!/(?:src|href)="\/(?!\/)/.test(html));
  new Script(await readFile(new URL('assets/app.js', publicRoot), 'utf8'));
});
