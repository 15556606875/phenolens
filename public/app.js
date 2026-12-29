/* PhenoLens · 表型镜 — 浏览器交互层（无框架依赖） */

const MAX_HISTORY = 5;
const HISTORY_KEY = 'phenolens.history.v1';
const STATUS_KEYS = ['present', 'absent', 'uncertain', 'historical'];
const STATUS_TEXT = {
  present: '阳性',
  absent: '阴性',
  uncertain: '不确定',
  historical: '既往',
};
const STATUS_METRICS = [
  { key: 'present', label: '阳性', note: '现症 / 客观记录' },
  { key: 'absent', label: '阴性', note: '被明确否定' },
  { key: 'uncertain', label: '不确定', note: '疑似 / 待排' },
  { key: 'historical', label: '既往 / 历史', note: '既往 / 家族史' },
];
const VIEW_TITLES = {
  workbench: '抽取工作台',
  ontology: '本体浏览器',
  about: '方法与来源',
};
const QUICK_TERMS = [
  { query: '发热', label: '发热', en: 'Fever', id: 'HP:0001945' },
  { query: '白细胞增多', label: '白细胞增多', en: 'Leukocytosis', id: 'HP:0001974' },
  { query: '呼吸困难', label: '呼吸困难', en: 'Dyspnea', id: 'HP:0002094' },
  { query: '低氧血症', label: '低氧血症', en: 'Hypoxemia', id: 'HP:0012418' },
  { query: 'C反应蛋白升高', label: 'C反应蛋白升高', en: 'Elevated CRP', id: 'HP:0011227' },
];

const ICON = {
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>',
  alert: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2.8 19h18.4L12 3Z"/><path d="M12 9v5M12 17h.01"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m0 0-6-6m6 6-6 6"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4 4"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
  external: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/></svg>',
};

const state = {
  meta: null,
  samples: [],
  currentSampleId: null,
  result: null,
  loading: false,
  analyzeSeq: 0,
  resultTab: 'entities',
  entityFilter: 'all',
  openEntities: new Set(),
  activeMarkId: null,
  history: [],
  view: 'workbench',
  backend: null,
  ontology: {
    query: '',
    results: [],
    selectedId: null,
    hasSearched: false,
    loading: false,
    error: null,
    elapsedMs: 0,
    controller: null,
    requestSeq: 0,
  },
};

let ontologyDebounce = null;
const dom = {};

/* --------------------------------------------------------------------------
   Small utilities
   -------------------------------------------------------------------------- */

function $(selector, root = document) {
  return root.querySelector(selector);
}

