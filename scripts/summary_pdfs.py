#!/usr/bin/env python3
"""Keep the 2-page summary PDFs in step with the live data.

  python scripts/summary_pdfs.py --check   # standard library only: has the data (or the summary page) changed?
  python scripts/summary_pdfs.py --build   # render one PDF per published year with Playwright

The check fingerprints everything the public summary shows (published data from the
database plus the summary page's own files). PDFs are rebuilt only when that changes.
Output: assets/AZF-<year>-summary.pdf and assets/summary-pdfs.json (read by the site).
Run by .github/workflows/summary-pdf.yml."""
import argparse, datetime as dt, functools, hashlib, http.server, json, os, re, socketserver, sys, threading, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MANIFEST = os.path.join(ROOT, 'assets', 'summary-pdfs.json')
PAGE_FILES = ['summary.html', 'assets/css/style.css', 'assets/css/summary.css', 'assets/js/summary.js', 'assets/js/data-loader.js',
              'assets/js/stories-content.js', 'assets/fonts/inter-Regular.woff', 'assets/fonts/gelasio.woff', 'scripts/summary_pdfs.py']
KEEPALIVE_DAYS = 30  # rebuild at least monthly so the scheduled workflow never goes idle


def config():
    src = open(os.path.join(ROOT, 'assets/js/config.js'), encoding='utf-8').read()
    url = re.search(r"supabaseUrl:\s*'([^']+)'", src).group(1)
    key = re.search(r"supabaseKey:\s*'([^']+)'", src).group(1)
    return url, key


def fetch_data():
    url, key = config()
    def get(path):
        req = urllib.request.Request(f'{url}/rest/v1/{path}', headers={'apikey': key, 'Authorization': f'Bearer {key}'})
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r)
    data = {
        'territories': get('territories?select=tty,territory,countries,sort,updated_at&order=tty.asc'),
        'indicators': get('indicators?select=*&order=key.asc'),
        'years': get('years?select=year,published,note,updated_at&order=year.asc'),
        'zone': get('zone_totals?select=key,year,value,note,updated_at&order=key.asc,year.asc&limit=20000'),
        'results': get('results?select=key,tty,year,value,note,updated_at&order=key.asc,tty.asc,year.asc&limit=50000'),
    }
    stamps = [r['updated_at'] for rows in data.values() for r in rows if r.get('updated_at')]
    updated = max(stamps, key=lambda s: dt.datetime.fromisoformat(s)) if stamps else ''
    return data, updated


def fingerprint(data):
    h = hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode())
    for f in PAGE_FILES:
        p = os.path.join(ROOT, f)
        if os.path.exists(p):
            h.update(f.encode()); h.update(open(p, 'rb').read())
    return h.hexdigest()


def summary_years(data):
    """Published years that have territory results (the years the summary can show)."""
    pub = {y['year'] for y in data['years'] if y['published']}
    return sorted({r['year'] for r in data['results'] if r['year'] in pub and (r['value'] is not None or r['note'])})


def load_manifest():
    try:
        return json.load(open(MANIFEST, encoding='utf-8'))
    except Exception:
        return {}


def set_output(name, value):
    out = os.environ.get('GITHUB_OUTPUT')
    if out:
        with open(out, 'a') as f: f.write(f'{name}={value}\n')
    print(f'{name}={value}')


def check():
    data, updated = fetch_data()
    fp, m = fingerprint(data), load_manifest()
    age = None
    if m.get('generated_at'):
        age = (dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(m['generated_at'])).days
    if m.get('hash') != fp:
        print('Data or summary page changed since the last PDF.')
        set_output('changed', 'true')
    elif age is None or age >= KEEPALIVE_DAYS:
        print(f'PDF is {age} days old: monthly refresh.')
        set_output('changed', 'true')
    else:
        print('PDFs are up to date.')
        set_output('changed', 'false')


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


def build():
    from playwright.sync_api import sync_playwright
    data, updated = fetch_data()
    fp, years = fingerprint(data), summary_years(data)
    if not years:
        sys.exit('No published year with results: nothing to build.')
    httpd = socketserver.TCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    pdfs = {}
    with sync_playwright() as p:
        b = p.chromium.launch()
        for y in years:
            pg = b.new_page(viewport={'width': 1100, 'height': 1400})
            errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.goto(f'http://127.0.0.1:{port}/summary.html?year={y}')
            pg.wait_for_selector('body[data-ready="1"]', timeout=60000)
            if pg.get_attribute('body', 'data-live') != '1':
                sys.exit('The summary page did not load live data; not publishing a PDF made from the snapshot.')
            shown = int(pg.inner_text('#p1-h').split()[-1])
            if shown != y:
                sys.exit(f'Asked for {y} but the page shows {shown}.')
            over = pg.evaluate("""[...document.querySelectorAll('.sheet')].map(s => { const r = s.getBoundingClientRect(); let m = 0;
                s.querySelectorAll('*').forEach(e => { const b = e.getBoundingClientRect().bottom; if (b > m) m = b; }); return Math.round(m - r.bottom); })""")
            if any(o > 4 for o in over):
                print(f'WARNING: {y} summary content runs past the page by {max(over)}px; the PDF may spill onto a third page.')
            if errors:
                sys.exit(f'Page errors for {y}: {errors}')
            pg.emulate_media(media='print')
            rel = f'assets/AZF-{y}-summary.pdf'
            pg.pdf(path=os.path.join(ROOT, rel), format='A4', print_background=True, prefer_css_page_size=True)
            pdfs[str(y)] = rel
            print(f'Built {rel}')
            pg.close()
        b.close()
    httpd.shutdown()
    json.dump({'hash': fp, 'data_updated': updated, 'generated_at': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'),
               'pdfs': pdfs}, open(MANIFEST, 'w', encoding='utf-8'), indent=1)
    print('Wrote assets/summary-pdfs.json')


if __name__ == '__main__':
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    g = a.add_mutually_exclusive_group(required=True)
    g.add_argument('--check', action='store_true'); g.add_argument('--build', action='store_true')
    args = a.parse_args()
    check() if args.check else build()
