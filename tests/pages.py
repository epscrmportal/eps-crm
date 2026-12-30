"""Opens every screen for every role, on desktop and phone width, and reports any error or sideways overflow."""
import sys, re
from playwright.sync_api import sync_playwright
BASE = 'http://127.0.0.1:4174/'; REAL = 'real' in sys.argv; SHOTS = '/tmp/'
NAV = {'telecaller': 'home call leads followups meetings calls templates progress', 'field_exec': 'home meetings cards activities clients', 'orders': 'home new-order orders', 'collections': 'home outstanding receipts refunds invoices', 'accounts': 'home payroll staff receipts refunds invoices billing clients', 'admin': 'home reports incentives leads meetings clients cards activities templates orders outstanding receipts refunds billing employees vendors contracts vehicles logins audit settings'}
bad = 0
with sync_playwright() as p:
    b = p.chromium.launch()
    for w, h, tagname in [(1360, 850, 'd'), (390, 844, 'm')]:
        for role, pages in NAV.items():
            c = b.new_context(viewport={'width': w, 'height': h}, timezone_id='Asia/Kolkata', locale='en-IN'); pg = c.new_page(); errs = []
            pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None); pg.on('pageerror', lambda e: errs.append('PAGE ' + str(e)))
            if REAL:
                c.add_init_script("window.EPS_TEST_URL='http://127.0.0.1:54330';window.EPS_TEST_KEY='pub'"); pg.goto(BASE); pg.fill('#em', 'accounts@epsworldwide.in' if role == 'accounts' else role + '@demo.eps'); pg.fill('#pw', 'demo'); pg.click('form .primary')
            else:
                pg.goto(BASE + '?demo'); pg.click(f'[data-id={role}]')
            pg.wait_for_selector('#view .head', timeout=15000)
            for v in pages.split():
                pg.evaluate(f"location.hash='#/{v}'"); pg.wait_for_timeout(60)
                for _ in range(200):
                    if pg.evaluate("!!document.querySelector('#view .head')"): break
                    pg.wait_for_timeout(50)
                pg.wait_for_timeout(100)
                txt = pg.inner_text('#view'); over = pg.evaluate('document.documentElement.scrollWidth-innerWidth')
                probs = errs[:] + ([f'overflow {over}'] if over > 1 else []) + ([x for x in ['undefined', 'NaN', '[object', 'could not load'] if x in txt])
                gap = pg.evaluate("(()=>{const h=document.querySelector('#view .head'),n=[...h.parentElement.children].slice([...h.parentElement.children].indexOf(h)+1).find(x=>x.offsetHeight);return n?Math.round(n.getBoundingClientRect().top-h.getBoundingClientRect().bottom):0})()")
                if gap > 60 or gap < -5: probs.append(f'gap of {gap} under the heading')
                if probs: bad += 1; print('!!', tagname, role, v, probs[:4])
                errs.clear(); pg.screenshot(path=f'{SHOTS}{tagname}-{role}-{v}.png', full_page=tagname == 'd')
            c.close()
    b.close()
print('problems:', bad)
