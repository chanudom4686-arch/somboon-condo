// Debt Restructure Plan Engine (Single Mode: Fixed Monthly Total Cap, Idempotent Installment Sync & Refund)
// Version 1.0

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Room, DebtRestructurePlan } from '@/types/condo';

/**
 * Hydrate rooms array with their active debt restructure plan (in-memory only).
 * IMPORTANT: Never spread a hydrated Room object directly into Supabase `.update()`.
 */
export function hydrateRoomsWithDebtPlans(
  rooms: Room[],
  activePlans: DebtRestructurePlan[]
): Room[] {
  const planMap: Record<string, DebtRestructurePlan> = {};
  (activePlans || []).forEach((p) => {
    if (p && p.room_no && p.status === 'active') {
      planMap[p.room_no] = p;
    }
  });
  return (rooms || []).map((r) => ({
    ...r,
    active_debt_plan: planMap[r.room_no] || null,
  }));
}

export interface SyncBillDebtDeductionParams {
  roomNo: string;
  period: string;
  planId: string;
  regularBillTotal: number;
  debtInstallmentDue: number;
  newCumulativePaid: number;
  createdBy?: string;
}

export interface SyncBillDebtDeductionResult {
  committed: boolean;
  deductedDelta: number;
  totalDebtPaidForPeriod: number;
  balanceBefore: number;
  balanceAfter: number;
  planCompleted: boolean;
}

/**
 * Synchronize debt principal reduction for a billing period based on cumulative paid amount.
 * Allocation Rule: Regular bill (+ late fee) is settled FIRST; any remaining amount reduces debt principal.
 * Idempotent: calculates delta against net (installment_paid - refund_cancel) in debt_plan_ledger for (plan_id, period).
 */
export async function syncBillDebtDeduction(
  supabase: SupabaseClient,
  params: SyncBillDebtDeductionParams
): Promise<SyncBillDebtDeductionResult> {
  const {
    roomNo,
    period,
    planId,
    regularBillTotal,
    debtInstallmentDue,
    newCumulativePaid,
    createdBy = 'admin',
  } = params;

  const safeRegular = Math.max(0, Number(regularBillTotal) || 0);
  const safeDue = Math.max(0, Number(debtInstallmentDue) || 0);
  const safePaid = Math.max(0, Number(newCumulativePaid) || 0);

  if (!planId || safeDue <= 0) {
    return {
      committed: false,
      deductedDelta: 0,
      totalDebtPaidForPeriod: 0,
      balanceBefore: 0,
      balanceAfter: 0,
      planCompleted: false,
    };
  }

  try {
    // 1. Fetch live plan & existing ledger entries for (planId, period)
    const [{ data: livePlan, error: planErr }, { data: periodLedger, error: ledgerErr }] = await Promise.all([
      supabase
        .from('debt_restructure_plans')
        .select('*')
        .eq('id', planId)
        .maybeSingle(),
      supabase
        .from('debt_plan_ledger')
        .select('entry_type, amount')
        .eq('plan_id', planId)
        .eq('ref_period', period)
        .in('entry_type', ['installment_paid', 'refund_cancel']),
    ]);

    if (planErr) throw planErr;
    if (ledgerErr) throw ledgerErr;
    if (!livePlan) {
      return {
        committed: false,
        deductedDelta: 0,
        totalDebtPaidForPeriod: 0,
        balanceBefore: 0,
        balanceAfter: 0,
        planCompleted: false,
      };
    }

    let alreadyDeductedForPeriod = 0;
    (periodLedger || []).forEach((row) => {
      const amt = Math.abs(Number(row.amount) || 0);
      if (row.entry_type === 'installment_paid') alreadyDeductedForPeriod += amt;
      if (row.entry_type === 'refund_cancel') alreadyDeductedForPeriod -= amt;
    });
    alreadyDeductedForPeriod = Math.max(0, Number(alreadyDeductedForPeriod.toFixed(2)));

    const targetDebtPaid = Math.min(
      safeDue,
      Math.max(0, Number((safePaid - safeRegular).toFixed(2)))
    );
    const delta = Number((targetDebtPaid - alreadyDeductedForPeriod).toFixed(2));
    const liveRemaining = Math.max(0, Number(livePlan.remaining_debt_amount) || 0);
    const balanceBefore = Number((liveRemaining + alreadyDeductedForPeriod).toFixed(2));

    if (delta <= 0) {
      // Nothing new to deduct; ensure snapshot columns on meter_logs stay accurate
      const balanceAfter = Number(liveRemaining.toFixed(2));
      await supabase
        .from('meter_logs')
        .update({
          debt_plan_id: planId,
          debt_installment_due: safeDue,
          debt_installment_paid: alreadyDeductedForPeriod,
          debt_balance_before: balanceBefore,
          debt_balance_after: balanceAfter,
          debt_deduction_committed: alreadyDeductedForPeriod > 0,
        })
        .eq('period', period)
        .eq('room_no', roomNo);

      return {
        committed: false,
        deductedDelta: 0,
        totalDebtPaidForPeriod: alreadyDeductedForPeriod,
        balanceBefore,
        balanceAfter,
        planCompleted: livePlan.status === 'completed',
      };
    }

    // 2. Apply deduction safely capped at live remaining balance
    const actualDelta = Math.min(liveRemaining, delta);
    const newRemaining = Math.max(0, Number((liveRemaining - actualDelta).toFixed(2)));
    const newStatus = newRemaining <= 0 ? 'completed' : livePlan.status;
    const totalDebtPaidForPeriod = Number((alreadyDeductedForPeriod + actualDelta).toFixed(2));
    const nowIso = new Date().toISOString();

    const { error: updPlanErr } = await supabase
      .from('debt_restructure_plans')
      .update({
        remaining_debt_amount: newRemaining,
        status: newStatus,
        updated_at: nowIso,
      })
      .eq('id', planId);

    if (updPlanErr) throw updPlanErr;

    const { error: insLedgerErr } = await supabase.from('debt_plan_ledger').insert({
      plan_id: planId,
      room_no: roomNo,
      ref_period: period,
      entry_type: 'installment_paid',
      amount: -actualDelta,
      balance_after: newRemaining,
      note: `หักยอดค้างจากบิลรอบ ${period} (${actualDelta.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท)`,
      created_by: createdBy,
    });

    if (insLedgerErr) throw insLedgerErr;

    const { error: updLogErr } = await supabase
      .from('meter_logs')
      .update({
        debt_plan_id: planId,
        debt_installment_due: safeDue,
        debt_installment_paid: totalDebtPaidForPeriod,
        debt_balance_before: balanceBefore,
        debt_balance_after: newRemaining,
        debt_deduction_committed: true,
      })
      .eq('period', period)
      .eq('room_no', roomNo);

    if (updLogErr) throw updLogErr;

    return {
      committed: true,
      deductedDelta: actualDelta,
      totalDebtPaidForPeriod,
      balanceBefore,
      balanceAfter: newRemaining,
      planCompleted: newStatus === 'completed',
    };
  } catch (err) {
    console.error(`[debtPlan] syncBillDebtDeduction failed (${roomNo}, ${period}):`, err);
    throw err;
  }
}

