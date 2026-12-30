'use client';

// Printable A4 Monthly Noticeboard Report & Annual 12-Month Payment History Report
// Version 3.0 - Senior-Friendly 4-Edition Layout, Color + B&W Print Mode, Font Scale Toggle,
// Thai Buddhist-Era Dates, Cash/Transfer Breakdown, and Partial Payment Support

import React, { useMemo, useState } from 'react';
import {
  Building2,
  Users,
  FileText,
  Calendar,
  Palette,
  Contrast,
  Type,
  AArrowUp,
  Printer,
  X,
} from 'lucide-react';
import { Room, MeterLog, BillCalculationResult, CondoConfig } from '@/types/condo';
import {
  formatRoomNo,
  getTransactionBillingPeriod,
  getLogPaidAmount,
  getLogPaymentSummary,
} from '@/utils/billing';

interface MonthlyReportPrintModalProps {
  period: string;
  rooms: Room[];
  bills: BillCalculationResult[];
  logMap: Record<string, MeterLog>;
  transactions: any[];
  config: Partial<CondoConfig>;
  allYearLogs?: MeterLog[];
  onClose: () => void;
}

const THAI_MONTHS = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

const THAI_MONTHS_SHORT = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];

function formatThaiPeriod(periodStr: string): string {
  const m = (periodStr || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return periodStr;
  const beYear = Number(m[1]) + 543;
  const monthIdx = Number(m[2]) - 1;
  const monthName = THAI_MONTHS[monthIdx] || m[2];
  return `${monthName} พ.ศ. ${beYear}`;
}

function formatThaiYear(yearStr: string): string {
  const y = Number(yearStr);
  if (!y || Number.isNaN(y)) return yearStr;
  return `พ.ศ. ${y + 543}`;
}

function formatThaiDateShort(dateStr: string): string {
  const m = (dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return dateStr || '-';
  const beShort = String((Number(m[1]) + 543) % 100).padStart(2, '0');
  const monthShort = THAI_MONTHS_SHORT[Number(m[2]) - 1] || m[2];
  const day = Number(m[3]);
  return `${day} ${monthShort} ${beShort}`;
}

function formatMoney(n: number): string {
  return Number(n || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const MonthlyReportPrintModal: React.FC<MonthlyReportPrintModalProps> = ({
  period,
  rooms,
  bills,
  logMap,
  transactions,
  config,
  allYearLogs = [],
  onClose,
}) => {
  const [selectedPeriod, setSelectedPeriod] = useState<string>(period);
  const [audience, setAudience] = useState<'juristic' | 'resident'>('juristic');
  const [reportType, setReportType] = useState<'monthly' | 'annual'>('monthly');
  const [printMode, setPrintMode] = useState<'color' | 'bw'>('color');
  const [fontScale, setFontScale] = useState<'normal' | 'large'>('large');

  const condoName = config.CONDO_NAME || 'นิติบุคคลอาคารชุดสมบูรณ์คอนโดทาวน์ (674)';

  // Distinct available periods from current period, transactions, and allYearLogs
  const availablePeriods = useMemo(() => {
    const set = new Set<string>();
    if (period) set.add(period);
    transactions.forEach((tx) => {
      const txPeriod = getTransactionBillingPeriod(tx);
      if (txPeriod) set.add(txPeriod);
    });
    allYearLogs.forEach((l) => {
      if (l.period) set.add(l.period);
    });
    return Array.from(set).sort().reverse();
  }, [period, transactions, allYearLogs]);

  // Log map matching selected period
  const effectiveLogMap = useMemo(() => {
    if (selectedPeriod === period) return logMap;
    const map: Record<string, MeterLog> = {};
    allYearLogs
      .filter((l) => l.period === selectedPeriod)
      .forEach((l) => {
        map[l.room_no] = l;
      });
    return Object.keys(map).length > 0 ? map : logMap;
  }, [selectedPeriod, period, logMap, allYearLogs]);

  // Monthly transactions & totals
  const periodTx = useMemo(
    () => transactions.filter((tx) => getTransactionBillingPeriod(tx) === selectedPeriod),
    [transactions, selectedPeriod]
  );
  const incomeTx = useMemo(
    () => periodTx.filter((tx) => tx.type === 'รายรับ' || tx.type === 'income'),
    [periodTx]
  );
  const expenseTx = useMemo(
    () => periodTx.filter((tx) => tx.type === 'รายจ่าย' || tx.type === 'expense'),
    [periodTx]
  );

  const totalIncome = useMemo(
    () => incomeTx.reduce((s, t) => s + (Number(t.amount) || 0), 0),
    [incomeTx]
  );
  const cashIncomeTx = useMemo(
    () => incomeTx.filter((tx) => tx.payment_method === 'เงินสด' || tx.payment_method === 'cash'),
    [incomeTx]
  );
  const cashIncomeTotal = useMemo(
    () => cashIncomeTx.reduce((s, t) => s + (Number(t.amount) || 0), 0),
    [cashIncomeTx]
  );
  const cashIncomeCount = cashIncomeTx.length;
  const transferIncomeCount = incomeTx.length - cashIncomeCount;
  const transferIncomeTotal = Math.max(0, Number((totalIncome - cashIncomeTotal).toFixed(2)));

  const totalExpense = useMemo(
    () => expenseTx.reduce((s, t) => s + (Number(t.amount) || 0), 0),
    [expenseTx]
  );
  const paidExpenseCount = useMemo(
    () => expenseTx.filter((tx) => tx.is_paid !== false).length,
    [expenseTx]
  );
  const unpaidExpenseCount = expenseTx.length - paidExpenseCount;
  const netSurplus = totalIncome - totalExpense;

  // Monthly expenses grouped by category (sorted descending)
  const expenseCategoriesSorted = useMemo(() => {
    const map: Record<string, number> = {};
    expenseTx.forEach((tx) => {
      const cat = tx.category || 'ค่าใช้จ่ายทั่วไป';
      map[cat] = (map[cat] || 0) + (Number(tx.amount) || 0);
    });
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [expenseTx]);

  // Room status counts for selected monthly period
  const paidRooms = useMemo(
    () => rooms.filter((r) => effectiveLogMap[r.room_no]?.is_paid),
    [rooms, effectiveLogMap]
  );
  const partialRooms = useMemo(
    () =>
      rooms.filter(
        (r) => !effectiveLogMap[r.room_no]?.is_paid && getLogPaidAmount(effectiveLogMap[r.room_no]) > 0
      ),
    [rooms, effectiveLogMap]
  );
  const unpaidRooms = useMemo(
    () =>
      rooms.filter(
        (r) => !effectiveLogMap[r.room_no]?.is_paid && getLogPaidAmount(effectiveLogMap[r.room_no]) === 0
      ),
    [rooms, effectiveLogMap]
  );

  const collectionPct = rooms.length > 0 ? ((paidRooms.length / rooms.length) * 100).toFixed(1) : '0.0';
  const partialPct = rooms.length > 0 ? ((partialRooms.length / rooms.length) * 100).toFixed(1) : '0.0';

  const billMap = useMemo(() => {
    const map: Record<string, BillCalculationResult> = {};
    bills.forEach((b) => {
      map[b.room_no] = b;
    });
    return map;
  }, [bills]);

  // Annual data for selected year
  const currentYear = selectedPeriod.split('-')[0] || '2026';
  const currentThaiYear = formatThaiYear(currentYear);
  const currentBeYearNum = Number(currentYear) + 543 || 2569;

  const yearTx = useMemo(
    () =>
      transactions.filter((tx) => {
        const txPeriod = getTransactionBillingPeriod(tx);
        return txPeriod.split('-')[0] === currentYear;
      }),
    [transactions, currentYear]
  );
  const yearIncomeTx = useMemo(
    () => yearTx.filter((tx) => tx.type === 'รายรับ' || tx.type === 'income'),
    [yearTx]
  );
  const yearExpenseTx = useMemo(
    () => yearTx.filter((tx) => tx.type === 'รายจ่าย' || tx.type === 'expense'),
    [yearTx]
  );
  const totalYearIncome = useMemo(
    () => yearIncomeTx.reduce((s, t) => s + (Number(t.amount) || 0), 0),
    [yearIncomeTx]
  );
  const yearCashIncome = useMemo(
    () =>
      yearIncomeTx
        .filter((tx) => tx.payment_method === 'เงินสด' || tx.payment_method === 'cash')
        .reduce((s, t) => s + (Number(t.amount) || 0), 0),
    [yearIncomeTx]
  );
  const yearTransferIncome = Math.max(0, Number((totalYearIncome - yearCashIncome).toFixed(2)));
  const totalYearExpense = useMemo(
    () => yearExpenseTx.reduce((s, t) => s + (Number(t.amount) || 0), 0),
    [yearExpenseTx]
  );
  const yearNetSurplus = totalYearIncome - totalYearExpense;

  const yearExpenseCategoriesSorted = useMemo(() => {
    const map: Record<string, number> = {};
    yearExpenseTx.forEach((tx) => {
      const cat = tx.category || 'ค่าใช้จ่ายทั่วไป';
      map[cat] = (map[cat] || 0) + (Number(tx.amount) || 0);
    });
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [yearExpenseTx]);

  // 12-Month Breakdown for Annual Resident View
  const monthlyBreakdown12 = useMemo(() => {
    const buckets: Record<string, { income: number; expense: number; count: number }> = {};
    yearTx.forEach((tx) => {
      const p = getTransactionBillingPeriod(tx);
      if (!buckets[p]) buckets[p] = { income: 0, expense: 0, count: 0 };
      const amt = Number(tx.amount) || 0;
      if (tx.type === 'รายรับ' || tx.type === 'income') buckets[p].income += amt;
      else if (tx.type === 'รายจ่าย' || tx.type === 'expense') buckets[p].expense += amt;
      buckets[p].count += 1;
    });

    return THAI_MONTHS.map((monthName, idx) => {
      const key = `${currentYear}-${String(idx + 1).padStart(2, '0')}`;
      const bucket = buckets[key];
      return {
        key,
        label: `${monthName} ${currentBeYearNum}`,
        hasData: !!bucket && bucket.count > 0,
        income: bucket?.income || 0,
        expense: bucket?.expense || 0,
        net: (bucket?.income || 0) - (bucket?.expense || 0),
      };
    });
  }, [yearTx, currentYear, currentBeYearNum]);

  // Group allYearLogs for the currentYear by room_no
  const logsByRoom = useMemo(() => {
    const map: Record<string, MeterLog[]> = {};
    allYearLogs
      .filter((l) => !l.period || l.period.startsWith(currentYear))
      .forEach((l) => {
        if (!map[l.room_no]) map[l.room_no] = [];
        map[l.room_no].push(l);
      });
    return map;
  }, [allYearLogs, currentYear]);

  // Precomputed rows for Annual Juristic Tables (NO room type column)
  const annualRoomRows = useMemo(() => {
    return rooms.map((room) => {
      const rLogs =
        logsByRoom[room.room_no] ||
        (effectiveLogMap[room.room_no] ? [effectiveLogMap[room.room_no]] : []);
      const paidCount = rLogs.filter((l) => l.is_paid).length;
      const unpaidCount = rLogs.filter((l) => !l.is_paid).length;
      const partialPaidAmt = rLogs
        .filter((l) => !l.is_paid)
        .reduce((s, l) => s + getLogPaidAmount(l), 0);
      const currentUnpaidAmt = rLogs
        .filter((l) => !l.is_paid)
        .reduce(
          (s, l) => s + Math.max(0, (Number(l.total_amount) || 0) - getLogPaidAmount(l)),
          0
        );
      const totalArrears = (Number(room.outstanding_balance) || 0) + currentUnpaidAmt;
      const hasIssueOrArrears =
        totalArrears > 0 || unpaidCount > 0 || (!!room.status && room.status !== 'ปกติ');

      return {
        room,
        paidCount,
        unpaidCount,
        partialPaidAmt,
        totalArrears,
        hasIssueOrArrears,
      };
    });
  }, [rooms, logsByRoom, effectiveLogMap]);

  const priorityArrearsRows = useMemo(
    () =>
      annualRoomRows
        .filter((row) => row.totalArrears > 0 || row.unpaidCount > 0)
        .sort((a, b) => b.totalArrears - a.totalArrears),
    [annualRoomRows]
  );

  // Total fund contribution credit across all rooms
  const totalFundCredit = useMemo(
    () => rooms.reduce((s, r) => s + (Number(r.contribution_credit) || 0), 0),
    [rooms]
  );

  // Color vs B&W High-Contrast Theme Classes (NO solid-black ink blocks!)
  const bw = printMode === 'bw';
  const t = {
    badgeResident: bw
      ? 'border-2 border-black bg-neutral-100 text-black'
      : 'border-2 border-emerald-700 bg-emerald-50 text-emerald-950',
    badgeJuristic: bw
      ? 'border-2 border-black bg-neutral-100 text-black'
      : 'border-2 border-blue-800 bg-blue-50 text-blue-950',
    cardIncome: bw
      ? 'border-2 border-black border-l-[6px] border-l-black bg-white'
      : 'border-2 border-emerald-700 border-l-[6px] border-l-emerald-700 bg-emerald-50/40',
    cardExpense: bw
      ? 'border-2 border-black border-l-[6px] border-l-neutral-700 bg-neutral-50'
      : 'border-2 border-rose-700 border-l-[6px] border-l-rose-700 bg-rose-50/40',
    cardNet: bw
      ? 'border-2 border-black border-l-[6px] border-l-black bg-neutral-100'
      : 'border-2 border-blue-800 border-l-[6px] border-l-blue-800 bg-blue-50/40',
    cardRate: bw
      ? 'border-2 border-black border-l-[6px] border-l-neutral-500 bg-white'
      : 'border-2 border-slate-800 border-l-[6px] border-l-slate-800 bg-slate-50',
    incomeText: bw ? 'text-black' : 'text-emerald-900',
    expenseText: bw ? 'text-black' : 'text-rose-900',
    netText: bw ? 'text-black' : 'text-blue-950',
    tableHead: bw ? 'bg-neutral-200 text-black' : 'bg-slate-100 text-black',
    zebraRow: bw ? 'odd:bg-white even:bg-neutral-100' : 'odd:bg-white even:bg-slate-50/80',
    fundBox: bw
      ? 'border-2 border-black bg-neutral-50 text-black'
      : 'border-2 border-amber-600 bg-amber-50/60 text-amber-950',
    barPaid: bw ? 'bg-neutral-800' : 'bg-emerald-600',
    barPartial: bw
      ? 'bw-hatch border-l border-r border-black'
      : 'color-hatch border-l border-r border-orange-500',
    roomPaid: bw
      ? 'border border-neutral-500 bg-white text-black'
      : 'border border-emerald-500 bg-emerald-50/40 text-black',
    roomPartial: bw
      ? 'border-2 border-dashed border-black bg-neutral-100 text-black font-bold'
      : 'border-2 border-dashed border-orange-600 bg-orange-50 text-orange-950 font-bold',
    roomUnpaid: bw
      ? 'border-2 border-black bg-neutral-200 text-black font-bold'
      : 'border-2 border-rose-700 bg-rose-50 text-rose-950 font-bold',
    statusPillPaid: bw
      ? 'border border-black bg-white text-black'
      : 'border border-emerald-600 bg-emerald-50 text-emerald-900',
    statusPillUnpaid: bw
      ? 'border-2 border-black bg-neutral-200 text-black font-bold'
      : 'border border-amber-600 bg-amber-50 text-amber-950 font-bold',
    highlightAlertBox: bw
      ? 'border-2 border-black bg-neutral-100 text-black'
      : 'border-2 border-rose-700 bg-rose-50/70 text-rose-950',
  };

  const printedDateThai = new Date().toLocaleDateString('th-TH', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-sm overflow-y-auto print:static print:inset-auto print:z-auto print:bg-white print:overflow-visible print:backdrop-blur-none">
      {/* Screen Top Bar (Single-Row Icon + Label Toolbar) */}
      <div className="sticky top-0 z-50 bg-[#EDF2F7] border-b border-[#D9E2EC] px-4 py-2.5 shadow-sm print:hidden">
        <div className="max-w-7xl mx-auto flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-[#1E3A5F] text-sm sm:text-base flex items-center gap-2">
              <span>📋 บัญชีรายรับ-รายจ่าย &amp; รายงานส่งมอบนิติบุคคล</span>
              <span
                className={`text-[11px] px-2.5 py-0.5 rounded-full font-bold ${
                  audience === 'resident'
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                    : 'bg-[#D9E2EC] text-[#1E3A5F] border border-[#52657A]'
                }`}
              >
                {audience === 'resident' ? 'ฉบับเจ้าของร่วม' : 'ฉบับนิติบุคคล'}
              </span>
            </h2>

            {reportType === 'monthly' && (
              <select
                value={selectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
                className="bg-white text-[#1E3A5F] font-bold text-xs px-3 py-1.5 rounded-xl border border-[#D9E2EC] outline-none cursor-pointer hover:border-[#1E3A5F]"
                title="เลือกรอบเดือนที่ต้องการพิมพ์รายงาน"
              >
                {availablePeriods.map((p) => (
                  <option key={p} value={p}>
                    งวด {formatThaiPeriod(p)}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Single-Row Evenly-Spaced Icon Controls with Labels Underneath */}
          <div className="flex items-stretch gap-1.5 overflow-x-auto pb-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => setAudience('juristic')}
              title="ฉบับนิติบุคคล (เต็ม)"
              className={`flex-1 min-w-[74px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                audience === 'juristic'
                  ? 'bg-[#1E3A5F] text-white border-[#162D4A] shadow-xs'
                  : 'bg-white text-[#334E68] border-[#D9E2EC] hover:bg-[#F8FAFC]'
              }`}
            >
              <Building2 className="w-4 h-4" />
              <span className="whitespace-nowrap">นิติบุคคล</span>
            </button>

            <button
              type="button"
              onClick={() => setAudience('resident')}
              title="ฉบับเจ้าของร่วม / ติดบอร์ด"
              className={`flex-1 min-w-[74px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                audience === 'resident'
                  ? 'bg-[#1E3A5F] text-white border-[#162D4A] shadow-xs'
                  : 'bg-white text-[#334E68] border-[#D9E2EC] hover:bg-[#F8FAFC]'
              }`}
            >
              <Users className="w-4 h-4" />
              <span className="whitespace-nowrap">เจ้าของร่วม</span>
            </button>

            <button
              type="button"
              onClick={() => setReportType('monthly')}
              title="รายงานประจำเดือน"
              className={`flex-1 min-w-[70px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                reportType === 'monthly'
                  ? 'bg-[#1E3A5F] text-[#EDF2F7] border-[#162D4A] shadow-xs'
                  : 'bg-white text-[#1E3A5F] border-[#D9E2EC] hover:bg-[#D9E2EC]'
              }`}
            >
              <FileText className="w-4 h-4" />
              <span className="whitespace-nowrap">รายเดือน</span>
            </button>

            <button
              type="button"
              onClick={() => setReportType('annual')}
              title={`รายงานสรุปรายปี (${currentThaiYear})`}
              className={`flex-1 min-w-[76px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                reportType === 'annual'
                  ? 'bg-[#1E3A5F] text-[#EDF2F7] border-[#162D4A] shadow-xs'
                  : 'bg-white text-[#1E3A5F] border-[#D9E2EC] hover:bg-[#D9E2EC]'
              }`}
            >
              <Calendar className="w-4 h-4" />
              <span className="whitespace-nowrap">รายปี</span>
            </button>

            <button
              type="button"
              onClick={() => setPrintMode('color')}
              title="พิมพ์สี"
              className={`flex-1 min-w-[68px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                printMode === 'color'
                  ? 'bg-[#1E3A5F] text-[#EDF2F7] border-[#162D4A] shadow-xs'
                  : 'bg-white text-[#1E3A5F] border-[#D9E2EC] hover:bg-[#D9E2EC]'
              }`}
            >
              <Palette className="w-4 h-4" />
              <span className="whitespace-nowrap">พิมพ์สี</span>
            </button>

            <button
              type="button"
              onClick={() => setPrintMode('bw')}
              title="ขาว-ดำ (ประหยัดหมึก)"
              className={`flex-1 min-w-[68px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                printMode === 'bw'
                  ? 'bg-[#1E3A5F] text-[#EDF2F7] border-[#162D4A] shadow-xs'
                  : 'bg-white text-[#1E3A5F] border-[#D9E2EC] hover:bg-[#D9E2EC]'
              }`}
            >
              <Contrast className="w-4 h-4" />
              <span className="whitespace-nowrap">ขาว-ดำ</span>
            </button>

            <button
              type="button"
              onClick={() => setFontScale('normal')}
              title="ขนาดตัวอักษรปกติ"
              className={`flex-1 min-w-[68px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                fontScale === 'normal'
                  ? 'bg-[#1E3A5F] text-[#EDF2F7] border-[#162D4A] shadow-xs'
                  : 'bg-white text-[#1E3A5F] border-[#D9E2EC] hover:bg-[#D9E2EC]'
              }`}
            >
              <Type className="w-4 h-4" />
              <span className="whitespace-nowrap">ตัวปกติ</span>
            </button>

            <button
              type="button"
              onClick={() => setFontScale('large')}
              title="ขนาดตัวอักษรใหญ่พิเศษ"
              className={`flex-1 min-w-[68px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                fontScale === 'large'
                  ? 'bg-[#1E3A5F] text-[#EDF2F7] border-[#162D4A] shadow-xs'
                  : 'bg-white text-[#1E3A5F] border-[#D9E2EC] hover:bg-[#D9E2EC]'
              }`}
            >
              <AArrowUp className="w-4 h-4" />
              <span className="whitespace-nowrap">ตัวใหญ่</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              title="พิมพ์ A4 / บันทึก PDF"
              className="flex-1 min-w-[78px] px-2 py-1.5 rounded-xl bg-[#1E3A5F] hover:bg-[#162D4A] text-[#EDF2F7] border border-[#162D4A] font-bold shadow-xs flex flex-col items-center justify-center gap-1 transition cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span className="whitespace-nowrap">พิมพ์ / PDF</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              title="ปิดหน้าต่าง"
              className="flex-1 min-w-[64px] px-2 py-1.5 rounded-xl border border-[#D9E2EC] bg-white hover:bg-rose-50 hover:text-rose-700 text-[#1E3A5F] font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
              <span className="whitespace-nowrap">ปิด</span>
            </button>
          </div>
        </div>
      </div>

      {/* Print Stylesheet for A4 Portrait & Senior-Friendly Scaling */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
        .bw-hatch {
          background-image: repeating-linear-gradient(
            45deg,
            #d4d4d8,
            #d4d4d8 4px,
            #ffffff 4px,
            #ffffff 8px
          );
        }
        .color-hatch {
          background-image: repeating-linear-gradient(
            45deg,
            #fb923c,
            #fb923c 4px,
            #fed7aa 4px,
            #fed7aa 8px
          );
        }
        .sheet-scale-normal {
          font-size: 14px;
          line-height: 1.55;
        }
        .sheet-scale-large {
          font-size: 16px;
          line-height: 1.6;
        }
        .sheet-scale-large .kpi-num {
          font-size: 1.6rem !important;
        }
        .sheet-scale-large .section-title {
          font-size: 1.08rem !important;
        }
        .sheet-scale-large table {
          font-size: 0.94rem !important;
        }
        .sheet-scale-large .room-cell {
          font-size: 0.9rem !important;
        }
        @media print {
          * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          html, body {
            background: #ffffff !important;
            color: #000000 !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .print\\:hidden {
            display: none !important;
          }
          @page {
            size: A4 portrait;
            margin: 10mm 10mm;
          }
          .report-a4-container {
            width: 100% !important;
            max-width: none !important;
            margin: 0 !important;
            padding: 0 !important;
            box-shadow: none !important;
            border-radius: 0 !important;
            border: none !important;
          }
          .print-grid-2 {
            display: grid !important;
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
          }
          .print-grid-3 {
            display: grid !important;
            grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
          }
          .print-avoid-break {
            page-break-inside: avoid;
            break-inside: avoid;
          }
          table.a4-report-table {
            width: 100%;
            border-collapse: collapse;
          }
          table.a4-report-table thead {
            display: table-header-group;
          }
          table.a4-report-table tr {
            page-break-inside: avoid;
            break-inside: avoid;
          }
        }
      `,
        }}
      />

      {/* Printable A4 Sheet */}
      <div
        className={`report-a4-container ${
          fontScale === 'large' ? 'sheet-scale-large' : 'sheet-scale-normal'
        } max-w-[820px] mx-auto my-6 bg-white p-6 sm:p-9 rounded-2xl shadow-lg text-black space-y-5`}
      >
        {/* Document Header */}
        <div className="border-b-2 border-black pb-3.5 space-y-2 print-avoid-break">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`text-xs px-3 py-1 rounded-md font-bold ${
                audience === 'resident' ? t.badgeResident : t.badgeJuristic
              }`}
            >
              {audience === 'resident'
                ? '👥 ฉบับเจ้าของร่วม / ติดบอร์ด'
                : '🏢 ฉบับนิติบุคคล & คณะกรรมการ'}
            </span>
            <span className="text-xs font-semibold text-neutral-700">
              วันที่พิมพ์: {printedDateThai}
            </span>
          </div>
          <div className="text-center pt-1">
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-black">
              {condoName}
            </h1>
            <h2 className="text-base sm:text-lg font-bold text-black mt-1">
              {audience === 'resident'
                ? reportType === 'monthly'
                  ? `รายงานสรุปรายรับ–รายจ่าย ประจำเดือน ${formatThaiPeriod(selectedPeriod)}`
                  : `รายงานสรุปรายรับ–รายจ่าย ประจำปี ${currentThaiYear}`
                : reportType === 'monthly'
                ? `รายงานบัญชีและสถานะการชำระเงินรายห้อง ประจำเดือน ${formatThaiPeriod(selectedPeriod)}`
                : `รายงานสรุปบัญชีประจำปี และยอดค้างชำระรายห้อง ประจำปี ${currentThaiYear} (${rooms.length} ห้องชุด)`}
            </h2>
          </div>
        </div>

        {/* ============================================================ */}
        {/* EDITION 1 & 2: RESIDENT / NOTICEBOARD VIEW (ฉบับเจ้าของร่วม) */}
        {/* ============================================================ */}
        {audience === 'resident' ? (
          reportType === 'monthly' ? (
            <div className="space-y-5">
              {/* 2x2 Large Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 print-grid-2 gap-3.5 print-avoid-break">
                <div className={`rounded-xl p-4 ${t.cardIncome}`}>
                  <div className="text-sm font-bold text-neutral-800">▲ รายรับรวมประจำเดือน</div>
                  <div className={`kpi-num text-2xl font-extrabold font-mono mt-1 ${t.incomeText}`}>
                    +{formatMoney(totalIncome)} บาท
                  </div>
                  <div className="text-xs text-neutral-700 mt-1">
                    ค่าส่วนกลาง, ค่าน้ำประปา, ค่าบำบัดน้ำเสีย ({incomeTx.length} รายการ)
                  </div>
                </div>

                <div className={`rounded-xl p-4 ${t.cardExpense}`}>
                  <div className="text-sm font-bold text-neutral-800">▼ รายจ่ายรวมประจำเดือน</div>
                  <div className={`kpi-num text-2xl font-extrabold font-mono mt-1 ${t.expenseText}`}>
                    -{formatMoney(totalExpense)} บาท
                  </div>
                  <div className="text-xs text-neutral-700 mt-1">
                    ค่าสาธารณูปโภคและการบริหารอาคาร ({expenseTx.length} รายการ)
                  </div>
                </div>

                <div className={`rounded-xl p-4 ${t.cardNet}`}>
                  <div className="text-sm font-bold text-neutral-800">◆ เงินคงเหลือสุทธิประจำงวด</div>
                  <div className={`kpi-num text-2xl font-extrabold font-mono mt-1 ${t.netText}`}>
                    {netSurplus >= 0 ? '+' : ''}
                    {formatMoney(netSurplus)} บาท
                  </div>
                  <div className="text-xs text-neutral-700 mt-1">
                    {netSurplus >= 0
                      ? 'สถานะการเงิน: รายรับมากกว่ารายจ่าย (เป็นบวก)'
                      : 'สถานะการเงิน: รายจ่ายเกินรายรับในงวดนี้'}
                  </div>
                </div>

                <div className={`rounded-xl p-4 ${t.cardRate}`}>
                  <div className="text-sm font-bold text-neutral-800">● ความคืบหน้าการชำระเงิน</div>
                  <div className="kpi-num text-2xl font-extrabold font-mono mt-1 text-black">
                    {collectionPct}%{' '}
                    <span className="text-base font-bold">
                      ({paidRooms.length} / {rooms.length} ห้อง)
                    </span>
                  </div>
                  <div className="text-xs text-neutral-700 mt-1">
                    ชำระบางส่วน {partialRooms.length} ห้อง • รอชำระ {unpaidRooms.length} ห้อง
                  </div>
                </div>
              </div>

              {/* Full-Width Expense Category Table */}
              <div className="space-y-2 print-avoid-break">
                <h3 className="section-title text-base font-extrabold text-black border-b-2 border-black pb-1 flex justify-between items-center">
                  <span>1. สรุปค่าใช้จ่ายในการบริหารอาคาร ({formatThaiPeriod(selectedPeriod)})</span>
                  <span className="text-xs font-semibold">รวม {expenseTx.length} รายการ</span>
                </h3>
                {expenseCategoriesSorted.length === 0 ? (
                  <div className="p-4 border-2 border-black rounded-xl text-center text-neutral-700 text-sm">
                    ไม่มีบันทึกรายการรายจ่ายในรอบเดือนนี้
                  </div>
                ) : (
                  <table className="a4-report-table w-full border-collapse border-2 border-black text-sm">
                    <thead>
                      <tr className={t.tableHead}>
                        <th className="border border-black py-2 px-3 text-left font-bold">
                          ลำดับ / หมวดหมู่ค่าใช้จ่าย
                        </th>
                        <th className="border border-black py-2 px-3 text-right font-bold">
                          จำนวนเงิน (บาท)
                        </th>
                        <th className="border border-black py-2 px-3 text-right font-bold">
                          สัดส่วน
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {expenseCategoriesSorted.map(([cat, amt], idx) => {
                        const pct = totalExpense > 0 ? ((amt / totalExpense) * 100).toFixed(1) : '0.0';
                        return (
                          <tr key={cat} className={t.zebraRow}>
                            <td className="border border-black py-2.5 px-3 font-semibold">
                              {idx + 1}. {cat}
                            </td>
                            <td className="border border-black py-2.5 px-3 text-right font-mono font-bold">
                              {formatMoney(amt)}
                            </td>
                            <td className="border border-black py-2.5 px-3 text-right font-mono">
                              {pct}%
                            </td>
                          </tr>
                        );
                      })}
                      <tr className={`${t.tableHead} font-extrabold`}>
                        <td className="border border-black py-2.5 px-3 text-right">
                          รวมรายจ่ายประจำเดือนทั้งสิ้น
                        </td>
                        <td className="border border-black py-2.5 px-3 text-right font-mono">
                          {formatMoney(totalExpense)}
                        </td>
                        <td className="border border-black py-2.5 px-3 text-right font-mono">
                          100.0%
                        </td>
                      </tr>
                    </tbody>
                  </table>
                )}
              </div>

              {/* Maintenance Fund Summary Box */}
              <div className={`rounded-xl p-4 space-y-1.5 print-avoid-break ${t.fundBox}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-base">
                    🔨 กองทุนเงินระดมทุนซ่อมบำรุงอาคารและสาธารณูปโภค
                  </span>
                  <span className="font-mono font-extrabold text-base">
                    ยอดเครดิตสะสมรวม: {totalFundCredit.toLocaleString('th-TH')} บาท
                  </span>
                </div>
                <p className="text-xs leading-relaxed">
                  เงินระดมทุนจากเจ้าของร่วมเพื่อใช้ปรับปรุงซ่อมแซมระบบปั๊มน้ำ ลิฟต์ ระบบไฟฟ้า และโครงสร้างส่วนกลาง โดยนำมาหักลดหย่อนค่าส่วนกลางตามระเบียบที่กำหนด
                </p>
              </div>

              {/* Visual Collection Progress Bar (No individual rooms listed) */}
              <div className="border-2 border-black rounded-xl p-4 space-y-2.5 print-avoid-break bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-sm">
                    📊 สัดส่วนการชำระเงินของอาคาร (ทั้งหมด {rooms.length} ห้องชุด)
                  </span>
                  <span className="text-xs font-semibold text-neutral-700">
                    * สรุปภาพรวม ไม่แสดงเลขห้องหรือชื่อบุคคล
                  </span>
                </div>
                <div className="w-full h-5 rounded-md border-2 border-black overflow-hidden flex bg-white">
                  <div
                    className={`h-full ${t.barPaid}`}
                    style={{ width: `${collectionPct}%` }}
                    title="ชำระครบแล้ว"
                  />
                  <div
                    className={`h-full ${t.barPartial}`}
                    style={{ width: `${partialPct}%` }}
                    title="ชำระบางส่วน"
                  />
                </div>
                <div className="flex flex-wrap gap-x-6 gap-y-1.5 text-xs font-bold">
                  <span className="inline-flex items-center gap-2">
                    <span className={`inline-block w-4 h-4 border border-black ${t.barPaid}`} />
                    [✓] ชำระครบแล้ว: {paidRooms.length} ห้อง ({collectionPct}%)
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className={`inline-block w-4 h-4 border border-black ${t.barPartial}`} />
                    [◐] ชำระบางส่วน: {partialRooms.length} ห้อง
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="inline-block w-4 h-4 border-2 border-black bg-white" />
                    [ ] รอชำระ: {unpaidRooms.length} ห้อง
                  </span>
                </div>
              </div>
            </div>
          ) : (
            /* Resident Annual View */
            <div className="space-y-5">
              {/* 3 Large Annual Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 print-grid-3 gap-3.5 print-avoid-break">
                <div className={`rounded-xl p-4 ${t.cardIncome}`}>
                  <div className="text-sm font-bold text-neutral-800">
                    ▲ รายรับรวมทั้งปี ({currentThaiYear})
                  </div>
                  <div className={`kpi-num text-2xl font-extrabold font-mono mt-1 ${t.incomeText}`}>
                    +{formatMoney(totalYearIncome)} บ.
                  </div>
                </div>
                <div className={`rounded-xl p-4 ${t.cardExpense}`}>
                  <div className="text-sm font-bold text-neutral-800">
                    ▼ รายจ่ายรวมทั้งปี ({currentThaiYear})
                  </div>
                  <div className={`kpi-num text-2xl font-extrabold font-mono mt-1 ${t.expenseText}`}>
                    -{formatMoney(totalYearExpense)} บ.
                  </div>
                </div>
                <div className={`rounded-xl p-4 ${t.cardNet}`}>
                  <div className="text-sm font-bold text-neutral-800">
                    ◆ เงินคงเหลือสุทธิทั้งปี
                  </div>
                  <div className={`kpi-num text-2xl font-extrabold font-mono mt-1 ${t.netText}`}>
                    {yearNetSurplus >= 0 ? '+' : ''}
                    {formatMoney(yearNetSurplus)} บ.
                  </div>
                </div>
              </div>

              {/* 12-Month Breakdown Table */}
              <div className="space-y-2 print-avoid-break">
                <h3 className="section-title text-base font-extrabold text-black border-b-2 border-black pb-1">
                  1. ตารางสรุปรายรับ–รายจ่ายแยกตามเดือน (ประจำปี {currentThaiYear})
                </h3>
                <table className="a4-report-table w-full border-collapse border-2 border-black text-sm">
                  <thead>
                    <tr className={t.tableHead}>
                      <th className="border border-black py-2 px-3 text-left font-bold">เดือน</th>
                      <th className="border border-black py-2 px-3 text-right font-bold">
                        รายรับ (บาท)
                      </th>
                      <th className="border border-black py-2 px-3 text-right font-bold">
                        รายจ่าย (บาท)
                      </th>
                      <th className="border border-black py-2 px-3 text-right font-bold">
                        คงเหลือสุทธิ (บาท)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthlyBreakdown12.map((row) => (
                      <tr key={row.key} className={t.zebraRow}>
                        <td
                          className={`border border-black py-1.5 px-3 ${
                            row.hasData ? 'font-bold' : 'text-neutral-600'
                          }`}
                        >
                          {row.label}
                        </td>
                        <td className="border border-black py-1.5 px-3 text-right font-mono">
                          {row.hasData ? formatMoney(row.income) : '-'}
                        </td>
                        <td className="border border-black py-1.5 px-3 text-right font-mono">
                          {row.hasData ? formatMoney(row.expense) : '-'}
                        </td>
                        <td className="border border-black py-1.5 px-3 text-right font-mono font-bold">
                          {row.hasData
                            ? `${row.net >= 0 ? '+' : ''}${formatMoney(row.net)}`
                            : '-'}
                        </td>
                      </tr>
                    ))}
                    <tr className={`${t.tableHead} font-extrabold`}>
                      <td className="border border-black py-2 px-3 text-right">
                        รวมสะสมตลอดปี {currentThaiYear}
                      </td>
                      <td className="border border-black py-2 px-3 text-right font-mono">
                        +{formatMoney(totalYearIncome)}
                      </td>
                      <td className="border border-black py-2 px-3 text-right font-mono">
                        -{formatMoney(totalYearExpense)}
                      </td>
                      <td className="border border-black py-2 px-3 text-right font-mono">
                        {yearNetSurplus >= 0 ? '+' : ''}
                        {formatMoney(yearNetSurplus)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Annual Expense Categories Table */}
              <div className="space-y-2 print-avoid-break">
                <h3 className="section-title text-base font-extrabold text-black border-b-2 border-black pb-1">
                  2. สรุปหมวดหมู่รายจ่ายตลอดปี {currentThaiYear}
                </h3>
                {yearExpenseCategoriesSorted.length === 0 ? (
                  <div className="p-4 border-2 border-black rounded-xl text-center text-neutral-700 text-sm">
                    ไม่มีบันทึกรายการรายจ่ายในปีนี้
                  </div>
                ) : (
                  <table className="a4-report-table w-full border-collapse border-2 border-black text-sm">
                    <thead>
                      <tr className={t.tableHead}>
                        <th className="border border-black py-2 px-3 text-left font-bold">
                          หมวดหมู่รายจ่าย
                        </th>
                        <th className="border border-black py-2 px-3 text-right font-bold">
                          ยอดรวมทั้งปี (บาท)
                        </th>
                        <th className="border border-black py-2 px-3 text-right font-bold">
                          สัดส่วน
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {yearExpenseCategoriesSorted.map(([cat, amt], idx) => {
                        const pct =
                          totalYearExpense > 0 ? ((amt / totalYearExpense) * 100).toFixed(1) : '0.0';
                        return (
                          <tr key={cat} className={t.zebraRow}>
                            <td className="border border-black py-2 px-3 font-semibold">
                              {idx + 1}. {cat}
                            </td>
                            <td className="border border-black py-2 px-3 text-right font-mono font-bold">
                              {formatMoney(amt)}
                            </td>
                            <td className="border border-black py-2 px-3 text-right font-mono">
                              {pct}%
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )
        ) : reportType === 'monthly' ? (
          /* ================================================================ */
          /* EDITION 3: JURISTIC MONTHLY VIEW (ฉบับนิติบุคคล รายเดือน)       */
          /* ================================================================ */
          <div className="space-y-5">
            {/* 2x2 Large Executive Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 print-grid-2 gap-3.5 print-avoid-break">
              <div className={`rounded-xl p-4 ${t.cardRate}`}>
                <div className="text-sm font-bold text-neutral-800">
                  🏢 สถานะห้องชุด ({rooms.length} ห้อง)
                </div>
                <div className="kpi-num text-xl font-extrabold font-mono mt-1 text-black">
                  ชำระครบ {paidRooms.length} ห้อง ({collectionPct}%)
                </div>
                <div className="text-xs font-bold text-black mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                  <span>[◐] ชำระบางส่วน: {partialRooms.length} ห้อง</span>
                  <span>[!] ยังไม่ชำระ: {unpaidRooms.length} ห้อง</span>
                </div>
              </div>

              <div className={`rounded-xl p-4 ${t.cardIncome}`}>
                <div className="text-sm font-bold text-neutral-800">▲ รายรับรวมประจำเดือน</div>
                <div className={`kpi-num text-2xl font-extrabold font-mono mt-1 ${t.incomeText}`}>
                  +{formatMoney(totalIncome)} บ.
                </div>
                <div className="text-xs font-bold font-mono text-black mt-1.5">
                  💵 เงินสด: {formatMoney(cashIncomeTotal)} บ. ({cashIncomeCount}) &nbsp;|&nbsp; 🏦 โอน: {formatMoney(transferIncomeTotal)} บ. ({transferIncomeCount})
                </div>
              </div>

              <div className={`rounded-xl p-4 ${t.cardExpense}`}>
                <div className="text-sm font-bold text-neutral-800">▼ รายจ่ายรวมประจำเดือน</div>
                <div className={`kpi-num text-2xl font-extrabold font-mono mt-1 ${t.expenseText}`}>
                  -{formatMoney(totalExpense)} บ.
                </div>
                <div className="text-xs text-neutral-700 mt-1">
                  รวม {expenseTx.length} รายการ (จ่ายแล้ว {paidExpenseCount} • รอจ่าย {unpaidExpenseCount})
                </div>
              </div>

              <div className={`rounded-xl p-4 ${t.cardNet}`}>
                <div className="text-sm font-bold text-neutral-800">◆ คงเหลือสุทธิประจำงวด</div>
                <div className={`kpi-num text-2xl font-extrabold font-mono mt-1 ${t.netText}`}>
                  {netSurplus >= 0 ? '+' : ''}
                  {formatMoney(netSurplus)} บ.
                </div>
                <div className="text-xs text-neutral-700 mt-1">
                  {netSurplus >= 0 ? 'ดุลการเงินเป็นบวก' : 'รายจ่ายเกินรายรับ'} • เครดิตเงินระดมทุนคงเหลือ {totalFundCredit.toLocaleString('th-TH')} บ.
                </div>
              </div>
            </div>

            {/* Monthly Expense Itemization */}
            <div className="space-y-2">
              <h3 className="section-title text-base font-extrabold text-black border-b-2 border-black pb-1">
                1. รายละเอียดรายจ่าย ({formatThaiPeriod(selectedPeriod)}) — {expenseTx.length} รายการ
              </h3>
              {expenseTx.length === 0 ? (
                <div className="p-4 border-2 border-black rounded-xl text-neutral-700 text-center text-sm">
                  ไม่มีรายการรายจ่ายที่บันทึกในรอบเดือนนี้
                </div>
              ) : (
                <table className="a4-report-table w-full border-collapse border-2 border-black text-sm text-black">
                  <thead>
                    <tr className={t.tableHead}>
                      <th className="border border-black py-2 px-2.5 text-left">วันที่</th>
                      <th className="border border-black py-2 px-2.5 text-left">กองทุน</th>
                      <th className="border border-black py-2 px-2.5 text-left">หมวดหมู่ / รายละเอียด</th>
                      <th className="border border-black py-2 px-2.5 text-right">จำนวนเงิน (บาท)</th>
                      <th className="border border-black py-2 px-2.5 text-center">สถานะ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenseTx.map((tx) => (
                      <tr key={tx.id} className={t.zebraRow}>
                        <td className="border border-black py-2 px-2.5 font-mono text-xs">
                          <div>{formatThaiDateShort(tx.tx_date)}</div>
                          {tx.billing_period && (
                            <div className="text-[11px] text-neutral-700 font-sans">
                              (งวด {formatThaiPeriod(tx.billing_period)})
                            </div>
                          )}
                        </td>
                        <td className="border border-black py-2 px-2.5">
                          {tx.fund_type === 'maintenance_fund' ? 'กองทุนซ่อมบำรุง' : 'กองทุนดำเนินงาน'}
                        </td>
                        <td className="border border-black py-2 px-2.5">
                          <div className="font-bold">{tx.category}</div>
                          {tx.note && tx.note !== tx.category && (
                            <div className="text-xs text-neutral-700">{tx.note}</div>
                          )}
                        </td>
                        <td className="border border-black py-2 px-2.5 text-right font-mono font-bold">
                          {formatMoney(Number(tx.amount))}
                        </td>
                        <td className="border border-black py-2 px-2.5 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-xs ${
                              tx.is_paid !== false ? t.statusPillPaid : t.statusPillUnpaid
                            }`}
                          >
                            {tx.is_paid !== false ? '✓ จ่ายแล้ว' : '⏳ รอจ่าย'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* 3-Column Large-Text Room Status Grid (Color & B&W Safe) */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black pb-1.5">
                <h3 className="section-title text-base font-extrabold text-black">
                  2. สรุปสถานะการชำระเงินรายห้อง ครบทุกห้องชุด ({formatThaiPeriod(selectedPeriod)})
                </h3>
              </div>

              <div className="flex flex-wrap gap-4 text-xs font-bold bg-neutral-50 border border-black rounded-lg p-2.5 print-avoid-break">
                <span className="inline-flex items-center gap-1.5">
                  <span className={`inline-block w-4 h-4 rounded ${t.roomPaid}`} />
                  [✓] ชำระครบแล้ว ({paidRooms.length} ห้อง)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className={`inline-block w-4 h-4 rounded ${t.roomPartial}`} />
                  [◐] ชำระบางส่วน ({partialRooms.length} ห้อง)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className={`inline-block w-4 h-4 rounded ${t.roomUnpaid}`} />
                  [!] ค้างชำระ / ยังไม่ชำระ ({unpaidRooms.length} ห้อง)
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 print-grid-3 gap-2">
                {rooms.map((room) => {
                  const log = effectiveLogMap[room.room_no];
                  const bill = billMap[room.room_no];
                  const isPaid = !!log?.is_paid;
                  const amt = bill ? bill.total_amount : 0;
                  const paySummary = getLogPaymentSummary(log, amt);
                  const isPartial = paySummary.status === 'partial';

                  const boxClass = isPaid ? t.roomPaid : isPartial ? t.roomPartial : t.roomUnpaid;
                  const prefix = isPaid ? '✓' : isPartial ? '◐' : '!';
                  const statusLabel = isPaid
                    ? log?.is_late_payment
                      ? 'ชำระ(ล่าช้า)'
                      : 'ชำระแล้ว'
                    : isPartial
                    ? `ค้าง ${paySummary.remainingAmount.toLocaleString('th-TH')} (จ่าย ${paySummary.paidAmount.toLocaleString('th-TH')})`
                    : `ค้าง ${amt.toLocaleString('th-TH')} บ.`;

                  return (
                    <div
                      key={room.room_no}
                      className={`room-cell print-avoid-break rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs ${boxClass}`}
                    >
                      <span className="font-mono font-extrabold">
                        [{prefix}] {formatRoomNo(room.room_no)}
                      </span>
                      <span className="font-mono text-right">{statusLabel}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          /* ================================================================ */
          /* EDITION 4: JURISTIC ANNUAL VIEW (ฉบับนิติบุคคล รายปี)           */
          /* ================================================================ */
          <div className="space-y-5">
            {/* 2x2 Annual Executive Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 print-grid-2 gap-3.5 print-avoid-break">
              <div className={`rounded-xl p-4 ${t.cardIncome}`}>
                <div className="text-sm font-bold text-neutral-800">
                  ▲ รายรับรวมทั้งปี ({currentThaiYear})
                </div>
                <div className={`kpi-num text-2xl font-extrabold font-mono mt-1 ${t.incomeText}`}>
                  +{formatMoney(totalYearIncome)} บ.
                </div>
                <div className="text-xs font-bold font-mono text-black mt-1.5">
                  💵 สด: {formatMoney(yearCashIncome)} บ. &nbsp;|&nbsp; 🏦 โอน: {formatMoney(yearTransferIncome)} บ.
                </div>
              </div>

              <div className={`rounded-xl p-4 ${t.cardExpense}`}>
                <div className="text-sm font-bold text-neutral-800">
                  ▼ รายจ่ายรวมทั้งปี ({currentThaiYear})
                </div>
                <div className={`kpi-num text-2xl font-extrabold font-mono mt-1 ${t.expenseText}`}>
                  -{formatMoney(totalYearExpense)} บ.
                </div>
                <div className="text-xs text-neutral-700 mt-1">
                  รวม {yearExpenseTx.length} รายการตลอดปี
                </div>
              </div>

              <div className={`rounded-xl p-4 ${t.cardNet}`}>
                <div className="text-sm font-bold text-neutral-800">◆ ยอดคงเหลือสุทธิประจำปี</div>
                <div className={`kpi-num text-2xl font-extrabold font-mono mt-1 ${t.netText}`}>
                  {yearNetSurplus >= 0 ? '+' : ''}
                  {formatMoney(yearNetSurplus)} บ.
                </div>
                <div className="text-xs text-neutral-700 mt-1">
                  {yearNetSurplus >= 0 ? 'ดุลการเงินเป็นบวก' : 'รายจ่ายเกินรายรับ'}
                </div>
              </div>

              <div className={`rounded-xl p-4 ${t.cardRate}`}>
                <div className="text-sm font-bold text-neutral-800">
                  🔨 กองทุนเงินระดมทุนซ่อมบำรุงคงเหลือ
                </div>
                <div className="kpi-num text-2xl font-extrabold font-mono mt-1 text-black">
                  {totalFundCredit.toLocaleString('th-TH')} บ.
                </div>
                <div className="text-xs text-neutral-700 mt-1">
                  เครดิตเงินระดมทุนสะสมทั้งหมด {rooms.length} ห้องชุด
                </div>
              </div>
            </div>

            {/* Annual Expense Categories */}
            <div className="space-y-2 print-avoid-break">
              <h3 className="section-title text-base font-extrabold text-black border-b-2 border-black pb-1">
                1. สรุปหมวดหมู่รายจ่ายตลอดปี {currentThaiYear} ({yearExpenseCategoriesSorted.length} หมวดหมู่)
              </h3>
              {yearExpenseCategoriesSorted.length === 0 ? (
                <div className="p-3 border-2 border-black rounded-xl text-center text-neutral-700 text-sm">
                  ไม่มีบันทึกรายการรายจ่ายในปีนี้
                </div>
              ) : (
                <table className="a4-report-table w-full border-collapse border-2 border-black text-sm">
                  <thead>
                    <tr className={t.tableHead}>
                      <th className="border border-black py-2 px-3 text-left">หมวดหมู่รายจ่าย</th>
                      <th className="border border-black py-2 px-3 text-right">จำนวนเงิน (บาท)</th>
                      <th className="border border-black py-2 px-3 text-right">สัดส่วน</th>
                    </tr>
                  </thead>
                  <tbody>
                    {yearExpenseCategoriesSorted.map(([cat, amt], idx) => {
                      const pct =
                        totalYearExpense > 0 ? ((amt / totalYearExpense) * 100).toFixed(1) : '0.0';
                      return (
                        <tr key={cat} className={t.zebraRow}>
                          <td className="border border-black py-2 px-3 font-semibold">
                            {idx + 1}. {cat}
                          </td>
                          <td className="border border-black py-2 px-3 text-right font-mono font-bold">
                            {formatMoney(amt)}
                          </td>
                          <td className="border border-black py-2 px-3 text-right font-mono">
                            {pct}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Itemized Annual Expenses Table */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black pb-1">
                <h3 className="section-title text-base font-extrabold text-black">
                  2. รายละเอียดรายการรายจ่ายสะสมตลอดปี {currentThaiYear} ({yearExpenseTx.length} รายการ)
                </h3>
                <span className="text-xs font-mono font-extrabold text-black">
                  รวมทั้งสิ้น {formatMoney(totalYearExpense)} บาท
                </span>
              </div>
              {yearExpenseTx.length === 0 ? (
                <div className="p-3 border-2 border-black rounded-xl text-neutral-700 text-center text-sm">
                  ไม่มีรายการรายจ่ายที่บันทึกในปีนี้
                </div>
              ) : (
                <table className="a4-report-table w-full border-collapse border-2 border-black text-sm text-black">
                  <thead>
                    <tr className={t.tableHead}>
                      <th className="border border-black py-2 px-2 text-left">วันที่จ่าย</th>
                      <th className="border border-black py-2 px-2 text-center">รอบบิล</th>
                      <th className="border border-black py-2 px-2 text-left">กองทุน</th>
                      <th className="border border-black py-2 px-2 text-left">หมวดหมู่ / รายละเอียด</th>
                      <th className="border border-black py-2 px-2 text-right">จำนวนเงิน (บาท)</th>
                      <th className="border border-black py-2 px-2 text-center">สถานะ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {yearExpenseTx.map((tx) => (
                      <tr key={tx.id} className={t.zebraRow}>
                        <td className="border border-black py-1.5 px-2 font-mono text-xs">
                          {formatThaiDateShort(tx.tx_date)}
                        </td>
                        <td className="border border-black py-1.5 px-2 text-center font-mono text-xs font-bold">
                          {formatThaiPeriod(getTransactionBillingPeriod(tx)) || '-'}
                        </td>
                        <td className="border border-black py-1.5 px-2">
                          {tx.fund_type === 'maintenance_fund' ? 'กองทุนซ่อมบำรุง' : 'กองทุนดำเนินงาน'}
                        </td>
                        <td className="border border-black py-1.5 px-2">
                          <div className="font-bold">{tx.category}</div>
                          {tx.note && tx.note !== tx.category && (
                            <div className="text-xs text-neutral-700">{tx.note}</div>
                          )}
                        </td>
                        <td className="border border-black py-1.5 px-2 text-right font-mono font-bold">
                          {formatMoney(Number(tx.amount))}
                        </td>
                        <td className="border border-black py-1.5 px-2 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-xs ${
                              tx.is_paid !== false ? t.statusPillPaid : t.statusPillUnpaid
                            }`}
                          >
                            {tx.is_paid !== false ? '✓ จ่ายแล้ว' : '⏳ รอจ่าย'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Priority Arrears Highlight Box (NO room type column) */}
            <div className={`rounded-xl p-4 space-y-2.5 ${t.highlightAlertBox}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-1.5">
                <h3 className="section-title text-base font-extrabold">
                  3. [!] สรุปเฉพาะห้องที่มียอดค้างชำระ / จ่ายไม่ครบ ({priorityArrearsRows.length} ห้อง)
                </h3>
                <span className="text-xs font-bold">เรียงจากยอดค้างมากไปน้อยเพื่อสะดวกต่อการติดตาม</span>
              </div>
              {priorityArrearsRows.length === 0 ? (
                <div className="p-3 bg-white border border-black rounded-lg text-center text-sm font-bold text-black">
                  ✓ ทุกห้องชุดชำระครบถ้วน ไม่มียอดค้างชำระ
                </div>
              ) : (
                <table className="a4-report-table w-full border-collapse border-2 border-black text-sm bg-white text-black">
                  <thead>
                    <tr className={t.tableHead}>
                      <th className="border border-black py-2 px-2.5 text-left">ห้องชุด</th>
                      <th className="border border-black py-2 px-2.5 text-left">สถานะห้อง / หมายเหตุ</th>
                      <th className="border border-black py-2 px-2.5 text-center">ค้างชำระ</th>
                      <th className="border border-black py-2 px-2.5 text-right">ยอดค้างสุทธิ (บาท)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {priorityArrearsRows.map((row) => (
                      <tr key={row.room.room_no} className={t.zebraRow}>
                        <td className="border border-black py-2 px-2.5 font-mono font-extrabold">
                          [!] {formatRoomNo(row.room.room_no)}
                        </td>
                        <td className="border border-black py-2 px-2.5">
                          <span className={row.room.status !== 'ปกติ' ? 'underline font-bold' : ''}>
                            {row.room.status}
                          </span>
                          {row.partialPaidAmt > 0 && (
                            <div className="text-xs font-bold">
                              ◐ จ่ายแล้วบางส่วน {formatMoney(row.partialPaidAmt)} บ.
                            </div>
                          )}
                        </td>
                        <td className="border border-black py-2 px-2.5 text-center font-mono font-bold">
                          {row.unpaidCount} งวด
                        </td>
                        <td className="border border-black py-2 px-2.5 text-right font-mono font-extrabold">
                          {formatMoney(row.totalArrears)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Full Room Annual Payment History Table (NO room type column, NO black ink blobs) */}
            <div className="space-y-2 pt-2 border-t-2 border-black">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="section-title text-base font-extrabold text-black">
                  4. ตารางประวัติการชำระเงินรายปี ครบทุกห้องชุด ({rooms.length} ห้องชุด)
                </h3>
                <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
                  <span>[✓] ชำระครบไม่มียอดค้าง</span>
                  <span>[!] มียอดค้างชำระ หรือสถานะพิเศษ</span>
                </div>
              </div>

              <table className="a4-report-table w-full border-collapse border-2 border-black text-sm text-black">
                <thead>
                  <tr className={t.tableHead}>
                    <th className="border border-black py-2 px-2.5 text-left">ห้องชุด</th>
                    <th className="border border-black py-2 px-2.5 text-center">สถานะห้อง</th>
                    <th className="border border-black py-2 px-2.5 text-center">ชำระแล้ว</th>
                    <th className="border border-black py-2 px-2.5 text-center">ค้างชำระ</th>
                    <th className="border border-black py-2 px-2.5 text-right">เครดิตเงินระดมทุนคงเหลือ</th>
                    <th className="border border-black py-2 px-2.5 text-right">ยอดค้างสุทธิ (บาท)</th>
                  </tr>
                </thead>
                <tbody>
                  {annualRoomRows.map((row) => {
                    const rowCls = row.hasIssueOrArrears
                      ? bw
                        ? 'bg-neutral-200 font-bold'
                        : 'bg-rose-50/70 font-bold'
                      : t.zebraRow;

                    return (
                      <tr key={row.room.room_no} className={rowCls}>
                        <td className="border border-black py-1.5 px-2.5 font-mono font-bold">
                          {row.hasIssueOrArrears
                            ? `[!] ${formatRoomNo(row.room.room_no)}`
                            : `✓ ${formatRoomNo(row.room.room_no)}`}
                        </td>
                        <td
                          className={`border border-black py-1.5 px-2.5 text-center ${
                            row.room.status !== 'ปกติ' ? 'underline font-extrabold' : ''
                          }`}
                        >
                          {row.room.status}
                        </td>
                        <td className="border border-black py-1.5 px-2.5 text-center font-mono">
                          {row.paidCount} งวด
                        </td>
                        <td
                          className={`border border-black py-1.5 px-2.5 text-center font-mono ${
                            row.unpaidCount > 0 ? 'font-extrabold underline' : ''
                          }`}
                        >
                          {row.unpaidCount > 0 ? `ค้าง ${row.unpaidCount} งวด` : '0 งวด'}
                        </td>
                        <td className="border border-black py-1.5 px-2.5 text-right font-mono">
                          {(Number(row.room.contribution_credit) || 0).toLocaleString('th-TH')}
                        </td>
                        <td className="border border-black py-1.5 px-2.5 text-right font-mono font-extrabold">
                          {row.totalArrears > 0 ? formatMoney(row.totalArrears) : '-'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Signature Footer */}
        <div className="print-avoid-break pt-6 mt-4 border-t-2 border-neutral-400 grid grid-cols-1 sm:grid-cols-2 print-grid-2 gap-8 text-center text-sm text-black">
          <div>
            <p className="font-medium">
              ลงชื่อ ............................................................ ผู้จัดทำรายงาน
            </p>
            <p className="text-xs text-neutral-700 mt-1">(วชิรดา เจ้าหน้าที่ทำระบบ)</p>
          </div>
          <div>
            <p className="font-medium">
              ลงชื่อ ............................................................ ผู้ตรวจรับรายงาน
            </p>
            <p className="text-xs text-neutral-700 mt-1">
              (ผู้จัดการนิติบุคคล / คณะกรรมการนิติบุคคลฯ)
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
