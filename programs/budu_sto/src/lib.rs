//! BUDU — 부산항 인보이스 STO (Busan Blockchain Hackathon 2026, Track 01)
//!
//! 부산항 배후단지 물류기업의 외상 인보이스를 Token-2022 증권토큰으로 유동화한다.
//! - 발행: 3중 대조(전자세금계산서·B/L·터미널 반출입) 결과 해시와 신용점수를 온체인에 고정
//! - 청약: 1차 청약도 TransferHook을 통과해야 성립 (KYC·한도·보유상한 강제)
//! - 정산: 화주 대금(USDC)을 에스크로 PDA에서 받아 투자자별 원리금 지급 후 토큰 소각
//!
//! 상태: 해커톤 프로토타입. `anchor build` 미실시·감사 미실시.
//! 데모데이 전에 (1) 민트 익스텐션 초기화 스크립트, (2) 정산 배치(compute budget),
//! (3) 훅 계정 검증 최적화를 마무리해야 한다.

use anchor_lang::prelude::*;
use anchor_lang::system_program::{self, Transfer as SolTransfer};
use anchor_spl::token_interface::{
    self, Burn, Mint, MintTo, TokenAccount, TokenInterface, TransferChecked,
};

declare_id!("11111111111111111111111111111111"); // placeholder — anchor keys list로 교체

pub const SECONDS_PER_DAY: i64 = 86_400;
pub const BPS: u64 = 10_000;
pub const TOKEN_UNIT: u64 = 10_000; // 1 토큰 = 10,000원 액면

pub const CHECK_TAX: u8 = 0b001;
pub const CHECK_BL: u8 = 0b010;
pub const CHECK_TERMINAL: u8 = 0b100;
pub const CHECK_ALL: u8 = CHECK_TAX | CHECK_BL | CHECK_TERMINAL;

#[program]
pub mod budu_sto {
    use super::*;

    /// 플랫폼 관리자: 규제 파라미터 초기화
    pub fn init_compliance(ctx: Context<InitCompliance>, args: ComplianceArgs) -> Result<()> {
        let cfg = &mut ctx.accounts.config;
        cfg.admin = ctx.accounts.admin.key();
        cfg.kyc_required = args.kyc_required;
        cfg.retail_annual_limit = args.retail_annual_limit;
        cfg.holder_cap_bps = args.holder_cap_bps;
        cfg.lockup_seconds = args.lockup_seconds;
        cfg.paused = false;
        Ok(())
    }

    /// 물류기업 등록 (사업자번호는 해시로만 저장)
    pub fn register_issuer(ctx: Context<RegisterIssuer>, args: IssuerArgs) -> Result<()> {
        let issuer = &mut ctx.accounts.issuer;
        issuer.authority = ctx.accounts.authority.key();
        issuer.business_no_hash = args.business_no_hash;
        issuer.settlement_vault = args.settlement_vault;
        issuer.tier = args.tier;
        issuer.settled_ontime = 0;
        issuer.settled_late = 0;
        Ok(())
    }

    /// 인보이스 발행 준비: 원본 해시와 3중 대조 결과를 고정한다.
    /// 민트(Token-2022 + 익스텐션 4종)는 플랫폼 스크립트가 만들고 주소만 등록한다.
    pub fn create_invoice(ctx: Context<CreateInvoice>, args: InvoiceArgs) -> Result<()> {
        require!(args.checks == CHECK_ALL, BuduError::VerificationIncomplete);
        require!(args.due_at > args.issued_at, BuduError::InvalidMaturity);
        require!(args.face_amount % TOKEN_UNIT == 0, BuduError::TokenUnitMismatch);
        require!(
            args.mint.key() != Pubkey::default(),
            BuduError::MintNotConfigured
        );

        let inv = &mut ctx.accounts.invoice;
        inv.issuer = ctx.accounts.issuer.key();
        inv.mint = args.mint;
        inv.escrow = ctx.accounts.escrow.key();
        inv.face_amount = args.face_amount;
        inv.discount_bps = args.discount_bps;
        inv.issued_at = args.issued_at;
        inv.due_at = args.due_at;
        inv.document_hash = args.document_hash;
        inv.checks = args.checks;
        inv.credit_score = 0;
        inv.subscribed = 0;
        inv.burned = 0;
        inv.state = InvoiceState::Verified;

        emit!(InvoiceCreated {
            invoice: inv.key(),
            issuer: inv.issuer,
            face_amount: inv.face_amount,
            due_at: inv.due_at,
        });
        Ok(())
    }

