// Cloudflare R2 Admin-Only Memo Board & All-File Upload API (/api/admin-r2)
// - Zero external dependencies: pure Node.js built-in crypto AWS Signature Version 4 (SigV4)
// - Protected by server-side password (Vercel env: ADMIN_MEMO_PIN, 8자 이상 필수. 없으면 API가 잠깁니다)
// - Required Vercel Env Vars for Cloudflare R2:
//     R2_ACCOUNT_ID       : Cloudflare Account ID (32-char hex)
//     R2_ACCESS_KEY_ID    : R2 API Token Access Key ID
//     R2_SECRET_ACCESS_KEY: R2 API Token Secret Access Key
//     R2_BUCKET_NAME      : R2 Bucket Name (e.g. memotong-admin)
//   Optional:
//     R2_PUBLIC_BASE_URL  : Optional public r2.dev or custom domain (faster direct CDN delivery)
//     ADMIN_MEMO_PIN      : Admin access password (required, at least 8 characters)

const crypto = require('crypto');

const BOARD_OBJECT_KEY = 'admin-memos/board-v1.json';

function cleanEnv(val) {
  return String(val || '').trim().replace(/^["']+|["']+$/g, '').trim();
}

function getR2Config() {
  const accountId = cleanEnv(process.env.R2_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID);
  const accessKeyId = cleanEnv(process.env.R2_ACCESS_KEY_ID || process.env.CLOUDFLARE_R2_ACCESS_KEY_ID);
  const secretAccessKey = cleanEnv(process.env.R2_SECRET_ACCESS_KEY || process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY);
  const bucket = cleanEnv(process.env.R2_BUCKET_NAME || process.env.CLOUDFLARE_R2_BUCKET);
  const publicBaseUrl = cleanEnv(process.env.R2_PUBLIC_BASE_URL || process.env.CLOUDFLARE_R2_URL).replace(/\/$/, '');
  const missing = [];
  if (!accountId) missing.push('R2_ACCOUNT_ID');
  if (!accessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
  if (!bucket) missing.push('R2_BUCKET_NAME');
  return {
    ready: missing.length === 0,
    missing: missing,
    accountId: accountId,
    accessKeyId: accessKeyId,
    secretAccessKey: secretAccessKey,
    bucket: bucket,
    publicBaseUrl: publicBaseUrl,
    host: accountId ? (accountId + '.r2.cloudflarestorage.com') : ''
  };
}

function getQuery(req) {
  if (req.query && typeof req.query === 'object' && Object.keys(req.query).length) return req.query;
  try {
    const u = new URL(req.url || '/', 'http://localhost');
    const out = {};
    u.searchParams.forEach(function (v, k) { out[k] = v; });
    return out;
  } catch (e) {
    return {};
  }
}

const MIN_PIN_LENGTH = 8;
const MAX_FAILS = 5;
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const failLog = new Map(); // IP별 실패 기록 (서버 인스턴스 메모리)

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || String(req.headers['x-real-ip'] || (req.socket && req.socket.remoteAddress) || 'unknown');
}
function isLockedOut(ip) {
  const rec = failLog.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.first > FAIL_WINDOW_MS) { failLog.delete(ip); return false; }
  return rec.count >= MAX_FAILS;
}
function recordFail(ip) {
  const now = Date.now();
  const rec = failLog.get(ip);
  if (!rec || now - rec.first > FAIL_WINDOW_MS) failLog.set(ip, { first: now, count: 1 });
  else rec.count += 1;
  if (failLog.size > 5000) failLog.clear();
}

// 'ok' | 'bad' | 'not_set'
// 비밀번호는 X-Admin-Pin 헤더로만 받습니다 (주소에 넣으면 기록에 남기 때문)
function verifyPin(req) {
  const required = cleanEnv(process.env.ADMIN_MEMO_PIN);
  if (!required || required.length < MIN_PIN_LENGTH) return 'not_set';
  const provided = req.headers['x-admin-pin'] ? String(req.headers['x-admin-pin']).trim() : '';
  if (!provided) return 'bad';
  const a = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(required, 'utf8').digest();
  return crypto.timingSafeEqual(a, b) ? 'ok' : 'bad';
}

function allowedOrigin(origin) {
  const o = String(origin || '');
  if (o === 'https://memotong.vercel.app' || o === 'https://t98advisor1.github.io') return o;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(o)) return o;
  return '';
}

