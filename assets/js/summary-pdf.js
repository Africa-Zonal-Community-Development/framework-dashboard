/* "Download 2-page summary" — always with the latest figures.
   If the ready-made PDF (rebuilt automatically on GitHub) already matches the live data, it is
   downloaded straight away. If the data changed since, the PDF is made right here in the browser
   from the live summary page, so a change saved in the admin console is in the PDF immediately.
   Used by index.html (button #dl-summary) and summary.html (button #dl-pdf). */
(function () {
  'use strict';
  var LIBS = ['assets/vendor/html2canvas-1.4.1.min.js', 'assets/vendor/jspdf-4.2.1.umd.min.js'];
  var loading = null;

  function loadScript(src) {
    return new Promise(function (ok, no) {
      var s = document.createElement('script'); s.src = src; s.async = true;
      s.onload = ok; s.onerror = function () { no(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }
  function loadLibs() {
    if (window.html2canvas && window.jspdf) return Promise.resolve();
    if (!loading) loading = LIBS.reduce(function (p, src) { return p.then(function () { return loadScript(src); }); }, Promise.resolve())
      .catch(function (e) { loading = null; throw e; });
    return loading;
  }

  // A hidden copy of summary.html for the year, at desktop width, ready to capture
  function summaryDoc(year) {
    return new Promise(function (ok, no) {
      var f = document.createElement('iframe');
      f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1; f.title = 'Summary (hidden, used to make the PDF)';
      f.style.cssText = 'position:fixed;left:-12000px;top:0;width:1100px;height:1600px;border:0;visibility:hidden';
      f.src = 'summary.html?year=' + year + '&capture=1';
      var t0 = Date.now();
      var done = function () { f.remove(); };
      var wait = function () {
        try {
          var d = f.contentDocument;
          if (d && d.body && d.body.getAttribute('data-ready') === '1') return ok({ doc: d, done: done });
        } catch (e) { /* not ready */ }
        if (Date.now() - t0 > 30000) { done(); return no(new Error('The summary took too long to load.')); }
        setTimeout(wait, 150);
      };
      document.body.appendChild(f);
      wait();
    });
  }

  async function makePdf(year) {
    await loadLibs();
    var s = await summaryDoc(year);
    try {
      var sheets = s.doc.querySelectorAll('.sheet');
      if (!sheets.length) throw new Error('The summary did not load.');
      var pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
      pdf.setProperties({ title: 'AZF Framework Results ' + year + ' — 2-page summary', author: 'Africa Zonal Community Development Framework', creator: 'AZF dashboard' });
      for (var i = 0; i < sheets.length; i++) {
        var canvas = await window.html2canvas(sheets[i], { scale: 2.5, backgroundColor: '#ffffff', useCORS: true, logging: false, windowWidth: 1100 });
        if (i) pdf.addPage('a4', 'portrait');
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
      }
      pdf.save('AZF-' + year + '-summary.pdf');
    } finally { s.done(); }
  }

  /* Wire a download link/button.
     opts: { el, year(): number, model: AZF model, status(text, kind) } */
  window.AZF_wireSummaryDownload = function (opts) {
    var a = opts.el, busy = false;
    var label = a.querySelector('.act-sub');
    function refresh() {
      var y = opts.year();
      a.dataset.year = y;
      window.AZF_summaryPdf(opts.model, y).then(function (pdf) {
        if (a.dataset.year !== String(y)) return;
        if (pdf) { a.href = pdf; a.setAttribute('download', 'AZF-' + y + '-summary.pdf'); a.dataset.mode = 'file'; }
        else { a.href = 'summary.html?year=' + y; a.removeAttribute('download'); a.dataset.mode = 'make'; }
        if (label) label.textContent = '(PDF)';
        a.hidden = false;
      });
    }
    a.addEventListener('click', function (e) {
      if (a.dataset.mode !== 'make') return; // ready-made PDF matches the data: normal download
      e.preventDefault();
      if (busy) return;
      busy = true; a.setAttribute('aria-busy', 'true');
      var old = label ? label.textContent : '';
      if (label) label.textContent = '(preparing…)';
      opts.status && opts.status('Preparing the PDF with the latest figures…');
      makePdf(+a.dataset.year).then(function () {
        opts.status && opts.status('Downloaded the 2-page summary with the latest figures.', 'ok');
      }, function (err) {
        console.error(err);
        opts.status && opts.status('Could not make the PDF here (' + err.message + '). Opening the summary so you can print or save it as PDF.', 'err');
        window.location.href = 'summary.html?year=' + a.dataset.year + '&print=1';
      }).then(function () { busy = false; a.removeAttribute('aria-busy'); if (label) label.textContent = old; });
    });
    refresh();
    return { refresh: refresh };
  };
})();
