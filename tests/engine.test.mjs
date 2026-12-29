import test from 'node:test';
import assert from 'node:assert/strict';
import { createRuntime } from '../src/runtime.mjs';
import {
  MAX_TEXT_LENGTH,
  buildSearchText,
  normalizePhrase,
  splitSentences,
} from '../src/engine.mjs';
import { SAMPLES } from '../src/samples.mjs';

const { engine } = createRuntime();

function assertionMap(text) {
  const result = engine.analyze(text);
  return Object.fromEntries(result.entities.map((entity) => [entity.text, entity]));
}

test('本体数据包与核心词典统计正确', () => {
  assert.equal(engine.stats.hpoTerms, 17271);
  assert.equal(engine.stats.zhTerms, 17213);
  assert.equal(engine.stats.coreTerms, 146);
  assert.ok(engine.stats.patterns > 1200);

  const fever = engine.getTermDetail('HP:0001945');
  assert.equal(fever.zhDisplay, '发热');
  assert.equal(fever.en, 'Fever');
  assert.equal(fever.category, '全身症状');
  assert.ok(fever.parents.some((parent) => parent.hpoId === 'HP:0004370'));

  const legacy = engine.getTermDetail('HP:0000990');
  assert.equal(legacy.id, 'HP:0000969');
  assert.equal(legacy.en, 'Edema');
  assert.equal(engine.getTermDetail('HP:9999999'), null);

  const audit = engine.getLexiconAudit();
  assert.deepEqual(
    audit.ambiguous.map((item) => item.surface).sort(),
    ['developmental delay', 'developmental retardation'],
  );
});

test('文本规范化保留原文偏移，并支持全角英数、连字符与零宽字符', () => {
  const parsed = buildSearchText('  ＣＲＰ—升高  ');
  assert.equal(parsed.norm, 'crp-升高');
  assert.deepEqual(parsed.starts, [2, 3, 4, 5, 6, 7]);
  assert.deepEqual(parsed.ends, [3, 4, 5, 6, 7, 8]);
  assert.equal(normalizePhrase('High   Fever'), 'high fever');
  assert.equal(normalizePhrase('“发热”'), '"发热"');

  const fullwidth = engine.analyze('ＣＲＰ升高');
  assert.equal(fullwidth.entities.length, 1);
  assert.equal(fullwidth.entities[0].hpoId, 'HP:0011227');
  assert.equal(fullwidth.entities[0].text, 'ＣＲＰ升高');
  assert.equal(fullwidth.text.slice(fullwidth.entities[0].start, fullwidth.entities[0].end), 'ＣＲＰ升高');

  const zeroWidthText = '零宽\u200b发热';
  const zeroWidth = engine.analyze(zeroWidthText);
  assert.equal(zeroWidth.entities.length, 1);
  assert.equal(zeroWidth.entities[0].text, '发热');
  assert.equal(zeroWidthText.slice(zeroWidth.entities[0].start, zeroWidth.entities[0].end), '发热');
});

test('儿科呼吸示例：现症、阴性、既往与最长匹配', () => {
  const result = engine.analyze(SAMPLES[0].text);
  assert.deepEqual(
    {
      total: result.summary.total,
      present: result.summary.present,
      absent: result.summary.absent,
      uncertain: result.summary.uncertain,
      historical: result.summary.historical,
      familyHistory: result.summary.familyHistory,
    },
    { total: 11, present: 8, absent: 2, uncertain: 0, historical: 1, familyHistory: 0 },
  );
  assert.deepEqual(result.entities.map((entity) => entity.text), [
    '发热', '咳嗽', '呼吸急促', '湿啰音', '口唇发绀',
    '白细胞增多', '中性粒细胞增多', 'C反应蛋白升高',
    '热性惊厥', '抽搐', '意识障碍',
  ]);
  for (const entity of result.entities) {
    assert.equal(result.text.slice(entity.start, entity.end), entity.text);
    assert.ok(entity.evidence.text.includes(entity.text));
    assert.equal(entity.candidates[0].hpoId, entity.hpoId);
    assert.equal(entity.candidates[0].rank, 1);
  }
  const seizures = assertionMap(SAMPLES[0].text);
  assert.equal(seizures['热性惊厥'].assertion, 'historical');
  assert.equal(seizures['热性惊厥'].context, 'past');
  assert.equal(seizures['热性惊厥'].trigger.text, '既往');
  assert.equal(seizures['抽搐'].assertion, 'absent');
  assert.equal(seizures['抽搐'].trigger.text, '否认');
  assert.equal(seizures['意识障碍'].assertion, 'absent');
  assert.equal(seizures['口唇发绀'].hpoId, 'HP:0034030');
  assert.equal(seizures['C反应蛋白升高'].hpoId, 'HP:0011227');
  assert.equal(seizures['C反应蛋白升高'].matchType, 'curated_zh');
});