// 브라우저에서 바로 열면 스크립트가 실행될 수 있는 형식은 내려받기로만 제공합니다
const UNSAFE_INLINE_RE = /^(text\/html|application\/xhtml|image\/svg|text\/xml|application\/xml|text\/javascript|application\/javascript|application\/x-javascript)/i;

// ==================== AWS Signature Version 4 (Cloudflare R2) ====================
function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}
function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}
function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, function (c) {
    return '%' + c.charCodeAt(0).toString(16).toUpperCase();
  });
}
function canonicalPath(bucket, key) {
  const segs = [bucket].concat(String(key).split('/').filter(Boolean));
  return '/' + segs.map(encodeRfc3986).join('/');
}
function getSigningKey(secret, dateStamp) {
  const kDate = hmac('AWS4' + secret, dateStamp);
  const kRegion = hmac(kDate, 'auto');
  const kService = hmac(kRegion, 's3');
  return hmac(kService, 'aws4_request');
}
function formatAmzDate(d) {
  const iso = d.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

async function r2Fetch(cfg, method, key, bodyBuf, contentType) {
  const dt = formatAmzDate(new Date());
  const path = canonicalPath(cfg.bucket, key);
  const payload = bodyBuf ? (Buffer.isBuffer(bodyBuf) ? bodyBuf : Buffer.from(bodyBuf)) : Buffer.alloc(0);
  const payloadHash = sha256Hex(payload);

  const headers = {
    host: cfg.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': dt.amzDate
  };
  if (contentType) headers['content-type'] = contentType;

  const headerKeys = Object.keys(headers).sort();
  const canonicalHeaders = headerKeys.map(function (k) { return k + ':' + headers[k] + '\n'; }).join('');
  const signedHeaders = headerKeys.join(';');
  const canonicalReq = [method, path, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const scope = dt.dateStamp + '/auto/s3/aws4_request';
  const stringToSign = ['AWS4-HMAC-SHA256', dt.amzDate, scope, sha256Hex(canonicalReq)].join('\n');
  const sigKey = getSigningKey(cfg.secretAccessKey, dt.dateStamp);
  const signature = crypto.createHmac('sha256', sigKey).update(stringToSign).digest('hex');

  const fetchHeaders = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': dt.amzDate,
    Authorization: 'AWS4-HMAC-SHA256 Credential=' + cfg.accessKeyId + '/' + scope +
      ', SignedHeaders=' + signedHeaders + ', Signature=' + signature
  };
  if (contentType) fetchHeaders['Content-Type'] = contentType;

  const url = 'https://' + cfg.host + path;
  return fetch(url, {
    method: method,
    headers: fetchHeaders,
    body: (method === 'GET' || method === 'HEAD' || method === 'DELETE') ? undefined : payload
  });
}

function createPresignedPutUrl(cfg, key, expiresSec) {
  const dt = formatAmzDate(new Date());
  const path = canonicalPath(cfg.bucket, key);
  const scope = dt.dateStamp + '/auto/s3/aws4_request';
  const queryObj = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': cfg.accessKeyId + '/' + scope,
    'X-Amz-Date': dt.amzDate,
    'X-Amz-Expires': String(expiresSec || 600),
    'X-Amz-SignedHeaders': 'host'
  };
  const canonicalQuery = Object.keys(queryObj).sort().map(function (k) {
    return encodeRfc3986(k) + '=' + encodeRfc3986(queryObj[k]);
  }).join('&');

  const canonicalReq = ['PUT', path, canonicalQuery, 'host:' + cfg.host + '\n', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', dt.amzDate, scope, sha256Hex(canonicalReq)].join('\n');
  const sigKey = getSigningKey(cfg.secretAccessKey, dt.dateStamp);
  const signature = crypto.createHmac('sha256', sigKey).update(stringToSign).digest('hex');

  return 'https://' + cfg.host + path + '?' + canonicalQuery + '&X-Amz-Signature=' + signature;
}

function readRawBody(req) {
  return new Promise(function (resolve, reject) {
    if (Buffer.isBuffer(req.body)) return resolve(req.body);
    if (typeof req.body === 'string') return resolve(Buffer.from(req.body, 'utf8'));
    const chunks = [];
    req.on('data', function (c) { chunks.push(c); });
    req.on('end', function () { resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}

function safeFileName(name) {
  const base = String(name || 'file').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim();
  return (base || 'file').slice(0, 120);
}

function sendJson(res, status, data) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  return res.status(status).json(data);
}

module.exports = async function handler(req, res) {
  const origin = allowedOrigin(req.headers.origin);
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Pin, X-File-Name, X-File-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const query = getQuery(req);

  const ip = clientIp(req);
  if (isLockedOut(ip)) {
    res.setHeader('Retry-After', String(Math.ceil(FAIL_WINDOW_MS / 1000)));
    return sendJson(res, 429, { ok: false, error: 'TOO_MANY_ATTEMPTS', message: '비밀번호를 여러 번 틀려 10분 동안 잠겼습니다. 잠시 뒤 다시 시도해 주세요.' });
  }
  const pinResult = verifyPin(req);
  if (pinResult === 'not_set') {
    return sendJson(res, 503, { ok: false, error: 'PIN_NOT_SET', message: 'Vercel 환경변수 ADMIN_MEMO_PIN(8자 이상)이 설정되지 않아 관리자 보드가 잠겨 있습니다.' });
  }
  if (pinResult !== 'ok') {
    recordFail(ip);
    await new Promise(function (r) { setTimeout(r, 800); });
    return sendJson(res, 401, { ok: false, error: 'INVALID_PIN', message: '관리자 비밀번호가 올바르지 않습니다.' });
  }
  failLog.delete(ip);

  const action = String(query.action || 'status').trim();
  const cfg = getR2Config();

  // 1. 상태 확인 (비밀번호 인증 + R2 환경변수 연결 여부)
  if (action === 'status') {
    return sendJson(res, 200, {
      ok: true,
      r2Ready: cfg.ready,
      missingEnvs: cfg.missing,
      bucket: cfg.ready ? cfg.bucket : '',
      hasPublicUrl: Boolean(cfg.publicBaseUrl)
    });
  }

  if (!cfg.ready) {
    return sendJson(res, 503, {
      ok: false,
      error: 'R2_NOT_CONFIGURED',
      missingEnvs: cfg.missing,
      message: 'Cloudflare R2 환경변수(' + cfg.missing.join(', ') + ')가 Vercel에 아직 등록되지 않았습니다.'
    });
  }

  try {
    // 2. 공유 보드 JSON 불러오기
    if (action === 'board' && req.method === 'GET') {
      const r = await r2Fetch(cfg, 'GET', BOARD_OBJECT_KEY);
      if (r.status === 404) {
        return sendJson(res, 200, { ok: true, board: { title: '메모통 관리자 전용 파일 보드', memos: [] } });
      }
      if (!r.ok) return sendJson(res, 502, { ok: false, error: 'R2_READ_FAILED', status: r.status });
      const text = await r.text();
      let board = { title: '메모통 관리자 전용 파일 보드', memos: [] };
      try { board = JSON.parse(text); } catch (e) {}
      return sendJson(res, 200, { ok: true, board: board });
    }

    // 3. 공유 보드 JSON 저장
    if (action === 'save_board' && req.method === 'POST') {
      let bodyObj = req.body;
      if (!bodyObj || typeof bodyObj !== 'object' || Buffer.isBuffer(bodyObj)) {
        const raw = await readRawBody(req);
        bodyObj = JSON.parse(raw.toString('utf8') || '{}');
      }
      const payload = JSON.stringify({
        title: String(bodyObj.title || '메모통 관리자 전용 파일 보드'),
        memos: Array.isArray(bodyObj.memos) ? bodyObj.memos : [],
        updatedAt: Date.now()
      });
      const r = await r2Fetch(cfg, 'PUT', BOARD_OBJECT_KEY, Buffer.from(payload, 'utf8'), 'application/json; charset=utf-8');
      if (!r.ok) return sendJson(res, 502, { ok: false, error: 'R2_WRITE_FAILED', status: r.status });
      return sendJson(res, 200, { ok: true });
    }

    // 4. 소형 파일(<= 4MB) 서버 경유 업로드 (R2 CORS 설정 없이도 즉시 동작!)
    if (action === 'upload' && req.method === 'POST') {
      const rawName = String(req.headers['x-file-name'] || query.name || 'file');
      let origName = rawName;
      try { origName = decodeURIComponent(rawName); } catch (e) {}
      const safeName = safeFileName(origName);
      const mime = String(req.headers['x-file-type'] || req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim();
      const buf = await readRawBody(req);
      if (!buf || !buf.length) return sendJson(res, 400, { ok: false, error: 'EMPTY_FILE' });
      const key = 'admin-files/' + Date.now() + '_' + Math.random().toString(36).slice(2, 7) + '_' + safeName;
      const r = await r2Fetch(cfg, 'PUT', key, buf, mime);
      if (!r.ok) return sendJson(res, 502, { ok: false, error: 'R2_UPLOAD_FAILED', status: r.status });
      const publicUrl = cfg.publicBaseUrl ? (cfg.publicBaseUrl + '/' + key.split('/').map(encodeURIComponent).join('/')) : '';
      return sendJson(res, 200, {
        ok: true,
        key: key,
        name: origName,
        mime: mime,
        size: buf.length,
        publicUrl: publicUrl
      });
    }

    // 5. 대형 파일(> 4MB, 최대 수백 MB)용 Presigned PUT URL 발급 (브라우저 -> R2 직접 초고속 업로드)
    if (action === 'presign' && req.method === 'POST') {
      let bodyObj = req.body;
      if (!bodyObj || typeof bodyObj !== 'object' || Buffer.isBuffer(bodyObj)) {
        const raw = await readRawBody(req);
        bodyObj = JSON.parse(raw.toString('utf8') || '{}');
      }
      const origName = String(bodyObj.name || 'file');
      const safeName = safeFileName(origName);
      const key = 'admin-files/' + Date.now() + '_' + Math.random().toString(36).slice(2, 7) + '_' + safeName;
      const putUrl = createPresignedPutUrl(cfg, key, 600);
      const publicUrl = cfg.publicBaseUrl ? (cfg.publicBaseUrl + '/' + key.split('/').map(encodeURIComponent).join('/')) : '';
      return sendJson(res, 200, {
        ok: true,
        key: key,
        name: origName,
        putUrl: putUrl,
        publicUrl: publicUrl
      });
    }

    // 6. 파일 미리보기 / 다운로드 프록시 (공개 버킷 없이도 비밀번호 인증으로 안전 제공)
    if (action === 'file' && req.method === 'GET') {
      const key = String(query.key || '').trim();
      if (!key || key.indexOf('admin-files/') !== 0 || key.indexOf('..') >= 0) {
        return sendJson(res, 400, { ok: false, error: 'INVALID_KEY' });
      }
      const r = await r2Fetch(cfg, 'GET', key);
      if (!r.ok) return sendJson(res, r.status === 404 ? 404 : 502, { ok: false, error: 'FILE_NOT_FOUND' });
      const buf = Buffer.from(await r.arrayBuffer());
      const ct = r.headers.get('content-type') || 'application/octet-stream';
      const downloadName = String(query.name || key.split('/').pop() || 'file');
      const disp = (query.dl === '1' || UNSAFE_INLINE_RE.test(ct)) ? 'attachment' : 'inline';
      res.setHeader('Content-Type', ct);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
      res.setHeader('Content-Disposition', disp + "; filename*=UTF-8''" + encodeURIComponent(downloadName));
      res.setHeader('Cache-Control', 'private, max-age=3600');
      return res.status(200).send(buf);
    }

    // 7. 파일 삭제
    if (action === 'delete_file' && (req.method === 'DELETE' || req.method === 'POST')) {
      const key = String(query.key || '').trim();
      if (!key || key.indexOf('admin-files/') !== 0 || key.indexOf('..') >= 0) {
        return sendJson(res, 400, { ok: false, error: 'INVALID_KEY' });
      }
      await r2Fetch(cfg, 'DELETE', key);
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 400, { ok: false, error: 'UNKNOWN_ACTION' });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: 'SERVER_ERROR', message: String(err && err.message || err) });
  }
};

module.exports.config = {
  api: {
    bodyParser: false
  }
};
