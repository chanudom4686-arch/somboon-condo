// Billing calculation and formatting utilities
// Version 2.38 - 4-pocket wallet waterfall (owner_advance + deduct mode), Debt Restructure Plan & rename เงินระดมทุน

import {
  Room,
  MeterLog,
  CondoConfig,
  BillCalculationResult,
  DebtRestructurePlan,
  OwnerAdvanceDeductMode,
} from '../types/condo';

export interface SuggestedLateFeeResult {
  daysLate: number;
  dailyRate: number;
  dailyFeeTotal: number;
  rolloverMonths: number;
  rolloverInterestRate: number;
  rolloverInterestFee: number;
  totalSuggestedLateFee: number;
  formulaExplanation: string;
}

export interface EffectiveLateFeeResult {
  lateFee: number;
  isAutoApplied: boolean;
  isManualLocked: boolean;
  suggested: SuggestedLateFeeResult | null;
}

export function isPairedRoom(room: Pick<Room, 'room_no' | 'room_type'>): boolean {
  const rn = (room.room_no || '').trim();
  const rt = (room.room_type || '').trim();
  return rn.includes('-') || rt.includes('ห้องคู่');
}

export function isNormalRoomStatus(status?: string | null): boolean {
  const s = (status || '').trim();
  return !s || s === 'ปกติ' || s.toLowerCase() === 'normal';
}

export function getLateFeeLockKey(period: string, roomNo: string): string {
  return `${period}:${roomNo}`;
}

export function parseLateFeeManualLocks(raw?: string | null): Record<string, boolean> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, boolean>;
    }
    return {};
  } catch {
    return {};
  }
}

export function isLateFeeManuallyLocked(
  config: Partial<CondoConfig>,
  period: string,
  roomNo: string
): boolean {
  const locks = parseLateFeeManualLocks(config.LATE_FEE_MANUAL_LOCKS);
  return locks[getLateFeeLockKey(period, roomNo)] === true;
}

export function setLateFeeManualLockValue(
  raw: string | undefined | null,
  period: string,
  roomNo: string,
  locked: boolean
): string {
  const locks = { ...parseLateFeeManualLocks(raw) };
  const key = getLateFeeLockKey(period, roomNo);
  if (locked) {
    locks[key] = true;
  } else {
    delete locks[key];
  }
  return JSON.stringify(locks);
}

export function clampDayOfMonth(year: number, month1To12: number, day: number): number {
  const daysInMonth = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
  return Math.max(1, Math.min(Math.floor(day), daysInMonth));
}