test('神经科示例：不确定、家族史与别名归一', () => {
  const result = engine.analyze(SAMPLES[1].text);
  assert.deepEqual(
    {
      total: result.summary.total,
      present: result.summary.present,
      absent: result.summary.absent,
      uncertain: result.summary.uncertain,
      historical: result.summary.historical,
      familyHistory: result.summary.familyHistory,
    },
    { total: 10, present: 4, absent: 2, uncertain: 2, historical: 2, familyHistory: 1 },
  );
  const headaches = result.entities.filter((entity) => entity.text === '偏头痛');
  assert.deepEqual(headaches.map((entity) => entity.assertion).sort(), ['historical', 'uncertain']);
  const anxiety = result.entities.find((entity) => entity.text === '焦虑');
  assert.equal(anxiety.assertion, 'uncertain');
  assert.equal(anxiety.trigger.text, '不除外');
  const dizziness = result.entities.find((entity) => entity.text === '头晕');
  assert.equal(dizziness.hpoId, 'HP:0002321');
  const blurred = result.entities.find((entity) => entity.text === '视物模糊');
  assert.equal(blurred.hpoId, 'HP:0007663');
  const weakness = result.entities.find((entity) => entity.text === '肢体无力');
  assert.equal(weakness.hpoId, 'HP:0001324');
  assert.equal(weakness.assertion, 'absent');
  const hypertension = result.entities.find((entity) => entity.text === '高血压');
  assert.equal(hypertension.assertion, 'historical');
  assert.equal(hypertension.context, 'family');
  assert.equal(hypertension.trigger.text, '母亲');
});

test('英文示例：列表否定、带 with 的转折与家族史', () => {
  const result = engine.analyze(SAMPLES[2].text);
  assert.deepEqual(
    {
      total: result.summary.total,
      present: result.summary.present,
      absent: result.summary.absent,
      uncertain: result.summary.uncertain,
      historical: result.summary.historical,
      familyHistory: result.summary.familyHistory,
    },
    { total: 16, present: 9, absent: 5, uncertain: 0, historical: 2, familyHistory: 1 },
  );
  const byText = Object.fromEntries(result.entities.map((entity) => [entity.text, entity]));
  for (const text of ['chest pain', 'hemoptysis', 'night sweats', 'rash', 'joint swelling']) {
    assert.equal(byText[text].assertion, 'absent', `${text} should be absent`);
  }
  assert.equal(byText['productive cough'].hpoId, 'HP:0031245');
  assert.equal(byText['productive cough'].assertion, 'present');
  assert.equal(byText['elevated CRP'].hpoId, 'HP:0011227');
  assert.equal(byText.hypertension.assertion, 'historical');
  assert.equal(byText.hypertension.context, 'past');
  assert.equal(byText.migraine.assertion, 'historical');
  assert.equal(byText.migraine.context, 'family');
  assert.equal(byText.migraine.trigger.text, 'mother');
});

test('否定、不确定、既往与家族史的作用域与防误判', () => {
  const cases = [
    ['无发热、咳嗽，有腹泻。', { 发热: 'absent', 咳嗽: 'absent', 腹泻: 'present' }],
    ['无发热，但咳嗽明显。', { 发热: 'absent', 咳嗽: 'present' }],
    ['否认抽搐及意识障碍。', { 抽搐: 'absent', 意识障碍: 'absent' }],
    ['不除外热性惊厥。', { 热性惊厥: 'uncertain' }],
    ['发热待查3天。', { 发热: 'uncertain' }],
    ['四肢无力伴发热3天。', { 四肢无力: 'present', 发热: 'present' }],
    ['无痛性血尿。', { 血尿: 'present' }],
    ['无热惊厥。', { 惊厥: 'present' }],
    ['无明显诱因出现发热3天。', { 发热: 'present' }],
    ['家属否认发热。', { 发热: 'absent' }],
    ['母亲有高血压，父亲有癫痫发作。', { 高血压: 'historical', 癫痫发作: 'historical' }],
    ['母亲诉患儿既往有发热。', { 发热: 'historical' }],
    ['既往有高热惊厥史。', { 高热惊厥: 'historical' }],
    ['高血压病史10年。', { 高血压: 'historical' }],
    ['有高血压家族史。', { 高血压: 'historical' }],
    ['The patient denies fever, cough, or chills.', { fever: 'absent', cough: 'absent', chills: 'absent' }],
    ['No fever with cough.', { fever: 'absent', cough: 'present' }],
    ['Possible fever and cough.', { fever: 'uncertain', cough: 'uncertain' }],
    ['Consider fever.', { fever: 'uncertain' }],
    ['History of fever and cough, no rash.', { fever: 'historical', cough: 'historical', rash: 'absent' }],
    ['Mother has hypertension.', { hypertension: 'historical' }],
    ['The patient has fever, not cough.', { fever: 'present', cough: 'absent' }],
  ];
  for (const [text, expected] of cases) {
    const actual = assertionMap(text);
    assert.deepEqual(
      Object.fromEntries(Object.keys(expected).map((key) => [key, actual[key]?.assertion])),
      expected,
      text,
    );
  }

  assert.equal(assertionMap('母亲诉患儿既往有发热。')['发热'].context, 'past');
  assert.equal(assertionMap('母亲有高血压，父亲有癫痫发作。')['高血压'].context, 'family');
  assert.equal(assertionMap('母亲有高血压，父亲有癫痫发作。')['高血压'].trigger.text, '母亲');
  assert.equal(assertionMap('既往有高热惊厥史。')['高热惊厥'].hpoId, 'HP:0002373');
  assert.equal(Object.keys(assertionMap('既往有高热惊厥史。')).length, 1);
  assert.equal(assertionMap('高血压病史10年。')['高血压'].trigger.text, '病史');
  assert.equal(assertionMap('有高血压家族史。')['高血压'].context, 'family');
  assert.equal(assertionMap('发热待查3天。')['发热'].trigger.text, '待查');
  assert.equal(assertionMap('The patient has fever, not cough.')['cough'].trigger.text, 'not');
});

