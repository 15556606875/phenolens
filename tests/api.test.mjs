import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRuntime } from '../src/runtime.mjs';
import { createApp } from '../server.mjs';

let server;
let baseUrl;

before(async () => {
  server = createApp(createRuntime());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

async function postJson(pathname, payload) {
  return fetch(`${baseUrl}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

test('GET /api/health 返回引擎状态与数量', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  const payload = await response.json();
  assert.equal(payload.status, 'ok');
  assert.equal(payload.version, '1.0.0');
  assert.equal(payload.counts.hpoTerms, 17271);
  assert.equal(payload.counts.coreTerms, 146);
});

test('GET /api/meta 提供统计、示例与限制', async () => {
  const response = await fetch(`${baseUrl}/api/meta`);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.meta.counts.terms, 17271);
  assert.equal(payload.meta.counts.zhTerms, 17213);
  assert.equal(payload.meta.hpoRelease, 'hp/releases/2023-10-09');
  assert.equal(payload.samples.length, 3);
  assert.equal(payload.limits.maxTextLength, 20000);
  assert.equal(payload.assertionLabels.present, '阳性');
  assert.equal(payload.assertionLabels.absent, '阴性');
});

test('POST /api/analyze 解析儿科文本并返回完整结构', async () => {
  const sample = '患儿男，5岁。因发热、咳嗽3天入院。查体：体温38.9℃，呼吸急促，双肺可闻及湿啰音，口唇发绀。实验室检查：白细胞增多，中性粒细胞增多，C反应蛋白升高。既往有热性惊厥史，否认抽搐及意识障碍。考虑支气管肺炎。';
  const response = await postJson('/api/analyze', { text: sample });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const payload = await response.json();
  assert.equal(payload.text, sample);
  assert.equal(payload.summary.total, 11);
  assert.equal(payload.summary.present, 8);
  assert.equal(payload.summary.absent, 2);
  assert.equal(payload.summary.historical, 1);
  assert.equal(payload.entities.length, 11);
  assert.equal(payload.meta.engine, 'PhenoLens Lite');
  assert.equal(payload.meta.ontologyTerms, 17271);
  assert.ok(payload.meta.elapsedMs >= 0);

  const seizure = payload.entities.find((entity) => entity.text === '热性惊厥');
  assert.equal(seizure.hpoId, 'HP:0002373');
  assert.equal(seizure.assertion, 'historical');
  assert.equal(seizure.context, 'past');
  assert.equal(seizure.trigger.text, '既往');
  assert.equal(seizure.evidence.text, '既往有热性惊厥史，否认抽搐及意识障碍。');
  assert.equal(sample.slice(seizure.start, seizure.end), '热性惊厥');
  assert.ok(seizure.candidates.length >= 1);
  for (const entity of payload.entities) {
    assert.ok(['present', 'absent', 'uncertain', 'historical'].includes(entity.assertion));
    assert.ok(entity.hpoId.startsWith('HP:'));
    assert.ok(entity.labelZh.length > 0);
    assert.ok(entity.labelEn.length > 0);
    assert.ok(entity.confidence > 0 && entity.confidence <= 1);
    assert.ok(entity.evidence.text.includes(entity.text));
  }
});

test('POST /api/analyze 参数与请求体校验', async () => {
  let response = await postJson('/api/analyze', {});
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, 'TEXT_REQUIRED');

  response = await postJson('/api/analyze', { text: '   \n ' });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, 'EMPTY_TEXT');

  response = await postJson('/api/analyze', { text: 123 });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, 'TEXT_REQUIRED');

  response = await postJson('/api/analyze', { text: '发'.repeat(20001) });
  assert.equal(response.status, 413);
  assert.equal((await response.json()).error.code, 'TEXT_TOO_LONG');

  response = await postJson('/api/analyze', { text: '发'.repeat(120000) });
  assert.equal(response.status, 413);
  assert.equal((await response.json()).error.code, 'PAYLOAD_TOO_LARGE');

  response = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ text: '发热' }),
  });
  assert.equal(response.status, 415);
  assert.equal((await response.json()).error.code, 'UNSUPPORTED_MEDIA_TYPE');

  response = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{ bad json',
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, 'INVALID_JSON');
});

test('GET /api/search 检索别名、拼写近似、编号与空查询', async () => {
  let response = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent('白细包增多')}&limit=3`);
  assert.equal(response.status, 200);
  let payload = await response.json();
  assert.equal(payload.query, '白细包增多');
  assert.equal(payload.results.length, 3);
  assert.equal(payload.results[0].id, 'HP:0001974');
  assert.equal(payload.results[0].zh, '白细胞增多');
  assert.ok(payload.results[0].score >= 0.7);
  assert.ok(payload.elapsedMs >= 0);

  response = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent('血压偏高')}`);
  payload = await response.json();
  assert.equal(payload.results[0].id, 'HP:0000822');
  assert.equal(payload.results[0].matchType, 'curated_zh');

  response = await fetch(`${baseUrl}/api/search?q=HP%3A0002094`);
  payload = await response.json();
  assert.equal(payload.results.length, 1);
  assert.equal(payload.results[0].id, 'HP:0002094');
  assert.equal(payload.results[0].score, 1);

  response = await fetch(`${baseUrl}/api/search?q=`);
  payload = await response.json();
  assert.deepEqual(payload.results, []);
  assert.equal(payload.query, '');

  response = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent('shortness of breath')}&limit=20`);
  payload = await response.json();
  assert.equal(payload.results[0].id, 'HP:0002094');
  assert.ok(payload.results.length <= 20);
});

