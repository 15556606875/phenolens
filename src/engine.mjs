/**
 * PhenoLens Lite 核心引擎
 * - 离线词典/别名最长匹配（中英文）
 * - HPO 编号归一化与近似术语检索
 * - 基于语境的阴性、不确定、既往史/家族史判定
 *
 * 设计灵感来自 NCBI PhenoTagger 的“本体词典 + 语境识别”思路；
 * 这是独立的轻量实现，不包含也不替代其深度学习模型。
 */

export const MAX_TEXT_LENGTH = 20000;
export const MAX_SEARCH_LENGTH = 120;

export const ASSERTION_LABELS = {
  present: '阳性',
  absent: '阴性',
  uncertain: '不确定',
  historical: '既往/历史',
};

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/g;
const LATIN_OR_DIGIT = /[a-z0-9]/;
const CJK_RE = /[\u3400-\u9fff]/;

const CUE_DEFINITIONS = {
  negative: {
    zh: [
      '未见明显', '未见', '未闻及', '未发现', '未触及', '未引出', '未出现', '未诉', '未感',
      '未曾', '不曾', '无明显', '不伴有', '不伴', '没有', '否认', '无', '已排除', '排除了', '已除外', '除外了',
    ],
    en: [
      'no evidence of', 'no signs of', 'negative for', 'free of', 'absence of', 'never had',
      'without', 'denies', 'denied', 'no', 'not',
    ],
  },
  uncertain: {
    zh: [
      '不能排除', '不能除外', '不除外', '未除外', '不排除', '待排除', '待除外', '需排除', '需除外',
      '疑为', '疑有', '疑似', '疑诊', '可能为', '可能伴有', '可能伴', '可能有', '可能',
      '考虑为', '考虑', '拟诊', '倾向于', '倾向', '偶可', '有时可', '可伴有', '可伴', '待查', '待排', '可疑',
    ],
    en: [
      'cannot be ruled out', 'cannot be excluded', 'cannot rule out', 'cannot exclude',
      'questionable', 'suspicious for', 'differential diagnosis includes', 'possible', 'possibly',
      'probable', 'probably', 'suspected', 'likely', 'may have', 'might have', 'uncertain', 'equivocal',
      'considering', 'consider',
    ],
  },
  historical: {
    zh: [
      '既往', '过去', '以前', '曾有', '曾经', '曾患', '曾出现', '曾因', '曾于', '多年前', '年前',
      '幼时', '儿时', '曾', '家族史', '家族中有',
    ],
    en: [
      'past medical history', 'family history of', 'history of', 'in the past', 'previous',
      'previously', 'formerly', 'prior', 'h/o',
    ],
  },
  family: {
    zh: [
      '家族史', '家族中', '家族里', '母亲', '父亲', '父母', '哥哥', '姐姐', '弟弟', '妹妹',
      '舅舅', '叔叔', '姑姑', '阿姨', '祖父', '祖母', '外祖父', '外祖母', '爷爷', '奶奶',
      '外公', '外婆', '表哥', '表姐', '堂兄', '堂姐', '遗传自',
    ],
    en: [
      'family history of', 'family history', 'mother', 'father', 'parents', 'brother', 'sister',
      'sibling', 'grandmother', 'grandfather', 'maternal', 'paternal', 'aunt', 'uncle', 'cousin',
    ],
  },
};

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sortCues(cues) {
  return [...cues].sort((a, b) => b.length - a.length);
}

function compileZh(cues) {
  return new RegExp(sortCues(cues).map(escapeRegExp).join('|'), 'gu');
}

function compileEn(cues) {
  const body = sortCues(cues).map((cue) => escapeRegExp(cue).replace(/\\?\s+/g, '\\s+')).join('|');
  return new RegExp(`(?<![A-Za-z])(?:${body})(?![A-Za-z])`, 'giu');
}

const CUE_REGEXES = Object.fromEntries(
  Object.entries(CUE_DEFINITIONS).map(([kind, langs]) => [
    kind,
    { zh: compileZh(langs.zh), en: compileEn(langs.en) },
  ]),
);

const ZH_SCOPE_TERMINATOR = /[，,；;。！？!?\n]|但|但是|然而|不过|却|而|随后|后出现|伴有|伴|合并|并有|同时/;
const EN_SCOPE_TERMINATOR = /[；;。！？!?\n]|\b(?:but|however|although|though|yet|except|whereas|while|with|and then|subsequently|now|currently|presently)\b/gi;
const ZH_HISTORY_TERMINATOR = /[，,；;。！？!?\n]|但|但是|然而|不过|目前|现在|此次|本次|此后|随后/;
const EN_HISTORY_TERMINATOR = /[；;。！？!?\n]|\b(?:but|however|although|though|yet|now|currently|presently|today|since)\b/gi;

