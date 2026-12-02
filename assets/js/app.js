/* Africa Zonal Community Development Framework — results dashboard (2026 onwards).
   Data: live database, or the bundled snapshot in data/azf-data.js (see data-loader.js).
   One year is shown at a time and compared with the previous year that has zone totals. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  function boot() {
    window.AZF_loadData().then(start, function () {
      $('lede').textContent = 'The dashboard data could not be loaded. Please refresh the page.';
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  function start(M) {

  var COL = {
    P: { c: '#02538A', l: '#B1CBDA', x: '#D8E9F7', name: 'Goal & Purpose' },
    '1': { c: '#B98900', l: '#FFE699', x: '#FFF6D7', name: 'Outcome 1 · Quality education & employment skills' },
    '2': { c: '#D45A12', l: '#F8CCAF', x: '#FDEBDF', name: 'Outcome 2 · Reduced disease burden' },
    '3': { c: '#A63D6E', l: '#E5B5CB', x: '#F6E2EB', name: 'Outcome 3 · Economic inclusion' },
    '4': { c: '#2A8A52', l: '#C4DFB4', x: '#EAF2E3', name: 'Outcome 4 · Safe environments for all' }
  };
  var KPIS = [
    { key: '05', so: 'P', tag: 'Purpose', label: 'Individuals reached through all TSA projects & programmes' },
    { key: '05a', so: 'P', tag: 'Purpose', label: 'Unique individuals reached through projects', note: 'New measure in 2026' },
    { key: '1.1.2', so: '1', tag: 'Outcome 1', label: 'Schools operated by TSA' },
    { key: '1.1.1.1', so: '1', tag: 'Outcome 1', label: 'Children enrolled in basic education in TSA schools' },
    { key: '1.2.1.1', so: '1', tag: 'Outcome 1', label: 'Youth enrolled in upper secondary school', note: 'New figure in 2026' },
    { key: '2.1.1', so: '2', tag: 'Outcome 2', label: 'People reached by health prevention measures' },
    { key: '2.1.6', so: '2', tag: 'Outcome 2', label: 'TSA clinics and medical institutions' },
    { key: '2.1.4', so: '2', tag: 'Outcome 2', label: 'People treated for non-communicable (NCD) or communicable diseases' },
    { key: '3.2.2', so: '3', tag: 'Outcome 3', label: 'People in savings & lending groups / entrepreneurship programmes' },
    { key: '4.1.5', so: '4', tag: 'Outcome 4', label: "People sensitized on gender issues & women's rights" }
  ];

  var D, Y, P, IND, RES, TTY, byKey, ttyBy, val;
  function useYear(y) {
    D = window.AZF_view(M, y); Y = D.year; P = D.prev;
    IND = D.indicators; RES = D.results; TTY = D.territories;
    byKey = {}; IND.forEach(function (d) { byKey[d.key] = d; });
    ttyBy = {}; TTY.forEach(function (t) { ttyBy[t.tty] = t; });
    val = {}; RES.forEach(function (r) { val[r.key + '|' + r.tty] = r; });
    document.querySelectorAll('[data-y]').forEach(function (e) { e.textContent = String(Y); });
    document.querySelectorAll('[data-yp]').forEach(function (e) { e.textContent = P ? String(P) : 'previous year'; });
    document.title = 'Africa Zonal Community Development Framework — ' + Y + ' Results';
    var dl = $('dl-summary'), yy = Y;
    if (dl) window.AZF_summaryPdf(M, Y).then(function (pdf) {
      if (yy !== Y) return;
      dl.href = pdf || 'summary.html?year=' + Y + '&print=1';
      if (pdf) dl.setAttribute('download', 'AZF-' + Y + '-summary.pdf'); else dl.removeAttribute('download');
      $('dl-summary-sub').textContent = pdf ? '(PDF)' : '(print or save as PDF)';
    });
  }
  var S = { so: 'all', tty: '', key: '05', only: false, open: null };
  var MOBILE = window.matchMedia('(max-width: 680px)');

  // ---------- helpers ----------
  var nf = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
  function fmt(v, unit) {
    if (v === null || v === undefined || isNaN(+v)) return '—';
    return unit === 'pct' ? Math.round(+v) + '%' : nf.format(+v);
  }
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (attrs[k] === null || attrs[k] === undefined) return;
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'class') e.className = attrs[k];
      else if (k === 'style') Object.keys(attrs.style).forEach(function (p) { e.style.setProperty(p, attrs.style[p]); });
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function change(d) {
    if (d.unit === 'text' || d.zp === null || d.zc === null) return null;
    if (d.unit === 'pct') return { v: Math.round(d.zc - d.zp), u: ' pts' };
    if (d.zp > 0) return { v: Math.round((d.zc / d.zp - 1) * 100), u: '%' };
    return null;
  }
  function chgEl(d) {
    var c = change(d);
    if (!c) return el('span', { class: 'muted', text: '—' });
    var word = c.v >= 0 ? 'up' : 'down';
    return el('span', { class: word }, [(c.v > 0 ? '+' : c.v < 0 ? '−' : '') + Math.abs(c.v) + c.u]);
  }
  function nReported(key) { return RES.filter(function (r) { return r.key === key && r.value !== null; }).length; }
  function visible() {
    return IND.filter(function (d) {
      if (S.so !== 'all' && d.so !== S.so) return false;
      if (S.only && (d.zc === null || d.unit === 'text')) return false;
      return true;
    });
  }
  function mix(a, b, t) {
    var pa = [1, 3, 5].map(function (i) { return parseInt(a.substr(i, 2), 16); });
    var pb = [1, 3, 5].map(function (i) { return parseInt(b.substr(i, 2), 16); });
    return 'rgb(' + pa.map(function (x, i) { return Math.round(x + (pb[i] - x) * t); }).join(',') + ')';
  }
  function announce(msg) { var a = $('announce'); a.textContent = ''; setTimeout(function () { a.textContent = msg; }, 30); }

  // ---------- static parts ----------
  function drawHeader() {
    var reached = byKey['05'];
    var nT = new Set(RES.filter(function (r) { return r.value !== null; }).map(function (r) { return r.tty; })).size;
    var lede = $('lede'); lede.textContent = '';
    lede.append('In ' + Y + ', ', el('strong', { text: String(nT) }), ' of ' + TTY.length + ' reporting units submitted figures.');
    if (reached && reached.zc !== null) {
      lede.append(' TSA projects and programmes reached ', el('strong', { text: fmt(reached.zc) }), ' people');
      lede.append(P && reached.zp !== null ? el('span', {}, [', against ', el('strong', { text: fmt(reached.zp) }), ' in ' + P + '.']) : '.');
    }
    var ul = $('kpis'); ul.textContent = '';
    KPIS.forEach(function (k) {
      var d = byKey[k.key]; if (!d) return;
      var col = COL[k.so];
      var chg = d.zc === null
        ? el('span', { class: 'chg', text: P && d.zp !== null ? P + ': ' + fmt(d.zp, d.unit) : '' })
        : d.zp === null || !P
        ? el('span', { class: 'chg', text: k.note && Y === 2026 ? k.note : P ? 'No ' + P + ' figure' : '' })
        : el('span', { class: 'chg' }, [chgEl(d), ' vs ' + P + ' (' + fmt(d.zp, d.unit) + ')']);
      ul.appendChild(el('li', { class: 'kpi' + (d.zc === null ? ' kpi-empty' : ''), style: { '--k': col.c, '--kl': col.l } }, [
        el('span', { class: 'tag', text: k.tag }),
        el('span', { class: 'val', text: d.zc === null ? 'Not yet' : fmt(d.zc, d.unit) }),
        el('span', { class: 'lab', text: k.label }),
        chg
      ]));
    });
    var sel = $('tty-select');
    while (sel.options.length > 1) sel.remove(1);
    TTY.forEach(function (t) { sel.appendChild(el('option', { value: t.tty, text: t.territory })); });
    if ($('built')) $('built').textContent = D.live ? 'Figures load live from the admin database' + (D.built ? ', last edited ' + D.built : '') + '.' : 'Showing the bundled data snapshot (' + D.source + ', ' + D.built + ').';
  }
  function drawYears() {
    var box = $('year-pick'), sel = $('year-select');
    if (!box) return;
    box.hidden = D.years.length < 2;
    sel.textContent = '';
    D.years.slice().reverse().forEach(function (y) { sel.appendChild(el('option', { value: String(y), text: String(y) })); });
    sel.value = String(Y);
  }

  // ---------- indicator table ----------
  function drawTable() {
    var tb = $('ind-body'); tb.textContent = '';
    var lastGrp = null;
    var tty = S.tty ? ttyBy[S.tty] : null;
    $('th-tty').textContent = tty ? tty.territory : 'Selected territory';
    visible().forEach(function (d) {
      var col = COL[d.so], grp = d.so + '|' + d.er;
      if (grp !== lastGrp) {
        lastGrp = grp;
        tb.appendChild(el('tr', { class: 'grp', style: { '--gx': col.x } }, [
          el('td', { colspan: '7', text: d.er ? 'Expected result ' + d.er + ' · ' + (d.er_name || '') : col.name })
        ]));
      }
      var isSel = d.key === S.key;
      var isOpen = MOBILE.matches && S.open === d.key;
      var btn = el('button', { type: 'button', class: 'pick', 'aria-pressed': String(isSel), title: d.full, text: d.indicator,
        'aria-expanded': MOBILE.matches ? String(isOpen) : null, 'aria-controls': isOpen ? 'inline-' + d.key : null });
      btn.addEventListener('click', function (e) { e.stopPropagation(); pick(d.key); });
      var v25, v26;
      if (d.unit === 'text') { v25 = el('span', { class: 'muted', text: '—' }); v26 = el('span', { class: 'muted', text: d.zc_note ? 'Qualitative' : 'No data' }); }
      else { v25 = document.createTextNode(fmt(d.zp, d.unit)); v26 = el('span', { class: 'v26', text: fmt(d.zc, d.unit) }); }
      var ttyCell;
      if (tty) {
        var r = val[d.key + '|' + S.tty];
        ttyCell = el('td', { class: 'n', 'data-label': tty.territory }, [r && r.value !== null ? el('strong', { text: fmt(r.value, d.unit) }) : el('span', { class: 'muted', text: r && r.note ? r.note : '—' })]);
      } else {
        ttyCell = el('td', { class: 'n blank', 'data-label': 'Selected territory' });
      }
      var tr = el('tr', { class: 'row' + (isSel ? ' sel' : ''), style: { '--rc': col.c, '--rx': col.x } }, [
        el('td', { class: 'ref', text: d.key }),
        el('td', { class: 'label' }, [btn]),
        el('td', { class: 'n', 'data-label': P ? String(P) : 'Previous' }, [v25]),
        el('td', { class: 'n', 'data-label': String(Y) }, [v26]),
        el('td', { class: 'n', 'data-label': 'Change' }, [chgEl(d)]),
        el('td', { class: 'n', 'data-label': 'Territories reporting' }, [el('span', { class: 'pill', text: String(nReported(d.key)) })]),
        ttyCell
      ]);
      tr.addEventListener('click', function () { pick(d.key); });
      tb.appendChild(tr);
      if (isOpen) tb.appendChild(inlineDetail(d, col));
    });
    if (!tb.children.length) tb.appendChild(el('tr', {}, [el('td', { colspan: '7', class: 'muted', text: 'No indicators match these filters.' })]));
  }

  // On phones, tapping an indicator opens its territory results right under it.
  function pick(k) {
    if (!MOBILE.matches) { selectKey(k, true); return; }
    S.open = S.open === k ? null : k; S.key = k; redraw();
    var row = document.querySelector('#ind-body tr.row.sel');
    if (row) row.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    announce(S.open ? 'Opened ' + k + ': ' + byKey[k].indicator + '. Territory results shown below it.' : 'Closed ' + k);
  }
  function territoryRows(d) {
    return RES.filter(function (r) { return r.key === d.key && r.value !== null; })
      .sort(function (a, b) { return b.value - a.value; })
      .map(function (r) { return { id: r.tty, label: ttyBy[r.tty].territory, v: r.value, text: fmt(r.value, d.unit), note: r.note }; });
  }
  function inlineDetail(d, col) {
    var ol = el('ol', { class: 'bars', 'aria-label': 'Territory figures for ' + d.key + ', highest first' });
    barList(ol, territoryRows(d), { fill: col.l, stroke: col.c, max: d.unit === 'pct' ? 100 : null,
      empty: d.unit === 'text' ? 'Qualitative indicator — see the Stories of change page.' : 'No territory submitted a figure for this indicator in ' + Y + '.' });
    var notes = RES.filter(function (r) { return r.key === d.key && r.note; });
    var box = el('div', { class: 'inline-box', id: 'inline-' + d.key }, [
      el('p', { class: 'inline-full', text: d.full }),
      el('p', { class: 'inline-h', text: 'Results by territory, ' + Y }),
      ol,
      d.zc_note && d.unit !== 'text' ? el('p', { class: 'inline-note' }, [el('b', { text: 'Note: ' }), d.zc_note]) : null,
      notes.length ? el('p', { class: 'inline-note', text: notes.map(function (r) { return ttyBy[r.tty].territory + ': ' + r.note; }).join(' · ') }) : null,
      el('button', { type: 'button', class: 'inline-close', text: 'Close' })
    ]);
    box.querySelector('.inline-close').addEventListener('click', function (e) { e.stopPropagation(); pick(d.key); });
    var tr = el('tr', { class: 'inline-detail', style: { '--rc': col.c, '--rx': col.x } }, [el('td', { colspan: '7' }, [box])]);
    tr.addEventListener('click', function (e) { e.stopPropagation(); });
    return tr;
  }
  if (MOBILE.addEventListener) MOBILE.addEventListener('change', function () { S.open = null; drawTable(); });

  // ---------- bar list (accessible HTML chart) ----------
  function barList(ol, rows, opt) {
    ol.textContent = '';
    if (!rows.length) { ol.appendChild(el('li', { class: 'empty', text: opt.empty })); return; }
    var max = opt.max || Math.max.apply(null, rows.map(function (r) { return r.v; })) || 1;
    rows.forEach(function (r) {
      var pct = Math.max(0, Math.min(100, r.v / max * 100));
      var pressed = r.id === S.tty;
      var b = el('button', { type: 'button', class: 'bar-btn', 'aria-pressed': String(pressed),
        'aria-label': r.label + ': ' + r.text + (r.note ? ' (' + r.note + ')' : ''), title: r.note || '' }, [
        el('span', { class: 'bl', 'aria-hidden': 'true', text: r.label }),
        el('span', { class: 'bt', 'aria-hidden': 'true' }, [
          el('span', { class: 'bf', style: { width: 'calc((100% - 78px) * ' + (pct / 100).toFixed(4) + ')', '--fill': opt.fill, '--stroke': opt.stroke } }),
          el('span', { class: 'bv', text: r.text })
        ])
      ]);
      b.addEventListener('click', function () { selectTty(S.tty === r.id && opt.toggle ? '' : r.id, true); });
      ol.appendChild(el('li', {}, [b]));
    });
  }

  function drawSelected() {
    var d = byKey[S.key]; if (!d) return;
    var col = COL[d.so];
    $('sel-title').textContent = d.key + ' — ' + d.full;
    var meta = [col.name]; if (d.er) meta.push('Expected result ' + d.er + (d.er_name ? ' · ' + d.er_name : '')); if (d.sdg) meta.push(d.sdg);
    $('sel-meta').textContent = meta.join('  ·  ');
    var zl = $('sel-zone'); zl.textContent = '';
    d.series.forEach(function (p) {
      var cur = p.year === Y;
      zl.appendChild(el('div', { class: cur ? 'cur' : null }, [el('dt', { text: 'Zone ' + p.year }),
        el('dd', { text: d.unit === 'text' ? (cur && d.zc_note ? 'Qualitative' : '—') : fmt(p.value, d.unit) })]));
    });
    barList($('bars'), territoryRows(d), { fill: col.l, stroke: col.c, max: d.unit === 'pct' ? 100 : null,
      empty: d.unit === 'text' ? 'Qualitative indicator — see the stories section below.' : 'No territory submitted a figure for this indicator in ' + Y + '.' });
    var notes = $('bar-notes'); notes.textContent = '';
    if (d.zc_note && d.unit !== 'text') notes.appendChild(el('li', {}, [el('b', { text: 'Zone: ' }), d.zc_note]));
    RES.filter(function (r) { return r.key === d.key && r.note; }).forEach(function (r) {
      notes.appendChild(el('li', {}, [el('b', { text: ttyBy[r.tty].territory + ': ' }), r.note]));
    });
    if (d.unit === 'pct') notes.appendChild(el('li', {}, [el('b', { text: 'Scale: ' }), 'bars run from 0% to 100%.']));
  }

  // ---------- heat map (table with roving focus) ----------
  function drawHeat() {
    var t = $('heat'); t.textContent = '';
    var inds = visible().filter(function (d) { return d.unit !== 'text'; });
    var head = el('tr', {}, [el('th', { scope: 'col' }, [el('span', { class: 'sr-only', text: 'Indicator' })])]);
    TTY.forEach(function (tt) {
      var b = el('button', { type: 'button', 'aria-pressed': String(tt.tty === S.tty), 'aria-label': 'Select ' + tt.territory, title: tt.territory, text: tt.tty });
      b.addEventListener('click', function () { selectTty(S.tty === tt.tty ? '' : tt.tty, true); });
      head.appendChild(el('th', { scope: 'col' }, [el('abbr', { title: tt.territory }, [b])]));
    });
    t.appendChild(el('thead', {}, [head]));
    var tb = el('tbody');
    var first = true;
    inds.forEach(function (d) {
      var col = COL[d.so];
      var lb = el('button', { type: 'button', 'aria-pressed': String(d.key === S.key), title: d.full, text: d.key + '  ' + d.indicator });
      lb.addEventListener('click', function () { selectKey(d.key, true); });
      var tr = el('tr', {}, [el('th', { scope: 'row' }, [lb])]);
      var vals = TTY.map(function (tt) { var r = val[d.key + '|' + tt.tty]; return r && r.value !== null ? r.value : null; });
      var mx = d.unit === 'pct' ? 100 : Math.max.apply(null, vals.map(function (v) { return v || 0; })) || 1;
      TTY.forEach(function (tt, i) {
        var v = vals[i], r = val[d.key + '|' + tt.tty];
        var isSel = d.key === S.key && tt.tty === S.tty;
        var label = tt.territory + ', ' + d.key + ' ' + d.indicator + ': ' + (v !== null ? fmt(v, d.unit) : (r && r.note ? r.note : 'not reported'));
        var c = el('button', { type: 'button', class: 'cell' + (isSel ? ' sel' : ''), 'aria-label': label, title: label, tabindex: first ? '0' : '-1', 'data-k': d.key, 'data-t': tt.tty });
        first = false;
        if (v !== null) c.style.background = mix(col.x, col.c, 0.15 + 0.85 * Math.sqrt(Math.max(0, v) / mx));
        c.addEventListener('click', function () { S.key = d.key; S.tty = tt.tty; $('tty-select').value = tt.tty; redraw(); announce(label); });
        tr.appendChild(el('td', {}, [c]));
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
  }
  // Arrow-key navigation inside the heat map so it is one tab stop, not hundreds.
  $('heat').addEventListener('keydown', function (e) {
    var cell = e.target.closest && e.target.closest('.cell'); if (!cell) return;
    var td = cell.parentElement, tr = td.parentElement, ci = Array.prototype.indexOf.call(tr.children, td);
    var target = null;
    if (e.key === 'ArrowRight') target = td.nextElementSibling;
    else if (e.key === 'ArrowLeft') target = ci > 1 ? td.previousElementSibling : null;
    else if (e.key === 'ArrowDown') target = tr.nextElementSibling && tr.nextElementSibling.children[ci];
    else if (e.key === 'ArrowUp') target = tr.previousElementSibling && tr.previousElementSibling.children[ci];
    else if (e.key === 'Home') target = tr.children[1];
    else if (e.key === 'End') target = tr.lastElementChild;
    if (!target) return;
    var nb = target.querySelector('.cell'); if (!nb) return;
    e.preventDefault();
    cell.setAttribute('tabindex', '-1'); nb.setAttribute('tabindex', '0'); nb.focus();
  });

  // ---------- coverage & profile ----------
  function drawCoverage() {
    var col = S.so === 'all' ? COL.P : COL[S.so];
    var keep = {}; IND.forEach(function (d) { if (S.so === 'all' || d.so === S.so) keep[d.key] = 1; });
    var rows = TTY.map(function (t) {
      var n = RES.filter(function (r) { return r.tty === t.tty && r.value !== null && keep[r.key]; }).length;
      return { id: t.tty, label: t.territory, v: n, text: n + (n === 1 ? ' indicator' : ' indicators') };
    }).sort(function (a, b) { return b.v - a.v; });
    barList($('cov-bars'), rows, { fill: col.l, stroke: col.c, toggle: true, empty: '' });
  }
  function drawProfile() {
    var t = ttyBy[S.tty], box = $('tty-profile');
    box.textContent = '';
    $('tty-name').textContent = t ? t.territory : 'All territories';
    $('tty-countries').textContent = t ? 'Covers: ' + t.countries : 'Pick a territory in the filters, the coverage chart or the reporting map.';
    if (!t) return;
    var keep = {}; visible().forEach(function (d) { keep[d.key] = d; });
    var rows = RES.filter(function (r) { return r.tty === t.tty && r.value !== null && keep[r.key]; });
    if (!rows.length) { box.appendChild(el('p', { class: 'empty', text: 'No ' + Y + ' figures for this selection.' })); return; }
    var tb = el('tbody');
    rows.forEach(function (r) {
      var d = keep[r.key];
      var b = el('button', { type: 'button', class: 'pick', 'aria-pressed': String(r.key === S.key), text: d.indicator, title: d.full });
      b.addEventListener('click', function () { selectKey(r.key, true); });
      tb.appendChild(el('tr', {}, [el('td', { class: 'ref', text: r.key }), el('td', {}, [b]), el('td', { class: 'n' }, [el('strong', { text: fmt(r.value, d.unit) })])]));
    });
    box.appendChild(el('div', { class: 'table-scroll', style: { 'max-height': '380px' }, tabindex: '0', role: 'region', 'aria-label': t.territory + ' figures' }, [
      el('table', { class: 'profile' }, [
        el('caption', { class: 'sr-only', text: Y + ' figures reported by ' + t.territory }),
        el('thead', {}, [el('tr', {}, [el('th', { scope: 'col', text: 'Ref' }), el('th', { scope: 'col', text: 'Indicator' }), el('th', { scope: 'col', class: 'n', text: String(Y) })])]),
        tb
      ])
    ]));
  }

  // ---------- state changes ----------
  function syncPressed() {
    document.querySelectorAll('.chip, .hot').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.so === S.so)); });
  }
  function redraw() { syncPressed(); drawTable(); drawSelected(); drawHeat(); drawCoverage(); drawProfile(); writeHash(); }
  function setSo(so) {
    S.so = so;
    if (so !== 'all') {
      var cur = byKey[S.key];
      if (!cur || cur.so !== so) {
        var f = IND.find(function (d) { return d.so === so && d.unit !== 'text' && d.zc !== null; });
        if (f) S.key = f.key;
      }
    }
    redraw();
    announce(so === 'all' ? 'Showing all outcomes' : 'Showing ' + COL[so].name);
  }
  function selectKey(k, say) {
    S.key = k; redraw();
    if (say) announce('Selected indicator ' + k + ': ' + byKey[k].indicator + '. Results by territory updated.');
  }
  function selectTty(code, say) {
    S.tty = code; $('tty-select').value = code; redraw();
    if (say) announce(code ? 'Selected territory ' + ttyBy[code].territory : 'Showing all territories');
  }
  function writeHash() {
    var p = [];
    if (Y !== D.years[D.years.length - 1]) p.push('year=' + Y);
    if (S.so !== 'all') p.push('so=' + S.so);
    if (S.tty) p.push('tty=' + S.tty);
    if (S.key !== '05') p.push('ind=' + encodeURIComponent(S.key));
    var h = p.length ? '#' + p.join('&') : ' ';
    try { history.replaceState(null, '', h === ' ' ? location.pathname + location.search : h); } catch (e) { /* file:// */ }
  }
  function readHash() {
    (location.hash || '').replace(/^#/, '').split('&').forEach(function (kv) {
      var p = kv.split('='); var v = decodeURIComponent(p[1] || '');
      if (p[0] === 'so' && (v === 'all' || COL[v])) S.so = v;
      if (p[0] === 'tty' && ttyBy[v]) S.tty = v;
      if (p[0] === 'ind' && byKey[v]) S.key = v;
    });
  }

  document.querySelectorAll('.chip').forEach(function (b) { b.addEventListener('click', function () { setSo(b.dataset.so); }); });
  document.querySelectorAll('.hot').forEach(function (b) { b.addEventListener('click', function () { setSo(S.so === b.dataset.so ? 'all' : b.dataset.so); }); });
  $('tty-select').addEventListener('change', function (e) { selectTty(e.target.value, true); });
  $('only-data').addEventListener('change', function (e) { S.only = e.target.checked; redraw(); });

  if ($('year-select')) $('year-select').addEventListener('change', function (e) {
    var keepTty = S.tty;
    useYear(+e.target.value); drawYears(); drawHeader();
    S.tty = ttyBy[keepTty] ? keepTty : ''; $('tty-select').value = S.tty;
    if (!byKey[S.key]) S.key = '05';
    redraw();
    announce('Showing ' + Y + ' results' + (P ? ', compared with ' + P : '') + '.');
  });

  useYear(window.AZF_askedYear());
  drawYears();
  drawHeader();
  readHash();
  $('tty-select').value = S.tty;
  redraw();
  }
})();