    /// 신용 점수 산정 결과 기록 (오프체인 스코어카드 → 온체인 고정)
    pub fn score_invoice(ctx: Context<ScoreInvoice>, score: u16) -> Result<()> {
        require!(score <= 1000, BuduError::InvalidScore);
        let inv = &mut ctx.accounts.invoice;
        require!(inv.state == InvoiceState::Verified, BuduError::InvalidState);
        inv.credit_score = score;
        Ok(())
    }

    /// 청약 개시 — 발행사가 보유한 토큰을 투자자에게 넘길 수 있게 된다.
    pub fn open_subscription(ctx: Context<MutateInvoice>) -> Result<()> {
        let inv = &mut ctx.accounts.invoice;
        require!(inv.state == InvoiceState::Verified, BuduError::InvalidState);
        require!(inv.credit_score > 0, BuduError::NotScored);
        inv.state = InvoiceState::Open;
        Ok(())
    }

    /// 청약: 투자자는 할인된 매입가를 USDC로 내고, 증권토큰을 받는다.
    /// 토큰 이동은 TransferHook을 통과하므로 자격·한도 검사가 함께 실행된다.
    pub fn subscribe(ctx: Context<Subscribe>, face_amount: u64) -> Result<()> {
        let cfg = &ctx.accounts.config;
        require!(!cfg.paused, BuduError::Paused);

        let inv = &mut ctx.accounts.invoice;
        require!(inv.state == InvoiceState::Open, BuduError::InvalidState);
        require!(face_amount > 0 && face_amount % TOKEN_UNIT == 0, BuduError::TokenUnitMismatch);
        require!(
            inv.subscribed + face_amount <= inv.face_amount,
            BuduError::SubscriptionOverflow
        );

        let price = price_of(inv, face_amount)?;
        require!(ctx.accounts.investor_payment.amount >= price, BuduError::InsufficientPayment);

        // 1) 대금: 투자자 USDC → 발행사 정산 계좌
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.investor_payment.to_account_info(),
                    mint: ctx.accounts.payment_mint.to_account_info(),
                    to: ctx.accounts.issuer_payment.to_account_info(),
                    authority: ctx.accounts.investor.to_account_info(),
                },
            ),
            price,
            ctx.accounts.payment_mint.decimals,
        )?;

        // 2) 증권토큰: 발행사 → 투자자 (훅이 자격·한도 검증)
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.issuer_token.to_account_info(),
                    mint: ctx.accounts.security_mint.to_account_info(),
                    to: ctx.accounts.investor_token.to_account_info(),
                    authority: ctx.accounts.issuer.to_account_info(),
                },
            ),
            face_amount / TOKEN_UNIT,
            0,
        )?;

        inv.subscribed += face_amount;

        let rec = &mut ctx.accounts.investor_record;
        rec.owner = ctx.accounts.investor.key();
        rec.ytd_invested = rec.ytd_invested.checked_add(face_amount).ok_or(BuduError::MathOverflow)?;

        if inv.subscribed == inv.face_amount {
            inv.state = InvoiceState::Funded;
        }

        emit!(Subscribed {
            invoice: inv.key(),
            investor: rec.owner,
            face_amount,
            price,
        });
        Ok(())
    }

    /// 정산: 만기 도래 후 화주 대금(에스크로)으로 투자자별 원리금을 지급한다.
    /// 투자자는 remaining_accounts로 넘긴다(토큰계정, USDC계정 순). compute budget 안에서 배치 처리.
    pub fn settle_invoice<'info>(ctx: Context<'_, '_, 'info, 'info, SettleInvoice<'info>>) -> Result<()> {
        let inv = &mut ctx.accounts.invoice;
        require!(inv.state == InvoiceState::Funded || inv.state == InvoiceState::Open, BuduError::InvalidState);

        let now = Clock::get()?.unix_timestamp;
        require!(now >= inv.due_at || ctx.accounts.admin.key() == ctx.accounts.config.admin, BuduError::NotMatured);

        let remaining = ctx.remaining_accounts;
        require!(remaining.len() % 2 == 0, BuduError::BadSettlementAccounts);

        let escrow_balance = ctx.accounts.escrow.amount;
        require!(
            escrow_balance >= inv.subscribed + platform_fee(inv.subscribed),
            BuduError::EscrowUnderfunded
        );

        let mut paid: u64 = 0;
        let mut i = 0;
        while i < remaining.len() {
            let token_acc = &remaining[i];
            let usdc_acc = &remaining[i + 1];
            let tokens = token_interface::TokenAccount::try_deserialize(&mut &token_acc.data.borrow()[..])?;
            if tokens.amount > 0 {
                let payout = tokens.amount * TOKEN_UNIT;
                token_interface::transfer_checked(
                    CpiContext::new(
                        ctx.accounts.payment_program.to_account_info(),
                        TransferChecked {
                            from: ctx.accounts.escrow.to_account_info(),
                            mint: ctx.accounts.payment_mint.to_account_info(),
                            to: usdc_acc.clone(),
                            authority: ctx.accounts.escrow_authority.to_account_info(),
                        },
                    )
                    .with_signer(&[&[b"escrow", inv.key().as_ref(), &[ctx.bumps.escrow_authority]]]),
                    payout,
                    ctx.accounts.payment_mint.decimals,
                )?;
                paid += payout;
            }
            i += 2;
        }

        // 수수료는 발행사 정산 계좌로
        let fee = platform_fee(inv.subscribed);
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.payment_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.escrow.to_account_info(),
                    mint: ctx.accounts.payment_mint.to_account_info(),
                    to: ctx.accounts.fee_vault.to_account_info(),
                    authority: ctx.accounts.escrow_authority.to_account_info(),
                },
            )
            .with_signer(&[&[b"escrow", inv.key().as_ref(), &[ctx.bumps.escrow_authority]]]),
            fee,
            ctx.accounts.payment_mint.decimals,
        )?;

        inv.state = InvoiceState::Settled;

        let issuer = &mut ctx.accounts.issuer;
        issuer.settled_ontime += 1;

        emit!(Settled {
            invoice: inv.key(),
            paid,
            fee,
            at: now,
        });
        Ok(())
    }

    /// 토큰 소각: 상환 완료된 증권토큰을 PermanentDelegate 권한으로 전량 소각한다.
    pub fn burn_settled(ctx: Context<BurnSettled>, amount_tokens: u64) -> Result<()> {
        let inv = &mut ctx.accounts.invoice;
        require!(inv.state == InvoiceState::Settled, BuduError::InvalidState);
        require!(ctx.accounts.delegate.key() == inv.issuer, BuduError::BadDelegate);

        token_interface::burn(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Burn {
                    mint: ctx.accounts.mint.to_account_info(),
                    from: ctx.accounts.holder_token.to_account_info(),
                    authority: ctx.accounts.delegate.to_account_info(),
                },
            ),
            amount_tokens,
        )?;
        inv.burned = inv.burned.saturating_add(amount_tokens * TOKEN_UNIT);
        Ok(())
    }

    /// KYC·투자자 등급 갱신 (KYC 제공자 또는 관리자)
    pub fn update_investor(
        ctx: Context<UpdateInvestor>,
        kyc: bool,
        grade: Grade,
        annual_limit: u64,
    ) -> Result<()> {
        let rec = &mut ctx.accounts.record;
        rec.owner = ctx.accounts.wallet.key();
        rec.kyc = kyc;
        rec.grade = grade;
        rec.annual_limit = annual_limit;
        Ok(())
    }

    /// Token-2022 TransferHook — 모든 전송이 여기를 지난다.
    /// 실패하면 트랜잭션 전체가 되돌아가므로 우회 경로가 없다.
    #[interface(spl_transfer_hook_interface::execute)]
    pub fn transfer_hook(ctx: Context<TransferHook>, amount: u64) -> Result<()> {
        let cfg = &ctx.accounts.config;
        if cfg.paused {
            return err!(BuduError::Paused);
        }

        let src = &ctx.accounts.source_record;
        let dst = &ctx.accounts.destination_record;

        // 1) 자격
        if cfg.kyc_required {
            require!(src.kyc, BuduError::SenderKycRequired);
            require!(dst.kyc, BuduError::RecipientKycRequired);
        }

        // 2) 일반투자자 연간 한도
        if dst.grade == Grade::Retail {
            let limit = if dst.annual_limit == 0 { cfg.retail_annual_limit } else { dst.annual_limit };
            require!(
                dst.ytd_invested.saturating_add(amount) <= limit,
                BuduError::RetailLimitExceeded
            );
        }

        // 3) 단일 투자자 보유 상한 (민트 총공급 대비)
        let cap = ctx
            .accounts
            .mint
            .supply
            .checked_mul(cfg.holder_cap_bps as u64)
            .ok_or(BuduError::MathOverflow)?
            / BPS;
        require!(
            ctx.accounts.destination.amount.saturating_add(amount) <= cap,
            BuduError::HolderCapExceeded
        );

        // 4) 락업: 발행사(인수인)에서 나가는 전송은 발행 후 N일간 금지
        let inv = &ctx.accounts.invoice;
        if src.owner == inv.issuer {
            let unlock = inv.issued_at + cfg.lockup_seconds;
            require!(Clock::get()?.unix_timestamp >= unlock, BuduError::LockupActive);
        }

        Ok(())
    }
}