test('GET /api/ontology/:id 条目详情、备用编号与 404', async () => {
  let response = await fetch(`${baseUrl}/api/ontology/HP:0001945`);
  assert.equal(response.status, 200);
  let payload = await response.json();
  assert.equal(payload.term.id, 'HP:0001945');
  assert.equal(payload.term.labelZh, '发热');
  assert.equal(payload.term.gloss, '体温升高超出正常范围。');
  assert.ok(Array.isArray(payload.term.parents));
  assert.ok(payload.term.children === undefined);

  response = await fetch(`${baseUrl}/api/ontology/HP:0000990`);
  assert.equal(response.status, 200);
  payload = await response.json();
  assert.equal(payload.term.id, 'HP:0000969');

  response = await fetch(`${baseUrl}/api/ontology/HP:9999999`);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, 'TERM_NOT_FOUND');
});

test('未知 API 返回 JSON 404', async () => {
  const response = await fetch(`${baseUrl}/api/not-a-real-endpoint`);
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal((await response.json()).error.code, 'API_NOT_FOUND');
});

test('静态资源、HEAD、错误方法与路径穿越防护', async () => {
  let response = await fetch(`${baseUrl}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  const html = await response.text();
  assert.ok(html.includes('PhenoLens'));
  assert.ok(html.includes('/app.js'));
  assert.ok(html.includes('/styles.css'));

  response = await fetch(`${baseUrl}/styles.css`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/css/);
  assert.ok((await response.text()).includes('--ink-deep'));

  response = await fetch(`${baseUrl}/app.js`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /javascript/);
  assert.ok((await response.text()).includes('runAnalyze'));

  response = await fetch(`${baseUrl}/favicon.svg`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /image\/svg\+xml/);

  response = await fetch(`${baseUrl}/`, { method: 'HEAD' });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '');

  response = await fetch(`${baseUrl}/`, { method: 'POST' });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET, HEAD');

  response = await fetch(`${baseUrl}/..%2Fserver.mjs`);
  assert.equal(response.status, 400);
  assert.ok(!(await response.text()).includes('createApp'));

  response = await fetch(`${baseUrl}/missing-page.html`);
  assert.equal(response.status, 404);
});