function $$(selector, root = document) {
  return Array.from(root.querySelectorAll(selector));
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function formatNumber(value) {
  return new Intl.NumberFormat('zh-CN').format(Number(value) || 0);
}

function formatPercent(value) {
  return `${Math.round(Math.max(0, Math.min(1, Number(value) || 0)) * 100)}%`;
}

function formatRelativeTime(timestamp) {
  const delta = Math.max(0, Date.now() - Number(timestamp || 0));
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (delta < minute) return '刚刚';
  if (delta < hour) return `${Math.floor(delta / minute)} 分钟前`;
  if (delta < day) return `${Math.floor(delta / hour)} 小时前`;
  const date = new Date(timestamp);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function exportTimestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function collapseSpaces(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function statusBadgeText(entity) {
  if (entity.context === 'family') return '家族史';
  if (entity.assertion === 'historical') return '既往';
  return STATUS_TEXT[entity.assertion] || entity.assertionLabel || entity.assertion;
}

function assertionPhrase(entity) {
  if (entity.context === 'family') return '家族史';
  if (entity.assertion === 'historical') return '既往史';
  return STATUS_TEXT[entity.assertion] || entity.assertionLabel || entity.assertion;
}

function triggerLine(entity) {
  if (entity.assertion === 'present') {
    return '未检出否定或不确定线索 <strong>→ 阳性</strong>';
  }
  if (entity.assertion === 'historical' && entity.context === 'family') {
    return `线索“${escapeHtml(entity.trigger?.text || '家族史')}” <strong>→ 家族史</strong>`;
  }
  return `线索“${escapeHtml(entity.trigger?.text || '—')}” <strong>→ ${escapeHtml(assertionPhrase(entity))}</strong>`;
}

function rowTriggerHtml(entity) {
  if (!entity.trigger) return '';
  let text = '';
  if (entity.assertion === 'absent') text = `由“${entity.trigger.text}”判定阴性`;
  else if (entity.assertion === 'uncertain') text = `由“${entity.trigger.text}”标记不确定`;
  else if (entity.assertion === 'historical') {
    text = entity.context === 'family'
      ? `家族史线索“${entity.trigger.text}”`
      : `既往史线索“${entity.trigger.text}”`;
  }
  if (!text) return '';
  return `<span class="sub-sep"></span><span class="trigger-note">${escapeHtml(text)}</span>`;
}

/* --------------------------------------------------------------------------
   Toast / clipboard / download
   -------------------------------------------------------------------------- */

function showToast(message, type = 'success') {
  if (!dom.toastStack) return;
  const toast = document.createElement('div');
  toast.className = `toast${type === 'error' ? ' toast--error' : ''}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.innerHTML = `${type === 'error' ? ICON.alert : ICON.check}<span></span>`;
  $('span', toast).textContent = message;
  dom.toastStack.appendChild(toast);
  window.setTimeout(() => {
    toast.classList.add('is-leaving');
    window.setTimeout(() => toast.remove(), 240);
  }, 2900);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await Promise.race([
        navigator.clipboard.writeText(text),
        new Promise((_, reject) => window.setTimeout(() => reject(new Error('clipboard-timeout')), 800)),
      ]);
      return true;
    }
  } catch {
    // 降级到选中文本复制。
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function resultJson() {
  return JSON.stringify(state.result, null, 2);
}

function csvCell(value) {
  let text = String(value ?? '');
  // 避免表格软件把原文中的 = + - @ 开头字段当公式执行。
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function resultCsv() {
  const result = state.result;
  if (!result) return '';
  const header = [
    '序号', '原文片段', '归一化中文名', '英文名', 'HPO编号', '所属系统',
    '语境状态', '上下文', '触发词', '归一化置信度', '释义', '证据句',
  ];
  const lines = [header.map(csvCell).join(',')];
  for (const entity of result.entities) {
    const context = entity.context === 'family' ? '家族史' : entity.context === 'past' ? '既往史' : '';
    lines.push([
      entity.id,
      entity.text,
      entity.labelZh,
      entity.labelEn,
      entity.hpoId,
      entity.category,
      assertionPhrase(entity),
      context,
      entity.trigger?.text || '',
      Number(entity.confidence || 0).toFixed(2),
      entity.gloss || '',
      collapseSpaces(entity.evidence?.text || ''),
    ].map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

function highlightJson(json) {
  const pattern = /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  let output = '';
  let last = 0;
  let match;
  while ((match = pattern.exec(json))) {
    output += escapeHtml(json.slice(last, match.index));
    const token = match[0];
    let cls = 'j-number';
    if (token.startsWith('"')) cls = /:$/.test(token) ? 'j-key' : 'j-string';
    else if (/^(?:true|false|null)$/.test(token)) cls = 'j-bool';
    output += `<span class="${cls}">${escapeHtml(token)}</span>`;
    last = match.index + token.length;
  }
  output += escapeHtml(json.slice(last));
  return output;
}

/* --------------------------------------------------------------------------
   Global view navigation
   -------------------------------------------------------------------------- */

function switchView(view, options = {}) {
  if (!VIEW_TITLES[view]) return;
  state.view = view;
  for (const panel of $$('[data-view-panel]')) {
    panel.classList.toggle('is-active', panel.dataset.viewPanel === view);
  }
  for (const btn of $$('.nav-btn[data-view]')) {
    const active = btn.dataset.view === view;
    btn.classList.toggle('is-active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }
  dom.currentCrumb.textContent = VIEW_TITLES[view];
  document.title = `${VIEW_TITLES[view]} · PhenoLens 表型镜`;
  closeExportMenu();
  if (view === 'ontology' && !state.ontology.hasSearched && state.meta && !options.keepOntology) {
    renderOntologyLanding();
  }
  if (!options.keepScroll) window.scrollTo({ top: 0, behavior: 'auto' });
}

/* --------------------------------------------------------------------------
   Input / history
   -------------------------------------------------------------------------- */

function loadHistory() {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.text === 'string' && item.text.trim())
      .slice(0, MAX_HISTORY);
  } catch {
    return [];
  }
}

function persistHistory() {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history.slice(0, MAX_HISTORY)));
  } catch {
    // 浏览器禁用本地存储时不影响当前解析。
  }
}

function saveHistory(text, result) {
  const now = Date.now();
  const existing = state.history.find((item) => item.text === text);
  const item = {
    id: existing?.id || `${now}-${Math.random().toString(36).slice(2, 7)}`,
    text,
    count: result.summary.total,
    ts: now,
  };
  state.history = [item, ...state.history.filter((entry) => entry.text !== text)].slice(0, MAX_HISTORY);
  persistHistory();
  renderHistory();
}

function renderHistory() {
  if (!dom.recentList) return;
  if (!state.history.length) {
    dom.recentList.innerHTML = '<p class="recent-empty">解析记录会显示在这里。</p>';
    if (dom.clearHistoryBtn) dom.clearHistoryBtn.hidden = true;
    return;
  }
  if (dom.clearHistoryBtn) dom.clearHistoryBtn.hidden = false;
  dom.recentList.innerHTML = state.history.map((item) => {
    const raw = collapseSpaces(item.text);
    const title = raw.length > 18 ? `${raw.slice(0, 18)}…` : raw;
    return `<button class="recent-item" type="button" data-history-id="${escapeHtml(item.id)}" title="重新载入并解析这段文本">
      <span class="recent-title">${escapeHtml(title)}</span>
      <span class="recent-meta">${Number(item.count) || 0} 个表型 · ${escapeHtml(formatRelativeTime(item.ts))}</span>
    </button>`;
  }).join('');
}

function setTextarea(value) {
  dom.textarea.value = value;
  updateCharCount();
  syncSampleChips();
}

function updateCharCount() {
  dom.charCount.textContent = formatNumber(dom.textarea.value.length);
}

function syncSampleChips() {
  const text = dom.textarea.value;
  for (const chip of $$('.sample-chip')) {
    const sample = state.samples.find((item) => item.id === chip.dataset.sample);
    chip.classList.toggle('is-active', Boolean(sample && sample.text === text));
  }
}

function selectSample(id, options = {}) {
  const sample = state.samples.find((item) => item.id === id) || state.samples[0];
  if (!sample) return;
  state.currentSampleId = sample.id;
  setTextarea(sample.text);
  closeExportMenu();
  if (options.analyze !== false) runAnalyze();
}

function restoreHistoryItem(id) {
  const item = state.history.find((entry) => entry.id === id);
  if (!item) return;
  dom.textarea.value = item.text;
  updateCharCount();
  syncSampleChips();
  closeExportMenu();
  runAnalyze();
}

function setAnalyzeLoading(loading) {
  state.loading = loading;
  dom.analyzeBtn.disabled = loading;
  dom.analyzeSpinner.hidden = !loading;
  dom.analyzeBtnLabel.textContent = loading ? '正在解析…' : '开始解析';
  dom.resultPanel.classList.toggle('is-loading', loading);
}

async function requestJson(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new Error('无法连接本地服务，请确认已运行 npm start 后刷新页面。');
  }
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new Error(payload?.error?.message || `请求失败（HTTP ${response.status}）`);
  }
  return payload;
}

async function fetchJsonAsset(url) {
  let response;
  try {
    response = await fetch(url, { cache: 'force-cache' });
  } catch {
    throw new Error('无法载入本体数据，请检查网络连接后刷新重试。');
  }
  if (!response.ok) {
    throw new Error(`无法载入 ${url}（HTTP ${response.status}）`);
  }
  return response.json();
}

/**
 * 两种运行方式：
 * - api：由 Node 本地服务 /api/* 提供引擎能力
 * - static：GitHub Pages 等纯静态托管，直接在浏览器内加载同一套引擎
 */
async function createBackend() {
  if (window.__PHENOLENS_STATIC__ !== true) {
    return {
      mode: 'api',
      getMeta: () => requestJson('/api/meta'),
      analyze: (text) => requestJson('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      }),
      search: (query, limit, signal) =>
        requestJson(`/api/search?q=${encodeURIComponent(query)}&limit=${limit}`, { signal }),
    };
  }

  const [
    { PhenoEngine, ASSERTION_LABELS, MAX_TEXT_LENGTH, MAX_SEARCH_LENGTH },
    { SAMPLES },
  ] = await Promise.all([
    // 静态构建把 ESM 源文件输出为 .js，兼容不识别 .mjs 的普通静态服务器。
    import('./engine.js'),
    import('./samples.js'),
  ]);
  const [ontology, coreTerms] = await Promise.all([
    fetchJsonAsset('./data/ontology.json'),
    fetchJsonAsset('./data/core-terms.json'),
  ]);
  const engine = new PhenoEngine(ontology, coreTerms);
  return {
    mode: 'static',
    getMeta: async () => ({
      meta: ontology.meta || {},
      counts: engine.stats,
      samples: SAMPLES,
      assertionLabels: ASSERTION_LABELS,
      limits: { maxTextLength: MAX_TEXT_LENGTH, maxSearchLength: MAX_SEARCH_LENGTH },
    }),
    analyze: async (text) => engine.analyze(text),
    search: async (query, limit) => engine.search(query, { limit }),
  };
}

function applyRuntimeCopy(mode) {
  const isStatic = mode === 'static';
  const status = document.getElementById('engineStatusText');
  if (status) status.textContent = isStatic ? '浏览器内引擎就绪' : '本地引擎就绪';
  const privacyTitle = document.getElementById('privacyTitle');
  const privacyText = document.getElementById('privacyText');
  if (privacyTitle) privacyTitle.textContent = isStatic ? '文本不离开浏览器' : '文本不写入数据库';
  if (privacyText) {
    privacyText.textContent = isStatic
      ? '引擎在浏览器内运行，不写入服务器；最近记录仅保存在此浏览器。'
      : '分析在本地服务内完成，不保存数据库；最近记录仅保存在此浏览器。';
  }
}

async function runAnalyze(options = {}) {
  if (!state.backend) {
    showToast('引擎正在载入，请稍候再试。', 'error');
    return;
  }
  const text = dom.textarea.value;
  if (!text.trim()) {
    showToast('请先输入或粘贴一段医疗文本。', 'error');
    dom.textarea.focus();
    return;
  }
  const maxLength = state.meta?.limits?.maxTextLength || 20000;
  if (text.length > maxLength) {
    showToast(`文本最多支持 ${formatNumber(maxLength)} 个字符。`, 'error');
    return;
  }
  const seq = ++state.analyzeSeq;
  closeExportMenu();
  setAnalyzeLoading(true);
  if (!state.result) {
    dom.resultBody.innerHTML = `
      <div class="result-placeholder">
        <div class="placeholder-orbit" aria-hidden="true"><span></span><span></span><span></span></div>
        <h3>正在识别表型与语境…</h3>
        <p>本地引擎正在进行最长词典匹配、归一化与否定作用域判定。</p>
      </div>`;
  }
  try {
    const data = await state.backend.analyze(text);
    if (seq !== state.analyzeSeq) return;
    applyResult(data);
    saveHistory(text, data);
  } catch (error) {
    if (seq !== state.analyzeSeq) return;
    showToast(error.message || '解析失败，请稍后重试。', 'error');
    if (!state.result) {
      const help = state.backend?.mode === 'static'
        ? '请刷新页面重试；如仍失败，请检查网络是否能载入本体数据。'
        : '请确认终端中的 <code>npm start</code> 仍在运行，然后刷新页面重试。';
      dom.resultBody.innerHTML = `<div class="result-error">${ICON.alert}<div>${escapeHtml(error.message || '解析失败。')}</div></div>
        <div class="result-placeholder is-static"><h3>识别引擎尚未就绪</h3><p>${help}</p></div>`;
      dom.resultStamp.querySelector('span').textContent = '解析失败';
    }
  } finally {
    if (seq === state.analyzeSeq) setAnalyzeLoading(false);
  }
}

function applyResult(result) {
  state.result = result;
  state.resultTab = 'entities';
  state.entityFilter = 'all';
  state.openEntities = new Set();
  state.activeMarkId = null;
  if (result.entities.length) {
    const firstId = result.entities[0].id;
    state.openEntities.add(firstId);
    state.activeMarkId = firstId;
  }
  dom.resultCount.textContent = String(result.summary.total);
  dom.resultCount.hidden = false;
  dom.copyBtn.disabled = false;
  dom.exportBtn.disabled = false;
  dom.resultStamp.querySelector('span').textContent =
    `${result.summary.total} 个表型 · ${result.summary.sentences} 个句子 · ${Number(result.meta.elapsedMs).toFixed(1)} ms`;
  closeExportMenu();
  renderSummary();
  renderResultTabs();
  renderResultBody();
}

function clearResult() {
  state.result = null;
  state.resultTab = 'entities';
  state.entityFilter = 'all';
  state.openEntities = new Set();
  state.activeMarkId = null;
  dom.resultCount.hidden = true;
  dom.copyBtn.disabled = true;
  dom.exportBtn.disabled = true;
  dom.resultStamp.querySelector('span').textContent = '等待首次解析';
  closeExportMenu();
  renderSummary();
  renderResultTabs();
  dom.resultBody.innerHTML = `
    <div class="result-placeholder is-static">
      <div class="placeholder-orbit" aria-hidden="true"><span></span><span></span><span></span></div>
      <h3>等待一段临床文本</h3>
      <p>在上方输入中文或英文病例，或从示例开始。解析完成后，这里会出现原文标注、表型列表与 HPO 归一化结果。</p>
    </div>`;
}

/* --------------------------------------------------------------------------
   Result summary + tabs
   -------------------------------------------------------------------------- */

function renderSummary() {
  if (!dom.summaryGrid) return;
  const summary = state.result?.summary;
  const buttons = STATUS_METRICS.map((metric) => {
    const value = summary ? Number(summary[metric.key] || 0) : 0;
    let note = metric.note;
    if (metric.key === 'historical' && summary?.familyHistory > 0) note = `含家族史 ${summary.familyHistory}`;
    const active = Boolean(state.result) && state.entityFilter === metric.key;
    const isZero = value === 0;
    return `<button class="metric${active ? ' is-active' : ''}${isZero ? ' is-zero' : ''}" type="button"
      data-assertion="${metric.key}" data-metric="${metric.key}" aria-pressed="${active}"
      title="点击筛选${escapeHtml(metric.label)}实体"${state.result ? '' : ' disabled'}>
      <span class="metric-label"><i></i>${escapeHtml(metric.label)}</span>
      <span class="metric-row"><span class="metric-value">${value}</span><span class="metric-note">${escapeHtml(note)}</span></span>
    </button>`;
  }).join('');
  dom.summaryGrid.innerHTML = buttons;
}

function renderResultTabs() {
  for (const tab of $$('[data-result-tab]')) {
    const active = tab.dataset.resultTab === state.resultTab;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  }
}

function renderResultBody() {
  if (!state.result) return;
  if (state.resultTab === 'json') {
    dom.resultBody.innerHTML = `<pre class="json-view" tabindex="0" aria-label="JSON 格式解析结果">${highlightJson(resultJson())}</pre>`;
    return;
  }
  const result = state.result;
  const filter = state.entityFilter;
  const entities = filter === 'all' ? result.entities : result.entities.filter((entity) => entity.assertion === filter);

  let annotated = '';
  let cursor = 0;
  for (const entity of result.entities) {
    if (entity.start < cursor) continue;
    annotated += escapeHtml(result.text.slice(cursor, entity.start));
    const muted = filter !== 'all' && entity.assertion !== filter;
    const active = state.activeMarkId === entity.id;
    const title = `${entity.labelZh} · ${statusBadgeText(entity)} · ${entity.hpoId}`;
    annotated += `<mark class="pheno-mark${muted ? ' is-muted' : ''}${active ? ' is-active' : ''}" tabindex="0" role="button"
      data-mark-entity="${escapeHtml(entity.id)}" data-assertion="${escapeHtml(entity.assertion)}"
      aria-label="${escapeHtml(`${entity.text}，${statusBadgeText(entity)}，${title}`)}" title="${escapeHtml(title)}">${escapeHtml(result.text.slice(entity.start, entity.end))}</mark>`;
    cursor = entity.end;
  }
  annotated += escapeHtml(result.text.slice(cursor));

  const filterCounts = { all: result.summary.total };
  for (const key of STATUS_KEYS) filterCounts[key] = result.summary[key] || 0;
  const filters = [
    { key: 'all', label: '全部' },
    { key: 'present', label: '阳性' },
    { key: 'absent', label: '阴性' },
    { key: 'uncertain', label: '不确定' },
    { key: 'historical', label: '既往' },
  ];
  const filterHtml = filters.map((item) =>
    `<button class="filter-chip${filter === item.key ? ' is-active' : ''}" type="button" data-filter="${item.key}" aria-pressed="${filter === item.key}">${item.label} ${filterCounts[item.key] || 0}</button>`,
  ).join('');

  let listHtml = '';
  if (!result.entities.length) {
    listHtml = `<div class="no-results">
      <h3>没有识别到核心词表中的表型</h3>
      <p>本原型使用 146 条人工校订的临床核心词条。可以换一个表述，或前往「本体浏览器」检索 17k+ HPO 术语。未登录词不会被模糊猜测。</p>
    </div>`;
  } else if (!entities.length) {
    listHtml = `<div class="entity-empty">当前筛选条件下没有表型实体。可以切换上方标签，或点击原文中的高亮查看。</div>`;
  } else {
    listHtml = `<div class="entity-list">${entities.map(renderEntityCard).join('')}</div>`;
  }

  const subtitle = filter === 'all'
    ? `共 ${result.entities.length} 个实体`
    : `显示 ${entities.length} / ${result.entities.length} 个实体`;
  const listHeading = result.entities.length
    ? `<div class="entity-toolbar">
        <div class="entity-toolbar-left"><h3 class="entity-toolbar-title">归一化结果</h3><span class="entity-count-note">${subtitle}</span></div>
        <div class="filter-chips" role="group" aria-label="按语境筛选">${filterHtml}</div>
      </div>`
    : '';

  dom.resultBody.innerHTML = `
    <div class="annotated-block">
      <div class="block-label-row">
        <span class="block-label">原文标注</span>
        <div class="mini-legend" aria-label="高亮图例">
          <span class="legend-item"><i class="legend-line" style="--legend-color:var(--present)"></i>阳性</span>
          <span class="legend-item"><i class="legend-line" style="--legend-color:var(--absent)"></i>阴性</span>
          <span class="legend-item"><i class="legend-line" style="--legend-color:var(--uncertain)"></i>不确定</span>
          <span class="legend-item"><i class="legend-line" style="--legend-color:var(--historical)"></i>既往 / 家族史</span>
        </div>
      </div>
      <div class="annotated-text" id="annotatedText">${annotated}</div>
    </div>
    ${listHeading}
    ${listHtml}`;
}

function renderEntityCard(entity) {
  const isOpen = state.openEntities.has(entity.id);
  const confidence = formatPercent(entity.confidence);
  const width = Math.round(Math.max(0, Math.min(1, Number(entity.confidence) || 0)) * 100);
  const candidates = entity.candidates?.length ? entity.candidates : [{
    rank: 1,
    hpoId: entity.hpoId,
    labelZh: entity.labelZh,
    labelEn: entity.labelEn,
    score: entity.confidence,
  }];
  const candidateHtml = candidates.map((candidate, index) => {
    const percent = Math.round(Math.max(0, Math.min(1, Number(candidate.score) || 0)) * 100);
    return `<div class="candidate-row">
      <span class="cand-rank">${String(index + 1).padStart(2, '0')}</span>
      <span class="cand-name" title="${escapeHtml(candidate.labelEn)}">${escapeHtml(candidate.labelZh)}<small>${escapeHtml(candidate.labelEn)}</small></span>
      <code class="cand-id">${escapeHtml(candidate.hpoId)}</code>
      <span class="cand-bar" aria-hidden="true"><i style="width:${percent}%"></i></span>
      <span class="cand-score">${percent}%</span>
    </div>`;
  }).join('');

  const evidence = renderEvidence(entity);
  const glossHtml = entity.gloss
    ? `<p class="gloss">${escapeHtml(entity.gloss)}</p>`
    : '<p class="term-gloss-note">暂无中文释义。</p>';
  const defHtml = entity.definitionEn
    ? `<p class="def-en"><strong>HPO</strong>${escapeHtml(entity.definitionEn)}</p>`
    : '';
  return `<article class="entity-card${isOpen ? ' is-open' : ''}" id="entity-${escapeHtml(entity.id)}"
      data-entity-id="${escapeHtml(entity.id)}" data-assertion="${escapeHtml(entity.assertion)}">
    <button class="entity-main" type="button" aria-expanded="${isOpen}" aria-controls="detail-${escapeHtml(entity.id)}" data-toggle-entity="${escapeHtml(entity.id)}">
      <span class="entity-source">
        <span class="entity-source-top">
          <span class="entity-text">${escapeHtml(entity.text)}</span>
          <span class="status-badge">${escapeHtml(statusBadgeText(entity))}</span>
        </span>
        <span class="entity-sub"><span>${escapeHtml(entity.category)}</span>${rowTriggerHtml(entity)}</span>
      </span>
      <span class="entity-map" title="${escapeHtml(`${entity.labelZh} / ${entity.labelEn}`)}">
        <span class="mapped-zh">${escapeHtml(entity.labelZh)}</span>
        <span class="mapped-sub"><code class="hpo-code">${escapeHtml(entity.hpoId)}</code><span class="mapped-en">${escapeHtml(entity.labelEn)}</span></span>
      </span>
      <span class="entity-confidence" title="归一化置信度 ${confidence}">
        <span class="confidence-value">${confidence}</span>
        <span class="confidence-track" aria-hidden="true"><span class="confidence-fill" style="width:${width}%"></span></span>
        <span class="confidence-label">归一置信</span>
      </span>
      <svg class="entity-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
    </button>
    <div class="entity-detail" id="detail-${escapeHtml(entity.id)}"${isOpen ? '' : ' hidden'}>
      <div class="detail-grid">
        <div class="detail-card">
          <p class="detail-label">术语释义</p>
          ${glossHtml}
          ${defHtml}
        </div>
        <div class="detail-card">
          <p class="detail-label">证据与语境</p>
          <blockquote class="evidence-quote">${evidence}</blockquote>
          <div class="fact-list">
            <div class="fact-row"><span class="fact-key">语境判定</span><span class="fact-val">${triggerLine(entity)}</span></div>
            <div class="fact-row"><span class="fact-key">匹配路径</span><span class="fact-val">${escapeHtml(entity.text)} → ${escapeHtml(entity.matchLabel || entity.matchType)} → ${escapeHtml(entity.hpoId)}</span></div>
            <div class="fact-row"><span class="fact-key">所属系统</span><span class="fact-val">${escapeHtml(entity.category)}${entity.parents?.length ? ` · 上级：${escapeHtml(entity.parents.map((parent) => parent.labelZh).join(' / '))}` : ''}</span></div>
          </div>
        </div>
      </div>
      <div class="detail-bottom">
        <div class="candidates">
          <p class="detail-label">归一化候选</p>
          <div class="candidate-list">${candidateHtml}</div>
        </div>
        <div class="detail-actions">
          <button class="text-link-btn" type="button" data-open-ontology="${escapeHtml(entity.hpoId)}">在本体中查看 ${ICON.arrow}</button>
        </div>
      </div>
    </div>
  </article>`;
}

function renderEvidence(entity) {
  const evidence = entity.evidence || {
    start: entity.start,
    end: entity.end,
    text: entity.text,
  };
  const localStart = Math.max(0, entity.start - evidence.start);
  const localEnd = Math.max(localStart, entity.end - evidence.start);
  return `${escapeHtml(evidence.text.slice(0, localStart))}<mark class="pheno-mark" data-assertion="${escapeHtml(entity.assertion)}">${escapeHtml(evidence.text.slice(localStart, localEnd))}</mark>${escapeHtml(evidence.text.slice(localEnd))}`;
}

function syncActiveMarks() {
  for (const mark of $$('#resultBody .pheno-mark[data-mark-entity]')) {
    mark.classList.toggle('is-active', mark.dataset.markEntity === state.activeMarkId);
  }
}

function setEntityFilter(filter) {
  if (!state.result) return;
  state.entityFilter = filter;
  if (state.resultTab !== 'entities') state.resultTab = 'entities';
  state.activeMarkId = null;
  renderSummary();
  renderResultTabs();
  renderResultBody();
}

function toggleEntityCard(entityId) {
  const card = document.getElementById(`entity-${entityId}`);
  if (!card) return;
  const willOpen = !state.openEntities.has(entityId);
  if (willOpen) {
    state.openEntities.add(entityId);
    state.activeMarkId = entityId;
  } else {
    state.openEntities.delete(entityId);
    if (state.activeMarkId === entityId) state.activeMarkId = null;
  }
  card.classList.toggle('is-open', willOpen);
  const trigger = $('.entity-main', card);
  if (trigger) trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  const detail = document.getElementById(`detail-${entityId}`);
  if (detail) detail.hidden = !willOpen;
  syncActiveMarks();
}

function openEntityFromMark(entityId) {
  if (!state.result) return;
  const entity = state.result.entities.find((item) => item.id === entityId);
  if (!entity) return;
  if (state.entityFilter !== 'all' && state.entityFilter !== entity.assertion) {
    state.entityFilter = 'all';
  }
  if (state.resultTab !== 'entities') state.resultTab = 'entities';
  state.openEntities.add(entityId);
  state.activeMarkId = entityId;
  renderSummary();
  renderResultTabs();
  renderResultBody();
  window.setTimeout(() => {
    const card = document.getElementById(`entity-${entityId}`);
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, 30);
}

/* --------------------------------------------------------------------------
   Export / menu
   -------------------------------------------------------------------------- */

function closeExportMenu() {
  if (!dom.exportMenu) return;
  dom.exportMenu.hidden = true;
  dom.exportBtn?.setAttribute('aria-expanded', 'false');
}

function toggleExportMenu() {
  if (dom.exportBtn.disabled) return;
  const willOpen = dom.exportMenu.hidden;
  dom.exportMenu.hidden = !willOpen;
  dom.exportBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
}

async function handleCopy() {
  if (!state.result) return;
  const ok = await copyText(resultJson());
  showToast(ok ? '已复制完整 JSON 结果。' : '复制失败，请手动选择 JSON 内容复制。', ok ? 'success' : 'error');
}

function handleExport(format) {
  if (!state.result) return;
  const stamp = exportTimestamp();
  if (format === 'csv') {
    downloadFile(`phenolens-result-${stamp}.csv`, resultCsv(), 'text/csv;charset=utf-8');
    showToast('已导出 CSV 表格。');
  } else {
    downloadFile(`phenolens-result-${stamp}.json`, resultJson(), 'application/json;charset=utf-8');
    showToast('已导出 JSON 数据。');
  }
  closeExportMenu();
}

/* --------------------------------------------------------------------------
   Ontology explorer
   -------------------------------------------------------------------------- */

function ontoResultCountText(text) {
  if (dom.ontologyResultCount) dom.ontologyResultCount.textContent = text || '';
}

function renderOntologyLanding() {
  if (!dom.ontologyResults) return;
  if (ontologyDebounce) {
    window.clearTimeout(ontologyDebounce);
    ontologyDebounce = null;
  }
  state.ontology.query = '';
  state.ontology.results = [];
  state.ontology.selectedId = null;
  state.ontology.hasSearched = false;
  state.ontology.loading = false;
  state.ontology.error = null;
  state.ontology.requestSeq++;
  state.ontology.controller?.abort();
  dom.ontologySearchInput.value = '';
  dom.ontologySearchClear.hidden = true;
  ontoResultCountText('');
  dom.ontologyResults.innerHTML = `
    <div class="onto-landing-intro">
      <strong>从一个关键词开始</strong>
      <p>支持标准名、英文同义词、临床别名、少量错字与 HPO 编号；输入后会实时检索并给出候选排序。</p>
    </div>
    <div class="onto-quick-list">
      ${QUICK_TERMS.map((term) => `<button class="onto-quick" type="button" data-quick-search="${escapeHtml(term.query)}">
        <span class="onto-quick-main"><strong>${escapeHtml(term.label)}</strong><small>${escapeHtml(term.id)} · ${escapeHtml(term.en)}</small></span>
        ${ICON.chevron}
      </button>`).join('')}
    </div>`;
  renderOntologyOverview();
}

function renderOntologyOverview() {
  if (!dom.ontologyDetail || !state.meta) return;
  const counts = state.meta.counts || {};
  const meta = state.meta.meta || {};
  const categories = Object.entries(meta.categoryCounts || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 7);
  const maxCount = Math.max(1, ...categories.map(([, count]) => count));
  dom.ontologyDetail.innerHTML = `
    <div class="onto-overview">
      <p class="panel-kicker">HPO OVERVIEW <span>/</span> 本体速览</p>
      <h2>人类表型本体，轻量地装进浏览器。</h2>
      <p>保留了「表型异常」根节点下的全部活跃表型：从 ${formatNumber(18049)} 条 HPO 活跃术语中筛选出 ${formatNumber(counts.hpoTerms)} 条，其中 ${formatNumber(counts.zhTerms)} 条带有官方中文标签。</p>
      <div class="overview-stats">
        <div class="ov-stat"><strong>${formatNumber(counts.hpoTerms)}</strong><span>表型条目 · Phenotypic abnormality</span></div>
        <div class="ov-stat"><strong>${formatNumber(counts.zhTerms)}</strong><span>含官方中文标签</span></div>
        <div class="ov-stat"><strong>${formatNumber(counts.coreTerms)}</strong><span>人工校订的抽取核心词条</span></div>
      </div>
      <div class="overview-subhead"><span>主要系统分布</span><small>按顶级分支归类 · 前 ${categories.length} 类</small></div>
      <div class="cat-bars">
        ${categories.map(([name, count]) => {
          const width = Math.max(3, Math.round((count / maxCount) * 100));
          return `<div class="cat-bar-row">
            <span class="cat-bar-label" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
            <span class="cat-bar-track"><span class="cat-bar-fill" style="width:${width}%"></span></span>
            <span class="cat-bar-num">${formatNumber(count)}</span>
          </div>`;
        }).join('')}
      </div>
      <p class="overview-note">数据版本：HPO ${escapeHtml(meta.hpoRelease || '2023-10-09')}（英文名称、定义与上下级关系）+ hpo-translations 官方中文标签。分类按顶级分支顺序归入首个类别，仅用于浏览。</p>
    </div>`;
}

function skeletonMarkup(rows = 6) {
  return Array.from({ length: rows }, () =>
    '<div class="skeleton-row" aria-hidden="true"><span class="sk"></span><div><span class="sk" style="display:block;width:62%;margin-bottom:7px"></span><span class="sk" style="display:block;width:42%"></span></div><span class="sk"></span></div>',
  ).join('');
}

function renderOntologyLoading(query) {
  if (dom.ontologyResults) dom.ontologyResults.innerHTML = `<div class="onto-loading">正在检索“${escapeHtml(query)}”…</div>${skeletonMarkup(6)}`;
  ontoResultCountText('检索中…');
  if (dom.ontologyDetail) {
    dom.ontologyDetail.innerHTML = `
      <div class="onto-detail-placeholder">
        <p class="panel-kicker">TERM DETAIL <span>/</span> 术语详情</p>
        <h2>正在比对术语…</h2>
        <p>先查词典别名，再扫描全量中文与英文标准名，按匹配度排序。拼写近似会保留在候选中，不会静默改写为唯一答案。</p>
      </div>
      ${skeletonMarkup(4)}`;
  }
}

async function runOntologySearch(rawQuery) {
  if (!state.backend) {
    showToast('本体索引正在载入，请稍候再试。', 'error');
    return;
  }
  const query = String(rawQuery ?? '').trim().slice(0, state.meta?.limits?.maxSearchLength || 120);
  state.ontology.query = query;
  dom.ontologySearchInput.value = query;
  dom.ontologySearchClear.hidden = !query;
  if (!query) {
    renderOntologyLanding();
    return;
  }
  if (ontologyDebounce) {
    window.clearTimeout(ontologyDebounce);
    ontologyDebounce = null;
  }
  state.ontology.controller?.abort();
  const controller = new AbortController();
  state.ontology.controller = controller;
  const seq = ++state.ontology.requestSeq;
  state.ontology.loading = true;
  state.ontology.error = null;
  renderOntologyLoading(query);
  try {
    const data = state.backend.mode === 'static'
      ? await state.backend.search(query, 12)
      : await state.backend.search(query, 12, controller.signal);
    if (seq !== state.ontology.requestSeq) return;
    state.ontology.loading = false;
    state.ontology.hasSearched = true;
    state.ontology.results = data.results || [];
    state.ontology.elapsedMs = data.elapsedMs || 0;
    state.ontology.selectedId = state.ontology.results[0]?.id || null;
    renderOntologyResults();
    renderOntologyDetail();
  } catch (error) {
    if (error?.name === 'AbortError') return;
    if (seq !== state.ontology.requestSeq) return;
    state.ontology.loading = false;
    state.ontology.error = error.message || '检索失败';
    state.ontology.hasSearched = true;
    state.ontology.results = [];
    state.ontology.selectedId = null;
    ontoResultCountText('检索失败');
    dom.ontologyResults.innerHTML = `<div class="onto-empty"><div class="onto-empty-icon">${ICON.alert}</div><h3>检索没有完成</h3><p>${escapeHtml(state.ontology.error)}</p></div>`;
    const detailHelp = state.backend?.mode === 'static'
      ? '请刷新页面后重试。'
      : '请确认 npm start 仍在运行，然后重新输入检索词。';
    dom.ontologyDetail.innerHTML = `<div class="onto-empty"><div class="onto-empty-icon">${ICON.alert}</div><h3>暂时无法完成检索</h3><p>${detailHelp}</p></div>`;
    showToast(state.ontology.error, 'error');
  }
}

function renderOntologyResults() {
  const { results, selectedId, elapsedMs, query } = state.ontology;
  if (!results.length) {
    ontoResultCountText('0 条候选');
    dom.ontologyResults.innerHTML = `<div class="onto-empty">
      <div class="onto-empty-icon">${ICON.search}</div>
      <h3>没有找到匹配的 HPO 术语</h3>
      <p>试试更短的关键词、标准英文名，或直接输入 HPO 编号（如 HP:0002094）。本检索不调用外部大模型。</p>
    </div>`;
    return;
  }
  ontoResultCountText(`${results.length} 条候选 · ${Number(elapsedMs).toFixed(1)} ms`);
  dom.ontologyResults.innerHTML = results.map((result, index) => {
    const percent = Math.round(Math.max(0, Math.min(1, Number(result.score) || 0)) * 100);
    const active = result.id === selectedId;
    return `<button class="onto-result${active ? ' is-active' : ''}" type="button" data-ontology-id="${escapeHtml(result.id)}" title="${escapeHtml(result.labelEn)}" aria-pressed="${active}">
      <span class="onto-rank">${String(index + 1).padStart(2, '0')}</span>
      <span class="onto-res-main">
        <span class="onto-res-zh">${escapeHtml(result.zh)}${result.core ? '<span class="core-tag">core</span>' : ''}</span>
        <span class="onto-res-en">${escapeHtml(result.labelEn)}</span>
        <span class="onto-res-why">${escapeHtml(result.matchLabel || '匹配')} · ${escapeHtml(result.category || '其他')}</span>
      </span>
      <span class="onto-res-meta">
        <span class="onto-res-id">${escapeHtml(result.id)}</span>
        <span class="onto-score"><span class="mini-bar" aria-hidden="true"><i style="width:${percent}%"></i></span>${percent}%</span>
      </span>
    </button>`;
  }).join('');
  // 让查询词保留在 input 中（例如点击结果时不会丢失）。
  if (dom.ontologySearchInput.value !== query) dom.ontologySearchInput.value = query;
}

function renderOntologyDetail() {
  const { results, selectedId, query, hasSearched } = state.ontology;
  if (!hasSearched && !results.length) {
    renderOntologyOverview();
    return;
  }
  const term = results.find((item) => item.id === selectedId) || null;
  if (!term) {
    dom.ontologyDetail.innerHTML = `<div class="onto-empty">
      <div class="onto-empty-icon">${ICON.search}</div>
      <h3>没有可以展示的术语</h3>
      <p>没有找到与“${escapeHtml(query)}”相近的条目。可以尝试减少限定词、使用常见英文名，或前往「抽取工作台」查看核心临床词条。</p>
    </div>`;
    return;
  }
  const percent = Math.round(Math.max(0, Math.min(1, Number(term.score) || 0)) * 100);
  const synonyms = term.synonyms || [];
  const parents = term.parents || [];
  dom.ontologyDetail.innerHTML = `
    <div class="term-head">
      <div class="term-heading">
        <p class="panel-kicker">TERM DETAIL <span>/</span> 术语详情</p>
        <h2>${escapeHtml(term.zh)}</h2>
        <p class="term-en" lang="en">${escapeHtml(term.labelEn)}</p>
        <div class="term-badges">
          <span class="pill pill-soft">${escapeHtml(term.category || '其他')}</span>
          ${term.core ? '<span class="pill pill-accent">核心抽取词条</span>' : '<span class="pill pill-soft">本体检索条目</span>'}
          ${term.officialZh && term.officialZh !== term.zh ? `<span class="pill pill-soft">官方中文名：${escapeHtml(term.officialZh)}</span>` : ''}
          <button class="pill-id" type="button" data-copy-term="${escapeHtml(term.id)}" title="点击复制 HPO 编号">${escapeHtml(term.id)} · 复制</button>
        </div>
      </div>
      <div class="term-score-card" title="检索匹配度">
        <div class="score-dial" style="--score:${percent}"><span>${percent}%</span></div>
        <div class="term-score-copy"><strong>检索匹配度</strong><span>${escapeHtml(term.matchLabel || '匹配')}</span></div>
      </div>
    </div>
    <div class="term-meta">
      <span>查询：${escapeHtml(query)}</span><i></i><span>HPO 编号：${escapeHtml(term.id)}</span><i></i><span>${term.core ? '已纳入抽取词典' : '仅用于浏览与归一化'}</span>
    </div>
    ${term.gloss ? `<p class="term-gloss">${escapeHtml(term.gloss)}</p>` : '<p class="term-gloss-note">该条目暂无人工校订的中文释义，以下展示 HPO 官方英文定义。</p>'}
    <p class="term-def"><strong>HPO DEFINITION</strong>${term.definitionEn ? escapeHtml(term.definitionEn) : '<span class="term-def-empty">该术语在当前 OBO 版本中没有定义文本。</span>'}</p>
    <div class="term-section-grid">
      <div>
        <p class="detail-label">英文同义词${synonyms.length ? ` · ${synonyms.length}` : ''}</p>
        <div class="chip-group">${synonyms.length ? synonyms.map((syn) => `<span class="chip" lang="en">${escapeHtml(syn)}</span>`).join('') : '<span class="chip-empty">暂无同义词</span>'}</div>
      </div>
      <div>
        <p class="detail-label">上级术语</p>
        <div class="chip-group">${parents.length ? parents.map((parent) => `<span class="parent-chip" title="${escapeHtml(parent.hpoId)}">${escapeHtml(parent.labelZh)} <small lang="en">${escapeHtml(parent.parentEn || parent.labelEn || '')}</small></span>`).join('') : '<span class="chip-empty">根节点或暂无上级</span>'}</div>
      </div>
    </div>
    <p class="term-footnote">分数反映检索词与术语表层形式的匹配程度，不代表临床概率。核心词条的中文释义为编辑性转述；HPO 英文定义与中文标签以官方发布为准。</p>`;
}

function selectOntologyResult(id) {
  if (!state.ontology.results.some((item) => item.id === id)) return;
  state.ontology.selectedId = id;
  renderOntologyResults();
  renderOntologyDetail();
}

function openOntologyWithQuery(query) {
  switchView('ontology', { keepOntology: true });
  dom.ontologySearchInput.value = query;
  dom.ontologySearchClear.hidden = false;
  runOntologySearch(query);
}

/* --------------------------------------------------------------------------
   File upload
   -------------------------------------------------------------------------- */

async function handleFileUpload(file) {
  if (!file) return;
  const maxLength = state.meta?.limits?.maxTextLength || 20000;
  try {
    const text = await file.text();
    if (!text.trim()) {
      showToast('文件内容为空。', 'error');
      return;
    }
    if (text.length > maxLength) {
      showToast(`文件超过 ${formatNumber(maxLength)} 字符上限，未载入。`, 'error');
      return;
    }
    dom.textarea.value = text.replace(/\r\n/g, '\n');
    updateCharCount();
    syncSampleChips();
    showToast(`已载入 ${file.name}。`);
    runAnalyze();
  } catch {
    showToast('无法读取该文件，请确认它是 UTF-8 编码的纯文本。', 'error');
  }
}

/* --------------------------------------------------------------------------
   Event wiring
   -------------------------------------------------------------------------- */

function bindEvents() {
  // View navigation.
  for (const button of $$('[data-view]')) {
    button.addEventListener('click', () => switchView(button.dataset.view));
  }

  // Workbench input actions.
  for (const chip of $$('.sample-chip')) {
    chip.addEventListener('click', () => selectSample(chip.dataset.sample));
  }
  dom.textarea.addEventListener('input', () => {
    updateCharCount();
    syncSampleChips();
  });
  dom.textarea.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      runAnalyze();
    }
  });
  dom.analyzeBtn.addEventListener('click', () => runAnalyze());
  dom.clearBtn.addEventListener('click', () => {
    state.analyzeSeq++;
    setAnalyzeLoading(false);
    state.currentSampleId = null;
    dom.textarea.value = '';
    updateCharCount();
    syncSampleChips();
    clearResult();
    dom.textarea.focus();
  });
  dom.resetBtn.addEventListener('click', () => {
    const sample = state.samples.find((item) => item.id === state.currentSampleId) || state.samples[0];
    if (sample) {
      state.currentSampleId = sample.id;
      setTextarea(sample.text);
      runAnalyze();
    }
  });
  dom.uploadBtn.addEventListener('click', () => dom.fileInput.click());
  dom.fileInput.addEventListener('change', () => {
    const [file] = dom.fileInput.files || [];
    handleFileUpload(file).finally(() => {
      dom.fileInput.value = '';
    });
  });

  // History.
  dom.recentList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-history-id]');
    if (button) restoreHistoryItem(button.dataset.historyId);
  });
  dom.clearHistoryBtn.addEventListener('click', () => {
    state.history = [];
    try {
      window.localStorage.removeItem(HISTORY_KEY);
    } catch {
      // ignore
    }
    renderHistory();
    showToast('最近解析记录已清空。');
  });

  // Result controls.
  dom.summaryGrid.addEventListener('click', (event) => {
    const metric = event.target.closest('[data-metric]');
    if (!metric || !state.result) return;
    const key = metric.dataset.metric;
    setEntityFilter(state.entityFilter === key ? 'all' : key);
  });
  dom.copyBtn.addEventListener('click', handleCopy);
  dom.exportBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    toggleExportMenu();
  });
  dom.exportMenu.addEventListener('click', (event) => {
    const item = event.target.closest('[data-export]');
    if (!item) return;
    event.stopPropagation();
    handleExport(item.dataset.export);
  });
  for (const tab of $$('[data-result-tab]')) {
    tab.addEventListener('click', () => {
      if (state.resultTab === tab.dataset.resultTab) return;
      state.resultTab = tab.dataset.resultTab;
      renderResultTabs();
      renderResultBody();
    });
  }
  dom.resultBody.addEventListener('click', (event) => {
    const mark = event.target.closest('[data-mark-entity]');
    if (mark) {
      openEntityFromMark(mark.dataset.markEntity);
      return;
    }
    const toggle = event.target.closest('[data-toggle-entity]');
    if (toggle) {
      toggleEntityCard(toggle.dataset.toggleEntity);
      return;
    }
    const filter = event.target.closest('[data-filter]');
    if (filter) {
      setEntityFilter(filter.dataset.filter);
      return;
    }
    const onto = event.target.closest('[data-open-ontology]');
    if (onto) {
      openOntologyWithQuery(onto.dataset.openOntology);
    }
  });
  dom.resultBody.addEventListener('keydown', (event) => {
    const mark = event.target.closest('[data-mark-entity]');
    if (mark && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      openEntityFromMark(mark.dataset.markEntity);
    }
  });

  // Ontology search.
  dom.ontologySearchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    runOntologySearch(dom.ontologySearchInput.value);
  });
  dom.ontologySearchInput.addEventListener('input', () => {
    const value = dom.ontologySearchInput.value;
    dom.ontologySearchClear.hidden = !value;
    if (ontologyDebounce) window.clearTimeout(ontologyDebounce);
    if (!value.trim()) {
      renderOntologyLanding();
      return;
    }
    ontologyDebounce = window.setTimeout(() => runOntologySearch(value), 280);
  });
  dom.ontologySearchClear.addEventListener('click', () => {
    renderOntologyLanding();
    dom.ontologySearchInput.focus();
  });
  for (const chip of $$('[data-quick-search]')) {
    chip.addEventListener('click', () => {
      dom.ontologySearchInput.value = chip.dataset.quickSearch;
      dom.ontologySearchClear.hidden = false;
      runOntologySearch(chip.dataset.quickSearch);
    });
  }
  dom.ontologyResults.addEventListener('click', (event) => {
    const result = event.target.closest('[data-ontology-id]');
    if (result) {
      selectOntologyResult(result.dataset.ontologyId);
      return;
    }
    const quick = event.target.closest('[data-quick-search]');
    if (quick) {
      dom.ontologySearchInput.value = quick.dataset.quickSearch;
      dom.ontologySearchClear.hidden = false;
      runOntologySearch(quick.dataset.quickSearch);
    }
  });
  dom.ontologyDetail.addEventListener('click', async (event) => {
    const copy = event.target.closest('[data-copy-term]');
    if (!copy) return;
    const ok = await copyText(copy.dataset.copyTerm);
    showToast(ok ? `已复制 ${copy.dataset.copyTerm}。` : '复制失败，请手动选择编号复制。', ok ? 'success' : 'error');
  });

  // Menus / shortcuts.
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.menu-wrap')) closeExportMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeExportMenu();
      return;
    }
    if (event.key === '/' && state.view === 'ontology') {
      const target = event.target;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
      event.preventDefault();
      dom.ontologySearchInput.focus();
      dom.ontologySearchInput.select();
    }
  });
}

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */

function cacheDom() {
  dom.currentCrumb = $('#currentCrumb');
  dom.toastStack = $('#toastStack');
  dom.textarea = $('#clinicalText');
  dom.charCount = $('#charCount');
  dom.analyzeBtn = $('#analyzeBtn');
  dom.analyzeBtnLabel = $('#analyzeBtnLabel');
  dom.analyzeSpinner = $('#analyzeSpinner');
  dom.resetBtn = $('#resetBtn');
  dom.clearBtn = $('#clearBtn');
  dom.uploadBtn = $('#uploadBtn');
  dom.fileInput = $('#fileInput');
  dom.summaryGrid = $('#summaryGrid');
  dom.resultPanel = $('#resultPanel');
  dom.resultBody = $('#resultBody');
  dom.resultCount = $('#resultCount');
  dom.resultStamp = $('#resultStamp');
  dom.copyBtn = $('#copyBtn');
  dom.exportBtn = $('#exportBtn');
  dom.exportMenu = $('#exportMenu');
  dom.recentList = $('#recentList');
  dom.clearHistoryBtn = $('#clearHistoryBtn');
  dom.ontologySearchForm = $('#ontologySearchForm');
  dom.ontologySearchInput = $('#ontologySearchInput');
  dom.ontologySearchClear = $('#ontologySearchClear');
  dom.ontologyResults = $('#ontologyResults');
  dom.ontologyDetail = $('#ontologyDetail');
  dom.ontologyResultCount = $('#ontologyResultCount');
}

async function init() {
  cacheDom();
  state.history = loadHistory();
  renderHistory();
  renderSummary();
  renderResultTabs();
  bindEvents();
  try {
    state.backend = await createBackend();
    applyRuntimeCopy(state.backend.mode);
    const data = await state.backend.getMeta();
    state.meta = data;
    state.samples = data.samples || [];
    const counts = data.counts || {};
    if ($('#heroZhCount')) $('#heroZhCount').textContent = formatNumber(counts.zhTerms);
    if ($('#heroCoreCount')) $('#heroCoreCount').textContent = formatNumber(counts.coreTerms);
    if ($('#ontoTermCount')) $('#ontoTermCount').textContent = formatNumber(counts.hpoTerms);
    if ($('#ontoZhCount')) $('#ontoZhCount').textContent = formatNumber(counts.zhTerms);
    dom.ontologySearchInput.maxLength = data.limits?.maxSearchLength || 120;
    dom.textarea.maxLength = data.limits?.maxTextLength || 20000;
    renderOntologyLanding();
    if (state.samples.length) {
      selectSample(state.samples[0].id, { analyze: false });
      await runAnalyze({ initial: true });
    }
  } catch (error) {
    const isStatic = window.__PHENOLENS_STATIC__ === true;
    const message = error.message || (isStatic ? '无法载入本体数据。' : '无法载入本地服务。');
    showToast(message, 'error');
    dom.copyBtn.disabled = true;
    dom.exportBtn.disabled = true;
    dom.resultStamp.querySelector('span').textContent = isStatic ? '本体数据载入失败' : '本地服务不可用';
    dom.resultBody.innerHTML = `<div class="result-error">${ICON.alert}<div>${escapeHtml(message)}</div></div>
      <div class="result-placeholder is-static">
        <h3>${isStatic ? '本体数据未能载入' : '请从本地服务打开此页面'}</h3>
        <p>${isStatic
          ? '请检查网络连接后刷新重试。公网静态版全部在浏览器内运行，不需要本地服务。'
          : '在项目目录运行 <code>npm start</code>，然后访问终端里显示的地址（默认 http://127.0.0.1:5180）。'}</p>
      </div>`;
    dom.ontologyResults.innerHTML = `<div class="onto-empty"><div class="onto-empty-icon">${ICON.alert}</div><h3>本体索引尚未载入</h3><p>${isStatic ? '检查网络后刷新页面重试。' : '启动服务后刷新页面即可加载本体与搜索。'}</p></div>`;
    dom.ontologyDetail.innerHTML = `<div class="onto-empty"><div class="onto-empty-icon">${ICON.alert}</div><h3>本体数据等待载入</h3><p>${isStatic ? '刷新页面后重试。' : '运行 <code>npm start</code> 后刷新页面。'}</p></div>`;
  }
}

init();
