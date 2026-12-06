# BUDU — 아키텍처

부산항 배후단지 물류기업의 외상 인보이스를 Token-2022 증권토큰으로 유동화하는 구조.
이 문서는 **프로토타입 설계**이며, 프로그램은 아직 빌드·감사를 거치지 않았다.

---

## 1. 한 줄 구조

> 민감한 원본은 오프체인에, **권리와 규제 조건은 온체인에**.

인보이스 원문·거래처 정보·개인정보는 체인에 올리지 않는다. 체인에는
① 원본 해시 ② 3중 대조 결과 ③ 신용 점수 ④ 증권토큰(권리) ⑤ 규제 파라미터만 남긴다.
이렇게 하면 위변조는 막고, 개인정보·영업비밀 노출과 GDPR/개인정보보호법 충돌은 피한다.

## 2. 구성 요소

```
 ┌────────────────────────────── 오프체인 ──────────────────────────────┐
 │                                                                       │
 │  물류기업 포털            검증 엔진 (Verifier)          신용 스코어러   │
 │  - 인보이스 업로드   →    ① 전자세금계산서 API   →      - 결제 이력      │
 │  - 지갑 연결              ② B/L (선사·포워더)          - 화주 등급      │
 │  - 청약/정산 조회         ③ 터미널 반출입(BPT)        - 집중도/만기     │
 │                                 │            │                          │
 │                            원본 해시 · 3/3 일치 · 점수                  │
 └─────────────────────────────────┼────────────┼─────────────────────────┘
                                   ▼            ▼
 ┌────────────────────────────── 온체인 (Solana) ─────────────────────────┐
 │                                                                        │
 │  budu_sto (Anchor)                                                     │
 │   ├─ ComplianceConfig  : KYC 필수·한도·보유상한·락업                    │
 │   ├─ IssuerRecord      : 발행 물류기업, 정산 계좌, 상환 이력             │
 │   ├─ InvoiceReceipt    : 원본 해시·checks·score·상태                    │
 │   ├─ InvestorRecord    : 지갑별 KYC·등급·연 누계                         │
 │   ├─ EscrowVault (PDA): 화주 USDC 입금 계정                             │
 │   └─ Mint (Token-2022): TransferHook + DefaultAccountState              │
 │                         + PermanentDelegate + MetadataPointer           │
 │                                                                        │
 │  TransferHook → 모든 전송 시 자격·한도·보유상한·락업 검사               │
 └────────────────────────────────────────────────────────────────────────┘
```

## 3. 계정(PDA) 설계

| 계정 | 시드 | 크기 | 설명 |
|---|---|---|---|
| `ComplianceConfig` | `["compliance"]` | 60B | 전역 규제 파라미터. 관리자 멀티시그가 갱신 |
| `IssuerRecord` | `["issuer", authority]` | 90B | 사업자번호는 **해시만** 저장 |
| `InvoiceReceipt` | `["invoice", document_hash]` | 146B | 인보이스 1건 = 계정 1개 |
| `EscrowVault` | `["escrow", document_hash]` | 토큰계정 | 화주 대금 수취, 프로그램만 서명 |
| `InvestorRecord` | `["investor", wallet]` | 58B | KYC·등급·연 누계 |
| `Mint` | — | Token-2022 | 1 토큰 = 10,000원 액면, decimals 0 |

`document_hash`는 `sha256(인보이스 원본 + 3중 대조 응답 정규화본)`이다.
같은 인보이스가 두 번 발행되는 것을 시드 충돌로 막는다.

## 4. 트랜잭션 흐름

### 4.1 발행

```
1. POST /invoices                  (오프체인) 원본 업로드 → 원본 해시
2. verifier.run()                  국세청·선사·터미널 3개 출처 대조
3. scorer.score()                  신용 점수 0~1000
4. create_mint_with_extensions.js  Token-2022 민트 + 익스텐션 4종
5. budu_sto.create_invoice(...)    InvoiceReceipt 생성 (checks == 0b111 필수)
6. budu_sto.score_invoice(742)     점수 고정
7. budu_sto.open_subscription()    청약 개시
```

`create_invoice`는 `checks == 0b111`이 아니면 실패한다. 즉 **검증 없이 발행 불가**가
프로그램 수준에서 보장된다.

### 4.2 청약

```
budu_sto.subscribe(face_amount)
  ├─ price = face × (1 − 할인율 × 잔여일/365)
  ├─ CPI: USDC  투자자 → 발행사 정산계좌
  ├─ CPI: 증권토큰 발행사 → 투자자  ← TransferHook 통과 필수
  └─ InvoiceReceipt.subscribed += face, InvestorRecord.ytd += face
```

1차 청약도 훅을 지나므로, 서버가 실수해도 자격 없는 지갑에 토큰이 가지 않는다.

### 4.3 정산

```
budu_sto.settle_invoice(remaining_accounts = [holderTokenATA, holderUsdcATA] × N)
  ├─ now ≥ due_at (또는 관리자 조기정산)
  ├─ escrow.amount ≥ subscribed + fee
  ├─ 각 투자자: tokens × 10,000 USDC 지급
  ├─ 수수료 0.3% → fee_vault
  └─ state = Settled, IssuerRecord.settled_ontime += 1
budu_sto.burn_settled(amount)      PermanentDelegate로 토큰 소각
```

