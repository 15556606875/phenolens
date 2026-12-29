#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSERTION_LABELS, MAX_SEARCH_LENGTH, MAX_TEXT_LENGTH } from './src/engine.mjs';
import { ROOT_DIR, createRuntime } from './src/runtime.mjs';

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const JSON_LIMIT_BYTES = 96 * 1024;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function securityHeaders(extra = {}) {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'",
    ...extra,
  };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, securityHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  }));
  res.end(body);
}

function sendError(res, status, code, message) {
  sendJson(res, status, { error: { code, message } });
}

function readJsonBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > limitBytes) {
        fail(new HttpError(413, 'PAYLOAD_TOO_LARGE', '请求内容过大，请缩短输入后重试。'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (!chunks.length) {
        reject(new HttpError(400, 'EMPTY_BODY', '请求体不能为空。'));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'INVALID_JSON', '请求体不是合法的 JSON。'));
      }
    });
    req.on('error', (error) => fail(error));
    req.on('aborted', () => fail(new HttpError(400, 'REQUEST_ABORTED', '请求已中断。')));
  });
}

function safePublicPath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  if (!relative || relative.includes('\0')) return null;
  const resolved = path.resolve(PUBLIC_DIR, relative);
  const base = path.resolve(PUBLIC_DIR);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, securityHeaders({ Allow: 'GET, HEAD' }));
    res.end('Method Not Allowed');
    return;
  }
  const filePath = safePublicPath(pathname);
  if (!filePath) {
    res.writeHead(400, securityHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
    res.end('Bad Request');
    return;
  }
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    stat = null;
  }
  if (!stat || !stat.isFile()) {
    res.writeHead(404, securityHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
    res.end('404 · 页面不存在');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const headers = securityHeaders({
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache',
  });
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath).on('error', () => {
    if (!res.headersSent) res.writeHead(500, securityHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
    res.end();
  }).pipe(res);
}

export function createApp(runtime = createRuntime()) {
  const { engine, ontology, samples } = runtime;

  return http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      sendError(res, 400, 'BAD_URL', '请求地址无效。');
      return;
    }
    const pathname = url.pathname;

    if (!pathname.startsWith('/api/')) {
      serveStatic(req, res, pathname);
      return;
    }

    try {
      if (req.method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          status: 'ok',
          engine: 'PhenoLens Lite',
          version: '1.0.0',
          counts: engine.stats,
          hpoRelease: ontology.meta?.hpoRelease || '2023-10-09',
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/meta') {
        sendJson(res, 200, {
          meta: ontology.meta,
          counts: engine.stats,
          samples,
          assertionLabels: ASSERTION_LABELS,
          limits: { maxTextLength: MAX_TEXT_LENGTH, maxSearchLength: MAX_SEARCH_LENGTH },
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/analyze') {
        if (!(req.headers['content-type'] || '').toLowerCase().includes('application/json')) {
          throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', '请使用 application/json 提交文本。');
        }
        const body = await readJsonBody(req, JSON_LIMIT_BYTES);
        if (typeof body?.text !== 'string') {
          throw new HttpError(400, 'TEXT_REQUIRED', '请提交包含 text 字段的 JSON。');
        }
        const text = body.text;
        if (!text.trim()) throw new HttpError(400, 'EMPTY_TEXT', '请输入需要分析的医疗文本。');
        if (text.length > MAX_TEXT_LENGTH) {
          throw new HttpError(413, 'TEXT_TOO_LONG', `文本最多支持 ${MAX_TEXT_LENGTH} 个字符，请精简后重试。`);
        }
        const result = engine.analyze(text);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/search') {
        const q = url.searchParams.get('q') || '';
        const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('limit')) || 12));
        const result = engine.search(q, { limit });
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/api/ontology/')) {
        const id = pathname.slice('/api/ontology/'.length);
        const term = engine.getTermDetail(id);
        if (!term) {
          throw new HttpError(404, 'TERM_NOT_FOUND', '未找到对应的 HPO 术语。');
        }
        sendJson(res, 200, { term });
        return;
      }

      throw new HttpError(404, 'API_NOT_FOUND', '接口不存在。');
    } catch (error) {
      if (error instanceof HttpError) {
        sendError(res, error.status, error.code, error.message);
        return;
      }
      console.error('[PhenoLens] 请求处理失败：', error);
      if (!res.headersSent) sendError(res, 500, 'INTERNAL_ERROR', '服务暂时无法处理请求，请稍后重试。');
      else res.end();
    }
  });
}

export function startServer({ port = Number(process.env.PORT) || 5180, host = process.env.HOST || '127.0.0.1' } = {}) {
  const runtime = createRuntime();
  const server = createApp(runtime);
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`端口 ${port} 已被占用。可设置环境变量 PORT 后重试，例如：PORT=5181 npm start`);
    } else {
      console.error(error);
    }
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : port;
    console.log(`PhenoLens 已启动：http://${host}:${actualPort}`);
    console.log(`本体：${runtime.engine.stats.hpoTerms} 条 HPO 表型 · 抽取词表：${runtime.engine.stats.coreTerms} 条核心术语 · 零外部依赖`);
  });
  return { server, runtime };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) startServer();
