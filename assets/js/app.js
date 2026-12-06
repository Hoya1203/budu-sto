/* BUDU — 앱 로직
   단일 파일·무빌드·오프라인 동작(file://)을 목표로 ES module 없이 작성했습니다.
   온체인 부분은 브라우저 시뮬레이션이며 실제 트랜잭션을 보내지 않습니다. */

(function () {
  "use strict";

  const D = window.BUDU_DATA;
  const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const DAY = 86400000;

  /* ---------------- utils ---------------- */
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const won = (n) => Math.round(n).toLocaleString("ko-KR") + "원";
  const num = (s) => Number(String(s).replace(/[^0-9]/g, "")) || 0;
  const inputWon = (n) => Math.round(n).toLocaleString("ko-KR");
  const compact = (n) => {
    n = Math.round(n);
    if (Math.abs(n) >= 100000000) return (n / 100000000).toFixed(n % 100000000 === 0 ? 0 : 2) + "억";
    if (Math.abs(n) >= 10000) return Math.round(n / 10000).toLocaleString("ko-KR") + "만";
    return n.toLocaleString("ko-KR");
  };
  const pct = (x, d) => (x * 100).toFixed(d === undefined ? 1 : d) + "%";
  const daysBetween = (a, b) => Math.max(0, Math.round((new Date(b + "T00:00:00+09:00") - new Date(a + "T00:00:00+09:00")) / DAY));
  const pad2 = (n) => String(n).padStart(2, "0");
  const nowTime = () => { const d = new Date(); return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; };

  async function sha256Hex(str) {
    if (window.crypto && crypto.subtle) {
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(16).padStart(8, "0").repeat(8);
  }

  function toBase58(bytes) {
    let n = 0n;
    for (const b of bytes) n = (n << 8n) | BigInt(b);
    let out = "";
    while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
    for (const b of bytes) { if (b === 0) out = "1" + out; else break; }
    return out || "1";
  }
  function randomKey() {
    const b = new Uint8Array(32);
    (window.crypto || {}).getRandomValues ? crypto.getRandomValues(b) : b.forEach((_, i) => (b[i] = (i * 37 + 11) % 256));
    return toBase58(b);
  }
  const short = (s, n) => (s.length > (n || 8) ? s.slice(0, n || 8) + "…" : s);

  /* ---------------- state ---------------- */
  const state = {
    view: "dashboard",
    invoices: JSON.parse(JSON.stringify(D.invoices)),
    investors: JSON.parse(JSON.stringify(D.investors)),
    ledger: [],
    seq: 0,
    slot: 318442910,
    issue: { invoiceId: null, running: false, verified: false },
    invest: { invoiceId: null, wallet: D.investors[0].id, amountWon: 3000000 },
    settle: {},
    compliance: { from: D.investors[0].id, to: D.investors[3].id, amountWon: 2000000, log: null, verdict: null },
    demo: 0
  };

  // 보유 내역을 {face, cost} 구조로 정규화 (시드 데이터는 액면만 있음)
  state.invoices.forEach((inv) => {
    const d = daysBetween(D.ASOF, inv.dueAt);
    const next = {};
    Object.entries(inv.holders || {}).forEach(([w, v]) => {
      const face = typeof v === "number" ? v : v.face;
      next[w] = { face, cost: typeof v === "number" ? Math.round(face * (1 - inv.rate * d / 365)) : v.cost };
    });
    inv.holders = next;
  });

  const openInvoice = (id) => state.invoices.find((i) => i.id === id);
  const walletOf = (id) => state.investors.find((i) => i.id === id);
  const priceOf = (inv, face) => Math.round(face * (1 - inv.rate * daysBetween(D.ASOF, inv.dueAt) / 365));
  const annualYield = (inv) => (inv.face ? (1 / (1 - inv.rate * daysBetween(D.ASOF, inv.dueAt) / 365) - 1) * 365 / Math.max(1, daysBetween(D.ASOF, inv.dueAt)) : 0);
  const soldPct = (inv) => Math.min(1, inv.sold / inv.face);
  const faceToTokens = (face) => Math.round(face / 10000);

  /* ---------------- ledger ---------------- */
  async function record(kind, label, detail, opts) {
    state.seq += 1;
    state.slot += Math.floor(Math.random() * 900) + 120;
    const prev = state.ledger.length ? state.ledger[state.ledger.length - 1].sig : "11111111111111111111111111111111";
    const t = nowTime();
    const payload = `${state.seq}|${kind}|${label}|${detail}|${t}|${prev}`;
    const hex = await sha256Hex(payload);
    const bytes = new Uint8Array(hex.match(/.{2}/g).map((h) => parseInt(h, 16)));
    const sig = toBase58(bytes);
    state.ledger.push({ seq: state.seq, kind, label, detail, t, prev, sig, slot: state.slot, bad: !!(opts && opts.bad) });
    if (state.view === "dashboard") renderDashboard();
    return sig;
  }

  function ledgerHtml(limit) {
    const items = state.ledger.slice(-Math.min(limit || 8, state.ledger.length)).reverse();
    if (!items.length) return '<p class="empty">아직 온체인 기록이 없습니다. <b>발행</b>에서 첫 인보이스를 올려 보세요.</p>';
    return `<div class="feed">${items.map((e) => `
      <div class="feed-item">
        <time>${esc(e.t)}</time>
        <div class="f-main">
          <span class="f-tag ${e.bad ? "bad" : ""}">${esc(e.kind)}</span>
          <span>${esc(e.label)} <span class="muted">· ${esc(e.detail)}</span></span>
          <span class="f-sig">slot ${e.slot} · ${esc(e.sig)}</span>
        </div>
      </div>`).join("")}</div>`;
  }

  /* ---------------- KPIs ---------------- */
  function kpis() {
    const active = state.invoices.filter((i) => i.status === "open" || i.status === "funded");
    const outstanding = active.reduce((s, i) => s + i.sold, 0);
    const settled = state.invoices.filter((i) => i.status === "settled").reduce((s, i) => s + i.face, 0);
    const wsum = active.reduce((s, i) => s + i.rate * i.face, 0);
    const wface = active.reduce((s, i) => s + i.face, 0) || 1;
    const avgDays = active.length ? Math.round(active.reduce((s, i) => s + daysBetween(D.ASOF, i.dueAt), 0) / active.length) : 0;
    return { outstanding, settled, avgRate: wsum / wface, avgDays, activeCount: active.length };
  }

  /* ================= DASHBOARD ================= */
  function renderDashboard() {
    const k = kpis();
    const rows = state.invoices
      .slice()
      .sort((a, b) => (a.status === "draft" ? -1 : 0) - (b.status === "draft" ? -1 : 0) || (a.dueAt < b.dueAt ? -1 : 1))
      .map((inv) => {
        const issuer = D.issuers[inv.issuerKey];
        const days = daysBetween(D.ASOF, inv.dueAt);
        const label = { draft: "검증 대기", open: "청약 중", funded: "청약 완료", settled: "상환 완료", verified: "검증 완료" }[inv.status];
        const action =
          inv.status === "draft" ? `<button class="btn sm ghost" data-go="issue" data-invoice="${inv.id}">검증 시작</button>` :
          inv.status === "verified" ? `<button class="btn sm ghost" data-go="issue" data-invoice="${inv.id}">발행하기</button>` :
          inv.status === "open" ? `<button class="btn sm ghost" data-go="invest" data-invoice="${inv.id}">청약</button>` :
          inv.status === "funded" ? `<button class="btn sm ghost" data-go="settle" data-invoice="${inv.id}">정산</button>` : `<span class="muted small">완료</span>`;
        return `<tr>
          <td class="co">${esc(issuer.name)}<small>${esc(issuer.kind)} · ${esc(inv.payer)}</small></td>
          <td class="num">${esc(inv.id)}</td>
          <td class="num r">${(inv.face / 10000).toLocaleString("ko-KR")}만</td>
          <td class="num r">${inv.rate ? pct(inv.rate) : "—"}</td>
          <td class="num r">${inv.status === "settled" ? "—" : days + "일"}</td>
          <td><span class="stamp ${inv.status}">${label}</span></td>
          <td class="r">${action}</td>
        </tr>`;
      }).join("");

    $("#view-dashboard").innerHTML = `
      <div class="hero">
        <div class="hero-grid">
          <div>
            <p class="eyebrow">Busan Blockchain Hackathon 2026 · Track 01 Busan RWA</p>
            <h1>부두에 묶인 돈을,<br><em>3일</em> 안에.</h1>
            <p class="lede">부산항 배후단지 물류기업은 화주 대금을 60~90일 뒤에 받습니다. BUDU는 그 외상 인보이스를
              전자세금계산서·선하증권·터미널 반출입 기록 <b>3중 대조</b>로 검증해, Token-2022 증권토큰으로 쪼개
              투자자에게 넘기고, 만기에는 화주 대금으로 자동 상환합니다.</p>
            <div class="row-between" style="margin-top:22px; justify-content:flex-start; gap:10px">
              <button class="btn sea" id="start-demo">3분 시연 시작</button>
              <button class="btn ghost" data-go="issue">발행 흐름 보기 →</button>
            </div>
          </div>
          <aside class="hero-side">
            <dl>
              <div class="hero-fact"><dt>시나리오 기준일</dt><dd>${D.ASOF}</dd></div>
              <div class="hero-fact"><dt>유동화 대상</dt><dd>3개사 · ${state.invoices.length}건</dd></div>
              <div class="hero-fact"><dt>평균 잔여 만기</dt><dd>${k.avgDays}일</dd></div>
              <div class="hero-fact"><dt>정산 통화</dt><dd>USDC (에스크로)</dd></div>
              <div class="hero-fact"><dt>네트워크</dt><dd>Solana · Token-2022</dd></div>
            </dl>
            <p class="small muted" style="margin-top:12px">기업명·금액·지갑은 시나리오용 가상 데이터입니다.</p>
          </aside>
        </div>
      </div>

      <div class="kpis">
        <div class="kpi"><div class="k-label">유동화 잔액</div><div class="k-value">${compact(k.outstanding)}<small>원</small></div><div class="k-note">청약된 액면 기준 · ${k.activeCount}건</div></div>
        <div class="kpi"><div class="k-label">상환 완료 누계</div><div class="k-value">${compact(k.settled)}<small>원</small></div><div class="k-note">원리금 전액 지급</div></div>
        <div class="kpi"><div class="k-label">평균 할인율</div><div class="k-value">${pct(k.avgRate)}<small>/년</small></div><div class="k-note">액면가중 · 투자자 수익률 기준</div></div>
        <div class="kpi"><div class="k-label">온체인 기록</div><div class="k-value">${state.ledger.length}<small>tx</small></div><div class="k-note">이 브라우저 세션 누적</div></div>
      </div>

      <div class="cols">
        <div>
          <div class="panel">
            <div class="panel-head">
              <h3>인보이스 장부</h3>
              <span class="hint">만기 임박 순 · 액면 단위 만 원</span>
            </div>
            <div class="tbl-wrap">
              <table class="tbl">
                <thead><tr><th>발행 물류기업 / 화주</th><th>인보이스</th><th class="r">액면</th><th class="r">할인율</th><th class="r">만기</th><th>상태</th><th></th></tr></thead>
                <tbody>${rows}</tbody>
              </table>
            </div>
          </div>

          <div class="panel" style="margin-top:34px">
            <div class="panel-head"><h3>돈이 새는 지점</h3><span class="hint">부산항 배후단지 중소 물류기업 기준</span></div>
            <div class="flow">
              <div><span class="step-n">01 / 결제</span><h4>운송 완료, 대금은 90일 뒤</h4><p>화주 대기업의 결제 주기 60~90일. 물류기업은 유류·인건비·터미널 비용을 먼저 냅니다.</p></div>
              <div><span class="step-n">02 / 조달</span><h4>은행은 담보를 봅니다</h4><p>매출채권은 담보로 잡기 어려워 한도가 막히고, 사채로 가면 연 20%를 넘습니다.</p></div>
              <div><span class="step-n">03 / 결과</span><h4>성수기 물량을 놓칩니다</h4><p>운전자본이 묶이면 다음 선복을 못 잡습니다. 매출 기회가 함께 사라집니다.</p></div>
              <div><span class="step-n">04 / BUDU</span><h4>검증된 채권을 쪼개 판다</h4><p>3중 대조로 위험을 낮추고, 만기 20~40일짜리 짧은 상품으로 투자자와 연결합니다.</p></div>
            </div>
          </div>
        </div>

        <div>
          <div class="panel">
            <div class="panel-head"><h3>온체인 원장</h3><span class="hint">최신순</span></div>
            <div id="ledger-feed">${ledgerHtml(9)}</div>
          </div>
          <div class="panel" style="margin-top:30px">
            <div class="panel-head"><h3>이번 세션</h3></div>
            <p class="small muted">발행·청약·정산을 실행할 때마다 위 원장에 해시가 연결됩니다.
              새로고침하면 시나리오 초기 상태로 돌아갑니다.</p>
            <div class="tag-list" style="margin-top:12px">
              <span class="tag">Token-2022</span><span class="tag">TransferHook</span><span class="tag">USDC 에스크로</span><span class="tag">PDA</span>
            </div>
          </div>
        </div>
      </div>`;
  }

  /* ================= ISSUE ================= */
  function renderIssue() {
    const drafts = state.invoices.filter((i) => i.status === "draft" || i.status === "verified");
    const keep = openInvoice(state.issue.invoiceId);
    if (!drafts.length && !(keep && keep.status === "open")) {
      $("#view-issue").innerHTML = `<div class="section-head"><div><p class="eyebrow">발행</p><h2 id="h-issue">3중 대조 검증</h2></div></div>
        <div class="callout">이번 세션에서 발행 대기 중인 초안이 없습니다. 이미 모든 인보이스가 발행되었습니다.
        <button class="btn sm ghost" data-go="dashboard" style="margin-left:8px">대시보드로</button></div>`;
      return;
    }
    const inv = (keep && (keep.status === "draft" || keep.status === "verified" || keep.status === "open")) ? keep : drafts[0];
    state.issue.invoiceId = inv.id;
    const issuer = D.issuers[inv.issuerKey];
    const done = inv.checks.tax && inv.checks.bl && inv.checks.terminal;
    const issued = !!inv.minted;

    const row = (key, title, sub, val) => {
      const ok = inv.checks[key];
      return `<div class="check-row ${ok ? "done" : ""} ${state.issue.running && !ok ? "run" : ""}" data-check="${key}">
        <div class="check-icon">${ok ? "✓" : "·"}</div>
        <div><div class="c-title">${title}</div><div class="c-sub">${sub}</div></div>
        <div class="c-val">${ok ? val : "대기"}</div>
      </div>`;
    };

    $("#view-issue").innerHTML = `
      <div class="section-head">
        <div>
          <p class="eyebrow">발행 · 3중 대조</p>
          <h2 id="h-issue">같은 사실을 세 곳에서 확인한다</h2>
          <p class="lead muted small" style="margin-top:8px">위조 인보이스가 가장 큰 위험입니다. BUDU는 금액이 아니라 <b>거래가 실제로 존재했다는 증거</b>를 봅니다.</p>
        </div>
        <div class="netstamp">${esc(inv.id)}</div>
      </div>

      <div class="cols">
        <div>
          <div class="panel">
            <div class="panel-head">
              <h3>${esc(issuer.name)} · ${esc(inv.payer)}</h3>
              <span class="hint">${esc(issuer.zone)}</span>
            </div>
            <div class="receipt" style="margin-bottom:18px">
              <h4>인보이스 원본</h4>
              <div class="rline"><span>액면금액</span><b>${won(inv.face)}</b></div>
              <div class="rline"><span>발행일 / 만기일</span><b>${inv.issuedAt} → ${inv.dueAt}</b></div>
              <div class="rline"><span>운송 구간</span><b>${esc(inv.route)}</b></div>
              <div class="rline"><span>컨테이너 / B/L</span><b>${inv.containers ? inv.containers + "기" : "해상운송"} · ${esc(inv.bl)}</b></div>
              <div class="rline"><span>적요</span><b style="font-family:var(--sans);font-weight:500">${esc(inv.note)}</b></div>
            </div>

            <div class="checklist">
              ${row("tax", "전자세금계산서", "국세청 승인번호 · 공급가액 일치", "일치")}
              ${row("bl", "선하증권 / 운송 증빙", "B/L 번호·선적일·컨테이너 수량 대조", "일치")}
              ${row("terminal", "터미널 반출입 기록", "부산항 터미널 게이트 인·아웃 시각", "일치")}
            </div>

            <div class="row-between" style="margin-top:18px">
              <button class="btn" id="btn-verify" ${done || issued ? "disabled" : ""}>${done ? "검증 완료" : "3중 대조 검증 실행"}</button>
              <span class="small muted">${done ? "세 출처가 모두 일치합니다." : "세 출처 중 하나라도 어긋나면 발행이 막힙니다."}</span>
            </div>
          </div>

          <div class="panel" style="margin-top:32px">
            <div class="panel-head"><h3>검증이 끝나면 온체인에 남는 것</h3></div>
            <div class="tbl-wrap">
              <table class="tbl">
                <thead><tr><th>계정</th><th>시드</th><th>저장 내용</th></tr></thead>
                <tbody>
                  <tr><td class="co">InvoiceReceipt</td><td class="num">["invoice", hash]</td><td class="small">인보이스 원본 해시 · 3중 대조 결과 · 신용 점수</td></tr>
                  <tr><td class="co">Mint (Token-2022)</td><td class="num">—</td><td class="small">증권 토큰 · 익스텐션 4종 · 총 공급 ${faceToTokens(inv.face).toLocaleString("ko-KR")}개</td></tr>
                  <tr><td class="co">EscrowVault</td><td class="num">["escrow", hash]</td><td class="small">만기 화주 대금이 들어올 프로그램 소유 계정</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div>
          <div class="panel">
            <div class="panel-head"><h3>발행 조건</h3><span class="hint">${done ? "검증 반영" : "검증 전 추정"}</span></div>
            <div class="receipt">
              <h4>Token-2022 증권토큰</h4>
              <div class="rline"><span>액면가</span><b>${won(inv.face)}</b></div>
              <div class="rline"><span>토큰 단위</span><b>1 토큰 = 10,000원 액면</b></div>
              <div class="rline"><span>총 공급</span><b>${faceToTokens(inv.face).toLocaleString("ko-KR")} 토큰</b></div>
              <div class="rline"><span>할인율(연)</span><b>${pct(inv.rate)}</b></div>
              <div class="rline"><span>잔여 만기</span><b>${daysBetween(D.ASOF, inv.dueAt)}일</b></div>
              <div class="rline total"><span>투자자 매입가</span><b>${won(priceOf(inv, inv.face))}</b></div>
            </div>
            <div class="receipt" style="margin-top:14px">
              <h4>신용 점수 (0~1000)</h4>
              <div class="rline"><span>화주 결제 이력</span><b>${done ? "742" : "—"}</b></div>
              <div class="rline"><span>3중 대조 일치율</span><b>${done ? "3 / 3" : "0 / 3"}</b></div>
              <div class="rline"><span>동일 화주 연체</span><b>${done ? "0건 / 42개월" : "—"}</b></div>
            </div>
            <button class="btn sea wide" id="btn-mint" style="margin-top:16px" ${done && !issued ? "" : "disabled"}>
              ${issued ? "발행 완료" : done ? "온체인 발행 실행" : "검증을 먼저 실행하세요"}
            </button>
            ${issued ? `<p class="small" style="margin-top:10px">민트 주소 <span class="mono">${esc(state.issue.mint || "—")}</span></p>` : ""}
          </div>

          <div class="callout" style="margin-top:24px">
            <b>왜 원본을 올리지 않는가.</b> 인보이스 원문·거래처 정보는 오프체인에 두고, 온체인에는 해시와 검증 결과만 남깁니다.
            개인정보·영업비밀을 체인에 올리지 않으면서 위변조는 막는 구조입니다.
          </div>
        </div>
      </div>`;
  }

  async function runChecks() {
    const inv = openInvoice(state.issue.invoiceId);
    if (!inv || state.issue.running) return;
    state.issue.running = true;
    renderIssue();
    for (const key of ["tax", "bl", "terminal"]) {
      await new Promise((r) => setTimeout(r, 780));
      inv.checks[key] = true;
      renderIssue();
    }
    state.issue.running = false;
    inv.status = "verified";
    inv.score = 742;
    renderIssue();
    toast("3중 대조 완료 — 세 출처가 모두 일치합니다. 이제 발행할 수 있습니다.");
  }

  async function mintToken() {
    const inv = openInvoice(state.issue.invoiceId);
    if (!inv || inv.minted) return;
    const mint = randomKey();
    inv.status = "open";
    inv.minted = true;
    state.issue.mint = mint;
    inv.mint = mint;
    inv.tokens = faceToTokens(inv.face);
    renderIssue();
    await record("MINT", "Token-2022 증권토큰 발행", `${inv.id} · ${inv.tokens.toLocaleString("ko-KR")} 토큰 · ${short(mint, 10)}`);
    toast(`발행 완료 · 민트 ${short(mint, 12)}`);
    setTimeout(() => go("invest", { invoice: inv.id }), 900);
  }

  /* ================= INVEST ================= */
  function hookCheck(inv, wallet, face) {
    const p = D.POLICY;
    const reasons = [];
    if (!wallet) return { ok: false, reasons: ["지갑을 선택하세요"] };
    if (p.kycRequired && !wallet.kyc) reasons.push("KYC 미완료 — DefaultAccountState가 동결 상태입니다");
    if (inv.status === "settled") reasons.push("이미 상환된 인보이스입니다");
    if (face <= 0) reasons.push("청약 금액이 0입니다");
    if (inv.sold + face > inv.face) reasons.push(`잔여 물량 초과 — 잔여 ${won(inv.face - inv.sold)}`);
    if (wallet.grade === "일반" && wallet.limit != null && wallet.ytd + face > wallet.limit)
      reasons.push(`일반투자자 연간 한도 초과 — 잔여 한도 ${won(Math.max(0, wallet.limit - wallet.ytd))}`);
    const held = (inv.holders[wallet.id] || { face: 0 }).face;
    if ((held + face) / inv.face > p.maxSingleInvestorPct / 100)
      reasons.push(`단일 투자자 보유 한도(${p.maxSingleInvestorPct}%) 초과`);
    return { ok: reasons.length === 0, reasons };
  }

  function renderInvest() {
    const open = state.invoices.filter((i) => i.status === "open" && i.sold < i.face);
    if (!open.length) {
      $("#view-invest").innerHTML = `<div class="section-head"><div><p class="eyebrow">투자</p><h2 id="h-invest">청약</h2></div></div>
        <div class="callout">지금 청약 가능한 물량이 없습니다. <button class="btn sm ghost" data-go="issue" style="margin-left:8px">발행 화면으로</button></div>`;
      return;
    }
    const inv = open.find((i) => i.id === state.invest.invoiceId) || open[0];
    state.invest.invoiceId = inv.id;
    const w = walletOf(state.invest.wallet) || state.investors[0];
    state.invest.wallet = w.id;
    const amount = Math.max(0, Math.round(state.invest.amountWon));
    const price = priceOf(inv, amount);
    const check = hookCheck(inv, w, amount);

    const walletOptions = state.investors.map((i) =>
      `<option value="${i.id}" ${i.id === w.id ? "selected" : ""}>${i.name} · ${i.grade} · ${i.kyc ? "KYC ✓" : "KYC 미완료"} · ${i.handle}</option>`).join("");

    $("#view-invest").innerHTML = `
      <div class="section-head">
        <div><p class="eyebrow">투자 · 청약</p><h2 id="h-invest">만기 ${daysBetween(D.ASOF, inv.dueAt)}일, 연 ${pct(annualYield(inv), 1)}짜리 짧은 채권</h2>
        <p class="lead muted small" style="margin-top:8px">청약 트랜잭션은 TransferHook을 통과해야 성립합니다. 자격이 없으면 <b>체인에서</b> 거부됩니다.</p></div>
        <div class="netstamp">${esc(inv.id)}</div>
      </div>

      <div class="cols">
        <div>
          <div class="panel">
            <div class="panel-head"><h3>청약 조건 입력</h3><span class="hint">1 토큰 = 10,000원 액면</span></div>
            <label class="field">
              <span class="lab">인보이스 <b>${esc(inv.id)}</b></span>
              <select class="inp" id="sel-invoice">
                ${open.map((i) => `<option value="${i.id}" ${i.id === inv.id ? "selected" : ""}>${i.id} · ${D.issuers[i.issuerKey].name} · 잔여 ${won(i.face - i.sold)}</option>`).join("")}
              </select>
            </label>
            <label class="field">
              <span class="lab">투자 지갑 <b>${esc(w.handle)}</b></span>
              <select class="inp" id="sel-wallet">${walletOptions}</select>
            </label>
            <div class="field">
              <span class="lab">청약 금액 (액면) <b>${won(amount)}</b></span>
              <div class="range-row">
                <input type="range" id="rng-amount" min="100000" max="${Math.max(100000, inv.face - inv.sold)}" step="100000" value="${amount}">
                <input class="inp" id="inp-amount" style="width:140px" type="text" inputmode="numeric" value="${inputWon(amount)}" aria-label="청약 금액">
              </div>
            </div>
            <div class="receipt">
              <h4>정산서</h4>
              <div class="rline"><span>청약 액면</span><b>${won(amount)}</b></div>
              <div class="rline"><span>매입가 (할인 반영)</span><b>${won(price)}</b></div>
              <div class="rline"><span>만기 수령액</span><b>${won(amount)}</b></div>
              <div class="rline"><span>예상 수익</span><b>${won(amount - price)}</b></div>
              <div class="rline total"><span>연환산 수익률</span><b>${pct(annualYield(inv), 1)}</b></div>
            </div>
            <p class="small muted" style="margin-top:8px">할인율은 액면 기준, 수익률은 매입가 기준입니다.</p>
            ${check.ok
              ? `<button class="btn sea wide" id="btn-subscribe" style="margin-top:16px">청약 실행 · ${won(price)}</button>`
              : `<div class="callout warn" style="margin-top:16px"><b>TransferHook 거부 예상</b><br>${check.reasons.map(esc).join("<br>")}</div>
                 <button class="btn wide" style="margin-top:10px" disabled>청약할 수 없습니다</button>`}
          </div>
        </div>

        <div>
          <div class="panel"><div class="panel-head"><h3>청약 현황</h3><span class="hint">${pct(soldPct(inv))}</span></div>
            <div style="height:10px;border:1px solid var(--rule);background:var(--card);position:relative">
              <div style="position:absolute;inset:0;width:${(soldPct(inv) * 100).toFixed(1)}%;background:var(--sea)"></div>
            </div>
            <div class="rline" style="display:flex;justify-content:space-between;font-size:12px;margin-top:8px"><span class="muted">${won(inv.sold)} 청약</span><span class="mono">${won(inv.face - inv.sold)} 잔여</span></div>
            <table class="tbl" style="margin-top:14px">
              <thead><tr><th>투자자</th><th class="r">보유 액면</th><th class="r">비중</th></tr></thead>
              <tbody>
                ${Object.entries(inv.holders).filter(([, v]) => v.face > 0).map(([id, v]) => {
                  const wi = walletOf(id);
                  return `<tr><td class="co">${esc(wi ? wi.name : short(id, 6))}<small>${esc(wi ? wi.handle : id)}</small></td>
                    <td class="num r">${won(v.face)}</td><td class="num r">${pct(v.face / inv.face)}</td></tr>`;
                }).join("") || '<tr><td colspan="3" class="muted small">아직 청약이 없습니다</td></tr>'}
              </tbody>
            </table>
          </div>

          <div class="panel" style="margin-top:30px"><div class="panel-head"><h3>투자자 지갑</h3></div>
            <table class="tbl">
              <thead><tr><th>지갑</th><th>자격</th><th class="r">연 누계</th></tr></thead>
              <tbody>${state.investors.map((i) => `<tr>
                <td class="co">${esc(i.name)}<small>${esc(i.handle)}</small></td>
                <td><span class="stamp ${i.kyc ? "ok" : "blocked"}">${i.kyc ? i.grade : "KYC 미완료"}</span></td>
                <td class="num r">${i.limit ? compact(i.ytd) + " / " + compact(i.limit) : compact(i.ytd) + " (전문)"}</td>
              </tr>`).join("")}</tbody>
            </table>
          </div>

          <div class="panel" style="margin-top:30px"><div class="panel-head"><h3>이 채권의 위험</h3></div>
            <div class="receipt">
              <div class="rline"><span>화주 신용</span><b>${esc(inv.payerGrade)} · 42개월 무연체</b></div>
              <div class="rline"><span>담보</span><b>매출채권 질권 + B/L</b></div>
              <div class="rline"><span>상환 재원</span><b>화주 직접 입금 (에스크로)</b></div>
              <div class="rline"><span>만기 전 매도</span><b>가능 (훅 통과 시)</b></div>
              <div class="rline"><span>원금 손실</span><b>화주 부도 시 발생</b></div>
            </div>
            <p class="small muted" style="margin-top:10px">투자설명서·위험고지가 붙는 실제 상품에서는 신용등급과 담보 순위가 공시됩니다.</p>
          </div>
        </div>
      </div>`;
  }

  async function subscribe() {
    const inv = openInvoice(state.invest.invoiceId);
    const w = walletOf(state.invest.wallet);
    const amount = Math.round(state.invest.amountWon);
    const check = hookCheck(inv, w, amount);
    if (!check.ok) { toast(check.reasons[0], true); return; }
    const price = priceOf(inv, amount);
    inv.sold += amount;
    inv.holders[w.id] = inv.holders[w.id] || { face: 0, cost: 0 };
    inv.holders[w.id].face += amount;
    inv.holders[w.id].cost += price;
    w.ytd += amount;
    if (inv.sold >= inv.face) inv.status = "funded";
    await record("SUBSCRIBE", "청약 체결", `${w.name} · ${inv.id} · ${won(amount)} 액면`);
    renderInvest();
    toast(`청약 완료 · ${won(price)} USDC 결제 · ${faceToTokens(amount).toLocaleString("ko-KR")} 토큰`);
    if (inv.status === "funded") setTimeout(() => go("settle", { invoice: inv.id }), 800);
  }

  /* ================= SETTLE ================= */
  function renderSettle() {
    const targets = state.invoices.filter((i) => i.status === "funded" || i.status === "open");
    const rows = targets.map((inv) => {
      const days = daysBetween(D.ASOF, inv.dueAt);
      const due = days <= 0;
      return `<tr>
        <td class="co">${esc(D.issuers[inv.issuerKey].name)}<small>${esc(inv.payer)} · ${esc(inv.id)}</small></td>
        <td class="num r">${won(inv.face)}</td>
        <td class="num r">${inv.dueAt}</td>
        <td><span class="stamp ${due ? "blocked" : "funded"}">${due ? "만기 도래" : days + "일"}</span></td>
        <td class="r">${inv.holders && Object.keys(inv.holders).length
          ? `<button class="btn sm ${due ? "sea" : "ghost"}" data-settle="${inv.id}">${due ? "정산 실행" : "조기 정산"}</button>`
          : `<span class="muted small">청약자 없음</span>`}</td>
      </tr>`;
    }).join("");

    const focus = openInvoice(state.settle.focus) || targets.find((i) => daysBetween(D.ASOF, i.dueAt) <= 0) || targets[0];
    const report = focus ? settleReportHtml(focus) : "";

    $("#view-settle").innerHTML = `
      <div class="section-head">
        <div><p class="eyebrow">만기 · 정산</p><h2 id="h-settle">화주 대금이 들어오면, 그날 바로 나눠준다</h2>
        <p class="lead muted small" style="margin-top:8px">정산 실행은 에스크로 계정의 입금을 확인하고, 투자자별 원리금을 계산해 토큰을 소각하는 한 트랜잭션 묶음입니다.</p></div>
      </div>

      <div class="cols">
        <div>
          <div class="panel">
            <div class="panel-head"><h3>정산 대기</h3><span class="hint">만기 도래 우선</span></div>
            <div class="tbl-wrap"><table class="tbl">
              <thead><tr><th>채무자 / 인보이스</th><th class="r">액면</th><th class="r">만기일</th><th></th><th></th></tr></thead>
              <tbody>${rows || '<tr><td colspan="5" class="muted small">정산할 인보이스가 없습니다</td></tr>'}</tbody>
            </table></div>
          </div>
          <div class="panel" style="margin-top:32px">
            <div class="panel-head"><h3>정산이 남기는 기록</h3></div>
            <div class="tbl-wrap"><table class="tbl">
              <thead><tr><th>단계</th><th>온체인 동작</th></tr></thead>
              <tbody>
                <tr><td class="co">1. 입금 확인</td><td class="small">EscrowVault 잔액 ≥ 액면 + 수수료 → <span class="mono">settle()</span></td></tr>
                <tr><td class="co">2. 원리금 계산</td><td class="small">투자자별 보유 토큰 × 액면 단가 → USDC 전송</td></tr>
                <tr><td class="co">3. 토큰 소각</td><td class="small">PermanentDelegate 권한으로 전량 burn, InvoiceReceipt 상태 = Settled</td></tr>
                <tr><td class="co">4. 신용 반영</td><td class="small">발행사·화주 이력에 정상 상환 1건 추가 → 다음 발행 할인율 하락</td></tr>
              </tbody>
            </table></div>
          </div>
        </div>
        <div>
          ${report}
        </div>
      </div>`;
  }

  function settleReportHtml(inv) {
    const entries = Object.entries(inv.holders || {}).filter(([, v]) => v.face > 0);
    if (!entries.length) return `<div class="panel"><div class="panel-head"><h3>정산서</h3></div><p class="small muted">청약자가 없어 정산 내역이 없습니다.</p></div>`;
    let faceSum = 0, costSum = 0;
    const rows = entries.map(([id, v]) => {
      const w = walletOf(id);
      faceSum += v.face; costSum += v.cost;
      return `<tr><td class="co">${esc(w ? w.name : short(id, 6))}<small>${esc(w ? w.handle : id)}</small></td>
        <td class="num r">${won(v.face)}</td><td class="num r">${won(v.face - v.cost)}</td></tr>`;
    }).join("");
    const fee = Math.round(faceSum * 0.003);
    return `<div class="panel">
      <div class="panel-head"><h3>정산서 미리보기</h3><span class="hint">${esc(inv.id)}</span></div>
      <div class="receipt">
        <h4>에스크로 정산</h4>
        <div class="rline"><span>화주 입금 (인보이스 액면)</span><b>${won(inv.face)}</b></div>
        <div class="rline"><span>플랫폼 수수료 (0.3%)</span><b>− ${won(fee)}</b></div>
        <div class="rline"><span>발행사 수령 (미청약 물량)</span><b>${won(inv.face - faceSum - fee)}</b></div>
        <div class="rline total"><span>투자자 지급</span><b>${won(faceSum)}</b></div>
      </div>
      <table class="tbl" style="margin-top:14px">
        <thead><tr><th>투자자</th><th class="r">상환액</th><th class="r">수익</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="rline" style="display:flex;justify-content:space-between;margin-top:12px;border-top:1px solid var(--ink);padding-top:10px">
        <span class="small muted">투자자 합계 수익</span><span class="mono">${won(faceSum - costSum)}</span>
      </div>
      ${inv.status === "settled"
        ? `<div class="callout" style="margin-top:16px"><b>정산 완료.</b> 토큰이 소각되고 원리금이 지급되었습니다.</div>`
        : `<button class="btn sea wide" style="margin-top:16px" data-settle="${inv.id}">정산 실행 · ${won(faceSum)} 지급</button>`}
      <p class="small muted" style="margin-top:10px">화주 입금 ${won(inv.face)} = 투자자 ${won(faceSum)} + 발행사 ${won(inv.face - faceSum - fee)} + 수수료 ${won(fee)}</p>
    </div>`;
  }

  async function settle(invId) {
    const inv = openInvoice(invId);
    if (!inv || inv.status === "settled") return;
    const entries = Object.entries(inv.holders || {}).filter(([, v]) => v.face > 0);
    if (!entries.length) { toast("청약자가 없습니다", true); return; }
    let total = 0;
    entries.forEach(([, v]) => (total += v.face));
    inv.status = "settled";
    inv.settledAt = D.ASOF;
    await record("SETTLE", "만기 정산 · 원리금 지급", `${inv.id} · ${won(total)} · 투자자 ${entries.length}명`);
    for (const [id, v] of entries) {
      const w = walletOf(id);
      await record("PAYOUT", "투자자 상환", `${w ? w.name : short(id, 6)} · ${won(v.face)}`, {});
    }
    await record("BURN", "증권토큰 소각", `${inv.id} · ${faceToTokens(inv.face).toLocaleString("ko-KR")} 토큰`);
    const keep = JSON.parse(JSON.stringify(inv));
    inv.holders = {};
    state.settle.focus = inv.id;
    renderSettle();
    toast(`정산 완료 · ${entries.length}명에게 ${won(total)} 지급 · 토큰 소각`);
    return keep;
  }

  /* ================= COMPLIANCE ================= */
  function complianceLog(inv, from, to, amount) {
    const p = D.POLICY;
    const lines = [];
    const held = inv ? (inv.holders[from.id] || { face: 0 }).face : 0;
    lines.push(["l0", "Program log: Instruction: TransferChecked"]);
    lines.push(["l0", `Program log: hook=BuDuHook… cfg=${short("HookConfig9x2", 12)}`]);
    lines.push(["l0", "Program log: lockup ok (sender role=Investor, 인수인 전매제한 미적용)"]);
    let fail = null;
    if (!from.kyc) { fail = "SenderKycRequired"; lines.push(["err", "Program log: AnchorError: SenderKycRequired"]); }
    else if (held < amount) { fail = "InsufficientTokenBalance"; lines.push(["err", `Program log: AnchorError: InsufficientTokenBalance (보유 ${won(held)})`]); }
    else if (p.kycRequired && !to.kyc) { fail = "RecipientKycRequired"; lines.push(["err", "Program log: AnchorError: RecipientKycRequired"]); lines.push(["err", "Program log: recipient account state = Frozen (DefaultAccountState)"]); }
    else if (to.grade === "일반" && to.limit != null && to.ytd + amount > to.limit) {
      fail = "RetailLimitExceeded";
      lines.push(["err", `Program log: AnchorError: RetailLimitExceeded`]);
      lines.push(["err", `Program log: ytd=${won(to.ytd)} + transfer=${won(amount)} > limit=${won(to.limit)}`]);
    } else if (inv && (held + amount) / inv.face > p.maxSingleInvestorPct / 100) {
      fail = "HolderCapExceeded";
      lines.push(["err", "Program log: AnchorError: HolderCapExceeded"]);
    } else {
      lines.push(["ok", "Program log: transfer hook passed"]);
      lines.push(["ok", "Program log: investor_record updated (ytd +=" + won(amount) + ")"]);
      lines.push(["hl", "Program consumption: done"]);
    }
    return { fail, lines };
  }

  function renderCompliance() {
    const targets = state.invoices.filter((i) => i.status !== "draft");
    const inv = openInvoice(state.invest.invoiceId) && openInvoice(state.invest.invoiceId).status !== "draft"
      ? openInvoice(state.invest.invoiceId) : targets[0];
    const from = walletOf(state.compliance.from) || state.investors[0];
    const to = walletOf(state.compliance.to) || state.investors[3];
    state.compliance.from = from.id; state.compliance.to = to.id;
    const amount = Math.round(state.compliance.amountWon);
    const sim = state.compliance.log;
    const opts = (sel) => state.investors.map((i) => `<option value="${i.id}" ${i.id === sel ? "selected" : ""}>${i.name} · ${i.handle}${i.kyc ? "" : " · KYC 미완료"}</option>`).join("");

    $("#view-compliance").innerHTML = `
      <div class="section-head">
        <div><p class="eyebrow">컴플라이언스</p><h2 id="h-compliance">규제는 심사가 아니라 코드에 있다</h2>
        <p class="lead muted small" style="margin-top:8px">증권형 토큰은 사는 사람과 파는 사람이 정해져 있습니다. BUDU는 그 조건을 서버가 아니라 전송 훅에서 강제합니다.</p></div>
      </div>

      <div class="cols">
        <div>
          <div class="panel">
            <div class="panel-head"><h3>전송 시뮬레이터</h3><span class="hint">${esc(inv ? inv.id : "—")} · 보유 기준</span></div>
            <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
              <label class="field"><span class="lab">보내는 지갑</span><select class="inp" id="c-from">${opts(from.id)}</select></label>
              <label class="field"><span class="lab">받는 지갑</span><select class="inp" id="c-to">${opts(to.id)}</select></label>
            </div>
            <label class="field"><span class="lab">전송 액면 <b>${won(amount)}</b></span>
              <input class="inp" id="c-amount" type="text" inputmode="numeric" value="${inputWon(amount)}">
            </label>
            <button class="btn sea" id="btn-transfer">전송 시뮬레이션</button>
            <div style="margin-top:16px">
              ${sim ? `<div class="row-between" style="margin-bottom:8px">
                  <span class="stamp ${sim.fail ? "blocked" : "ok"}">${sim.fail ? "TX FAILED · " + sim.fail : "TX SUCCESS"}</span>
                  <span class="small muted">${sim.fail ? "자산 이동 없음 · 상태 변경 없음" : "전송 완료"}</span>
                </div>
                <div class="hooklog">${sim.lines.map(([cls, txt]) => `<div class="${cls}">${esc(txt)}</div>`).join("")}</div>`
                : `<div class="hooklog"><div class="l0">// 전송을 실행하면 훅 프로그램 로그가 여기에 출력됩니다</div></div>`}
            </div>
          </div>

          <div class="panel" style="margin-top:32px">
            <div class="panel-head"><h3>Token-2022 익스텐션</h3><span class="hint">증권형 토큰 요건 4종 탑재</span></div>
            <table class="tbl">
              <thead><tr><th>익스텐션</th><th>상태</th><th>목적</th></tr></thead>
              <tbody>${D.tokenExtensions.map((t) => `<tr>
                <td class="co">${esc(t.name)}</td>
                <td><span class="stamp ${t.on ? "ok" : "draft"}">${t.on ? "ON" : "ROADMAP"}</span></td>
                <td class="small muted">${esc(t.why)}</td></tr>`).join("")}</tbody>
            </table>
          </div>
        </div>

        <div>
          <div class="panel"><div class="panel-head"><h3>정책 파라미터</h3><span class="hint">ComplianceConfig</span></div>
            <div class="receipt">
              <div class="rline"><span>KYC 필수</span><b>${D.POLICY.kycRequired ? "true" : "false"}</b></div>
              <div class="rline"><span>일반투자자 연간 한도</span><b>${won(D.POLICY.retailAnnualLimit)}</b></div>
              <div class="rline"><span>단일 투자자 보유 한도</span><b>${D.POLICY.maxSingleInvestorPct}%</b></div>
              <div class="rline"><span>발행 후 전매 제한</span><b>${D.POLICY.lockupDays}일</b></div>
              <div class="rline"><span>화이트리스트 전용</span><b>${D.POLICY.whitelistOnly ? "true" : "false"}</b></div>
            </div>
            <p class="small muted" style="margin-top:10px">한도·자격 값은 금융위 STO 가이드라인과 혁신금융서비스 지정 조건에 맞춰 설정하는 파라미터입니다. 화면 값은 예시입니다.</p>
          </div>

          <div class="panel" style="margin-top:30px"><div class="panel-head"><h3>투자자 레지스트리</h3></div>
            <table class="tbl">
              <thead><tr><th>지갑</th><th>KYC</th><th class="r">연 누계</th></tr></thead>
              <tbody>${state.investors.map((i) => `<tr>
                <td class="co">${esc(i.name)}<small>${esc(i.handle)}</small></td>
                <td><span class="stamp ${i.kyc ? "ok" : "blocked"}">${i.kyc ? "VERIFIED" : "NONE"}</span></td>
                <td class="num r">${compact(i.ytd)}</td></tr>`).join("")}</tbody>
            </table>
          </div>
          <div class="callout" style="margin-top:24px"><b>시연 포인트.</b> 받는 지갑을 '최민준(KYC 미완료)'으로 바꾸고 전송을 실행해 보세요.
            토큰 계정이 동결 상태라 트랜잭션이 <b>실패</b>하고, 잔액은 그대로입니다.</div>
        </div>
      </div>`;
  }

  function runTransfer() {
    const inv = state.invoices.filter((i) => i.status !== "draft").find((i) => i.id === state.invest.invoiceId)
      || state.invoices.filter((i) => i.status !== "draft")[0];
    const from = walletOf(state.compliance.from);
    const to = walletOf(state.compliance.to);
    const amount = Math.round(state.compliance.amountWon);
    state.compliance.log = complianceLog(inv, from, to, amount);
    renderCompliance();
    if (state.compliance.log.fail) toast("트랜잭션이 훅에서 거부되었습니다 · " + state.compliance.log.fail, true);
    else toast("전송 성공 · 규정을 모두 통과했습니다");
  }

  /* ================= ARCH ================= */
  function renderArch() {
    $("#view-arch").innerHTML = `
      <div class="section-head">
        <div><p class="eyebrow">구조</p><h2 id="h-arch">오프체인 검증, 온체인 권리</h2>
        <p class="lead muted small" style="margin-top:8px">민감한 원본은 오프체인에, 권리와 규제 조건은 온체인에. 각 계층이 맡는 일을 나눴습니다.</p></div>
      </div>

      <div class="flow" style="margin-bottom:34px">
        <div><span class="step-n">01 / 수집</span><h4>3중 대조</h4><p>전자세금계산서(국세청), B/L(선사·포워더), 터미널 반출입(BPT). 세 출처의 금액·수량·일자를 대조해 해시로 고정합니다.</p><span class="chain">off-chain · 검증 서버</span></div>
        <div><span class="step-n">02 / 발행</span><h4>Token-2022 민트</h4><p>인보이스 1건 = 민트 1개. 액면 1만 원 단위 토큰. 익스텐션 4종을 민트 생성 시 함께 붙입니다.</p><span class="chain">on-chain · SPL Token-2022</span></div>
        <div><span class="step-n">03 / 유통</span><h4>TransferHook</h4><p>모든 전송이 훅을 통과합니다. KYC·한도·락업·보유 상한을 위반하면 트랜잭션이 되돌려집니다.</p><span class="chain">on-chain · Anchor program</span></div>
        <div><span class="step-n">04 / 정산</span><h4>에스크로 → 분배</h4><p>화주가 USDC를 에스크로 PDA에 입금하면, 프로그램이 투자자별 원리금을 계산해 지급하고 토큰을 소각합니다.</p><span class="chain">on-chain · PDA escrow</span></div>
      </div>

      <div class="cols">
        <div>
          <div class="panel"><div class="panel-head"><h3>프로그램 계정 구조</h3><span class="hint">Anchor · PDA</span></div>
            <table class="tbl">
              <thead><tr><th>계정</th><th>시드</th><th>역할</th></tr></thead>
              <tbody>${D.accounts.map((a) => `<tr><td class="co">${esc(a.name)}</td><td class="num small">${esc(a.seeds)}</td><td class="small muted">${esc(a.role)}</td></tr>`).join("")}</tbody>
            </table>
          </div>

          <div class="panel" style="margin-top:32px"><div class="panel-head"><h3>전송 훅 (발췌)</h3><span class="hint">programs/budu_sto/src/lib.rs</span></div>
            <pre class="code"><span class="cm">// Token-2022 TransferHook: 모든 전송이 이 함수를 지난다</span>
<span class="kw">pub fn</span> transfer_hook(ctx: Context&lt;TransferHook&gt;, amount: u64) -&gt; Result&lt;()&gt; {
    <span class="kw">let</span> cfg = &amp;ctx.accounts.config;
    <span class="kw">let</span> src = &amp;ctx.accounts.source_record;
    <span class="kw">let</span> dst = &amp;ctx.accounts.destination_record;

    require!(src.kyc == <span class="kw">true</span>, BuduError::SenderKycRequired);
    require!(dst.kyc == <span class="kw">true</span>, BuduError::RecipientKycRequired);

    <span class="kw">if</span> dst.grade == Grade::Retail {
        require!(
            dst.ytd_invested + amount &lt;= cfg.retail_annual_limit,
            BuduError::RetailLimitExceeded
        );
    }
    <span class="kw">let</span> cap = ctx.accounts.mint.supply * cfg.holder_cap_bps / <span class="st">10_000</span>;
    require!(dst.balance + amount &lt;= cap, BuduError::HolderCapExceeded);

    <span class="cm">// 락업: 발행 후 N일간 발행사·화주 외 전송 금지</span>
    require!(
        Clock::get()?.unix_timestamp &gt; ctx.accounts.invoice.unlock_at
            || src.role != Role::Underwriter,
        BuduError::LockupActive
    );
    Ok(())
}</pre>
          </div>
        </div>

        <div>
          <div class="panel"><div class="panel-head"><h3>왜 솔라나인가</h3></div>
            <div class="stack-14">
              <div><h4 style="font-size:13.5px">1. 증권 요건을 프로토콜 기능으로</h4>
                <p class="small muted">Token-2022의 TransferHook·DefaultAccountState·PermanentDelegate는 STO 감사에서 요구되는 통제를 앱이 아니라 토큰 계층에서 제공합니다. ERC-20에 직접 구현하면 감사 범위가 커집니다.</p></div>
              <div><h4 style="font-size:13.5px">2. 1만 원 단위 소액 청약의 경제성</h4>
                <p class="small muted">수수료가 트랜잭션당 수 원 수준이라, 수십만 원 청약에도 수수료가 수익을 깎지 않습니다.</p></div>
              <div><h4 style="font-size:13.5px">3. 정산의 결정성</h4>
                <p class="small muted">만기 정산이 1~2초 안에 확정됩니다. 투자자에게 'T+0 상환'을 약속할 수 있는 이유입니다.</p></div>
            </div>
          </div>

          <div class="panel" style="margin-top:30px"><div class="panel-head"><h3>수익 구조</h3></div>
            <table class="tbl">
              <thead><tr><th>항목</th><th>단가</th></tr></thead>
              <tbody>
                <tr><td class="co">정산 수수료</td><td class="small">유동화 금액의 0.3%</td></tr>
                <tr><td class="co">발행 수수료</td><td class="small">인보이스 1건당 10만 원 + 0.1%</td></tr>
                <tr><td class="co">검증 API (B2B)</td><td class="small">월 30만 원 · 은행·핀테크 대상</td></tr>
              </tbody>
            </table>
            <p class="small muted" style="margin-top:10px">월 10건 · 평균 액면 8,000만 원(유동화 8억 원) 기준 월 매출 약 250만 원. 배후단지 물류기업이 수백 곳 규모라고 볼 때 그중 10%만 써도 월 2,500만 원 수준입니다(시장 규모는 추정치).</p>
          </div>

          <div class="panel" style="margin-top:30px"><div class="panel-head"><h3>한계와 다음 단계</h3></div>
            <div class="stack-8 small">
              <p><b>법적 구조</b> — 발행·중개는 자본시장법상 투자중개업·혁신금융서비스 지정이 필요합니다. BUDU는 DB증권 등 기존 증권사가 중개 주체가 되는 B2B2C 구조를 전제로 설계했습니다.</p>
              <p><b>검증 데이터</b> — 전자세금계산서·B/L·터미널 데이터의 API 연동은 실사가 필요합니다. 지금 화면은 가상 데이터입니다.</p>
              <p><b>신용 평가</b> — 화주 신용은 외부 평가사·결제 이력 모델이 필요합니다. 데모의 점수는 예시입니다.</p>
              <p><b>감사</b> — 프로그램은 감사를 받지 않았습니다. 데모데이 이후 Sec3·OtterSec 등 감사와 버그바운티를 계획합니다.</p>
            </div>
          </div>
        </div>
      </div>`;
  }

  /* ================= demo bar ================= */
  const DEMO = [
    { view: "dashboard", text: "<b>문제</b> — 부산항 물류기업의 외상 90일. 아래 인보이스 장부에서 유동화 대기 1건을 확인하세요." },
    { view: "issue", text: "<b>3중 대조</b> — '3중 대조 검증 실행'을 누르면 세 출처가 차례로 대조됩니다." },
    { view: "issue", text: "<b>발행</b> — 검증이 끝나면 '온체인 발행 실행'으로 Token-2022 민트를 만듭니다." },
    { view: "invest", text: "<b>청약</b> — 지갑을 바꿔 보세요. KYC 미완료나 한도 초과면 훅이 청약을 막습니다." },
    { view: "settle", text: "<b>만기 정산</b> — '정산 실행'으로 투자자별 원리금 지급과 토큰 소각을 한 번에 처리합니다." },
    { view: "compliance", text: "<b>컴플라이언스</b> — 받는 지갑을 KYC 미완료로 두고 전송하면 트랜잭션이 거부됩니다." }
  ];

  function renderDemo() {
    const bar = $("#demobar");
    if (state.demo === 0) { bar.hidden = true; return; }
    bar.hidden = false;
    const i = state.demo - 1;
    const last = state.demo === DEMO.length;
    $("#d-step").textContent = `${state.demo} / ${DEMO.length}`;
    $("#d-text").innerHTML = DEMO[i].text;
    const next = $("#d-next");
    next.textContent = last ? "닫기" : "다음 →";
  }
  function stepDemo(dir) {
    state.demo = Math.min(DEMO.length, Math.max(1, state.demo + dir));
    go(DEMO[state.demo - 1].view);
    renderDemo();
  }

  /* ================= router ================= */
  function go(view, opts) {
    if (opts && opts.invoice) {
      if (view === "invest") { state.invest.invoiceId = opts.invoice; const inv = openInvoice(opts.invoice); state.invest.amountWon = inv ? Math.min(3000000, inv.face - inv.sold) : 3000000; }
      if (view === "issue") state.issue.invoiceId = opts.invoice;
      if (view === "settle") state.settle.focus = opts.invoice;
      if (view === "compliance") { /* keep */ }
    }
    state.view = view;
    $$(".view").forEach((v) => v.classList.remove("active"));
    $("#view-" + view).classList.add("active");
    $$("#nav button").forEach((b) => b.setAttribute("aria-current", b.dataset.nav === view ? "page" : "false"));
    if (view === "dashboard") renderDashboard();
    if (view === "issue") renderIssue();
    if (view === "invest") renderInvest();
    if (view === "settle") renderSettle();
    if (view === "compliance") renderCompliance();
    if (view === "arch") renderArch();
    window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
  }

  /* ================= toast ================= */
  let toastTimer;
  function toast(msg, isErr) {
    const t = $("#toast");
    t.textContent = msg;
    t.className = "toast show" + (isErr ? " err" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = "toast"), 3600);
  }

  /* ================= events ================= */
  document.addEventListener("click", async (e) => {
    const goBtn = e.target.closest("[data-go]");
    if (goBtn) { go(goBtn.dataset.go, { invoice: goBtn.dataset.invoice }); return; }

    const navBtn = e.target.closest("[data-nav]");
    if (navBtn) { e.preventDefault(); go(navBtn.dataset.nav); return; }

    if (e.target.closest("#start-demo")) { state.demo = 1; go("dashboard"); renderDemo(); return; }

    if (e.target.closest("#btn-verify")) { runChecks(); return; }
    if (e.target.closest("#btn-mint")) { mintToken(); return; }
    if (e.target.closest("#btn-subscribe")) { subscribe(); return; }
    if (e.target.closest("#btn-transfer")) { runTransfer(); return; }

    const settleBtn = e.target.closest("[data-settle]");
    if (settleBtn) {
      const btn = settleBtn;
      btn.disabled = true;
      btn.textContent = "정산 중…";
      await settle(btn.dataset.settle);
      return;
    }

    if (e.target.closest("#d-next")) {
      if (state.demo >= DEMO.length) { state.demo = 0; renderDemo(); return; }
      stepDemo(1);
      return;
    }
    if (e.target.closest("#d-prev")) { stepDemo(-1); return; }
    if (e.target.closest("#d-close")) { state.demo = 0; renderDemo(); return; }
  });

  document.addEventListener("change", (e) => {
    if (e.target.id === "sel-invoice") { state.invest.invoiceId = e.target.value; state.settle.focus = e.target.value; renderInvest(); }
    if (e.target.id === "sel-wallet") { state.invest.wallet = e.target.value; renderInvest(); }
    if (e.target.id === "c-from") { state.compliance.from = e.target.value; state.compliance.log = null; renderCompliance(); }
    if (e.target.id === "c-to") { state.compliance.to = e.target.value; state.compliance.log = null; renderCompliance(); }
    if (e.target.id === "c-amount") { state.compliance.amountWon = num(e.target.value); state.compliance.log = null; renderCompliance(); }
    if (e.target.id === "inp-amount") {
      const inv = openInvoice(state.invest.invoiceId);
      state.invest.amountWon = Math.min(num(e.target.value), inv ? inv.face - inv.sold : num(e.target.value));
      renderInvest();
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target.id === "rng-amount") {
      state.invest.amountWon = Math.max(0, Number(e.target.value) || 0);
      const inv = openInvoice(state.invest.invoiceId);
      if (inv) state.invest.amountWon = Math.min(state.invest.amountWon, inv.face - inv.sold);
      renderInvest();
    }
  });

  /* ================= init ================= */
  async function seedLedger() {
    const past = [
      ["MINT", "Token-2022 증권토큰 발행", "INV-2026-1119 · 7,800 토큰"],
      ["SUBSCRIBE", "청약 체결", "박도현 · INV-2026-1119 · 46,800,000원 액면"],
      ["SUBSCRIBE", "청약 체결", "김서연 · INV-2026-1119 · 31,200,000원 액면"],
      ["SETTLE", "만기 정산 · 원리금 지급", "INV-2026-1121 · 45,000,000원 · 투자자 3명"],
      ["BURN", "증권토큰 소각", "INV-2026-1121 · 4,500 토큰"]
    ];
    for (const [k, l, d] of past) await record(k, l, d);
  }

  (async function init() {
    await seedLedger();
    go("dashboard");
  })();
})();