export function parseCutoffTime(raw?: string | null): { hours: number; minutes: number; formatted: string } {
  const match = /^(\d{1,2}):(\d{2})$/.exec((raw || '').trim());
  if (!match) return { hours: 9, minutes: 0, formatted: '09:00' };
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (Number.isNaN(hours) || Number.isNaN(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return { hours: 9, minutes: 0, formatted: '09:00' };
  }
  return {
    hours,
    minutes,
    formatted: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`,
  };
}

export function bkkToUtcEpochMs(year: number, month1To12: number, day: number, hours: number, minutes: number): number {
  const clampedDay = clampDayOfMonth(year, month1To12, day);
  return Date.UTC(year, month1To12 - 1, clampedDay, hours - 7, minutes, 0);
}

export function getPeriodLateFeeSchedule(period: string, config: Partial<CondoConfig>) {
  const configuredDueDay = Math.max(1, Math.min(28, Number(config.BILL_DUE_DAY) || 10));
  const configuredStopDay = Math.max(2, Math.min(31, Number(config.LATE_FEE_STOP_DAY) || 28));
  const configuredCycleStartDay = Math.max(1, Math.min(31, Number(config.BILL_CYCLE_START_DAY) || 29));
  const cutoff = parseCutoffTime(config.LATE_FEE_CUTOFF_TIME);

  if ((period || '').trim() === '2026-12') {
    return {
      dueDay: 5,
      stopDay: 24,
      cycleStartDay: 25,
      rolloverDueDay: configuredDueDay,
      cutoffHours: 9,
      cutoffMinutes: 0,
      cutoffFormatted: '09:00',
      isLegacyDec2026: true,
    };
  }

  return {
    dueDay: configuredDueDay,
    stopDay: configuredStopDay,
    cycleStartDay: configuredCycleStartDay,
    rolloverDueDay: configuredDueDay,
    cutoffHours: cutoff.hours,
    cutoffMinutes: cutoff.minutes,
    cutoffFormatted: cutoff.formatted,
    isLegacyDec2026: false,
  };
}

// Calculate recommended late fee based on Option B rule:
// - 2026-12 transition period: starts Dec 6 at 09:00 BKK, stops Dec 24 at 09:00 BKK (18 days cap: 900 / 1,800 THB).
// - 2027-01+ standard rule: starts (dueDay + 1) at cutoffTime BKK, stops stopDay at cutoffTime BKK (e.g. 11–28 = 17 days cap: 850 / 1,700 THB).
// - Rollover unpaid past rolloverDueDay of next periods: +2% compound interest on (baseAmount + dailyFeeTotal + outstanding - paidAmount).
export function calculateSuggestedLateFee(
  room: Room,
  period: string, // e.g. "2026-11"
  config: Partial<CondoConfig>,
  baseAmount = 0,
  targetDate?: Date,
  paidAmount = 0
): SuggestedLateFeeResult {
  const paired = isPairedRoom(room);
  const dailyRate = paired ? 100 : 50;
  const monthlyRate = 0.02; // 2% compound per rollover period past rolloverDueDay

  try {
    const schedule = getPeriodLateFeeSchedule(period, config);

    const [pYearStr, pMonthStr] = (period || '').split('-');
    const pYear = parseInt(pYearStr, 10);
    const pMonth = parseInt(pMonthStr, 10);
    if (!pYear || !pMonth) {
      return {
        daysLate: 0,
        dailyRate,
        dailyFeeTotal: 0,
        rolloverMonths: 0,
        rolloverInterestRate: monthlyRate,
        rolloverInterestFee: 0,
        totalSuggestedLateFee: 0,
        formulaExplanation: 'ไม่พบข้อมูลงวดบิล',
      };
    }

    const startDay = schedule.dueDay + 1;
    const clampedStartDay = clampDayOfMonth(pYear, pMonth, startDay);
    const clampedStopDay = clampDayOfMonth(pYear, pMonth, schedule.stopDay);
    const maxDailyDays = Math.max(1, clampedStopDay - clampedStartDay);

    const firstPenaltyEpochMs = bkkToUtcEpochMs(
      pYear,
      pMonth,
      startDay,
      schedule.cutoffHours,
      schedule.cutoffMinutes
    );
    const nowMs = (targetDate || new Date()).getTime();

    if (nowMs < firstPenaltyEpochMs) {
      const startDayStr = String(clampedStartDay).padStart(2, '0');
      const startMonthStr = String(pMonth).padStart(2, '0');
      return {
        daysLate: 0,
        dailyRate,
        dailyFeeTotal: 0,
        rolloverMonths: 0,
        rolloverInterestRate: monthlyRate,
        rolloverInterestFee: 0,
        totalSuggestedLateFee: 0,
        formulaExplanation: `ยังไม่พ้นกำหนดชำระ (เริ่มคิดค่าปรับวันที่ ${startDayStr}/${startMonthStr}/${pYear} เวลา ${schedule.cutoffFormatted} น.)`,
      };
    }

    const rawDaysLate = Math.floor((nowMs - firstPenaltyEpochMs) / (1000 * 60 * 60 * 24)) + 1;
    const daysLate = Math.min(maxDailyDays, Math.max(0, rawDaysLate));
    const dailyFeeTotal = daysLate * dailyRate;

    // Shift so cutoffTime BKK aligns with 00:00 UTC for calendar rollover month comparison
    const cutoffShiftMinutes = (schedule.cutoffHours - 7) * 60 + schedule.cutoffMinutes;
    const shifted = new Date(nowMs - cutoffShiftMinutes * 60 * 1000);
    const cYear = shifted.getUTCFullYear();
    const cMonth = shifted.getUTCMonth() + 1;
    const cDay = shifted.getUTCDate();

    const monthDiff = (cYear - pYear) * 12 + (cMonth - pMonth);
    const rolloverMonths = monthDiff > 0 ? (cDay > schedule.rolloverDueDay ? monthDiff : Math.max(0, monthDiff - 1)) : 0;

    let rolloverInterestFee = 0;
    const safePaid = Math.max(0, Number(paidAmount) || 0);
    const principal = Math.max(0, baseAmount + dailyFeeTotal + (Number(room.outstanding_balance) || 0) - safePaid);
    if (rolloverMonths > 0 && principal > 0) {
      const compoundFactor = Math.pow(1 + monthlyRate, rolloverMonths) - 1;
      rolloverInterestFee = Math.round(principal * compoundFactor * 100) / 100;
    }

    const totalSuggestedLateFee = Math.round(dailyFeeTotal + rolloverInterestFee);

    let formulaExplanation = `เกินกำหนด ${daysLate} วัน × ${dailyRate} บ.${paired ? ' (ห้องคู่)' : ''}${rawDaysLate > maxDailyDays ? ` (หยุดสูงสุด ${maxDailyDays} วัน)` : ''} = ${dailyFeeTotal.toLocaleString()} บ.`;
    if (rolloverMonths > 0 && rolloverInterestFee > 0) {
      formulaExplanation += ` + ดอกเบี้ยค้างยกยอด ${rolloverMonths} รอบ (2% ทบต้น) = +${rolloverInterestFee.toLocaleString()} บ.`;
    }

    return {
      daysLate,
      dailyRate,
      dailyFeeTotal,
      rolloverMonths,
      rolloverInterestRate: monthlyRate,
      rolloverInterestFee,
      totalSuggestedLateFee,
      formulaExplanation,
    };
  } catch (err: any) {
    console.error('Error calculating late fee:', err);
    return {
      daysLate: 0,
      dailyRate,
      dailyFeeTotal: 0,
      rolloverMonths: 0,
      rolloverInterestRate: monthlyRate,
      rolloverInterestFee: 0,
      totalSuggestedLateFee: 0,
      formulaExplanation: 'เกิดข้อผิดพลาดในการคำนวณค่าปรับ',
    };
  }
}

export function resolveEffectiveLateFee(
  room: Room,
  log: Partial<MeterLog> | null | undefined,
  period: string,
  config: Partial<CondoConfig>,
  baseAmountExcludingOutstanding: number,
  nowDate?: Date | null
): EffectiveLateFeeResult {
  const storedLateFee = log ? Math.max(0, Number(log.late_fee) || 0) : 0;
  const isManualLocked = isLateFeeManuallyLocked(config, period, room.room_no);

  if (log?.is_paid) {
    return { lateFee: storedLateFee, isAutoApplied: false, isManualLocked, suggested: null };
  }

  if (!isNormalRoomStatus(room.status)) {
    return { lateFee: storedLateFee, isAutoApplied: false, isManualLocked, suggested: null };
  }

  const paidAmt = getLogPaidAmount(log);

  if (isManualLocked) {
    return {
      lateFee: storedLateFee,
      isAutoApplied: false,
      isManualLocked: true,
      suggested: nowDate
        ? calculateSuggestedLateFee(room, period, config, baseAmountExcludingOutstanding, nowDate, paidAmt)
        : null,
    };
  }

  if (!nowDate) {
    return { lateFee: storedLateFee, isAutoApplied: false, isManualLocked: false, suggested: null };
  }

  const suggested = calculateSuggestedLateFee(room, period, config, baseAmountExcludingOutstanding, nowDate, paidAmt);
  return {
    lateFee: suggested.totalSuggestedLateFee,
    isAutoApplied: suggested.totalSuggestedLateFee > 0,
    isManualLocked: false,
    suggested,
  };
}

export function calculateBillWithAutoLateFee(
  room: Room,
  log: Partial<MeterLog> | null | undefined,
  period: string,
  config: Partial<CondoConfig>,
  nowDate?: Date | null,
  options?: { outstandingBalanceOverride?: number; includeRoomOutstanding?: boolean }
): { bill: BillCalculationResult; lateFeeInfo: EffectiveLateFeeResult } {
  const prevM = log ? Number(log.prev_meter) : Number(room.latest_meter) || 0;
  const currM = log ? Number(log.curr_meter) : prevM;
  const specialItems = log ? Number(log.special_items) || 0 : 0;
  const specialNote = log?.special_items_note || '';
  const contribDeduct =
    log && log.contribution_deducted !== undefined && log.contribution_deducted !== null
      ? Number(log.contribution_deducted)
      : 0;

  const isDeductionLocked = Boolean(log?.is_paid || log?.wallet_deduction_committed);
  const lockedCommonFeePrepaid = isDeductionLocked
    ? Number(log?.common_fee_prepaid_deducted) || 0
    : undefined;
  const lockedOwnerAdvance = isDeductionLocked
    ? Number(log?.owner_advance_deducted) || 0
    : undefined;
  const lockedPrepaid = isDeductionLocked ? Number(log?.prepaid_deducted) || 0 : undefined;

  const hasLockedDebtSnapshot = Boolean(
    log &&
      (log.is_paid || log.debt_deduction_committed) &&
      (Number(log.debt_installment_due) > 0 || log.debt_plan_id)
  );
  const lockedDebtSnapshot = hasLockedDebtSnapshot
    ? {
        planId: log?.debt_plan_id || null,
        installmentDue: Math.max(0, Number(log?.debt_installment_due) || 0),
        balanceBefore:
          log?.debt_balance_before !== null && log?.debt_balance_before !== undefined
            ? Number(log.debt_balance_before) || 0
            : 0,
        balanceAfter:
          log?.debt_balance_after !== null && log?.debt_balance_after !== undefined
            ? Number(log.debt_balance_after) || 0
            : 0,
      }
    : null;

  const activeDebtPlan = room.active_debt_plan || null;

  const baseBillOptions: CalculateBillOptions = {
    ...(isDeductionLocked
      ? {
          explicitCommonFeePrepaidDeducted: lockedCommonFeePrepaid,
          explicitOwnerAdvanceDeducted: lockedOwnerAdvance,
          useLockedDeductions: true,
        }
      : {}),
    skipDebtInstallment: true,
  };

  const finalBillOptions: CalculateBillOptions = {
    ...(isDeductionLocked
      ? {
          explicitCommonFeePrepaidDeducted: lockedCommonFeePrepaid,
          explicitOwnerAdvanceDeducted: lockedOwnerAdvance,
          useLockedDeductions: true,
        }
      : {}),
    debtPlan: activeDebtPlan,
    lockedDebtSnapshot,
  };

  const includeRoomOutstanding = options?.includeRoomOutstanding !== false;
  const outstanding =
    options?.outstandingBalanceOverride !== undefined
      ? options.outstandingBalanceOverride
      : includeRoomOutstanding
      ? Number(room.outstanding_balance) || 0
      : 0;

  const baseBill = calculateBill(
    room,
    currM,
    period,
    config,
    specialItems,
    specialNote,
    outstanding,
    prevM,
    0,
    contribDeduct,
    lockedPrepaid,
    baseBillOptions
  );

  // CRITICAL: 2% compound rollover interest principal strictly uses regular bill only (never negotiated debt)
  const baseAmountExcludingOutstanding = baseBill.regular_bill_amount;
  const roomForLateFee = includeRoomOutstanding ? room : { ...room, outstanding_balance: 0 };

  const lateFeeInfo = resolveEffectiveLateFee(
    roomForLateFee,
    log,
    period,
    config,
    baseAmountExcludingOutstanding,
    nowDate
  );

  const bill = calculateBill(
    room,
    currM,
    period,
    config,
    specialItems,
    specialNote,
    outstanding,
    prevM,
    lateFeeInfo.lateFee,
    contribDeduct,
    lockedPrepaid,
    finalBillOptions
  );

  return { bill, lateFeeInfo };
}

// Map 3-digit prefix to paired room_no in database
export const PAIRED_ROOM_LOOKUP: Record<string, string> = {
  '064': '064-065',
  '065': '064-065',
  '64': '064-065',
  '65': '064-065',
  '064-065': '064-065',
  '64-65': '064-065',
  '144': '144-145',
  '145': '144-145',
  '144-145': '144-145',
  '164': '164-165',
  '165': '164-165',
  '164-165': '164-165',
  '186': '186-187',
  '187': '186-187',
  '186-187': '186-187',
};

export function resolveRoomNo(inputRoomNo: string): string {
  const clean = inputRoomNo.replace(/^674\//, '').replace(/^645\//, '').replace('674/', '').replace('645/', '').trim();
  if (PAIRED_ROOM_LOOKUP[clean]) return PAIRED_ROOM_LOOKUP[clean];
  return clean.padStart(3, '0');
}

export function formatRoomNo(roomNo: string): string {
  const clean = roomNo.replace(/^674\//, '').replace(/^645\//, '').replace('674/', '').replace('645/', '').trim();
  if (clean === '064-065' || clean === '64-65') {
    return '674/64-65';
  }
  if (clean.includes('-')) {
    return `674/${clean}`;
  }
  const padded = clean.padStart(3, '0');
  return `674/${padded}`;
}

export function getShortRoomNo(roomNo: string): string {
  const clean = roomNo.replace(/^674\//, '').replace(/^645\//, '').replace('674/', '').replace('645/', '').trim();
  if (clean.includes('-')) return clean;
  return clean.padStart(3, '0');
}

// Get primary 3-digit prefix for LINE 6-digit registration code (e.g. "064-065" -> "064")
export function getLineRoomPrefix(roomNo: string): string {
  const clean = roomNo.replace(/^674\//, '').replace(/^645\//, '').replace('674/', '').replace('645/', '').trim();
  if (clean.includes('-')) {
    const firstPart = clean.split('-')[0].trim();
    return firstPart.padStart(3, '0');
  }
  return clean.padStart(3, '0');
}

export function generateInvoiceNo(roomNo: string, period: string): string {
  return `${formatRoomNo(roomNo)}-${period}`;
}

export function generateReceiptNo(invoiceNo: string, index = 1): string {
  return `${invoiceNo}-R${index}`;
}

// Official house number display for bills/receipts ONLY (strips leading zeros: "001" -> "674/1", "064-065" -> "674/64-65")
export function formatBillRoomNo(roomNo: string): string {
  const clean = (roomNo || '')
    .replace(/^674\//, '')
    .replace(/^645\//, '')
    .replace('674/', '')
    .replace('645/', '')
    .trim();
  if (!clean) return '674/-';
  if (clean.includes('-')) {
    const parts = clean.split('-').map((p) => p.trim().replace(/^0+(?=\d)/, ''));
    return `674/${parts.join('-')}`;
  }
  const stripped = clean.replace(/^0+(?=\d)/, '');
  return `674/${stripped}`;
}

export function generateBillInvoiceNo(roomNo: string, period: string): string {
  return `${formatBillRoomNo(roomNo)}-${period}`;
}

export function generateBillReceiptNo(roomNo: string, period: string, index = 1): string {
  return `${generateBillInvoiceNo(roomNo, period)}-R${index}`;
}

// Check if current date/time in Asia/Bangkok is past the due day & cutoff time of the billing period
export function isPeriodPastDue(
  period: string,
  dueDay = 10,
  cutoffTime = '09:00',
  targetDate?: Date
): boolean {
  try {
    const [pYearStr, pMonthStr] = (period || '').split('-');
    const pYear = parseInt(pYearStr, 10);
    const pMonth = parseInt(pMonthStr, 10);
    if (!pYear || !pMonth) return false;

    const isLegacyDec2026 = (period || '').trim() === '2026-12';
    const effectiveDueDay = isLegacyDec2026 ? 5 : Math.max(1, Math.min(28, Number(dueDay) || 10));
    const cutoff = isLegacyDec2026 ? { hours: 9, minutes: 0 } : parseCutoffTime(cutoffTime);
    const firstPenaltyEpochMs = bkkToUtcEpochMs(pYear, pMonth, effectiveDueDay + 1, cutoff.hours, cutoff.minutes);
    return (targetDate || new Date()).getTime() >= firstPenaltyEpochMs;
  } catch {
    return false;
  }
}

export function getCommonFeeForRoom(room: Room, config: Partial<CondoConfig>): number {
  const feeBig = Number(config.COMMON_FEE_BIG) || 500;
  const feeSmall = Number(config.COMMON_FEE_SMALL) || 300;
  const rt = (room.room_type || '').trim();

  if (rt === 'ห้องคู่ (1000)' || rt === 'ห้องคู่ใหญ่') return feeBig * 2; // 1,000 THB
  if (rt === 'ห้องคู่ (600)' || rt === 'ห้องคู่เล็ก') return feeSmall * 2; // 600 THB
  if (rt === 'ห้องคู่ (800)' || rt === 'ห้องคู่ผสม') return feeBig + feeSmall; // 800 THB
  if (rt === 'ห้องใหญ่' || rt === 'large') return feeBig; // 500 THB
  return feeSmall; // 300 THB
}

export interface CalculateBillOptions {
  explicitCommonFeePrepaidDeducted?: number;
  explicitOwnerAdvanceDeducted?: number;
  useLockedDeductions?: boolean;
  debtPlan?: DebtRestructurePlan | null;
  lockedDebtSnapshot?: {
    planId?: string | null;
    installmentDue: number;
    balanceBefore: number;
    balanceAfter: number;
  } | null;
  skipDebtInstallment?: boolean;
}

export function normalizeOwnerAdvanceDeductMode(raw?: string | null): OwnerAdvanceDeductMode {
  return raw === 'common_fee_only' ? 'common_fee_only' : 'full_bill';
}

export function calculateBill(
  room: Room,
  currMeter: number,
  period: string,
  config: Partial<CondoConfig>,
  specialItems = 0,
  specialItemsNote = '',
  outstandingBalance = 0,
  explicitPrevMeter?: number,
  lateFee = 0,
  explicitContributionDeducted?: number,
  explicitPrepaidDeducted?: number,
  options?: CalculateBillOptions
): BillCalculationResult {
  const prevMeter =
    explicitPrevMeter !== undefined && !Number.isNaN(Number(explicitPrevMeter))
      ? Number(explicitPrevMeter)
      : Number(room.latest_meter) || 0;
  const unitsUsed = Math.max(0, currMeter - prevMeter);

  const waterRate = Number(config.WATER_RATE_PER_UNIT) || 35;
  const wastewaterRate = Number(config.WASTEWATER_RATE_PER_UNIT) || 5;

  const waterAmount = unitsUsed * waterRate;
  const wastewaterAmount = unitsUsed * wastewaterRate;

  // Common fee (Supports single 300 / 500 and paired rooms 600 / 1000 / 800)
  const commonFee = getCommonFeeForRoom(room, config);

  const contributionBefore = Number(room.contribution_credit) || 0;
  const commonFeePrepaidBefore = Number(room.common_fee_prepaid_credit) || 0;
  const ownerAdvanceBefore = Number(room.owner_advance_credit) || 0;
  const ownerAdvanceDeductMode = normalizeOwnerAdvanceDeductMode(room.owner_advance_deduct_mode);
  const prepaidBefore = Number(room.prepaid_credit) || 0;

  let contributionDeducted = 0;
  let commonFeePrepaidDeducted = 0;
  let ownerAdvanceDeducted = 0;
  let prepaidDeducted = 0;
  let contributionAfter = contributionBefore;
  let commonFeePrepaidAfter = commonFeePrepaidBefore;
  let ownerAdvanceAfter = ownerAdvanceBefore;
  let prepaidAfter = prepaidBefore;
  let regularBillAmount = 0;

  if (options?.useLockedDeductions) {
    // Locked deductions on paid/committed bills: never re-clamp against current room balances or deduct mode
    contributionDeducted = Math.max(0, Number(explicitContributionDeducted) || 0);
    commonFeePrepaidDeducted = Math.max(0, Number(options.explicitCommonFeePrepaidDeducted) || 0);
    ownerAdvanceDeducted = Math.max(0, Number(options.explicitOwnerAdvanceDeducted) || 0);
    prepaidDeducted = Math.max(0, Number(explicitPrepaidDeducted) || 0);

    const grossRegular = waterAmount + wastewaterAmount + commonFee + specialItems + lateFee;
    const totalWalletDed =
      contributionDeducted + commonFeePrepaidDeducted + ownerAdvanceDeducted + prepaidDeducted;
    regularBillAmount = Math.max(0, Number((grossRegular - totalWalletDed).toFixed(2)));

    // Current room balances already reflect post-deduction state
    contributionAfter = contributionBefore;
    commonFeePrepaidAfter = commonFeePrepaidBefore;
    ownerAdvanceAfter = ownerAdvanceBefore;
    prepaidAfter = prepaidBefore;
  } else {
    // 1. Fundraising credit deduction (Only deducts from common fee! Defaults to 0 pending condo agreement)
    if (explicitContributionDeducted !== undefined && !Number.isNaN(Number(explicitContributionDeducted))) {
      contributionDeducted = Math.min(commonFee, Math.min(contributionBefore, Math.max(0, Number(explicitContributionDeducted))));
    } else {
      contributionDeducted = 0;
    }
    const netCommonAfterContrib = Math.max(0, commonFee - contributionDeducted);

    // 2. Common fee prepaid wallet deduction (STRICTLY common fee only)
    if (
      options?.explicitCommonFeePrepaidDeducted !== undefined &&
      !Number.isNaN(Number(options.explicitCommonFeePrepaidDeducted))
    ) {
      commonFeePrepaidDeducted = Math.min(
        netCommonAfterContrib,
        Math.min(commonFeePrepaidBefore, Math.max(0, Number(options.explicitCommonFeePrepaidDeducted)))
      );
    } else {
      commonFeePrepaidDeducted = Math.min(netCommonAfterContrib, Math.max(0, commonFeePrepaidBefore));
    }
    let netCommonFee = Math.max(0, netCommonAfterContrib - commonFeePrepaidDeducted);

    // 3. Owner advance credit deduction (per-room mode: 'common_fee_only' or 'full_bill')
    let subtotalBeforePrepaid = 0;
    if (ownerAdvanceDeductMode === 'common_fee_only') {
      if (
        options?.explicitOwnerAdvanceDeducted !== undefined &&
        !Number.isNaN(Number(options.explicitOwnerAdvanceDeducted))
      ) {
        ownerAdvanceDeducted = Math.min(
          netCommonFee,
          Math.min(ownerAdvanceBefore, Math.max(0, Number(options.explicitOwnerAdvanceDeducted)))
        );
      } else {
        ownerAdvanceDeducted = Math.min(netCommonFee, Math.max(0, ownerAdvanceBefore));
      }
      netCommonFee = Math.max(0, netCommonFee - ownerAdvanceDeducted);
      subtotalBeforePrepaid = Math.max(0, waterAmount + wastewaterAmount + netCommonFee + specialItems + lateFee);
    } else {
      const subtotalBeforeOwnerAdv = Math.max(0, waterAmount + wastewaterAmount + netCommonFee + specialItems + lateFee);
      if (
        options?.explicitOwnerAdvanceDeducted !== undefined &&
        !Number.isNaN(Number(options.explicitOwnerAdvanceDeducted))
      ) {
        ownerAdvanceDeducted = Math.min(
          subtotalBeforeOwnerAdv,
          Math.min(ownerAdvanceBefore, Math.max(0, Number(options.explicitOwnerAdvanceDeducted)))
        );
      } else {
        ownerAdvanceDeducted = Math.min(subtotalBeforeOwnerAdv, Math.max(0, ownerAdvanceBefore));
      }
      subtotalBeforePrepaid = Math.max(0, subtotalBeforeOwnerAdv - ownerAdvanceDeducted);
    }

    // 4. General bill deposit wallet deduction (covers FULL remaining bill)
    prepaidDeducted =
      explicitPrepaidDeducted !== undefined && !Number.isNaN(Number(explicitPrepaidDeducted))
        ? Math.min(subtotalBeforePrepaid, Math.min(prepaidBefore, Math.max(0, Number(explicitPrepaidDeducted))))
        : Math.min(subtotalBeforePrepaid, Math.max(0, prepaidBefore));

    regularBillAmount = Math.max(0, Number((subtotalBeforePrepaid - prepaidDeducted).toFixed(2)));

    contributionAfter = Number((contributionBefore - contributionDeducted).toFixed(2));
    commonFeePrepaidAfter = Number((commonFeePrepaidBefore - commonFeePrepaidDeducted).toFixed(2));
    ownerAdvanceAfter = Number((ownerAdvanceBefore - ownerAdvanceDeducted).toFixed(2));
    prepaidAfter = Number((prepaidBefore - prepaidDeducted).toFixed(2));
  }

  // 5. Debt Restructure Plan Installment (Single Mode: Fixed Monthly Total Cap)
  let debtPlanId: string | null = null;
  let debtInstallmentDue = 0;
  let debtBalanceBefore = 0;
  let debtBalanceAfter = 0;

  if (!options?.skipDebtInstallment) {
    if (options?.lockedDebtSnapshot) {
      debtPlanId = options.lockedDebtSnapshot.planId || null;
      debtInstallmentDue = Math.max(0, Number(options.lockedDebtSnapshot.installmentDue) || 0);
      debtBalanceBefore = Math.max(0, Number(options.lockedDebtSnapshot.balanceBefore) || 0);
      debtBalanceAfter = Math.max(0, Number(options.lockedDebtSnapshot.balanceAfter) || 0);
    } else {
      const plan = options?.debtPlan !== undefined ? options.debtPlan : room.active_debt_plan || null;
      const planRemaining = plan ? Math.max(0, Number(plan.remaining_debt_amount) || 0) : 0;
      const planTarget = plan ? Math.max(0, Number(plan.monthly_target_amount) || 0) : 0;
      const isPeriodEligible = Boolean(plan?.start_period && period >= plan.start_period);

      if (plan && plan.status === 'active' && planRemaining > 0 && planTarget > 0 && isPeriodEligible) {
        debtPlanId = plan.id;
        debtBalanceBefore = planRemaining;
        // Late fee does NOT shrink the debt installment
        const regularBillBeforeLateFee = Math.max(0, Number((regularBillAmount - lateFee).toFixed(2)));
        const rawInstallment = Math.max(0, Number((planTarget - regularBillBeforeLateFee).toFixed(2)));
        debtInstallmentDue = Math.min(planRemaining, rawInstallment);
        debtBalanceAfter = Math.max(0, Number((planRemaining - debtInstallmentDue).toFixed(2)));
      }
    }
  }

  // 6. Total Amount Due
  const totalAmount = Math.max(
    0,
    Number((regularBillAmount + debtInstallmentDue + outstandingBalance).toFixed(2))
  );

  // Due date (e.g. 5th of month)
  const dueDay = Number(config.BILL_DUE_DAY) || 5;
  const [yearStr, monthStr] = period.split('-');
  const year = parseInt(yearStr, 10) || 2026;
  const month = parseInt(monthStr, 10) || 11;
  const dueDate = `${String(dueDay).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;

  // LINE verification code: 3 digits room prefix + last 4 digits of phone (e.g. 0646273)
  // Supports multiple phone numbers per room
  const phones = (room.owner_phone || room.tenant_phone || '')
    .split(/[,/]/)
    .map((p) => p.replace(/[^0-9]/g, ''))
    .filter((p) => p.length >= 4);
  const linePrefix = getLineRoomPrefix(room.room_no);
  const lineRegCode = phones.length > 0
    ? phones.map((p) => `${linePrefix}${p.slice(-4)}`).join(', ')
    : `${linePrefix}XXXX`;

  return {
    room_no: room.room_no,
    formatted_room: formatRoomNo(room.room_no),
    bill_room_no: formatBillRoomNo(room.room_no),
    bill_invoice_no: generateBillInvoiceNo(room.room_no, period),
    period,
    prev_meter: prevMeter,
    curr_meter: currMeter,
    units_used: unitsUsed,
    water_rate: waterRate,
    water_amount: waterAmount,
    wastewater_rate: wastewaterRate,
    wastewater_amount: wastewaterAmount,
    common_fee: commonFee,
    late_fee: lateFee,
    special_items: specialItems,
    special_items_note: specialItemsNote,
    contribution_before: contributionBefore,
    contribution_deducted: contributionDeducted,
    contribution_after: contributionAfter,
    common_fee_prepaid_before: commonFeePrepaidBefore,
    common_fee_prepaid_deducted: commonFeePrepaidDeducted,
    common_fee_prepaid_after: commonFeePrepaidAfter,
    owner_advance_before: ownerAdvanceBefore,
    owner_advance_deducted: ownerAdvanceDeducted,
    owner_advance_after: ownerAdvanceAfter,
    owner_advance_deduct_mode: ownerAdvanceDeductMode,
    prepaid_before: prepaidBefore,
    prepaid_deducted: prepaidDeducted,
    prepaid_after: prepaidAfter,
    regular_bill_amount: regularBillAmount,
    debt_plan_id: debtPlanId,
    debt_installment_due: debtInstallmentDue,
    debt_balance_before: debtBalanceBefore,
    debt_balance_after: debtBalanceAfter,
    outstanding_balance: outstandingBalance,
    total_amount: totalAmount,
    invoice_no: generateInvoiceNo(room.room_no, period),
    due_date: dueDate,
    line_reg_code: lineRegCode,
  };
}

export function getPrintableCustomItems(noteStr?: string, totalSpecial = 0): { label: string; amount: number }[] {
  const clean = (noteStr || '').trim();
  if (!clean && totalSpecial === 0) return [];

  if (clean.includes('|') || /\([+-]?\d+(\.\d+)?\s*บ\.\)/.test(clean)) {
    const parts = clean.split('|').map((p) => p.trim()).filter(Boolean);
    const items: { label: string; amount: number }[] = [];
    parts.forEach((part) => {
      const match = part.match(/^(.*?)\s*\(([+-]?\d+(?:\.\d+)?)\s*บ\.\)$/);
      if (match) {
        items.push({
          label: match[1].trim() || 'รายการเพิ่มเติม',
          amount: parseFloat(match[2]) || 0,
        });
      } else {
        items.push({
          label: part,
          amount: parts.length === 1 ? totalSpecial : 0,
        });
      }
    });
    if (items.length > 0) return items;
  }

  return [
    {
      label: clean || (totalSpecial < 0 ? 'ส่วนลดพิเศษ' : 'รายการเพิ่มเติม'),
      amount: totalSpecial,
    },
  ];
}

export interface PriorUnpaidItem {
  period: string;
  remainingAmount: number;
  principalRemaining: number;
  lateFeeRemaining: number;
  lateFee: number;
  daysLate: number;
  dailyRate: number;
  isPaired: boolean;
  rolloverInterestFee: number;
  isManualLocked: boolean;
  paidAmount: number;
  totalAmount: number;
}

export interface PriorUnpaidSummary {
  items: PriorUnpaidItem[];
  total: number;
}

export function calculatePriorUnpaidArrears(
  room: Room,
  allRoomLogs: Partial<MeterLog>[],
  currentPeriod: string,
  config: Partial<CondoConfig>,
  nowDate?: Date | null
): PriorUnpaidSummary {
  const unpaidLogs = allRoomLogs
    .filter(
      (pLog) =>
        pLog &&
        pLog.room_no === room.room_no &&
        !!pLog.period &&
        pLog.period < currentPeriod &&
        !pLog.is_paid
    )
    .sort((a, b) => (a.period || '').localeCompare(b.period || ''));

  const paired = isPairedRoom(room);
  const items: PriorUnpaidItem[] = [];
  let total = 0;

  for (const pLog of unpaidLogs) {
    const pPeriod = pLog.period as string;
    const { bill: pBill, lateFeeInfo } = calculateBillWithAutoLateFee(
      room,
      pLog,
      pPeriod,
      config,
      nowDate,
      { includeRoomOutstanding: false }
    );
    const pSummary = getLogPaymentSummary(pLog, pBill.total_amount);
    if (pSummary.remainingAmount > 0) {
      const baseWithoutLateFee = Math.max(0, Number((pBill.total_amount - pBill.late_fee).toFixed(2)));
      const principalRemaining = Math.max(0, Number((baseWithoutLateFee - pSummary.paidAmount).toFixed(2)));
      const lateFeeRemaining = Math.max(0, Number((pSummary.remainingAmount - principalRemaining).toFixed(2)));

      total += pSummary.remainingAmount;
      items.push({
        period: pPeriod,
        remainingAmount: pSummary.remainingAmount,
        principalRemaining,
        lateFeeRemaining,
        lateFee: pBill.late_fee,
        daysLate: lateFeeInfo.suggested?.daysLate || 0,
        dailyRate: lateFeeInfo.suggested?.dailyRate || (paired ? 100 : 50),
        isPaired: paired,
        rolloverInterestFee: lateFeeInfo.suggested?.rolloverInterestFee || 0,
        isManualLocked: lateFeeInfo.isManualLocked,
        paidAmount: pSummary.paidAmount,
        totalAmount: pBill.total_amount,
      });
    }
  }

  return {
    items,
    total: Number(total.toFixed(2)),
  };
}

export function formatPriorUnpaidLine(item: PriorUnpaidItem): string {
  return `• ค้างชำระรอบ ${item.period}: +${item.remainingAmount.toLocaleString('th-TH', {
    minimumFractionDigits: 2,
  })} บ.${item.lateFee > 0 ? ` (รวมค่าปรับ ${item.lateFee.toLocaleString()} บ.)` : ''}`;
}

export function formatPriorUnpaidLines(item: PriorUnpaidItem): string[] {
  const lines: string[] = [];
  if (item.principalRemaining > 0) {
    lines.push(
      `• ยอดค้างชำระรอบ ${item.period}${item.paidAmount > 0 ? ` (ชำระแล้ว ${item.paidAmount.toLocaleString()} บ.)` : ''} / Unpaid Balance (${item.period}): +${item.principalRemaining.toLocaleString('th-TH', {
        minimumFractionDigits: 2,
      })} บ.`
    );
  }
  if (item.lateFeeRemaining > 0) {
    if (!item.isManualLocked && item.daysLate > 0) {
      lines.push(
        `• ค่าปรับล่าช้ารอบ ${item.period} (เกินกำหนด ${item.daysLate} วัน × ${item.dailyRate} บ.${item.rolloverInterestFee > 0 ? ' + ดอกเบี้ย 2%' : ''}) / Late Fee: +${item.lateFeeRemaining.toLocaleString('th-TH', {
          minimumFractionDigits: 2,
        })} บ.`
      );
    } else {
      lines.push(
        `• ค่าปรับล่าช้ารอบ ${item.period} (ตามอัตราที่นิติฯ กำหนด) / Late Fee: +${item.lateFeeRemaining.toLocaleString('th-TH', {
          minimumFractionDigits: 2,
        })} บ.`
      );
    }
  }
  return lines;
}

export interface ConsolidatedBillItem {
  room: Room;
  bill: BillCalculationResult;
  priorUnpaid?: PriorUnpaidSummary;
}

export function formatConsolidatedBillText(
  ownerName: string,
  items: ConsolidatedBillItem[],
  period: string,
  config: Partial<CondoConfig>
): {
  messageText: string;
  consolidatedTotal: number;
  totalWaterAmount: number;
  totalUnitsUsed: number;
  totalWastewaterAmount: number;
  totalCommonFee: number;
  totalLateFee: number;
  totalOutstanding: number;
  totalDeductions: number;
  dueDate: string;
} {
  const condoName = config.CONDO_NAME || 'อาคารชุด สมบูรณ์ คอนโดทาวน์ 674';
  let consolidatedTotal = 0;
  let totalWaterAmount = 0;
  let totalUnitsUsed = 0;
  let totalWastewaterAmount = 0;
  let totalCommonFee = 0;
  let totalLateFee = 0;
  let totalOutstanding = 0;
  let totalDeductions = 0;
  let commonDueDate = '';

  const roomBlocks: string[] = [];

  for (const { room, bill, priorUnpaid } of items) {
    const priorUnpaidTotal = priorUnpaid?.total || 0;
    const roomGrandTotal = Number((bill.total_amount + priorUnpaidTotal).toFixed(2));
    consolidatedTotal += roomGrandTotal;
    totalWaterAmount += bill.water_amount;
    totalUnitsUsed += bill.units_used;
    totalWastewaterAmount += bill.wastewater_amount;
    totalCommonFee += bill.common_fee;
    totalLateFee += bill.late_fee;
    totalOutstanding += bill.outstanding_balance + priorUnpaidTotal;
    totalDeductions +=
      bill.contribution_deducted +
      bill.common_fee_prepaid_deducted +
      bill.owner_advance_deducted +
      bill.prepaid_deducted;
    if (!commonDueDate && bill.due_date) {
      commonDueDate = bill.due_date;
    }

    const extraLines: string[] = [];
    if (bill.late_fee > 0) {
      extraLines.push(`• เบี้ยปรับชำระล่าช้า / Late Fee: +${bill.late_fee.toLocaleString()} บ.`);
    }
    if (bill.outstanding_balance > 0) {
      extraLines.push(`• ยอดค้างชำระยกมา / Arrears: +${bill.outstanding_balance.toLocaleString()} บ.`);
    }
    if (priorUnpaid && priorUnpaid.items.length > 0) {
      extraLines.push('📌 ยอดค้างชำระและค่าปรับจากรอบก่อน / Previous Arrears:');
      priorUnpaid.items.forEach((pu) => {
        extraLines.push(...formatPriorUnpaidLines(pu));
      });
    }
    if (bill.special_items !== 0) {
      extraLines.push(
        `• รายการพิเศษ / Extra (${bill.special_items_note || '-'}): ${bill.special_items > 0 ? '+' : ''}${bill.special_items.toLocaleString()} บ.`
      );
    }
    if (bill.contribution_deducted > 0) {
      extraLines.push(`• หักเงินระดมทุน / Fundraising Credit: -${bill.contribution_deducted.toLocaleString()} บ.`);
    }
    if (bill.common_fee_prepaid_deducted > 0) {
      extraLines.push(
        `• หักค่าส่วนกลางล่วงหน้า / Common Fee Prepaid: -${bill.common_fee_prepaid_deducted.toLocaleString()} บ.`
      );
    }
    if (bill.owner_advance_deducted > 0) {
      extraLines.push(
        `• หักเงินสำรองจ่าย / Owner Advance Credit: -${bill.owner_advance_deducted.toLocaleString()} บ.`
      );
    }
    if (bill.prepaid_deducted > 0) {
      extraLines.push(`• หักเงินฝากจ่ายบิล / Bill Deposit: -${bill.prepaid_deducted.toLocaleString()} บ.`);
    }
    if (bill.debt_installment_due > 0) {
      extraLines.push(
        `• รวมยอดบิลปกติ / Regular Bill Subtotal: ${bill.regular_bill_amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.`
      );
      extraLines.push(
        `• ชำระหักยอดค้าง / Debt Deduction: +${bill.debt_installment_due.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.`
      );
      extraLines.push(
        `  ยอดค้างคงเหลือ / Remaining Debt: ยกมา/Prev ${bill.debt_balance_before.toLocaleString('th-TH', { minimumFractionDigits: 2 })} | หักรอบนี้/Deducted -${bill.debt_installment_due.toLocaleString('th-TH', { minimumFractionDigits: 2 })} | คงเหลือ/Balance ${bill.debt_balance_after.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.`
      );
    }

    roomBlocks.push(
      `🏠 ห้อง / Room: ${bill.bill_room_no || formatBillRoomNo(room.room_no)}\n` +
      `• ค่าน้ำประปา / Water: ${bill.water_amount.toLocaleString()} บ. (${bill.units_used} Units [${bill.prev_meter}➔${bill.curr_meter}])\n` +
      `• ค่าบำบัดน้ำเสีย / Wastewater: ${bill.wastewater_amount.toLocaleString()} บ.\n` +
      `• ค่าส่วนกลาง / Common Fee: ${bill.common_fee.toLocaleString()} บ.` +
      (extraLines.length > 0 ? '\n' + extraLines.join('\n') : '') +
      `\n➔ รวมห้องนี้ / Subtotal: ${roomGrandTotal.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ. (THB)`
    );
  }

  const cleanOwnerName = (ownerName || '').trim() || 'ท่านเจ้าของร่วม / Resident';

  const messageText =
    `🧾 แจ้งใบแจ้งหนี้รวม ${items.length} ห้องชุด ประจำรอบ ${period}\n` +
    `Consolidated Invoice for ${items.length} Rooms - Period ${period}\n` +
    `${condoName}\n` +
    `ผู้รับ / Resident: ${cleanOwnerName}\n` +
    `━━━━━━━━━━━━━━\n` +
    roomBlocks.join('\n\n') + '\n' +
    `━━━━━━━━━━━━━━\n` +
    `💰 ยอดรวมทุกห้องที่ต้องชำระ / Total Amount Due: ${consolidatedTotal.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท / THB\n` +
    `📅 กำหนดชำระภายในวันที่ / Due Date: ${commonDueDate}\n\n` +
    `🏦 ช่องทางโอนชำระ / Payment Transfer:\n` +
    `${config.BANK_NAME || 'กสิกรไทย'} เลขบัญชี / A/C: ${config.BANK_ACCOUNT_NO || '-'}\n` +
    `ชื่อบัญชี / A/C Name: ${config.BANK_ACCOUNT_NAME || condoName}\n\n` +
    `เมื่อโอนชำระแล้ว รบกวนส่งรูปสลิปในแชตนี้ได้เลยครับ 🙏\nPlease attach transfer slip in this chat after payment.`;

  return {
    messageText,
    consolidatedTotal,
    totalWaterAmount,
    totalUnitsUsed,
    totalWastewaterAmount,
    totalCommonFee,
    totalLateFee,
    totalOutstanding,
    totalDeductions,
    dueDate: commonDueDate,
  };
}

/**
 * Resolve the effective billing period ("YYYY-MM") for an accounting transaction.
 * Priority:
 *  1. Explicit `billing_period` (YYYY-MM)
 *  2. Billing period embedded in `note` (e.g. "รอบบิล 2026-12")
 *  3. Fallback to month portion of `tx_date` ("YYYY-MM")
 */
export function getTransactionBillingPeriod(tx: {
  billing_period?: string | null;
  note?: string | null;
  tx_date?: string | null;
}): string {
  const explicit = (tx.billing_period || '').trim();
  if (/^\d{4}-\d{2}$/.test(explicit)) return explicit;

  const noteMatch = (tx.note || '').match(/รอบบิล\s*(\d{4}-\d{2})/);
  if (noteMatch?.[1]) return noteMatch[1];

  const txDate = (tx.tx_date || '').trim();
  if (/^\d{4}-\d{2}/.test(txDate)) return txDate.slice(0, 7);

  return '';
}

/**
 * Resolve total paid amount stored on a MeterLog, falling back to total_amount
 * for legacy fully-paid logs created before paid_amount existed.
 */
export function getLogPaidAmount(
  log?: { is_paid?: boolean | null; paid_amount?: number | null; total_amount?: number | null } | null
): number {
  if (!log) return 0;
  const explicitPaid = Number(log.paid_amount);
  if (!Number.isNaN(explicitPaid) && explicitPaid > 0) return explicitPaid;
  return log.is_paid ? Math.max(0, Number(log.total_amount) || 0) : 0;
}

/**
 * Compute normalized payment status ('paid' | 'partial' | 'unpaid'),
 * paid amount, and remaining balance for a MeterLog against totalDue.
 */
export function getLogPaymentSummary(
  log: { is_paid?: boolean | null; paid_amount?: number | null; total_amount?: number | null } | null | undefined,
  totalDue: number
): {
  paidAmount: number;
  remainingAmount: number;
  status: 'paid' | 'partial' | 'unpaid';
} {
  const due = Math.max(0, Number(totalDue) || 0);
  const paidAmount = getLogPaidAmount(log);
  const isPaid = !!log?.is_paid || (due > 0 && paidAmount >= due);
  if (isPaid) {
    return { paidAmount: paidAmount > 0 ? paidAmount : due, remainingAmount: 0, status: 'paid' };
  }
  if (paidAmount > 0 && due > 0) {
    return {
      paidAmount,
      remainingAmount: Math.max(0, Number((due - paidAmount).toFixed(2))),
      status: 'partial',
    };
  }
  return { paidAmount: 0, remainingAmount: due, status: 'unpaid' };
}


