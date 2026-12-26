// Wallet Commit & Refund Engine (Idempotent 2-pocket prepaid + contribution deductions)
// Version 2.33

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Room } from '@/types/condo';

export interface CommitBillDeductionsParams {
  room: Pick<Room, 'room_no'>;
  period: string;
  contributionDeducted: number;
  commonFeePrepaidDeducted: number;
  prepaidDeducted: number;
  createdBy?: string;
}

export interface WalletActionResult {
  committed: boolean;
  skippedReason?: string;
  deducted?: {
    contribution: number;
    commonFeePrepaid: number;
    prepaid: number;
  };
}

/**
 * Commit bill wallet deductions against live DB room balances and log into wallet_ledger.
 * Idempotent: skips if meter_logs.wallet_deduction_committed is already true
 * or if wallet_ledger already contains a deduction row for (room_no, period).
 */
export async function commitBillWalletDeductions(
  supabase: SupabaseClient,
  params: CommitBillDeductionsParams
): Promise<WalletActionResult> {
  const { room, period, createdBy = 'admin' } = params;
  const wantContrib = Math.max(0, Number(params.contributionDeducted) || 0);
  const wantCommonFeePrepaid = Math.max(0, Number(params.commonFeePrepaidDeducted) || 0);
  const wantPrepaid = Math.max(0, Number(params.prepaidDeducted) || 0);

  if (wantContrib === 0 && wantCommonFeePrepaid === 0 && wantPrepaid === 0) {
    return { committed: false, skippedReason: 'no_deduction' };
  }

  try {
    // 1. Idempotency check on meter_logs
    const { data: logRow, error: logCheckErr } = await supabase
      .from('meter_logs')
      .select('wallet_deduction_committed')
      .eq('period', period)
      .eq('room_no', room.room_no)
      .maybeSingle();

    if (logCheckErr) throw logCheckErr;
    if (logRow?.wallet_deduction_committed) {
      return { committed: false, skippedReason: 'already_committed_flag' };
    }

    // 2. Idempotency check on wallet_ledger
    const { data: existingDeductions, error: ledgerCheckErr } = await supabase
      .from('wallet_ledger')
      .select('wallet_type, amount')
      .eq('room_no', room.room_no)
      .eq('ref_period', period)
      .eq('entry_type', 'deduction');

    if (ledgerCheckErr) throw ledgerCheckErr;

    const { data: existingRefunds, error: refundCheckErr } = await supabase
      .from('wallet_ledger')
      .select('wallet_type, amount')
      .eq('room_no', room.room_no)
      .eq('ref_period', period)
      .eq('entry_type', 'refund');

    if (refundCheckErr) throw refundCheckErr;

    const netCommittedByType: Record<string, number> = {
      contribution: 0,
      common_fee_prepaid: 0,
      prepaid: 0,
    };
    (existingDeductions || []).forEach((row) => {
      netCommittedByType[row.wallet_type] =
        (netCommittedByType[row.wallet_type] || 0) + Math.abs(Number(row.amount) || 0);
    });
    (existingRefunds || []).forEach((row) => {
      netCommittedByType[row.wallet_type] =
        (netCommittedByType[row.wallet_type] || 0) - Math.abs(Number(row.amount) || 0);
    });

    if (
      netCommittedByType.contribution > 0 ||
      netCommittedByType.common_fee_prepaid > 0 ||
      netCommittedByType.prepaid > 0
    ) {
      // Already deducted in ledger — just sync flag on meter_logs
      await supabase
        .from('meter_logs')
        .update({ wallet_deduction_committed: true })
        .eq('period', period)
        .eq('room_no', room.room_no);
      return { committed: false, skippedReason: 'already_committed_ledger' };
    }

    // 3. Fetch live room wallet balances from DB (never rely on stale React state)
    const { data: liveRoom, error: roomFetchErr } = await supabase
      .from('rooms')
      .select('contribution_credit, common_fee_prepaid_credit, prepaid_credit')
      .eq('room_no', room.room_no)
      .single();

    if (roomFetchErr) throw roomFetchErr;

    const contribBefore = Math.max(0, Number(liveRoom.contribution_credit) || 0);
    const cfPrepaidBefore = Math.max(0, Number(liveRoom.common_fee_prepaid_credit) || 0);
    const prepaidBefore = Math.max(0, Number(liveRoom.prepaid_credit) || 0);

    const deductContrib = Math.min(contribBefore, wantContrib);
    const deductCfPrepaid = Math.min(cfPrepaidBefore, wantCommonFeePrepaid);
    const deductPrepaid = Math.min(prepaidBefore, wantPrepaid);

    const newContrib = Number((contribBefore - deductContrib).toFixed(2));
    const newCfPrepaid = Number((cfPrepaidBefore - deductCfPrepaid).toFixed(2));
    const newPrepaid = Number((prepaidBefore - deductPrepaid).toFixed(2));

    const nowIso = new Date().toISOString();

    // 4. Update room balances atomically in a single row update
    const { error: roomUpdErr } = await supabase
      .from('rooms')
      .update({
        contribution_credit: newContrib,
        common_fee_prepaid_credit: newCfPrepaid,
        prepaid_credit: newPrepaid,
        updated_at: nowIso,
      })
      .eq('room_no', room.room_no);

    if (roomUpdErr) throw roomUpdErr;

    // 5. Insert ledger rows
    const ledgerRows: Array<{
      room_no: string;
      wallet_type: 'contribution' | 'common_fee_prepaid' | 'prepaid';
      entry_type: 'deduction';
      amount: number;
      balance_after: number;
      ref_period: string;
      description_th: string;
      description_en: string;
      created_by: string;
    }> = [];

    if (deductContrib > 0) {
      ledgerRows.push({
        room_no: room.room_no,
        wallet_type: 'contribution',
        entry_type: 'deduction',
        amount: -deductContrib,
        balance_after: newContrib,
        ref_period: period,
        description_th: `หักเครดิตสมทบทุนรอบบิล ${period}`,
        description_en: `Contribution credit deduction for ${period}`,
        created_by: createdBy,
      });
    }

    if (deductCfPrepaid > 0) {
      ledgerRows.push({
        room_no: room.room_no,
        wallet_type: 'common_fee_prepaid',
        entry_type: 'deduction',
        amount: -deductCfPrepaid,
        balance_after: newCfPrepaid,
        ref_period: period,
        description_th: `หักค่าส่วนกลางล่วงหน้ารอบบิล ${period}`,
        description_en: `Common fee prepaid deduction for ${period}`,
        created_by: createdBy,
      });
    }

    if (deductPrepaid > 0) {
      ledgerRows.push({
        room_no: room.room_no,
        wallet_type: 'prepaid',
        entry_type: 'deduction',
        amount: -deductPrepaid,
        balance_after: newPrepaid,
        ref_period: period,
        description_th: `หักเงินฝากจ่ายบิลรอบบิล ${period}`,
        description_en: `Bill deposit deduction for ${period}`,
        created_by: createdBy,
      });
    }

    if (ledgerRows.length > 0) {
      const { error: ledgerInsErr } = await supabase.from('wallet_ledger').insert(ledgerRows);
      if (ledgerInsErr) throw ledgerInsErr;
    }

    // 6. Lock deduction flag on meter_logs
    const { error: logUpdErr } = await supabase
      .from('meter_logs')
      .update({
        contribution_deducted: deductContrib,
        common_fee_prepaid_deducted: deductCfPrepaid,
        prepaid_deducted: deductPrepaid,
        wallet_deduction_committed: true,
      })
      .eq('period', period)
      .eq('room_no', room.room_no);

    if (logUpdErr) throw logUpdErr;

    return {
      committed: true,
      deducted: {
        contribution: deductContrib,
        commonFeePrepaid: deductCfPrepaid,
        prepaid: deductPrepaid,
      },
    };
  } catch (err) {
    console.error(`[wallet] commitBillWalletDeductions failed (${room.room_no}, ${period}):`, err);
    throw err;
  }
}

