/* AZF admin console — Excel template download and import.
   1. Download a standard template (all territories, or one territory), prefilled or empty.
   2. Upload the completed .xlsx: it is read in the browser and compared with the live data.
   3. Review every change (with checks), then save. Saves go through the same database rules
      as manual edits, so each change is recorded in the Activity log under the admin's email. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var A = window.AZF_ADMIN;
  if (!A) return;
  var el = A.el, msg = A.msg, DB = A.DB;

  var TEMPLATE_ID = 'azf-results-template', TEMPLATE_VERSION = 1;
  var EXCELJS_SRC = 'assets/vendor/exceljs-4.4.0.min.js';
  var MAX_BYTES = 8 * 1024 * 1024;
  var UNIT_LABEL = { count: 'Number', pct: 'Percent (0–100)', tty: 'Yes = 1' };
  var C = { navy: 'FF02538A', ice: 'FFE3EEF6', edit: 'FFFFF4CC', ro: 'FFF2F5F8', line: 'FFC9D6E0', grp: 'FFD9E6F0' };

  var PLAN = null; // the last file read

  // ---------- helpers ----------
  function editable() { return DB.indicators.filter(function (d) { return d.unit !== 'text'; }); }
  function indBy(k) { return DB.indicators.find(function (d) { return d.key === k; }); }
  function ttyBy(c) { return DB.territories.find(function (t) { return t.tty === c; }); }
  function resultOf(k, t) { return DB.results.find(function (r) { return r.key === k && r.tty === t; }); }
  function num(v) { return v == null ? null : Number(v); }
  function round6(n) { return Math.round(n * 1e6) / 1e6; }
  function fmt(v, unit) {
    if (v == null) return '—';
    if (unit === 'pct') return round6(v) + '%';
    if (unit === 'tty') return v ? 'Yes (' + v + ')' : 'No (0)';
    return Number(v).toLocaleString('en-GB', { maximumFractionDigits: 6 });
  }
  function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function colName(n) { var s = ''; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }

  var loading = null;
  function loadExcelJS() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    if (loading) return loading;
    loading = new Promise(function (ok, no) {
      var s = document.createElement('script');
      s.src = EXCELJS_SRC; s.async = true;
      s.onload = function () { window.ExcelJS ? ok(window.ExcelJS) : no(new Error('Excel reader did not load.')); };
      s.onerror = function () { loading = null; no(new Error('Could not load the Excel reader. Check your connection and try again.')); };
      document.head.appendChild(s);
    });
    return loading;
  }
  function saveBlob(name, blob) {
    var a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 800);
  }

  // ---------- step 1: template ----------
  function drawScope() {
    var s = $('tpl-scope'), keep = s.value;
    while (s.options.length > 1) s.remove(1);
    DB.territories.forEach(function (t) { s.appendChild(el('option', { value: t.tty, text: t.territory + ' (' + t.tty + ') only' })); });
    if (keep && ttyBy(keep)) s.value = keep;
  }
  document.addEventListener('azf:data', drawScope);
  if (DB.territories.length) drawScope();

  function styleHead(row) {
    row.eachCell(function (c) {
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: C.navy } };
      c.alignment = { vertical: 'middle', wrapText: true };
      c.border = { bottom: { style: 'thin', color: { argb: C.line } } };
    });
    row.height = 32;
  }
  function roCell(c) { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: C.ro } }; c.alignment = { vertical: 'top', wrapText: true }; }
  function edCell(c, unit) {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: C.edit } };
    c.border = { top: { style: 'hair', color: { argb: C.line } }, bottom: { style: 'hair', color: { argb: C.line } }, left: { style: 'hair', color: { argb: C.line } }, right: { style: 'hair', color: { argb: C.line } } };
    if (unit) {
      c.numFmt = unit === 'pct' ? '0.0"%"' : unit === 'tty' ? '0' : '#,##0';
      c.dataValidation = unit === 'pct'
        ? { type: 'decimal', operator: 'between', allowBlank: true, formulae: [0, 100], showErrorMessage: true, errorStyle: 'warning', errorTitle: 'Percent', error: 'Enter a percentage from 0 to 100, for example 85 for 85%.' }
        : unit === 'tty'
          ? { type: 'whole', operator: 'between', allowBlank: true, formulae: [0, 1], showErrorMessage: true, errorStyle: 'warning', errorTitle: 'Yes / No', error: 'Enter 1 if the territory does this, or leave it empty.' }
          : { type: 'decimal', operator: 'greaterThanOrEqual', allowBlank: true, formulae: [0], showErrorMessage: true, errorStyle: 'warning', errorTitle: 'Number', error: 'Enter a number (0 or more), without text.' };
    }
  }
  function soTitle(so) { return A.SO[so] || so; }

  function addReadMe(wb, scopeLabel) {
    var ws = wb.addWorksheet('Read me', { properties: { tabColor: { argb: 'FFE30613' } } });
    ws.getColumn(1).width = 110;
    var lines = [
      ['AZF results ' + A.year() + ' · update template', { bold: true, size: 16, color: { argb: C.navy } }],
      ['For: ' + scopeLabel + '   ·   Made ' + today() + ' from the AZF admin console', { italic: true, color: { argb: 'FF5B6B78' } }],
      [''],
      ['How to fill it in', { bold: true, size: 12, color: { argb: C.navy } }],
      ['1. Go to the "Results" sheet. Type figures only in the yellow boxes.'],
      ['2. Numbers: type the plain number, e.g. 1250. No text or units in the box.'],
      ['3. Percent indicators: type 0 to 100, e.g. 85 for 85%.'],
      ['4. "Yes = 1" indicators: type 1 if the territory does this, otherwise leave it empty.'],
      ['5. Leave a box empty if there is nothing to report. Explanations go in the Note column / "Notes" sheet.'],
      ['6. Do not change the codes in column A, the column headings, or the sheet names. Do not add or move columns.'],
      ['7. Save as Excel (.xlsx) and return it to the AZF team (or upload it in the admin console: Excel import).'],
      [''],
      ['What happens on upload', { bold: true, size: 12, color: { argb: C.navy } }],
      ['The admin console compares the file with the live dashboard and lists every change for review before anything is saved.'],
      ['Every saved change is recorded in the Activity log with the name of the admin who saved it.']
    ];
    lines.forEach(function (l, i) { var c = ws.getCell(i + 1, 1); c.value = l[0]; c.alignment = { wrapText: true, vertical: 'top' }; if (l[1]) c.font = l[1]; });
    return ws;
  }
  function addMeta(wb, kind, tty) {
    var ws = wb.addWorksheet('_meta', { state: 'veryHidden' });
    ws.addRow(['template', TEMPLATE_ID]); ws.addRow(['version', TEMPLATE_VERSION]); ws.addRow(['kind', kind]);
    ws.addRow(['tty', tty || '']); ws.addRow(['year', A.year()]); ws.addRow(['made', new Date().toISOString()]); ws.addRow(['by', A.me() || '']);
  }

  function buildAll(wb, prefill) {
    var T = DB.territories, inds = editable();
    var first = 6, last = first + T.length - 1; // territory columns
    ['Results', 'Notes'].forEach(function (name, si) {
      var notes = si === 1;
      var ws = wb.addWorksheet(name, { views: [{ state: 'frozen', xSplit: notes ? 3 : 5, ySplit: 4, zoomScale: 90 }], properties: { tabColor: { argb: notes ? 'FF8DA4B5' : C.navy } } });
      ws.getCell('A1').value = notes ? 'AZF ' + A.year() + ' · notes on territory results (optional)' : 'AZF ' + A.year() + ' · territory results';
      ws.getCell('A1').font = { bold: true, size: 14, color: { argb: C.navy } };
      ws.getCell('A2').value = notes ? 'Use this sheet for short explanations (source, date, caveats). Same layout as the Results sheet.' : 'Type in the yellow boxes only. Percent = 0–100. Yes = 1. Leave empty if not reported. Zone totals for numbers are added up for you.';
      ws.getCell('A2').font = { italic: true, color: { argb: 'FF5B6B78' } };
      var head = ['Code', 'Strategic outcome', 'Indicator', 'Type', notes ? '' : 'Zone total ' + A.year()].concat(T.map(function (t) { return t.territory + ' (' + t.tty + ')'; }));
      var hr = ws.getRow(4); hr.values = head; styleHead(hr);
      ws.getColumn(1).width = 10; ws.getColumn(2).width = 20; ws.getColumn(3).width = 52; ws.getColumn(4).width = 14; ws.getColumn(5).width = notes ? 2 : 15;
      for (var c = first; c <= last; c++) ws.getColumn(c).width = notes ? 26 : 14;
      var r = 5, lastSo = null;
      inds.forEach(function (d) {
        if (d.so !== lastSo) {
          lastSo = d.so;
          var g = ws.getRow(r++); g.getCell(1).value = soTitle(d.so);
          g.font = { bold: true, color: { argb: C.navy } };
          for (var gc = 1; gc <= last; gc++) g.getCell(gc).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: C.grp } };
        }
        var row = ws.getRow(r);
        row.getCell(1).value = d.key; row.getCell(2).value = soTitle(d.so); row.getCell(3).value = d.indicator; row.getCell(4).value = UNIT_LABEL[d.unit] || d.unit;
        [1, 2, 3, 4].forEach(function (i) { roCell(row.getCell(i)); });
        row.getCell(1).font = { bold: true };
        if (!notes) {
          var z = row.getCell(5);
          if (d.unit === 'pct') { edCell(z, 'pct'); z.value = prefill ? A.zoneVal(d.key, A.year()) : null; }
          else {
            var sum = 0; T.forEach(function (t) { var x = resultOf(d.key, t.tty); if (x && x.value != null) sum += Number(x.value); });
            z.value = { formula: 'SUM(' + colName(first) + r + ':' + colName(last) + r + ')', result: prefill ? sum : 0 };
            roCell(z); z.numFmt = '#,##0'; z.font = { bold: true };
          }
        }
        T.forEach(function (t, i) {
          var cell = row.getCell(first + i), x = resultOf(d.key, t.tty);
          if (notes) { edCell(cell); cell.alignment = { wrapText: true, vertical: 'top' }; cell.value = prefill && x && x.note ? x.note : null; }
          else { edCell(cell, d.unit); cell.value = prefill && x && x.value != null ? num(x.value) : null; }
        });
        r++;
      });
      ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: last } };
    });
  }

  function buildOne(wb, tty, prefill) {
    var t = ttyBy(tty), inds = editable();
    var ws = wb.addWorksheet('Results', { views: [{ state: 'frozen', ySplit: 4, zoomScale: 95 }], properties: { tabColor: { argb: C.navy } } });
    ws.getCell('A1').value = 'AZF ' + A.year() + ' · results for ' + t.territory;
    ws.getCell('A1').font = { bold: true, size: 14, color: { argb: C.navy } };
    ws.getCell('A2').value = 'Territory: ' + t.territory + ' (' + t.tty + ')';
    ws.getCell('A2').font = { bold: true };
    ws.getCell('C2').value = 'Type in the yellow boxes only. Percent = 0–100. Yes = 1. Leave empty if not reported.';
    ws.getCell('C2').font = { italic: true, color: { argb: 'FF5B6B78' } };
    var hr = ws.getRow(4); hr.values = ['Code', 'Strategic outcome', 'Indicator', 'Type', A.year() + ' value', 'Note (optional)']; styleHead(hr);
    [10, 20, 60, 14, 16, 46].forEach(function (w, i) { ws.getColumn(i + 1).width = w; });
    var r = 5, lastSo = null;
    inds.forEach(function (d) {
      if (d.so !== lastSo) {
        lastSo = d.so;
        var g = ws.getRow(r++); g.getCell(1).value = soTitle(d.so); g.font = { bold: true, color: { argb: C.navy } };
        for (var gc = 1; gc <= 6; gc++) g.getCell(gc).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: C.grp } };
      }
      var row = ws.getRow(r++), x = resultOf(d.key, tty);
      row.getCell(1).value = d.key; row.getCell(2).value = soTitle(d.so); row.getCell(3).value = d.full_text || d.indicator; row.getCell(4).value = UNIT_LABEL[d.unit] || d.unit;
      [1, 2, 3, 4].forEach(function (i) { roCell(row.getCell(i)); });
      row.getCell(1).font = { bold: true };
      var v = row.getCell(5); edCell(v, d.unit); v.value = prefill && x && x.value != null ? num(x.value) : null;
      var n = row.getCell(6); edCell(n); n.alignment = { wrapText: true, vertical: 'top' }; n.value = prefill && x && x.note ? x.note : null;
    });
    ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: 6 } };
  }

  $('tpl-dl').addEventListener('click', async function () {
    var btn = this, tty = $('tpl-scope').value, prefill = document.querySelector('input[name=tpl-fill]:checked').value === 'current';
    btn.disabled = true; msg('tpl-msg', 'Preparing the template…');
    try {
      var ExcelJS = await loadExcelJS();
      var wb = new ExcelJS.Workbook();
      wb.creator = 'AZF admin console'; wb.created = new Date();
      var label = tty ? ttyBy(tty).territory + ' (' + tty + ')' : 'all territories';
      addReadMe(wb, label);
      if (tty) buildOne(wb, tty, prefill); else buildAll(wb, prefill);
      addMeta(wb, tty ? 'tty' : 'all', tty);
      wb.views = [{ activeTab: 1 }];
      var buf = await wb.xlsx.writeBuffer();
      var name = 'AZF-' + A.year() + '-results-template-' + (tty || 'all-territories') + '-' + today() + '.xlsx';
      saveBlob(name, new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      msg('tpl-msg', 'Downloaded ' + name + '.', 'ok');
    } catch (e) { msg('tpl-msg', A.errText(e), 'err'); }
    finally { btn.disabled = false; }
  });

  // ---------- step 2: read the file ----------
  function cellText(v) {
    if (v == null) return '';
    if (typeof v === 'object') {
      if (v.richText) return v.richText.map(function (x) { return x.text; }).join('');
      if ('result' in v) return v.result == null ? '' : String(v.result);
      if (v.text) return String(v.text);
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      if (v.error) return '';
      return '';
    }
    return String(v);
  }
  // Returns { v: number|null, raw: string, err: string|null, note: string|null }
  function cellNumber(cell, unit) {
    var v = cell.value, raw = cellText(v).trim();
    if (v && typeof v === 'object' && v.error) return { v: null, raw: String(v.error), err: 'Excel error ' + v.error };
    if (v && typeof v === 'object' && 'result' in v) v = v.result;
    if (v && typeof v === 'object' && v.richText) v = raw;
    if (v == null || raw === '') return { v: null, raw: '' };
    var n, conv = null;
    if (typeof v === 'number') {
      n = v;
      // A box formatted as Excel percent holds 0.85 for 85%
      var f = String(cell.numFmt || '').replace(/"[^"]*"/g, '');
      if (unit === 'pct' && f.indexOf('%') >= 0) { n = n * 100; conv = 'Read as ' + round6(n) + '% (Excel percent format)'; }
    } else {
      var s = String(v).trim();
      if (/^(n\/?a|-+|–|—|none|nil)$/i.test(s)) return { v: null, raw: s };
      if (unit === 'tty' && /^(yes|y|oui|sim)$/i.test(s)) return { v: 1, raw: s };
      if (unit === 'tty' && /^(no|n|non|não|nao)$/i.test(s)) return { v: 0, raw: s };
      var hadPct = /%\s*$/.test(s);
      var clean = s.replace(/[’'’,\s%]/g, '').replace(/ /g, '');
      if (!/^-?\d+(\.\d+)?$/.test(clean)) return { v: null, raw: s, err: 'Not a number: "' + s + '"' };
      n = Number(clean);
      if (hadPct && unit !== 'pct') conv = 'Had a % sign';
    }
    return { v: round6(n), raw: raw, note: conv };
  }

  function findHeader(ws) {
    for (var r = 1; r <= Math.min(ws.rowCount, 15); r++) {
      if (cellText(ws.getRow(r).getCell(1).value).trim().toLowerCase() === 'code') return r;
    }
    return 0;
  }
  function matchTerritory(h) {
    h = String(h || '').trim();
    if (!h) return null;
    var m = /\(([A-Za-z]{2,6})\)\s*$/.exec(h);
    if (m && ttyBy(m[1].toUpperCase())) return m[1].toUpperCase();
    var low = h.toLowerCase();
    var t = DB.territories.find(function (x) { return x.territory.toLowerCase() === low || x.tty.toLowerCase() === low; });
    return t ? t.tty : null;
  }

  async function readFile(file) {
    var ExcelJS = await loadExcelJS();
    var wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    var meta = {}, mws = wb.getWorksheet('_meta');
    if (mws) mws.eachRow(function (row) { meta[cellText(row.getCell(1).value)] = cellText(row.getCell(2).value); });

    var res = wb.getWorksheet('Results') || wb.worksheets.find(function (w) { return w.state === 'visible' && findHeader(w); });
    if (!res) throw new Error('This file has no "Results" sheet with a "Code" heading in column A. Please use the template from step 1.');
    var hr = findHeader(res);
    if (!hr) throw new Error('Could not find the heading row (a "Code" cell in column A) on the Results sheet.');
    var heads = []; res.getRow(hr).eachCell({ includeEmpty: true }, function (c, i) { heads[i] = cellText(c.value).trim(); });

    var cells = [], issues = [], unknownCodes = [], seen = {}, zone = {};
    var kind = meta.kind || (heads.some(function (h) { return /^\d{4} value$/i.test(h || ''); }) ? 'tty' : 'all');
    var colMap = {}, unknownCols = [];

    if (kind === 'tty') {
      var tty = (meta.tty || '').toUpperCase();
      if (!ttyBy(tty)) { var m2 = /\(([A-Za-z]{2,6})\)/.exec(cellText(res.getCell('A2').value)); tty = m2 ? m2[1].toUpperCase() : ''; }
      if (!ttyBy(tty)) throw new Error('Could not tell which territory this file is for. Row 2 should read "Territory: Name (CODE)".');
      var vc = heads.findIndex(function (h) { return /^\d{4} value$/i.test(h || ''); });
      var nc = heads.findIndex(function (h) { return /^note/i.test(h || ''); });
      if (vc < 1) throw new Error('Could not find the "' + A.year() + ' value" column.');
      res.eachRow(function (row, r) {
        if (r <= hr) return;
        var code = cellText(row.getCell(1).value).trim();
        if (!code) return;
        var d = indBy(code);
        if (!d) { if (!/^(goal|[1-4] ·)/i.test(code)) unknownCodes.push(code); return; }
        if (d.unit === 'text') return;
        if (seen[code]) { issues.push('Indicator ' + code + ' appears twice; only the first row was used.'); return; }
        seen[code] = 1;
        var x = cellNumber(row.getCell(vc), d.unit);
        var note = nc > 0 ? cellText(row.getCell(nc).value).trim() : undefined;
        cells.push({ key: code, tty: tty, val: x, note: note, hasNote: nc > 0, ref: colName(vc) + r });
      });
    } else {
      heads.forEach(function (h, i) {
        if (i <= 5 || !h) return;
        var t = matchTerritory(h);
        if (t) colMap[i] = t; else unknownCols.push(h);
      });
      if (!Object.keys(colMap).length) throw new Error('No territory columns found. Headings should look like "Kenya East (KYE)".');
      var zc = heads.findIndex(function (h) { return /^zone total/i.test(h || ''); });
      // notes sheet (optional)
      var notes = {}, nws = wb.getWorksheet('Notes');
      if (nws) {
        var nh = findHeader(nws), nmap = {};
        if (nh) {
          nws.getRow(nh).eachCell(function (c, i) { var t = matchTerritory(cellText(c.value)); if (t && i > 5) nmap[i] = t; });
          nws.eachRow(function (row, r) {
            if (r <= nh) return;
            var code = cellText(row.getCell(1).value).trim(); if (!indBy(code)) return;
            Object.keys(nmap).forEach(function (i) { notes[code + '|' + nmap[i]] = cellText(row.getCell(+i).value).trim(); });
          });
        }
      }
      res.eachRow(function (row, r) {
        if (r <= hr) return;
        var code = cellText(row.getCell(1).value).trim();
        if (!code) return;
        var d = indBy(code);
        if (!d) { if (!/^(goal|[1-4] ·)/i.test(code)) unknownCodes.push(code); return; }
        if (d.unit === 'text') return;
        if (seen[code]) { issues.push('Indicator ' + code + ' appears twice; only the first row was used.'); return; }
        seen[code] = 1;
        if (zc > 0 && d.unit === 'pct') {
          var z = cellNumber(row.getCell(zc), 'pct');
          zone[code] = { val: z, ref: colName(zc) + r };
        }
        Object.keys(colMap).forEach(function (i) {
          var t = colMap[i], k = code + '|' + t;
          cells.push({ key: code, tty: t, val: cellNumber(row.getCell(+i), d.unit), note: nws ? (notes[k] || '') : undefined, hasNote: !!nws, ref: colName(+i) + r });
        });
      });
    }
    return { file: file.name, title: cellText(res.getCell('A1').value), kind: kind, meta: meta, cells: cells, zone: zone, issues: issues, unknownCodes: unknownCodes, unknownCols: unknownCols };
  }

  // ---------- compare with live data ----------
  function plan(read, blankClears) {
    var items = [];
    var made = read.meta.made ? new Date(read.meta.made) : null;
    if (made && isNaN(made)) made = null;
    read.cells.forEach(function (c) {
      var d = indBy(c.key), cur = resultOf(c.key, c.tty);
      var curV = cur && cur.value != null ? Number(cur.value) : null, curN = cur && cur.note ? cur.note : '';
      var it = { key: c.key, tty: c.tty, unit: d.unit, cur: curV, curNote: curN, ref: c.ref, flags: [], level: '' };
      if (c.val.err) { it.status = 'error'; it.level = 'err'; it.flags.push(c.val.err + ' (cell ' + c.ref + ')'); it.raw = c.val.raw; items.push(it); return; }
      var nv = c.val.v;
      var newNote = c.hasNote ? (c.note || '') : curN;
      if (nv === null && !blankClears) nv = curV;           // empty box = no change
      if (c.hasNote && !c.note && !blankClears) newNote = curN;
      it.val = nv; it.note = newNote;
      if (c.val.note) it.flags.push(c.val.note);
      var same = (nv === null ? curV === null : curV !== null && Math.abs(nv - curV) < 1e-9) && newNote === curN;
      if (same) { it.status = 'same'; items.push(it); return; }
      it.status = curV === null && nv !== null ? 'new' : nv === null && curV !== null ? 'clear' : nv === curV ? 'note' : 'changed';
      // checks
      if (nv !== null) {
        if (nv < 0) { it.flags.push('Negative number'); it.level = 'err'; }
        if (d.unit === 'pct' && (nv < 0 || nv > 100)) { it.flags.push('Percent must be 0–100'); it.level = 'err'; }
        if (d.unit === 'pct' && nv > 0 && nv <= 1 && (curV === null || curV > 1)) { it.flags.push('Very low percent: was 0.' + String(nv).split('.')[1] + ' meant as ' + round6(nv * 100) + '%?'); it.level = it.level || 'warn'; }
        if (d.unit === 'tty' && nv !== 0 && nv !== 1) { it.flags.push('Yes/No indicator should be 1 or empty'); it.level = 'err'; }
        if (d.unit === 'count' && Math.round(nv) !== nv) { it.flags.push('Not a whole number'); it.level = it.level || 'warn'; }
        if (curV && d.unit === 'count' && (nv / curV >= 10 || nv / curV <= 0.1)) { it.flags.push('About ' + (nv > curV ? Math.round(nv / curV) + '× higher' : Math.round(curV / Math.max(nv, 1e-9)) + '× lower') + ' than now'); it.level = it.level || 'warn'; }
        else if (curV && d.unit === 'count' && nv < curV * 0.5) { it.flags.push('Less than half of the current figure'); it.level = it.level || 'warn'; }
      }
      if (it.status === 'clear') { it.flags.push('Removes the current figure'); it.level = it.level || 'warn'; }
      // The live figure was edited after this template was made: the file may hold an older figure
      if (cur && made && cur.updated_by && cur.updated_by !== 'postgres' && new Date(cur.updated_at) > made) {
        it.flags.push('Updated after this template was made (' + A.when(cur.updated_at) + ', ' + cur.updated_by.split('@')[0] + '). Not ticked: tick it if the file is right.');
        it.level = it.level || 'warn'; it.stale = true;
      }
      if (it.level === 'err') it.status = 'error';
      items.push(it);
    });
    // zone totals
    var zones = [];
    var changedKeys = {};
    items.forEach(function (i) { if (i.status !== 'same' && i.status !== 'error') changedKeys[i.key] = 1; });
    Object.keys(read.zone).forEach(function (k) {
      var z = read.zone[k], d = indBy(k), cur = A.zoneVal(k, A.year());
      if (z.val.err) { zones.push({ key: k, cur: cur, val: null, unit: 'pct', how: 'file', level: 'err', flag: z.val.err + ' (cell ' + z.ref + ')' }); return; }
      var v = z.val.v;
      if (v === null) { if (changedKeys[k]) zones.push({ key: k, cur: cur, val: cur, unit: 'pct', how: 'note', level: 'warn', flag: 'Territory figures changed. Check the zone % (it is not a simple average).' }); return; }
      if (cur !== null && Math.abs(v - cur) < 1e-9) return;
      zones.push({ key: k, cur: cur, val: v, unit: 'pct', how: 'file', level: v < 0 || v > 100 ? 'err' : '', flag: v < 0 || v > 100 ? 'Percent must be 0–100' : '' });
    });
    if (read.kind === 'tty') Object.keys(changedKeys).forEach(function (k) {
      if (indBy(k).unit === 'pct') zones.push({ key: k, cur: A.zoneVal(k, A.year()), val: A.zoneVal(k, A.year()), unit: 'pct', how: 'note', level: 'warn', flag: 'Territory figure changed. Check the zone % on the Indicators tab.' });
    });
    return { items: items, zones: zones };
  }

  function zoneSums(items) {
    // projected sum of territories for number / yes-no indicators touched by the selected changes
    var touched = {};
    items.forEach(function (i) { if (i.pick && i.unit !== 'pct') touched[i.key] = 1; });
    return Object.keys(touched).map(function (k) {
      var d = indBy(k), sum = 0;
      DB.territories.forEach(function (t) {
        var it = items.find(function (i) { return i.pick && i.key === k && i.tty === t.tty; });
        var v = it ? it.val : (resultOf(k, t.tty) ? num(resultOf(k, t.tty).value) : null);
        if (v != null) sum += v;
      });
      sum = round6(sum);
      return { key: k, cur: A.zoneVal(k, A.year()), val: sum, unit: d.unit, how: 'sum' };
    }).filter(function (z) { return z.cur === null || Math.abs(z.cur - z.val) > 1e-9; });
  }

  // ---------- step 3: review ----------
  var TTY_ORDER = function (c) { var i = DB.territories.findIndex(function (t) { return t.tty === c; }); return i < 0 ? 999 : i; };
  var IND_ORDER = function (k) { var i = DB.indicators.findIndex(function (d) { return d.key === k; }); return i < 0 ? 999 : i; };
  var STATUS = { new: 'New', changed: 'Changed', clear: 'Cleared', note: 'Note only', same: 'No change', error: 'Can’t import' };

  function drawReview() {
    if (!PLAN) return;
    var showAll = $('imp-all-rows').checked;
    var items = PLAN.items.slice().sort(function (a, b) { return TTY_ORDER(a.tty) - TTY_ORDER(b.tty) || IND_ORDER(a.key) - IND_ORDER(b.key); });
    var tb = $('imp-body'); tb.textContent = '';
    var shown = 0;
    items.forEach(function (it) {
      if (it.status === 'same' && !showAll) return;
      shown++;
      var d = indBy(it.key), t = ttyBy(it.tty);
      var can = it.status !== 'same' && it.level !== 'err';
      var box = el('input', { type: 'checkbox', 'aria-label': 'Include ' + it.key + ' for ' + t.territory, checked: can && it.pick ? true : null, disabled: can ? null : true });
      box.addEventListener('change', function () { it.pick = box.checked; refreshCounts(); });
      var newTxt = it.status === 'error' ? (it.raw || fmt(it.val, it.unit)) : fmt(it.val, it.unit);
      var noteBits = [];
      if (it.note !== undefined && it.note !== it.curNote) noteBits.push(el('span', { class: 'imp-note', text: 'Note: ' + (it.note || '(removed)') }));
      tb.appendChild(el('tr', { class: 'imp-' + it.status + (it.level ? ' lvl-' + it.level : '') }, [
        el('td', { class: 'imp-pick' }, [box]),
        el('th', { scope: 'row', class: 'tname', title: d.full_text || d.indicator }, [el('span', { class: 'k', text: it.key }), ' ', el('span', { class: 'ind-txt', text: d.indicator })]),
        el('td', { 'data-label': 'Territory', text: t.territory }),
        el('td', { 'data-label': 'Now', class: 'r num', text: fmt(it.cur, it.unit) }),
        el('td', { 'data-label': 'From file', class: 'r num strong' }, [newTxt].concat(noteBits)),
        el('td', { 'data-label': 'Check' }, [el('span', { class: 'tag tag-' + it.status, text: STATUS[it.status] })].concat(it.flags.map(function (f) { return el('span', { class: 'flag' + (it.level === 'err' ? ' flag-err' : ''), text: f }); })))
      ]));
    });
    if (!shown) tb.appendChild(el('tr', {}, [el('td', { colspan: '6', class: 'empty', text: 'No differences from the live data. Tick "Also show unchanged figures" to see what was read.' })]));
    $('imp-check-all').checked = PLAN.items.some(function (i) { return i.pick; });
    refreshCounts();
  }

  function refreshCounts() {
    var it = PLAN.items, picked = it.filter(function (i) { return i.pick; });
    var c = function (s) { return it.filter(function (i) { return i.status === s; }).length; };
    var warn = it.filter(function (i) { return i.level === 'warn'; }).length, err = it.filter(function (i) { return i.level === 'err'; }).length;
    var sum = $('imp-sum'); sum.textContent = '';
    var who = PLAN.read.kind === 'tty' ? ttyBy(PLAN.read.cells[0] ? PLAN.read.cells[0].tty : PLAN.read.meta.tty) : null;
    sum.append(
      el('p', { class: 'imp-file' }, [el('strong', { text: PLAN.read.file }), ' · ' + (who ? who.territory + ' only' : Object.keys(PLAN.read.cells.reduce(function (m, x) { m[x.tty] = 1; return m; }, {})).length + ' territories') + ' · ' + PLAN.read.cells.length + ' boxes read']),
      el('ul', { class: 'chips' }, [
        el('li', { class: 'chip chip-new', text: c('new') + ' new' }),
        el('li', { class: 'chip chip-changed', text: c('changed') + ' changed' }),
        c('clear') ? el('li', { class: 'chip chip-clear', text: c('clear') + ' cleared' }) : null,
        c('note') ? el('li', { class: 'chip', text: c('note') + ' note only' }) : null,
        el('li', { class: 'chip', text: c('same') + ' unchanged' }),
        warn ? el('li', { class: 'chip chip-warn', text: warn + ' to double-check' }) : null,
        err ? el('li', { class: 'chip chip-err', text: err + ' can’t be imported' }) : null
      ])
    );
    // zone totals
    var zd = $('imp-zones'); zd.textContent = '';
    var zs = $('imp-zone').checked ? zoneSums(it) : [];
    var zf = PLAN.zones;
    PLAN.zoneList = zs.concat(zf.filter(function (z) { return z.how === 'file' && z.level !== 'err'; }));
    if (zs.length || zf.length) {
      var ul = el('ul', { class: 'zone-list' });
      zs.forEach(function (z) { ul.appendChild(el('li', {}, [el('strong', { text: z.key }), ' ' + indBy(z.key).indicator + ': ' + fmt(z.cur, 'count') + ' → ', el('strong', { text: fmt(z.val, 'count') }), el('span', { class: 'hint-sm', text: ' (sum of territories)' })])); });
      zf.forEach(function (z) { ul.appendChild(el('li', { class: z.level ? 'lvl-' + z.level : '' }, [el('strong', { text: z.key }), ' ' + indBy(z.key).indicator + ': ' + (z.how === 'file' && z.level !== 'err' ? fmt(z.cur, 'pct') + ' → ' : ''), z.how === 'file' && z.level !== 'err' ? el('strong', { text: fmt(z.val, 'pct') }) : null, z.flag ? el('span', { class: 'flag' + (z.level === 'err' ? ' flag-err' : ''), text: z.flag }) : null])); });
      zd.append(el('h4', { text: 'Zone totals' }), ul);
    }
    // skipped bits
    var sk = $('imp-skipped'); sk.textContent = '';
    var notes = PLAN.read.issues.slice();
    if (PLAN.read.unknownCodes.length) notes.push('Rows with codes not on the dashboard were skipped: ' + PLAN.read.unknownCodes.slice(0, 15).join(', ') + (PLAN.read.unknownCodes.length > 15 ? '…' : '') + '. Add the indicator first if it is new.');
    if (PLAN.read.unknownCols.length) notes.push('Columns not matched to a territory were skipped: ' + PLAN.read.unknownCols.join(', ') + '.');
    if (PLAN.read.meta.template && PLAN.read.meta.made) notes.push('Template made ' + A.when(PLAN.read.meta.made) + (PLAN.read.meta.by ? ' by ' + PLAN.read.meta.by : '') + '.');
    if (notes.length) sk.append(el('h4', { text: 'Good to know' }), el('ul', { class: 'skip-list' }, notes.map(function (n) { return el('li', { text: n }); })));

    var n = picked.length, nz = PLAN.zoneList.length;
    $('imp-count').textContent = n + ' change' + (n === 1 ? '' : 's') + ' selected' + (nz ? ' + ' + nz + ' zone total' + (nz === 1 ? '' : 's') : '');
    $('imp-save').disabled = !n && !nz;
  }

  async function handleFile(file) {
    if (!file) return;
    $('imp-review').hidden = true; PLAN = null;
    if (!/\.xlsx$/i.test(file.name)) return msg('imp-msg', 'Please upload an Excel .xlsx file. In Excel use File → Save As → Excel Workbook (.xlsx).', 'err');
    if (file.size > MAX_BYTES) return msg('imp-msg', 'That file is larger than 8 MB. Please upload only the completed template.', 'err');
    if (A.resDirty()) return msg('imp-msg', 'You have unsaved edits on the Territory results tab. Save or discard them first.', 'err');
    msg('imp-msg', 'Reading ' + file.name + '…');
    try {
      await A.reload(); // compare against the very latest data
      var read = await readFile(file);
      var fy = +read.meta.year || +(/AZF (\d{4})/.exec(read.title || '') || [])[1] || null;
      if (fy && fy !== A.year()) {
        throw new Error('This file is for ' + fy + ', but you are working on ' + A.year() + '. Choose ' + fy + ' in "Working on year" at the top, then upload it again.');
      }
      var p = plan(read, $('imp-blank').checked);
      p.items.forEach(function (i) { i.pick = i.status !== 'same' && i.level !== 'err' && !i.stale; }); // stale ones: tick to keep
      PLAN = { read: read, items: p.items, zones: p.zones, year: A.year() };
      $('imp-review').hidden = false;
      drawReview();
      var ch = p.items.filter(function (i) { return i.pick; }).length;
      msg('imp-msg', 'Read ' + file.name + '. ' + (ch ? ch + ' change' + (ch === 1 ? '' : 's') + ' found. Review them below, then save.' : 'No changes found compared with the live data.'), 'ok');
      $('imp-review').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      console.error(e);
      msg('imp-msg', /zip|central directory|end of data|signature/i.test(e.message || '') ? 'This doesn’t look like a valid .xlsx file. Open it in Excel and save it again as Excel Workbook (.xlsx).' : A.errText(e), 'err');
    } finally { $('imp-file').value = ''; }
  }

  $('imp-file').addEventListener('change', function () { handleFile(this.files[0]); });
  var drop = $('imp-drop');
  ['dragenter', 'dragover'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
  drop.addEventListener('drop', function (e) { var f = e.dataTransfer && e.dataTransfer.files[0]; handleFile(f); });

  $('imp-all-rows').addEventListener('change', drawReview);
  $('imp-zone').addEventListener('change', refreshCounts);
  $('imp-blank').addEventListener('change', function () { if (PLAN) msg('imp-msg', 'Upload the file again to apply this setting.'); });
  $('imp-check-all').addEventListener('change', function () {
    var on = this.checked;
    PLAN.items.forEach(function (i) { if (i.status !== 'same' && i.level !== 'err') i.pick = on && !i.stale; });
    drawReview();
  });
  $('imp-cancel').addEventListener('click', function () { PLAN = null; $('imp-review').hidden = true; msg('imp-msg', 'Import cancelled. Nothing was saved.'); $('imp-file').focus(); });

  $('imp-save').addEventListener('click', async function () {
    if (!PLAN) return;
    var picked = PLAN.items.filter(function (i) { return i.pick; });
    var zones = PLAN.zoneList || [];
    var warn = picked.filter(function (i) { return i.level === 'warn'; }).length;
    if (!picked.length && !zones.length) return;
    if (!confirm('Save ' + picked.length + ' result change' + (picked.length === 1 ? '' : 's') + (zones.length ? ' and ' + zones.length + ' zone total' + (zones.length === 1 ? '' : 's') : '') + ' to the live dashboard?' + (warn ? '\n\n' + warn + ' of them are marked to double-check.' : ''))) return;
    var yr = PLAN.year;
    if (yr !== A.year()) return msg('imp-save-msg', 'The working year changed. Upload the file again.', 'err');
    var btn = this; btn.disabled = true; $('imp-cancel').disabled = true;
    msg('imp-save-msg', 'Saving…');
    var ups = [], dels = [];
    picked.forEach(function (i) {
      var note = i.note === undefined ? (i.curNote || null) : (i.note || null);
      if (i.val === null && !note) { if (i.cur !== null || i.curNote) dels.push(i); }
      else ups.push({ key: i.key, tty: i.tty, year: yr, value: i.val, note: note });
    });
    var done = 0;
    try {
      for (var s = 0; s < ups.length; s += 200) {
        var r = await A.sb.from('results').upsert(ups.slice(s, s + 200), { onConflict: 'key,tty,year' });
        if (r.error) throw r.error;
        done += Math.min(200, ups.length - s);
        msg('imp-save-msg', 'Saving… ' + done + ' of ' + (ups.length + dels.length));
      }
      for (var j = 0; j < dels.length; j++) {
        var d = await A.sb.from('results').delete().eq('key', dels[j].key).eq('tty', dels[j].tty).eq('year', yr);
        if (d.error) throw d.error;
        done++;
      }
      for (var z = 0; z < zones.length; z++) {
        var u = await A.sb.from('zone_totals').upsert({ key: zones[z].key, year: yr, value: zones[z].val }, { onConflict: 'key,year' });
        if (u.error) throw u.error;
      }
      var file = PLAN.read.file;
      PLAN = null; $('imp-review').hidden = true;
      await A.reload();
      msg('imp-msg', 'Saved ' + done + ' ' + yr + ' result change' + (done === 1 ? '' : 's') + (zones.length ? ' and ' + zones.length + ' zone total' + (zones.length === 1 ? '' : 's') : '') + ' from ' + file + '. Each one is in the Activity log under your name. The public dashboard shows them on its next load.', 'ok');
      msg('imp-save-msg', '');
      $('imp-msg').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {
      msg('imp-save-msg', (done ? done + ' change' + (done === 1 ? ' was' : 's were') + ' saved before an error: ' : 'Nothing was saved: ') + A.errText(e) + (done ? ' Upload the file again to see what is left.' : ''), 'err');
      if (done) { try { await A.reload(); } catch (x) { /* ignore */ } }
    } finally { btn.disabled = false; $('imp-cancel').disabled = false; }
  });
})();