// ---------------------------------------------------------------- helpers

/// 매입가 = 액면 × (1 − 연할인율 × 잔여일/365)
pub fn price_of(inv: &InvoiceReceipt, face: u64) -> Result<u64> {
    let now = Clock::get()?.unix_timestamp;
    let days = ((inv.due_at - now).max(0) / SECONDS_PER_DAY) as u128;
    let discount = (face as u128)
        .checked_mul(inv.discount_bps as u128).ok_or(BuduError::MathOverflow)?
        .checked_mul(days).ok_or(BuduError::MathOverflow)?
        / (BPS as u128 * 365);
    let price = (face as u128).saturating_sub(discount);
    Ok(price as u64)
}

pub fn platform_fee(face: u64) -> u64 {
    face.saturating_mul(30) / BPS // 0.3%
}

// ---------------------------------------------------------------- state

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum InvoiceState {
    Draft,
    Verified,
    Open,
    Funded,
    Settled,
    Defaulted,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum Grade {
    Retail,
    Professional,
}

#[account]
#[derive(InitSpace)]
pub struct ComplianceConfig {
    pub admin: Pubkey,
    pub kyc_required: bool,
    pub retail_annual_limit: u64,
    pub holder_cap_bps: u16,
    pub lockup_seconds: i64,
    pub paused: bool,
}

#[account]
#[derive(InitSpace)]
pub struct IssuerRecord {
    pub authority: Pubkey,
    pub business_no_hash: [u8; 32],
    pub settlement_vault: Pubkey,
    pub tier: u8,
    pub settled_ontime: u32,
    pub settled_late: u32,
}

#[account]
#[derive(InitSpace)]
pub struct InvoiceReceipt {
    pub issuer: Pubkey,
    pub mint: Pubkey,
    pub escrow: Pubkey,
    pub face_amount: u64,
    pub discount_bps: u16,
    pub issued_at: i64,
    pub due_at: i64,
    pub document_hash: [u8; 32],
    pub checks: u8,
    pub credit_score: u16,
    pub subscribed: u64,
    pub burned: u64,
    pub state: InvoiceState,
}

#[account]
#[derive(InitSpace)]
pub struct InvestorRecord {
    pub owner: Pubkey,
    pub kyc: bool,
    pub grade: Grade,
    pub annual_limit: u64,
    pub ytd_invested: u64,
}

// ---------------------------------------------------------------- args

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ComplianceArgs {
    pub kyc_required: bool,
    pub retail_annual_limit: u64,
    pub holder_cap_bps: u16,
    pub lockup_seconds: i64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct IssuerArgs {
    pub business_no_hash: [u8; 32],
    pub settlement_vault: Pubkey,
    pub tier: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct InvoiceArgs {
    pub face_amount: u64,
    pub discount_bps: u16,
    pub issued_at: i64,
    pub due_at: i64,
    pub document_hash: [u8; 32],
    pub checks: u8,
    pub mint: Pubkey,
}

// ---------------------------------------------------------------- accounts

#[derive(Accounts)]
pub struct InitCompliance<'info> {
    #[account(init, payer = admin, space = 8 + ComplianceConfig::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, ComplianceConfig>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RegisterIssuer<'info> {
    #[account(init, payer = authority, space = 8 + IssuerRecord::INIT_SPACE,
        seeds = [b"issuer", authority.key().as_ref()], bump)]
    pub issuer: Account<'info, IssuerRecord>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(args: InvoiceArgs)]
pub struct CreateInvoice<'info> {
    #[account(init, payer = authority, space = 8 + InvoiceReceipt::INIT_SPACE,
        seeds = [b"invoice", args.document_hash.as_ref()], bump)]
    pub invoice: Account<'info, InvoiceReceipt>,
    #[account(seeds = [b"issuer", authority.key().as_ref()], bump, has_one = authority)]
    pub issuer: Account<'info, IssuerRecord>,
    /// 화주 대금이 들어오는 프로그램 소유 USDC 계정
    #[account(seeds = [b"escrow", args.document_hash.as_ref()], bump)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ScoreInvoice<'info> {
    #[account(mut, has_one = issuer)]
    pub invoice: Account<'info, InvoiceReceipt>,
    pub issuer: Account<'info, IssuerRecord>,
    #[account(constraint = admin.key() == config.admin)]
    pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump)]
    pub config: Account<'info, ComplianceConfig>,
}

