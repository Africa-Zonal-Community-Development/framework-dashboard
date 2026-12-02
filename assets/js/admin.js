/* AZF dashboard — admin console.
   Sign-in: approved admin email -> one-time code by email -> session.
   Limits: 5 code requests and 5 sign-ins per email per hour (enforced in the database).
   Editing: Row Level Security only lets emails in public.admins write. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var C = window.AZF_CONFIG;
  var sb = window.supabase.createClient(C.supabaseUrl, C.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'azf-admin-auth' }
  });

  var SO = { P: 'Goal & Purpose', '1': '1 · Education', '2': '2 · Health & WASH', '3': '3 · Economic inclusion', '4': '4 · Safe environments' };
  var SO_COL = { P: '#02538A', '1': '#B98900', '2': '#D45A12', '3': '#A63D6E', '4': '#2A8A52' };
  // DB.results holds the working year only; DB.allResults every year. DB.zone: zone totals (all years).
  var DB = { territories: [], indicators: [], results: [], allResults: [], admins: [], years: [], zone: [] };
  var WY = null; // working year
  try { WY = +sessionStorage.getItem('azf-work-year') || null; } catch (e) { /* ignore */ }
  function zoneRow(k, y) { return DB.zone.find(function (z) { return z.key === k && z.year === y; }); }
  function zoneVal(k, y) { var z = zoneRow(k, y); return z && z.value != null ? Number(z.value) : null; }
  function prevYear(y) { var ys = DB.years.map(function (x) { return x.year; }).filter(function (x) { return x < y && DB.zone.some(function (z) { return z.year === x && z.value != null; }); }); return ys.length ? ys[ys.length - 1] : null; }
  function yearInfo(y) { return DB.years.find(function (x) { return x.year === y; }) || {}; }
  var me = null, curKey = null, pendingEmail = '';

  // ---------- small helpers ----------
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') e.textContent = v; else if (k === 'class') e.className = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function msg(id, text, kind) { var m = $(id); m.textContent = text || ''; m.className = 'msg' + (kind ? ' ' + kind : ''); if (text) say(text); }
  function say(t) { var l = $('live'); l.textContent = ''; setTimeout(function () { l.textContent = t; }, 30); }
  function numOrNull(v) { v = String(v == null ? '' : v).trim(); if (v === '') return null; var n = Number(v.replace(/[’',\s%]/g, '')); return isNaN(n) ? NaN : n; }
  function txtOrNull(v) { v = String(v == null ? '' : v).trim(); return v === '' ? null : v; }
  function when(ts) { try { return new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch (e) { return ts; } }
  function busy(form, on) { form.querySelectorAll('button').forEach(function (b) { b.disabled = on; }); }
  function errText(e) {
    if (!e) return 'Something went wrong.';
    var m = e.message || String(e);
    if (/at least one admin/i.test(m)) return 'At least one admin must remain.';
    if (/duplicate key/i.test(m)) return 'That reference or code already exists.';
    if (/row-level security|permission denied/i.test(m)) return 'You are not allowed to make this change. Are you still signed in as an admin?';
    return m;
  }

  // ---------- sign in ----------
  $('email-form').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var email = $('email').value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { $('email').setAttribute('aria-invalid', 'true'); msg('email-msg', 'Enter a valid email address.', 'err'); $('email').focus(); return; }
    $('email').removeAttribute('aria-invalid');
    busy(this, true); msg('email-msg', 'Checking…');
    try {
      var r = await sb.rpc('request_signin_code', { p_email: email });
      if (r.error) throw r.error;
      if (r.data === 'not_allowed') { msg('email-msg', 'This email is not on the admin list. Ask an existing admin to add you.', 'err'); return; }
      if (r.data === 'rate_limited') { msg('email-msg', 'You have used all 5 sign-in attempts for this hour. Please try again later.', 'err'); return; }
      if (r.data !== 'ok') { msg('email-msg', 'Enter a valid email address.', 'err'); return; }
      // If an email arrives with a link instead of a code, the link should come back to this page.
      var back = location.protocol.indexOf('http') === 0 ? location.origin + location.pathname : undefined;
      var s = await sb.auth.signInWithOtp({ email: email, options: { shouldCreateUser: true, emailRedirectTo: back } });
      if (s.error) {
        var code = s.error.code || '';
        if (code === 'over_email_send_rate_limit' || s.error.status === 429) throw new Error('The email service is busy (too many codes sent recently). Please wait a few minutes and try again.');
        if (code === 'email_address_not_authorized') throw new Error('The email service can’t send to this address yet. The site owner needs to finish the email (SMTP) setup.');
        throw s.error;
      }
      pendingEmail = email;
      $('code-email').textContent = email;
      $('email-form').hidden = true; $('code-form').hidden = false;
      $('code').value = ''; $('code').focus();
      msg('code-msg', 'Code sent. Check your inbox.', 'ok');
    } catch (e) { msg('email-msg', errText(e), 'err'); }
    finally { busy(this, false); }
  });

  $('code-form').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var token = $('code').value.replace(/\D/g, '');
    if (token.length < 6) { $('code').setAttribute('aria-invalid', 'true'); msg('code-msg', 'Enter the code from the email.', 'err'); $('code').focus(); return; }
    $('code').removeAttribute('aria-invalid');
    busy(this, true); msg('code-msg', 'Signing in…');
    try {
      var r = await sb.auth.verifyOtp({ email: pendingEmail, token: token, type: 'email' });
      if (r.error) {
        var m = r.error.message || '';
        if (/expired|invalid/i.test(m)) throw new Error('That code is wrong or has expired. Check the latest email, or go back and request a new code.');
        throw r.error;
      }
      await enter(r.data.session);
    } catch (e) { msg('code-msg', errText(e), 'err'); }
    finally { busy(this, false); }
  });
  $('code').addEventListener('input', function () { this.value = this.value.replace(/\D/g, '').slice(0, 10); });
  $('back-btn').addEventListener('click', function () {
    $('code-form').hidden = true; $('email-form').hidden = false; msg('code-msg', ''); msg('email-msg', ''); $('email').focus();
  });
  $('sign-out').addEventListener('click', async function () {
    await sb.auth.signOut(); me = null; showSignin('You have signed out.');
  });

  function showSignin(note) {
    $('console').hidden = true; $('who').hidden = true; $('signin').hidden = false;
    $('code-form').hidden = true; $('email-form').hidden = false;
    msg('email-msg', note || '', note ? 'ok' : '');
  }

  async function enter(session) {
    if (!session) return showSignin();
    var a = await sb.rpc('is_admin');
    if (a.error || a.data !== true) { await sb.auth.signOut(); return showSignin(); }
    me = (session.user.email || '').toLowerCase();
    $('who-email').textContent = me;
    $('who').hidden = false; $('signin').hidden = true; $('console').hidden = false;
    await loadAll();
    say('Signed in as ' + me + '. Admin console ready.');
    document.getElementById('tab-ind').focus();
  }

  // ---------- data ----------
  async function loadAll() {
    var r = await Promise.all([
      sb.from('territories').select('*').order('sort').order('tty'),
      sb.from('indicators').select('*').order('sort').order('key'),
      sb.from('results').select('*').limit(50000),
      sb.from('admins').select('*').order('email'),
      sb.from('years').select('*').order('year'),
      sb.from('zone_totals').select('*').limit(20000),
      sb.rpc('admin_entry_settings')
    ]);
    var bad = r.find(function (x) { return x.error; });
    if (bad) { alert('Could not load data: ' + errText(bad.error)); return; }
    DB.territories = r[0].data; DB.indicators = r[1].data; DB.allResults = r[2].data; DB.admins = r[3].data;
    DB.years = r[4].data.map(function (y) { return Object.assign({}, y, { year: +y.year }); });
    DB.zone = r[5].data.map(function (z) { return Object.assign({}, z, { year: +z.year }); });
    DB.entry = r[6].data || { emails: [] };
    DB.allResults.forEach(function (x) { x.year = +(x.year || 2026); });
    if (!WY || !DB.years.some(function (y) { return y.year === WY; })) {
      var withRes = DB.years.filter(function (y) { return DB.allResults.some(function (x) { return x.year === y.year; }); });
      WY = (withRes.length ? withRes[withRes.length - 1] : DB.years[DB.years.length - 1] || { year: 2026 }).year;
    }
    useYear(WY, true);
    if (!curKey || !DB.indicators.some(function (d) { return d.key === curKey; })) curKey = DB.indicators.length ? DB.indicators[0].key : null;
    drawYearBar(); drawIndList(); fillIndForm(); drawResSelect(); drawRes(); drawTty(); drawReps(); drawYears(); drawAdmins();
    document.dispatchEvent(new CustomEvent('azf:data'));
  }
  var indByKey = function (k) { return DB.indicators.find(function (d) { return d.key === k; }); };

  // ---------- tabs ----------
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[role=tab]'));
  function openTab(t, focus) {
    if (!$('p-res').hidden && t.id !== 'tab-res' && RES.dirty) { if (!confirmLeave()) return; drawRes(); }
    tabs.forEach(function (b) {
      var on = b === t;
      b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
      $(b.getAttribute('aria-controls')).hidden = !on;
    });
    if (focus) t.focus();
    if (t.id === 'tab-log') loadLog();
  }
  tabs.forEach(function (b, i) {
    b.addEventListener('click', function () { openTab(b); });
    b.addEventListener('keydown', function (e) {
      var j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
      if (j === null) return; e.preventDefault(); openTab(tabs[(j + tabs.length) % tabs.length], true);
    });
  });

  // ---------- indicators ----------
  function drawIndList() {
    var q = $('ind-search').value.trim().toLowerCase(), so = $('ind-so').value, ul = $('ind-list');
    ul.textContent = '';
    DB.indicators.filter(function (d) {
      return (!so || d.so === so) && (!q || (d.key + ' ' + d.indicator + ' ' + (d.full_text || '')).toLowerCase().indexOf(q) >= 0);
    }).forEach(function (d) {
      ul.appendChild(el('li', {}, [el('button', { type: 'button', 'aria-current': d.key === curKey ? 'true' : null,
        onclick: function () { curKey = d.key; drawIndList(); fillIndForm(); $('f-ind').focus(); } }, [
        el('span', { class: 'k' }, [el('span', { class: 'so-dot', style: 'background:' + SO_COL[d.so], 'aria-hidden': 'true' }), d.key]),
        el('span', { text: d.indicator })
      ])]));
    });
    if (!ul.children.length) ul.appendChild(el('li', { class: 'hint-sm', text: 'No indicators match.' }));
  }
  $('ind-search').addEventListener('input', drawIndList);
  $('ind-so').addEventListener('change', drawIndList);

  var F = { key: 'f-key', sort: 'f-sort', so: 'f-so', unit: 'f-unit', er: 'f-er', er_name: 'f-er-name', indicator: 'f-ind', full_text: 'f-full', sdg: 'f-sdg', global_manual: 'f-gm' };
  function drawZoneEdit(key) {
    var tb = $('zone-body'); tb.textContent = '';
    DB.years.forEach(function (y) {
      var z = key ? zoneRow(key, y.year) : null;
      var v = z && z.value != null ? String(Number(z.value)) : '', n = z && z.note ? z.note : '';
      var lbl = y.year + (y.published ? '' : ' (not published)');
      tb.appendChild(el('tr', { 'data-year': y.year, 'data-ov': v, 'data-on': n }, [
        el('th', { scope: 'row', class: 'tname', text: lbl }),
        el('td', { 'data-label': 'Zone total' }, [el('input', { class: 'inp num-inp', type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': 'Zone total ' + y.year, value: v })]),
        el('td', { 'data-label': 'Note' }, [el('textarea', { class: 'inp', rows: '2', 'aria-label': 'Note ' + y.year, text: n })])
      ]));
    });
  }
  function fillIndForm(blank) {
    var d = blank ? { key: '', sort: (DB.indicators.reduce(function (m, x) { return Math.max(m, x.sort || 0); }, 0) + 1), so: $('ind-so').value || 'P', unit: 'count' } : indByKey(curKey) || {};
    Object.keys(F).forEach(function (k) { $(F[k]).value = d[k] == null ? '' : d[k]; $(F[k]).removeAttribute('aria-invalid'); });
    drawZoneEdit(blank ? null : d.key);
    $('ind-form').dataset.mode = blank ? 'new' : 'edit';
    $('ind-form-h').textContent = blank ? 'New indicator' : 'Edit indicator ' + (d.key || '');
    $('ind-del').hidden = !!blank;
    $('ind-meta').textContent = !blank && d.updated_at ? 'Last changed ' + when(d.updated_at) + (d.updated_by ? ' by ' + d.updated_by : '') : '';
    msg('ind-msg', '');
  }
  $('ind-new').addEventListener('click', function () { curKey = null; drawIndList(); fillIndForm(true); $('f-key').focus(); });

  $('ind-form').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var row = {};
    Object.keys(F).forEach(function (k) { row[k] = $(F[k]).value; });
    row.key = row.key.trim(); row.indicator = row.indicator.trim();
    row.sort = parseInt(row.sort, 10) || 0;
    ['er', 'er_name'].forEach(function (k) { row[k] = row[k].trim(); });
    ['full_text', 'sdg', 'global_manual'].forEach(function (k) { row[k] = txtOrNull(row[k]); });
    var bad = null, zones = [], zdel = [], over = false;
    if (!row.key) bad = $('f-key'); else if (!row.indicator) bad = $('f-ind');
    $('zone-body').querySelectorAll('tr').forEach(function (tr) {
      var ins = tr.querySelectorAll('input, textarea'), v = numOrNull(ins[0].value), n = txtOrNull(ins[1].value);
      ins[0].setAttribute('aria-invalid', Number.isNaN(v) ? 'true' : 'false');
      if (Number.isNaN(v)) { bad = bad || ins[0]; return; }
      if (row.unit === 'pct' && v !== null && (v < 0 || v > 100)) over = true;
      var same = (v === null ? '' : String(v)) === tr.dataset.ov && (n || '') === tr.dataset.on;
      if (same) return;
      if (v === null && n === null) zdel.push(+tr.dataset.year); else zones.push({ year: +tr.dataset.year, value: v, note: n });
    });
    if (bad) { bad.setAttribute('aria-invalid', 'true'); bad.focus(); msg('ind-msg', bad.id === 'f-key' ? 'A reference is required.' : bad.id === 'f-ind' ? 'A short label is required.' : 'Zone totals must be numbers.', 'err'); return; }
    if (over && !confirm('A percentage outside 0–100 was entered. Save anyway?')) return;
    busy(this, true); msg('ind-msg', 'Saving…');
    try {
      var r = this.dataset.mode === 'new'
        ? await sb.from('indicators').insert(row).select().single()
        : await sb.from('indicators').update(row).eq('key', curKey).select().single();
      if (r.error) throw r.error;
      curKey = r.data.key;
      if (zones.length) {
        var zr = await sb.from('zone_totals').upsert(zones.map(function (z) { return { key: curKey, year: z.year, value: z.value, note: z.note }; }), { onConflict: 'key,year' });
        if (zr.error) throw zr.error;
      }
      for (var zi = 0; zi < zdel.length; zi++) {
        var zd = await sb.from('zone_totals').delete().eq('key', curKey).eq('year', zdel[zi]);
        if (zd.error) throw zd.error;
      }
      await loadAll();
      msg('ind-msg', 'Saved. The public dashboard shows the change on its next load.', 'ok');
    } catch (e) { msg('ind-msg', errText(e), 'err'); }
    finally { busy(this, false); }
  });
  $('ind-del').addEventListener('click', async function () {
    var d = indByKey(curKey); if (!d) return;
    if (!confirm('Delete indicator ' + d.key + ' and all its territory results? This cannot be undone (the activity log keeps a copy).')) return;
    var r = await sb.from('indicators').delete().eq('key', d.key);
    if (r.error) return msg('ind-msg', errText(r.error), 'err');
    curKey = null; await loadAll(); msg('ind-msg', 'Indicator deleted.', 'ok');
  });

  // ---------- territory results ----------
  // Two ways in: one indicator across all territories, or one territory across all indicators.
  var RES = { mode: 'ind', dirty: 0 };
  var UNIT_HINT = { pct: 'Percent: enter 0–100 (85 or 85% both work).', tty: 'Territory count: enter 1 if the territory meets it.', text: 'Qualitative: use the note.', count: 'Count: whole numbers.' };
  var ttyName = function (c) { var t = DB.territories.find(function (x) { return x.tty === c; }); return t ? t.territory : c; };
  function fmtVal(v, unit) { if (v == null || v === '') return '—'; var n = Number(v); if (isNaN(n)) return String(v); return unit === 'pct' ? Math.round(n * 10) / 10 + '%' : n.toLocaleString('en-GB'); }
  function parseVal(v) { v = String(v == null ? '' : v).replace(/%/g, ''); return numOrNull(v); }
  function resRows() { return Array.prototype.slice.call($('res-body').querySelectorAll('tr[data-key]')); }
  function countDirty() {
    var n = resRows().filter(function (tr) { return tr.classList.contains('changed'); }).length;
    RES.dirty = n;
    $('res-dirty').textContent = n ? n + ' unsaved change' + (n === 1 ? '' : 's') : 'No unsaved changes';
    $('res-dirty').className = 'dirty-count' + (n ? ' on' : '');
    $('res-save').disabled = !n; $('res-discard').disabled = !n;
  }
  function confirmLeave() { return !RES.dirty || confirm('You have ' + RES.dirty + ' unsaved change' + (RES.dirty === 1 ? '' : 's') + '. Discard them?'); }
  window.addEventListener('beforeunload', function (e) { if (RES.dirty) { e.preventDefault(); e.returnValue = ''; } });

  function drawResSelect() {
    var s = $('res-ind'), keep = s.value || curKey;
    s.textContent = '';
    var lastSo = null, grp = null;
    DB.indicators.forEach(function (d) {
      if (d.so !== lastSo) { lastSo = d.so; grp = el('optgroup', { label: SO[d.so] }); s.appendChild(grp); }
      grp.appendChild(el('option', { value: d.key, text: d.key + ' — ' + d.indicator }));
    });
    if (keep && indByKey(keep)) s.value = keep;
    var t = $('res-tty'), keepT = t.value;
    t.textContent = '';
    DB.territories.forEach(function (x) { t.appendChild(el('option', { value: x.tty, text: x.territory + ' (' + x.tty + ')' })); });
    if (keepT) t.value = keepT;
  }

  function makeRow(key, tty, label, unit, extraTitle) {
    var r = DB.results.find(function (x) { return x.key === key && x.tty === tty; }) || {};
    var orig = r.value == null ? '' : String(Number(r.value));
    var v = el('input', { class: 'inp num-inp', type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': label + ' — ' + WY + ' value', value: orig, 'data-orig': orig });
    var n = el('input', { class: 'inp', type: 'text', autocomplete: 'off', 'aria-label': label + ' — note', value: r.note || '', 'data-orig': r.note || '' });
    var suffix = unit === 'pct' ? el('span', { class: 'unit', 'aria-hidden': 'true', text: '%' }) : null;
    var upd = !r.key ? 'not reported' : (!r.updated_by || r.updated_by === 'postgres') ? 'imported from Excel' : when(r.updated_at) + ' · ' + (r.updated_by.indexOf(' (') > 0 ? r.updated_by.slice(0, r.updated_by.indexOf(' (')) : r.updated_by.split('@')[0]);
    var tr = el('tr', { 'data-key': key, 'data-tty': tty, 'data-exists': r.key ? '1' : '', 'data-unit': unit }, [
      el('th', { scope: 'row', class: 'tname', title: extraTitle || null, text: label }),
      el('td', { 'data-label': WY + ' value' }, [el('span', { class: 'num-wrap' }, [v, suffix])]),
      el('td', { 'data-label': 'Note' }, [n]),
      el('td', { 'data-label': 'Last updated', class: 'upd', text: upd })
    ]);
    var mark = function () {
      var bad = v.value.trim() !== '' && Number.isNaN(parseVal(v.value));
      v.setAttribute('aria-invalid', bad ? 'true' : 'false');
      var same = (v.value.trim() === '' ? '' : String(parseVal(v.value))) === v.dataset.orig && n.value.trim() === n.dataset.orig;
      tr.classList.toggle('changed', !same); countDirty();
    };
    v.addEventListener('input', mark); n.addEventListener('input', mark);
    return tr;
  }

  function drawRes() {
    var tb = $('res-body'); tb.textContent = '';
    var ctx = $('res-context'); ctx.textContent = '';
    $('res-ind-fld').hidden = RES.mode !== 'ind'; $('res-tty-fld').hidden = RES.mode !== 'tty'; $('res-so-fld').hidden = RES.mode !== 'tty';
    $('res-sum').hidden = RES.mode !== 'ind';
    if (RES.mode === 'ind') {
      var key = $('res-ind').value, d = indByKey(key);
      if (!d) return;
      $('res-col1').textContent = 'Territory'; $('res-caption').textContent = 'Territory results for ' + key + ', ' + WY;
      var n = DB.results.filter(function (r) { return r.key === key && r.value != null; }).length, py = prevYear(WY);
      ctx.append(el('strong', { text: key + ' · ' + d.indicator + ' · ' + WY }), el('br'),
        el('span', { text: (py ? 'Zone ' + py + ': ' + fmtVal(zoneVal(key, py), d.unit) + '   ·   ' : '') + 'Zone ' + WY + ': ' + fmtVal(zoneVal(key, WY), d.unit) + '   ·   ' + n + ' territor' + (n === 1 ? 'y' : 'ies') + ' reported   ·   ' + UNIT_HINT[d.unit] }));
      DB.territories.forEach(function (t) { tb.appendChild(makeRow(key, t.tty, t.territory, d.unit)); });
    } else {
      var tty = $('res-tty').value, so = $('res-so').value;
      if (!tty) return;
      $('res-col1').textContent = 'Indicator'; $('res-caption').textContent = 'Results for ' + ttyName(tty) + ', ' + WY;
      var nr = DB.results.filter(function (r) { return r.tty === tty && r.value != null; }).length;
      ctx.append(el('strong', { text: ttyName(tty) + ' · ' + WY }), el('br'), el('span', { text: nr + ' indicators reported. Percent indicators are marked %.' }));
      var lastSo = null;
      DB.indicators.filter(function (d) { return d.unit !== 'text' && (!so || d.so === so); }).forEach(function (d) {
        if (d.so !== lastSo) { lastSo = d.so; tb.appendChild(el('tr', { class: 'grp-row' }, [el('td', { colspan: '4', text: SO[d.so] })])); }
        tb.appendChild(makeRow(d.key, tty, d.key + ' · ' + d.indicator, d.unit, d.full_text));
      });
    }
    countDirty(); msg('res-msg', ''); loadResHistory();
  }

  // Enter moves to the same column in the next row
  $('res-body').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    var td = e.target.closest('td'), tr = td.parentElement, ci = Array.prototype.indexOf.call(tr.children, td);
    var next = tr.nextElementSibling;
    while (next && !next.dataset.key) next = next.nextElementSibling;
    if (next) { var inp = next.children[ci].querySelector('input'); if (inp) { inp.focus(); inp.select(); } }
  });
  // Ctrl/Cmd + S saves
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !$('p-res').hidden) { e.preventDefault(); if (RES.dirty) $('res-form').requestSubmit(); }
  });

  document.querySelectorAll('input[name=res-mode]').forEach(function (r) {
    r.addEventListener('change', function () {
      if (!confirmLeave()) { document.querySelector('input[name=res-mode][value=' + RES.mode + ']').checked = true; return; }
      RES.mode = r.value; drawRes();
    });
  });
  ['res-ind', 'res-tty', 'res-so'].forEach(function (id) {
    var prev = null;
    $(id).addEventListener('focus', function () { prev = this.value; });
    $(id).addEventListener('change', function () { if (!confirmLeave()) { this.value = prev; return; } prev = this.value; drawRes(); });
  });
  $('res-discard').addEventListener('click', function () { drawRes(); msg('res-msg', 'Changes discarded.'); });

  $('res-form').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var ups = [], dels = [], bad = null;
    resRows().forEach(function (tr) {
      if (!tr.classList.contains('changed')) return;
      var ins = tr.querySelectorAll('input'), v = ins[0], n = ins[1];
      var val = parseVal(v.value);
      if (Number.isNaN(val)) { bad = bad || v; return; }
      var note = txtOrNull(n.value);
      if (val === null && note === null) { if (tr.dataset.exists) dels.push({ key: tr.dataset.key, tty: tr.dataset.tty }); }
      else ups.push({ key: tr.dataset.key, tty: tr.dataset.tty, year: WY, value: val, note: note });
    });
    if (bad) { bad.focus(); return msg('res-msg', 'Some values aren’t numbers (highlighted in red). Fix them or leave them empty.', 'err'); }
    var pctBad = ups.filter(function (u) { var d = indByKey(u.key); return d && d.unit === 'pct' && u.value != null && (u.value < 0 || u.value > 100); });
    if (pctBad.length && !confirm(pctBad.length + ' percentage value(s) are outside 0–100. Save anyway?')) return;
    if (!ups.length && !dels.length) return msg('res-msg', 'No changes to save.');
    busy(this, true); msg('res-msg', 'Saving…');
    try {
      if (ups.length) { var a = await sb.from('results').upsert(ups, { onConflict: 'key,tty,year' }); if (a.error) throw a.error; }
      for (var i = 0; i < dels.length; i++) {
        var b = await sb.from('results').delete().eq('key', dels[i].key).eq('tty', dels[i].tty).eq('year', WY); if (b.error) throw b.error;
      }
      var total = ups.length + dels.length;
      RES.dirty = 0;
      await loadAll();
      msg('res-msg', 'Saved ' + total + ' change' + (total === 1 ? '' : 's') + '. Each one is recorded in the change history below and in the Activity log.', 'ok');
    } catch (e) { msg('res-msg', errText(e), 'err'); }
    finally { busy(this, false); countDirty(); }
  });

  $('res-sum').addEventListener('click', async function () {
    var key = $('res-ind').value, d = indByKey(key);
    if (!d) return;
    if (d.unit === 'pct') return msg('res-msg', 'Percent indicators can’t be summed; enter the zone figure on the Indicators tab.', 'err');
    if (RES.dirty) return msg('res-msg', 'Save your changes first, then set the total.', 'err');
    var sum = DB.results.filter(function (r) { return r.key === key && r.value != null; }).reduce(function (s, r) { return s + Number(r.value); }, 0);
    if (!confirm('Set the ' + WY + ' zone total for ' + key + ' to ' + sum.toLocaleString('en-GB') + ' (sum of saved territory values)? It is ' + fmtVal(zoneVal(key, WY), d.unit) + ' now.')) return;
    var r = await sb.from('zone_totals').upsert({ key: key, year: WY, value: sum }, { onConflict: 'key,year' });
    if (r.error) return msg('res-msg', errText(r.error), 'err');
    await loadAll(); msg('res-msg', 'Zone ' + WY + ' total set to ' + sum.toLocaleString('en-GB') + '.', 'ok');
  });

  // History of result changes for what is on screen
  function describeResult(x) {
    var o = x.old_row || {}, n = x.new_row || {}, k = n.key || o.key, t = n.tty || o.tty, d = indByKey(k) || {};
    var parts = [];
    if (x.action === 'INSERT') parts.push('added ' + fmtVal(n.value, d.unit) + (n.note ? ' (note: ' + n.note + ')' : ''));
    else if (x.action === 'DELETE') parts.push('removed ' + fmtVal(o.value, d.unit) + (o.note ? ' (note: ' + o.note + ')' : ''));
    else {
      if (JSON.stringify(o.value) !== JSON.stringify(n.value)) parts.push(fmtVal(o.value, d.unit) + ' → ' + fmtVal(n.value, d.unit));
      if ((o.note || '') !== (n.note || '')) parts.push('note: ' + (o.note || '∅') + ' → ' + (n.note || '∅'));
      if (!parts.length) parts.push('saved (no change)');
    }
    var yr = n.year || o.year || 2026;
    return { item: yr + ' · ' + ttyName(t) + ' · ' + k + (d.indicator ? ' ' + d.indicator : ''), change: parts.join('; ') };
  }
  async function loadResHistory() {
    var ul = $('res-hist'); ul.textContent = '';
    var q = sb.from('audit_log').select('*').eq('table_name', 'results').order('at', { ascending: false }).limit(300);
    // row_key is key|tty|year (older entries, from before years were added, are key|tty and belong to 2026)
    q = RES.mode === 'ind' ? q.like('row_key', $('res-ind').value + '|%') : q.like('row_key', '%|' + $('res-tty').value + '%');
    var r = await q;
    if (r.error) { ul.appendChild(el('li', { text: errText(r.error) })); return; }
    r.data = r.data.filter(function (x) {
      var p = (x.row_key || '').split('|'), y = p[2] ? +p[2] : 2026;
      return y === WY && (RES.mode === 'ind' ? p[0] === $('res-ind').value : p[1] === $('res-tty').value);
    }).slice(0, 40);
    if (!r.data.length) { ul.appendChild(el('li', { class: 'hint-sm', text: 'No changes yet. Figures loaded from the Excel are the starting point.' })); return; }
    r.data.forEach(function (x) {
      var dsc = describeResult(x);
      ul.appendChild(el('li', {}, [el('span', { class: 'h-when', text: when(x.at) + ' · ' + (x.actor === 'postgres' ? 'setup' : (x.actor || '')) }), el('span', { class: 'h-item', text: dsc.item }), el('span', { class: 'h-chg', text: dsc.change })]));
    });
  }

  // ---------- working year ----------
  function useYear(y) {
    WY = y;
    try { sessionStorage.setItem('azf-work-year', String(y)); } catch (e) { /* ignore */ }
    DB.results = DB.allResults.filter(function (x) { return x.year === WY; });
  }
  function drawYearBar() {
    var s = $('work-year'); s.textContent = '';
    DB.years.forEach(function (y) { s.appendChild(el('option', { value: String(y.year), text: y.year + (y.published ? '' : ' (not published)') })); });
    s.value = String(WY);
    var info = yearInfo(WY), st = $('work-year-status');
    st.textContent = info.published ? 'Published: visible on the public dashboard.' : 'Not published: only admins can see ' + WY + ' figures. Publish it on the Years tab when ready.';
    st.className = 'year-status ' + (info.published ? 'pub' : 'draft');
    document.querySelectorAll('[data-wy]').forEach(function (e) { e.textContent = String(WY); });
  }
  $('work-year').addEventListener('change', function () {
    if (!confirmLeave()) { this.value = String(WY); return; }
    RES.dirty = 0;
    useYear(+this.value); drawYearBar(); drawRes(); drawYears();
    document.dispatchEvent(new CustomEvent('azf:data'));
    say('Working on ' + WY + '.');
  });

  // ---------- years ----------
  function drawYears() {
    var tb = $('yrs-body'); tb.textContent = '';
    DB.years.forEach(function (y) {
      var nr = DB.allResults.filter(function (x) { return x.year === y.year && x.value != null; }).length;
      var nz = DB.zone.filter(function (z) { return z.year === y.year && z.value != null; }).length;
      tb.appendChild(el('tr', { 'data-year': y.year }, [
        el('th', { scope: 'row', class: 'tname', text: String(y.year) }),
        el('td', { 'data-label': 'Published' }, [el('label', { class: 'chk' }, [el('input', { type: 'checkbox', class: 'y-pub', checked: y.published ? true : null, 'aria-label': 'Publish ' + y.year + ' on the public dashboard' }), el('span', { text: y.published ? 'Yes' : 'No' })])]),
        el('td', { 'data-label': 'Open for data entry' }, [el('label', { class: 'chk' }, [el('input', { type: 'checkbox', class: 'y-open', checked: y.entry_open ? true : null, 'aria-label': 'Let territory representatives enter ' + y.year + ' figures' }), el('span', { text: y.entry_open ? 'Yes' : 'No' })])]),
        el('td', { 'data-label': 'Note' }, [el('input', { class: 'inp', type: 'text', value: y.note || '', 'aria-label': 'Note for ' + y.year })]),
        el('td', { 'data-label': 'Figures entered', class: 'upd', text: nr + ' territory figures · ' + nz + ' zone totals' })
      ]));
    });
    tb.querySelectorAll('input[type=checkbox]').forEach(function (c) { c.addEventListener('change', function () { c.nextElementSibling.textContent = c.checked ? 'Yes' : 'No'; }); });
  }
  $('yrs-form').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var rows = [];
    $('yrs-body').querySelectorAll('tr').forEach(function (tr) {
      var y = yearInfo(+tr.dataset.year), pub = tr.querySelector('.y-pub').checked, open = tr.querySelector('.y-open').checked, note = txtOrNull(tr.querySelector('input[type=text]').value);
      if (!!y.published !== pub || !!y.entry_open !== open || (y.note || null) !== note) rows.push({ year: y.year, published: pub, entry_open: open, note: note });
    });
    if (!rows.length) return msg('yrs-msg', 'No changes to save.');
    var goingLive = rows.filter(function (r) { return r.published && !yearInfo(r.year).published; }).map(function (r) { return r.year; });
    var hiding = rows.filter(function (r) { return !r.published && yearInfo(r.year).published; }).map(function (r) { return r.year; });
    if (goingLive.length && !confirm('Publish ' + goingLive.join(', ') + '? Its figures will be visible on the public dashboard straight away.')) return;
    if (hiding.length && !confirm('Unpublish ' + hiding.join(', ') + '? Its figures will disappear from the public dashboard.')) return;
    busy(this, true); msg('yrs-msg', 'Saving…');
    try {
      for (var i = 0; i < rows.length; i++) {
        var r = await sb.from('years').update({ published: rows[i].published, entry_open: rows[i].entry_open, note: rows[i].note }).eq('year', rows[i].year);
        if (r.error) throw r.error;
      }
      await loadAll();
      msg('yrs-msg', 'Saved.' + (goingLive.length ? ' ' + goingLive.join(', ') + ' is now on the public dashboard.' : ''), 'ok');
    } catch (e) { msg('yrs-msg', errText(e), 'err'); }
    finally { busy(this, false); }
  });

  // ---------- data entry access: shared PIN + emails by territory ----------
  function suggestPin() {
    var a = new Uint32Array(1), p;
    do { crypto.getRandomValues(a); p = String(a[0] % 1000000).padStart(6, '0'); }
    while (/^(\d)\1{5}$/.test(p) || '01234567890'.indexOf(p) >= 0 || '09876543210'.indexOf(p) >= 0 || p.slice(0, 3) === p.slice(3));
    return p;
  }
  function entryUrl() { return location.href.replace(/[^/]*$/, 'entry.html'); }
  function drawReps() {
    var E = DB.entry || { emails: [] };
    var st = $('pin-status');
    st.textContent = E.has_pin
      ? 'Data entry is ON. PIN set ' + when(E.pin_set_at) + (E.pin_set_by ? ' by ' + E.pin_set_by : '') + '.'
      : 'Data entry is OFF: no PIN is set, so nobody can sign in. Set a PIN to switch it on.';
    st.className = 'year-status ' + (E.has_pin ? 'pub' : 'draft');
    $('pin-off').hidden = !E.has_pin;
    $('pin-save').textContent = E.has_pin ? 'Change PIN' : 'Set PIN';

    var sel = $('ra-tty'), keep = sel.value;
    while (sel.options.length > 1) sel.remove(1);
    DB.territories.forEach(function (t) { sel.appendChild(el('option', { value: t.tty, text: t.territory })); });
    sel.value = keep;

    var tb = $('rep-body'); tb.textContent = '';
    if (!E.emails.length) tb.appendChild(el('tr', {}, [el('td', { colspan: '5', class: 'empty', text: 'No emails yet. Add the first one above.' })]));
    E.emails.slice().sort(function (a, b) { return ttyName(a.tty).localeCompare(ttyName(b.tty)) || a.email.localeCompare(b.email); }).forEach(function (r) {
      var tsel = el('select', { class: 'inp', 'aria-label': 'Territory for ' + r.email });
      DB.territories.forEach(function (t) { tsel.appendChild(el('option', { value: t.tty, text: t.territory, selected: t.tty === r.tty ? true : null })); });
      var name = el('input', { class: 'inp', type: 'text', maxlength: '120', value: r.rep_name || '', 'aria-label': 'Name for ' + r.email });
      var state = el('div', { class: 'rep-state' });
      if (r.locked_until) state.append(el('span', { class: 'lock', text: 'Locked until ' + when(r.locked_until) }), el('br'));
      state.append(r.last_login ? 'Last signed in ' + when(r.last_login) : 'Not signed in yet');
      var save = el('button', { type: 'button', class: 'btn btn-ghost-dark', text: 'Save', 'aria-label': 'Save changes for ' + r.email });
      save.addEventListener('click', async function () {
        if (tsel.value !== r.tty && !confirm('Move ' + r.email + ' from ' + ttyName(r.tty) + ' to ' + ttyName(tsel.value) + '? They will be signed out.')) return;
        var x = await sb.rpc('admin_save_rep_email', { p_email: r.email, p_tty: tsel.value, p_name: name.value });
        if (x.error || !x.data.ok) return msg('rep-msg', x.error ? errText(x.error) : x.data.error, 'err');
        await loadAll(); msg('rep-msg', 'Saved ' + r.email + '.', 'ok');
      });
      var btns = [save];
      var inv = el('button', { type: 'button', class: 'btn btn-ghost-dark', text: 'Copy invitation', 'aria-label': 'Copy an invitation message for ' + r.email });
      inv.addEventListener('click', function () {
        var text = 'Hello' + (r.rep_name ? ' ' + r.rep_name : '') + ',\n\nYou can now enter the AZF framework results for ' + ttyName(r.tty) + ' online:\n' + entryUrl() +
          '\n\nSign in with this email address (' + r.email + ') and the data entry PIN, which the AZF team will share with you separately. You will only see and update the figures for ' + ttyName(r.tty) + '.\n\nPlease keep the PIN private. If you have any questions, reply to this message.\n';
        copyText(text, 'Invitation for ' + r.email + ' copied (without the PIN). Send the PIN separately.');
      });
      btns.push(inv);
      if (r.locked_until) {
        var un = el('button', { type: 'button', class: 'btn btn-ghost-dark', text: 'Unlock', 'aria-label': 'Unlock ' + r.email });
        un.addEventListener('click', async function () {
          var x = await sb.rpc('admin_unlock_rep_email', { p_email: r.email });
          if (x.error) return msg('rep-msg', errText(x.error), 'err');
          await loadAll(); msg('rep-msg', r.email + ' is unlocked.', 'ok');
        });
        btns.push(un);
      }
      var rm = el('button', { type: 'button', class: 'btn btn-ghost-dark', text: 'Remove', 'aria-label': 'Remove ' + r.email });
      rm.addEventListener('click', async function () {
        if (!confirm('Remove ' + r.email + '? They can no longer sign in. Figures they entered stay.')) return;
        var x = await sb.rpc('admin_remove_rep_email', { p_email: r.email });
        if (x.error) return msg('rep-msg', errText(x.error), 'err');
        await loadAll(); msg('rep-msg', r.email + ' removed.', 'ok');
      });
      btns.push(rm);
      tb.appendChild(el('tr', { 'data-email': r.email }, [
        el('td', { 'data-label': 'Territory' }, [tsel]),
        el('th', { scope: 'row', class: 'tname', text: r.email }),
        el('td', { 'data-label': 'Name' }, [name]),
        el('td', { 'data-label': 'Status' }, [state]),
        el('td', { 'data-label': 'Actions' }, [el('div', { class: 'rep-btns' }, btns)])
      ]));
    });
    var covered = {}; E.emails.forEach(function (r) { covered[r.tty] = 1; });
    var missing = DB.territories.filter(function (t) { return !covered[t.tty]; }).map(function (t) { return t.territory; });
    $('rep-missing').textContent = missing.length ? 'No email yet for: ' + missing.join(', ') + '.' : 'Every territory has at least one email.';
  }
  function copyText(text, ok) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { msg('rep-msg', ok, 'ok'); },
      function () { msg('rep-msg', 'Could not copy automatically on this device.', 'err'); });
  }
  $('pin-new').addEventListener('input', function () { var v = this.value.replace(/\D/g, '').slice(0, 6); if (v !== this.value) this.value = v; });
  $('pin-suggest').addEventListener('click', function () { $('pin-new').value = suggestPin(); $('pin-new').focus(); });
  var lastPin = null;
  $('pin-save').addEventListener('click', async function () {
    var pin = $('pin-new').value.trim(), had = DB.entry && DB.entry.has_pin;
    if (!/^\d{6}$/.test(pin)) { $('pin-new').focus(); return msg('pin-msg', 'Enter 6 numbers, or press Suggest.', 'err'); }
    if (had && !confirm('Change the data entry PIN? Everyone is signed out and needs the new PIN.')) return;
    this.disabled = true; msg('pin-msg', 'Saving…');
    var x = await sb.rpc('admin_set_entry_pin', { p_pin: pin });
    this.disabled = false;
    if (x.error) return msg('pin-msg', errText(x.error), 'err');
    if (!x.data.ok) return msg('pin-msg', x.data.error, 'err');
    $('pin-new').value = ''; lastPin = pin;
    await loadAll();
    $('pin-reveal-text').textContent = '';
    $('pin-reveal-text').append('New data entry PIN: ', el('strong', { class: 'pin-big', text: pin }), el('br'),
      el('span', { class: 'hint-sm', text: 'Share it privately with the registered representatives. It won’t be shown again.' }));
    $('pin-reveal').hidden = false; $('pin-reveal').focus();
    msg('pin-msg', had ? 'PIN changed. Everyone has been signed out.' : 'PIN set. Data entry is on.', 'ok');
  });
  $('pin-off').addEventListener('click', async function () {
    if (!confirm('Turn data entry off? The PIN is removed and nobody can sign in until you set a new one.')) return;
    var x = await sb.rpc('admin_set_entry_pin', { p_pin: null });
    if (x.error) return msg('pin-msg', errText(x.error), 'err');
    $('pin-reveal').hidden = true; lastPin = null;
    await loadAll(); msg('pin-msg', 'Data entry is off.', 'ok');
  });
  $('pin-copy').addEventListener('click', function () {
    if (!lastPin) return;
    var text = 'Hello,\n\nThe AZF framework results can now be entered online:\n' + entryUrl() +
      '\n\nSign in with your registered email address and this PIN: ' + lastPin +
      '\nYou will only see and update your own territory\u2019s figures.\n\nPlease keep the PIN private. After 5 wrong PINs the sign-in locks for 15 minutes.\n';
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { msg('pin-msg', 'Message copied. Send it privately (not in a public group).', 'ok'); },
      function () { msg('pin-msg', 'Could not copy automatically. Select the PIN above and copy it.', 'err'); });
  });
  $('pin-hide').addEventListener('click', function () { $('pin-reveal').hidden = true; lastPin = null; msg('pin-msg', 'PIN hidden.'); });
  $('rep-add').addEventListener('submit', async function (e) {
    e.preventDefault();
    var email = $('ra-email').value.trim().toLowerCase(), tty = $('ra-tty').value, name = $('ra-name').value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { $('ra-email').setAttribute('aria-invalid', 'true'); $('ra-email').focus(); return msg('rep-msg', 'Enter a valid email address.', 'err'); }
    $('ra-email').setAttribute('aria-invalid', 'false');
    if (!tty) { $('ra-tty').focus(); return msg('rep-msg', 'Choose the territory for ' + email + '.', 'err'); }
    var ex = (DB.entry.emails || []).find(function (r) { return r.email === email; });
    if (ex && ex.tty !== tty && !confirm(email + ' is registered for ' + ttyName(ex.tty) + '. Move it to ' + ttyName(tty) + '?')) return;
    busy(this, true);
    var x = await sb.rpc('admin_save_rep_email', { p_email: email, p_tty: tty, p_name: name || null });
    busy(this, false);
    if (x.error || !x.data.ok) return msg('rep-msg', x.error ? errText(x.error) : x.data.error, 'err');
    $('ra-email').value = ''; $('ra-name').value = '';
    await loadAll(); msg('rep-msg', email + ' can now enter data for ' + ttyName(tty) + (DB.entry.has_pin ? '.' : ' once you set the data entry PIN.'), 'ok');
    $('ra-email').focus();
  });

  // ---------- territories ----------
  function ttyRow(t) {
    var mk = function (k, label, extra) { return el('input', Object.assign({ class: 'inp', 'aria-label': label, value: t[k] == null ? '' : t[k], 'data-k': k }, extra || {})); };
    var tr = el('tr', { 'data-orig': t.tty || '' }, [
      el('td', { 'data-label': 'Code' }, [mk('tty', 'Territory code', { maxlength: '8', style: 'max-width:110px;text-transform:uppercase' })]),
      el('td', { 'data-label': 'Name' }, [mk('territory', 'Territory name')]),
      el('td', { 'data-label': 'Countries covered' }, [mk('countries', 'Countries covered')]),
      el('td', { 'data-label': 'Order' }, [mk('sort', 'Display order', { type: 'number', style: 'max-width:90px' })]),
      el('td', {}, [el('button', { type: 'button', class: 'btn btn-danger btn-sm', text: 'Delete', 'aria-label': 'Delete ' + (t.territory || 'new territory'),
        onclick: async function () {
          if (!tr.dataset.orig) { tr.remove(); return; }
          if (!confirm('Delete ' + t.territory + ' and all its results?')) return;
          var r = await sb.from('territories').delete().eq('tty', tr.dataset.orig);
          if (r.error) return msg('tty-msg', errText(r.error), 'err');
          await loadAll(); msg('tty-msg', 'Territory deleted.', 'ok');
        } })])
    ]);
    tr.addEventListener('input', function () { tr.className = 'changed'; });
    return tr;
  }
  function drawTty() { var tb = $('tty-body'); tb.textContent = ''; DB.territories.forEach(function (t) { tb.appendChild(ttyRow(t)); }); msg('tty-msg', ''); }
  $('tty-add').addEventListener('click', function () {
    var tr = ttyRow({ sort: DB.territories.length }); tr.className = 'changed'; $('tty-body').appendChild(tr); tr.querySelector('input').focus();
  });
  $('tty-form').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var rows = Array.prototype.slice.call($('tty-body').querySelectorAll('tr.changed'));
    if (!rows.length) return msg('tty-msg', 'No changes to save.');
    busy(this, true); msg('tty-msg', 'Saving…');
    try {
      for (var i = 0; i < rows.length; i++) {
        var tr = rows[i], o = {};
        tr.querySelectorAll('input').forEach(function (inp) { o[inp.dataset.k] = inp.value.trim(); });
        o.tty = o.tty.toUpperCase(); o.sort = parseInt(o.sort, 10) || 0; o.countries = txtOrNull(o.countries);
        if (!o.tty || !o.territory) throw new Error('Each territory needs a code and a name.');
        var r = tr.dataset.orig ? await sb.from('territories').update(o).eq('tty', tr.dataset.orig) : await sb.from('territories').insert(o);
        if (r.error) throw r.error;
      }
      await loadAll(); msg('tty-msg', 'Territories saved.', 'ok');
    } catch (e) { msg('tty-msg', errText(e), 'err'); }
    finally { busy(this, false); }
  });

  // ---------- admins ----------
  function drawAdmins() {
    var ul = $('adm-list'); ul.textContent = '';
    DB.admins.forEach(function (a) {
      var self = a.email === me;
      ul.appendChild(el('li', {}, [
        el('span', {}, [a.email, self ? el('strong', { text: ' (you)' }) : null]),
        self ? null : el('button', { type: 'button', class: 'btn btn-danger btn-sm', text: 'Remove', 'aria-label': 'Remove admin ' + a.email,
          onclick: async function () {
            if (!confirm('Remove ' + a.email + ' as admin? They will lose access at their next sign-in or token refresh.')) return;
            var r = await sb.from('admins').delete().eq('email', a.email);
            if (r.error) return msg('adm-msg', errText(r.error), 'err');
            await loadAll(); msg('adm-msg', a.email + ' removed.', 'ok');
          } })
      ]));
    });
  }
  $('adm-form').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var e = $('adm-email').value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { $('adm-email').setAttribute('aria-invalid', 'true'); return msg('adm-msg', 'Enter a valid email address.', 'err'); }
    $('adm-email').removeAttribute('aria-invalid');
    var r = await sb.from('admins').insert({ email: e, added_by: me });
    if (r.error) return msg('adm-msg', errText(r.error), 'err');
    $('adm-email').value = ''; await loadAll(); msg('adm-msg', e + ' can now sign in.', 'ok');
  });

  // ---------- activity ----------
  var LOG = [];
  function describe(x) {
    if (x.table_name === 'results') { var d = describeResult(x); return { item: d.item, change: d.change }; }
    var o = x.old_row || {}, n = x.new_row || {};
    var label = ({ indicators: 'Indicator ', territories: 'Territory ', admins: 'Admin ', zone_totals: 'Zone total ', years: 'Year ' }[x.table_name] || x.table_name + ' ') + (x.row_key || '').replace('|', ', ');
    if (x.table_name === 'data_entry') {
      if (x.row_key === 'PIN') return { item: 'Data entry PIN', change: (n.pin || 'changed') };
      return { item: 'Data entry · ' + x.row_key, change: x.action === 'DELETE' ? 'removed (was ' + ttyName(o.tty) + ')'
        : x.action === 'INSERT' ? 'added for ' + ttyName(n.tty) + (n.rep_name ? ' (' + n.rep_name + ')' : '')
        : [o.tty !== n.tty ? 'territory: ' + ttyName(o.tty) + ' → ' + ttyName(n.tty) : null, (o.rep_name || '') !== (n.rep_name || '') ? 'name: ' + (o.rep_name || '∅') + ' → ' + (n.rep_name || '∅') : null].filter(Boolean).join('; ') || 'saved' };
    }
    if (x.table_name === 'zone_totals' && x.action !== 'UPDATE') { var zr = x.new_row || x.old_row || {}; return { item: label, change: (x.action === 'INSERT' ? 'added ' : 'removed ') + short(zr.value) + (zr.note ? ' (note: ' + short(zr.note) + ')' : '') }; }
    if (x.action === 'INSERT') return { item: label, change: 'added' };
    if (x.action === 'DELETE') return { item: label, change: 'deleted' };
    var ch = Object.keys(n).filter(function (k) { return k !== 'updated_at' && k !== 'updated_by' && JSON.stringify(o[k]) !== JSON.stringify(n[k]); })
      .map(function (k) { return k + ': ' + short(o[k]) + ' → ' + short(n[k]); }).join('; ');
    return { item: label, change: ch || 'saved (no change)' };
  }
  async function loadLog() {
    var tb = $('log-body'); tb.textContent = '';
    var q = sb.from('audit_log').select('*').order('at', { ascending: false }).limit(500);
    if ($('log-filter').value) q = q.eq('table_name', $('log-filter').value);
    if ($('log-who').value) q = q.eq('actor', $('log-who').value);
    var r = await q;
    if (r.error) { tb.appendChild(el('tr', {}, [el('td', { colspan: '4', text: errText(r.error) })])); return; }
    LOG = r.data;
    if (!LOG.length) tb.appendChild(el('tr', {}, [el('td', { colspan: '4', class: 'hint-sm', text: 'No changes recorded for this filter yet.' })]));
    LOG.forEach(function (x) {
      var d = describe(x);
      tb.appendChild(el('tr', {}, [
        el('td', { 'data-label': 'When', text: when(x.at) }), el('td', { 'data-label': 'Who', text: x.actor || '' }),
        el('td', { 'data-label': 'What changed', text: d.item }), el('td', { class: 'chg', 'data-label': 'Old → new', text: d.change })
      ]));
    });
    $('log-count').textContent = LOG.length ? 'Showing ' + LOG.length + ' change' + (LOG.length === 1 ? '' : 's') + (LOG.length === 500 ? ' (latest 500)' : '') + '.' : '';
    var who = $('log-who'), keep = who.value;
    var people = await sb.from('admins').select('email');
    who.textContent = ''; who.appendChild(el('option', { value: '', text: 'Anyone' }));
    (people.data || []).forEach(function (a) { who.appendChild(el('option', { value: a.email, text: a.email })); });
    who.value = keep;
    var s = await sb.from('signin_log').select('*').order('at', { ascending: false }).limit(30);
    var ul = $('signin-list'); ul.textContent = '';
    (s.data || []).forEach(function (x) { ul.appendChild(el('li', {}, [el('span', { text: x.email }), el('span', { class: 'hint-sm', text: (x.kind === 'signin' ? 'signed in' : 'requested a code') + ' · ' + when(x.at) })])); });
    if (!ul.children.length) ul.appendChild(el('li', { class: 'hint-sm', text: 'No sign-ins recorded in the last 30 days.' }));
  }
  function short(v) { if (v === null || v === undefined) return '∅'; v = typeof v === 'string' ? v : JSON.stringify(v); return v.length > 60 ? v.slice(0, 57) + '…' : v; }
  $('log-refresh').addEventListener('click', loadLog);
  $('log-filter').addEventListener('change', loadLog);
  $('log-who').addEventListener('change', loadLog);
  $('log-csv').addEventListener('click', function () {
    var q = function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var lines = [['When (UTC)', 'Who', 'Area', 'Action', 'What changed', 'Old → new'].join(',')];
    LOG.forEach(function (x) { var d = describe(x); lines.push([x.at, x.actor, x.table_name, x.action, d.item, d.change].map(q).join(',')); });
    var a = el('a', { href: URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' })), download: 'azf-activity-log.csv' });
    document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); }, 500);
  });

  // ---------- export ----------
  function snapshot() {
    var num = function (v) { return v == null ? null : Number(v); };
    return {
      version: 2,
      source: 'AZF admin database export',
      built: new Date().toISOString().slice(0, 10),
      outcomes: { P: 'Goal & Purpose', '1': 'Quality education & employment skills', '2': 'Reduced disease burden', '3': 'Economic inclusion', '4': 'Safe environments for all' },
      years: DB.years.map(function (y) { return { year: y.year, published: !!y.published, note: y.note || null }; }),
      territories: DB.territories.map(function (t) { return { tty: t.tty, territory: t.territory, countries: t.countries }; }),
      indicators: DB.indicators.map(function (d) { return { key: d.key, so: d.so, er: d.er || '', er_name: d.er_name || '', indicator: d.indicator, full: d.full_text || d.indicator, unit: d.unit, sdg: d.sdg, global_manual: d.global_manual }; }),
      zone: DB.zone.map(function (z) { return { key: z.key, year: z.year, value: num(z.value), note: z.note || null }; }),
      results: DB.allResults.map(function (r) { return { key: r.key, tty: r.tty, year: r.year, value: num(r.value), note: r.note }; })
    };
  }
  function download(name, text, type) {
    var a = el('a', { href: URL.createObjectURL(new Blob([text], { type: type })), download: name });
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    msg('exp-msg', name + ' downloaded.', 'ok');
  }
  $('exp-js').addEventListener('click', function () { download('azf-data.js', '/* Exported from the AZF admin console. */\nwindow.AZF_DATA = ' + JSON.stringify(snapshot(), null, 1) + ';\n', 'text/javascript'); });
  $('exp-json').addEventListener('click', function () { download('azf-data.json', JSON.stringify(snapshot(), null, 1), 'application/json'); });
  $('exp-csv').addEventListener('click', function () {
    var q = function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var ttys = DB.territories.map(function (t) { return t.tty; });
    var py = prevYear(WY);
    var lines = [['Ref', 'Outcome', 'Indicator', 'Unit'].concat(py ? ['Zone ' + py] : [], ['Zone ' + WY]).concat(ttys).map(q).join(',')];
    DB.indicators.forEach(function (d) {
      lines.push([d.key, d.so, d.indicator, d.unit].concat(py ? [zoneVal(d.key, py)] : [], [zoneVal(d.key, WY)]).concat(ttys.map(function (t) {
        var r = DB.results.find(function (x) { return x.key === d.key && x.tty === t; }); return r ? (r.value != null ? r.value : r.note) : '';
      })).map(q).join(','));
    });
    download('azf-results-' + WY + '.csv', '﻿' + lines.join('\r\n'), 'text/csv');
  });

  // Paste a block copied from Excel: fills this box and the ones below it (and the note column if two columns are copied)
  $('res-body').addEventListener('paste', function (e) {
    var inp = e.target;
    if (inp.tagName !== 'INPUT') return;
    var text = (e.clipboardData || window.clipboardData).getData('text');
    if (!/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return; // a single value: let the browser paste it normally
    e.preventDefault();
    var lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
    var td = inp.closest('td'), tr = td.parentElement;
    var ci = Array.prototype.indexOf.call(tr.children, td);
    var filled = 0, row = tr;
    for (var i = 0; i < lines.length && row; i++) {
      var cells = lines[i].split('\t');
      for (var c = 0; c < cells.length && ci + c <= 2; c++) {
        var box = row.children[ci + c] && row.children[ci + c].querySelector('input');
        if (box) { box.value = cells[c].trim(); box.dispatchEvent(new Event('input', { bubbles: true })); }
      }
      filled++;
      row = row.nextElementSibling;
      while (row && !row.dataset.key) row = row.nextElementSibling;
    }
    var left = lines.length - filled;
    msg('res-msg', 'Pasted ' + filled + ' row' + (filled === 1 ? '' : 's') + (left > 0 ? '. ' + left + ' extra line' + (left === 1 ? ' was' : 's were') + ' left out because the table ended.' : '.') + ' Check the yellow rows, then save.', left > 0 ? 'err' : 'ok');
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-goto]');
    if (b) { var t = $(b.dataset.goto); if (t) openTab(t, true); }
  });

  // Shared with admin-import.js
  window.AZF_ADMIN = {
    sb: sb, DB: DB, SO: SO, el: el, msg: msg, say: say, errText: errText, when: when,
    reload: function () { return loadAll(); }, me: function () { return me; },
    year: function () { return WY; }, yearInfo: yearInfo, zoneVal: zoneVal, prevYear: prevYear,
    resDirty: function () { return RES.dirty; }
  };

  // ---------- start ----------
  sb.auth.getSession().then(function (r) {
    // A sign-in link lands here with tokens or an error in the address; tidy the address afterwards.
    var h = location.hash || '';
    if (/error_description=/.test(h)) {
      var m = decodeURIComponent((/error_description=([^&]+)/.exec(h) || [])[1] || '').replace(/\+/g, ' ');
      try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
      showSignin(); msg('email-msg', (m || 'That sign-in link did not work') + '. Please request a new code.', 'err'); return;
    }
    if (/access_token=/.test(h)) { try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ } }
    if (r.data && r.data.session) enter(r.data.session); else showSignin();
  });
  sb.auth.onAuthStateChange(function (event) { if (event === 'SIGNED_OUT' && me) { me = null; showSignin('Your session ended. Please sign in again.'); } });
})();
