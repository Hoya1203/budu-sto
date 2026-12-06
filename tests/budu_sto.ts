/**
 * BUDU — 통합 테스트 시나리오 (스케치)
 * 실행하지 않았습니다. Anchor 0.30 + @coral-xyz/anchor 기준으로 작성했으며,
 * `anchor build` 이후 Devnet에서 순서대로 실행해 검증할 예정입니다.
 *
 *   anchor test --skip-build --provider.cluster devnet
 */
import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { BuduSto } from "../target/types/budu_sto";
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  getAccount,
} from "@solana/spl-token";
import { assert } from "chai";

describe("budu_sto", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.BuduSto as Program<BuduSto>;
  const admin = provider.wallet;

  const CONFIG = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    program.programId
  )[0];

  it("규제 파라미터를 초기화한다", async () => {
    await program.methods
      .initCompliance({
        kycRequired: true,
        retailAnnualLimit: new anchor.BN(10_000_000),
        holderCapBps: 3000,
        lockupSeconds: new anchor.BN(7 * 86_400),
      })
      .accounts({ config: CONFIG, admin: admin.publicKey })
      .rpc();

    const cfg = await program.account.complianceConfig.fetch(CONFIG);
    assert.equal(cfg.retailAnnualLimit.toNumber(), 10_000_000);
    assert.isTrue(cfg.kycRequired);
  });

  it("3중 대조가 끝나지 않은 인보이스는 발행되지 않는다", async () => {
    let failed = false;
    try {
      await program.methods
        .createInvoice({
          faceAmount: new anchor.BN(54_000_000),
          discountBps: 1150,
          issuedAt: new anchor.BN(Math.floor(Date.now() / 1000)),
          dueAt: new anchor.BN(Math.floor(Date.now() / 1000) + 25 * 86_400),
          documentHash: Array(32).fill(7),
          checks: 0b001, // 세금계산서만 일치
          mint: anchor.web3.PublicKey.default,
        })
        .accounts({ /* issuer, escrow, authority */ })
        .rpc();
    } catch (e) {
      failed = true;
      assert.include(e.toString(), "VerificationIncomplete");
    }
    assert.isTrue(failed, "검증 미완료 인보이스가 발행되면 안 된다");
  });

  it("KYC 없는 지갑은 토큰을 받을 수 없다 (TransferHook)", async () => {
    // 준비: 민트·발행사 토큰계정·투자자 토큰계정
    // ... (생략)
    let failed = false;
    try {
      await program.methods
        .subscribe(new anchor.BN(3_000_000))
        .accounts({ /* ... */ })
        .rpc();
    } catch (e) {
      failed = true;
      assert.include(e.toString(), "RecipientKycRequired");
    }
    assert.isTrue(failed, "KYC 미완료 지갑으로 청약되면 안 된다");
  });

  it("한도를 넘는 청약은 거부된다", async () => {
    // 일반투자자 연 한도 1,000만 원, 이미 840만 원 투자 → 300만 원 청약은 실패
    let failed = false;
    try {
      await program.methods.subscribe(new anchor.BN(3_000_000)).accounts({}).rpc();
    } catch (e) {
      failed = true;
      assert.include(e.toString(), "RetailLimitExceeded");
    }
    assert.isTrue(failed);
  });

  it("만기 정산은 투자자에게 원리금을 지급하고 토큰을 소각한다", async () => {
    // 만기 시각을 넘긴 인보이스 준비 (테스트에서는 Clock을 조작하거나 due_at을 과거로)
    const before = await getAccount(provider.connection, investorUsdc);
    await program.methods
      .settleInvoice()
      .accounts({ /* escrow, feeVault, remainingAccounts */ })
      .remainingAccounts([
        { pubkey: investorToken, isWritable: true, isSigner: false },
        { pubkey: investorUsdc, isWritable: true, isSigner: false },
      ])
      .rpc();
    const after = await getAccount(provider.connection, investorUsdc);
    assert.equal(after.amount - before.amount, 3_000_000n);

    const inv = await program.account.invoiceReceipt.fetch(invoicePda);
    assert.deepEqual(inv.state, { settled: {} });
  });
});
