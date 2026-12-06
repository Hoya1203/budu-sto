import os
from playwright.sync_api import sync_playwright

ROOT = "/workspace/work/busan-blockchain-hackathon"
os.environ["LD_LIBRARY_PATH"] = "/workspace/tmp/chromelibs/ext/lib/x86_64-linux-gnu:/workspace/tmp/chromelibs/ext/usr/lib/x86_64-linux-gnu"

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/workspace/.cache/chrome/chrome-linux64/chrome",
                          args=["--no-sandbox"], env=dict(os.environ))
    pg = b.new_page()
    pg.goto("file://" + ROOT + "/docs/proposal.html")
    pg.wait_for_timeout(1200)
    pg.pdf(path=ROOT + "/docs/BUDU_기획서.pdf", format="A4", print_background=True,
           margin={"top": "14mm", "bottom": "13mm", "left": "15mm", "right": "15mm"})
    # 페이지별 스크린샷 (검수용)
    pg.emulate_media(media="print")
    n = pg.evaluate("() => document.querySelectorAll('.page').length")
    print("sections:", n)
    b.close()
print("done")
