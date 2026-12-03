/* 코피 Phase 1 웹 시제품 — 앱 로직 */
(function () {
  'use strict';

  window.__coPiErrors = [];
  window.addEventListener('error', function (e) {
    window.__coPiErrors.push(String((e && e.message) || 'error'));
  });
  window.addEventListener('unhandledrejection', function (e) {
    window.__coPiErrors.push('promise:' + String(e && e.reason));
  });

  var D = window.COPI;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  // 390px 고정 프레임 검증 모드 (?frame=390)
  try {
    var params = new URLSearchParams(window.location.search);
    if (params.get('frame') === '390') document.documentElement.classList.add('frame390');
  } catch (e) { /* 구형 브라우저 */ }

  /* ---------------- 유틸 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(sec) {
    if (!isFinite(sec)) return '--:--';
    var m = Math.floor(sec / 60);
    var s = sec - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  }
  function fmtDate(iso) {
    var d = parseISO(iso);
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
  }
  function fmtDateFull(iso) {
    var d = parseISO(iso);
    var w = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + w + ')';
  }
  function parseISO(iso) {
    var p = String(iso).slice(0, 10).split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }
  function isoOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function todayISO() { return isoOf(new Date()); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function hashStr(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 16777619) >>> 0; }
    return h >>> 0;
  }
  function seeded(seed) {
    var x = Math.sin(seed * 12.9898) * 43758.5453;
    return x - Math.floor(x);
  }

  /* ---------------- 상태 ---------------- */
  var STORE = 'copi.phase1.prototype.v1';

  function defaultState() {
    return {
      vehicle: 'car',
      bikeModel: '',
      sound: 'signature',
      courseId: 'bugak',
      dir: 'A',
      laps: D.seedLaps.map(function (l) { return Object.assign({}, l); }),
      diary: D.seedDiary.map(function (d) { return Object.assign({}, d); }),
      myCourses: ['bugak', 'yumyeong', 'jungmisan'],
      customCourses: [],
      savedEvents: [],
      adSlots: 0,
      recapCourse: 'bugak',
      recapDir: 'A'
    };
  }

  var state = load();

  function load() {
    var base = defaultState();
    try {
      var raw = localStorage.getItem(STORE);
      if (!raw) return base;
      var saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') return base;
      Object.keys(base).forEach(function (k) {
        if (saved[k] !== undefined) base[k] = saved[k];
      });
      if (!Array.isArray(base.myCourses) || !base.myCourses.length) base.myCourses = ['bugak', 'yumyeong', 'jungmisan'];
      return base;
    } catch (e) { return base; }
  }
  var saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* 저장 불가 환경 */ }
    }, 120);
  }

  /* ---------------- 코스 헬퍼 ---------------- */
  function allCourses() { return D.courses.concat(state.customCourses || []); }
  function courseById(id) {
    var list = allCourses();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function mirrorCorners(corners) {
    return corners.slice().reverse().map(function (c) {
      return {
        dir: c.dir === '좌' ? '우' : '좌',
        grade: c.grade,
        v: Math.max(24, c.v - 4),
        brake: c.brake,
        gear: c.grade === '급' ? '2단' : c.gear,
        note: c.note ? c.note + ' · 역방향' : '역방향'
      };
    });
  }
  function getCorners(course, dir) {
    if (!course) return [];
    if (dir === 'AP') return mirrorCorners(course.corners || []);
    return course.corners || [];
  }
  function dirLabel(dir) { return dir === 'AP' ? '역방향 A′' : '정방향 A'; }
  function dirShort(dir) { return dir === 'AP' ? 'A′' : 'A'; }
  function lapsFor(courseId, dir) {
    return (state.laps || [])
      .filter(function (l) { return l.courseId === courseId && l.dir === dir; })
      .sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
  }
  function bestOf(laps) {
    if (!laps.length) return null;
    return laps.reduce(function (m, l) { return (!m || l.sec < m.sec) ? l : m; }, null);
  }
  function cornerFrac(i, n) { return n <= 1 ? 0.5 : 0.05 + (i + 0.5) * 0.9 / n; }

  /* ---------------- 경로 지오메트리 ---------------- */
  function smoothPath(pts) {
    if (!pts || pts.length < 2) return '';
    var d = 'M ' + pts[0][0] + ' ' + pts[0][1];
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[i - 1] || pts[i];
      var p1 = pts[i];
      var p2 = pts[i + 1];
      var p3 = pts[i + 2] || pts[i + 1];
      var c1x = p1[0] + (p2[0] - p0[0]) / 6;
      var c1y = p1[1] + (p2[1] - p0[1]) / 6;
      var c2x = p2[0] - (p3[0] - p1[0]) / 6;
      var c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += ' C ' + c1x.toFixed(2) + ' ' + c1y.toFixed(2) + ', ' + c2x.toFixed(2) + ' ' + c2y.toFixed(2) + ', ' + p2[0] + ' ' + p2[1];
    }
    return d;
  }
  function pointAt(pts, t) {
    t = clamp(t, 0, 1);
    var segs = [], total = 0;
    for (var i = 0; i < pts.length - 1; i++) {
      var dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1];
      var len = Math.sqrt(dx * dx + dy * dy);
      segs.push(len); total += len;
    }
    var target = total * t, acc = 0;
    for (var j = 0; j < segs.length; j++) {
      if (acc + segs[j] >= target || j === segs.length - 1) {
        var f = segs[j] ? (target - acc) / segs[j] : 0;
        return [pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f];
      }
      acc += segs[j];
    }
    return pts[pts.length - 1];
  }

  var mapSeq = 0;
  function mapSvg(course, dir, opts) {
    opts = opts || {};
    if (!course) return '';
    var pts = dir === 'AP' ? course.shape.slice().reverse() : course.shape.slice();
    var route = smoothPath(pts);
    var corners = getCorners(course, dir);
    var n = corners.length;
    var uid = 'm' + (++mapSeq);
    var dots = '';
    corners.forEach(function (c, i) {
      if (opts.dots === false) return;
      var p = pointAt(pts, cornerFrac(i, n));
      dots += '<circle class="corner-dot' + (c.grade === '급' ? ' hard' : '') + '" cx="' + p[0].toFixed(2) + '" cy="' + p[1].toFixed(2) + '" r="' + (opts.bigDots ? 1.5 : 1.2) + '"/>';
      if (opts.numbers) {
        dots += '<text class="corner-num" x="' + p[0].toFixed(2) + '" y="' + (p[1] - 2.2).toFixed(2) + '" text-anchor="middle">' + (i + 1) + '</text>';
      }
    });
    var s = pointAt(pts, 0), e = pointAt(pts, 1);
    var contours =
      '<g>' +
      '<ellipse class="contour" cx="24" cy="38" rx="30" ry="17" transform="rotate(-14 24 38)"/>' +
      '<ellipse class="contour" cx="24" cy="38" rx="22" ry="12" transform="rotate(-14 24 38)"/>' +
      '<ellipse class="contour" cx="74" cy="20" rx="26" ry="14" transform="rotate(12 74 20)"/>' +
      '<ellipse class="contour" cx="74" cy="20" rx="18" ry="9" transform="rotate(12 74 20)"/>' +
      '<ellipse class="contour" cx="52" cy="52" rx="34" ry="12" transform="rotate(-4 52 52)"/>' +
      '<path class="contour" d="M0 44 Q 26 36 52 44 T 100 40"/>' +
      '</g>';
    var car = opts.drive ? '<circle id="carDot" class="car-dot" cx="' + s[0] + '" cy="' + s[1] + '" r="2.2" fill="#c9f250"/>' : '';
    var prog = opts.drive ? '<path id="progPath" class="prog-line" d="' + route + '" pathLength="100" stroke-dasharray="0 100"/>' : '';
    var pins = opts.drive ? '<g id="pinLayer"></g>' : '';
    return (
      '<svg class="map-svg" viewBox="0 0 100 60" preserveAspectRatio="xMidYMid meet" role="img" aria-label="' + esc(course.name + ' ' + dirLabel(dir) + ' 경로') + '">' +
      '<defs><linearGradient id="' + uid + '" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#8fe23c"/><stop offset="0.55" stop-color="#c9f250"/><stop offset="1" stop-color="#e8ff9a"/></linearGradient></defs>' +
      contours +
      '<path class="route-ghost" d="' + route + '"/>' +
      '<path class="route" d="' + route + '" stroke="url(#' + uid + ')"/>' +
      dots + prog + pins + car +
      '<circle class="start-mark" cx="' + s[0] + '" cy="' + s[1] + '" r="1.9"/>' +
      '<circle class="end-mark" cx="' + e[0] + '" cy="' + e[1] + '" r="1.4" opacity="0.75"/>' +
      '</svg>'
    );
  }

  /* ---------------- 공통 UI ---------------- */
  var toastEl = $('#toast');
  var toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-on'); }, 2400);
  }

  var scrim = $('#scrim');
  var sheet = $('#sheet');
  var sheetBody = $('#sheetBody');

  function openSheet(html, onMount) {
    sheetBody.innerHTML = '<button type="button" class="sheet-close" data-close aria-label="닫기">✕</button>' + html;
    scrim.hidden = false;
    sheet.classList.add('is-open');
    sheet.setAttribute('aria-hidden', 'false');
    $$('[data-close]', sheetBody).forEach(function (b) { b.addEventListener('click', closeSheet); });
    if (onMount) onMount(sheetBody);
  }
  function closeSheet() {
    sheet.classList.remove('is-open');
    sheet.setAttribute('aria-hidden', 'true');
    scrim.hidden = true;
  }
  scrim.addEventListener('click', function () { closeSheet(); });

  var overlay = $('#overlay');
  var overlayHead = $('#overlayHead');
  var overlayBody = $('#overlayBody');
  var overlayStack = [];

  function openOverlay(cfg, onMount) {
    overlayStack.push(cfg.key || 'x');
    overlayHead.innerHTML =
      '<button type="button" class="back-btn" id="overlayBack" aria-label="뒤로">' +
      '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
      '<h2>' + esc(cfg.title) + (cfg.sub ? '<span class="oh-sub">' + esc(cfg.sub) + '</span>' : '') + '</h2>' +
      (cfg.action || '');
    overlayBody.innerHTML = cfg.body || '';
    overlay.classList.remove('is-hidden');
    void overlay.offsetWidth;
    overlay.classList.add('is-open');
    overlay.setAttribute('aria-hidden', 'false');
    $('#overlayBack').addEventListener('click', closeOverlay);
    if (onMount) onMount(overlayBody, overlayHead);
  }
  function closeOverlay() {
    overlayStack.pop();
    overlay.classList.remove('is-open');
    overlay.setAttribute('aria-hidden', 'true');
    setTimeout(function () {
      if (!overlay.classList.contains('is-open')) {
        overlayBody.innerHTML = '';
        overlayHead.innerHTML = '';
        overlay.classList.add('is-hidden');
      }
    }, 320);
  }

  function seg(dir, dataAttr) {
    return (
      '<div class="seg">' +
      '<button type="button" class="' + (dir === 'A' ? 'is-on' : '') + '" data-' + dataAttr + '="A">' +
      '<b>' + dirShort('A') + '</b> 정방향</button>' +
      '<button type="button" class="' + (dir === 'AP' ? 'is-on' : '') + '" data-' + dataAttr + '="AP">' +
      '<b>' + dirShort('AP') + '</b> 역방향</button>' +
      '</div>'
    );
  }

  /* ---------------- 헤더 / 차량 ---------------- */
  var vehicleChip = $('#vehicleChip');
  var vehicleLabel = $('#vehicleChipLabel');
  var bikeBanner = $('#bikeBanner');

  function applyVehicle() {
    var bike = state.vehicle === 'bike';
    vehicleChip.classList.toggle('is-bike', bike);
    vehicleLabel.textContent = bike ? '바이크' : 'M340i';
    bikeBanner.hidden = !bike;
    save();
  }

  vehicleChip.addEventListener('click', openVehicleSheet);
  $('#bikeBannerMore').addEventListener('click', openVehicleSheet);
  $('#phaseChip').addEventListener('click', openPhaseSheet);

  function openVehicleSheet() {
    var bike = state.vehicle === 'bike';
    var pick = state.vehicle;
    var html =
      '<h3 class="sheet-title">차 / 바이크 프로필</h3>' +
      '<p class="sheet-sub">Phase 1은 최소 뼈대만 둡니다. 바이크를 골라도 코스·캘린더·사진 일기는 그대로 쓸 수 있어요.</p>' +
      '<div class="seg" id="vehSeg">' +
      '<button type="button" class="' + (bike ? '' : 'is-on') + '" data-veh="car">자동차</button>' +
      '<button type="button" class="' + (bike ? 'is-on' : '') + '" data-veh="bike">바이크</button>' +
      '</div>' +
      '<div id="vehBody"></div>';
    openSheet(html, function (root) {
      var body = $('#vehBody', root);
      function draw() {
        if (pick === 'bike') {
          body.innerHTML =
            '<div class="opt-row is-on" style="margin-top:12px">' +
            '<div class="opt-ico"><svg viewBox="0 0 24 24"><circle cx="5.5" cy="16.5" r="3.4" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="18.5" cy="16.5" r="3.4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M5.5 16.5l4-7h5l4 7M9.5 9.5h5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></div>' +
            '<div class="opt-body"><b>' + (state.bikeModel ? esc(state.bikeModel) : '내 바이크 · 미등록') + '</b><span>바이크 계정 · 주행 입력은 핸들바 BT 리모컨 중심 (Phase 2)</span></div>' +
            '<span class="opt-check">✓</span></div>' +
            '<div class="field"><label for="bikeName">바이크 모델</label><input id="bikeName" type="text" placeholder="예: 닌자 400" value="' + esc(state.bikeModel || '') + '"></div>' +
            '<div class="note-box" style="margin-top:12px">' +
            '<b>바이크 주행 물리는 아직 심레이싱 세계에서 제대로 구현이 덜 되어 있어 바이크 시뮬레이션은 제공되지 않습니다.</b><br>' +
            '코너 순서·시야 등 코스를 미리 익히려는 목적이시라면 맵 제작 후 심차(자동차)로 돌아보실 수 있습니다.' +
            '</div>' +
            '<p class="sheet-sub" style="margin-top:10px;margin-bottom:0">바이크 맵 제작은 Phase 2-1에서 열립니다. Phase 1에는 이 안내와 최소 프로필만 둡니다.</p>' +
            '<button type="button" class="btn btn-primary btn-block" id="bikeSave" style="margin-top:14px">바이크 프로필로 전환</button>';
          var inp = $('#bikeName', body);
          $('#bikeSave', body).addEventListener('click', function () {
            state.bikeModel = inp.value.trim();
            state.vehicle = 'bike';
            applyVehicle();
            closeSheet();
            renderAll();
            toast('바이크 프로필로 전환했어요 · 심차는 자동차로 안내합니다');
          });
        } else {
          body.innerHTML =
            '<div class="opt-row is-on" style="margin-top:12px">' +
            '<div class="opt-ico"><svg viewBox="0 0 24 24"><path d="M3 15l1.6-4.4A3 3 0 017.4 8.5h9.2a3 3 0 012.8 1.9L21 15M3 15h18v3.2h-2.2M3 15v3.2h2.2M7.6 18.2a1.8 1.8 0 103.6 0M16.4 18.2a1.8 1.8 0 10-3.6 0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></div>' +
            '<div class="opt-body"><b>BMW M340i xDrive Touring</b><span>내연 · 5Hz GPS + 6축 IMU · 기본 차량</span></div>' +
            '<span class="opt-check">✓</span></div>' +
            '<div class="pill-row"><span class="pill">Phase 1 최소 프로필</span><span class="pill">세션 스위치</span><span class="pill">측정 모드 정밀·균형·절약</span></div>' +
            '<p class="sheet-sub" style="margin-top:14px;margin-bottom:0">제원·튜닝·동적 소모품은 Phase 2-3에서 붙습니다. Phase 1은 차종 1회 등록과 차/바이크 구분까지입니다.</p>' +
            '<button type="button" class="btn btn-primary btn-block" id="carSave" style="margin-top:14px">자동차 프로필로 전환</button>';
          $('#carSave', body).addEventListener('click', function () {
            state.vehicle = 'car';
            applyVehicle();
            closeSheet();
            renderAll();
            toast('자동차 프로필로 전환했어요');
          });
        }
      }
      draw();
      $$('[data-veh]', root).forEach(function (b) {
        b.addEventListener('click', function () {
          pick = b.getAttribute('data-veh');
          $$('[data-veh]', root).forEach(function (x) { x.classList.toggle('is-on', x === b); });
          draw();
        });
      });
    });
  }

  function openPhaseSheet() {
    openSheet(
      '<h3 class="sheet-title">Phase 1 · MVP 1호 (100% 무료)</h3>' +
      '<p class="sheet-sub">4~6주 안에 찍어낼 범위만 담았습니다. 이 시제품은 그 화면을 눈으로 보고 눌러 보는 용도예요.</p>' +
      '<ul class="info-list">' +
      '<li><b class="ok">있음</b> 안전 고정형 음성 안내 · 30초 코너 예습 · 실차 2단계 코너 예고</li>' +
      '<li><b class="ok">있음</b> 폰 GPS·IMU 기록 · 코스+방향 랩 단위 성장 리캡</li>' +
      '<li><b class="ok">있음</b> 시그니처 사운드 · 음파 표시 (캐릭터 아바타 없음)</li>' +
      '<li><b class="ok">있음</b> 내 코스 만들기 · 저장 · 공유 · 티맵/카카오내비 넘기기</li>' +
      '<li><b class="ok">있음</b> 드라이빙 캘린더(공식 일정) · 사진 일기 · 업로드 보상형 광고 20장</li>' +
      '<li><b class="ok">있음</b> 차/바이크 최소 프로필 전환</li>' +
      '<li><b class="later">Phase 2</b> 자유 AI 음성 대화 · 14일 체험 · 월 구독</li>' +
      '<li><b class="later">Phase 2</b> 실차→심차 .kn5 맵 · GPX · 심차 시즌</li>' +
      '<li><b class="later">Phase 2</b> 아바타 · 스킨 · PIP · 전국 캘린더 크롤링</li>' +
      '</ul>' +
      '<div class="note-box" style="margin-top:14px">조향각·e-LSD·유온·패드 마모·토크 배분은 ECU 없이 잴 수 없어 화면에도 말에도 정밀값으로 쓰지 않습니다.</div>',
      null
    );
  }

  /* ---------------- 코스 화면 ---------------- */
  var screenCourse = $('#screen-course');

  function renderCourse() {
    var c = courseById(state.courseId) || allCourses()[0];
    if (!c) return;
    var dir = state.dir;
    var laps = lapsFor(c.id, dir);
    var best = bestOf(laps);
    var last = laps[laps.length - 1];
    var cornerCount = getCorners(c, dir).length;

    var recMain, recSide;
    if (best) {
      recMain = fmtTime(best.sec) + '<small>최고 랩</small>';
      recSide = '<b>' + laps.length + '랩</b> 기록' + (last ? '<br>마지막 ' + fmtTime(last.sec) : '');
    } else {
      recMain = '첫 랩<small>기준 저장</small>';
      recSide = '아직 기록 없음<br>첫 랩이 기준이 됩니다';
    }

    var listHtml = state.myCourses.map(function (id) {
      var cc = courseById(id);
      if (!cc) return '';
      var rows = ['A', 'AP'].map(function (d) {
        var ls = lapsFor(cc.id, d);
        var bt = bestOf(ls);
        var stat = ls.length
          ? (ls.length + '랩 · 마지막 ' + fmtTime(ls[ls.length - 1].sec))
          : '기록 없음 · 첫 랩이 기준';
        return (
          '<button type="button" class="dir-row" data-dir="' + d + '" data-open-course="' + cc.id + '" data-open-dir="' + d + '">' +
          '<span class="dir-tag">' + (d === 'A' ? 'A 정방향' : 'A′ 역방향') + '</span>' +
          '<span class="dir-stats">' + stat + '</span>' +
          '<span class="dir-best ' + (bt ? '' : 'empty') + '">' + (bt ? fmtTime(bt.sec) + '<small>최고</small>' : '—') + '</span>' +
          '</button>'
        );
      }).join('');
      return (
        '<div class="card course-card">' +
        '<div class="course-card-head">' +
        '<h3>' + esc(cc.name) + '</h3>' +
        '<span class="cc-region">' + esc(cc.region) + ' · ' + cc.lengthKm + 'km</span>' +
        '</div>' +
        '<div class="dir-list">' + rows + '</div>' +
        '</div>'
      );
    }).join('');

    screenCourse.innerHTML =
      '<div class="page-head">' +
      '<p class="overline">내 와인딩 코스</p>' +
      '<h1>오늘, 어디로 달릴까</h1>' +
      '<p class="lead">코스를 고르고 30초 예습한 뒤, 내비로 넘겨 출발하세요.</p>' +
      '</div>' +

      '<div class="hero card">' +
      '<div class="hero-map">' +
      mapSvg(c, dir, { dots: true }) +
      '<span class="map-tag">' + dirLabel(dir) + ' · ' + c.lengthKm + 'km</span>' +
      '<span class="map-tag right"><i class="live-dot"></i>' + (laps.length ? laps.length + '랩 기록' : '첫 주행') + '</span>' +
      '</div>' +
      '<div class="hero-body">' +
      '<div class="hero-title">' +
      '<div><h2>' + esc(c.name) + '</h2>' +
      '<p class="hero-sub">' + esc(c.region) + ' · 코너 ' + cornerCount + '개 · ' + esc(c.tag || '') + '</p></div>' +
      '<span class="tag">' + (state.vehicle === 'bike' ? '바이크' : '자동차') + '</span>' +
      '</div>' +
      seg(dir, 'hero-dir') +
      '<div class="hero-record">' +
      '<div><div class="rec-label">' + (laps.length ? '이 방향 최고' : '이 방향 기록') + '</div>' +
      '<div class="rec-main">' + recMain + '</div></div>' +
      '<div class="rec-side">' + recSide + '</div>' +
      '</div>' +
      '<div class="hero-actions">' +
      '<button type="button" class="btn btn-primary" data-act="preview">30초 코너 예습 · 출발</button>' +
      '<button type="button" class="btn btn-ghost" data-act="navi">내비로 넘기기</button>' +
      '<button type="button" class="btn btn-ghost" data-act="detail">코스 상세</button>' +
      '</div>' +
      '<button type="button" class="hero-link" data-act="share">이 코스 링크 공유 (보기 전용)</button>' +
      '</div></div>' +

      '<div class="quick-row">' +
      '<button type="button" class="quick-btn" data-act="find">' +
      '<span class="q-ico"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.4" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M16 16l4.2 4.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg></span>' +
      '<span><b>코스 찾기</b><span>큐레이션 코스 담기</span></span></button>' +
      '<button type="button" class="quick-btn" data-act="new">' +
      '<span class="q-ico"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span>' +
      '<span><b>새 코스 만들기</b><span>지도 지정 · 주행 저장</span></span></button>' +
      '</div>' +

      '<div class="section-head"><h2>내 코스</h2><span>정방향 A · 역방향 A′ 분리 기록</span></div>' +
      listHtml +

      '<div class="note-box">' +
      'Phase 1은 <b>전부 무료</b>이고 <b>주행 중 광고는 0</b>입니다. 기록은 폰 GPS·IMU로 잴 수 있는 값만 씁니다.' +
      '</div>' +
      '<div class="note-box plain">같은 도로라도 역방향은 코너·경사·브레이킹 포인트가 달라 A와 A′를 나눠 쌓습니다. 한 번만 탄 방향은 첫 랩을 기준 기록으로 저장해요. <b>이 시제품의 코스·기록은 예시 데이터입니다.</b></div>';

    $$('[data-hero-dir]', screenCourse).forEach(function (b) {
      b.addEventListener('click', function () {
        state.dir = b.getAttribute('data-hero-dir');
        save();
        renderCourse();
      });
    });
    $$('[data-act]', screenCourse).forEach(function (b) {
      b.addEventListener('click', function () { courseAction(b.getAttribute('data-act'), c, dir); });
    });
    $$('[data-open-course]', screenCourse).forEach(function (b) {
      b.addEventListener('click', function () {
        var cid = b.getAttribute('data-open-course');
        var cdir = b.getAttribute('data-open-dir');
        openCourseDetail(cid, cdir);
      });
    });
  }

  function courseAction(act, c, dir) {
    if (act === 'preview') openPreview(c.id, dir);
    else if (act === 'navi') openNaviSheet(c, dir);
    else if (act === 'detail') openCourseDetail(c.id, dir);
    else if (act === 'share') toast('보기 전용 코스 링크를 만들었어요 · 만료·철회 가능 (시제품)');
    else if (act === 'find') openFinder();
    else if (act === 'new') openNewCourse();
  }

  /* ---------------- 코스 상세 ---------------- */
  function openCourseDetail(courseId, dir) {
    var c = courseById(courseId);
    if (!c) return;
    dir = dir || 'A';
    var laps = lapsFor(courseId, dir);
    var best = bestOf(laps);
    var cornerCount = getCorners(c, dir).length;
    var lapRows = laps.slice().reverse().slice(0, 6).map(function (l) {
      return '<div class="hist-row' + (best && l.id === best.id ? ' best' : '') + '">' +
        '<span>' + fmtDate(l.at) + ' · ' + String(l.at).slice(11, 16) + '</span>' +
        '<span class="hist-tag">' + (l.temp != null ? l.temp + '°C · ' + l.tire : '') + '</span>' +
        '<b>' + fmtTime(l.sec) + '</b></div>';
    }).join('');

    var body =
      '<div class="card" style="overflow:hidden">' +
      '<div class="hero-map" style="height:196px">' + mapSvg(c, dir, { numbers: true, bigDots: true }) +
      '<span class="map-tag">' + dirLabel(dir) + '</span></div>' +
      '<div class="pad">' +
      '<div class="hero-title"><div><h2 style="margin:0;font-size:19px;font-weight:800">' + esc(c.name) + '</h2>' +
      '<p class="hero-sub">' + esc(c.region) + ' · ' + c.lengthKm + 'km · 코너 ' + cornerCount + '개 · ' + esc(c.tag || '') + '</p></div></div>' +
      '<div class="kpis" style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:12px">' +
      '<div class="kpi" style="background:#0b0f14;border:1px solid rgba(255,255,255,.06);border-radius:12px;padding:10px"><b style="display:block;font-size:16px;font-weight:800" class="mono">' + (best ? fmtTime(best.sec) : '—') + '</b><span style="font-size:9.5px;color:#6b7684">최고 랩</span></div>' +
      '<div class="kpi" style="background:#0b0f14;border:1px solid rgba(255,255,255,.06);border-radius:12px;padding:10px"><b style="display:block;font-size:16px;font-weight:800" class="mono">' + laps.length + '</b><span style="font-size:9.5px;color:#6b7684">누적 랩</span></div>' +
      '<div class="kpi" style="background:#0b0f14;border:1px solid rgba(255,255,255,.06);border-radius:12px;padding:10px"><b style="display:block;font-size:16px;font-weight:800" class="mono">' + cornerCount + '</b><span style="font-size:9.5px;color:#6b7684">코너</span></div>' +
      '</div>' +
      seg(dir, 'detail-dir') +
      '<div class="lap-bar">' +
      '<button type="button" class="btn btn-primary lap-btn" data-d="preview">30초 예습</button>' +
      '<button type="button" class="btn btn-ghost lap-btn" data-d="dir">이 코스로 달리기</button>' +
      '</div>' +
      '<button type="button" class="btn btn-ghost btn-block btn-sm" data-d="navi" style="margin-top:8px">티맵 · 카카오내비로 넘기기</button>' +
      '</div></div>' +

      '<div class="card pad" style="margin-top:10px">' +
      '<span class="mini-label">이 방향의 랩 기록</span>' +
      (laps.length ? lapRows : '<p style="margin:4px 0 0;font-size:11px;color:#6b7684">아직 기록이 없어요. 첫 랩이 기준 기록으로 저장됩니다.</p>') +
      '</div>' +
      '<div class="note-box">예습 카드는 출발 전 정차 상태에서만 코너별 풀 페이스노트를 보여 줍니다. 달리는 중에는 완만·급 2단계만 안내해요.</div>' +
      '<button type="button" class="btn btn-ghost btn-block btn-sm" data-d="share" style="margin-top:10px">코스 링크 공유 (보기 전용)</button>';

    openOverlay({ title: c.name, sub: '코스 상세 · ' + dirLabel(dir), body: body }, function (root) {
      $$('[data-detail-dir]', root).forEach(function (b) {
        b.addEventListener('click', function () {
          openCourseDetail(courseId, b.getAttribute('data-detail-dir'));
        });
      });
      $$('[data-d]', root).forEach(function (b) {
        b.addEventListener('click', function () {
          var a = b.getAttribute('data-d');
          if (a === 'preview') { closeOverlay(); setTimeout(function () { openPreview(courseId, dir); }, 260); }
          else if (a === 'navi') openNaviSheet(c, dir);
          else if (a === 'share') toast('보기 전용 링크를 만들었어요 · 로그인 없이 열리고 만료·철회됩니다 (시제품)');
          else if (a === 'dir') {
            state.courseId = courseId; state.dir = dir; save();
            closeOverlay(); closeSheet(); setTab('drive');
          }
        });
      });
    });
  }

  /* ---------------- 30초 예습 ---------------- */
  function openPreview(courseId, dir) {
    var c = courseById(courseId);
    if (!c) return;
    var corners = getCorners(c, dir);
    var cards = corners.map(function (cn, i) {
      return '<div class="card corner-card" id="pc' + i + '">' +
        '<div class="cc-top">' +
        '<span class="corner-no' + (cn.grade === '급' ? ' urgent' : '') + '">' + (i + 1) + '</span>' +
        '<span class="corner-dir">' + cn.dir + ' 코너</span>' +
        '<span class="corner-grade ' + (cn.grade === '급' ? 'hard' : 'soft') + '">' + cn.grade + '</span>' +
        '</div>' +
        '<div class="corner-fields">' +
        '<span class="cf">진입 속도대<b>' + cn.v + 'km대</b></span>' +
        '<span class="cf">브레이킹<b>' + esc(cn.brake) + '</b></span>' +
        '<span class="cf">다운시프트<b>' + esc(cn.gear) + '</b></span>' +
        '<span class="cf">주의 지점<b>' + esc(cn.note || '—') + '</b></span>' +
        '</div></div>';
    }).join('');

    var body =
      '<div class="card preview-player">' +
      '<div class="pp-top">' +
      '<button type="button" class="pp-play" id="ppPlay" aria-label="30초 예습 재생"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></button>' +
      '<div class="pp-info"><b>코너 3개 · 30초 오디오</b><span>출발 전 정차 상태에서만 듣는 풀 페이스노트</span></div>' +
      '</div>' +
      '<div class="pp-bar"><i id="ppBar"></i></div>' +
      '<div class="pp-cap" id="ppCap">재생을 누르면 코너 1~3번을 순서대로 읽어 줍니다. <span>13번까지 전체 노트는 아래에 있어요.</span></div>' +
      '</div>' +

      '<div class="note-box" style="margin-top:12px">' +
      '여기는 <b>출발 전</b>이라 번호·등급·속도대·브레이킹 지점까지 말해도 안전합니다. 달리는 중에는 각도·거리·브레이킹 지시 없이 <b>완만·급 2단계</b>만 1~2초로 예고해요.' +
      '</div>' +

      '<div class="section-head"><h2>코너 1~' + corners.length + ' 전체 페이스노트</h2><span>' + dirLabel(dir) + '</span></div>' +
      cards;

    openOverlay({ title: '30초 코너 예습', sub: c.name + ' · ' + dirLabel(dir), body: body }, function (root) {
      var playing = false, timer = null;
      var bar = $('#ppBar', root), cap = $('#ppCap', root);
      var spoken = [
        '코너 1번, ' + corners[0].dir + ', ' + corners[0].grade + '. 진입 ' + corners[0].v + 'km대, 브레이킹 ' + corners[0].brake + '.',
        '코너 2번, ' + corners[1].dir + ', ' + corners[1].grade + '. 진입 ' + corners[1].v + 'km대, ' + corners[1].gear + '.',
        '코너 3번, ' + corners[2].dir + ', ' + corners[2].grade + '. 진입 ' + corners[2].v + 'km대, 브레이킹 ' + corners[2].brake + '.'
      ];
      $('#ppPlay', root).addEventListener('click', function () {
        if (playing) { clearInterval(timer); playing = false; bar.style.width = '0%'; return; }
        playing = true;
        var t = 0, total = 30, step = 0;
        bar.style.width = '0%';
        timer = setInterval(function () {
          t += 0.2;
          bar.style.width = Math.min(100, (t / total) * 100) + '%';
          var idx = Math.floor(t / 10);
          if (idx !== step && idx < 3) {
            step = idx;
            cap.innerHTML = '<b style="color:#c9f250">코너 ' + (idx + 1) + '</b> · ' + esc(spoken[idx]);
            var card = $('#pc' + idx, root);
            if (card) { card.style.borderColor = 'rgba(201,242,80,.45)'; card.style.background = 'rgba(201,242,80,.06)'; }
          }
          if (t >= total) {
            clearInterval(timer); playing = false;
            cap.innerHTML = '예습 끝. 출발하면 직선에서 완만·급 2단계만 안내합니다.';
          }
        }, 200);
      });
    });
  }

  /* ---------------- 내비 / 공유 ---------------- */
  function openNaviSheet(c, dir) {
    var pts = dir === 'AP' ? c.shape.slice().reverse() : c.shape.slice();
    var a = pointAt(pts, 0), b = pointAt(pts, 0.5), e = pointAt(pts, 1);
    function coord(p) { return (37.5 + (60 - p[1]) * 0.01).toFixed(4) + ', ' + (126.9 + p[0] * 0.01).toFixed(4); }
    openSheet(
      '<h3 class="sheet-title">내비로 넘기기</h3>' +
      '<p class="sheet-sub">' + esc(c.name) + ' · ' + dirLabel(dir) + ' · 앵커 3개(출발·경유·도착)로 넘깁니다.</p>' +
      '<div class="pill-row" style="margin-bottom:12px">' +
      '<span class="pill">출발 ' + coord(a) + '</span>' +
      '<span class="pill">경유 ' + coord(b) + '</span>' +
      '<span class="pill">도착 ' + coord(e) + '</span>' +
      '</div>' +
      '<button type="button" class="opt-row" data-navi="tmap"><span class="opt-ico">T</span><span class="opt-body"><b>티맵으로 보내기</b><span>단일 앱 딥링크 · 앵커 3개</span></span><span class="opt-check">›</span></button>' +
      '<button type="button" class="opt-row" data-navi="kakao"><span class="opt-ico">K</span><span class="opt-body"><b>카카오내비로 보내기</b><span>경유지 지원 · 앵커 3개</span></span><span class="opt-check">›</span></button>' +
      '<button type="button" class="opt-row" data-navi="copy"><span class="opt-ico"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="11" height="12" rx="2.4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M5.5 15.5V6a2 2 0 012-2H15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></span><span class="opt-body"><b>좌표 복사 (순정 내비)</b><span>출발·경유·도착을 순서 고정으로 복사</span></span><span class="opt-check">›</span></button>' +
      '<p class="sheet-sub" style="margin-top:12px;margin-bottom:0">시제품에서는 실제 앱을 열지 않습니다. 넘기는 순서와 화면만 확인해 주세요.</p>',
      function (root) {
        $$('[data-navi]', root).forEach(function (b) {
          b.addEventListener('click', function () {
            var kind = b.getAttribute('data-navi');
            closeSheet();
            toast(kind === 'copy' ? '좌표 3개를 복사했어요 (시제품)' : (kind === 'tmap' ? '티맵으로 경로를 넘겼어요' : '카카오내비로 경로를 넘겼어요') + ' · 앵커 3개 (시제품 모의)');
          });
        });
      }
    );
  }

  /* ---------------- 코스 찾기 ---------------- */
  function openFinder() {
    var list = allCourses().map(function (c) {
      var mine = state.myCourses.indexOf(c.id) !== -1;
      return '<button type="button" class="opt-row" data-find="' + c.id + '">' +
        '<span class="opt-ico"><svg viewBox="0 0 24 24"><path d="M5.5 19V5.5M5.5 6h8l-1.4 3L13.5 12h-8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
        '<span class="opt-body"><b>' + esc(c.name) + '</b><span>' + esc(c.region) + ' · ' + c.lengthKm + 'km · 코너 ' + c.corners.length + '개 · ' + esc(c.tag || '') + '</span></span>' +
        '<span class="opt-check" style="font-size:10px;color:' + (mine ? '#c9f250' : '#98a3b1') + '">' + (mine ? '담김' : '담기') + '</span>' +
        '</button>';
    }).join('');
    openSheet(
      '<h3 class="sheet-title">코스 찾기</h3>' +
      '<p class="sheet-sub">Phase 1은 사람이 고른 큐레이션 코스만 보여 줍니다. 전국 자동 수집 레이더는 Phase 2-4예요.</p>' + list +
      '<p class="sheet-sub" style="margin-top:12px;margin-bottom:0">코스는 직접 만들 수도 있어요 — 지도에서 경로를 찍거나 달린 주행을 그대로 저장합니다.</p>',
      function (root) {
        $$('[data-find]', root).forEach(function (b) {
          b.addEventListener('click', function () {
            var id = b.getAttribute('data-find');
            if (state.myCourses.indexOf(id) === -1) {
              state.myCourses.push(id);
              save();
              toast(courseById(id).name + ' 코스를 내 코스에 담았어요');
              openFinder();
            } else {
              state.courseId = id;
              state.dir = 'A';
              save();
              closeSheet();
              renderCourse();
              toast('코스를 열었어요');
            }
          });
        });
      }
    );
  }

  /* ---------------- 새 코스 만들기 ---------------- */
  function openNewCourse() {
    var base = courseById(state.courseId) || allCourses()[0];
    var traces = [
      { at: '2026-12-03T09:19', name: base.name + ' 주행', km: base.lengthKm, pts: '5Hz WGS84 · 412점' },
      { at: '2026-11-22T07:40', name: '북악스카이웨이 주행', km: 8.4, pts: '5Hz WGS84 · 388점' },
      { at: '2026-11-15T08:31', name: '유명산 주행', km: 12.6, pts: '5Hz WGS84 · 603점' }
    ];
    var traceRows = traces.map(function (t, i) {
      return '<button type="button" class="opt-row" data-trace="' + i + '">' +
        '<span class="opt-ico"><svg viewBox="0 0 24 24"><path d="M4 17c3 0 3-10 8-10s5 10 8 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span>' +
        '<span class="opt-body"><b>' + esc(t.name) + '</b><span>' + fmtDate(t.at) + ' · ' + t.km + 'km · ' + t.pts + '</span></span>' +
        '<span class="opt-check">›</span></button>';
    }).join('');

    var body =
      '<div class="seg" id="ncSeg" style="margin-top:2px">' +
      '<button type="button" class="is-on" data-nc="map">지도에서 경로 지정</button>' +
      '<button type="button" data-nc="trace">달린 주행 저장</button>' +
      '</div>' +
      '<div id="ncBody" style="margin-top:12px"></div>';

    openOverlay({ title: '새 코스 만들기', sub: '내 코스는 개수 제한 없이 무료', body: body }, function (root) {
      var bodyEl = $('#ncBody', root);
      var mode = 'map';
      var pickedTrace = 0;

      function draw() {
        if (mode === 'map') {
          bodyEl.innerHTML =
            '<div class="card" style="overflow:hidden">' +
            '<div style="height:190px;background:radial-gradient(70% 80% at 50% 20%,rgba(99,217,255,.08),transparent 70%),#0a0d12;position:relative">' +
            '<svg class="map-svg" viewBox="0 0 100 60" preserveAspectRatio="xMidYMid meet">' +
            '<g><ellipse class="contour" cx="30" cy="30" rx="26" ry="14" transform="rotate(-12 30 30)"/><ellipse class="contour" cx="72" cy="40" rx="24" ry="12" transform="rotate(10 72 40)"/></g>' +
            '<path d="M14 46 C 28 40, 30 26, 44 24 S 62 34, 74 26 86 18, 90 16" fill="none" stroke="rgba(99,217,255,.55)" stroke-width="2" stroke-dasharray="3 3"/>' +
            '<circle cx="14" cy="46" r="2.4" fill="#c9f250"/><circle cx="52" cy="27" r="2.2" fill="#63d9ff"/><circle cx="90" cy="16" r="2.4" fill="#fff"/>' +
            '<text x="14" y="42" fill="#8b95a2" font-size="3.4" text-anchor="middle">출발</text>' +
            '<text x="52" y="23" fill="#8b95a2" font-size="3.4" text-anchor="middle">경유</text>' +
            '<text x="90" y="12" fill="#8b95a2" font-size="3.4" text-anchor="middle">도착</text>' +
            '</svg>' +
            '<span class="map-tag">지도 탭으로 앵커 3개 지정 (모의)</span>' +
            '</div>' +
            '<div class="pad"><p style="margin:0;font-size:10.5px;color:#6b7684;line-height:1.55">출발·경유·도착을 찍으면 그대로 경로가 됩니다. 앵커는 3개까지만 내비로 넘겨요.</p></div>' +
            '</div>' +
            '<div class="field"><label for="ncName">코스 이름</label><input id="ncName" type="text" placeholder="예: 토요일 새벽 코스" value="' + esc(base.name + ' 새 코스') + '"></div>' +
            '<button type="button" class="btn btn-primary btn-block" id="ncSave" style="margin-top:14px">이 코스 저장</button>';
        } else {
          bodyEl.innerHTML = traceRows +
            '<div class="field"><label for="ncName2">코스 이름</label><input id="ncName2" type="text" placeholder="예: 11월 22일 새벽 주행" value="' + esc(traces[0].name) + '"></div>' +
            '<button type="button" class="btn btn-primary btn-block" id="ncSave2" style="margin-top:14px">이 주행을 코스로 저장</button>' +
            '<p class="sheet-sub" style="margin-top:10px;margin-bottom:0">5Hz 원본 궤적은 지우지 않고 보관해 Phase 2-1 .kn5 맵 제작에 씁니다.</p>';
          $$('[data-trace]', bodyEl).forEach(function (b) {
            b.addEventListener('click', function () {
              pickedTrace = Number(b.getAttribute('data-trace'));
              $$('[data-trace]', bodyEl).forEach(function (x) { x.classList.toggle('is-on', x === b); });
              var inp = $('#ncName2', bodyEl);
              if (inp) inp.value = traces[pickedTrace].name;
            });
          });
        }
        bindSave();
      }

      function bindSave() {
        var btn = $('#ncSave', bodyEl) || $('#ncSave2', bodyEl);
        if (!btn) return;
        btn.addEventListener('click', function () {
          var inp = $('#ncName', bodyEl) || $('#ncName2', bodyEl);
          var name = (inp && inp.value.trim()) || '내 코스';
          var id = 'custom-' + Date.now();
          var custom = {
            id: id,
            name: name,
            region: mode === 'map' ? '내가 만든 코스' : '주행 저장',
            lengthKm: base.lengthKm,
            tag: mode === 'map' ? '지도 지정' : '주행 저장',
            shape: base.shape.slice(),
            corners: base.corners.map(function (x) { return Object.assign({}, x); }),
            custom: true
          };
          state.customCourses.push(custom);
          state.myCourses.push(id);
          state.courseId = id;
          state.dir = 'A';
          save();
          closeOverlay();
          renderCourse();
          toast('코스를 저장했어요 · 첫 랩이 기준 기록이 됩니다');
        });
      }

      $$('[data-nc]', root).forEach(function (b) {
        b.addEventListener('click', function () {
          mode = b.getAttribute('data-nc');
          $$('[data-nc]', root).forEach(function (x) { x.classList.toggle('is-on', x === b); });
          draw();
        });
      });
      draw();
    });
  }

  /* ---------------- 주행 화면 ---------------- */
  var screenDrive = $('#screen-drive');
  var driveBuilt = false;
  var drive = {
    builtFor: '',
    running: false,
    t: 0,
    progress: 0,
    speed: 0,
    lapStartAt: null,
    announced: {},
    pins: [],
    timer: null,
    captionTimer: null
  };

  function buildDrive() {
    var c = courseById(state.courseId) || allCourses()[0];
    if (!c) return;
    var dir = state.dir;
    drive.builtFor = c.id + ':' + dir;
    drive.running = false;
    drive.t = 0;
    drive.progress = 0;
    drive.pins = [];
    drive.announced = {};
    clearInterval(drive.timer);
    clearTimeout(drive.captionTimer);

    screenDrive.innerHTML =
      '<div class="drive-head">' +
      '<div class="dh-left"><h1>' + esc(c.name) + '</h1><span class="dh-dir">' + dirShort(dir) + '</span></div>' +
      '<span class="ad-zero">주행 중 광고 0</span>' +
      '</div>' +
      '<div class="map-card">' + mapSvg(c, dir, { drive: true, dots: true }) +
      '<span class="map-tag" id="dSoundTag">♪ ' + soundName() + '</span>' +
      '<span class="map-tag right" id="dAdTag"><i class="live-dot"></i>광고 없음</span>' +
      '</div>' +

      '<div class="card hud">' +
      '<div>' +
      '<div class="hud-speed"><b id="dSpeed">0</b><span>km/h</span></div>' +
      '<div class="hud-sub">폰 GPS 5Hz · 6축 IMU 50Hz</div>' +
      '</div>' +
      '<div class="hud-side">' +
      '<div class="hud-row"><span>경과</span><b id="dTime" class="live">0:00.0</b></div>' +
      '<div class="hud-row"><span>진행</span><b id="dProg">0%</b></div>' +
      '<div class="hud-row"><span>횡G</span><b id="dLat">0.00</b></div>' +
      '</div>' +
      '</div>' +

      '<div class="card wave-card">' +
      '<div class="wc-top"><span class="mini-label">시그니처 사운드 · 음파</span>' +
      '<button type="button" class="btn btn-sm btn-quiet" id="dSound">변경</button></div>' +
      '<div class="caption" id="dCaption">코피 대기 중 <span class="cap-sub">시그니처 사운드는 한 번만, 인사는 반복하지 않아요.</span></div>' +
      '<div class="wave" id="dWave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>' +
      '</div>' +

      '<div class="card sim-card">' +
      '<span class="mini-label">실차 2단계 코너 예고 시뮬레이터</span>' +
      '<div class="sim-grid">' +
      '<button type="button" class="sim-btn" data-sim="soft"><b><span class="arrow">↙</span> 완만한 좌 코너</b><span>직선에서 1~2초 예고</span></button>' +
      '<button type="button" class="sim-btn urgent" data-sim="hard"><b><span class="arrow">↗</span> 급한 우 코너</b><span>충분히 감속하세요</span></button>' +
      '</div>' +
      '<p class="note-box plain" style="margin-top:11px">주행 중에는 각도·거리·브레이킹·다운시프트를 부르지 않습니다. 80km/h에서 1초면 22m를 지나가니까요.</p>' +
      '</div>' +

      '<div class="card report-card">' +
      '<button type="button" class="report-big" id="reportBtn">원터치<br>제보</button>' +
      '<div class="report-side">' +
      '<div class="rs-title">위험 제보</div>' +
      '<div class="rs-sub">최근 10~30초 GPS·IMU 궤적에 핀이 찍히고, 일시 위험은 12~24시간 뒤 사라져요.</div>' +
      '<div class="report-mini">' +
      '<button type="button" id="reportVoice">말로 제보</button>' +
      '<button type="button" id="reportLogBtn">제보 기록</button>' +
      '</div></div></div>' +
      '<div class="report-log" id="reportLog">아직 제보한 위험이 없어요.</div>' +

      '<div class="lap-bar">' +
      '<button type="button" class="btn btn-primary lap-btn" id="lapBtn">주행 시작</button>' +
      '<button type="button" class="btn btn-ghost" id="lapEndBtn" style="flex:0 0 auto">랩 종료 · 리캡</button>' +
      '</div>' +
      '<div class="lap-state" id="lapState">출발 전에는 30초 코너 예습을 먼저 들어 보세요. <b>' + getCorners(c, dir).length + '개 코너</b></div>' +

      '<div class="note-box plain">조향각·e-LSD·유온·패드 마모·토크 배분은 ECU 없이 잴 수 없어 표시하지 않습니다. 지금 보이는 값은 폰 센서로 잴 수 있는 것만입니다.</div>';

    bindDrive(c, dir);
    updateDriveMap();
  }

  function soundName() {
    return state.sound === 'motor' ? '모터 스웰' : state.sound === 'race' ? '레이스 비프' : '코피 시그니처';
  }

  function bindDrive(c, dir) {
    $$('[data-sim]', screenDrive).forEach(function (b) {
      b.addEventListener('click', function () {
        var kind = b.getAttribute('data-sim');
        playSound(state.sound);
        if (kind === 'soft') announce('전방 완만한 <span class="cap-corner">좌 코너</span>', '2단계 예고 · 1~2초');
        else announce('전방 급한 <span class="cap-corner">우 코너</span>, 충분히 감속하세요', '2단계 예고 · 1~2초', true);
      });
    });
    $('#dSound').addEventListener('click', openSoundSheet);
    $('#reportBtn').addEventListener('click', function () { addPin('장애물'); });
    $('#reportVoice').addEventListener('click', voiceReport);
    $('#reportLogBtn').addEventListener('click', openReportLog);
    $('#lapBtn').addEventListener('click', function () {
      if (drive.running) stopLap(true);
      else startLap();
    });
    $('#lapEndBtn').addEventListener('click', function () {
      if (drive.running) stopLap(false);
      else openRecapTab(c.id, dir);
    });
    updateReportLog();
  }

  function playSound(kind) {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!window.__copiAudio) window.__copiAudio = new AC();
      var ctx = window.__copiAudio;
      if (ctx.state === 'suspended') ctx.resume();
      var now = ctx.currentTime;
      var seq = kind === 'motor'
        ? [[160, 0, 0.5], [210, 0.02, 0.4]]
        : kind === 'race'
          ? [[520, 0, 0.06], [660, 0.08, 0.06], [790, 0.16, 0.1]]
          : [[660, 0, 0.09], [880, 0.1, 0.12]];
      seq.forEach(function (s) {
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = kind === 'motor' ? 'triangle' : 'sine';
        o.frequency.value = s[0];
        g.gain.setValueAtTime(0.0001, now + s[1]);
        g.gain.exponentialRampToValueAtTime(0.09, now + s[1] + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, now + s[1] + s[2]);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(now + s[1]);
        o.stop(now + s[1] + s[2] + 0.03);
      });
    } catch (e) { /* 오디오 미지원 */ }
  }

  function announce(html, sub, urgent) {
    var cap = $('#dCaption');
    var wave = $('#dWave');
    if (!cap || !wave) return;
    cap.innerHTML = html + (sub ? '<span class="cap-sub">' + esc(sub) + '</span>' : '');
    cap.classList.toggle('is-urgent', !!urgent);
    wave.classList.add('is-speaking');
    clearTimeout(drive.captionTimer);
    drive.captionTimer = setTimeout(function () {
      wave.classList.remove('is-speaking');
      cap.classList.remove('is-urgent');
      cap.innerHTML = '코피 대기 중 <span class="cap-sub">직선·정차에서만 먼저 말을 겁니다.</span>';
    }, 2600);
  }

  function startLap() {
    if (drive.running) return;
    drive.running = true;
    drive.t = 0;
    drive.progress = 0;
    drive.speed = 48;
    drive.announced = {};
    drive.lapStartAt = Date.now();
    $('#lapBtn').textContent = '랩 종료';
    $('#lapBtn').classList.add('btn-danger');
    $('#lapBtn').classList.remove('btn-primary');
    $('#lapState').innerHTML = '주행 기록 중 · <b>세션 스위치</b>로 다음 랩을 시작할 수 있어요';
    playSound(state.sound);
    announce('코스를 시작합니다 <span class="cap-sub">직선에서만 코너를 예고할게요.</span>');
    drive.timer = setInterval(tickDrive, 120);
  }

  function tickDrive() {
    if (!drive.running) return;
    var c = courseById(state.courseId) || allCourses()[0];
    var dir = state.dir;
    var corners = getCorners(c, dir);
    var n = corners.length;
    drive.t += 0.12;
    drive.progress = clamp(drive.t / 44, 0, 1);
    var p = drive.progress;

    var nextIdx = -1;
    for (var i = 0; i < n; i++) {
      if (cornerFrac(i, n) > p) { nextIdx = i; break; }
    }
    var target = 74;
    if (nextIdx >= 0) {
      var f = cornerFrac(nextIdx, n);
      var gap = f - p;
      if (gap < 0.07) {
        var cv = corners[nextIdx].v;
        target = cv + (gap / 0.07) * (74 - cv);
      } else {
        target = 68 + 9 * Math.sin(p * Math.PI * 7);
      }
    } else {
      target = 60;
    }
    drive.speed += (target - drive.speed) * 0.09;

    var grade = nextIdx >= 0 ? corners[nextIdx].grade : '완만';
    var radius = grade === '급' ? 42 : 85;
    var latG = Math.pow(drive.speed / 3.6, 2) / (radius * 9.81);

    var speedEl = $('#dSpeed'), timeEl = $('#dTime'), progEl = $('#dProg'), latEl = $('#dLat');
    if (speedEl) speedEl.textContent = Math.round(drive.speed);
    if (timeEl) timeEl.textContent = fmtTime(drive.t * 5.9);
    if (progEl) progEl.textContent = Math.round(p * 100) + '%';
    if (latEl) latEl.textContent = latG.toFixed(2);
    updateDriveMap();

    corners.forEach(function (cn, idx) {
      var cf = cornerFrac(idx, n);
      if (!drive.announced[idx] && p >= cf - 0.018) {
        drive.announced[idx] = true;
        var msg = '전방 ' + (cn.grade === '급' ? '급한 ' : '완만한 ') + '<span class="cap-corner">' + cn.dir + ' 코너</span>' +
          (cn.grade === '급' ? ', 충분히 감속하세요' : '');
        announce(msg, '코너 ' + (idx + 1) + ' · 2단계 예고', cn.grade === '급');
        playSound(state.sound);
      }
    });

    if (p >= 1) stopLap(false);
  }

  function updateDriveMap() {
    var c = courseById(state.courseId) || allCourses()[0];
    var dir = state.dir;
    if (!c) return;
    var pts = dir === 'AP' ? c.shape.slice().reverse() : c.shape.slice();
    var p = pointAt(pts, drive.progress);
    var dot = $('#carDot'), prog = $('#progPath'), layer = $('#pinLayer');
    if (dot) { dot.setAttribute('cx', p[0].toFixed(2)); dot.setAttribute('cy', p[1].toFixed(2)); }
    if (prog) prog.setAttribute('stroke-dasharray', (drive.progress * 100).toFixed(2) + ' 100');
    if (layer) {
      var html = '';
      drive.pins.forEach(function (pin) {
        var pp = pointAt(pts, pin.f);
        html += '<g><circle class="pin" cx="' + pp[0].toFixed(2) + '" cy="' + pp[1].toFixed(2) + '" r="2"/><text x="' + pp[0].toFixed(2) + '" y="' + (pp[1] - 3).toFixed(2) + '" fill="#ff8d7d" font-size="2.8" text-anchor="middle">!</text></g>';
      });
      layer.innerHTML = html;
    }
  }

  function stopLap(userEnded) {
    if (!drive.running) {
      if (userEnded) openRecapTab(state.courseId, state.dir);
      return;
    }
    drive.running = false;
    clearInterval(drive.timer);
    var sec = Math.round(drive.t * 5.9 * 10) / 10;
    if (sec < 15) sec = 271.7 + Math.round((sec % 9) * 10) / 10;
    var c = courseById(state.courseId) || allCourses()[0];
    var dir = state.dir;
    var laps = lapsFor(c.id, dir);
    var existing = laps;
    var now = new Date();
    var lap = {
      id: 'demo-' + Date.now(),
      courseId: c.id,
      dir: dir,
      at: now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) + 'T' + pad(now.getHours()) + ':' + pad(now.getMinutes()),
      sec: sec,
      temp: 7,
      tire: '윈터',
      bias: 1
    };
    state.laps.push(lap);
    save();

    var btn = $('#lapBtn');
    if (btn) { btn.textContent = '주행 시작'; btn.classList.remove('btn-danger'); btn.classList.add('btn-primary'); }
    announce('랩 저장 완료 <span class="cap-sub">리캡에서 직전 랩과 바로 비교해 볼 수 있어요.</span>');
    var stateEl = $('#lapState');
    if (stateEl) stateEl.innerHTML = '<b>' + fmtTime(sec) + '</b> 로 저장했어요 · 이 방향 ' + (existing.length + 1) + '랩';
    toast('랩을 저장했어요 · ' + fmtTime(sec));
    setTimeout(function () { openRecapTab(c.id, dir); }, 700);
  }

  function addPin(label) {
    var f = drive.progress || 0.2;
    drive.pins.push({ f: f, label: label, ttl: 12 });
    updateDriveMap();
    updateReportLog();
    announce('위험 제보를 남겼어요 <span class="cap-sub">최근 20초 궤적에 핀 · 12시간 뒤 사라짐</span>');
    toast(label + ' 제보 · 궤적에 핀을 찍었어요');
  }
  function voiceReport() {
    announce('듣는 중… <span class="cap-sub">말로 제보하면 최근 10~30초 궤적에 핀이 찍혀요</span>');
    setTimeout(function () {
      drive.pins.push({ f: drive.progress || 0.3, label: '낙석', ttl: 12 });
      updateDriveMap();
      updateReportLog();
      announce('“낙석이 있어요” → <span class="cap-corner">낙석</span> 제보 저장', '음성 제보 · 20초 궤적');
      toast('낙석 제보를 남겼어요 (음성 모의)');
    }, 1800);
  }
  function updateReportLog() {
    var el = $('#reportLog');
    if (!el) return;
    if (!drive.pins.length) { el.textContent = '아직 제보한 위험이 없어요.'; return; }
    el.innerHTML = drive.pins.slice(-3).map(function (p) {
      return '· ' + esc(p.label) + ' · ' + Math.round(p.f * 100) + '% 지점 · ' + p.ttl + '시간 뒤 만료';
    }).join('<br>');
  }
  function openReportLog() {
    openSheet(
      '<h3 class="sheet-title">이번 주행의 제보</h3>' +
      '<p class="sheet-sub">주행 중 말하거나 버튼으로 남긴 위험이 궤적에 붙습니다. 일시 위험은 12~24시간 TTL로 사라져요.</p>' +
      (drive.pins.length
        ? drive.pins.map(function (p, i) {
          return '<div class="opt-row"><span class="opt-ico">!</span><span class="opt-body"><b>' + esc(p.label) + '</b><span>진행 ' + Math.round(p.f * 100) + '% · ' + p.ttl + '시간 뒤 만료 · 확인 대기</span></span></div>';
        }).join('')
        : '<div class="empty-state"><b>아직 제보가 없어요</b><p>원터치 또는 “말로 제보”를 눌러 보세요.</p></div>') +
      '<p class="sheet-sub" style="margin-top:10px;margin-bottom:0">제보 확정 카드·도달/고마움·그룹 라이딩은 Phase 2-4입니다.</p>',
      null
    );
  }

  function openSoundSheet() {
    var opts = [
      { id: 'signature', name: '코피 시그니처', desc: '1초 안팎의 두 음 · 브랜드 사운드' },
      { id: 'motor', name: '모터 스웰', desc: '낮게 올라가는 톤 · 시동 직후' },
      { id: 'race', name: '레이스 비프', desc: '짧은 세 번 · 코스 진입' }
    ];
    openSheet(
      '<h3 class="sheet-title">시그니처 사운드</h3>' +
      '<p class="sheet-sub">같은 인사를 반복하는 대신 1초 안팎의 소리로 시작합니다. 화면에는 캐릭터 없이 음파만 떠요.</p>' +
      opts.map(function (o) {
        return '<button type="button" class="opt-row ' + (state.sound === o.id ? 'is-on' : '') + '" data-snd="' + o.id + '">' +
          '<span class="opt-ico">♪</span><span class="opt-body"><b>' + o.name + '</b><span>' + o.desc + '</span></span>' +
          '<span class="opt-check">' + (state.sound === o.id ? '✓' : '재생') + '</span></button>';
      }).join(''),
      function (root) {
        $$('[data-snd]', root).forEach(function (b) {
          b.addEventListener('click', function () {
            state.sound = b.getAttribute('data-snd');
            save();
            playSound(state.sound);
            var tag = $('#dSoundTag');
            if (tag) tag.textContent = '♪ ' + soundName();
            $$('[data-snd]', root).forEach(function (x) {
              x.classList.toggle('is-on', x === b);
              $$('.opt-check', x)[0].textContent = x === b ? '✓' : '재생';
            });
          });
        });
      }
    );
  }

  /* ---------------- 리캡 ---------------- */
  var screenRecap = $('#screen-recap');

  function entrySpeed(corner, lap, i) {
    var wob = (hashStr(lap.id + '#' + i) % 9) - 4;
    return Math.max(20, Math.round(corner.v + wob + (lap.bias || 0)));
  }

  function lapLabel(lap, laps) {
    var sameDay = laps.filter(function (l) { return String(l.at).slice(0, 10) === String(lap.at).slice(0, 10); });
    var idx = sameDay.indexOf(lap);
    return (idx >= 0 ? idx + 1 : sameDay.length + 1) + '랩';
  }

  function renderRecap() {
    var courseId = state.recapCourse;
    var dir = state.recapDir;
    var c = courseById(courseId) || allCourses()[0];
    if (!c) return;
    if (!courseById(courseId)) courseId = c.id;
    var corners = getCorners(c, dir);
    var laps = lapsFor(courseId, dir);
    var last = laps[laps.length - 1];
    var prev = laps[laps.length - 2];

    var chips = state.myCourses.map(function (id) {
      var cc = courseById(id);
      if (!cc) return '';
      var cnt = lapsFor(id, 'A').length + lapsFor(id, 'AP').length;
      return '<button type="button" class="chip ' + (id === courseId ? 'is-on' : '') + '" data-rc="' + id + '">' +
        esc(cc.name) + ' <span class="count">' + cnt + '랩</span></button>';
    }).join('');

    var body = '';

    if (laps.length >= 2) {
      var delta = prev.sec - last.sec;
      var sign = delta >= 0 ? '빨라졌어요' : '느려졌어요';
      var cls = delta >= 0 ? 'up' : 'down';
      var better = 0, worse = 0, same = 0;
      var rows = corners.map(function (cn, i) {
        var a = entrySpeed(cn, prev, i);
        var b = entrySpeed(cn, last, i);
        var dv = b - a;
        if (dv >= 2) better++; else if (dv <= -2) worse++; else same++;
        return { cn: cn, i: i, a: a, b: b, dv: dv };
      });
      var top = rows.slice().sort(function (x, y) { return Math.abs(y.dv) - Math.abs(x.dv); }).slice(0, 5);

      body +=
        '<div class="card recap-hero">' +
        '<div class="rh-top"><span class="rh-course">' + esc(c.name) + ' · ' + dirLabel(dir) + '</span><span class="tag">' + lapLabel(prev, laps) + ' → ' + lapLabel(last, laps) + '</span></div>' +
        '<div class="rh-delta ' + cls + '">' + (delta >= 0 ? '−' : '+') + Math.abs(delta).toFixed(1) + '초<small>' + sign + '</small></div>' +
        '<div class="rh-note">같은 코스·같은 방향의 직전 랩과 비교 · 절대 점수·랭킹 없음</div>' +
        '<div class="lap-strip">' +
        '<div class="lap-badge"><em>' + lapLabel(prev, laps) + ' · ' + fmtDate(prev.at) + '</em><b>' + fmtTime(prev.sec) + '</b></div>' +
        '<span class="lap-arrow"><svg viewBox="0 0 24 24"><path d="M4 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
        '<div class="lap-badge ' + (last.sec <= prev.sec ? 'is-best' : '') + '"><em>' + lapLabel(last, laps) + ' · ' + fmtDate(last.at) + '</em><b>' + fmtTime(last.sec) + '</b></div>' +
        '</div>' +
        '<div class="cond-row">' +
        '<span class="cond"><b>' + last.temp + '°C</b></span>' +
        '<span class="cond"><b>' + esc(last.tire) + ' 타이어</b></span>' +
        '<span class="cond">' + esc(c.name) + ' · ' + dirShort(dir) + '</span>' +
        '<button type="button" class="cond add" data-cond="' + last.id + '">+ 조건 태그</button>' +
        '</div>' +
        '</div>' +

        '<div class="card pad" style="margin-top:10px">' +
        '<div class="section-head" style="margin:0 0 4px"><h2 style="font-size:13.5px">달라진 코너</h2><span>' + better + '개 개선 · ' + same + '개 비슷 · ' + worse + '개 늦음</span></div>' +
        '<div class="corner-list">' +
        top.map(function (r) {
          var dCls = r.dv > 0 ? 'good' : r.dv < 0 ? 'warn' : 'same';
          var note = r.dv >= 2 ? '여기가 부드러워졌어요' : r.dv <= -2 ? '브레이크가 늦었어요' : '비슷하게 지나갔어요';
          return '<div class="corner-row">' +
            '<div class="corner-top"><span class="corner-name">코너 ' + (r.i + 1) + ' <span>· ' + r.cn.dir + ' ' + r.cn.grade + '</span></span>' +
            '<span class="corner-delta ' + dCls + '">' + (r.dv > 0 ? '+' : '') + r.dv + 'km/h</span></div>' +
            '<div class="cmp-bars">' +
            '<div class="cmp-bar prev"><em>' + lapLabel(prev, laps) + '</em><span class="track"><i class="fill" style="width:' + Math.round(r.a) + '%"></i></span><b>' + r.a + '</b></div>' +
            '<div class="cmp-bar"><em>' + lapLabel(last, laps) + '</em><span class="track"><i class="fill" style="width:' + Math.round(r.b) + '%"></i></span><b>' + r.b + '</b></div>' +
            '</div>' +
            '<div class="corner-note">' + note + '</div>' +
            '</div>';
        }).join('') +
        '</div>' +
        '<p style="margin:10px 0 0;font-size:10px;color:#6b7684">진입 속도는 폰 GPS·IMU 기반 추정이에요. 차이가 큰 5개만 보여 드리고, 기온·타이어가 다르면 실력 변화로 읽지 않도록 태그를 함께 봐 주세요.</p>' +
        '</div>';
    } else if (laps.length === 1) {
      var only = laps[0];
      body +=
        '<div class="card recap-hero">' +
        '<div class="rh-top"><span class="rh-course">' + esc(c.name) + ' · ' + dirLabel(dir) + '</span><span class="tag amber">기준 저장</span></div>' +
        '<div class="rh-delta" style="font-size:22px">첫 랩을 기준으로 저장했어요</div>' +
        '<div class="rh-note">다음 주행에서 1랩 vs 2랩 비교가 바로 열립니다.</div>' +
        '<div class="lap-strip"><div class="lap-badge is-best"><em>' + lapLabel(only, laps) + ' · ' + fmtDate(only.at) + ' · ' + dirShort(dir) + '</em><b>' + fmtTime(only.sec) + '</b></div></div>' +
        '<div class="cond-row"><span class="cond"><b>' + only.temp + '°C</b></span><span class="cond"><b>' + esc(only.tire) + ' 타이어</b></span></div>' +
        '</div>' +
        '<div class="note-box" style="margin-top:10px">같은 도로라도 역방향은 코너·경사가 달라 방향을 나눠 저장합니다. <b>이 방향은 아직 1랩</b>이라 비교 대신 기준 기록만 남겼어요.</div>';
    } else {
      body +=
        '<div class="card pad">' +
        '<div class="empty-state">' +
        '<span class="es-ico"><svg viewBox="0 0 24 24"><path d="M4 19V9M9.5 19V5M15 19v-7M20.5 19V8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></span>' +
        '<b>아직 이 방향 기록이 없어요</b>' +
        '<p>한 랩만 달려도 기준 기록이 저장되고, 다음 랩부터 코너별로 바로 비교해 드려요.</p>' +
        '<button type="button" class="btn btn-primary btn-sm" data-rc-go="1" style="margin-top:12px">이 코스로 달리기</button>' +
        '</div></div>';
    }

    if (laps.length) {
      var best = bestOf(laps);
      body +=
        '<div class="card pad" style="margin-top:10px">' +
        '<span class="mini-label">이 방향의 모든 랩</span>' +
        '<div class="history">' +
        laps.slice().reverse().map(function (l) {
          return '<div class="hist-row ' + (best && l.id === best.id ? 'best' : '') + '">' +
            '<span>' + fmtDate(l.at) + ' · ' + String(l.at).slice(11, 16) + '</span>' +
            '<span class="hist-tag">' + l.temp + '°C · ' + esc(l.tire) + '</span>' +
            '<b>' + fmtTime(l.sec) + '</b></div>';
        }).join('') +
        '</div></div>';
    }

    body +=
      '<div class="note-box plain">비교 단위는 <b>코스+방향(course_id + direction)</b>의 랩입니다. 주·월 같은 기간으로 끊지 않고, 오늘 1랩 vs 2랩과 과거 누적을 바로 맞붙여요.</div>' +
      '<button type="button" class="btn btn-quiet btn-block btn-sm" id="recapReset" style="margin-top:12px">시제품 기록 초기화</button>';

    screenRecap.innerHTML =
      '<div class="page-head">' +
      '<p class="overline">성장 리캡</p>' +
      '<h1>랩끼리 바로 비교</h1>' +
      '<p class="lead">기간이 아니라 같은 코스·같은 방향의 회차 단위로 봅니다.</p>' +
      '</div>' +
      '<div class="chips">' + chips + '</div>' +
      seg(dir, 'recap-dir') +
      '<div style="margin-top:12px">' + body + '</div>';

    $$('[data-rc]', screenRecap).forEach(function (b) {
      b.addEventListener('click', function () {
        state.recapCourse = b.getAttribute('data-rc');
        state.recapDir = 'A';
        save();
        renderRecap();
      });
    });
    $$('[data-recap-dir]', screenRecap).forEach(function (b) {
      b.addEventListener('click', function () {
        state.recapDir = b.getAttribute('data-recap-dir');
        save();
        renderRecap();
      });
    });
    var go = $('[data-rc-go]', screenRecap);
    if (go) go.addEventListener('click', function () {
      state.courseId = courseId; state.dir = dir; save(); setTab('drive');
    });
    var reset = $('#recapReset', screenRecap);
    var condBtn = $('[data-cond]', screenRecap);
    if (condBtn) condBtn.addEventListener('click', function () { openCondSheet(condBtn.getAttribute('data-cond')); });
    if (reset) reset.addEventListener('click', function () {
      state.laps = D.seedLaps.map(function (l) { return Object.assign({}, l); });
      state.diary = D.seedDiary.map(function (d) { return Object.assign({}, d); });
      state.adSlots = 0;
      save();
      renderRecap();
      toast('시제품 기록을 처음 상태로 되돌렸어요');
    });
  }

  function openCondSheet(lapId) {
    var lap = null;
    state.laps.forEach(function (l) { if (l.id === lapId) lap = l; });
    if (!lap) return;
    var temps = [2, 7, 12, 18, 24];
    var tires = ['윈터', '사계절', '여름', '반반'];
    var pickT = lap.temp, pickTire = lap.tire;
    function chips(arr, cur, attr, unit) {
      return arr.map(function (v) {
        return '<button type="button" class="chip ' + (v === cur ? 'is-on' : '') + '" data-' + attr + '="' + v + '">' + v + (unit || '') + '</button>';
      }).join('');
    }
    openSheet(
      '<h3 class="sheet-title">조건 태그</h3>' +
      '<p class="sheet-sub">기온·타이어가 다르면 같은 랩 비교를 실력 변화로 읽지 않도록 태그를 붙여 둡니다.</p>' +
      '<span class="mini-label">기온</span><div class="chips" id="condTemp" style="margin:0 0 12px;padding:0">' + chips(temps, pickT, 't', '°C') + '</div>' +
      '<span class="mini-label">타이어</span><div class="chips" id="condTire" style="margin:0 0 16px;padding:0">' + chips(tires, pickTire, 'tire', '') + '</div>' +
      '<button type="button" class="btn btn-primary btn-block" id="condSave">이 랩에 붙이기</button>',
      function (root) {
        $$('[data-t]', root).forEach(function (b) {
          b.addEventListener('click', function () {
            pickT = Number(b.getAttribute('data-t'));
            $$('[data-t]', root).forEach(function (x) { x.classList.toggle('is-on', x === b); });
          });
        });
        $$('[data-tire]', root).forEach(function (b) {
          b.addEventListener('click', function () {
            pickTire = b.getAttribute('data-tire');
            $$('[data-tire]', root).forEach(function (x) { x.classList.toggle('is-on', x === b); });
          });
        });
        $('#condSave', root).addEventListener('click', function () {
          lap.temp = pickT;
          lap.tire = pickTire;
          save();
          closeSheet();
          renderRecap();
          toast('조건 태그를 ' + pickT + '°C · ' + pickTire + ' 타이어로 바꿨어요');
        });
      }
    );
  }

  function openRecapTab(courseId, dir) {
    state.recapCourse = courseId;
    state.recapDir = dir;
    save();
    setTab('recap');
    renderRecap();
  }

  /* ---------------- 캘린더 · 일기 ---------------- */
  var screenCalendar = $('#screen-calendar');
  var calView = { y: new Date().getFullYear(), m: new Date().getMonth(), sel: todayISO() };

  var PHOTO_TONES = [
    ['#1b2634', '#3c5470', '#c9f250'],
    ['#2a2118', '#7a5636', '#ffb45b'],
    ['#141d26', '#2d4a52', '#63d9ff'],
    ['#241a26', '#5a3c60', '#d8a9ff'],
    ['#1c2420', '#40584a', '#a8e6a1']
  ];

  function photoUri(seed, tone) {
    var t = PHOTO_TONES[tone % PHOTO_TONES.length];
    var rnd = function (n) { return (seeded(seed * 13 + n) * 100).toFixed(1); };
    var svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">' +
      '<defs><linearGradient id="sky' + seed + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + t[0] + '"/><stop offset="1" stop-color="' + t[1] + '"/></linearGradient>' +
      '<radialGradient id="sun' + seed + '"><stop offset="0" stop-color="' + t[2] + '" stop-opacity="0.55"/><stop offset="1" stop-color="' + t[2] + '" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="vig' + seed + '" cx="50%" cy="45%" r="70%"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.45"/></radialGradient></defs>' +
      '<rect width="240" height="240" fill="url(#sky' + seed + ')"/>' +
      '<circle cx="' + rnd(1) + '%" cy="' + rnd(2) + '%" r="44" fill="url(#sun' + seed + ')"/>' +
      '<circle cx="' + rnd(1) + '%" cy="' + rnd(2) + '%" r="9" fill="' + t[2] + '" opacity="0.9"/>' +
      '<path d="M0 150 L60 ' + rnd(3) + ' L110 140 L170 ' + rnd(4) + ' L240 150 L240 240 L0 240 Z" fill="rgba(0,0,0,0.3)"/>' +
      '<path d="M0 180 L50 150 L100 172 L150 146 L200 174 L240 160 L240 240 L0 240 Z" fill="rgba(0,0,0,0.45)"/>' +
      '<path d="M-20 240 C 60 210, 120 210, 260 240" stroke="rgba(255,255,255,0.22)" stroke-width="14" fill="none"/>' +
      '<path d="M-20 240 C 60 210, 120 210, 260 240" stroke="rgba(255,255,255,0.5)" stroke-width="2" stroke-dasharray="8 10" fill="none"/>' +
      '<rect width="240" height="240" fill="url(#vig' + seed + ')"/>' +
      '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  var photoCache = {};

  function entryPhotos(entry) {
    if (photoCache[entry.id] && photoCache[entry.id].length) return photoCache[entry.id];
    var arr = [];
    for (var i = 0; i < (entry.photos || 0); i++) arr.push(photoUri(hashStr(entry.id + i), (entry.tone || 0) + i));
    return arr;
  }

  function renderCalendar() {
    var y = calView.y, m = calView.m;
    var first = new Date(y, m, 1);
    var startDow = first.getDay();
    var daysInMonth = new Date(y, m + 1, 0).getDate();
    var prevDays = new Date(y, m, 0).getDate();

    var eventsByDate = {};
    D.events.forEach(function (ev) { (eventsByDate[ev.date] = eventsByDate[ev.date] || []).push(ev); });
    var diaryByDate = {};
    state.diary.forEach(function (d) { (diaryByDate[d.date] = diaryByDate[d.date] || []).push(d); });

    var cells = '';
    ['일', '월', '화', '수', '목', '금', '토'].forEach(function (d, i) {
      cells += '<div class="dow' + (i === 0 ? ' sun' : '') + '">' + d + '</div>';
    });
    for (var i = 0; i < startDow; i++) {
      cells += '<div class="cal-cell out">' + (prevDays - startDow + i + 1) + '</div>';
    }
    for (var d = 1; d <= daysInMonth; d++) {
      var iso = y + '-' + pad(m + 1) + '-' + pad(d);
      var evs = eventsByDate[iso] || [];
      var ds = diaryByDate[iso] || [];
      var cls = 'cal-cell' + (iso === todayISO() ? ' today' : '') + (iso === calView.sel ? ' is-sel' : '');
      var dots = (evs.length || ds.length)
        ? '<span class="dots">' + (evs.length ? '<i></i>' : '') + (ds.length ? '<i class="diary"></i>' : '') + '</span>'
        : '<span class="dots"></span>';
      cells += '<button type="button" class="' + cls + '" data-day="' + iso + '"><span>' + d + '</span>' + dots + '</button>';
    }
    var total = startDow + daysInMonth;
    var tail = (7 - (total % 7)) % 7;
    for (var t = 1; t <= tail; t++) cells += '<div class="cal-cell out">' + t + '</div>';

    var selEvents = eventsByDate[calView.sel] || [];
    var selDiary = diaryByDate[calView.sel] || [];

    var monthEvents = D.events.filter(function (ev) {
      var dd = parseISO(ev.date);
      return dd.getFullYear() === y && dd.getMonth() === m;
    }).sort(function (a, b) { return a.date.localeCompare(b.date); });

    var evCard = function (ev) {
      var typeCls = ev.type === '제조사' ? 'maker' : ev.type === '짐카나' ? 'gym' : 'track';
      var saved = state.savedEvents.indexOf(ev.date + '|' + ev.title) !== -1;
      return '<div class="ev-card">' +
        '<div class="ev-top"><span class="ev-title">' + esc(ev.title) + '</span><span class="ev-type ' + typeCls + '">' + esc(ev.type) + '</span></div>' +
        '<div class="ev-meta">' + fmtDate(ev.date) + ' · <b>' + esc(ev.place) + '</b><br>주최 ' + esc(ev.host) + '</div>' +
        '<div class="ev-actions">' +
        '<button type="button" class="save ' + (saved ? 'is-on' : '') + '" data-save="' + esc(ev.date + '|' + ev.title) + '">' + (saved ? '✓ 내 캘린더에 담김' : '+ 내 캘린더에 담기') + '</button>' +
        '<button type="button" data-link="1">접수 링크 ↗</button>' +
        '</div>' +
        '<div class="ev-src">출처 ' + esc(ev.source) + ' · 확인일 ' + ev.checked + ' · 예시 데이터</div>' +
        '</div>';
    };

    var dayCards = selEvents.length ? selEvents.map(evCard).join('') :
      '<div class="empty-state" style="padding:18px 6px 10px"><b>이 날은 공식 일정이 없어요</b><p>겨울 비시즌이라 일정이 적어요. 아래 다음 시즌 일정을 봐 주세요.</p></div>';

    var dayDiary = selDiary.map(function (d) {
      return diaryCard(d);
    }).join('');

    var monthList = monthEvents.length ? monthEvents.map(evCard).join('') :
      '<div class="empty-state" style="padding:18px 6px"><b>이번 달 공식 일정이 아직 없어요</b><p>12~2월은 서킷·트랙데이가 거의 멈추는 비시즌입니다.</p></div>';

    screenCalendar.innerHTML =
      '<div class="page-head">' +
      '<p class="overline">드라이빙 캘린더 · 사진 일기</p>' +
      '<h1>달린 날을 모아 둡니다</h1>' +
      '</div>' +
      '<div class="demo-note"><span>⚠</span><span><b>시제품 예시 일정</b>입니다. 실제 접수 정보가 아니니 주최 공식 페이지에서 확인해 주세요.</span></div>' +

      '<div class="card cal-card">' +
      '<div class="cal-head">' +
      '<h2>' + y + '년 ' + (m + 1) + '월<span>' + (m + 1 === 12 ? '비시즌' : '') + '</span></h2>' +
      '<div class="cal-nav">' +
      '<button type="button" id="calPrev" aria-label="이전 달"><svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>' +
      '<button type="button" id="calNext" aria-label="다음 달"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>' +
      '</div></div>' +
      '<div class="cal-grid">' + cells + '</div>' +
      '</div>' +

      '<div class="card day-panel">' +
      '<div class="day-head"><h3>' + fmtDateFull(calView.sel) + '</h3>' +
      '<button type="button" class="btn btn-sm btn-ghost" id="writeDiary">일기 쓰기</button></div>' +
      dayCards +
      (dayDiary ? '<div style="margin-top:12px"><span class="mini-label">이 날의 일기</span>' + dayDiary + '</div>' : '') +
      '</div>' +

      '<div class="section-head"><h2>' + (m + 1) + '월 공식 일정</h2><span>공식 페이지만 사람이 확인 · 주 1회 갱신</span></div>' +
      monthList +
      '<div class="card pad" style="margin-top:10px">' +
      '<span class="mini-label">비시즌에 남는 것</span>' +
      '<p style="margin:0;font-size:11px;line-height:1.6;color:#c4ced8">다음 시즌 공식 일정 · 겨울 심차·정비 카드 · 지난 시즌 사진 일기(<b>1년 전 오늘</b>)가 남아 12~2월에도 앱을 여는 이유를 만듭니다.</p>' +
      '<div class="pill-row"><span class="pill">2027 시즌 일정</span><span class="pill">타이어 세트 점검</span><span class="pill">패드 마모(육안)</span><span class="pill">겨울 심차 (Phase 2)</span></div>' +
      '</div>' +

      '<div class="section-head"><h2>사진 일기</h2><span>장소 태그 · 짧은 메모 · 링크 공유</span></div>' +
      (state.diary.length ? state.diary.slice().sort(function (a, b) { return b.date.localeCompare(a.date); }).map(diaryCard).join('') :
        '<div class="card pad"><div class="empty-state"><b>아직 일기가 없어요</b><p>달린 날 사진과 메모를 남겨 보세요.</p></div></div>');

    $$('[data-day]', screenCalendar).forEach(function (b) {
      b.addEventListener('click', function () {
        calView.sel = b.getAttribute('data-day');
        renderCalendar();
      });
    });
    $('#calPrev').addEventListener('click', function () {
      calView.m -= 1; if (calView.m < 0) { calView.m = 11; calView.y -= 1; } renderCalendar();
    });
    $('#calNext').addEventListener('click', function () {
      calView.m += 1; if (calView.m > 11) { calView.m = 0; calView.y += 1; } renderCalendar();
    });
    $('#writeDiary').addEventListener('click', function () { openDiaryEditor(calView.sel); });
    $$('[data-save]', screenCalendar).forEach(function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-save');
        var idx = state.savedEvents.indexOf(key);
        if (idx === -1) { state.savedEvents.push(key); b.textContent = '✓ 내 캘린더에 담김'; b.classList.add('is-on'); toast('내 캘린더에 담았어요 · 하루 전 1회 알림'); }
        else { state.savedEvents.splice(idx, 1); b.textContent = '+ 내 캘린더에 담기'; b.classList.remove('is-on'); toast('캘린더에서 뺐어요'); }
        save();
      });
    });
    $$('[data-link]', screenCalendar).forEach(function (b) {
      b.addEventListener('click', function () { toast('시제품에서는 공식 페이지로 이동하지 않습니다'); });
    });
    $$('[data-diary]', screenCalendar).forEach(function (b) {
      b.addEventListener('click', function () { openDiaryView(b.getAttribute('data-diary')); });
    });
  }

  function diaryCard(d) {
    var photos = entryPhotos(d);
    var thumbs = photos.slice(0, 3).map(function (src) {
      return '<img src="' + src + '" alt="" loading="lazy">';
    }).join('');
    if (photos.length > 3) thumbs += '<span class="ph more">+' + (photos.length - 3) + '</span>';
    return '<button type="button" class="card diary-card" data-diary="' + esc(d.id) + '" style="width:100%;text-align:left;color:inherit">' +
      '<div class="diary-head"><span class="diary-date">' + fmtDate(d.date) + '</span><span class="diary-place">' + esc(d.place) + '</span></div>' +
      '<p class="diary-memo">' + esc(d.memo) + '</p>' +
      (thumbs ? '<div class="photo-row">' + thumbs + '</div>' : '') +
      '</button>';
  }

  function openDiaryView(id) {
    var d = null;
    state.diary.forEach(function (x) { if (x.id === id) d = x; });
    if (!d) return;
    var photos = entryPhotos(d);
    openSheet(
      '<h3 class="sheet-title">' + fmtDateFull(d.date) + '</h3>' +
      '<p class="sheet-sub">' + esc(d.place) + ' · 사진 ' + photos.length + '장</p>' +
      '<div class="slot-grid">' + photos.map(function (src) { return '<span class="slot filled"><img src="' + src + '" alt=""></span>'; }).join('') + '</div>' +
      '<p class="diary-memo" style="margin-top:12px">' + esc(d.memo) + '</p>' +
      '<div class="pill-row"><span class="pill">나만 보기</span><span class="pill">링크 공유 (만료·철회)</span><span class="pill">얼굴·번호판 가리기 1탭</span></div>' +
      '<button type="button" class="btn btn-ghost btn-block btn-sm" id="dvShare" style="margin-top:12px">보기 전용 링크 만들기</button>',
      function (root) {
        $('#dvShare', root).addEventListener('click', function () {
          toast('로그인 없이 열리는 링크를 만들었어요 · 만료·철회 가능 (시제품)');
        });
      }
    );
  }

  function openDiaryEditor(dateISO) {
    var courses = state.myCourses.map(function (id) { var c = courseById(id); return c ? c : null; }).filter(Boolean);
    var placeChips = courses.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>'; }).join('');
    var slots = state.adSlots;

    var html =
      '<h3 class="sheet-title">사진 일기 쓰기</h3>' +
      '<p class="sheet-sub">' + fmtDateFull(dateISO) + ' · 사진은 업로드할 때만 30초 광고 1편으로 20장이 열립니다. 주행 중 광고는 없어요.</p>' +
      '<div class="field"><label for="dDate">날짜</label><input id="dDate" type="date" value="' + dateISO + '"></div>' +
      '<div class="field"><label for="dPlace">장소 태그</label><select id="dPlace">' + placeChips + '<option value="circuit">인제스피디움</option><option value="etc">기타 장소</option></select></div>' +
      '<div class="field"><label for="dMemo">짧은 메모</label><textarea id="dMemo" placeholder="예: 새벽 6시, 안개. 2랩 돌고 커피."></textarea></div>' +
      '<div class="field"><label>사진 · <span id="dSlotCount">' + slots + '장 남음</span></label>' +
      '<div class="upload-note" id="dUploadNote">' + (slots > 0 ? '<b>20장 슬롯이 열려 있어요.</b> 사진을 고르면 장당 200~300KB로 자동 압축됩니다 (시제품은 원본 미리보기).' : '사진을 올리려면 <b>보상형 광고 1편(30초)</b>이 필요해요. 광고 1편당 20장이 열립니다.') + '</div>' +
      '<div class="slot-grid" id="dSlots"></div>' +
      '<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">' +
      '<button type="button" class="btn btn-ghost btn-sm" id="dAd">' + (slots > 0 ? '광고 더 보고 20장 추가' : '광고 보고 20장 열기') + '</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="dPick">사진 선택</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="dSample">샘플 사진</button>' +
      '</div>' +
      '<input type="file" id="dFile" accept="image/*" multiple hidden>' +
      '</div>' +
      '<button type="button" class="btn btn-primary btn-block" id="dSave" style="margin-top:16px">일기 저장</button>' +
      '<p class="sheet-sub" style="margin-top:10px;margin-bottom:0">사진 메타데이터의 촬영 좌표는 쓰지 않고, 고른 장소명만 남깁니다. 시제품에서는 새로 고침하면 사진 미리보기가 사라져요.</p>';

    openSheet(html, function (root) {
      var picked = [];
      function drawSlots() {
        var el = $('#dSlots', root);
        var count = state.adSlots;
        var grid = '';
        picked.forEach(function (src, i) {
          grid += '<span class="slot filled"><img src="' + src + '" alt=""><button type="button" data-rm="' + i + '" style="position:absolute;top:2px;right:2px;width:18px;height:18px;border-radius:50%;border:none;background:rgba(0,0,0,.65);color:#fff;font-size:10px;line-height:1;cursor:pointer">✕</button></span>';
        });
        if (picked.length < count) {
          grid += '<button type="button" class="slot" id="slotAdd" aria-label="사진 추가">+</button>';
        }
        var locked = Math.max(0, Math.min(8 - picked.length - (picked.length < count ? 1 : 0), 6));
        for (var i = 0; i < locked; i++) grid += '<span class="slot locked"><span class="lock"><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 10V7.5a4 4 0 018 0V10" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></span></span>';
        el.innerHTML = grid;
        $('#dSlotCount', root).textContent = count > 0 ? (count - picked.length) + '장 남음' : '0장 남음';
        var note = $('#dUploadNote', root);
        if (note) note.innerHTML = count > 0
          ? '<b>' + (count - picked.length) + '장 슬롯이 열려 있어요.</b> 사진을 고르면 장당 200~300KB로 자동 압축됩니다 (시제품은 원본 미리보기).'
          : '사진을 올리려면 <b>보상형 광고 1편(30초)</b>이 필요해요. 광고 1편당 20장이 열립니다.';
        var add = $('#slotAdd', root);
        if (add) add.addEventListener('click', function () { $('#dFile', root).click(); });
        $$('[data-rm]', root).forEach(function (b) {
          b.addEventListener('click', function () {
            picked.splice(Number(b.getAttribute('data-rm')), 1);
            drawSlots();
          });
        });
      }
      drawSlots();

      $('#dAd', root).addEventListener('click', function () {
        openAdModal(function () {
          state.adSlots += 20;
          save();
          drawSlots();
          toast('광고 1편 시청 완료 · 20장 슬롯이 열렸어요');
        });
      });
      $('#dPick', root).addEventListener('click', function () {
        if (state.adSlots - picked.length <= 0) { toast('먼저 광고를 보고 사진 슬롯을 열어 주세요'); return; }
        $('#dFile', root).click();
      });
      $('#dSample', root).addEventListener('click', function () {
        if (state.adSlots - picked.length <= 0) { toast('먼저 광고를 보고 사진 슬롯을 열어 주세요'); return; }
        var add = Math.min(3, state.adSlots - picked.length);
        for (var i = 0; i < add; i++) picked.push(photoUri(hashStr('new' + Date.now() + i), (i + 2) % 5));
        drawSlots();
        toast(add + '장을 채웠어요 (샘플)');
      });
      $('#dFile', root).addEventListener('change', function (e) {
        var files = Array.prototype.slice.call(e.target.files || []);
        files.slice(0, Math.max(0, state.adSlots - picked.length)).forEach(function (f) {
          var reader = new FileReader();
          reader.onload = function () {
            picked.push(String(reader.result));
            drawSlots();
          };
          reader.readAsDataURL(f);
        });
        e.target.value = '';
      });

      $('#dSave', root).addEventListener('click', function () {
        var date = $('#dDate', root).value || dateISO;
        var sel = $('#dPlace', root);
        var place = sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : '드라이브';
        var memo = $('#dMemo', root).value.trim() || '짧은 메모 없이 저장한 날.';
        var id = 'd-' + Date.now();
        var entry = { id: id, date: date, placeId: sel.value, place: place, memo: memo, photos: picked.length, tone: 1 };
        state.diary.push(entry);
        state.adSlots = Math.max(0, state.adSlots - picked.length);
        photoCache[id] = picked.slice();
        save();
        closeSheet();
        calView.sel = date;
        calView.y = Number(date.slice(0, 4));
        calView.m = Number(date.slice(5, 7)) - 1;
        renderCalendar();
        toast('일기를 저장했어요 · ' + fmtDate(date));
      });
    });
  }

  /* ---------------- 광고 모달 ---------------- */
  function openAdModal(onDone) {
    var wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML =
      '<div class="modal" role="dialog" aria-modal="true">' +
      '<h3>사진 업로드 · 보상형 광고</h3>' +
      '<p>정차·비주행 동작에서만 나오는 30초 광고 1편. 시청하면 사진 20장 슬롯이 열립니다. 주행 중에는 어떤 광고도 없어요.</p>' +
      '<div class="ad-box"><div class="ad-visual"><span class="ad-badge">AD · 예시</span><strong>겨울 타이어, 지금 점검하세요</strong><span>코피 제휴 샵에서 무료 점검</span></div>' +
      '<div class="ad-progress"><div class="ad-bar"><i id="adFill"></i></div><div class="ad-meta"><span id="adClock">30초</span><b>1편 = 20장</b></div></div></div>' +
      '<div class="switch-row"><span>데모: 3초 빠른 재생</span><button type="button" class="switch on" id="adFast" aria-label="빠른 재생"><i></i></button></div>' +
      '<div style="display:flex;gap:8px;margin-top:14px">' +
      '<button type="button" class="btn btn-quiet btn-block btn-sm" id="adClose">닫기</button>' +
      '<button type="button" class="btn btn-primary btn-block btn-sm" id="adGo">보고 열기</button>' +
      '</div></div>';
    $('.app').appendChild(wrap);
    var fast = true, done = false, timer = null;
    var fill = $('#adFill', wrap), clock = $('#adClock', wrap);
    $('#adFast', wrap).addEventListener('click', function () {
      fast = !fast;
      this.classList.toggle('on', fast);
    });
    function close() {
      clearInterval(timer);
      wrap.remove();
    }
    $('#adClose', wrap).addEventListener('click', close);
    $('#adGo', wrap).addEventListener('click', function () {
      if (done) return;
      done = true;
      var btn = $('#adGo', wrap);
      btn.textContent = '재생 중…';
      btn.disabled = true;
      var total = fast ? 3 : 30;
      var t = 0;
      timer = setInterval(function () {
        t += 0.1;
        var pct = Math.min(100, (t / total) * 100);
        fill.style.width = pct + '%';
        clock.textContent = (fast ? '데모 ' : '') + Math.max(0, total - t).toFixed(0) + '초';
        if (t >= total) {
          clearInterval(timer);
          clock.textContent = '시청 완료';
          btn.textContent = '완료';
          setTimeout(function () {
            close();
            if (onDone) onDone();
          }, 500);
        }
      }, 100);
    });
  }

  /* ---------------- 탭 ---------------- */
  var tabs = $$('.tab');
  function setTab(name) {
    tabs.forEach(function (t) { t.classList.toggle('is-active', t.getAttribute('data-tab') === name); });
    $$('.screen').forEach(function (s) {
      s.classList.toggle('is-active', s.getAttribute('data-screen') === name);
    });
    $('#main').scrollTop = 0;
    if (name === 'recap') renderRecap();
    if (name === 'calendar') renderCalendar();
    if (name === 'drive') {
      if (drive.builtFor !== state.courseId + ':' + state.dir) buildDrive();
    }
    if (name === 'course') renderCourse();
  }
  tabs.forEach(function (t) {
    t.addEventListener('click', function () { setTab(t.getAttribute('data-tab')); });
  });

  /* ---------------- 시작 ---------------- */
  function renderAll() {
    applyVehicle();
    renderCourse();
    renderRecap();
    renderCalendar();
    driveBuilt = false;
    if ($('#screen-drive').classList.contains('is-active')) buildDrive();
  }

  applyVehicle();
  renderCourse();
  renderRecap();
  renderCalendar();
  buildDrive();

  // 외부에서 상태를 확인할 수 있는 최소 진단용 노출
  window.__coPi = {
    state: function () { return state; },
    audit: function () {
      var app = $('.app');
      var ar = app.getBoundingClientRect();
      var wide = [];
      $$('.app *').forEach(function (el) {
        var layer = el.closest('.overlay, .sheet');
        if (layer) {
          if (layer.classList.contains('overlay') && !layer.classList.contains('is-open')) return;
          if (layer.classList.contains('sheet') && !layer.classList.contains('is-open')) return;
        }
        var r = el.getBoundingClientRect();
        if (!r.width || !r.height) return;
        if (r.right > ar.right + 1 || r.left < ar.left - 1) {
          var s = el, scrollable = false;
          while (s && s !== app) {
            var cs = getComputedStyle(s);
            if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && s.scrollWidth > s.clientWidth) { scrollable = true; break; }
            s = s.parentElement;
          }
          if (!scrollable) wide.push({ tag: el.tagName, cls: String(el.className).slice(0, 50), right: Math.round(r.right), left: Math.round(r.left) });
        }
      });
      return {
        appScrollW: app.scrollWidth,
        appClientW: app.clientWidth,
        docScrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        wide: wide.slice(0, 10),
        errors: window.__coPiErrors
      };
    },
    tab: function (name) { setTab(name); },
    openPreview: openPreview,
    openCourseDetail: openCourseDetail,
    openSoundSheet: openSoundSheet,
    openVehicleSheet: openVehicleSheet,
    openNaviSheet: openNaviSheet,
    openFinder: openFinder,
    openNewCourse: openNewCourse,
    openDiaryEditor: openDiaryEditor,
    openAdModal: openAdModal,
    startLap: startLap,
    sim: function (kind) {
      playSound(state.sound);
      if (kind === 'hard') announce('전방 급한 <span class="cap-corner">우 코너</span>, 충분히 감속하세요', '2단계 예고 · 1~2초', true);
      else announce('전방 완만한 <span class="cap-corner">좌 코너</span>', '2단계 예고 · 1~2초');
    }
  };
})();
