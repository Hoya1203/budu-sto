"""BUDU 60초 데모 영상 녹화.
브라우저 화면을 그대로 녹화하고, 하단에 자막 바를 주입해 장면마다 문장을 바꾼다.
자막은 '다음 장면으로 넘어가기 직전'에 바꿔서, 페이지가 뜰 때 이미 문장이 맞도록 한다.
"""
import os, shutil, subprocess
from playwright.sync_api import sync_playwright

ROOT = "/workspace/work/busan-blockchain-hackathon"
REC = "/workspace/tmp/budu_rec"
OUT_DIR = ROOT + "/demo"
os.environ["LD_LIBRARY_PATH"] = "/workspace/tmp/chromelibs/ext/lib/x86_64-linux-gnu:/workspace/tmp/chromelibs/ext/usr/lib/x86_64-linux-gnu"
shutil.rmtree(REC, ignore_errors=True)
os.makedirs(REC, exist_ok=True)
os.makedirs(OUT_DIR, exist_ok=True)

CAPTION_JS = """
(txt) => {
  let el = document.getElementById('__cap');
  if (!el) {
    el = document.createElement('div');
    el.id = '__cap';
    el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:9999;' +
      'background:rgba(16,27,33,.94);color:#f4f1e9;padding:16px 28px;' +
      'font-family:Pretendard,sans-serif;font-size:19px;font-weight:600;letter-spacing:-.01em;' +
      'display:flex;align-items:center;gap:14px;transition:opacity .2s';
    el.innerHTML = '<span style="font-family:ui-monospace,monospace;font-size:10px;letter-spacing:.16em;' +
      'color:#7fc4ac;border:1px solid #7fc4ac;padding:2px 6px;border-radius:2px">BUDU</span><span id="__captx"></span>';
    document.body.appendChild(el);
  }
  el.style.opacity = txt ? '1' : '0';
  if (txt) document.getElementById('__captx').textContent = txt;
}
"""


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/workspace/.cache/chrome/chrome-linux64/chrome",
                              args=["--no-sandbox", "--hide-scrollbars", "--force-color-profile=srgb"],
                              env=dict(os.environ))
        ctx = b.new_context(viewport={"width": 1440, "height": 900},
                            record_video_dir=REC,
                            record_video_size={"width": 1440, "height": 900},
                            device_scale_factor=1)
        pg = ctx.new_page()

        def wait(ms):
            pg.wait_for_timeout(ms)

        def cap(text):
            try:
                pg.evaluate(CAPTION_JS, text)
            except Exception:
                pass

        def scroll(sel, block="center"):
            try:
                pg.evaluate(f"document.querySelector('{sel}').scrollIntoView({{block:'{block}'}})")
            except Exception:
                pass

        # 1. 타이틀 카드
        pg.goto("file://" + ROOT + "/tools/titlecard.html")
        wait(5000)

        # 2. 대시보드
        pg.goto("file://" + ROOT + "/site/index.html")
        wait(1400)
        pg.add_style_tag(content="#toast{display:none!important}")
        cap("부산항 물류기업은 대금을 90일 뒤에 받습니다")
        wait(3600)

        # 3. 3중 대조
        cap("세금계산서 · 선하증권 · 터미널 기록, 3중 대조")
        pg.click('[data-nav="issue"]')
        wait(1200)
        scroll(".checklist")
        wait(700)
        pg.click("#btn-verify")
        wait(2900)
        cap("세 곳이 모두 맞아야 발행됩니다 — 3 / 3")
        wait(2200)

        # 4. 발행
        cap("인보이스 1건 = 5,400개의 증권토큰")
        scroll("body", "start")
        wait(500)
        pg.click("#btn-mint")
        wait(2600)

        # 5. 청약 차단
        cap("KYC 없는 지갑은 체인에서 거부됩니다")
        pg.select_option("#sel-wallet", index=3)
        wait(400)
        scroll(".callout.warn")
        wait(3200)

        # 6. 정상 청약
        cap("자격을 갖춘 지갑은 25일 만기, 연 11.6%")
        pg.select_option("#sel-wallet", index=0)
        wait(500)
        scroll("#btn-subscribe")
        wait(900)
        pg.click("#btn-subscribe")
        wait(2300)

        # 7. 정산
        cap("만기엔 화주 대금으로 T+0 상환, 토큰은 소각")
        pg.click('[data-nav="settle"]')
        wait(1100)
        first = pg.query_selector("[data-settle]")
        if first:
            first.scroll_into_view_if_needed()
            first.click()
        wait(900)
        scroll(".callout")
        wait(2500)

        # 8. 컴플라이언스
        cap("전송할 때마다 훅이 자격과 한도를 다시 검사합니다")
        pg.click('[data-nav="compliance"]')
        wait(1100)
        scroll("#btn-transfer")
        wait(500)
        pg.click("#btn-transfer")
        wait(800)
        scroll(".hooklog")
        wait(3000)

        # 9. 엔드 카드
        pg.goto("file://" + ROOT + "/tools/endcard.html")
        wait(5000)

        ctx.close()
        b.close()

    webm = [f for f in os.listdir(REC) if f.endswith(".webm")][0]
    src = os.path.join(REC, webm)
    dst = os.path.join(OUT_DIR, "BUDU_데모_60초.mp4")
    subprocess.run([
        "ffmpeg", "-y", "-i", src,
        "-vf", "scale=1440:900:flags=lanczos,fade=t=in:st=0:d=0.4,format=yuv420p",
        "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-movflags", "+faststart",
        "-an", dst,
    ], check=True)
    dur = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                          "-of", "default=nw=1:nk=1", dst], capture_output=True, text=True).stdout.strip()
    size = os.path.getsize(dst)
    print(f"saved {dst} · {float(dur):.1f}s · {size/1e6:.1f}MB")


if __name__ == "__main__":
    main()
