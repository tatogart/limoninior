"""Local-only real server smoke for seasonal theme and icon, no production data."""
import json, os, socket, subprocess, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory(prefix='limo-vice-') as data:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
    origin=f'http://127.0.0.1:{port}'
    env=dict(os.environ,DATA_DIR=data,PORT=str(port),HOST='127.0.0.1',APP_ORIGIN=origin,NODE_ENV='development')
    server=subprocess.Popen(['node','server/index.js'],cwd=ROOT,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                urllib.request.urlopen(origin+'/api/config',timeout=1);break
            except Exception:time.sleep(.1)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ['BROWSER_EXECUTABLE'],args=['--no-sandbox'])
            context=browser.new_context(base_url=origin,viewport={'width':390,'height':844})
            response=context.request.post('/api/auth/register',data={'username':'vicethemetester','name':'Vice Tester','password':'Isolated-test-only-123'},headers={'Origin':origin})
            assert response.status==200
            page=context.new_page();page.goto(origin);page.wait_for_selector('.shell-nav')
            assert page.locator('html').get_attribute('data-custom')=='vice-six'
            assert page.evaluate("()=>getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()")=='#ff88bd'
            assert page.evaluate("()=>document.documentElement.scrollWidth<=innerWidth")
            assert page.evaluate("""async()=>{const img=new Image();img.src='/icons/icon.svg?v=vice-20261130';await img.decode();return img.naturalWidth===512;}""")
            manifest=context.request.get('/manifest.webmanifest?v=vice-20261130').json()
            assert all('vice-20261130' in icon['src'] for icon in manifest['icons'])
            for icon in manifest['icons']:assert context.request.get(icon['src']).ok
            # Explicit user choice after the rollout must survive subsequent reloads.
            page.evaluate("()=>{const s=JSON.parse(localStorage.getItem('limoninior.settings'));s.themeId=null;s.themeBase=null;s.theme='light';localStorage.setItem('limoninior.settings',JSON.stringify(s));}")
            page.reload();page.wait_for_selector('.shell-nav')
            assert page.locator('html').get_attribute('data-theme')=='light'
            assert page.locator('html').get_attribute('data-custom')==''
            browser.close()
            print(json.dumps({'realServer':True,'mobileTheme':True,'versionedIcons':True,'svgDecode':True,'userOptOutPersists':True}))
    finally:
        server.terminate();server.wait(timeout=10)