test('最长匹配与常见别名归一化', () => {
  const single = engine.analyze('热性惊厥');
  assert.equal(single.entities.length, 1);
  assert.equal(single.entities[0].hpoId, 'HP:0002373');

  const productive = engine.analyze('咳嗽有痰');
  assert.equal(productive.entities.length, 1);
  assert.equal(productive.entities[0].hpoId, 'HP:0031245');
  assert.equal(productive.entities[0].labelZh, '咳痰');

  const crp = engine.analyze('超敏C反应蛋白升高');
  assert.equal(crp.entities.length, 1);
  assert.equal(crp.entities[0].hpoId, 'HP:0011227');

  const sepal = engine.analyze('既往有热性惊厥史，否认抽搐及意识障碍。');
  assert.deepEqual(sepal.entities.map((entity) => [entity.text, entity.assertion]), [
    ['热性惊厥', 'historical'],
    ['抽搐', 'absent'],
    ['意识障碍', 'absent'],
  ]);
});

test('归一化检索：编号、别名、近似与错误容忍', () => {
  assert.deepEqual(engine.search('').results, []);
  assert.deepEqual(engine.search('zzzzzz').results, []);

  const byId = engine.search('HP:0001945');
  assert.equal(byId.results[0].id, 'HP:0001945');
  assert.equal(byId.results[0].score, 1);
  assert.equal(byId.results[0].matchType, 'id');
  assert.equal(engine.search('0001945').results[0].id, 'HP:0001945');
  assert.equal(engine.search('HP:0000990').results[0].id, 'HP:0000969');

  const typo = engine.search('白细包增多');
  assert.equal(typo.results[0].id, 'HP:0001974');
  assert.ok(typo.results[0].score >= 0.7);
  assert.ok(typo.results[0].score < 1);

  const englishTypo = engine.search('leukocytoses');
  assert.equal(englishTypo.results[0].id, 'HP:0001974');
  assert.ok(englishTypo.results[0].score >= 0.8);

  const colloq = engine.search('血压偏高');
  assert.equal(colloq.results[0].id, 'HP:0000822');
  assert.equal(colloq.results[0].matchType, 'curated_zh');

  const english = engine.search('shortness of breath');
  assert.equal(english.results[0].id, 'HP:0002094');
  assert.ok(english.results[0].score >= 0.95);

  const alias = engine.search('肺部啰音');
  assert.equal(alias.results[0].id, 'HP:0030830');

  const limited = engine.search('fever', { limit: 3 });
  assert.ok(limited.results.length <= 3);
  for (const item of limited.results) {
    assert.ok(item.id.startsWith('HP:'));
    assert.equal(typeof item.zh, 'string');
    assert.equal(typeof item.labelEn, 'string');
    assert.equal(typeof item.matchLabel, 'string');
    assert.ok(item.score >= 0 && item.score <= 1);
  }

  const cached = engine.search('血压偏高');
  assert.deepEqual(cached.results[0], colloq.results[0]);
});

test('句子切分保留小数、句末标点与换行', () => {
  const sentences = splitSentences('体温38.9℃。咳嗽3天。\n无发热；精神可！');
  assert.deepEqual(sentences.map((sentence) => sentence.text), [
    '体温38.9℃。',
    '咳嗽3天。',
    '无发热；',
    '精神可！',
  ]);
  const offsetText = '患者无发热，查体：呼吸急促。';
  const result = engine.analyze(offsetText);
  for (const entity of result.entities) {
    assert.equal(offsetText.slice(entity.start, entity.end), entity.text);
    assert.ok(entity.evidence.text.includes(entity.text));
    assert.ok(entity.start >= entity.evidence.start && entity.end <= entity.evidence.end);
  }
});

test('输入边界与异常处理', () => {
  assert.throws(() => engine.analyze(null), TypeError);
  assert.throws(() => engine.analyze({ text: '发热' }), TypeError);
  assert.throws(() => engine.analyze('发'.repeat(MAX_TEXT_LENGTH + 1)), RangeError);

  const empty = engine.analyze('这是一段没有任何表型的普通说明。');
  assert.equal(empty.summary.total, 0);
  assert.deepEqual(empty.entities, []);
  assert.equal(empty.summary.present, 0);

  const result = engine.analyze('发热3天。');
  const json = JSON.stringify(result);
  assert.ok(json.includes('"summary"'));
  assert.ok(json.includes('"entities"'));
  assert.ok(json.includes('"elapsedMs"'));
});
