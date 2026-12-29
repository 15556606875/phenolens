#!/usr/bin/env node
/**
 * 生成可部署到任意静态托管（GitHub Pages / Cloudflare Pages / Netlify 等）的 dist/。
 * 公网版把同一套 PhenoEngine 与 17k 条 HPO 本体打包到浏览器内运行，不需要 Node 服务。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const PUBLIC = path.join(ROOT, 'public');
const SRC = path.join(ROOT, 'src');
const DATA = path.join(ROOT, 'data');

function copy(relativeSource, relativeTarget = relativeSource, base = ROOT) {
  const source = path.join(base, relativeSource);
  const target = path.join(DIST, relativeTarget);
  if (!fs.existsSync(source)) throw new Error(`缺少构建输入：${path.relative(ROOT, source)}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

function main() {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });

  for (const file of ['styles.css', 'app.js', 'favicon.svg']) copy(file, file, PUBLIC);

  let html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const moduleTag = '  <script type="module" src="./app.js"></script>';
  if (!html.includes(moduleTag)) throw new Error('public/index.html 缺少预期的模块入口标签');
  if (html.includes('./config.js')) throw new Error('public/index.html 已经包含 config.js，请检查是否误构建');
  html = html.replace(moduleTag, '  <script src="./config.js"></script>\n  <script type="module" src="./app.js"></script>');
  fs.writeFileSync(path.join(DIST, 'index.html'), html, 'utf8');

  // config.js 必须是非模块脚本，先于 app.js 执行；不使用内联脚本，方便维护严格 CSP。
  fs.writeFileSync(
    path.join(DIST, 'config.js'),
    [
      '/* PhenoLens static build — engine runs fully inside the browser. */',
      'window.__PHENOLENS_STATIC__ = true;',
      '',
    ].join('\n'),
    'utf8',
  );
  fs.writeFileSync(path.join(DIST, '.nojekyll'), '', 'utf8');

  // 输出为 .js，避免部分静态文件服务器把 .mjs 识别成 text/plain 而拒绝模块脚本。
  copy('engine.mjs', 'engine.js', SRC);
  copy('samples.mjs', 'samples.js', SRC);
  copy('ontology.json', 'data/ontology.json', DATA);
  copy('core-terms.json', 'data/core-terms.json', DATA);

  // 防止源站 index 仍引用绝对根路径导致 GitHub Pages 子路径 404。
  if (/<(?:script|link)[^>]+(?:src|href)="\/(?!\/)/.test(html)) {
    throw new Error('静态 index.html 中仍有以 / 开头的绝对资源路径');
  }

  const files = [];
  function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) walk(full);
      else files.push({ path: path.relative(DIST, full).replace(/\\/g, '/'), bytes: stat.size });
    }
  }
  walk(DIST);
  files.sort((a, b) => a.path.localeCompare(b.path));
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  console.log(`已生成静态站点：${DIST}`);
  for (const file of files) console.log(`  ${String(file.bytes).padStart(9)}  ${file.path}`);
  console.log(`共 ${files.length} 个文件，${(total / 1024 / 1024).toFixed(2)} MB（未压缩）`);
  console.log('可直接将该目录部署到 GitHub Pages / Cloudflare Pages / Netlify / 任意静态文件托管。');
}

main();
