/* AZF — territory data entry.
   A territory representative signs in with their territory and a 6-digit PIN set by an admin.
   All reads and writes go through database functions (rep_login, rep_data, rep_save) that only
   ever touch the representative's own territory, and only years an admin has opened for entry.
   Every saved change is recorded in the admin Activity log under "<Territory> representative (<name>)". */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var C = window.AZF_CONFIG;
  var KEY = 'azf-rep-token';
  var SO = { P: 'Goal & Purpose', '1': 'Outcome 1 · Quality education & employment skills', '2': 'Outcome 2 · Reduced disease burden', '3': 'Outcome 3 · Economic inclusion', '4': 'Outcome 4 · Safe environments for all' };
  var UNIT = { count: 'Number', pct: 'Percent (0–100)', tty: 'Yes = 1' };
  var S = { token: null, data: null, year: null, dirty: 0 };

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k]; if (v == null || v === false) return;
      if (k === 'text') e.textContent = v; else e.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c != null) e.append(c); });
    return e;
  }
  function say(t) { $('live').textContent = ''; setTimeout(function () { $('live').textContent = t; }, 30); }
  function msg(id, t, kind) { var m = $(id); m.textContent = t || ''; m.className = 'msg' + (kind ? ' ' + kind : ''); }
  function when(ts) { try { return new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch (e) { return ts; } }
  function parseVal(v) {
    v = String(v == null ? '' : v).trim();
    if (v === '') return null;
    var n = Number(v.replace(/[’',\s% ]/g, ''));
    return isNaN(n) ? NaN : n;
  }
  function problem(v, unit) {
    if (v === null) return '';
    if (Number.isNaN(v)) return 'Not a number';
    if (v < 0) return 'Can’t be negative';
    if (unit === 'pct' && v > 100) return 'Percent must be 0–100';
    if (unit === 'tty' && v !== 0 && v !== 1) return 'Enter 1 or leave empty';
    return '';
  }

  function rpc(fn, args) {
    return fetch(C.supabaseUrl + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { apikey: C.supabaseKey, Authorization: 'Bearer ' + C.supabaseKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(args)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.message || 'The server could not be reached (' + r.status + '). Please try again.');
        return j;
      });
    }, function () { throw new Error('No connection. Check your internet and try again.'); });
  }

  // ---------- sign in ----------
  function loadTerritories() {
    return fetch(C.supabaseUrl + '/rest/v1/territories?select=tty,territory&order=sort.asc,tty.asc', { headers: { apikey: C.supabaseKey, Authorization: 'Bearer ' + C.supabaseKey } })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .catch(function () { return (window.AZF_DATA && window.AZF_DATA.territories) || []; })
      .then(function (list) {
        var s = $('tty');
        list.forEach(function (t) { s.appendChild(el('option', { value: t.tty, text: t.territory })); });
        try { var last = localStorage.getItem('azf-rep-tty'); if (last) s.value = last; } catch (e) { /* ignore */ }
      });
  }
  $('show-pin').addEventListener('change', function () { $('pin').type = this.checked ? 'text' : 'password'; });
  $('pin').addEventListener('input', function () { var v = this.value.replace(/\D/g, '').slice(0, 6); if (v !== this.value) this.value = v; });

  $('pin-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var tty = $('tty').value, pin = $('pin').value.trim();
    $('tty').setAttribute('aria-invalid', tty ? 'false' : 'true');
    $('pin').setAttribute('aria-invalid', /^\d{6}$/.test(pin) ? 'false' : 'true');
    if (!tty) { $('tty').focus(); return msg('pin-msg', 'Choose your territory.', 'err'); }
    if (!/^\d{6}$/.test(pin)) { $('pin').focus(); return msg('pin-msg', 'The PIN is 6 numbers.', 'err'); }
    var btn = $('pin-btn'); btn.disabled = true; msg('pin-msg', 'Checking…');
    rpc('rep_login', { p_tty: tty, p_pin: pin }).then(function (r) {
      if (!r.ok) { $('pin').value = ''; $('pin').focus(); return msg('pin-msg', r.error, 'err'); }
      try { localStorage.setItem('azf-rep-tty', tty); sessionStorage.setItem(KEY, r.token); } catch (x) { /* ignore */ }
      S.token = r.token; $('pin').value = ''; msg('pin-msg', '');
      return load(true);
    }).catch(function (x) { msg('pin-msg', x.message, 'err'); })
      .then(function () { btn.disabled = false; });
  });

  function signedOut(reason) {
    S.token = null; S.data = null; S.dirty = 0;
    try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    $('entry').hidden = true; $('who').hidden = true; $('signin').hidden = false;
    msg('pin-msg', reason || '', reason ? 'err' : '');
    $('tty').focus();
  }
  $('sign-out').addEventListener('click', function () {
    if (S.dirty && !confirm('You have unsaved changes. Sign out anyway?')) return;
    var t = S.token; signedOut(); if (t) rpc('rep_logout', { p_token: t }).catch(function () { /* ignore */ });
    msg('pin-msg', 'You are signed out.', 'ok');
  });

  // ---------- load & draw ----------
  function load(first) {
    return rpc('rep_data', { p_token: S.token }).then(function (d) {
      if (!d.ok) return signedOut(d.error);
      S.data = d;
      $('signin').hidden = true; $('entry').hidden = false; $('who').hidden = false;
      $('who-name').textContent = d.rep_name + ' · ' + d.territory;
      $('e-tty').textContent = d.territory;
      $('e-who').textContent = 'Signed in as ' + d.rep_name + ', representative for ' + d.territory + '. You can view and update this territory’s figures only.';
      var ys = $('e-year'), keep = S.year;
      ys.textContent = '';
      d.years.forEach(function (y) { ys.appendChild(el('option', { value: String(y.year), text: String(y.year) })); });
      if (!d.years.length) {
        $('e-body').textContent = '';
        $('e-year-status').textContent = 'No year is open for data entry at the moment. The AZF team will let you know when it opens.';
        $('e-year-status').className = 'year-status draft';
        return;
      }
      S.year = d.years.some(function (y) { return y.year === keep; }) ? keep : d.years[0].year;
      ys.value = String(S.year);
      draw();
      if (first) { $('entry-h').setAttribute('tabindex', '-1'); $('entry-h').focus(); say('Signed in. Showing ' + d.territory + ' figures for ' + S.year + '.'); }
    });
  }

  function rows() { return Array.prototype.slice.call($('e-body').querySelectorAll('tr[data-key]')); }
  function countDirty() {
    var n = rows().filter(function (tr) { return tr.classList.contains('changed'); }).length;
    S.dirty = n;
    $('e-dirty').textContent = n ? n + ' unsaved change' + (n === 1 ? '' : 's') : 'No unsaved changes';
    $('e-dirty').className = 'dirty-count' + (n ? ' on' : '');
    $('e-save').disabled = !n; $('e-discard').disabled = !n;
  }

  function draw() {
    var d = S.data, Y = S.year, so = $('e-so').value;
    var yinfo = d.years.find(function (y) { return y.year === Y; }) || {};
    $('e-year-status').textContent = yinfo.published
      ? Y + ' is published: saved figures appear on the public dashboard.'
      : Y + ' is not published yet: the AZF team will review the figures before they go public.';
    $('e-year-status').className = 'year-status ' + (yinfo.published ? 'pub' : 'draft');
    $('e-caption').textContent = d.territory + ' results for ' + Y;
    var tb = $('e-body'); tb.textContent = '';
    var byKey = {}; d.results.forEach(function (r) { if (r.year === Y) byKey[r.key] = r; });
    var last = null;
    d.indicators.forEach(function (ind) {
      if (so && ind.so !== so) return;
      if (ind.so !== last) { last = ind.so; tb.appendChild(el('tr', { class: 'grp-row' }, [el('td', { colspan: '4', text: SO[ind.so] || ind.so })])); }
      tb.appendChild(makeRow(ind, byKey[ind.key] || {}));
    });
    countDirty();
  }

  function makeRow(ind, r) {
    var label = ind.key + ' · ' + ind.indicator;
    var orig = r.value == null ? '' : String(Number(r.value));
    var v = el('input', { class: 'inp num-inp', type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': label + ' — ' + UNIT[ind.unit], value: orig, 'data-orig': orig });
    var n = el('input', { class: 'inp', type: 'text', autocomplete: 'off', maxlength: '1000', 'aria-label': label + ' — note', value: r.note || '', 'data-orig': r.note || '' });
    var err = el('span', { class: 'flag flag-err', 'aria-live': 'polite' });
    var suffix = ind.unit === 'pct' ? el('span', { class: 'unit', 'aria-hidden': 'true', text: '%' }) : null;
    var upd = !r.key ? 'not reported' : (!r.updated_by || r.updated_by === 'postgres') ? 'from the 2026 Excel' : when(r.updated_at) + ' · ' + r.updated_by.split('@')[0];
    var tr = el('tr', { 'data-key': ind.key, 'data-unit': ind.unit }, [
      el('th', { scope: 'row', class: 'tname', title: ind.full_text || null }, [el('span', { class: 'k', text: ind.key }), ' ' + ind.indicator, el('span', { class: 'unit-hint', text: UNIT[ind.unit] })]),
      el('td', { 'data-label': 'Figure' }, [el('span', { class: 'num-wrap' }, [v, suffix]), err]),
      el('td', { 'data-label': 'Note' }, [n]),
      el('td', { 'data-label': 'Last change', class: 'upd', text: upd })
    ]);
    var mark = function () {
      var p = problem(parseVal(v.value), ind.unit);
      v.setAttribute('aria-invalid', p ? 'true' : 'false'); err.textContent = p;
      var cur = v.value.trim() === '' ? '' : String(parseVal(v.value));
      tr.classList.toggle('changed', cur !== v.dataset.orig || n.value.trim() !== n.dataset.orig);
      countDirty();
    };
    v.addEventListener('input', mark); n.addEventListener('input', mark);
    v.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); var nx = tr.nextElementSibling; while (nx && !nx.dataset.key) nx = nx.nextElementSibling; if (nx) nx.querySelector('.num-inp').focus(); } });
    return tr;
  }

  // Paste a column (or two: figure + note) copied from Excel
  $('e-body').addEventListener('paste', function (e) {
    var inp = e.target;
    if (inp.tagName !== 'INPUT') return;
    var text = (e.clipboardData || window.clipboardData).getData('text');
    if (!/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return;
    e.preventDefault();
    var lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
    var td = inp.closest('td'), tr = td.parentElement, ci = Array.prototype.indexOf.call(tr.children, td);
    var filled = 0, row = tr;
    for (var i = 0; i < lines.length && row; i++) {
      var cells = lines[i].split('\t');
      for (var c = 0; c < cells.length && ci + c <= 2; c++) {
        var box = row.children[ci + c] && row.children[ci + c].querySelector('input');
        if (box) { box.value = cells[c].trim(); box.dispatchEvent(new Event('input', { bubbles: true })); }
      }
      filled++; row = row.nextElementSibling;
      while (row && !row.dataset.key) row = row.nextElementSibling;
    }
    msg('e-msg', 'Pasted ' + filled + ' row' + (filled === 1 ? '' : 's') + '. Check the yellow rows, then save.', 'ok');
  });

  $('e-year').addEventListener('change', function () {
    if (S.dirty && !confirm('You have unsaved changes for ' + S.year + '. Discard them?')) { this.value = String(S.year); return; }
    S.year = +this.value; draw(); say('Showing ' + S.year + '.');
  });
  $('e-so').addEventListener('change', function () {
    if (S.dirty && !confirm('You have unsaved changes. Discard them?')) return;
    draw();
  });
  $('e-discard').addEventListener('click', function () { draw(); msg('e-msg', 'Changes discarded.'); });
  window.addEventListener('beforeunload', function (e) { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });

  $('e-save').addEventListener('click', function () {
    var changed = rows().filter(function (tr) { return tr.classList.contains('changed'); });
    var payload = [], bad = null;
    changed.forEach(function (tr) {
      var ins = tr.querySelectorAll('input'), v = parseVal(ins[0].value), note = ins[1].value.trim();
      if (problem(v, tr.dataset.unit)) { bad = bad || ins[0]; return; }
      payload.push({ key: tr.dataset.key, value: v, note: note || null });
    });
    if (bad) { bad.focus(); return msg('e-msg', 'Some figures need fixing (marked in red). Nothing was saved.', 'err'); }
    var removing = payload.filter(function (p) { return p.value === null && !p.note; }).length;
    if (removing && !confirm(removing + ' figure' + (removing === 1 ? '' : 's') + ' will be removed (left empty). Continue?')) return;
    var btn = this; btn.disabled = true; msg('e-msg', 'Saving…');
    rpc('rep_save', { p_token: S.token, p_year: S.year, p_rows: payload }).then(function (r) {
      if (!r.ok) {
        if (r.expired) { S.dirty = 0; return signedOut(r.error + ' Your unsaved changes were not kept.'); }
        btn.disabled = false; return msg('e-msg', r.error, 'err');
      }
      var n = (r.saved || 0) + (r.removed || 0);
      return load(false).then(function () {
        msg('e-msg', 'Saved ' + n + ' change' + (n === 1 ? '' : 's') + ' for ' + S.year + '. Thank you! The AZF team can see who changed what.', 'ok');
        say('Saved.');
      });
    }).catch(function (x) { btn.disabled = false; msg('e-msg', x.message + ' Your changes are still here; try saving again.', 'err'); });
  });

  // ---------- start ----------
  loadTerritories().then(function () {
    var t = null;
    try { t = sessionStorage.getItem(KEY); } catch (e) { /* ignore */ }
    if (t) { S.token = t; load(false).catch(function () { signedOut(); }); }
  });
})();