const ZH_CLAUSE_BOUNDARY = /[，,；;。！？!?\n]/;
const EN_CLAUSE_BOUNDARY = /[；;。！？!?\n]/;
const ZH_RELATION_GAP = /有|患有|患|曾有|曾患|出现|伴|存在|确诊|诊断|史/;
const EN_RELATION_GAP = /\b(?:has|had|have|with|suffered|diagnosed|history of|h\/o|positive for)\b/i;
const PATIENT_REFERENCE = /患儿|患者|本人|孩子|宝宝|婴儿|病儿|\b(?:patient|child|infant|baby)\b/i;

const ASSERTION_CONFIDENCE = {
  present: 0.93,
  absent: 0.98,
  uncertain: 0.91,
  historical: 0.95,
};

/**
 * 将原文转换为用于匹配的规范文本，并保留每个规范字符对应的原文起止位置。
 * 处理大小写、全角英数、各种连字符/撇号、空白折叠和零宽字符。
 */
export function buildSearchText(input) {
  const text = String(input ?? '');
  let norm = '';
  const starts = [];
  const ends = [];
  let pendingSpace = null;

  const push = (char, start, end) => {
    norm += char;
    starts.push(start);
    ends.push(end);
  };

  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i);
    const original = String.fromCodePoint(cp);
    const len = original.length;
    if (ZERO_WIDTH_RE.test(original)) {
      i += len;
      continue;
    }
    const whitespace = /\s/u.test(original);
    if (whitespace) {
      if (!pendingSpace && norm.length) pendingSpace = [i, i + len];
      i += len;
      continue;
    }
    if (pendingSpace) {
      push(' ', pendingSpace[0], pendingSpace[1]);
      pendingSpace = null;
    }
    let char = original;
    if (cp >= 0xff01 && cp <= 0xff5e) char = String.fromCharCode(cp - 0xfee0);
    if (/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/u.test(char)) char = '-';
    if (/[\u2018\u2019\u201A\u201B\u2032\uFF07]/u.test(char)) char = "'";
    if (/[\u201C\u201D\u201E\u201F\u2033\uFF02]/u.test(char)) char = '"';
    if (/\s/u.test(char)) {
      if (!pendingSpace) pendingSpace = [i, i + len];
      i += len;
      continue;
    }
    const lowered = char.toLowerCase();
    for (const lowerChar of lowered) push(lowerChar, i, i + len);
    i += len;
  }
  return { norm, starts, ends };
}

/** 用于词表键和搜索词的短语归一化。 */
export function normalizePhrase(value) {
  return buildSearchText(value).norm;
}

