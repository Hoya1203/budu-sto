import os, sys, json
from playwright.sync_api import sync_playwright

ROOT = "/workspace/work/busan-blockchain-hackathon"
URL = "file://" + ROOT + "/site/index.html"
OUT = ROOT + "/screenshots"
os.makedirs(OUT, exist_ok=True)
os.environ["LD_LIBRARY_PATH"] = "/workspace/tmp/chromelibs/ext/lib/x86_64-linux-gnu:/workspace/tmp/chromelibs/ext/usr/lib/x86_64-linux-gnu"
env = dict(os.environ)

def run():
    logs = []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/workspace/.cache/chrome/chrome-linux64/chrome",
                              args=["--no-sandbox", "--force-device-scale-factor=2"], env=env)
        ctx = b.new_context(viewport={"width": 1280, "height": 900}, device_scale_factor=2)
        pg = ctx.new_page()
        pg.on("console", lambda m: logs.append((m.type, m.text)))
        pg.on("pageerror", lambda e: logs.append(("pageerror", str(e))))
        pg.goto(URL)
        pg.wait_for_timeout(900)

        def shot(name, full=False):
            pg.screenshot(path=f"{OUT}/{name}.png", full_page=full)

        shot("01-dashboard-1280", True)

        # 발행 화면
        pg.click('[data-nav="issue"]')
        pg.wait_for_timeout(400)
        shot("02-issue-before", True)
        pg.click("#btn-verify")
        pg.wait_for_timeout(2900)
        shot("03-issue-verified", True)
        pg.click("#btn-mint")
        pg.wait_for_timeout(1500)
        shot("04-invest-after-mint", True)

        # 청약
        pg.wait_for_timeout(300)
        pg.click("#btn-subscribe")
        pg.wait_for_timeout(900)
        shot("05-invest-subscribed", True)

        # 정산
        pg.click('[data-nav="settle"]')
        pg.wait_for_timeout(500)
        shot("06-settle", True)

        # 컴플라이언스 - 차단
        pg.click('[data-nav="compliance"]')
        pg.wait_for_timeout(400)
        pg.select_option("#c-to", index=3)
        pg.wait_for_timeout(200)
        pg.click("#btn-transfer")
        pg.wait_for_timeout(500)
        shot("07-compliance-blocked", True)

        # 승인 케이스
        pg.select_option("#c-to", index=1)
        pg.wait_for_timeout(200)
        pg.click("#btn-transfer")
        pg.wait_for_timeout(400)
        shot("08-compliance-pass", True)

        shot("09-arch", True) if False else None
        pg.click('[data-nav="arch"]')
        pg.wait_for_timeout(400)
        shot("09-arch", True)

        # 모바일
        m = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True)
        mp = m.new_page()
        mp.on("pageerror", lambda e: logs.append(("pageerror-mobile", str(e))))
        mp.goto(URL)
        mp.wait_for_timeout(700)
        mp.screenshot(path=f"{OUT}/10-mobile-dashboard.png", full_page=True)
        mp.click('[data-nav="issue"]')
        mp.wait_for_timeout(300)
        mp.screenshot(path=f"{OUT}/11-mobile-issue.png", full_page=True)

        # 오버플로 체크
        overflow = pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        b.close()
    print(json.dumps({"logs": logs, "overflow_1280": overflow}, ensure_ascii=False, indent=1))

run()
