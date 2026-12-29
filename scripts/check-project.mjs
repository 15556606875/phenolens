#!/usr/bin/env node
/**
 * 轻量项目自检：确认运行所需文件、数据包与核心识别路径均可用。
 * 不替代 npm test，但适合部署或演示前快速确认环境完整。
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR, createRuntime } from '../src/runtime.mjs';

function fail(message) {
  console.error(`项目自检失败：${message}`);
  process.exit(1);
}

const requiredFiles = [
  'server.mjs',
  'package.json',
  'src/engine.mjs',
  'src/runtime.mjs',
  'src/samples.mjs',
  'data/ontology.json',
  'data/core-terms.json',
  'public/index.html',
  'public/styles.css',
  'public/app.js',
  'public/favicon.svg',
];

for (const relative of requiredFiles) {
  const target = path.join(ROOT_DIR, relative);
  if (!fs.existsSync(target)) fail(`缺少 ${relative}`);
  if (fs.statSync(target).size < 16) fail(`${relative} 内容异常`);
}

const html = fs.readFileSync(path.join(ROOT_DIR, 'public', 'index.html'), 'utf8');
if (!html.includes('<script type="module" src="./app.js"></script>')) fail('index.html 未引用 ./app.js');
if (!html.includes('href="./styles.css"')) fail('index.html 未引用 ./styles.css');
if (!html.includes('href="./favicon.svg"')) fail('index.html 未引用 ./favicon.svg');
if (/<(?:script|link)[^>]+(?:src|href)="https?:\/\//i.test(html)) {
  fail('页面不应依赖外部脚本、字体或样式 CDN');
}

const runtime = createRuntime();
const { engine } = runtime;
if (engine.stats.hpoTerms !== 17271) fail(`表型条目数量异常：${engine.stats.hpoTerms}`);
if (engine.stats.zhTerms !== 17213) fail(`中文标签数量异常：${engine.stats.zhTerms}`);
if (engine.stats.coreTerms !== 146) fail(`核心词条数量异常：${engine.stats.coreTerms}`);

const result = engine.analyze(runtime.samples[0].text);
if (result.summary.total !== 11 || result.summary.absent !== 2 || result.summary.historical !== 1) {
  fail('示例文本识别结果与预期不符');
}
const search = engine.search('白细包增多', { limit: 3 });
if (search.results[0]?.id !== 'HP:0001974') fail('近似归一化检索结果异常');
const term = engine.getTermDetail('HP:0001945');
if (!term || term.en !== 'Fever') fail('HPO 术语查询异常');

console.log('PhenoLens 项目自检通过');
console.log(`  HPO 表型 ${engine.stats.hpoTerms} 条 · 中文标签 ${engine.stats.zhTerms} 条 · 核心词条 ${engine.stats.coreTerms} 条 · 匹配模式 ${engine.stats.patterns} 条`);
console.log(`  示例解析：${result.summary.total} 个实体（阳性 ${result.summary.present} / 阴性 ${result.summary.absent} / 不确定 ${result.summary.uncertain} / 既往 ${result.summary.historical}）`);
console.log(`  近似检索：白细包增多 → ${search.results[0].zh}（${search.results[0].id}，评分 ${search.results[0].score}）`);