export function bigramDice(a, b) {
  const left = String(a ?? '').replace(/\s+/g, '');
  const right = String(b ?? '').replace(/\s+/g, '');
  if (!left.length || !right.length) return 0;
  if (left === right) return 1;
  if (left.length < 2 || right.length < 2) return 0;
  const grams = new Map();
  for (let i = 0; i < left.length - 1; i++) {
    const gram = left.slice(i, i + 2);
    grams.set(gram, (grams.get(gram) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < right.length - 1; i++) {
    const gram = right.slice(i, i + 2);
    const count = grams.get(gram) || 0;
    if (count > 0) {
      overlap++;
      grams.set(gram, count - 1);
    }
  }
  return (2 * overlap) / (left.length - 1 + (right.length - 1));
}

export function editSimilarity(a, b) {
  const left = Array.from(String(a ?? ''));
  const right = Array.from(String(b ?? ''));
  if (!left.length || !right.length) return left.length === right.length ? 1 : 0;
  if (left.length === right.length && left.every((ch, i) => ch === right[i])) return 1;
  if (Math.abs(left.length - right.length) / Math.max(left.length, right.length) > 0.65) {
    // 长度差距过大时精确编辑距离的收益很低，用快速上界返回。
    const dice = bigramDice(left.join(''), right.join(''));
    return dice * 0.9;
  }
  let previous = Array.from({ length: right.length + 1 }, (_, i) => i);
  let current = new Array(right.length + 1);
  for (let i = 1; i <= left.length; i++) {
    current[0] = i;
    for (let j = 1; j <= right.length; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    [previous, current] = [current, previous];
  }
  return 1 - previous[right.length] / Math.max(left.length, right.length);
}

function tokenDice(a, b) {
  if (!a.length || !b.length) return 0;
  const bTokens = new Map();
  for (const token of b) bTokens.set(token, (bTokens.get(token) || 0) + 1);
  let overlap = 0;
  for (const token of a) {
    const count = bTokens.get(token) || 0;
    if (count > 0) {
      overlap++;
      bTokens.set(token, count - 1);
    }
  }
  return (2 * overlap) / (a.length + b.length);
}

function scoreChineseSimilarity(query, label) {
  if (!label) return 0;
  if (query === label) return 1;
  let score = 0;
  if (label.includes(query)) {
    score = Math.max(score, 0.82 + 0.14 * (query.length / label.length));
  }
  if (label.length >= 2 && query.includes(label)) {
    score = Math.max(score, 0.72 + 0.15 * (label.length / query.length));
  }
  score = Math.max(score, bigramDice(query, label) * 0.94, editSimilarity(query, label) * 0.96);
  return Math.min(score, 0.985);
}

function scoreEnglishSimilarity(query, queryTokens, label, labelTokens) {
  if (!label) return 0;
  if (query === label) return 1;
  const noSpaceQuery = query.replace(/\s+/g, '');
  const noSpaceLabel = label.replace(/\s+/g, '');
  const atWordBoundary = (haystack, needle) => {
    let from = 0;
    while (from <= haystack.length - needle.length) {
      const index = haystack.indexOf(needle, from);
      if (index < 0) return false;
      const beforeOk = index === 0 || !/[a-z0-9]/.test(haystack[index - 1]);
      const after = index + needle.length;
      const afterOk = after === haystack.length || !/[a-z0-9]/.test(haystack[after]);
      if (beforeOk && afterOk) return true;
      from = index + 1;
    }
    return false;
  };
  let score = 0;
  if (query.length >= 3 && atWordBoundary(label, query)) {
    score = Math.max(score, 0.82 + 0.14 * (noSpaceQuery.length / Math.max(1, noSpaceLabel.length)));
  }
  if (label.length >= 3 && atWordBoundary(query, label)) {
    score = Math.max(score, 0.72 + 0.15 * (noSpaceLabel.length / Math.max(1, noSpaceQuery.length)));
  }
  if (queryTokens.length && labelTokens.length) {
    const allQueryTokensPresent = queryTokens.every((token) => labelTokens.includes(token));
    if (allQueryTokensPresent) {
      score = Math.max(score, 0.8 + 0.14 * (queryTokens.length / labelTokens.length));
    }
    score = Math.max(score, tokenDice(queryTokens, labelTokens) * 0.96);
  }
  let editComponent = editSimilarity(query, label) * 0.95;
  if (queryTokens.length === 1 && query.length <= 3 && score === 0) editComponent = Math.min(editComponent, 0.4);
  score = Math.max(score, bigramDice(noSpaceQuery, noSpaceLabel) * 0.92, editComponent);
  return Math.min(score, 0.985);
}

export function splitSentences(text) {
  const sentences = [];
  let start = 0;
  const hardBoundaries = new Set(['。', '！', '？', '!', '?', '；', ';', '\n']);
  const flush = (endExclusive) => {
    const raw = text.slice(start, endExclusive);
    const leading = raw.search(/\S/);
    if (leading >= 0) {
      const trimmedEnd = raw.trimEnd().length;
      sentences.push({
        start: start + leading,
        end: start + trimmedEnd,
        text: text.slice(start + leading, start + trimmedEnd),
      });
    }
    start = endExclusive;
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    let isBoundary = hardBoundaries.has(char);
    if (char === '.') {
      const next = text[i + 1];
      const previous = text[i - 1] || '';
      const atEnd = i + 1 >= text.length;
      const followedBySpace = atEnd || /\s/.test(next || '');
      isBoundary = followedBySpace && !/\d/.test(previous);
    }
    if (isBoundary) flush(i + 1);
  }
  if (start < text.length) flush(text.length);
  return sentences;
}

function findCues(sentenceText) {
  const cues = [];
  for (const kind of Object.keys(CUE_DEFINITIONS)) {
    for (const lang of ['zh', 'en']) {
      const regex = CUE_REGEXES[kind][lang];
      regex.lastIndex = 0;
      let match;
      while ((match = regex.exec(sentenceText))) {
        if (!match[0]) {
          regex.lastIndex++;
          continue;
        }
        cues.push({ kind, lang, text: match[0], start: match.index, end: match.index + match[0].length });
      }
    }
  }
  return cues;
}

function skipNegativeCue(cue, sentenceText) {
  if (cue.lang !== 'zh') return false;
  const after = sentenceText.slice(cue.end);
  if (cue.text === '无' || cue.text === '无明显' || cue.text === '没有') {
    if (/^(?:明显)?诱因/.test(after)) return true;
    if (/^痛性/.test(after)) return true;
    if (cue.text === '无' && /^(?:力|创|菌|效|关|论|法|需|须|特殊|殊|热惊厥|热性惊厥|热抽搐|畸形|症状)/.test(after)) {
      return true;
    }
  }
  return false;
}

function skipOtherCue(cue, sentenceText) {
  if (cue.lang !== 'zh') return false;
  const before = sentenceText.slice(Math.max(0, cue.start - 1), cue.start);
  if (cue.kind === 'uncertain' && /^(?:可能|考虑)/.test(cue.text) && /[不竭]/.test(before)) {
    return true;
  }
  if (cue.kind === 'historical' && cue.text === '曾' && /[未不]/.test(before)) return true;
  return false;
}

function scopeEndForCue(cue, sentenceText) {
  const rest = sentenceText.slice(cue.end);
  let regex;
  if (cue.kind === 'historical') {
    regex = cue.lang === 'zh' ? ZH_HISTORY_TERMINATOR : EN_HISTORY_TERMINATOR;
  } else {
    regex = cue.lang === 'zh' ? ZH_SCOPE_TERMINATOR : EN_SCOPE_TERMINATOR;
  }
  regex.lastIndex = 0;
  const boundary = regex.exec(rest);
  return boundary ? cue.end + boundary.index : sentenceText.length;
}

function buildScopes(sentenceText) {
  const scopes = { negative: [], uncertain: [], historical: [], family: [] };
  for (const cue of findCues(sentenceText)) {
    if (cue.kind === 'negative' && skipNegativeCue(cue, sentenceText)) continue;
    if (cue.kind !== 'family' && skipOtherCue(cue, sentenceText)) continue;
    if (cue.kind === 'family') {
      scopes.family.push({ ...cue, scopeStart: cue.end, scopeEnd: sentenceText.length });
      continue;
    }
    scopes[cue.kind].push({ ...cue, scopeStart: cue.end, scopeEnd: scopeEndForCue(cue, sentenceText) });
  }
  return scopes;
}

function activeScope(scopes, kind, entityStart, entityEnd) {
  let active = null;
  for (const scope of scopes[kind]) {
    if (entityStart >= scope.scopeStart && entityEnd <= scope.scopeEnd) {
      if (!active || scope.start > active.start) active = scope;
    }
  }
  return active;
}

function clauseBoundaryIndex(text, from, to, lang) {
  const regex = lang === 'zh' ? ZH_CLAUSE_BOUNDARY : EN_CLAUSE_BOUNDARY;
  const segment = text.slice(from, to);
  const match = regex.exec(segment);
  return match ? from + match.index : -1;
}

function familyContextForEntity(sentenceText, entityStart, entityEnd, familyCues) {
  const after = sentenceText.slice(entityEnd, entityEnd + 20);
  if (after.startsWith('家族史')) {
    return {
      matched: true,
      relation: true,
      trigger: { text: '家族史', start: entityEnd, end: entityEnd + 3 },
    };
  }
  const englishHistory = after.match(/^family\s+history(?:\s+of)?/i);
  if (englishHistory) {
    return {
      matched: true,
      relation: true,
      trigger: { text: englishHistory[0], start: entityEnd, end: entityEnd + englishHistory[0].length },
    };
  }
  let nearest = null;
  for (const cue of familyCues) {
    if (cue.end > entityStart) continue;
    if (!nearest || cue.start > nearest.start) nearest = cue;
  }
  if (!nearest) return { matched: false, relation: false, trigger: null };
  const gap = sentenceText.slice(nearest.end, entityStart);
  if (clauseBoundaryIndex(sentenceText, nearest.end, entityStart, nearest.lang) >= 0) {
    return { matched: false, relation: false, trigger: null };
  }
  const maxGap = nearest.lang === 'zh' ? 24 : 64;
  if (gap.length > maxGap) return { matched: false, relation: false, trigger: null };
  if (PATIENT_REFERENCE.test(gap)) return { matched: false, relation: false, trigger: null };
  const isHistoryPhrase = /家族史|家族中有|family\s+history/i.test(nearest.text);
  const relation = isHistoryPhrase || (nearest.lang === 'zh' ? ZH_RELATION_GAP.test(gap) : EN_RELATION_GAP.test(gap));
  return {
    matched: true,
    relation,
    trigger: { text: nearest.text, start: nearest.start, end: nearest.end },
  };
}

function classifyAssertion(sentence, scopes, localStart, localEnd, sentenceText) {
  const uncertain = activeScope(scopes, 'uncertain', localStart, localEnd);
  if (uncertain) {
    return {
      assertion: 'uncertain',
      context: null,
      trigger: { text: uncertain.text, start: uncertain.start, end: uncertain.end, kind: 'uncertain' },
    };
  }
  const negative = activeScope(scopes, 'negative', localStart, localEnd);
  if (negative) {
    return {
      assertion: 'absent',
      context: null,
      trigger: { text: negative.text, start: negative.start, end: negative.end, kind: 'negative' },
    };
  }
  const postposed = sentenceText.slice(localEnd).match(/^(\s*)(待查|待排|待排除|待除外)/);
  if (postposed) {
    const leading = postposed[1].length;
    return {
      assertion: 'uncertain',
      context: null,
      trigger: {
        text: postposed[2],
        start: localEnd + leading,
        end: localEnd + leading + postposed[2].length,
        kind: 'postposed_uncertain',
      },
    };
  }

  const family = familyContextForEntity(sentenceText, localStart, localEnd, scopes.family);
  const historical = activeScope(scopes, 'historical', localStart, localEnd);
  const after = sentenceText.slice(localEnd, localEnd + 4);
  const suffixHistory = /^(?:家族史|病史|史)/.test(after);

  if (family.matched && (family.relation || historical || suffixHistory)) {
    const trigger = family.trigger || (historical ? historical : { text: '史', start: localEnd, end: localEnd + 1 });
    return {
      assertion: 'historical',
      context: 'family',
      trigger: { text: trigger.text, start: trigger.start, end: trigger.end, kind: 'family' },
    };
  }
  if (historical) {
    return {
      assertion: 'historical',
      context: 'past',
      trigger: { text: historical.text, start: historical.start, end: historical.end, kind: 'historical' },
    };
  }
  if (suffixHistory) {
    const suffix = after.startsWith('家族史') ? '家族史' : after.startsWith('病史') ? '病史' : '史';
    return {
      assertion: 'historical',
      context: suffix === '家族史' ? 'family' : 'past',
      trigger: { text: suffix, start: localEnd, end: localEnd + suffix.length, kind: 'suffix' },
    };
  }
  return { assertion: 'present', context: null, trigger: null };
}

export class PhenoEngine {
  constructor(ontologyBundle, coreTerms) {
    if (!ontologyBundle?.terms) throw new Error('本体数据缺少 terms');
    if (!Array.isArray(coreTerms)) throw new Error('核心词表必须是数组');
    this.terms = ontologyBundle.terms;
    this.meta = ontologyBundle.meta || {};
    this.coreTerms = coreTerms;
    this.coreById = new Map(coreTerms.map((item) => [item.id, item]));
    this.altIdIndex = new Map();
    for (const term of Object.values(this.terms)) {
      for (const alt of term.altIds || []) this.altIdIndex.set(alt, term.id);
    }
    this.patterns = this.#buildLexicon();
    this.trie = this.#buildTrie();
    this._searchEntries = this.#buildSearchEntries();
    this._allSynonymIndex = this.#buildSynonymIndex();
    this._coreOrder = new Map(coreTerms.map((term, index) => [term.id, index]));
    this._searchCache = new Map();
    this.stats = {
      hpoTerms: Object.keys(this.terms).length,
      zhTerms: Object.values(this.terms).filter((term) => term.zh).length,
      coreTerms: coreTerms.length,
      patterns: this.patterns.size,
    };
  }

  #buildLexicon() {
    const patterns = new Map();
    const add = (phrase, target) => {
      if (!phrase || typeof phrase !== 'string') return;
      const key = normalizePhrase(phrase);
      if (!key) return;
      let pattern = patterns.get(key);
      if (!pattern) {
        pattern = {
          key,
          targets: new Map(),
          leftBoundary: /^[a-z0-9]/.test(key),
          rightBoundary: /[a-z0-9]$/.test(key),
        };
        patterns.set(key, pattern);
      }
      const previous = pattern.targets.get(target.id);
      if (
        !previous ||
        target.priority > previous.priority ||
        (target.priority === previous.priority && target.score > previous.score)
      ) {
        pattern.targets.set(target.id, target);
      }
    };

    for (const core of this.coreTerms) {
      const term = this.terms[core.id];
      if (!term) continue;
      for (const alias of core.aliasesZh || []) {
        add(alias, { id: core.id, score: 0.96, priority: 30, source: 'curated_zh', matchLabel: '临床常用别名' });
      }
      for (const alias of core.aliasesEn || []) {
        add(alias, { id: core.id, score: 0.95, priority: 29, source: 'curated_en', matchLabel: '临床英文别名' });
      }
      if (core.zh) {
        add(core.zh, { id: core.id, score: 0.99, priority: 28, source: 'preferred_zh', matchLabel: '展示用标准中文名' });
      }
      if (term.zh) {
        add(term.zh, { id: core.id, score: 1.0, priority: 25, source: 'preferred_zh', matchLabel: 'HPO 标准中文名' });
      }
      if (term.en) {
        add(term.en, { id: core.id, score: 1.0, priority: 24, source: 'preferred_en', matchLabel: 'HPO 标准英文名' });
      }
      for (const synonym of term.synonyms || []) {
        if (synonym.s !== 'EXACT') continue;
        if (!synonym.t || synonym.t.length > 90) continue;
        add(synonym.t, { id: core.id, score: 0.93, priority: 23, source: 'synonym_en', matchLabel: 'HPO 英文同义词' });
      }
    }

    for (const pattern of patterns.values()) {
      pattern.targets = [...pattern.targets.values()].sort(
        (a, b) => b.priority - a.priority || b.score - a.score || a.id.localeCompare(b.id),
      );
    }
    return patterns;
  }

  #buildTrie() {
    const root = { children: new Map(), pattern: null };
    for (const pattern of this.patterns.values()) {
      let node = root;
      for (const char of pattern.key) {
        let next = node.children.get(char);
        if (!next) {
          next = { children: new Map(), pattern: null };
          node.children.set(char, next);
        }
        node = next;
      }
      node.pattern = pattern;
    }
    return root;
  }

  #buildSearchEntries() {
    return Object.values(this.terms).map((term) => {
      const zhLabels = [...new Set([term.zhDisplay, term.zh].filter(Boolean).map(normalizePhrase))];
      const foldEn = normalizePhrase(term.en);
      return {
        term,
        zhLabels,
        foldEn,
        labelTokens: foldEn.split(/[^a-z0-9]+/).filter(Boolean),
      };
    });
  }

  #buildSynonymIndex() {
    const index = new Map();
    for (const term of Object.values(this.terms)) {
      for (const synonym of term.synonyms || []) {
        if (synonym.s !== 'EXACT' || !synonym.t || synonym.t.length > 100) continue;
        const key = normalizePhrase(synonym.t);
        if (!key) continue;
        if (!index.has(key)) index.set(key, []);
        const ids = index.get(key);
        if (!ids.includes(term.id)) ids.push(term.id);
      }
    }
    return index;
  }

  #findMatches(text) {
    const { norm, starts, ends } = buildSearchText(text);
    const matches = [];
    for (let start = 0; start < norm.length; start++) {
      let node = this.trie;
      for (let cursor = start; cursor < norm.length; cursor++) {
        const next = node.children.get(norm[cursor]);
        if (!next) break;
        node = next;
        const pattern = node.pattern;
        if (!pattern) continue;
        if (pattern.leftBoundary && start > 0 && LATIN_OR_DIGIT.test(norm[start - 1])) continue;
        if (pattern.rightBoundary && cursor + 1 < norm.length && LATIN_OR_DIGIT.test(norm[cursor + 1])) continue;
        matches.push({
          normStart: start,
          normEnd: cursor + 1,
          origStart: starts[start],
          origEnd: ends[cursor],
          pattern,
        });
      }
    }

    // 最长匹配优先；同跨度保留更可信的词典来源，避免“热性惊厥”再拆出“惊厥”。
    matches.sort((a, b) => {
      const spanDiff = b.normEnd - b.normStart - (a.normEnd - a.normStart);
      if (spanDiff) return spanDiff;
      const aTop = a.pattern.targets[0];
      const bTop = b.pattern.targets[0];
      return bTop.priority - aTop.priority || bTop.score - aTop.score || a.origStart - b.origStart;
    });
    const accepted = [];
    const occupied = [];
    for (const match of matches) {
      if (occupied.some(([start, end]) => match.origStart < end && match.origEnd > start)) continue;
      accepted.push(match);
      occupied.push([match.origStart, match.origEnd]);
    }
    accepted.sort((a, b) => a.origStart - b.origStart);
    return accepted;
  }

  analyze(text) {
    if (typeof text !== 'string') throw new TypeError('text 必须是字符串');
    if (text.length > MAX_TEXT_LENGTH) throw new RangeError(`文本超过 ${MAX_TEXT_LENGTH} 字符上限`);
    const startedAt = performance.now();
    const sentences = splitSentences(text).map((sentence) => ({
      ...sentence,
      scopes: buildScopes(sentence.text),
    }));
    const matches = this.#findMatches(text);
    const entities = [];
    let sentenceCursor = 0;

    const findSentence = (start, end) => {
      while (sentenceCursor < sentences.length && sentences[sentenceCursor].end <= start) sentenceCursor++;
      let index = sentenceCursor;
      while (index < sentences.length && sentences[index].start < end) {
        const candidate = sentences[index];
        if (candidate.start <= start && candidate.end >= end) return candidate;
        index++;
      }
      return {
        start,
        end,
        text: text.slice(start, end),
        scopes: buildScopes(text.slice(start, end)),
      };
    };

    for (const match of matches) {
      const sentence = findSentence(match.origStart, match.origEnd);
      const localStart = match.origStart - sentence.start;
      const localEnd = match.origEnd - sentence.start;
      const classification = classifyAssertion(sentence, sentence.scopes, localStart, localEnd, sentence.text);
      const targets = match.pattern.targets;
      const primary = targets[0];
      const term = this.terms[primary.id];
      if (!term) continue;
      const primaryEntity = {
        id: '',
        start: match.origStart,
        end: match.origEnd,
        text: text.slice(match.origStart, match.origEnd),
        hpoId: term.id,
        labelZh: term.zhDisplay || term.zh || term.en,
        labelEn: term.en,
        officialZh: term.zh || '',
        category: term.category || '其他',
        gloss: term.gloss || '',
        definitionEn: term.def || '',
        core: Boolean(term.core),
        assertion: classification.assertion,
        assertionLabel: ASSERTION_LABELS[classification.assertion],
        context: classification.context,
        trigger: classification.trigger
          ? {
              text: classification.trigger.text,
              start: sentence.start + classification.trigger.start,
              end: sentence.start + classification.trigger.end,
              kind: classification.trigger.kind,
            }
          : null,
        confidence: primary.score,
        assertionConfidence: ASSERTION_CONFIDENCE[classification.assertion],
        matchType: primary.source,
        matchLabel: primary.matchLabel,
        evidence: {
          start: sentence.start,
          end: sentence.end,
          text: sentence.text,
        },
        candidates: targets.slice(0, 4).map((target, index) => {
          const targetTerm = this.terms[target.id];
          return {
            rank: index + 1,
            hpoId: target.id,
            labelZh: targetTerm?.zhDisplay || targetTerm?.zh || targetTerm?.en || target.id,
            labelEn: targetTerm?.en || '',
            score: target.score,
            source: target.source,
            matchLabel: target.matchLabel,
          };
        }),
        parents: (term.parents || []).slice(0, 3).map((parentId) => {
          const parent = this.terms[parentId];
          return {
            hpoId: parentId,
            labelZh: parent?.zhDisplay || parent?.zh || parent?.en || parentId,
            labelEn: parent?.en || '',
          };
        }),
      };
      entities.push(primaryEntity);
    }

    entities.forEach((entity, index) => {
      entity.id = `T${index + 1}`;
    });
    const summary = {
      total: entities.length,
      present: 0,
      absent: 0,
      uncertain: 0,
      historical: 0,
      familyHistory: 0,
      sentences: sentences.length,
      byCategory: {},
    };
    for (const entity of entities) {
      summary[entity.assertion]++;
      if (entity.context === 'family') summary.familyHistory++;
      summary.byCategory[entity.category] = (summary.byCategory[entity.category] || 0) + 1;
    }
    const elapsedMs = Math.max(0, performance.now() - startedAt);
    return {
      text,
      meta: {
        engine: 'PhenoLens Lite',
        version: '1.0.0',
        lexiconTerms: this.stats.coreTerms,
        ontologyTerms: this.stats.hpoTerms,
        hpoRelease: this.meta.hpoRelease || '2023-10-09',
        elapsedMs: Math.round(elapsedMs * 100) / 100,
      },
      summary,
      entities,
    };
  }

  resolveTermId(id) {
    const normalized = String(id || '').trim().toUpperCase();
    if (this.terms[normalized]) return normalized;
    return this.altIdIndex.get(normalized) || null;
  }

  getTermDetail(id) {
    const resolved = this.resolveTermId(id);
    if (!resolved) return null;
    const term = this.terms[resolved];
    return {
      ...term,
      labelZh: term.zhDisplay || term.zh || term.en,
      parents: (term.parents || []).map((parentId) => {
        const parent = this.terms[parentId];
        return {
          hpoId: parentId,
          labelZh: parent?.zhDisplay || parent?.zh || parent?.en || parentId,
          labelEn: parent?.en || '',
        };
      }),
    };
  }

  search(rawQuery, options = {}) {
    const limit = Math.min(50, Math.max(1, Number(options.limit) || 12));
    const query = String(rawQuery ?? '').trim().slice(0, MAX_SEARCH_LENGTH);
    if (!query) return { query: '', results: [], elapsedMs: 0 };
    const cacheKey = `${limit}\u0000${query}`;
    if (this._searchCache.has(cacheKey)) return this._searchCache.get(cacheKey);
    const startedAt = performance.now();
    const resultMap = new Map();
    const add = (termId, score, matchType, matchLabel) => {
      const term = this.terms[termId];
      if (!term) return;
      const previous = resultMap.get(termId);
      if (previous && previous.score >= score) return;
      resultMap.set(termId, {
        _order: this._coreOrder.get(termId) ?? 10000,
        id: termId,
        zh: term.zhDisplay || term.zh || term.en,
        officialZh: term.zh || '',
        labelEn: term.en,
        category: term.category || '其他',
        gloss: term.gloss || '',
        definition: term.gloss || term.def || '',
        definitionEn: term.def || '',
        core: Boolean(term.core),
        synonyms: (term.synonyms || []).slice(0, 6).map((item) => item.t),
        parents: (term.parents || []).slice(0, 3).map((parentId) => {
          const parent = this.terms[parentId];
          return {
            hpoId: parentId,
            labelZh: parent?.zhDisplay || parent?.zh || parent?.en || parentId,
            labelEn: parent?.en || '',
          };
        }),
        score: Math.round(score * 1000) / 1000,
        matchType,
        matchLabel,
      });
    };
    const finish = (results) => {
      const output = {
        query,
        results: results.map(({ _order, ...result }) => result),
        elapsedMs: Math.round((performance.now() - startedAt) * 100) / 100,
      };
      if (this._searchCache.size >= 200) {
        const oldest = this._searchCache.keys().next().value;
        this._searchCache.delete(oldest);
      }
      this._searchCache.set(cacheKey, output);
      return output;
    };

    // 1) 精确的 HPO 编号（含历史备用编号）。
    const idMatch = query.match(/^(?:hp[\s:_-]*)?(\d{7})$/i);
    if (idMatch) {
      const id = `HP:${idMatch[1].padStart(7, '0')}`;
      const resolved = this.resolveTermId(id);
      if (resolved) add(resolved, 1, 'id', 'HPO 编号精确匹配');
    }
    if (resultMap.size) {
      return finish([...resultMap.values()].slice(0, limit));
    }

    const folded = normalizePhrase(query);

    // 2) 核心词典的精确/别名匹配，优先于字面近似。
    const exactPattern = this.patterns.get(folded);
    if (exactPattern) {
      for (const target of exactPattern.targets) {
        add(target.id, target.score, target.source, target.matchLabel);
      }
    }

    // 3) 全量 HPO 英文精确同义词（核心词典之外的条目也可检索）。
    const synonymIds = this._allSynonymIndex.get(folded) || [];
    for (const termId of synonymIds) add(termId, 0.92, 'synonym_en', 'HPO 英文同义词');

    // 4) 对全量中文/英文标准名做字面与编辑距离召回。
    const queryIsChinese = CJK_RE.test(query);
    const latins = normalizePhrase(query);
    const latinTokens = latins.split(/[^a-z0-9]+/).filter(Boolean);
    const threshold = queryIsChinese ? 0.47 : 0.46;
    for (const entry of this._searchEntries) {
      let bestScore = 0;
      let matchType = queryIsChinese ? 'fuzzy_zh' : 'fuzzy_en';
      let matchLabel = queryIsChinese ? '中文字面相近' : '英文字面相近';
      if (queryIsChinese) {
        for (const label of entry.zhLabels) {
          let score;
          if (label === folded) {
            score = 1;
            matchType = 'preferred_zh';
            matchLabel = 'HPO 标准中文名';
          } else {
            score = scoreChineseSimilarity(folded, label);
          }
          if (score > bestScore) bestScore = score;
        }
      } else if (entry.foldEn) {
        let score;
        if (entry.foldEn === folded) {
          score = 1;
          matchType = 'preferred_en';
          matchLabel = 'HPO 标准英文名';
        } else {
          score = scoreEnglishSimilarity(folded, latinTokens, entry.foldEn, entry.labelTokens);
        }
        if (score > bestScore) bestScore = score;
      }
      if (bestScore >= threshold) add(entry.term.id, bestScore, matchType, matchLabel);
    }

    // 5) 在核心临床别名上做近似召回，支持“说一半”“口语化”和少量错字。
    for (const [key, pattern] of this.patterns) {
      if (key === folded) continue;
      let score = 0;
      if (queryIsChinese) {
        if (CJK_RE.test(key)) score = scoreChineseSimilarity(folded, key);
      } else if (/[a-z]/.test(key) && !CJK_RE.test(key)) {
        const keyTokens = key.split(/[^a-z0-9]+/).filter(Boolean);
        score = scoreEnglishSimilarity(folded, latinTokens, key, keyTokens);
      }
      if (score < threshold) continue;
      for (const target of pattern.targets) {
        add(target.id, Math.min(0.97, score * 0.985), 'fuzzy_alias', '临床别名近似匹配');
      }
    }

    const results = [...resultMap.values()]
      .sort((a, b) => b.score - a.score || a._order - b._order || a.id.localeCompare(b.id))
      .slice(0, limit);
    return finish(results);
  }

  /** 用于测试/审计：返回跨词条的共享展示别名，便于发现潜在歧义。 */
  getLexiconAudit() {
    const ambiguous = [];
    for (const pattern of this.patterns.values()) {
      if (pattern.targets.length > 1) {
        ambiguous.push({
          surface: pattern.key,
          targets: pattern.targets.map((target) => ({
            id: target.id,
            label: this.terms[target.id]?.zhDisplay || this.terms[target.id]?.zh || target.id,
            score: target.score,
            source: target.source,
          })),
        });
      }
    }
    return { patterns: this.patterns.size, ambiguous };
  }
}