#[derive(Accounts)]
pub struct MutateInvoice<'info> {
    #[account(mut, has_one = issuer)]
    pub invoice: Account<'info, InvoiceReceipt>,
    #[account(has_one = authority)]
    pub issuer: Account<'info, IssuerRecord>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct Subscribe<'info> {
    #[account(mut)]
    pub invoice: Account<'info, InvoiceReceipt>,
    #[account(mut)]
    pub issuer: Account<'info, IssuerRecord>,
    #[account(seeds = [b"config"], bump)]
    pub config: Account<'info, ComplianceConfig>,

    #[account(mut)]
    pub investor: Signer<'info>,
    #[account(init_if_needed, payer = investor, space = 8 + InvestorRecord::INIT_SPACE,
        seeds = [b"investor", investor.key().as_ref()], bump)]
    pub investor_record: Account<'info, InvestorRecord>,

    #[account(mut, token::mint = payment_mint, token::authority = investor)]
    pub investor_payment: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub issuer_payment: InterfaceAccount<'info, TokenAccount>,
    pub payment_mint: InterfaceAccount<'info, Mint>,

    #[account(mut, token::mint = security_mint)]
    pub issuer_token: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = security_mint, token::authority = investor)]
    pub investor_token: InterfaceAccount<'info, TokenAccount>,
    pub security_mint: InterfaceAccount<'info, Mint>,

    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SettleInvoice<'info> {
    #[account(mut)]
    pub invoice: Account<'info, InvoiceReceipt>,
    #[account(mut, has_one = authority)]
    pub issuer: Account<'info, IssuerRecord>,
    pub authority: Signer<'info>,
    #[account(seeds = [b"config"], bump)]
    pub config: Account<'info, ComplianceConfig>,

    #[account(mut)]
    pub escrow: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: PDA signer for escrow
    #[account(seeds = [b"escrow", invoice.key().as_ref()], bump)]
    pub escrow_authority: UncheckedAccount<'info>,
    #[account(mut)]
    pub fee_vault: InterfaceAccount<'info, TokenAccount>,
    pub payment_mint: InterfaceAccount<'info, Mint>,
    pub payment_program: Interface<'info, TokenInterface>,

    /// CHECK: admin 또는 권한자
    pub admin: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct BurnSettled<'info> {
    #[account(mut)]
    pub invoice: Account<'info, InvoiceReceipt>,
    #[account(mut, address = invoice.mint)]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut)]
    pub holder_token: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: 발행사(permanent delegate)
    pub delegate: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct UpdateInvestor<'info> {
    #[account(init_if_needed, payer = provider, space = 8 + InvestorRecord::INIT_SPACE,
        seeds = [b"investor", wallet.key().as_ref()], bump)]
    pub record: Account<'info, InvestorRecord>,
    /// CHECK: 대상 지갑
    pub wallet: UncheckedAccount<'info>,
    #[account(mut)]
    pub provider: Signer<'info>,
    #[account(constraint = provider.key() == config.admin @ BuduError::Unauthorized)]
    pub config: Account<'info, ComplianceConfig>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TransferHook<'info> {
    #[account(token::mint = mint)]
    pub source: InterfaceAccount<'info, TokenAccount>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(token::mint = mint)]
    pub destination: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: 토큰 프로그램이 검증
    pub owner: UncheckedAccount<'info>,
    /// CHECK: Transfer Hook AccountMetaList
    pub extra_account_meta_list: UncheckedAccount<'info>,
    #[account(seeds = [b"config"], bump)]
    pub config: Account<'info, ComplianceConfig>,
    #[account(seeds = [b"investor", source.owner.as_ref()], bump)]
    pub source_record: Account<'info, InvestorRecord>,
    #[account(seeds = [b"investor", destination.owner.as_ref()], bump)]
    pub destination_record: Account<'info, InvestorRecord>,
    #[account(seeds = [b"invoice", invoice.document_hash.as_ref()], bump)]
    pub invoice: Account<'info, InvoiceReceipt>,
    pub token_program: Program<'info, anchor_spl::token_2022::Token2022>,
}