export interface RefundBillDeductionsParams {
  roomNo: string;
  period: string;
  createdBy?: string;
}

/**
 * Reverse any net-committed wallet deductions for (roomNo, period) when cancelling a payment.
 * Idempotent: only refunds net un-refunded amounts found in wallet_ledger.
 */
export async function refundBillWalletDeductions(
  supabase: SupabaseClient,
  params: RefundBillDeductionsParams
): Promise<{ refunded: boolean; amounts: { contribution: number; commonFeePrepaid: number; prepaid: number } }> {
  const { roomNo, period, createdBy = 'admin' } = params;

  try {
    const [{ data: deductions, error: dedErr }, { data: refunds, error: refErr }] = await Promise.all([
      supabase
        .from('wallet_ledger')
        .select('wallet_type, amount')
        .eq('room_no', roomNo)
        .eq('ref_period', period)
        .eq('entry_type', 'deduction'),
      supabase
        .from('wallet_ledger')
        .select('wallet_type, amount')
        .eq('room_no', roomNo)
        .eq('ref_period', period)
        .eq('entry_type', 'refund'),
    ]);

    if (dedErr) throw dedErr;
    if (refErr) throw refErr;

    const netToRefund = {
      contribution: 0,
      common_fee_prepaid: 0,
      prepaid: 0,
    };

    (deductions || []).forEach((row) => {
      const k = row.wallet_type as keyof typeof netToRefund;
      if (k in netToRefund) {
        netToRefund[k] += Math.abs(Number(row.amount) || 0);
      }
    });
    (refunds || []).forEach((row) => {
      const k = row.wallet_type as keyof typeof netToRefund;
      if (k in netToRefund) {
        netToRefund[k] -= Math.abs(Number(row.amount) || 0);
      }
    });

    const refundContrib = Math.max(0, Number(netToRefund.contribution.toFixed(2)));
    const refundCfPrepaid = Math.max(0, Number(netToRefund.common_fee_prepaid.toFixed(2)));
    const refundPrepaid = Math.max(0, Number(netToRefund.prepaid.toFixed(2)));

    if (refundContrib === 0 && refundCfPrepaid === 0 && refundPrepaid === 0) {
      await supabase
        .from('meter_logs')
        .update({ wallet_deduction_committed: false })
        .eq('period', period)
        .eq('room_no', roomNo);
      return {
        refunded: false,
        amounts: { contribution: 0, commonFeePrepaid: 0, prepaid: 0 },
      };
    }

    const { data: liveRoom, error: roomFetchErr } = await supabase
      .from('rooms')
      .select('contribution_credit, common_fee_prepaid_credit, prepaid_credit')
      .eq('room_no', roomNo)
      .single();

    if (roomFetchErr) throw roomFetchErr;

    const newContrib = Number(((Number(liveRoom.contribution_credit) || 0) + refundContrib).toFixed(2));
    const newCfPrepaid = Number(((Number(liveRoom.common_fee_prepaid_credit) || 0) + refundCfPrepaid).toFixed(2));
    const newPrepaid = Number(((Number(liveRoom.prepaid_credit) || 0) + refundPrepaid).toFixed(2));

    const { error: roomUpdErr } = await supabase
      .from('rooms')
      .update({
        contribution_credit: newContrib,
        common_fee_prepaid_credit: newCfPrepaid,
        prepaid_credit: newPrepaid,
        updated_at: new Date().toISOString(),
      })
      .eq('room_no', roomNo);

    if (roomUpdErr) throw roomUpdErr;

    const refundRows: Array<{
      room_no: string;
      wallet_type: 'contribution' | 'common_fee_prepaid' | 'prepaid';
      entry_type: 'refund';
      amount: number;
      balance_after: number;
      ref_period: string;
      description_th: string;
      description_en: string;
      created_by: string;
    }> = [];

    if (refundContrib > 0) {
      refundRows.push({
        room_no: roomNo,
        wallet_type: 'contribution',
        entry_type: 'refund',
        amount: refundContrib,
        balance_after: newContrib,
        ref_period: period,
        description_th: `คืนเครดิตสมทบทุนจากการยกเลิกชำระรอบบิล ${period}`,
        description_en: `Contribution credit refunded from cancelled payment (${period})`,
        created_by: createdBy,
      });
    }
    if (refundCfPrepaid > 0) {
      refundRows.push({
        room_no: roomNo,
        wallet_type: 'common_fee_prepaid',
        entry_type: 'refund',
        amount: refundCfPrepaid,
        balance_after: newCfPrepaid,
        ref_period: period,
        description_th: `คืนค่าส่วนกลางล่วงหน้าจากการยกเลิกชำระรอบบิล ${period}`,
        description_en: `Common fee prepaid refunded from cancelled payment (${period})`,
        created_by: createdBy,
      });
    }
    if (refundPrepaid > 0) {
      refundRows.push({
        room_no: roomNo,
        wallet_type: 'prepaid',
        entry_type: 'refund',
        amount: refundPrepaid,
        balance_after: newPrepaid,
        ref_period: period,
        description_th: `คืนเงินฝากจ่ายบิลจากการยกเลิกชำระรอบบิล ${period}`,
        description_en: `Bill deposit refunded from cancelled payment (${period})`,
        created_by: createdBy,
      });
    }

    if (refundRows.length > 0) {
      const { error: refInsErr } = await supabase.from('wallet_ledger').insert(refundRows);
      if (refInsErr) throw refInsErr;
    }

    await supabase
      .from('meter_logs')
      .update({ wallet_deduction_committed: false })
      .eq('period', period)
      .eq('room_no', roomNo);

    return {
      refunded: true,
      amounts: {
        contribution: refundContrib,
        commonFeePrepaid: refundCfPrepaid,
        prepaid: refundPrepaid,
      },
    };
  } catch (err) {
    console.error(`[wallet] refundBillWalletDeductions failed (${roomNo}, ${period}):`, err);
    throw err;
  }
}
