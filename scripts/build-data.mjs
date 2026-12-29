#!/usr/bin/env node
/**
 * 从 HPO OBO 与官方中文翻译构建网页使用的轻量本体数据。
 * 输入文件位于 data/sources，输出为 data/ontology.json。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = path.join(ROOT, 'data', 'sources');
const OBO_PATH = process.env.HPO_OBO || path.join(SOURCE_DIR, 'hp_20231009.obo');
const ZH_PATH = process.env.HPO_ZH || path.join(SOURCE_DIR, 'hp-zh.babelon.tsv');
const CORE_PATH = path.join(ROOT, 'data', 'core-terms.json');
const OUT_PATH = path.join(ROOT, 'data', 'ontology.json');
const PHENO_ROOT = 'HP:0000118';

function unescapeQuoted(value) {
  return value.replace(/\\(["\\])/g, '$1');
}

function parseObo(text) {
  const normalized = text.replace(/\r\n/g, '\n');
  const release = normalized.match(/^data-version:\s*(.+)$/m)?.[1]?.trim() || 'unknown';
  const terms = new Map();
  for (const block of normalized.split('\n[Term]\n').slice(1)) {
    // 最后一个 stanza 之后可能还有 [Typedef]；在下一个节标题处截断。
    const body = block.split(/\n\[(?:Typedef|Instance)\]\n/)[0];
    const id = body.match(/^id: (HP:\d+)\s*$/m)?.[1];
    if (!id || /^is_obsolete: true\s*$/m.test(body)) continue;
    const name = body.match(/^name: (.+)$/m)?.[1]?.trim() || '';
    const def = unescapeQuoted(body.match(/^def: "((?:[^"\\]|\\.)*)"/m)?.[1] || '');
    const synonyms = [];
    for (const line of body.split('\n')) {
      if (!line.startsWith('synonym: ')) continue;
      const match = line.match(/^synonym: "((?:[^"\\]|\\.)*)" (\w+)/);
      if (match) synonyms.push({ t: unescapeQuoted(match[1]), s: match[2] });
    }
    terms.set(id, {
      id,
      en: name,
      def,
      synonyms,
      parents: [...body.matchAll(/^is_a: (HP:\d+)/gm)].map((m) => m[1]),
      altIds: [...body.matchAll(/^alt_id: (HP:\d+)/gm)].map((m) => m[1]),
    });
  }
  return { release, terms };
}

function parseTranslations(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  const header = lines.shift().split('\t');
  const idIndex = header.indexOf('subject_id');
  const valueIndex = header.indexOf('translation_value');
  if (idIndex < 0 || valueIndex < 0) throw new Error('中文词表缺少 subject_id / translation_value 字段');
  const map = new Map();
  for (const line of lines) {
    if (!line.trim()) continue;
    const cols = line.split('\t');
    const id = cols[idIndex];
    const value = cols[valueIndex]?.trim();
    if (id?.startsWith('HP:') && value) map.set(id, value);
  }
  return map;
}

const TOP_CATEGORIES = new Map([
  ['HP:0000119', '泌尿生殖'],
  ['HP:0000152', '头颈部'],
  ['HP:0000478', '眼部'],
  ['HP:0000598', '耳部'],
  ['HP:0000707', '神经系统'],
  ['HP:0000769', '乳腺'],
  ['HP:0000818', '内分泌系统'],
  ['HP:0001197', '产前/出生异常'],
  ['HP:0001507', '生长发育'],
  ['HP:0001574', '皮肤及附属器'],
  ['HP:0001608', '语音'],
  ['HP:0001626', '心血管系统'],
  ['HP:0001871', '血液系统'],
  ['HP:0001939', '内分泌代谢'],
  ['HP:0002086', '呼吸系统'],
  ['HP:0002664', '肿瘤'],
  ['HP:0002715', '免疫系统'],
  ['HP:0025031', '消化系统'],
  ['HP:0025142', '全身症状'],
  ['HP:0025354', '细胞表型'],
  ['HP:0033127', '肌肉骨骼系统'],
  ['HP:0040064', '肢体'],
  ['HP:0045027', '胸廓'],
]);

function main() {
  if (!fs.existsSync(OBO_PATH)) throw new Error(`找不到 HPO OBO：${OBO_PATH}`);
  if (!fs.existsSync(ZH_PATH)) throw new Error(`找不到 HPO 中文词表：${ZH_PATH}`);
  const { release, terms: allTerms } = parseObo(fs.readFileSync(OBO_PATH, 'utf8'));
  const zhById = parseTranslations(fs.readFileSync(ZH_PATH, 'utf8'));
  const core = JSON.parse(fs.readFileSync(CORE_PATH, 'utf8'));
  const coreById = new Map(core.map((item) => [item.id, item]));
  if (coreById.size !== core.length) throw new Error('core-terms.json 中存在重复的 HPO 编号');
  if (!allTerms.has(PHENO_ROOT)) throw new Error(`OBO 中找不到表型根节点 ${PHENO_ROOT}`);

  const children = new Map();
  for (const term of allTerms.values()) {
    for (const parent of term.parents) {
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(term.id);
    }
  }

  // 仅保留“表型异常”子树，排除遗传方式、临床修饰词等非表型条目。
  const phenotypeIds = new Set();
  const stack = [PHENO_ROOT];
  while (stack.length) {
    const id = stack.pop();
    if (phenotypeIds.has(id) || !allTerms.has(id)) continue;
    phenotypeIds.add(id);
    for (const child of children.get(id) || []) stack.push(child);
  }

  // 按顶层系统归类，供浏览与详情展示使用。
  const autoCategory = new Map();
  function assignBranch(id, category) {
    if (autoCategory.has(id)) return;
    autoCategory.set(id, category);
    for (const child of children.get(id) || []) {
      if (phenotypeIds.has(child)) assignBranch(child, category);
    }
  }
  for (const [childId, category] of TOP_CATEGORIES) {
    if (phenotypeIds.has(childId)) assignBranch(childId, category);
  }

  for (const item of core) {
    if (!phenotypeIds.has(item.id)) throw new Error(`核心词条 ${item.id} 不存在于 HPO 表型子树`);
    if (!zhById.get(item.id)) throw new Error(`核心词条 ${item.id} 缺少官方中文标签`);
  }

  const outputTerms = {};
  for (const term of [...allTerms.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    if (!phenotypeIds.has(term.id)) continue;
    const curated = coreById.get(term.id);
    const output = {
      id: term.id,
      en: term.en,
      zh: zhById.get(term.id) || '',
      def: term.def,
      category: curated?.category || autoCategory.get(term.id) || '其他',
      parents: term.parents.filter((p) => phenotypeIds.has(p)),
      synonyms: term.synonyms,
      altIds: term.altIds,
    };
    if (curated) {
      output.core = true;
      output.zhDisplay = curated.zh;
      output.gloss = curated.gloss;
    }
    outputTerms[term.id] = output;
  }

  const values = Object.values(outputTerms);
  const categoryCounts = {};
  for (const term of values) categoryCounts[term.category] = (categoryCounts[term.category] || 0) + 1;

  const bundle = {
    meta: {
      schemaVersion: 1,
      hpoRelease: release,
      zhSource: 'obophenotype/hpo-translations · babelon/hp-zh.babelon.tsv',
      enSource: 'ncbi-nlp/PhenoTagger · ontology/hp_20231009.obo',
      sourcesRetrieved: '2026-12-29',
      phenoRoot: PHENO_ROOT,
      counts: {
        terms: values.length,
        zhTerms: values.filter((term) => term.zh).length,
        coreTerms: core.length,
        categories: Object.keys(categoryCounts).length,
      },
      categoryCounts,
      licenseNote: 'HPO 数据遵循 HPO 许可；PhenoTagger 代码为 MIT。本文件仅为格式转换与精简。',
    },
    terms: outputTerms,
  };
  fs.writeFileSync(OUT_PATH, JSON.stringify(bundle), 'utf8');
  const bytes = fs.statSync(OUT_PATH).size;
  console.log(`已生成 ${path.relative(ROOT, OUT_PATH)}`);
  console.log(`HPO ${release} · ${values.length} 条表型（${bundle.meta.counts.zhTerms} 条含中文标签）· 核心抽取词典 ${core.length} 条`);
  console.log(`输出体积 ${(bytes / 1024 / 1024).toFixed(2)} MB`);
}

main();