투자자 수가 많아지면 `remaining_accounts`를 배치(예: 20명 단위)로 나눠 보낸다.
배치 분할은 `settle_batch` 인스트럭션으로 확장한다(데모 이후).

## 5. 왜 Token-2022인가

| 요구사항 | Token-2022 기능 | 없을 때 |
|---|---|---|
| 투자자 자격 강제 | **TransferHook** | 앱 서버가 검사 → 우회 가능 |
| KYC 전 지갑 봉인 | **DefaultAccountState(Frozen)** | 수령 후 사후 회수 필요 |
| 법적 회수·소각 | **PermanentDelegate** | 발행사가 개인키 통제해야 함 |
| 증권 정보 | **MetadataPointer** | 외부 레지스트리 의존 |
| 이자 표시(로드맵) | InterestBearing | 별도 계산 |

특히 **PermanentDelegate**는 국내 STO 심사에서 요구되는 "발행인의 권리 통제"를
프로그램 권한으로 분리해 준다. 개인키를 쥐지 않고도 회수·소각이 가능하다.

## 6. 3중 대조 (Verifier)

| 출처 | 확인 항목 | 실패 시 |
|---|---|---|
| 전자세금계산서 (국세청) | 승인번호·공급가액·작성일·거래처 | 발행 차단 |
| 선하증권 (선사/포워더 EDI) | B/L 번호·선적일·컨테이너 수량 | 발행 차단 |
| 터미널 반출입 (BPT/터미널 TOS) | 반출입 시각·컨테이너 번호 | 발행 차단 |

세 출처의 (금액, 수량, 일자)가 모두 맞아야 `checks = 0b111`.
실제 연동은 ① 국세청 홈택스 전자세금계산서 API(사업자 인증) ② 선사의 EDI/API
③ 부산항만공사·터미널 운영사 데이터 제휴가 필요하다. 데모는 가상 응답으로 대체했다.

## 7. 신용 점수 (스코어카드 v0)

```
score = 300
      + 250 × f(화주 결제 이력 개월, 무연체)
      + 200 × (3중 대조 일치 항목 / 3)
      + 150 × g(화주 신용등급 A~D)
      + 100 × (1 − 단일 화주 집중도)          // 매출 쏠림
      − 80  × (잔여 만기 90일 초과 여부)
score ∈ [0, 1000]
```

- 700 이상: 할인율 −1.0%p
- 600~699: 기준
- 600 미만: 발행 보류 또는 담보 보강

데모의 742점은 `결제이력 42개월·3/3 일치·화주 A0·집중도 0.31`을 넣은 결과다.
실제 모델은 부산항 배후단지 3개사 데이터로 검증해야 한다.

## 8. 보안·리스크

| 위험 | 대응 |
|---|---|
| 허위 인보이스 | 3중 대조 + 동일 B/L 중복 발행 차단(문서 해시 시드) |
| 화주 부도 | 화주 직접 입금(에스크로), 매출채권 질권, 신용 점수 공시 |
| 오라클/FX 조작 | USDC 결제·원화 표시 분리, Pyth FX + 이중 소스 |
| 관리자 키 탈취 | Squads 멀티시그(2/3) + timelock, pause 권한 분리 |
| 재진입 | Anchor CPI 제약, 외부 프로그램 호출 없음 |
| 개인정보 | 온체인에는 해시만, KYC 데이터는 오프체인 암호화 저장 |
| 유동성 | 만기 20~40일 단기물, 만기 전 장외 매도는 훅 통과 시 허용 |

감사는 데모데이 이후 Sec3 또는 OtterSec과 협의 예정이며, 그 전까지 실자금을 받지 않는다.

## 9. 규제 대응 (요약)

- 발행·중개는 자본시장법상 증권 발행·투자중개에 해당할 수 있어 **증권사 등 기존 인가기관이
  중개 주체**가 되는 B2B2C 구조를 전제로 한다. BUDU는 검증·발행 인프라와 온체인 프로그램을
  제공하고, 투자자 모집은 인가기관이 수행한다.
- 2027년 2월 4일 개정 전자증권법·자본시장법 시행(금융위 정책방향, 2026-12-01 보도)에 맞춰
  발행인 계좌관리기관·장외거래중개업 제도가 단계적으로 도입된다. BUDU는 "발행인 계좌관리기관"의
  기술 파트너 포지션을 노린다.
- 특금법상 가상자산사업자(VASP) 이슈는 USDC 결제·지갑 커스터디 범위에서 검토가 필요하다.
- 본 문서는 법률 자문이 아니며, 실제 출시 전 로펌 검토가 필요하다.

## 10. 저장소 구조

```
work/busan-blockchain-hackathon/
├─ site/                     동작하는 웹 시뮬레이터 (무빌드, 오프라인)
│  ├─ index.html
│  └─ assets/{css,js,fonts}
├─ programs/budu_sto/        Anchor 프로그램 (미빌드)
│  ├─ Cargo.toml
│  └─ src/lib.rs
├─ tests/budu_sto.ts         통합 테스트 시나리오 (미실행)
├─ docs/                     기획서·데모 스크립트
├─ screenshots/              화면 캡처
└─ tools/                    캡처·검수 스크립트
```
