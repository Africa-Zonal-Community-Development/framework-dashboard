/* Shared data loader for the AZF pages.
   Reads live data from Supabase (edited in the admin console) and falls back to
   the bundled snapshot in data/azf-data.js if the database can't be reached.

   Data covers several years (2025 baseline, 2026, 2027, 2028):
   - years:   which years exist and which are published on the public site
   - zone:    zone totals per indicator and year
   - results: territory figures per indicator and year
   AZF_view(model, year) turns that into what a page shows for one year. */
(function () {
  'use strict';
  var num = function (v) { return v === null || v === undefined || v === '' ? null : +v; };

  function loadLive() {
    var C = window.AZF_CONFIG;
    if (!C || !window.fetch) return Promise.reject(new Error('no config'));
    var h = { apikey: C.supabaseKey, Authorization: 'Bearer ' + C.supabaseKey };
    var get = function (path) {
      return fetch(C.supabaseUrl + '/rest/v1/' + path, { headers: h }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status); return r.json();
      });
    };
    return Promise.all([
      get('territories?select=tty,territory,countries,updated_at&order=sort.asc,tty.asc'),
      get('indicators?select=key,so,er,er_name,indicator,full_text,unit,sdg,global_manual,updated_at&order=sort.asc,key.asc'),
      get('results?select=key,tty,year,value,note,updated_at&limit=50000'),
      get('years?select=year,published,note,updated_at&order=year.asc'),
      get('zone_totals?select=key,year,value,note,updated_at&limit=20000')
    ]).then(function (a) {
      var stamps = [];
      [a[0], a[1], a[2], a[3], a[4]].forEach(function (rows) { rows.forEach(function (r) { if (r.updated_at) stamps.push(r.updated_at); }); });
      stamps.sort();
      return normalize({
        version: 2, live: true, source: 'live database',
        built: stamps.length ? stamps[stamps.length - 1].slice(0, 10) : '',
        updated: stamps.length ? stamps[stamps.length - 1] : '',
        years: a[3], territories: a[0],
        indicators: a[1].map(function (d) { return { key: d.key, so: d.so, er: d.er || '', er_name: d.er_name || '', indicator: d.indicator, full: d.full_text || d.indicator, unit: d.unit, sdg: d.sdg, global_manual: d.global_manual }; }),
        zone: a[4], results: a[2]
      });
    });
  }

  // Accepts the multi-year format (version 2) and the original 2026-only snapshot.
  function normalize(raw) {
    var M = { live: !!raw.live, source: raw.source || '', built: raw.built || '', updated: raw.updated || '', territories: raw.territories, indicators: [], zone: {}, results: [], years: [] };
    if (raw.version === 2) {
      M.years = raw.years.map(function (y) { return { year: +y.year, published: !!y.published, note: y.note || null }; });
      M.indicators = raw.indicators.map(function (d) { return Object.assign({}, d, { full: d.full || d.full_text || d.indicator }); });
      raw.zone.forEach(function (z) { (M.zone[z.key] = M.zone[z.key] || {})[+z.year] = { value: num(z.value), note: z.note || null }; });
      M.results = raw.results.map(function (r) { return { key: r.key, tty: r.tty, year: +(r.year || 2026), value: num(r.value), note: r.note || null }; });
    } else {
      M.years = [{ year: 2025, published: true, note: 'Baseline (zone totals only)' }, { year: 2026, published: true, note: null }];
      raw.indicators.forEach(function (d) {
        M.indicators.push({ key: d.key, so: d.so, er: d.er || '', er_name: d.er_name || '', indicator: d.indicator, full: d.full || d.indicator, unit: d.unit, sdg: d.sdg, global_manual: d.global_manual });
        var z = M.zone[d.key] = {};
        if (d.z2025 != null) z[2025] = { value: num(d.z2025), note: null };
        if (d.z2026 != null || d.z2026_note) z[2026] = { value: num(d.z2026), note: d.z2026_note || null };
      });
      M.results = raw.results.map(function (r) { return { key: r.key, tty: r.tty, year: 2026, value: num(r.value), note: r.note || null }; });
    }
    M.years.sort(function (a, b) { return a.year - b.year; });
    return M;
  }

  /* One year's view of the data.
     opts.all: include unpublished years (admin preview).
     Returns indicators with: zc (zone value for the year), zc_note, zp (previous year's zone value),
     series (zone value per year), plus results for the year only. */
  function view(M, year, opts) {
    opts = opts || {};
    var usable = M.years.filter(function (y) { return opts.all || y.published; }).map(function (y) { return y.year; });
    var hasRes = {}; M.results.forEach(function (r) { if (r.value !== null || r.note) hasRes[r.year] = 1; });
    var hasZone = {}; Object.keys(M.zone).forEach(function (k) { Object.keys(M.zone[k]).forEach(function (y) { if (M.zone[k][y].value !== null) hasZone[y] = 1; }); });
    var selectable = usable.filter(function (y) { return hasRes[y]; });
    if (!selectable.length) selectable = usable.filter(function (y) { return hasZone[y]; });
    var Y = selectable.indexOf(+year) >= 0 ? +year : selectable[selectable.length - 1];
    var prevs = usable.filter(function (y) { return y < Y && hasZone[y]; });
    var P = prevs.length ? prevs[prevs.length - 1] : null;
    var seriesYears = usable.filter(function (y) { return y <= Y && (hasZone[y] || y === Y); });
    var zoneOf = function (k, y) { var z = M.zone[k] && M.zone[k][y]; return z || { value: null, note: null }; };
    return {
      year: Y, prev: P, years: selectable, seriesYears: seriesYears, live: M.live, built: M.built, source: M.source,
      territories: M.territories,
      indicators: M.indicators.map(function (d) {
        var c = zoneOf(d.key, Y);
        return Object.assign({}, d, {
          zc: c.value, zc_note: c.note, zp: P ? zoneOf(d.key, P).value : null,
          series: seriesYears.map(function (y) { return { year: y, value: zoneOf(d.key, y).value }; })
        });
      }),
      results: M.results.filter(function (r) { return r.year === Y; })
    };
  }

  // Year asked for in the address: ?year=2027 or #...year=2027
  function askedYear() {
    var m = /[?&#]year=(\d{4})/.exec(location.search + location.hash);
    return m ? +m[1] : null;
  }

  var cached = null;
  window.AZF_loadData = function () {
    if (cached) return cached;
    var timer = new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, 6000); });
    cached = Promise.race([loadLive(), timer]).catch(function () {
      if (window.AZF_DATA) return normalize(window.AZF_DATA);
      throw new Error('no data');
    });
    return cached;
  };
  /* Ready-made 2-page summary PDFs (kept in sync with the data by .github/workflows/summary-pdf.yml).
     Returns the PDF path for a year only if it was made from the current data; otherwise null,
     and the page links to the live summary to print or save as PDF instead. */
  var manifest = null;
  window.AZF_summaryPdf = function (M, year) {
    if (!manifest) manifest = fetch('assets/summary-pdfs.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; });
    return manifest.then(function (m) {
      var p = m && m.pdfs && m.pdfs[year];
      if (!p) return null;
      if (M.live && M.updated && m.data_updated && Date.parse(m.data_updated) + 1000 < Date.parse(M.updated)) return null; // data changed since the PDF was made
      return p + '?v=' + encodeURIComponent((m.hash || '').slice(0, 10));
    });
  };
  window.AZF_normalize = normalize;
  window.AZF_view = view;
  window.AZF_askedYear = askedYear;
})();