export interface RefundBillDebtDeductionParams {
  roomNo: string;
  period: string;
  createdBy?: string;
}

/**
 * Reverse any net-committed debt installment deductions for (roomNo, period) when cancelling a payment.
 * Idempotent: only refunds un-refunded net amounts found in debt_plan_ledger.
 */
export async function refundBillDebtDeduction(
  supabase: SupabaseClient,
  params: RefundBillDebtDeductionParams
): Promise<{ refunded: boolean; amount: number }> {
  const { roomNo, period, createdBy = 'admin' } = params;

  try {
    const { data: ledgerRows, error: fetchErr } = await supabase
      .from('debt_plan_ledger')
      .select('plan_id, entry_type, amount')
      .eq('room_no', roomNo)
      .eq('ref_period', period)
      .in('entry_type', ['installment_paid', 'refund_cancel']);

    if (fetchErr) throw fetchErr;

    const netByPlan: Record<string, number> = {};
    (ledgerRows || []).forEach((row) => {
      const pid = row.plan_id;
      const amt = Math.abs(Number(row.amount) || 0);
      if (!netByPlan[pid]) netByPlan[pid] = 0;
      if (row.entry_type === 'installment_paid') netByPlan[pid] += amt;
      if (row.entry_type === 'refund_cancel') netByPlan[pid] -= amt;
    });

    let totalRefunded = 0;
    const nowIso = new Date().toISOString();

    for (const [planId, rawNet] of Object.entries(netByPlan)) {
      const netPaid = Math.max(0, Number(rawNet.toFixed(2)));
      if (netPaid <= 0) continue;

      const { data: livePlan, error: planErr } = await supabase
        .from('debt_restructure_plans')
        .select('remaining_debt_amount, status')
        .eq('id', planId)
        .maybeSingle();

      if (planErr) throw planErr;
      if (!livePlan) continue;

      const newRemaining = Number(((Number(livePlan.remaining_debt_amount) || 0) + netPaid).toFixed(2));
      const nextStatus = livePlan.status === 'completed' ? 'active' : livePlan.status;

      const { error: updPlanErr } = await supabase
        .from('debt_restructure_plans')
        .update({
          remaining_debt_amount: newRemaining,
          status: nextStatus,
          updated_at: nowIso,
        })
        .eq('id', planId);

      if (updPlanErr) throw updPlanErr;

      const { error: insLedgerErr } = await supabase.from('debt_plan_ledger').insert({
        plan_id: planId,
        room_no: roomNo,
        ref_period: period,
        entry_type: 'refund_cancel',
        amount: netPaid,
        balance_after: newRemaining,
        note: `คืนยอดหนี้จากการยกเลิกการชำระรอบบิล ${period} (+${netPaid.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท)`,
        created_by: createdBy,
      });

      if (insLedgerErr) throw insLedgerErr;
      totalRefunded += netPaid;
    }

    await supabase
      .from('meter_logs')
      .update({
        debt_installment_paid: 0,
        debt_deduction_committed: false,
      })
      .eq('period', period)
      .eq('room_no', roomNo);

    return {
      refunded: totalRefunded > 0,
      amount: Number(totalRefunded.toFixed(2)),
    };
  } catch (err) {
    console.error(`[debtPlan] refundBillDebtDeduction failed (${roomNo}, ${period}):`, err);
    throw err;
  }
}
