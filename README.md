# BUDU — 부산항 인보이스 STO

부산 블록체인 해커톤 2026 · **Track 01 Busan RWA** 출품작.
부산항 배후단지 물류기업의 외상 인보이스를 3중 대조로 검증해 Token-2022 증권토큰으로
유동화하고, 만기 화폐 대금으로 자동 상환하는 Solana 기반 STO 프로토타입.

> 모든 기업명·금액·지갑은 **시나리오용 가상 데이터**입니다. 화면의 온체인 기록은 브라우저에서
> 계산한 시뮬레이션이며 실제 Solana 트랜잭션이 아닙니다. 투자 권유가 아닙니다.

---

## 지금 바로 실행

```bash
# 1) 그냥 열기
open site/index.html          # macOS
xdg-open site/index.html      # Linux

# 2) 로컬 서버 (권장, 폰트·경로 이슈 없음)
cd site && python3 -m http.server 8080
# → http://localhost:8080
```

빌드 도구·인터넷 없이 동작합니다(폰트 로컬 포함). 발표장 와이파이가 불안해도 됩니다.

**3분 시연**: 대시보드의 `3분 시연 시작` → 하단 가이드 바를 따라 6단계.

## 화면

| 화면 | 내용 |
|---|---|
| 대시보드 | 인보이스 장부 7건, KPI, 해시가 연결된 온체인 이벤트 원장 |
| 발행 · 3중 검증 | 세금계산서·B/L·터미널 대조 → 민트 생성 |
| 투자 · 청약 | 지갑 선택, 할인 매입가 계산, 한도 검사, 청약 |
| 만기 · 정산 | 화주 입금 분배(투자자·수수료·발행사), 토큰 소각 |
| 컴플라이언스 | 전송 시뮬레이터(훅 로그), Token-2022 익스텐션, 정책 파라미터 |
| 구조 | 계정 구조, 전송 훅 코드, 수익 구조, 한계 |

## 폴더

```
site/                     웹 MVP (index.html + assets)
docs/
  BUDU_기획서.pdf         예선 제출용 기획서 (10p)
  proposal.html           기획서 원본 (수정 후 make_pdf.py로 재출력)
  ARCHITECTURE.md         계정·트랜잭션·보안·규제 상세
  DEMO_SCRIPT.md          3분 데모 스크립트 + 60초 컷
  PROJECT_INTRO.md        제출 폼 '프로젝트 소개' 문안
  SUBMISSION_CHECKLIST.md 제출 전 점검표
programs/budu_sto/        Anchor 프로그램 (미빌드)
tests/budu_sto.ts         통합 테스트 시나리오 (미실행)
demo/                     데모 영상 (45초, 자막 포함)
screenshots/              화면 캡처 (검수용)
tools/                    캡처·PDF 생성 스크립트
```

## 상태

| 항목 | 상태 |
|---|---|
| 웹 MVP | ✅ 동작 (Chrome/Safari, 1280·390px 검수) |
| 기획서 PDF | ✅ 10p |
| Anchor 프로그램 | ⚠️ 작성 완료 · **빌드·테스트·감사 미실시** |
| Devnet 배포 | ❌ 미배포 |
| 데모 영상 | ✅ 45초 무음 화면 시연 (`demo/BUDU_데모_45초.mp4`) · 내레이션 버전은 촬영 필요 |
| 공개 링크 | ❌ 미배포 |

## 프로그램 빌드하려면 (데모데이 전)

```bash
# 사전: Rust, Solana CLI, Anchor 0.30
anchor keys list            # 나온 program id를 declare_id!와 Anchor.toml에 반영
anchor build
anchor test --skip-build    # tests/budu_sto.ts (계정 준비 코드 보완 필요)
```

`programs/budu_sto/src/lib.rs`의 `declare_id!`는 placeholder(`1111…`)입니다.
민트는 Token-2022 익스텐션 초기화가 필요해 별도 스크립트(`@solana/spl-token`의
`createMint` + `createInitializeTransferHookInstruction` 등)로 만들고 주소만 등록하는 설계입니다.

## 배포 (제출용 링크가 필요할 때)

Netlify Drop에 `site/` 폴더를 올리면 끝납니다(빌드 없음, 정적 파일).

```bash
cd site && zip -r ../budu-site.zip . -x "*.DS_Store"
```
→ Netlify 프로젝트 개요의 **Drop new files**에 zip 업로드 → Publish.
또는 GitHub Pages: 저장소 `docs/`나 `site/`를 Pages 소스로 지정.

공개 배포는 주호 님 이름으로 남는 산출물이라 확인 후 진행합니다.

## 데이터·수치의 출처와 한계

- 부산항 물동량: 부산항만공사 항만운영통계(2025년 2,488만 TEU), 해양수산부 보도자료(2025-01-23).
- 토큰증권 제도: 금융위 정책방향 보도(2026-12-01), 2027-02-04 전자증권법·자본시장법 시행 예정.
- 시장 규모(연 1조 7,280억 원)는 **기업 수·건수·평균 액면 가정**에서 계산한 추정치입니다.
  부산항만공사 배후단지 입주 현황 실사로 보정해야 합니다.
- 신용 점수 742점, 할인율 9.8~13.2%, 결제 주기 60~90일은 데모 시나리오 값입니다.

## 다음 단계

1. 홈택스 API·선사 EDI·터미널 TOS 3종 실연동 (1호 파일럿)
2. Anchor 빌드 + Devnet 배포 + 감사(Sec3/OtterSec)
3. 정산 배치 분할(`settle_batch`), 관리자 멀티시그(Squads), FX 오라클(Pyth)
4. 공개 링크 배포 → 12/9 제출
