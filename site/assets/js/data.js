/* BUDU — 시나리오 데이터
   모든 기업·지갑·금액은 데모용 가상 데이터입니다. 실존 기업·계좌와 무관합니다. */

window.BUDU_DATA = (function () {
  "use strict";

  // 시나리오 기준일 — 잔여일 계산의 기준. (실제 오늘 날짜와 무관하게 재현 가능한 데모)
  const ASOF = "2026-12-06";

  // 온체인 정책 파라미터 (실제 값은 금융위 STO 가이드라인·혁신금융 지정조건에 맞춰 설정)
  const POLICY = {
    kycRequired: true,
    retailAnnualLimit: 10000000,   // 일반투자자 연간 한도(예시)
    maxSingleInvestorPct: 30,      // 단일 투자자 최대 보유 비중(%)
    lockupDays: 7,                 // 발행 후 전매 제한
    whitelistOnly: true
  };

  const investors = [
    { id: "7xKX9vQ2mR4tB8nL3fDq", handle: "7xKX…3fDq", name: "김서연", grade: "일반", kyc: true,  ytd: 3200000,  limit: POLICY.retailAnnualLimit },
    { id: "9pQmT4hZ7cV1sK6bLk2a", handle: "9pQm…Lk2a", name: "박도현", grade: "전문", kyc: true,  ytd: 42000000, limit: null },
    { id: "4rTn8wJ3yF5uD2mP8sVc", handle: "4rTn…8sVc", name: "이하늘", grade: "일반", kyc: true,  ytd: 8400000,  limit: POLICY.retailAnnualLimit },
    { id: "Bv2cN6pQ9xL4tR7mM9Xe", handle: "Bv2c…m9Xe", name: "최민준", grade: "일반", kyc: false, ytd: 0,        limit: POLICY.retailAnnualLimit },
    { id: "3fLdR5kY8nW2vC6qQ7wR", handle: "3fLd…Q7wR", name: "정유진", grade: "일반", kyc: true,  ytd: 1000000,  limit: POLICY.retailAnnualLimit }
  ];

  const issuers = {
    hanbit:  { name: "한빛로지스", kind: "국제 포워딩", zone: "신선대부두 배후단지", since: 2014, staff: 38 },
    gamcheon:{ name: "감천콜드체인", kind: "냉동·냉장 창고", zone: "감천항 배후단지", since: 2011, staff: 52 },
    yeongdo: { name: "영도해운", kind: "연안 해운", zone: "영도", since: 2008, staff: 24 }
  };

  // 인보이스 — status: draft | verified | open | funded | settled
  const invoices = [
    {
      id: "INV-2026-1206", issuerKey: "hanbit", payer: "대성스틸(주)", payerGrade: "A0",
      face: 54000000, issuedAt: "2026-11-30", dueAt: "2026-12-31", rate: 0.115,
      containers: 6, route: "부산신항 → 호치민", bl: "KMTU2612044", status: "draft",
      sold: 0, holders: {}, checks: { tax: false, bl: false, terminal: false },
      note: "12월 1차 수출 물량 운송 완료분"
    },
    {
      id: "INV-2026-1128", issuerKey: "hanbit", payer: "대성스틸(주)", payerGrade: "A0",
      face: 84000000, issuedAt: "2026-11-28", dueAt: "2026-12-20", rate: 0.112,
      containers: 9, route: "부산신항 → 카이멥", bl: "KMTU2611908", status: "open",
      sold: 52080000, holders: { "7xKX9vQ2mR4tB8nL3fDq": 26880000, "3fLdR5kY8nW2vC6qQ7wR": 25200000 },
      checks: { tax: true, bl: true, terminal: true }, score: 742,
      note: "9월~11월 누적 운송 3건, 화주 결제 이력 42개월 무연체"
    },
    {
      id: "INV-2026-1201", issuerKey: "gamcheon", payer: "남항수산(주)", payerGrade: "A-",
      face: 120000000, issuedAt: "2026-12-01", dueAt: "2027-01-15", rate: 0.104,
      containers: 14, route: "감천항 → 도쿄", bl: "GCTU2612088", status: "open",
      sold: 45600000, holders: { "9pQmT4hZ7cV1sK6bLk2a": 45600000 },
      checks: { tax: true, bl: true, terminal: true }, score: 718,
      note: "수산물 수출 냉동 컨테이너 14기, 검역 필증 확인"
    },
    {
      id: "INV-2026-1203", issuerKey: "yeongdo", payer: "부산마린서비스", payerGrade: "B+",
      face: 62000000, issuedAt: "2026-12-03", dueAt: "2027-01-05", rate: 0.12,
      containers: 0, route: "부산 연안 정기항로", bl: "—", status: "open",
      sold: 54560000, holders: { "7xKX9vQ2mR4tB8nL3fDq": 24800000, "9pQmT4hZ7cV1sK6bLk2a": 29760000 },
      checks: { tax: true, bl: true, terminal: true }, score: 664,
      note: "용선료·운항관리 용역 대금, 정기 결제 화주"
    },
    {
      id: "INV-2026-1119", issuerKey: "yeongdo", payer: "부산마린서비스", payerGrade: "B+",
      face: 78000000, issuedAt: "2026-11-19", dueAt: "2026-12-09", rate: 0.132,
      containers: 0, route: "부산 연안 정기항로", bl: "—", status: "funded",
      sold: 78000000, holders: { "9pQmT4hZ7cV1sK6bLk2a": 46800000, "7xKX9vQ2mR4tB8nL3fDq": 31200000 },
      checks: { tax: true, bl: true, terminal: true }, score: 661,
      note: "만기 도래 — 화주 대금 입금 대기"
    },
    {
      id: "INV-2026-1126", issuerKey: "gamcheon", payer: "남항수산(주)", payerGrade: "A-",
      face: 31000000, issuedAt: "2026-11-26", dueAt: "2026-12-11", rate: 0.098,
      containers: 4, route: "감천항 → 후쿠오카", bl: "GCTU2612015", status: "funded",
      sold: 31000000, holders: { "4rTn8wJ3yF5uD2mP8sVc": 18600000, "9pQmT4hZ7cV1sK6bLk2a": 12400000 },
      checks: { tax: true, bl: true, terminal: true }, score: 726,
      note: "만기 도래 — 5일 잔여"
    },
    {
      id: "INV-2026-1121", issuerKey: "hanbit", payer: "대성스틸(주)", payerGrade: "A0",
      face: 45000000, issuedAt: "2026-11-02", dueAt: "2026-12-05", rate: 0.108,
      containers: 5, route: "부산신항 → 하이퐁", bl: "KMTU2611702", status: "settled",
      sold: 45000000, holders: {}, checks: { tax: true, bl: true, terminal: true }, score: 738,
      note: "2026-12-05 정상 상환 완료 (원리금 45,000,000원)"
    }
  ];

  const tokenExtensions = [
    { name: "TransferHook", on: true, why: "송금 때마다 훅 프로그램이 투자자 자격·한도·락업을 조회해 위반 트랜잭션을 온체인에서 되돌린다" },
    { name: "DefaultAccountState", on: true, why: "새 지갑은 동결 상태로 생성. KYC 통과 후에만 해제되어 무단 수령을 막는다" },
    { name: "PermanentDelegate", on: true, why: "정산 실패·법적 회수 시 발행자가 토큰을 강제 소각·회수할 수 있는 경로를 남긴다" },
    { name: "MetadataPointer", on: true, why: "증권 정보(자산 종류·발행사·만기·ISIN)를 민트 계정 안에 함께 보관" },
    { name: "InterestBearing", on: false, why: "로드맵: 만기 전 발생 이자를 화면에 실시간 표시" },
    { name: "ConfidentialTransfer", on: false, why: "로드맵: 기관 투자자 보유 잔액 비공개(규제 샌드박스 단계에서 검토)" }
  ];

  const accounts = [
    { name: "ComplianceConfig", seeds: '["compliance"]', role: "KYC 사용 여부·투자한도·락업일·화이트리스트 정책 저장" },
    { name: "IssuerRecord", seeds: '["issuer", issuer]', role: "발행 물류기업. 사업자번호 해시·정산 계좌·검증 등급" },
    { name: "InvoiceReceipt", seeds: '["invoice", invoice_hash]', role: "인보이스 원본 해시·3중 대조 결과·신용 점수·토큰 민트 주소" },
    { name: "EscrowVault", seeds: '["escrow", invoice_hash]', role: "화주가 만기 대금을 넣는 프로그램 소유 토큰 계정(USDC)" },
    { name: "InvestorRecord", seeds: '["investor", wallet]', role: "지갑별 KYC 상태·연간 투자 누계·보유 한도" },
    { name: "Mint (Token-2022)", seeds: "—", role: "증권 토큰 민트. 익스텐션 4종 부착" },
    { name: "HookConfig", seeds: '["hook_config"]', role: "전송 훅이 참조하는 규칙 계정·허용 프로그램 목록" }
  ];

  return { ASOF, POLICY, investors, issuers, invoices, tokenExtensions, accounts };
})();
