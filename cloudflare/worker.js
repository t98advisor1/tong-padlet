// ============================================================================
// 메모통 관리자 전용 — 100% Cloudflare Worker + R2 직접 연결 백엔드
// - Vercel을 거치지 않고 Cloudflare 서울 엣지에서 R2로 바로 초고속 업/다운로드
// - 학교망에서 vercel.app 접속이 느리거나 차단될 때도 GitHub Pages와 100% 동작
// - 파일 크기 제한: 최대 95MB까지 R2 CORS 설정 없이 한 번에 업로드 가능
//
// [Cloudflare 대시보드 설정 방법]
// 1. R2 Object Storage -> 버킷 생성 (예: memotong-admin)
// 2. Workers & Pages -> Create Worker -> 이 파일 내용을 그대로 붙여넣고 Deploy
// 3. Worker Settings -> Bindings -> Add -> R2 Bucket
//    - Variable name: ADMIN_BUCKET
//    - R2 bucket: memotong-admin
// 4. Worker Settings -> Variables and Secrets -> Add
//    - Variable name: ADMIN_MEMO_PIN
//    - Value: 관리자 전용 비밀번호 (미설정 시 기본값 7777)
// ============================================================================

const BOARD_KEY = 'admin-memos/board-v1.json';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Pin, X-File-Name, X-File-Type',
};

function jsonRes(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}

function safeFileName(name) {
  const base = String(name || 'file').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim();
  return (base || 'file').slice(0, 120);
}

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const requiredPin = String(env.ADMIN_MEMO_PIN || '7777').trim();
    const providedPin = String(
      request.headers.get('X-Admin-Pin') || url.searchParams.get('pin') || ''
    ).trim();

    if (!providedPin || !timingSafeEqual(providedPin, requiredPin)) {
      return jsonRes(401, {
        ok: false,
        error: 'INVALID_PIN',
        message: '관리자 비밀번호가 올바르지 않습니다.',
      });
    }

    const action = (url.searchParams.get('action') || 'status').trim();
    const bucket = env.ADMIN_BUCKET;

    if (action === 'status') {
      return jsonRes(200, {
        ok: true,
        provider: 'cloudflare-worker',
        r2Ready: Boolean(bucket),
        missingEnvs: bucket ? [] : ['ADMIN_BUCKET (R2 Binding)'],
        bucket: bucket ? 'Cloudflare R2 (Worker 직결)' : '',
        maxDirectUploadBytes: 95 * 1024 * 1024,
      });
    }

    if (!bucket) {
      return jsonRes(503, {
        ok: false,
        error: 'R2_NOT_CONFIGURED',
        missingEnvs: ['ADMIN_BUCKET (R2 Binding)'],
        message: 'Worker Settings -> Bindings에서 ADMIN_BUCKET R2 바인딩을 추가해 주세요.',
      });
    }

    try {
      // 1. 보드 불러오기
      if (action === 'board' && request.method === 'GET') {
        const obj = await bucket.get(BOARD_KEY);
        if (!obj) {
          return jsonRes(200, {
            ok: true,
            board: { title: '메모통 관리자 전용 파일 보드', memos: [] },
          });
        }
        const text = await obj.text();
        let board = { title: '메모통 관리자 전용 파일 보드', memos: [] };
        try { board = JSON.parse(text); } catch (_) {}
        return jsonRes(200, { ok: true, board });
      }

      // 2. 보드 저장하기
      if (action === 'save_board' && request.method === 'POST') {
        const bodyObj = await request.json();
        const payload = JSON.stringify({
          title: String(bodyObj.title || '메모통 관리자 전용 파일 보드'),
          memos: Array.isArray(bodyObj.memos) ? bodyObj.memos : [],
          updatedAt: Date.now(),
        });
        await bucket.put(BOARD_KEY, payload, {
          httpMetadata: { contentType: 'application/json; charset=utf-8' },
        });
        return jsonRes(200, { ok: true });
      }

      // 3. 파일 초고속 직접 업로드 (최대 95MB)
      if (action === 'upload' && request.method === 'POST') {
        const rawName = request.headers.get('X-File-Name') || url.searchParams.get('name') || 'file';
        let origName = rawName;
        try { origName = decodeURIComponent(rawName); } catch (_) {}
        const safeName = safeFileName(origName);
        const mime = String(
          request.headers.get('X-File-Type') || request.headers.get('Content-Type') || 'application/octet-stream'
        ).split(';')[0].trim();

        const data = await request.arrayBuffer();
        if (!data || !data.byteLength) {
          return jsonRes(400, { ok: false, error: 'EMPTY_FILE' });
        }
        const key = 'admin-files/' + Date.now() + '_' + Math.random().toString(36).slice(2, 7) + '_' + safeName;
        await bucket.put(key, data, {
          httpMetadata: { contentType: mime },
          customMetadata: { origName },
        });
        const publicBase = String(env.R2_PUBLIC_BASE_URL || '').trim().replace(/\/$/, '');
        const publicUrl = publicBase ? (publicBase + '/' + key.split('/').map(encodeURIComponent).join('/')) : '';
        return jsonRes(200, {
          ok: true,
          key,
          name: origName,
          mime,
          size: data.byteLength,
          publicUrl,
        });
      }

      // 4. 파일 미리보기 / 다운로드
      if (action === 'file' && request.method === 'GET') {
        const key = String(url.searchParams.get('key') || '').trim();
        if (!key || !key.startsWith('admin-files/') || key.includes('..')) {
          return jsonRes(400, { ok: false, error: 'INVALID_KEY' });
        }
        const obj = await bucket.get(key);
        if (!obj) return jsonRes(404, { ok: false, error: 'FILE_NOT_FOUND' });
        const ct = (obj.httpMetadata && obj.httpMetadata.contentType) || 'application/octet-stream';
        const downloadName = String(url.searchParams.get('name') || key.split('/').pop() || 'file');
        const disp = url.searchParams.get('dl') === '1' ? 'attachment' : 'inline';
        return new Response(obj.body, {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': ct,
            'Content-Disposition': `${disp}; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
            'Cache-Control': 'private, max-age=3600',
          },
        });
      }

      // 5. 파일 삭제
      if (action === 'delete_file' && (request.method === 'DELETE' || request.method === 'POST')) {
        const key = String(url.searchParams.get('key') || '').trim();
        if (!key || !key.startsWith('admin-files/') || key.includes('..')) {
          return jsonRes(400, { ok: false, error: 'INVALID_KEY' });
        }
        await bucket.delete(key);
        return jsonRes(200, { ok: true });
      }

      return jsonRes(400, { ok: false, error: 'UNKNOWN_ACTION' });
    } catch (err) {
      return jsonRes(500, { ok: false, error: 'SERVER_ERROR', message: String(err && err.message || err) });
    }
  },
};
