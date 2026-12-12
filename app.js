(function () {
  'use strict';

  var STORAGE_KEY = 'tong_padlet_state_v1';
  var KAKAO_STORAGE_KEY = 'tong_padlet_kakao_js_key_v1';
  var MAP_TAG_RE = /\s*\[\[MAP:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:\|([^\]]*))?\]\]\s*$/;

  function el(id) { return document.getElementById(id); }
  function uid() { return 'm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7); }
  function esc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  // 학생·시트·백업 파일에서 들어온 메모를 화면에 쓰기 전에 모양과 길이를 검사합니다
  var MAX_MEMO_TEXT = 1000;
  var MAX_AUTHOR = 40;
  function cleanColor(c) {
    var v = String(c || '').trim().toLowerCase();
    return /^#[0-9a-f]{6}$/.test(v) ? v : '#fef3c7';
  }
  function sanitizeMemo(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var text = String(raw.text == null ? '' : raw.text).slice(0, MAX_MEMO_TEXT + 80); // 지도 위치 표시 여유분
    if (!text.trim()) return null;
    var ts = Number(raw.ts);
    if (!isFinite(ts) || ts <= 0) ts = Date.now();
    var m = {
      id: String(raw.id || '').replace(/[^A-Za-z0-9_\-.:]/g, '').slice(0, 80) || uid(),
      author: String(raw.author || '익명').replace(/[\r\n\t]+/g, ' ').slice(0, MAX_AUTHOR + 12) || '익명',
      group: String(raw.group || '공통').replace(/[\r\n\t]+/g, ' ').slice(0, 20),
      color: cleanColor(raw.color),
      text: text,
      likes: Math.max(0, Math.min(9999, parseInt(raw.likes, 10) || 0)),
      ts: ts
    };
    if (raw.pending) m.pending = true;
    if (raw.src) m.src = String(raw.src).replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 80);
    if (raw.did) m.did = String(raw.did).replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 40);
    return m;
  }
  function sanitizeMemoList(arr) {
    return (Array.isArray(arr) ? arr : []).map(sanitizeMemo).filter(Boolean);
  }
  var URL_RE = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi;
  function normalizeHref(raw) {
    var trimmed = String(raw || '').replace(/[),.;:!?]+$/, '');
    return /^https?:\/\//i.test(trimmed) ? trimmed : ('https://' + trimmed);
  }
  function linkifyHtml(text) {
    var safe = esc(text);
    return safe.replace(URL_RE, function (match) {
      var clean = match.replace(/[),.;:!?]+$/, '');
      var trail = match.slice(clean.length);
      var href = normalizeHref(clean);
      return '<a href="' + href + '" target="_blank" rel="noopener noreferrer" class="tp-auto-link">' + clean + ' ↗</a>' + trail;
    });
  }
  function extractUrls(text) {
    var found = [];
    var m = String(text || '').match(URL_RE) || [];
    m.forEach(function (raw) {
      var clean = raw.replace(/[),.;:!?]+$/, '');
      if (clean && found.indexOf(clean) < 0) found.push(clean);
    });
    return found;
  }
  function bindTextOnlyAndLiveLinks(textareaEl, previewEl, notifyFn) {
    if (!textareaEl) return;
    function updatePreview() {
      if (!previewEl) return;
      var urls = extractUrls(textareaEl.value);
      if (!urls.length) { previewEl.style.display = 'none'; previewEl.innerHTML = ''; return; }
      previewEl.style.display = 'flex';
      previewEl.innerHTML = '<span class="tp-link-preview-lbl">활성화된 링크:</span>' + urls.map(function (u) {
        var href = normalizeHref(u);
        var label = u.length > 36 ? (u.slice(0, 36) + '…') : u;
        return '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer" class="tp-link-pill">' + esc(label) + ' ↗</a>';
      }).join('');
    }
    textareaEl.addEventListener('input', updatePreview);
    textareaEl.addEventListener('keyup', function (e) {
      if (e.key === ' ' || e.key === 'Enter') updatePreview();
    });
    // 이미지/파일 붙여넣기 및 드래그앤드롭 차단 (텍스트·링크 전용)
    textareaEl.addEventListener('paste', function (e) {
      var items = (e.clipboardData && e.clipboardData.items) || [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].kind === 'file' || (items[i].type && items[i].type.indexOf('image/') === 0)) {
          e.preventDefault();
          notifyFn('이미지·파일 업로드는 지원하지 않습니다. 텍스트 답변이나 웹 링크만 입력해 주세요.');
          return;
        }
      }
      setTimeout(updatePreview, 30);
    });
    textareaEl.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        e.preventDefault();
        notifyFn('이미지·파일 업로드는 지원하지 않습니다. 텍스트 답변이나 웹 링크만 입력해 주세요.');
      }
    });
  }
  function parseMapTag(text) {
    var raw = String(text || '');
    var m = raw.match(MAP_TAG_RE);
    if (!m) return { lat: null, lng: null, place: '', cleanText: raw };
    return {
      lat: parseFloat(m[1]),
      lng: parseFloat(m[2]),
      place: (m[3] || '').trim(),
      cleanText: raw.replace(MAP_TAG_RE, '').trim()
    };
  }
  function encodeMapTag(text, loc) {
    var clean = String(text || '').replace(MAP_TAG_RE, '').trim();
    if (!loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number' || isNaN(loc.lat) || isNaN(loc.lng)) return clean;
    var safePlace = String(loc.place || '').replace(/[\[\]|]/g, '').trim().slice(0, 40);
    return clean + ' [[MAP:' + loc.lat.toFixed(6) + ',' + loc.lng.toFixed(6) + '|' + safePlace + ']]';
  }

  var lastGeoSearchAt = 0;
  var toastTimer = null;
  function showToast(msg) {
    var t = el('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2800);
  }

  // ==================== 지도 어댑터 (카카오맵 + Leaflet 무료 지도 자동 폴백) ====================
  var kakaoPromise = null;
  var leafletPromise = null;
  function ensureKakao(key) {
    if (!key) return Promise.resolve(null);
    if (window.kakao && window.kakao.maps && window.kakao.maps.Map) return Promise.resolve(window.kakao.maps);
    if (kakaoPromise) return kakaoPromise;
    kakaoPromise = new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = 'https://dapi.kakao.com/v2/maps/sdk.js?appkey=' + encodeURIComponent(key) + '&libraries=services&autoload=false';
      s.async = true;
      s.onload = function () {
        if (window.kakao && window.kakao.maps && window.kakao.maps.load) {
          window.kakao.maps.load(function () { resolve(window.kakao.maps); });
        } else resolve(null);
      };
      s.onerror = function () { resolve(null); };
      document.head.appendChild(s);
    });
    return kakaoPromise;
  }
  function ensureLeaflet() {
    if (window.L && window.L.map) return Promise.resolve(window.L);
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise(function (resolve) {
      if (!document.querySelector('link[data-tp-leaflet]')) {
        var lk = document.createElement('link');
        lk.rel = 'stylesheet';
        lk.href = './vendor/leaflet/leaflet.css';
        lk.setAttribute('data-tp-leaflet', '1');
        document.head.appendChild(lk);
      }
      var s = document.createElement('script');
      s.src = './vendor/leaflet/leaflet.js';
      s.async = true;
      s.onload = function () { resolve(window.L || null); };
      s.onerror = function () { resolve(null); };
      document.head.appendChild(s);
    });
    return leafletPromise;
  }

  async function createMapAdapter(container, opts) {
    opts = opts || {};
    var key = (opts.kakaoKey || '').trim();
    var centerLat = opts.lat || 37.5665;
    var centerLng = opts.lng || 126.9780;
    var kmaps = key ? await ensureKakao(key) : null;
    if (kmaps) {
      var kmap = new kmaps.Map(container, { center: new kmaps.LatLng(centerLat, centerLng), level: opts.level || 6 });
      var placesSvc = kmaps.services ? new kmaps.services.Places() : null;
      var geocoder = kmaps.services ? new kmaps.services.Geocoder() : null;
      var markers = [];
      var tempPin = null;
      var infoWin = new kmaps.InfoWindow({ zIndex: 10 });
      return {
        provider: 'kakao',
        relayout: function () { kmap.relayout(); },
        setCenter: function (lat, lng, lv) { kmap.setCenter(new kmaps.LatLng(lat, lng)); if (lv) kmap.setLevel(lv); },
        clearMarkers: function () { markers.forEach(function (m) { m.setMap(null); }); markers = []; infoWin.close(); },
        addMarker: function (lat, lng, html, onClick) {
          var mk = new kmaps.Marker({ map: kmap, position: new kmaps.LatLng(lat, lng) });
          kmaps.event.addListener(mk, 'click', function () {
            if (html) { infoWin.setContent(html); infoWin.open(kmap, mk); }
            if (onClick) onClick();
          });
          markers.push(mk);
        },
        setTempPin: function (lat, lng) {
          if (tempPin) tempPin.setMap(null);
          tempPin = new kmaps.Marker({ map: kmap, position: new kmaps.LatLng(lat, lng) });
        },
        onClick: function (cb) {
          kmaps.event.addListener(kmap, 'click', function (me) {
            var lat = me.latLng.getLat(), lng = me.latLng.getLng();
            if (geocoder) {
              geocoder.coord2Address(lng, lat, function (res, status) {
                var place = (status === kmaps.services.Status.OK && res && res[0])
                  ? ((res[0].road_address && res[0].road_address.address_name) || (res[0].address && res[0].address.address_name) || '')
                  : '';
                cb({ lat: lat, lng: lng, place: place || (lat.toFixed(4) + ', ' + lng.toFixed(4)) });
              });
            } else cb({ lat: lat, lng: lng, place: lat.toFixed(4) + ', ' + lng.toFixed(4) });
          });
        },
        searchPlaces: function (q) {
          return new Promise(function (resolve) {
            if (!placesSvc || !q) return resolve([]);
            placesSvc.keywordSearch(q, function (data, status) {
              if (status === kmaps.services.Status.OK && Array.isArray(data)) {
                resolve(data.slice(0, 8).map(function (d) {
                  return { place: d.place_name, address: d.road_address_name || d.address_name || '', lat: parseFloat(d.y), lng: parseFloat(d.x) };
                }));
              } else resolve([]);
            });
          });
        }
      };
    }

    var L = await ensureLeaflet();
    if (!L) return null;
    var lmap = L.map(container).setView([centerLat, centerLng], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(lmap);
    var lMarkers = [];
    var lTemp = null;
    return {
      provider: 'leaflet',
      relayout: function () { setTimeout(function () { lmap.invalidateSize(); }, 80); },
      setCenter: function (lat, lng, lv) { lmap.setView([lat, lng], lv ? Math.max(10, 19 - lv) : 14); },
      clearMarkers: function () { lMarkers.forEach(function (m) { lmap.removeLayer(m); }); lMarkers = []; },
      addMarker: function (lat, lng, html, onClick) {
        var mk = L.marker([lat, lng]).addTo(lmap);
        if (html) mk.bindPopup(html);
        if (onClick) mk.on('click', onClick);
        lMarkers.push(mk);
      },
      setTempPin: function (lat, lng) {
        if (lTemp) lmap.removeLayer(lTemp);
        lTemp = L.circleMarker([lat, lng], { radius: 9, color: '#2563eb', fillColor: '#3b82f6', fillOpacity: 0.7 }).addTo(lmap);
      },
      onClick: function (cb) {
        lmap.on('click', function (e) {
          var lat = e.latlng.lat, lng = e.latlng.lng;
          cb({ lat: lat, lng: lng, place: lat.toFixed(4) + ', ' + lng.toFixed(4) });
        });
      },
      searchPlaces: function (q) {
        if (!q) return Promise.resolve([]);
        // OpenStreetMap 검색 이용 규칙: 1초에 한 번까지
        var waitMs = Math.max(0, lastGeoSearchAt + 1100 - Date.now());
        lastGeoSearchAt = Date.now() + waitMs;
        return new Promise(function (r) { setTimeout(r, waitMs); })
          .then(function () { return fetch('https://nominatim.openstreetmap.org/search?format=json&limit=6&accept-language=ko&q=' + encodeURIComponent(q)); })
          .then(function (r) { return r.ok ? r.json() : []; })
          .then(function (arr) {
            return (Array.isArray(arr) ? arr : []).map(function (it) {
              return { place: (it.display_name || '').split(',')[0], address: it.display_name || '', lat: parseFloat(it.lat), lng: parseFloat(it.lon) };
            });
          })
          .catch(function () { return []; });
      }
    };
  }

  // ==================== URL 파라미터 분기 (교사 화면 vs 학생 QR 화면) ====================
  var params = new URLSearchParams(location.search);
  var isJoinMode = params.get('join') === '1';

  if (isJoinMode) {
    initStudentMode();
  } else {
    initTeacherMode();
  }

  // 오프라인 안내 화면과 앱 설치(안드로이드 앱 포함)를 위한 서비스 워커
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    });
  }

  // ==================== 학생 QR 참여 모드 ====================
  function initStudentMode() {
    el('teacherView').style.display = 'none';
    el('studentView').style.display = 'flex';

    var roomCode = (params.get('room') || '').trim();
    var apiUrl = (params.get('api') || '').trim();
    var boardId = (params.get('board') || 'default').trim();
    var boardTitle = (params.get('title') || '수업 메모보드').trim();
    var layout = (params.get('mode') || 'wall').trim();
    var groupsCount = parseInt(params.get('groups') || '0', 10) || 0;
    var kakaoKey = (params.get('kkey') || '').trim();

    el('stuBoardTitle').textContent = boardTitle;
    var subEl = el('stuStatusSub');
    var groupField = el('stuGroupField');
    var groupSelect = el('stuGroupSelect');
    var selectedColor = '#fef3c7';
    var selectedLoc = null;
    var stuMap = null;
    var peerConn = null;

    if (groupsCount >= 2) {
      groupField.style.display = 'flex';
      for (var g = 1; g <= groupsCount; g++) {
        var o = document.createElement('option');
        o.value = g + '모둠';
        o.textContent = g + '모둠';
        groupSelect.appendChild(o);
      }
      var oc = document.createElement('option');
      oc.value = '공통';
      oc.textContent = '공통 / 미지정';
      groupSelect.appendChild(oc);
    }

    // 색상 선택
    document.querySelectorAll('#stuColorRow .tp-swatch').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('#stuColorRow .tp-swatch').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        selectedColor = b.getAttribute('data-color') || '#fef3c7';
      });
    });

    // 지도 모드일 때 지도 표시
    if (layout === 'map') {
      el('stuMapField').style.display = 'flex';
      createMapAdapter(el('stuMapCanvas'), { kakaoKey: kakaoKey }).then(function (ad) {
        stuMap = ad;
        if (!ad) return;
        ad.onClick(function (loc) {
          selectedLoc = loc;
          ad.setTempPin(loc.lat, loc.lng);
          el('stuSelectedLocLabel').textContent = '선택된 위치: ' + loc.place;
        });
      });
      async function runStuSearch() {
        var q = (el('stuMapSearchInput').value || '').trim();
        if (!q || !stuMap) return;
        var resBox = el('stuMapSearchResults');
        resBox.style.display = 'block';
        resBox.innerHTML = '<div class="tp-map-res-item">검색 중...</div>';
        var list = await stuMap.searchPlaces(q);
        if (!list.length) { resBox.innerHTML = '<div class="tp-map-res-item">검색 결과가 없습니다.</div>'; return; }
        resBox.innerHTML = '';
        list.forEach(function (it) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'tp-map-res-item';
          b.innerHTML = '<b>' + esc(it.place) + '</b><small>' + esc(it.address) + '</small>';
          b.addEventListener('click', function () {
            selectedLoc = { lat: it.lat, lng: it.lng, place: it.place };
            stuMap.setTempPin(it.lat, it.lng);
            stuMap.setCenter(it.lat, it.lng, 4);
            el('stuSelectedLocLabel').textContent = '선택된 위치: ' + it.place;
            resBox.style.display = 'none';
          });
          resBox.appendChild(b);
        });
      }
      el('stuMapSearchBtn').addEventListener('click', runStuSearch);
      el('stuMapSearchInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); runStuSearch(); } });
    }

    // PeerJS 연결 (P2P 무설정 실시간)
    // 10초 안에 연결이 안 되면 실패 원인과 다시 시도 버튼을 보여줌
    var stuPeer = null;
    var stuConnTimer = null;
    var stuConnected = false;
    var stuLibDeadline = 0;
    var stuConnGen = 0;
    var hostClosed = false;
    var stuDid = '';
    try {
      stuDid = localStorage.getItem('memotong_device_id') || '';
      if (!stuDid) {
        stuDid = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
        localStorage.setItem('memotong_device_id', stuDid);
      }
    } catch (e) { stuDid = 'd' + Math.random().toString(36).slice(2, 12); }
    var STU_CONN_FAIL_MSG = '실시간 보드에 연결하지 못했습니다. 방 코드가 바뀌었거나 선생님 화면이 꺼져 있을 수 있습니다. QR 코드를 다시 스캔하거나 아래 버튼으로 다시 시도해 주세요.';
    function showStuConnFail(msg) {
      if (stuConnected) return;
      if (stuConnTimer) { clearTimeout(stuConnTimer); stuConnTimer = null; }
      subEl.textContent = msg;
      el('stuRetryBtn').style.display = 'block';
    }
    function connectPeer() {
      stuConnected = false;
      stuConnGen++;
      var gen = stuConnGen;
      if (stuConnTimer) { clearTimeout(stuConnTimer); stuConnTimer = null; }
      el('stuRetryBtn').style.display = 'none';
      if (!roomCode) {
        if (apiUrl) subEl.textContent = '구글 시트 클라우드 보드에 연결되었습니다.';
        else subEl.textContent = '방 코드가 없습니다. 선생님 화면의 QR 코드를 다시 스캔해 주세요.';
        return;
      }
      subEl.textContent = '실시간 보드에 연결 중입니다...';
      if (typeof window.Peer !== 'function') {
        if (!stuLibDeadline) stuLibDeadline = Date.now() + 10000;
        if (Date.now() >= stuLibDeadline) {
          stuLibDeadline = 0;
          showStuConnFail('실시간 연결 기능을 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.');
          return;
        }
        setTimeout(connectPeer, 400);
        return;
      }
      stuLibDeadline = 0;
      stuConnTimer = setTimeout(function () {
        if (gen !== stuConnGen) return;
        if (apiUrl) subEl.textContent = '실시간 방에 연결하지 못했습니다. 구글 시트 클라우드 모드로 전송합니다.';
        else showStuConnFail(STU_CONN_FAIL_MSG);
      }, 10000);
      var peer = new window.Peer();
      stuPeer = peer;
      peer.on('open', function () {
        if (gen !== stuConnGen) return;
        var conn = peer.connect('tong-padlet-' + roomCode, { reliable: true });
        conn.on('open', function () {
          if (gen !== stuConnGen) return;
          peerConn = conn;
          stuConnected = true;
          conn.on('data', handleHostMsg);
          if (stuConnTimer) { clearTimeout(stuConnTimer); stuConnTimer = null; }
          el('stuRetryBtn').style.display = 'none';
          subEl.textContent = '실시간 교실 보드(방 ' + roomCode + ')에 연결되었습니다!';
        });
        conn.on('error', function () {
          if (gen !== stuConnGen) return;
          if (apiUrl) subEl.textContent = '구글 시트 클라우드 모드로 전송합니다.';
          else showStuConnFail(STU_CONN_FAIL_MSG);
        });
      });
      peer.on('error', function () {
        if (gen !== stuConnGen) return;
        if (apiUrl) subEl.textContent = '구글 시트 클라우드 모드로 전송합니다.';
        else showStuConnFail(STU_CONN_FAIL_MSG);
      });
    }
    el('stuRetryBtn').addEventListener('click', function () {
      if (stuPeer) { try { stuPeer.destroy(); } catch (e) {} stuPeer = null; }
      connectPeer();
    });
    connectPeer();

    function setStuClosed(closed) {
      hostClosed = closed;
      var b = el('stuSubmitBtn');
      b.disabled = closed;
      b.textContent = closed ? '지금은 메모를 받지 않아요' : '보드에 올리기';
      if (closed) showStuFeedback('선생님이 메모 받기를 잠시 닫았습니다. 다시 열리면 올릴 수 있어요.', false);
      else el('stuFeedback').style.display = 'none';
    }
    function handleHostMsg(msg) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'status') {
        setStuClosed(Boolean(msg.closed));
      } else if (msg.type === 'rejected') {
        var why = msg.reason === 'blocked' ? '선생님이 이 기기에서 오는 메모를 받지 않도록 설정했습니다.'
          : (msg.reason === 'too_fast' ? '너무 빨리 연달아 보냈어요. 잠시 뒤 다시 올려 주세요.'
          : '선생님이 지금은 메모를 받지 않고 있습니다.');
        showStuFeedback(why, false);
      } else if (msg.type === 'ack' && msg.pending) {
        showStuFeedback('메모를 보냈습니다. 선생님이 확인한 뒤 보드에 올라갑니다.', true);
      }
    }

    function showStuFeedback(msg, ok) {
      var fb = el('stuFeedback');
      fb.textContent = msg;
      fb.className = 'tp-feedback ' + (ok ? 'ok' : 'err');
      fb.style.display = 'block';
    }

    function appendMyHistory(item) {
      var box = el('stuMyNotes');
      var card = document.createElement('div');
      card.className = 'tp-card';
      card.style.background = item.color || '#fef3c7';
      card.innerHTML =
        '<div class="tp-card-head"><span class="tp-card-author">' + esc(item.author) + '</span>' +
        (item.group ? '<span class="tp-card-group">' + esc(item.group) + '</span>' : '') + '</div>' +
        '<div class="tp-card-body">' + linkifyHtml(parseMapTag(item.text).cleanText) + '</div>';
      box.insertBefore(card, box.firstChild);
    }

    bindTextOnlyAndLiveLinks(el('stuMemoInput'), el('stuLinkPreview'), function (m) { showStuFeedback(m, false); });

    el('stuSubmitBtn').addEventListener('click', async function () {
      var text = (el('stuMemoInput').value || '').trim();
      var author = (el('stuAuthorInput').value || '').trim() || '익명';
      var group = (groupsCount >= 2 && groupSelect) ? groupSelect.value : '';
      if (hostClosed) { setStuClosed(true); return; }
      if (!text) { showStuFeedback('메모 내용을 입력해 주세요.', false); return; }
      if (text.length > MAX_MEMO_TEXT) { showStuFeedback('메모는 ' + MAX_MEMO_TEXT + '자까지 올릴 수 있어요.', false); return; }
      if (layout === 'map' && !selectedLoc) { showStuFeedback('지도에서 위치를 먼저 선택해 주세요.', false); return; }

      var finalText = (layout === 'map' && selectedLoc) ? encodeMapTag(text, selectedLoc) : text;
      var item = {
        id: uid(),
        author: (group && group !== '공통') ? ('[' + group + '] ' + author) : author,
        group: group || '공통',
        color: selectedColor,
        text: finalText,
        likes: 0,
        ts: Date.now(),
        did: stuDid
      };

      var btn = el('stuSubmitBtn');
      btn.disabled = true;
      btn.textContent = '전송 중...';

      var sent = false;
      if (peerConn && peerConn.open) {
        try {
          peerConn.send({ type: 'memo_add', item: item });
          sent = true;
        } catch (e) {}
      }

      if (apiUrl) {
        for (var attempt = 0; attempt < 3; attempt++) {
          try {
            var res = await fetch(apiUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain;charset=utf-8' },
              body: JSON.stringify({
                action: 'memo_add',
                boardId: boardId,
                author: item.author,
                color: item.color,
                text: item.text
              })
            });
            if (res.ok) { sent = true; break; }
          } catch (e) {}
          await new Promise(function (r) { setTimeout(r, 400 * (attempt + 1)); });
        }
      }

      btn.disabled = hostClosed;
      btn.textContent = hostClosed ? '지금은 메모를 받지 않아요' : '보드에 올리기';

      if (sent) {
        el('stuMemoInput').value = '';
        appendMyHistory(item);
        showStuFeedback('교실 보드에 성공적으로 올라갔습니다!', true);
      } else {
        showStuFeedback('연결이 불안정합니다. 선생님 보드가 열려 있는지 확인 후 다시 눌러 주세요.', false);
      }
    });
  }

  // ==================== 교사용 보드 모드 (멀티 보드 보관함 + ?b= 새 창 독립 지원) ====================
  function initTeacherMode() {
    var BOARDS_INDEX_KEY = 'tong_padlet_boards_index_v2';
    var BOARD_PREFIX = 'tong_padlet_board_';
    var LAST_BOARD_KEY = 'tong_padlet_last_board_id_v2';

    function readIndex() {
      try {
        var arr = JSON.parse(localStorage.getItem(BOARDS_INDEX_KEY) || '[]');
        return Array.isArray(arr) ? arr : [];
      } catch (e) { return []; }
    }
    function writeIndex(arr) {
      try { localStorage.setItem(BOARDS_INDEX_KEY, JSON.stringify(arr.slice(0, 40))); } catch (e) {}
    }

    // 기존 단일 보드(v1) 데이터 자동 마이그레이션
    var activeLocalId = (params.get('b') || '').trim();
    if (!activeLocalId) {
      try { activeLocalId = localStorage.getItem(LAST_BOARD_KEY) || ''; } catch (e) {}
    }
    if (!activeLocalId) activeLocalId = 'default';

    var saved = {};
    try {
      var rawBoard = localStorage.getItem(BOARD_PREFIX + activeLocalId);
      if (rawBoard) {
        saved = JSON.parse(rawBoard) || {};
      } else if (activeLocalId === 'default') {
        saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
      }
    } catch (e) {}

    var state = {
      localId: activeLocalId,
      title: saved.title || (activeLocalId === 'default' ? '오늘의 수업 메모보드' : '새 수업 메모보드'),
      layout: saved.layout || 'wall', // 'wall' | 'columns' | 'map'
      groupCount: saved.groupCount || 4,
      roomCode: saved.roomCode || String(Math.floor(100000 + Math.random() * 900000)),
      apiUrl: params.get('api') || saved.apiUrl || '',
      boardId: params.get('board') || saved.boardId || ('board-' + activeLocalId),
      sheetId: saved.sheetId || '',
      kakaoKey: localStorage.getItem(KAKAO_STORAGE_KEY) || '',
      memos: sanitizeMemoList(saved.memos),
      approval: Boolean(saved.approval), // 승인 후 게시
      closed: false,                     // 참여 닫기 (새로 열면 다시 열림)
      blocked: Array.isArray(saved.blocked) ? saved.blocked.slice(0, 200) : [],
      lastBackupAt: Number(saved.lastBackupAt) || 0,
      search: ''
    };
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}

    var mapAdapter = null;
    var pendingLoc = null;
    var compColor = '#fef3c7';
    var pollTimer = null;

    function persist(skipAutoBackup) {
      var payload = {
        localId: state.localId,
        title: state.title,
        layout: state.layout,
        groupCount: state.groupCount,
        roomCode: state.roomCode,
        apiUrl: state.apiUrl,
        boardId: state.boardId,
        sheetId: state.sheetId,
        memos: state.memos,
        approval: state.approval,
        blocked: state.blocked,
        lastBackupAt: state.lastBackupAt,
        updatedAt: Date.now()
      };
      try {
        localStorage.setItem(BOARD_PREFIX + state.localId, JSON.stringify(payload));
        localStorage.setItem(LAST_BOARD_KEY, state.localId);
        if (state.localId === 'default') localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
        var idx = readIndex().filter(function (x) { return x && x.id !== state.localId; });
        idx.unshift({
          id: state.localId,
          title: state.title || '제목 없는 보드',
          count: publishedMemos().length,
          roomCode: state.roomCode,
          updatedAt: payload.updatedAt
        });
        writeIndex(idx);
      } catch (e) {}
      if (!skipAutoBackup) scheduleAutoBackup();
      updateBackupBadge();
    }
    persist(true);

    el('boardTitleInput').value = state.title;
    el('groupCountSelect').value = String(state.groupCount);

    function extractGroup(memo) {
      if (memo.group && memo.group !== '공통') return memo.group;
      var m = String(memo.author || '').match(/^\[([^\]]+)\]\s*/);
      return m ? m[1] : '공통';
    }
    function cleanAuthor(memo) {
      return String(memo.author || '익명').replace(/^\[[^\]]+\]\s*/, '');
    }

    function publishedMemos() {
      return state.memos.filter(function (m) { return !m.pending; });
    }
    function pendingMemos() {
      return state.memos.filter(function (m) { return m.pending; });
    }
    function filteredMemos() {
      var q = (state.search || '').trim().toLowerCase();
      var base = publishedMemos();
      if (!q) return base;
      return base.filter(function (m) {
        var parsed = parseMapTag(m.text);
        return (
          String(m.author || '').toLowerCase().indexOf(q) >= 0 ||
          parsed.cleanText.toLowerCase().indexOf(q) >= 0 ||
          parsed.place.toLowerCase().indexOf(q) >= 0
        );
      });
    }

    function buildCardHtml(m) {
      var parsed = parseMapTag(m.text);
      var grp = extractGroup(m);
      var timeStr = m.ts ? new Date(m.ts).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '';
      return (
        '<article class="tp-card" style="background:' + esc(m.color || '#fef3c7') + '" data-id="' + esc(m.id) + '">' +
          '<div class="tp-card-head">' +
            '<span class="tp-card-author">' + esc(cleanAuthor(m)) + '</span>' +
            (grp && grp !== '공통' ? '<span class="tp-card-group">' + esc(grp) + '</span>' : '') +
          '</div>' +
          '<div class="tp-card-body">' + linkifyHtml(parsed.cleanText) + '</div>' +
          (parsed.place ? '<div class="tp-card-loc">위치: ' + esc(parsed.place) + '</div>' : '') +
          '<div class="tp-card-foot">' +
            '<span>' + esc(timeStr) + '</span>' +
            '<div class="tp-card-btns">' +
              '<button type="button" class="tp-like-btn" data-like="' + esc(m.id) + '">♥ ' + (m.likes || 0) + '</button>' +
              '<button type="button" class="tp-del-btn" data-del="' + esc(m.id) + '">삭제</button>' +
              ((m.did || m.src) ? '<button type="button" class="tp-del-btn" data-block="' + esc(m.id) + '" title="이 학생 기기에서 오는 메모를 더 받지 않습니다">차단</button>' : '') +
            '</div>' +
          '</div>' +
        '</article>'
      );
    }

    function bindCardEvents(root) {
      root.querySelectorAll('[data-like]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var id = btn.getAttribute('data-like');
          var target = state.memos.find(function (x) { return x.id === id; });
          if (target) { target.likes = (target.likes || 0) + 1; persist(); renderBoard(); }
        });
      });
      root.querySelectorAll('[data-block]').forEach(function (btn) {
        btn.addEventListener('click', function () { blockMemoSender(btn.getAttribute('data-block')); });
      });
      root.querySelectorAll('[data-del]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var id = btn.getAttribute('data-del');
          var target = state.memos.find(function (x) { return x.id === id; });
          var label = target ? ('‘' + cleanAuthor(target) + '’의 메모') : '이 메모';
          if (!confirm(label + '를 삭제할까요? 삭제한 메모는 되돌릴 수 없습니다.')) return;
          state.memos = state.memos.filter(function (x) { return x.id !== id; });
          persist();
          renderBoard();
          showToast('메모를 삭제했습니다.');
        });
      });
    }

    // 학생 기기 차단: 같은 기기(또는 같은 연결)에서 오는 메모를 이 보드에서 더 받지 않습니다
    function blockMemoSender(id) {
      var target = state.memos.find(function (x) { return x.id === id; });
      if (!target) return;
      var key = target.did || target.src;
      if (!key) return;
      if (!confirm('‘' + cleanAuthor(target) + '’ 학생 기기에서 오는 메모를 이 보드에서 더 받지 않을까요?\n이 메모와, 같은 기기에서 온 검토 대기 메모도 함께 지웁니다.')) return;
      if (state.blocked.indexOf(key) < 0) state.blocked.push(key);
      state.memos = state.memos.filter(function (x) {
        if (x.id === id) return false;
        if (x.pending && (x.did === key || x.src === key)) return false;
        return true;
      });
      persist();
      renderBoard();
      if (el('pendingModal') && el('pendingModal').classList.contains('show')) renderPendingList();
      showToast('이 기기를 차단했습니다. 차단 해제는 [내 보드함]에서 할 수 있어요.');
    }

    function renderMapPins(list) {
      if (!mapAdapter) return;
      mapAdapter.clearMarkers();
      var mapNotes = [];
      list.forEach(function (m) {
        var p = parseMapTag(m.text);
        if (typeof p.lat === 'number' && typeof p.lng === 'number') {
          mapNotes.push({ memo: m, parsed: p });
          var html = '<div style="padding:8px 10px;max-width:220px;font-size:12px;"><b>' + esc(cleanAuthor(m)) + '</b><br>' +
            esc(p.cleanText) + (p.place ? '<br><span style="color:#2563eb;">' + esc(p.place) + '</span>' : '') + '</div>';
          mapAdapter.addMarker(p.lat, p.lng, html);
        }
      });
      var side = el('mapNoteList');
      if (!mapNotes.length) {
        side.innerHTML = '<div class="tp-empty" style="padding:24px 12px;">아직 지도에 등록된 메모가 없습니다.<br>지도를 클릭하거나 장소를 검색해 메모를 남겨 보세요.</div>';
      } else {
        side.innerHTML = mapNotes.map(function (x) { return buildCardHtml(x.memo); }).join('');
        bindCardEvents(side);
      }
    }

    function renderBoard() {
      var list = filteredMemos();
      el('memoCountPill').textContent = '총 ' + publishedMemos().length + '개';
      updateModerationUi();

      document.querySelectorAll('.tp-mode-btn').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-layout') === state.layout);
      });
      el('groupCountWrap').style.display = state.layout === 'columns' ? 'inline-flex' : 'none';
      el('wallSection').style.display = state.layout === 'wall' ? 'grid' : 'none';
      el('columnsSection').style.display = state.layout === 'columns' ? 'grid' : 'none';
      el('mapSection').style.display = state.layout === 'map' ? 'grid' : 'none';

      if (state.layout === 'wall') {
        var wall = el('wallSection');
        if (!list.length) {
          wall.innerHTML = '<div class="tp-empty">아직 올라온 메모가 없습니다.<br><b>[+ 새 메모 작성]</b>으로 주제를 올리거나 <b>[QR 학생 참여]</b>로 학생들과 실시간 보드를 시작해 보세요.</div>';
        } else {
          wall.innerHTML = list.map(buildCardHtml).join('');
          bindCardEvents(wall);
        }
      } else if (state.layout === 'columns') {
        var cols = el('columnsSection');
        var names = [];
        for (var g = 1; g <= state.groupCount; g++) names.push(g + '모둠');
        names.push('공통');
        cols.innerHTML = names.map(function (name) {
          var sub = list.filter(function (m) {
            var mg = extractGroup(m);
            return name === '공통' ? (names.indexOf(mg) < 0 || mg === '공통') : mg === name;
          });
          return (
            '<div class="tp-col-box">' +
              '<div class="tp-col-head"><span>' + esc(name) + '</span><span class="tp-col-count">' + sub.length + '</span></div>' +
              (sub.length ? sub.map(buildCardHtml).join('') : '<div style="font-size:0.78rem;color:#64748b;padding:12px 4px;">등록된 메모 없음</div>') +
            '</div>'
          );
        }).join('');
        bindCardEvents(cols);
      } else if (state.layout === 'map') {
        if (!mapAdapter) {
          createMapAdapter(el('teacherMapCanvas'), { kakaoKey: state.kakaoKey }).then(function (ad) {
            mapAdapter = ad;
            if (!ad) return;
            el('mapProviderBadge').textContent = ad.provider === 'kakao' ? '카카오맵 연결됨' : '무료 지도 모드 (OSM)';
            ad.onClick(function (loc) {
              pendingLoc = loc;
              ad.setTempPin(loc.lat, loc.lng);
              showToast('위치 선택됨: ' + loc.place + ' ([+ 이 위치에 메모]를 눌러 작성하세요)');
            });
            renderMapPins(list);
          });
        } else {
          mapAdapter.relayout();
          renderMapPins(list);
        }
      }
    }

    // PeerJS 교사용 호스트 시작
    // 방 코드가 바뀌면 기존 QR·링크와 방이 달라지므로 교사에게 반드시 알림
    var roomCodeChangedMsg = '';
    var hostPeer = null;
    var hostConns = [];
    function safeSend(conn, msg) {
      try { if (conn && conn.open) conn.send(msg); } catch (e) {}
    }
    function broadcastStatus() {
      hostConns.forEach(function (c) { safeSend(c, { type: 'status', closed: state.closed }); });
    }
    function startPeerHost() {
      var badge = el('connStatusBadge');
      if (typeof window.Peer !== 'function') {
        setTimeout(startPeerHost, 400);
        return;
      }
      var peer = new window.Peer('tong-padlet-' + state.roomCode);
      hostPeer = peer;
      peer.on('open', function () {
        if (roomCodeChangedMsg) {
          badge.textContent = roomCodeChangedMsg;
          badge.classList.remove('is-live');
        } else {
          badge.textContent = state.apiUrl
            ? ('실시간 방 ' + state.roomCode + ' + 구글 시트 연동')
            : ('실시간 방 ' + state.roomCode + ' 활성 (QR 참여 가능)');
          badge.classList.add('is-live');
        }
      });
      peer.on('connection', function (conn) {
        hostConns.push(conn);
        conn.on('open', function () { safeSend(conn, { type: 'status', closed: state.closed }); });
        conn.on('close', function () { hostConns = hostConns.filter(function (c) { return c !== conn; }); });
        conn.on('data', function (msg) {
          if (!msg || msg.type !== 'memo_add' || !msg.item) return;
          var item = sanitizeMemo(msg.item);
          if (!item) return;
          item.src = String(conn.peer || '').replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 80);
          delete item.pending;
          if ((item.did && state.blocked.indexOf(item.did) >= 0) || (item.src && state.blocked.indexOf(item.src) >= 0)) {
            safeSend(conn, { type: 'rejected', reason: 'blocked' });
            return;
          }
          if (state.closed) {
            safeSend(conn, { type: 'rejected', reason: 'closed' });
            return;
          }
          var now = Date.now();
          if (conn._lastMemoAt && now - conn._lastMemoAt < 2000) {
            safeSend(conn, { type: 'rejected', reason: 'too_fast' });
            return;
          }
          conn._lastMemoAt = now;
          if (state.approval) item.pending = true;
          if (!state.memos.some(function (m) { return m.id === item.id; })) {
            state.memos.unshift(item);
            persist();
            renderBoard();
            showToast((item.pending ? '검토 대기 메모 도착: ' : '새 메모 도착: ') + cleanAuthor(item));
          }
          safeSend(conn, { type: 'ack', id: item.id, pending: Boolean(item.pending) });
        });
      });
      peer.on('error', function (err) {
        if (err && err.type === 'unavailable-id') {
          var oldCode = state.roomCode;
          state.roomCode = String(Math.floor(100000 + Math.random() * 900000));
          persist();
          roomCodeChangedMsg = '⚠ 방 코드가 ' + oldCode + ' → ' + state.roomCode + '로 바뀌었습니다. QR·링크를 다시 공유해 주세요.';
          startPeerHost();
          showToast('방 코드가 ' + state.roomCode + '로 바뀌었습니다. 학생 참여 QR·링크를 다시 공유해 주세요.');
          renderQrModal();
        } else {
          badge.textContent = state.apiUrl ? '구글 시트 연동 모드' : '로컬 모드 (방 재연결 중)';
        }
      });
    }
    startPeerHost();

    // Google Apps Script 지터 폴링 (8~14초 분산, 동시 접속 부하 완화)
    async function syncFromSheet(silent) {
      if (!state.apiUrl) return;
      try {
        var url = state.apiUrl + (state.apiUrl.indexOf('?') >= 0 ? '&' : '?') + 'action=memo_list&boardId=' + encodeURIComponent(state.boardId);
        var res = await fetch(url);
        if (!res.ok) return;
        var data = await res.json();
        var rows = Array.isArray(data.memos) ? data.memos : (Array.isArray(data.rows) ? data.rows : []);
        var changed = false;
        if (rows.length) {
          rows.forEach(function (r) {
            var id = r.id || ('s_' + (r.ts || r.timestamp || '') + '_' + String(r.text || '').slice(0, 12));
            if (!state.memos.some(function (m) { return m.id === id; })) {
              var sm = sanitizeMemo({
                id: id,
                author: r.author || '익명',
                color: r.color || '#fef3c7',
                text: r.text || '',
                likes: Number(r.likes) || 0,
                ts: Number(r.ts) || Date.parse(r.ts || r.timestamp || '') || Date.now(),
                pending: state.approval
              });
              if (sm) { state.memos.unshift(sm); changed = true; }
            }
          });
          if (changed) { persist(); renderBoard(); }
        }
        if (!silent) showToast('시트에서 최신 메모를 불러왔습니다.');
      } catch (e) {}
    }
    function scheduleNextPoll() {
      clearTimeout(pollTimer);
      if (!state.apiUrl) return;
      var jitterMs = 8000 + Math.floor(Math.random() * 6000);
      pollTimer = setTimeout(function () {
        syncFromSheet(true).then(scheduleNextPoll);
      }, jitterMs);
    }
    if (state.apiUrl) { syncFromSheet(true); scheduleNextPoll(); }

    // ==================== 구글 로그인 & 직접 구글 시트 저장/불러오기/새 시트 ====================
    var GOOGLE_CLIENT_ID = '700015728284-ltijch3i38nttuvhejqj0hhnag8vonj0.apps.googleusercontent.com';
    var googleToken = '';
    var googleTokenExpiresAt = 0;
    var autoBackupTimer = null;
    var googleUser = null;
    try { googleUser = JSON.parse(localStorage.getItem('tong_padlet_guser_v1') || 'null'); } catch (e) {}
    var tokenClient = null;

    function updateGoogleUi() {
      var btn = el('googleLoginBtn');
      var sBtn = el('settingsGoogleLoginBtn');
      var stEl = el('googleAccountStatus');
      var infoEl = el('googleSheetLinkInfo');
      var openLk = el('openLinkedSheetLink');
      if (googleUser && googleUser.email) {
        var label = (googleUser.name || googleUser.email.split('@')[0]) + '님';
        if (btn) { btn.textContent = 'G ' + label; btn.classList.add('is-signed-in'); }
        if (sBtn) { sBtn.textContent = 'G ' + label + ' (재인증)'; sBtn.classList.add('is-signed-in'); }
        if (stEl) stEl.textContent = '구글 계정 연결됨: ' + googleUser.email;
      }
      if (state.sheetId) {
        var sUrl = 'https://docs.google.com/spreadsheets/d/' + state.sheetId + '/edit';
        if (infoEl) infoEl.textContent = '연결된 구글 시트 ID: ' + state.sheetId + ' (시트 저장/불러오기 가능)';
        if (openLk) { openLk.href = sUrl; openLk.style.display = 'inline-flex'; }
      } else {
        if (openLk) openLk.style.display = 'none';
      }
    }
    updateGoogleUi();

    // 자동 백업: 구글 로그인 + 연결된 시트가 있으면 보드가 바뀐 뒤 15초 후 시트에 자동 저장
    function scheduleAutoBackup() {
      clearTimeout(autoBackupTimer);
      if (!googleToken || !state.sheetId) return;
      autoBackupTimer = setTimeout(function () { saveBoardToGoogleSheet(true); }, 15000);
    }
    function updateBackupBadge() {
      var b = el('backupBadge');
      if (!b) return;
      var live = Boolean(googleToken) && Boolean(state.sheetId) && !(googleTokenExpiresAt && Date.now() > googleTokenExpiresAt);
      var count = state.memos.filter(function (m) { return !m.pending; }).length;
      var when = state.lastBackupAt ? new Date(state.lastBackupAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
      b.classList.remove('is-warn', 'is-ok');
      if (live) {
        b.textContent = '시트 자동 저장 켜짐' + (when ? ' · ' + when : '');
        b.classList.add('is-ok');
        b.title = '보드가 바뀌면 15초 뒤 연결된 구글 시트에 자동으로 저장합니다.';
      } else if (count && !state.lastBackupAt) {
        b.textContent = '백업 안 됨';
        b.classList.add('is-warn');
        b.title = '보드는 이 기기에만 저장되어 있습니다. 눌러서 구글 시트에 저장하세요. (앱을 지우거나 사이트 데이터를 지우면 사라집니다)';
      } else if (state.lastBackupAt) {
        b.textContent = '마지막 백업 ' + when;
        b.title = '눌러서 구글 시트에 다시 저장합니다. 구글 로그인 중에는 자동으로 저장됩니다.';
      } else {
        b.style.display = 'none';
        return;
      }
      b.style.display = 'inline-flex';
    }

    function requestGoogleToken(onSuccess) {
      if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
        showToast('구글 로그인 라이브러리를 불러오는 중입니다. 잠시 후 다시 눌러 주세요.');
        return;
      }
      if (!tokenClient) {
        tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: GOOGLE_CLIENT_ID,
          // 메모통이 만든 시트에만 접근하는 권한(drive.file). 내 다른 파일·시트에는 접근하지 않습니다.
          scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email',
          callback: async function (resp) {
            if (!resp || resp.error || !resp.access_token) {
              showToast('구글 로그인이 취소되었거나 도메인 승인 설정이 필요합니다.');
              return;
            }
            googleToken = resp.access_token;
            googleTokenExpiresAt = Date.now() + ((Number(resp.expires_in) || 3600) - 60) * 1000;
            try {
              var uRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                headers: { Authorization: 'Bearer ' + googleToken }
              });
              if (uRes.ok) {
                googleUser = await uRes.json();
                localStorage.setItem('tong_padlet_guser_v1', JSON.stringify(googleUser));
              }
            } catch (e) {}
            updateGoogleUi();
            updateBackupBadge();
            showToast('구글 계정으로 로그인되었습니다.');
            if (typeof tokenClient._afterAuth === 'function') {
              var fn = tokenClient._afterAuth;
              tokenClient._afterAuth = null;
              fn();
            }
          }
        });
      }
      tokenClient._afterAuth = onSuccess || null;
      tokenClient.requestAccessToken({ prompt: hasLiveToken() ? '' : 'consent' });
    }

    async function createGoogleSheetForBoard() {
      if (!hasLiveToken()) {
        requestGoogleToken(createGoogleSheetForBoard);
        return;
      }
      showToast('내 구글 드라이브에 새 메모보드 시트를 만드는 중...');
      try {
        var res = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + googleToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            properties: { title: '[메모통] ' + (state.title || '수업 메모보드') },
            sheets: [{ properties: { title: '메모보드' } }]
          })
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var data = await res.json();
        state.sheetId = data.spreadsheetId;
        persist();
        updateGoogleUi();
        await saveBoardToGoogleSheet();
      } catch (e) {
        showToast('새 구글 시트 생성 실패: 구글 로그인 권한을 확인해 주세요.');
      }
    }

    function hasLiveToken() {
      if (googleToken && googleTokenExpiresAt && Date.now() > googleTokenExpiresAt) googleToken = '';
      return Boolean(googleToken);
    }
    function sheetErrorMsg(e, fallback) {
      var msg = String((e && e.message) || '');
      if (/HTTP (403|404)/.test(msg)) return '이 시트에 접근할 수 없습니다. [연동 · 설정]에서 [새 구글 시트 만들기]를 눌러 새 시트를 연결해 주세요.';
      if (/HTTP 401/.test(msg)) { googleToken = ''; updateBackupBadge(); return '구글 로그인이 만료되었습니다. 다시 로그인해 주세요.'; }
      return fallback;
    }

    async function saveBoardToGoogleSheet(silent) {
      silent = silent === true;
      // 1) 구글 로그인 직접 시트 저장 우선
      if (hasLiveToken()) {
        if (!state.sheetId) {
          if (silent) return;
          await createGoogleSheetForBoard();
          return;
        }
        var values = [['ID', '작성자', '모둠', '색상', '내용', '좋아요', '시각']];
        publishedMemos().forEach(function (m) {
          values.push([
            m.id || '', m.author || '익명', m.group || '공통', m.color || '#fef3c7',
            m.text || '', String(m.likes || 0), m.ts ? new Date(m.ts).toISOString() : ''
          ]);
        });
        try {
          var clr = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + state.sheetId + '/values/A1:G5000:clear', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + googleToken }
          });
          if (!clr.ok) throw new Error('HTTP ' + clr.status);
          var res = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + state.sheetId + '/values/A1:G' + values.length + '?valueInputOption=RAW', {
            method: 'PUT',
            headers: { Authorization: 'Bearer ' + googleToken, 'Content-Type': 'application/json' },
            body: JSON.stringify({ values: values })
          });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          state.lastBackupAt = Date.now();
          persist(true);
          if (!silent) showToast('구글 시트에 메모 ' + (values.length - 1) + '건을 저장했습니다.');
        } catch (e) {
          var em = sheetErrorMsg(e, '구글 시트 저장 오류: 다시 로그인 후 시도해 주세요.');
          if (!silent) showToast(em);
          updateBackupBadge();
        }
        return;
      }
      if (silent) return;
      // 2) Apps Script 웹앱 URL이 연결되어 있으면 해당 시트로 전송
      if (state.apiUrl) {
        showToast('연결된 Apps Script 웹앱 시트에 동기화 중...');
        var pubList = publishedMemos();
        for (var i = 0; i < pubList.length; i++) {
          var m = pubList[i];
          try {
            await fetch(state.apiUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain;charset=utf-8' },
              body: JSON.stringify({ action: 'memo_add', boardId: state.boardId, author: m.author, color: m.color, text: m.text })
            });
          } catch (e) {}
        }
        showToast('Apps Script 시트 저장 요청을 완료했습니다.');
        return;
      }
      // 3) 미연결 시 구글 로그인 유도
      requestGoogleToken(function () { saveBoardToGoogleSheet(false); });
    }

    async function loadBoardFromGoogleSheet() {
      if (hasLiveToken() && state.sheetId) {
        try {
          var res = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + state.sheetId + '/values/A2:G5000', {
            headers: { Authorization: 'Bearer ' + googleToken }
          });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          var data = await res.json();
          var rows = Array.isArray(data.values) ? data.values : [];
          if (!rows.length) { showToast('시트에 저장된 메모가 없습니다.'); return; }
          var loaded = sanitizeMemoList(rows.map(function (r) {
            return {
              id: r[0] || uid(),
              author: r[1] || '익명',
              group: r[2] || '공통',
              color: r[3] || '#fef3c7',
              text: r[4] || '',
              likes: Number(r[5]) || 0,
              ts: r[6] ? Date.parse(r[6]) || Date.now() : Date.now()
            };
          }));
          state.memos = loaded.concat(pendingMemos()); // 검토 대기 메모는 그대로 둡니다
          persist(true);
          renderBoard();
          showToast('구글 시트에서 메모 ' + loaded.length + '건을 불러왔습니다.');
        } catch (e) {
          showToast(sheetErrorMsg(e, '구글 시트 불러오기 실패: 다시 로그인 후 시도해 주세요.'));
        }
        return;
      }
      if (state.apiUrl) {
        syncFromSheet(false);
        return;
      }
      requestGoogleToken(function () {
        if (state.sheetId) loadBoardFromGoogleSheet();
        else showToast('먼저 [연동 · 설정]에서 [새 구글 시트 만들기]를 누르거나 웹앱 URL을 입력해 주세요.');
      });
    }

    if (el('googleLoginBtn')) el('googleLoginBtn').addEventListener('click', function () { requestGoogleToken(); });
    if (el('settingsGoogleLoginBtn')) el('settingsGoogleLoginBtn').addEventListener('click', function () { requestGoogleToken(); });
    if (el('createNewGoogleSheetBtn')) el('createNewGoogleSheetBtn').addEventListener('click', function () { createGoogleSheetForBoard(); });
    if (el('sheetSaveBtn')) el('sheetSaveBtn').addEventListener('click', function () { saveBoardToGoogleSheet(false); });
    if (el('sheetLoadBtn')) el('sheetLoadBtn').addEventListener('click', loadBoardFromGoogleSheet);
    if (el('quickNewBoardBtn')) {
      el('quickNewBoardBtn').addEventListener('click', function () {
        var newId = 'b_' + Date.now().toString(36);
        location.href = location.origin + location.pathname + '?b=' + encodeURIComponent(newId);
      });
    }

    // 모달 열기/닫기
    function openModal(id) { el(id).classList.add('show'); }
    function closeModal(id) { el(id).classList.remove('show'); }
    document.querySelectorAll('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () { closeModal(b.getAttribute('data-close')); });
    });
    document.querySelectorAll('.tp-modal').forEach(function (m) {
      m.addEventListener('click', function (e) { if (e.target === m) m.classList.remove('show'); });
    });

    // 사용설명서 모달 & 카카오맵 API 매뉴얼 바로가기
    if (el('openManualBtn')) el('openManualBtn').addEventListener('click', function () { openModal('manualModal'); });
    if (el('openKakaoManualFromSettingsBtn')) {
      el('openKakaoManualFromSettingsBtn').addEventListener('click', function () {
        closeModal('settingsModal');
        openModal('manualModal');
      });
    }
    document.querySelectorAll('.tp-mnav-link').forEach(function (lnk) {
      lnk.addEventListener('click', function () {
        document.querySelectorAll('.tp-mnav-link').forEach(function (x) { x.classList.remove('active'); });
        lnk.classList.add('active');
      });
    });

    // 내 보드 보관함 (멀티 보드 전환 · 새 창 독립 열기 · JSON 백업/복구)
    function estimateStorageKb() {
      var bytes = 0;
      try {
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (k && k.indexOf('tong_padlet_') === 0) {
            bytes += (localStorage.getItem(k) || '').length * 2;
          }
        }
      } catch (e) {}
      return Math.max(1, Math.round(bytes / 1024));
    }

    function renderBoardsList() {
      var list = readIndex();
      el('boardsStorageStat').textContent = '저장된 보드 ' + list.length + ' / 30개 · 사용량 약 ' + estimateStorageKb() + 'KB / 5,000KB';
      var wrap = el('boardsListWrap');
      if (!list.length) {
        wrap.innerHTML = '<div style="padding:20px;text-align:center;color:#64748b;">저장된 보드가 없습니다.</div>';
        return;
      }
      wrap.innerHTML = list.map(function (b) {
        var isCur = b.id === state.localId;
        var dt = b.updatedAt ? new Date(b.updatedAt).toLocaleString('ko-KR') : '';
        return (
          '<div class="tp-board-row ' + (isCur ? 'active' : '') + '">' +
            '<div class="tp-board-info">' +
              '<b>' + esc(b.title) + (isCur ? ' (현재 열림)' : '') + '</b>' +
              '<small>메모 ' + (b.count || 0) + '건 · 방 코드 ' + esc(b.roomCode || '-') + ' · ' + esc(dt) + '</small>' +
            '</div>' +
            '<div class="tp-board-row-btns">' +
              (!isCur ? '<button type="button" class="tp-btn tp-btn-xs tp-btn-primary" data-open-board="' + esc(b.id) + '">열기</button>' : '') +
              '<button type="button" class="tp-btn tp-btn-xs" data-newwin-board="' + esc(b.id) + '" title="이 보드를 새 창으로 열기">새 창 ↗</button>' +
              (list.length > 1 && !isCur ? '<button type="button" class="tp-btn tp-btn-xs tp-btn-danger-outline" data-del-board="' + esc(b.id) + '">삭제</button>' : '') +
            '</div>' +
          '</div>'
        );
      }).join('');

      wrap.querySelectorAll('[data-open-board]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var id = btn.getAttribute('data-open-board');
          location.href = location.origin + location.pathname + '?b=' + encodeURIComponent(id);
        });
      });
      wrap.querySelectorAll('[data-newwin-board]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var id = btn.getAttribute('data-newwin-board');
          window.open(location.origin + location.pathname + '?b=' + encodeURIComponent(id), '_blank', 'noopener,noreferrer');
        });
      });
      wrap.querySelectorAll('[data-del-board]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var id = btn.getAttribute('data-del-board');
          if (!confirm('이 보드를 로컬 보관함에서 삭제할까요?')) return;
          try { localStorage.removeItem(BOARD_PREFIX + id); } catch (e) {}
          writeIndex(readIndex().filter(function (x) { return x.id !== id; }));
          renderBoardsList();
          showToast('보드를 삭제했습니다.');
        });
      });
    }

    if (el('openBoardsBtn')) {
      el('openBoardsBtn').addEventListener('click', function () {
        persist();
        renderBoardsList();
        openModal('boardsModal');
      });
    }
    if (el('createNewBoardBtn')) {
      el('createNewBoardBtn').addEventListener('click', function () {
        var newId = 'b_' + Date.now().toString(36);
        location.href = location.origin + location.pathname + '?b=' + encodeURIComponent(newId);
      });
    }
    if (el('openNewWinBoardBtn')) {
      el('openNewWinBoardBtn').addEventListener('click', function () {
        var newId = 'b_' + Date.now().toString(36);
        window.open(location.origin + location.pathname + '?b=' + encodeURIComponent(newId), '_blank', 'noopener,noreferrer');
        showToast('독립된 새 보드 창을 열었습니다.');
      });
    }
    if (el('exportBoardJsonBtn')) {
      el('exportBoardJsonBtn').addEventListener('click', function () {
        var json = JSON.stringify({
          app: 'tong-padlet',
          exportedAt: new Date().toISOString(),
          title: state.title,
          layout: state.layout,
          groupCount: state.groupCount,
          memos: publishedMemos()
        }, null, 2);
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8;' }));
        a.download = (state.title || '메모통') + '-백업.json';
        a.click();
        state.lastBackupAt = Date.now();
        persist(true);
        showToast('현재 보드를 JSON 백업 파일로 저장했습니다.');
      });
    }
    if (el('importBoardJsonInput')) {
      el('importBoardJsonInput').addEventListener('change', function () {
        var f = this.files && this.files[0];
        if (!f) return;
        var fr = new FileReader();
        fr.onload = function () {
          try {
            var parsed = JSON.parse(fr.result);
            if (!parsed || !Array.isArray(parsed.memos)) throw new Error('invalid');
            state.title = parsed.title || state.title;
            state.layout = parsed.layout || state.layout;
            state.groupCount = parsed.groupCount || state.groupCount;
            state.memos = sanitizeMemoList(parsed.memos);
            el('boardTitleInput').value = state.title;
            el('groupCountSelect').value = String(state.groupCount);
            persist();
            renderBoard();
            closeModal('boardsModal');
            showToast('백업 파일에서 메모 ' + state.memos.length + '건을 복구했습니다.');
          } catch (e) {
            showToast('올바른 메모통 백업(.json) 파일이 아닙니다.');
          }
        };
        fr.readAsText(f);
        this.value = '';
      });
    }

    // 이벤트 바인딩
    el('boardTitleInput').addEventListener('input', function () { state.title = this.value; persist(); });
    el('searchInput').addEventListener('input', function () { state.search = this.value; renderBoard(); });
    el('groupCountSelect').addEventListener('change', function () { state.groupCount = parseInt(this.value, 10) || 4; persist(); renderBoard(); });

    document.querySelectorAll('.tp-mode-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        state.layout = b.getAttribute('data-layout');
        persist();
        renderBoard();
      });
    });

    function openCompose(withLoc) {
      var sel = el('compGroup');
      sel.innerHTML = '<option value="공통">공통 / 미지정</option>';
      for (var g = 1; g <= state.groupCount; g++) {
        sel.innerHTML += '<option value="' + g + '모둠">' + g + '모둠</option>';
      }
      if (withLoc && pendingLoc) {
        el('compLocRow').style.display = 'flex';
        el('compLocLabel').textContent = pendingLoc.place;
      } else {
        el('compLocRow').style.display = 'none';
      }
      el('compText').value = '';
      openModal('composeModal');
      setTimeout(function () { el('compText').focus(); }, 60);
    }

    bindTextOnlyAndLiveLinks(el('compText'), el('compLinkPreview'), showToast);

    el('openComposeBtn').addEventListener('click', function () { openCompose(state.layout === 'map' && Boolean(pendingLoc)); });
    el('mapAddNoteBtn').addEventListener('click', function () {
      if (!pendingLoc) { showToast('먼저 지도를 클릭하거나 장소를 검색해 위치를 선택해 주세요.'); return; }
      openCompose(true);
    });

    document.querySelectorAll('#compColorRow .tp-swatch').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('#compColorRow .tp-swatch').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        compColor = b.getAttribute('data-color') || '#fef3c7';
      });
    });

    el('compSaveBtn').addEventListener('click', function () {
      var text = (el('compText').value || '').trim();
      var author = (el('compAuthor').value || '').trim() || '선생님';
      var grp = el('compGroup').value || '공통';
      if (!text) { showToast('메모 내용을 입력해 주세요.'); return; }
      var finalText = (el('compLocRow').style.display !== 'none' && pendingLoc) ? encodeMapTag(text, pendingLoc) : text;
      var item = {
        id: uid(),
        author: grp !== '공통' ? ('[' + grp + '] ' + author) : author,
        group: grp,
        color: compColor,
        text: finalText,
        likes: 0,
        ts: Date.now()
      };
      state.memos.unshift(item);
      persist();
      closeModal('composeModal');
      renderBoard();
      showToast('메모를 게시했습니다.');
    });

    // 지도 검색
    async function runTeacherMapSearch() {
      var q = (el('mapSearchInput').value || '').trim();
      if (!q || !mapAdapter) return;
      var box = el('mapSearchResults');
      box.style.display = 'block';
      box.innerHTML = '<div class="tp-map-res-item">검색 중...</div>';
      var list = await mapAdapter.searchPlaces(q);
      if (!list.length) { box.innerHTML = '<div class="tp-map-res-item">검색 결과가 없습니다.</div>'; return; }
      box.innerHTML = '';
      list.forEach(function (it) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'tp-map-res-item';
        b.innerHTML = '<b>' + esc(it.place) + '</b><small>' + esc(it.address) + '</small>';
        b.addEventListener('click', function () {
          pendingLoc = { lat: it.lat, lng: it.lng, place: it.place };
          mapAdapter.setTempPin(it.lat, it.lng);
          mapAdapter.setCenter(it.lat, it.lng, 4);
          box.style.display = 'none';
          showToast('위치 선택: ' + it.place);
        });
        box.appendChild(b);
      });
    }
    el('mapSearchBtn').addEventListener('click', runTeacherMapSearch);
    el('mapSearchInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); runTeacherMapSearch(); } });

    // QR 학생 참여 모달 (방 코드가 바뀌면 QR·링크도 새로 그려야 함)
    function renderQrModal() {
      var base = location.origin + location.pathname;
      var q = new URLSearchParams();
      q.set('join', '1');
      q.set('room', state.roomCode);
      q.set('title', state.title);
      q.set('mode', state.layout);
      if (state.layout === 'columns') q.set('groups', String(state.groupCount));
      if (state.apiUrl) { q.set('api', state.apiUrl); q.set('board', state.boardId); }
      if (state.layout === 'map' && state.kakaoKey) q.set('kkey', state.kakaoKey);
      var joinUrl = base + '?' + q.toString();

      el('qrRoomCodeText').textContent = state.roomCode;
      el('qrJoinUrlInput').value = joinUrl;
      var wrap = el('qrCanvasWrap');
      wrap.innerHTML = '';
      if (typeof window.qrcode === 'function') {
        var qr = window.qrcode(0, 'M');
        qr.addData(joinUrl);
        qr.make();
        wrap.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2 });
      }
    }
    el('openQrBtn').addEventListener('click', function () {
      // 새 QR을 확인했으면 방 코드 변경 안내를 해제하고 상태 배지를 정상으로 복원
      if (roomCodeChangedMsg) {
        roomCodeChangedMsg = '';
        var badge = el('connStatusBadge');
        badge.textContent = state.apiUrl
          ? ('실시간 방 ' + state.roomCode + ' + 구글 시트 연동')
          : ('실시간 방 ' + state.roomCode + ' 활성 (QR 참여 가능)');
        badge.classList.add('is-live');
      }
      renderQrModal();
      openModal('qrModal');
    });

    el('copyJoinUrlBtn').addEventListener('click', function () {
      navigator.clipboard.writeText(el('qrJoinUrlInput').value).then(function () {
        showToast('학생 참여 링크를 복사했습니다.');
      });
    });

    // 설정 모달
    el('openSettingsBtn').addEventListener('click', function () {
      el('apiUrlInput').value = state.apiUrl;
      el('boardIdInput').value = state.boardId;
      el('kakaoKeyInput').value = state.kakaoKey;
      openModal('settingsModal');
    });
    el('saveSettingsBtn').addEventListener('click', function () {
      state.apiUrl = (el('apiUrlInput').value || '').trim();
      state.boardId = (el('boardIdInput').value || '').trim() || 'class-default';
      state.kakaoKey = (el('kakaoKeyInput').value || '').trim();
      try { localStorage.setItem(KAKAO_STORAGE_KEY, state.kakaoKey); } catch (e) {}
      persist();
      mapAdapter = null;
      closeModal('settingsModal');
      renderBoard();
      if (state.apiUrl) { syncFromSheet(false); scheduleNextPoll(); }
      showToast('설정을 저장했습니다.');
    });

    // A4 PDF 보고서 출력
    el('exportPdfBtn').addEventListener('click', function () {
      var list = publishedMemos();
      var now = new Date().toLocaleString('ko-KR');
      var modeLabel = state.layout === 'map' ? '지도 보드' : (state.layout === 'columns' ? '모둠 칼럼' : '담벼락');
      var rep = el('printReport');
      rep.innerHTML =
        '<div class="tp-rep-head">' +
          '<h1>' + esc(state.title) + '</h1>' +
          '<div class="tp-rep-meta">' +
            '<span>출력 일시: ' + esc(now) + '</span>' +
            '<span>보드 유형: ' + esc(modeLabel) + '</span>' +
            '<span>총 메모 수: ' + list.length + '건</span>' +
          '</div>' +
        '</div>' +
        '<div class="tp-rep-grid">' +
          (list.length ? list.map(function (m) {
            var p = parseMapTag(m.text);
            return (
              '<div class="tp-rep-card" style="background:' + esc(m.color || '#ffffff') + '">' +
                '<div class="tp-rep-card-head"><span>' + esc(m.author || '익명') + '</span><span>♥ ' + (m.likes || 0) + '</span></div>' +
                '<div class="tp-rep-card-body">' + esc(p.cleanText) + '</div>' +
                (p.place ? '<div class="tp-rep-card-loc">위치: ' + esc(p.place) + '</div>' : '') +
              '</div>'
            );
          }).join('') : '<p>등록된 메모가 없습니다.</p>') +
        '</div>';
      window.print();
    });

    // CSV 저장
    el('exportCsvBtn').addEventListener('click', function () {
      var pubList = publishedMemos();
      if (!pubList.length) { showToast('내보낼 메모가 없습니다.'); return; }
      var rows = [['작성자', '모둠', '내용', '지도위치', '좋아요', '시각']];
      pubList.forEach(function (m) {
        var p = parseMapTag(m.text);
        rows.push([
          cleanAuthor(m), extractGroup(m), p.cleanText, p.place,
          String(m.likes || 0), m.ts ? new Date(m.ts).toLocaleString('ko-KR') : ''
        ]);
      });
      var csv = '\uFEFF' + rows.map(function (r) {
        return r.map(function (c) { return '"' + String(c || '').replace(/"/g, '""') + '"'; }).join(',');
      }).join('\r\n');
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (state.title || '메모통') + '.csv';
      a.click();
    });

    // 샘플 채우기 & 전체 비우기
    el('fillDemoBtn').addEventListener('click', function () {
      if (!confirm('수업 샘플 메모 4건을 보드에 채울까요?')) return;
      var samples = [
        { author: '[1모둠] 김민수', group: '1모둠', color: '#fef3c7', text: '경복궁 근정전의 비례와 대칭 구조를 사진으로 조사했습니다. [[MAP:37.579617,126.977041|경복궁]]', likes: 5 },
        { author: '[2모둠] 이서연', group: '2모둠', color: '#dbeafe', text: '남산서울타워에서 바라본 한강 교량의 포물선 아치 구조를 정리했어요. [[MAP:37.551169,126.988227|남산서울타워]]', likes: 8 },
        { author: '[3모둠] 박지훈', group: '3모둠', color: '#dcfce7', text: '조건부 확률을 날씨 예보와 의료 검사 사례로 비교해 보니 이해가 쉬웠습니다.', likes: 4 },
        { author: '[4모둠] 최유진', group: '4모둠', color: '#fce7f3', text: '다음 시간에는 모둠별로 발표 자료를 3분씩 공유하면 좋겠습니다!', likes: 6 }
      ];
      samples.forEach(function (s) {
        state.memos.unshift({ id: uid(), author: s.author, group: s.group, color: s.color, text: s.text, likes: s.likes, ts: Date.now() });
      });
      persist();
      renderBoard();
      showToast('수업 샘플 메모 4건을 채웠습니다.');
    });

    el('clearAllBtn').addEventListener('click', function () {
      if (!state.memos.length) return;
      if (!confirm('현재 보드의 메모를 모두 비울까요?')) return;
      state.memos = [];
      persist();
      renderBoard();
      showToast('보드를 비웠습니다.');
    });

    el('refreshBtn').addEventListener('click', function () {
      if (state.apiUrl) syncFromSheet(false);
      else showToast('현재 실시간 P2P 방(' + state.roomCode + ')이 자동 동기화 중입니다.');
    });

    // ==================== 학생 메모 관리: 승인 후 게시 · 참여 닫기 · 검토 대기 · 차단 해제 ====================
    function updateModerationUi() {
      var ab = el('approvalToggleBtn');
      var cb = el('closeJoinBtn');
      var pb = el('openPendingBtn');
      var pc = pendingMemos().length;
      if (ab) {
        ab.textContent = state.approval ? '승인 후 게시: 켬' : '승인 후 게시: 끔';
        ab.classList.toggle('is-on', state.approval);
        ab.setAttribute('aria-pressed', state.approval ? 'true' : 'false');
      }
      if (cb) {
        cb.textContent = state.closed ? '참여 다시 열기' : '참여 닫기';
        cb.classList.toggle('is-on', state.closed);
        cb.setAttribute('aria-pressed', state.closed ? 'true' : 'false');
      }
      if (pb) {
        pb.textContent = '검토 대기 ' + pc;
        pb.style.display = (state.approval || pc) ? 'inline-flex' : 'none';
        pb.classList.toggle('has-items', pc > 0);
      }
    }
    function renderPendingList() {
      var wrap = el('pendingList');
      if (!wrap) return;
      var list = pendingMemos();
      el('approveAllBtn').disabled = !list.length;
      if (!list.length) {
        wrap.innerHTML = '<div class="tp-empty" style="padding:20px;">검토를 기다리는 메모가 없습니다.</div>';
      } else {
        wrap.innerHTML = list.map(function (m) {
          var p = parseMapTag(m.text);
          return (
            '<div class="tp-pending-row" style="border-left-color:' + esc(m.color) + '">' +
              '<div class="tp-pending-txt"><b>' + esc(cleanAuthor(m)) + '</b>' +
                (extractGroup(m) !== '공통' ? ' <small>' + esc(extractGroup(m)) + '</small>' : '') +
                '<p>' + esc(p.cleanText) + '</p>' + (p.place ? '<small>위치: ' + esc(p.place) + '</small>' : '') +
              '</div>' +
              '<div class="tp-pending-btns">' +
                '<button type="button" class="tp-btn tp-btn-xs tp-btn-primary" data-approve="' + esc(m.id) + '">승인</button>' +
                '<button type="button" class="tp-btn tp-btn-xs" data-reject="' + esc(m.id) + '">지우기</button>' +
                ((m.did || m.src) ? '<button type="button" class="tp-btn tp-btn-xs tp-btn-danger-outline" data-block="' + esc(m.id) + '">차단</button>' : '') +
              '</div>' +
            '</div>'
          );
        }).join('');
      }
      wrap.querySelectorAll('[data-approve]').forEach(function (b) {
        b.addEventListener('click', function () {
          var t = state.memos.find(function (x) { return x.id === b.getAttribute('data-approve'); });
          if (t) { delete t.pending; persist(); renderBoard(); renderPendingList(); }
        });
      });
      wrap.querySelectorAll('[data-reject]').forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-reject');
          state.memos = state.memos.filter(function (x) { return x.id !== id; });
          persist(); renderBoard(); renderPendingList();
        });
      });
      wrap.querySelectorAll('[data-block]').forEach(function (b) {
        b.addEventListener('click', function () { blockMemoSender(b.getAttribute('data-block')); });
      });
    }
    function renderBlockedInfo() {
      var box = el('blockedInfo');
      if (!box) return;
      if (!state.blocked.length) { box.style.display = 'none'; return; }
      box.style.display = 'flex';
      el('blockedCountText').textContent = '이 보드에서 차단한 학생 기기 ' + state.blocked.length + '대';
    }
    if (el('approvalToggleBtn')) {
      el('approvalToggleBtn').addEventListener('click', function () {
        state.approval = !state.approval;
        persist(true);
        renderBoard();
        showToast(state.approval ? '이제 학생 메모는 선생님이 승인한 뒤 보드에 올라갑니다.' : '학생 메모가 바로 보드에 올라갑니다.');
      });
    }
    if (el('closeJoinBtn')) {
      el('closeJoinBtn').addEventListener('click', function () {
        state.closed = !state.closed;
        broadcastStatus();
        renderBoard();
        showToast(state.closed ? '학생 메모 받기를 닫았습니다.' : '학생 메모 받기를 다시 열었습니다.');
      });
    }
    if (el('openPendingBtn')) {
      el('openPendingBtn').addEventListener('click', function () { renderPendingList(); openModal('pendingModal'); });
    }
    if (el('approveAllBtn')) {
      el('approveAllBtn').addEventListener('click', function () {
        state.memos.forEach(function (m) { delete m.pending; });
        persist(); renderBoard(); renderPendingList();
        showToast('검토 대기 메모를 모두 올렸습니다.');
      });
    }
    if (el('unblockAllBtn')) {
      el('unblockAllBtn').addEventListener('click', function () {
        if (!confirm('이 보드에서 차단한 학생 기기를 모두 풀까요?')) return;
        state.blocked = [];
        persist(true);
        renderBlockedInfo();
        showToast('차단을 모두 풀었습니다.');
      });
    }
    if (el('backupBadge')) {
      el('backupBadge').addEventListener('click', function () { saveBoardToGoogleSheet(false); });
    }
    if (el('openBoardsBtn')) el('openBoardsBtn').addEventListener('click', renderBlockedInfo);
    setInterval(updateBackupBadge, 60000);
    updateBackupBadge();

    renderBoard();
  }
})();