// ---------------------------------------------------------------- events

#[event]
pub struct InvoiceCreated {
    pub invoice: Pubkey,
    pub issuer: Pubkey,
    pub face_amount: u64,
    pub due_at: i64,
}

#[event]
pub struct Subscribed {
    pub invoice: Pubkey,
    pub investor: Pubkey,
    pub face_amount: u64,
    pub price: u64,
}

#[event]
pub struct Settled {
    pub invoice: Pubkey,
    pub paid: u64,
    pub fee: u64,
    pub at: i64,
}

// ---------------------------------------------------------------- errors

#[error_code]
pub enum BuduError {
    #[msg("3중 대조가 완료되지 않았습니다")] VerificationIncomplete,
    #[msg("만기일이 발행일보다 빠릅니다")] InvalidMaturity,
    #[msg("토큰 단위(1만 원)에 맞지 않는 금액입니다")] TokenUnitMismatch,
    #[msg("민트가 설정되지 않았습니다")] MintNotConfigured,
    #[msg("신용 점수는 0~1000입니다")] InvalidScore,
    #[msg("인보이스 상태가 올바르지 않습니다")] InvalidState,
    #[msg("신용 점수가 없습니다")] NotScored,
    #[msg("청약 한도를 초과했습니다")] SubscriptionOverflow,
    #[msg("대금이 부족합니다")] InsufficientPayment,
    #[msg("계산 오버플로")] MathOverflow,
    #[msg("만기 전에는 정산할 수 없습니다")] NotMatured,
    #[msg("에스크로 잔액이 부족합니다")] EscrowUnderfunded,
    #[msg("정산 계정 목록이 올바르지 않습니다")] BadSettlementAccounts,
    #[msg("발행사만 소각할 수 있습니다")] BadDelegate,
    #[msg("권한이 없습니다")] Unauthorized,
    #[msg("운영이 일시 중지되었습니다")] Paused,
    #[msg("보내는 지갑의 KYC가 없습니다")] SenderKycRequired,
    #[msg("받는 지갑의 KYC가 없습니다")] RecipientKycRequired,
    #[msg("일반투자자 연간 한도를 초과했습니다")] RetailLimitExceeded,
    #[msg("단일 투자자 보유 한도를 초과했습니다")] HolderCapExceeded,
    #[msg("발행 후 전매 제한 기간입니다")] LockupActive,
}
