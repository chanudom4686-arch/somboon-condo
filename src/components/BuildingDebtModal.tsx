'use client';

// Building Debts & Liabilities Modal (Create New Debt, Record Repayments / Bill Offsets & Audit Log)
// Version 1.0

import React, { useState, useEffect, useCallback } from 'react';
import {
  BuildingDebt,
  BuildingDebtCreditorType,
  BuildingDebtPayment,
  BuildingDebtPaymentType,
  BuildingDebtType,
  Room,
} from '@/types/condo';
import { createClient } from '@/utils/supabase/client';
import { formatRoomNo } from '@/utils/billing';

export const BUILDING_DEBT_TYPE_META: Record<
  BuildingDebtType,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  owner_advance: {
    label: '🔧 เงินสำรองจ่ายจากเจ้าของห้อง',
    shortLabel: 'เงินสำรองจ่าย',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
  },
  contractor: {
    label: '🏗️ ค้างจ่ายผู้รับเหมา / ช่างซ่อม',
    shortLabel: 'ผู้รับเหมา/ช่าง',
    badgeClass: 'bg-orange-100 text-orange-900 border-orange-300',
  },
  utility: {
    label: '💧 ค้างจ่ายสาธารณูปโภค (น้ำ/ไฟ)',
    shortLabel: 'สาธารณูปโภค',
    badgeClass: 'bg-sky-100 text-sky-900 border-sky-300',
  },
  loan: {
    label: '🏦 เงินกู้ยืม / หนี้ระยะยาว',
    shortLabel: 'เงินกู้ยืม',
    badgeClass: 'bg-purple-100 text-purple-900 border-purple-300',
  },
  deposit: {
    label: '🛡️ เงินประกันรอคืน',
    shortLabel: 'เงินประกันรอคืน',
    badgeClass: 'bg-indigo-100 text-indigo-900 border-indigo-300',
  },
  other: {
    label: '📌 หนี้สินอื่นๆ',
    shortLabel: 'อื่นๆ',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
  },
};

const PAYMENT_TYPE_LABEL: Record<string, { label: string; badgeClass: string }> = {
  transfer: { label: '🏦 โอนคืน', badgeClass: 'bg-blue-100 text-blue-800' },
  cash: { label: '💵 เงินสด', badgeClass: 'bg-emerald-100 text-emerald-800' },
  bill_offset: { label: '🧾 หักบิล/ส่วนกลาง', badgeClass: 'bg-amber-100 text-amber-900' },
};

export function getBuildingDebtTypeMeta(debtType?: string | null) {
  const key = (debtType || 'other') as BuildingDebtType;
  return BUILDING_DEBT_TYPE_META[key] || BUILDING_DEBT_TYPE_META.other;
}

interface BuildingDebtModalProps {
  mode: 'create' | 'detail';
  debt?: BuildingDebt | null;
  rooms: Room[];
  currentPeriod: string;
  onClose: () => void;
  onChanged: () => void;
}

function getBangkokToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
}

function formatMoney(n: number): string {
  return Number(n || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const BuildingDebtModal: React.FC<BuildingDebtModalProps> = ({
  mode,
  debt,
  rooms,
  currentPeriod,
  onClose,
  onChanged,
}) => {
  const supabase = createClient();

  // Create form state
  const [debtType, setDebtType] = useState<BuildingDebtType>('owner_advance');
  const [title, setTitle] = useState<string>('');
  const [creditorType, setCreditorType] = useState<BuildingDebtCreditorType>('room');
  const [selectedRoomNo, setSelectedRoomNo] = useState<string>(rooms[0]?.room_no || '');
  const [creditorName, setCreditorName] = useState<string>(() => {
    const first = rooms[0];
    if (!first) return '';
    return `${formatRoomNo(first.room_no)} (${first.owner_name || 'เจ้าของห้อง'})`;
  });
  const [originalAmountStr, setOriginalAmountStr] = useState<string>('');
  const [incurredDate, setIncurredDate] = useState<string>(getBangkokToday);
  const [fundType, setFundType] = useState<'operating' | 'maintenance_fund'>('maintenance_fund');
  const [debtNote, setDebtNote] = useState<string>('');

  // Detail & repayment state
  const [liveDebt, setLiveDebt] = useState<BuildingDebt | null>(debt || null);
  const [payments, setPayments] = useState<BuildingDebtPayment[]>([]);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);

  const [paymentType, setPaymentType] = useState<BuildingDebtPaymentType>('transfer');
  const [recordExpenseTx, setRecordExpenseTx] = useState<boolean>(true);
  const [payAmountStr, setPayAmountStr] = useState<string>('');
  const [paymentDate, setPaymentDate] = useState<string>(getBangkokToday);
  const [refPeriod, setRefPeriod] = useState<string>(currentPeriod || getBangkokToday().slice(0, 7));
  const [payNote, setPayNote] = useState<string>('');

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const loadDetail = useCallback(
    async (debtId: string) => {
      setLoadingDetail(true);
      try {
        const [{ data: debtRow, error: debtErr }, { data: payRows, error: payErr }] =
          await Promise.all([
            supabase.from('building_debts').select('*').eq('id', debtId).maybeSingle(),
            supabase
              .from('building_debt_payments')
              .select('*')
              .eq('debt_id', debtId)
              .order('payment_date', { ascending: false })
              .order('created_at', { ascending: false }),
          ]);
        if (debtErr) throw debtErr;
        if (payErr) throw payErr;
        if (debtRow) setLiveDebt(debtRow as BuildingDebt);
        setPayments((payRows || []) as BuildingDebtPayment[]);
      } catch (err: any) {
        console.error('[BuildingDebtModal] loadDetail error:', err);
        setMessage({ text: 'โหลดข้อมูลหนี้ไม่สำเร็จ: ' + (err?.message || err), type: 'error' });
      } finally {
        setLoadingDetail(false);
      }
    },
    [supabase]
  );

  useEffect(() => {
    if (mode === 'detail' && debt?.id) {
      setLiveDebt(debt);
      loadDetail(debt.id);
    }
  }, [mode, debt?.id]);

  // Switch room selection auto-fills creditorName
  const handleSelectRoom = (roomNo: string) => {
    setSelectedRoomNo(roomNo);
    const found = rooms.find((r) => r.room_no === roomNo);
    if (found) {
      setCreditorName(`${formatRoomNo(found.room_no)} (${found.owner_name || 'เจ้าของห้อง'})`);
    }
  };

  // Switch creditor type
  const handleSwitchCreditorType = (nextType: BuildingDebtCreditorType) => {
    setCreditorType(nextType);
    if (nextType === 'room') {
      const target = rooms.find((r) => r.room_no === selectedRoomNo) || rooms[0];
      if (target) {
        setSelectedRoomNo(target.room_no);
        setCreditorName(`${formatRoomNo(target.room_no)} (${target.owner_name || 'เจ้าของห้อง'})`);
      }
    } else {
      setCreditorName('');
    }
  };

  // Smart default for recordExpenseTx based on payment type
  const handleSelectPaymentType = (nextType: BuildingDebtPaymentType) => {
    setPaymentType(nextType);
    setRecordExpenseTx(nextType !== 'bill_offset');
  };

  // CREATE NEW DEBT
  const handleCreateDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanCreditor = creditorName.trim();
    const origAmt = parseFloat(originalAmountStr);

    if (!cleanTitle) {
      setMessage({ text: 'กรุณาระบุรายละเอียดรายการหนี้', type: 'error' });
      return;
    }
    if (!cleanCreditor) {
      setMessage({ text: 'กรุณาระบุเจ้าหนี้ (เลขห้อง หรือหน่วยงานภายนอก)', type: 'error' });
      return;
    }
    if (!origAmt || Number.isNaN(origAmt) || origAmt <= 0) {
      setMessage({ text: 'กรุณาระบุยอดหนี้ตั้งต้นมากกว่า 0 บาท', type: 'error' });
      return;
    }

    setIsSubmitting(true);
    setMessage(null);
    try {
      const nowIso = new Date().toISOString();
      const { error } = await supabase.from('building_debts').insert({
        debt_type: debtType,
        title: cleanTitle,
        creditor_type: creditorType,
        room_no: creditorType === 'room' ? selectedRoomNo || null : null,
        creditor_name: cleanCreditor,
        original_amount: Number(origAmt.toFixed(2)),
        paid_amount: 0,
        remaining_amount: Number(origAmt.toFixed(2)),
        status: 'open',
        incurred_date: incurredDate || getBangkokToday(),
        fund_type: fundType,
        note: debtNote.trim() || null,
        updated_at: nowIso,
      });

      if (error) throw error;
      onChanged();
      onClose();
    } catch (err: any) {
      console.error('[BuildingDebtModal] create error:', err);
      setMessage({ text: 'บันทึกรายการหนี้ไม่สำเร็จ: ' + (err?.message || err), type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  // RECORD REPAYMENT / BILL OFFSET
  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!liveDebt) return;

    const amt = parseFloat(payAmountStr);
    if (!amt || Number.isNaN(amt) || amt <= 0) {
      setMessage({ text: 'กรุณาระบุจำนวนเงินที่จ่ายคืน/หักบิลมากกว่า 0 บาท', type: 'error' });
      return;
    }

    setIsSubmitting(true);
    setMessage(null);
    try {
      // Fetch fresh debt row to avoid stale math
      const { data: freshDebt, error: fetchErr } = await supabase
        .from('building_debts')
        .select('*')
        .eq('id', liveDebt.id)
        .single();
      if (fetchErr) throw fetchErr;

      const liveOriginal = Math.max(0, Number(freshDebt.original_amount) || 0);
      const livePaid = Math.max(0, Number(freshDebt.paid_amount) || 0);
      const liveRemaining = Math.max(0, Number(freshDebt.remaining_amount) || 0);

      if (amt > liveRemaining + 0.001) {
        setMessage({
          text: `ยอดที่ระบุ (${formatMoney(amt)} บ.) มากกว่ายอดหนี้คงเหลือ (${formatMoney(liveRemaining)} บ.)`,
          type: 'error',
        });
        return;
      }

      const appliedAmt = Number(Math.min(liveRemaining, amt).toFixed(2));
      const newPaid = Number((livePaid + appliedAmt).toFixed(2));
      const newRemaining = Math.max(0, Number((liveOriginal - newPaid).toFixed(2)));
      const newStatus = newRemaining <= 0 ? 'closed' : 'open';
      const nowIso = new Date().toISOString();
      const effectivePeriod = (refPeriod || paymentDate.slice(0, 7)).trim();

      let transactionId: string | null = null;
      if (recordExpenseTx) {
        const payMethodLabel =
          paymentType === 'cash'
            ? 'เงินสด'
            : paymentType === 'transfer'
            ? 'โอนเงิน'
            : 'หักบิล/ค่าส่วนกลาง';

        const { data: txRow, error: txErr } = await supabase
          .from('transactions')
          .insert({
            fund_type: freshDebt.fund_type === 'maintenance_fund' ? 'maintenance_fund' : 'operating',
            type: 'expense',
            category: 'ชำระหนี้สินอาคาร',
            amount: appliedAmt,
            tx_date: paymentDate || getBangkokToday(),
            billing_period: effectivePeriod,
            room_no: freshDebt.room_no || null,
            payment_method: payMethodLabel,
            is_paid: true,
            note: `ชำระหนี้: ${freshDebt.title} (${freshDebt.creditor_name})${payNote.trim() ? ` • ${payNote.trim()}` : ''}`,
          })
          .select('id')
          .single();

        if (txErr) throw txErr;
        transactionId = (txRow?.id as string) || null;
      }

      const { error: payInsErr } = await supabase.from('building_debt_payments').insert({
        debt_id: liveDebt.id,
        payment_date: paymentDate || getBangkokToday(),
        ref_period: effectivePeriod || null,
        payment_type: paymentType,
        amount: appliedAmt,
        balance_after: newRemaining,
        transaction_id: transactionId,
        note: payNote.trim() || null,
        created_by: 'admin',
      });
      if (payInsErr) throw payInsErr;

      const { error: updErr } = await supabase
        .from('building_debts')
        .update({
          paid_amount: newPaid,
          remaining_amount: newRemaining,
          status: newStatus,
          updated_at: nowIso,
        })
        .eq('id', liveDebt.id);
      if (updErr) throw updErr;

      setPayAmountStr('');
      setPayNote('');
      await loadDetail(liveDebt.id);
      onChanged();
      setMessage({
        text:
          newStatus === 'closed'
            ? `บันทึกชำระ ${formatMoney(appliedAmt)} บาท สำเร็จ — ปิดยอดหนี้รายการนี้เรียบร้อยแล้ว! ✅`
            : `บันทึกชำระ/หักบิล ${formatMoney(appliedAmt)} บาท สำเร็จ (คงเหลือ ${formatMoney(newRemaining)} บาท)`,
        type: 'success',
      });
    } catch (err: any) {
      console.error('[BuildingDebtModal] payment error:', err);
      setMessage({ text: 'บันทึกการชำระไม่สำเร็จ: ' + (err?.message || err), type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  // UNDO / DELETE SINGLE PAYMENT LOG
  const handleDeletePayment = async (item: BuildingDebtPayment) => {
    if (!liveDebt) return;
    const ok = window.confirm(
      `ยืนยันลบประวัติการชำระ ${formatMoney(item.amount)} บาท (วันที่ ${item.payment_date})?\n` +
        `• ระบบจะคำนวณยอดหนี้คงเหลือใหม่ให้อัตโนมัติ` +
        (item.transaction_id ? `\n• และจะลบรายการรายจ่ายที่เชื่อมในบัญชีรายรับ-รายจ่ายด้วย` : '')
    );
    if (!ok) return;

    setIsSubmitting(true);
    setMessage(null);
    try {
      const { error: delPayErr } = await supabase
        .from('building_debt_payments')
        .delete()
        .eq('id', item.id);
      if (delPayErr) throw delPayErr;

      if (item.transaction_id) {
        const { error: delTxErr } = await supabase
          .from('transactions')
          .delete()
          .eq('id', item.transaction_id);
        if (delTxErr) console.error('[BuildingDebtModal] linked tx delete error:', delTxErr);
      }

      // Recompute paid_amount from remaining logs (drift-proof)
      const { data: remainRows, error: sumErr } = await supabase
        .from('building_debt_payments')
        .select('amount')
        .eq('debt_id', liveDebt.id);
      if (sumErr) throw sumErr;

      const sumPaid = Number(
        (remainRows || []).reduce((s, r) => s + (Number(r.amount) || 0), 0).toFixed(2)
      );
      const orig = Math.max(0, Number(liveDebt.original_amount) || 0);
      const newRemaining = Math.max(0, Number((orig - sumPaid).toFixed(2)));
      const newStatus = newRemaining <= 0 ? 'closed' : 'open';

      const { error: updErr } = await supabase
        .from('building_debts')
        .update({
          paid_amount: sumPaid,
          remaining_amount: newRemaining,
          status: newStatus,
          updated_at: new Date().toISOString(),
        })
        .eq('id', liveDebt.id);
      if (updErr) throw updErr;

      await loadDetail(liveDebt.id);
      onChanged();
      setMessage({ text: 'ลบประวัติการชำระและปรับยอดหนี้คงเหลือใหม่แล้ว', type: 'success' });
    } catch (err: any) {
      console.error('[BuildingDebtModal] deletePayment error:', err);
      setMessage({ text: 'ลบรายการไม่สำเร็จ: ' + (err?.message || err), type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  // DELETE ENTIRE DEBT RECORD
  const handleDeleteDebt = async () => {
    if (!liveDebt) return;
    const ok = window.confirm(
      `ยืนยันลบทะเบียนหนี้ "${liveDebt.title}" (${liveDebt.creditor_name}) และประวัติการจ่ายทั้งหมดใช่หรือไม่?\n(รายการรายจ่ายที่เคยบันทึกไว้ในตาราง transactions จะไม่ถูกลบอัตโนมัติ)`
    );
    if (!ok) return;

    setIsSubmitting(true);
    try {
      const { error } = await supabase.from('building_debts').delete().eq('id', liveDebt.id);
      if (error) throw error;
      onChanged();
      onClose();
    } catch (err: any) {
      setMessage({ text: 'ลบรายการหนี้ไม่สำเร็จ: ' + (err?.message || err), type: 'error' });
      setIsSubmitting(false);
    }
  };

  // ==========================================
  // VIEW: CREATE NEW DEBT
  // ==========================================
  if (mode === 'create') {
    return (
      <div className="fixed inset-0 z-50 bg-[#1E3A5F]/60 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto">
        <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-[#D9E2EC] overflow-hidden flex flex-col max-h-[92vh]">
          {/* Header */}
          <div className="shrink-0 bg-[#1E3A5F] text-[#EDF2F7] px-5 py-3.5 flex items-center justify-between border-b border-[#162D4A]">
            <div>
              <h3 className="text-base font-bold text-[#EDF2F7]">🏦 สร้างรายการหนี้สินอาคารใหม่</h3>
              <p className="text-xs text-[#D9E2EC]">บันทึกภาระหนี้ของตึกเพื่อติดตามการทยอยจ่ายคืน/หักบิล</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-[#162D4A] text-[#D9E2EC] hover:text-white flex items-center justify-center cursor-pointer shrink-0 transition"
            >
              ✕
            </button>
          </div>

          <form onSubmit={handleCreateDebt} className="flex flex-col flex-1 min-h-0">
            <div className="p-4 space-y-3 text-xs flex-1 min-h-0 overflow-y-auto">
              {message && (
                <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 rounded-xl font-medium">
                  {message.text}
                </div>
              )}

              <div>
                <label className="text-slate-700 font-bold block mb-1">ประเภทหนี้</label>
                <select
                  value={debtType}
                  onChange={(e) => setDebtType(e.target.value as BuildingDebtType)}
                  className="w-full border border-slate-300 rounded-xl p-2 bg-white font-semibold text-slate-800"
                >
                  {(Object.keys(BUILDING_DEBT_TYPE_META) as BuildingDebtType[]).map((key) => (
                    <option key={key} value={key}>
                      {BUILDING_DEBT_TYPE_META[key].label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-slate-700 font-bold block mb-1">
                  รายละเอียดหนี้ <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="เช่น สำรองจ่ายค่าซ่อมปั๊มน้ำ / ค้างค่าลิฟต์งวดที่ 2"
                  className="w-full border border-slate-300 rounded-xl p-2 bg-white"
                  required
                />
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                <label className="text-slate-700 font-bold block">เจ้าหนี้ (เลขห้องหรือหน่วยงานภายนอก)</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSwitchCreditorType('room')}
                    className={`py-1.5 px-2 rounded-lg border font-bold text-[11px] cursor-pointer transition ${
                      creditorType === 'room'
                        ? 'bg-[#1E3A5F] text-white border-[#162D4A]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    🏠 เจ้าของห้องในตึก
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchCreditorType('external')}
                    className={`py-1.5 px-2 rounded-lg border font-bold text-[11px] cursor-pointer transition ${
                      creditorType === 'external'
                        ? 'bg-[#1E3A5F] text-white border-[#162D4A]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    🏢 หน่วยงาน / บุคคลภายนอก
                  </button>
                </div>

                {creditorType === 'room' ? (
                  <div className="space-y-1.5">
                    <select
                      value={selectedRoomNo}
                      onChange={(e) => handleSelectRoom(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg p-2 bg-white font-semibold"
                    >
                      {rooms.map((r) => (
                        <option key={r.room_no} value={r.room_no}>
                          {formatRoomNo(r.room_no)} — {r.owner_name || 'ไม่ระบุชื่อ'}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={creditorName}
                      onChange={(e) => setCreditorName(e.target.value)}
                      placeholder="ชื่อเจ้าหนี้ที่แสดงในทะเบียน"
                      className="w-full border border-slate-300 rounded-lg p-1.5 bg-white"
                    />
                  </div>
                ) : (
                  <input
                    type="text"
                    value={creditorName}
                    onChange={(e) => setCreditorName(e.target.value)}
                    placeholder="เช่น การประปานครหลวง / บริษัท ลิฟต์ จำกัด / ช่างสมชาย"
                    className="w-full border border-slate-300 rounded-lg p-2 bg-white"
                    required
                  />
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-slate-700 font-bold block mb-1">
                    ยอดหนี้ตั้งต้น (บาท) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={originalAmountStr}
                    onChange={(e) => setOriginalAmountStr(e.target.value)}
                    placeholder="0.00"
                    className="w-full border border-slate-300 rounded-xl p-2 bg-white font-mono font-bold text-rose-700 text-sm"
                    required
                  />
                </div>
                <div>
                  <label className="text-slate-700 font-bold block mb-1">วันที่เกิดหนี้</label>
                  <input
                    type="date"
                    value={incurredDate}
                    onChange={(e) => setIncurredDate(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl p-2 bg-white font-mono"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="text-slate-700 font-bold block mb-1">กองทุนที่เกี่ยวข้อง (เมื่อบันทึกเป็นรายจ่าย)</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setFundType('maintenance_fund')}
                    className={`py-2 px-2 rounded-xl border font-bold text-[11px] cursor-pointer transition ${
                      fundType === 'maintenance_fund'
                        ? 'bg-amber-600 text-white border-amber-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    🔨 กองทุนซ่อมบำรุงใหญ่
                  </button>
                  <button
                    type="button"
                    onClick={() => setFundType('operating')}
                    className={`py-2 px-2 rounded-xl border font-bold text-[11px] cursor-pointer transition ${
                      fundType === 'operating'
                        ? 'bg-blue-600 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    🏢 กองทุนดำเนินงานปกติ
                  </button>
                </div>
              </div>

              <div>
                <label className="text-slate-600 font-medium block mb-1">หมายเหตุเพิ่มเติม (ถ้ามี)</label>
                <textarea
                  value={debtNote}
                  onChange={(e) => setDebtNote(e.target.value)}
                  rows={2}
                  placeholder="เช่น เลขที่ใบเสร็จ/ใบแจ้งหนี้ หรือเงื่อนไขการผ่อนจ่ายคืน"
                  className="w-full border border-slate-300 rounded-xl p-2 bg-white"
                />
              </div>
            </div>

            {/* Footer */}
            <div className="shrink-0 p-3 bg-slate-50 border-t border-slate-200 flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2.5 border border-slate-300 text-slate-700 font-bold rounded-xl text-xs hover:bg-slate-100 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex-1 py-2.5 bg-[#1E3A5F] hover:bg-[#162D4A] text-white font-bold rounded-xl text-xs shadow-sm disabled:opacity-50 cursor-pointer"
              >
                {isSubmitting ? 'กำลังบันทึก...' : '💾 บันทึกรายการหนี้'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // ==========================================
  // VIEW: DETAIL, REPAYMENT & AUDIT LOG
  // ==========================================
  if (!liveDebt) return null;

  const typeMeta = getBuildingDebtTypeMeta(liveDebt.debt_type);
  const orig = Math.max(0, Number(liveDebt.original_amount) || 0);
  const paid = Math.max(0, Number(liveDebt.paid_amount) || 0);
  const remaining = Math.max(0, Number(liveDebt.remaining_amount) || 0);
  const pct = orig > 0 ? Math.min(100, Math.round((paid / orig) * 100)) : 0;
  const isClosed = liveDebt.status === 'closed' || remaining <= 0;

  return (
    <div className="fixed inset-0 z-50 bg-[#1E3A5F]/60 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto">
      <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl border border-[#D9E2EC] overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="shrink-0 bg-[#1E3A5F] text-[#EDF2F7] px-5 py-3.5 flex items-center justify-between gap-2 border-b border-[#162D4A]">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-[#EDF2F7] truncate">{liveDebt.title}</h3>
            <p className="text-xs text-[#D9E2EC] truncate">
              เจ้าหนี้: {liveDebt.creditor_name} • เกิดหนี้: {liveDebt.incurred_date}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#162D4A] text-[#D9E2EC] hover:text-white flex items-center justify-center cursor-pointer shrink-0 transition"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4 text-xs flex-1 min-h-0 overflow-y-auto">
          {message && (
            <div
              className={`p-2.5 rounded-xl border flex justify-between items-center font-medium ${
                message.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-red-50 text-red-700 border-red-200'
              }`}
            >
              <span>{message.text}</span>
              <button type="button" onClick={() => setMessage(null)} className="font-bold cursor-pointer">
                ✕
              </button>
            </div>
          )}

          {/* Summary Card */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`px-2 py-0.5 rounded-full border text-[10.5px] font-bold ${typeMeta.badgeClass}`}>
                  {typeMeta.shortLabel}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white border border-slate-300 text-slate-700 text-[10.5px] font-semibold">
                  {liveDebt.fund_type === 'maintenance_fund' ? '🔨 กองทุนซ่อมบำรุงใหญ่' : '🏢 กองทุนดำเนินงาน'}
                </span>
              </div>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                  isClosed
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : 'bg-amber-100 text-amber-900 border-amber-300'
                }`}
              >
                {isClosed ? '✅ ปิดยอดแล้ว' : '⏳ ค้างชำระ'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="bg-white border border-slate-200 rounded-xl p-2.5">
                <div className="text-[10.5px] text-slate-500">ยอดหนี้ตั้งต้น</div>
                <div className="font-mono font-bold text-slate-900 text-sm sm:text-base mt-0.5">
                  {formatMoney(orig)}
                </div>
              </div>
              <div className="bg-white border border-emerald-200 rounded-xl p-2.5">
                <div className="text-[10.5px] text-emerald-700">จ่ายคืน/หักแล้ว</div>
                <div className="font-mono font-bold text-emerald-700 text-sm sm:text-base mt-0.5">
                  {formatMoney(paid)}
                </div>
              </div>
              <div className="bg-white border border-rose-200 rounded-xl p-2.5">
                <div className="text-[10.5px] text-rose-700">ยอดหนี้คงเหลือ</div>
                <div className="font-mono font-extrabold text-rose-700 text-sm sm:text-base mt-0.5">
                  {formatMoney(remaining)}
                </div>
              </div>
            </div>

            <div>
              <div className="flex justify-between text-[10.5px] text-slate-600 mb-1">
                <span>ความคืบหน้าการชำระหนี้</span>
                <span className="font-mono font-bold">{pct}%</span>
              </div>
              <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${isClosed ? 'bg-emerald-600' : 'bg-blue-600'}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>

            {liveDebt.note && (
              <div className="text-[11px] text-slate-700 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                <b>หมายเหตุ:</b> {liveDebt.note}
              </div>
            )}
          </div>

          {/* Record Repayment / Bill Offset Form */}
          {!isClosed && (
            <form
              onSubmit={handleRecordPayment}
              className="border border-blue-200 bg-blue-50/50 rounded-2xl p-3.5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-bold text-slate-900">➕ บันทึกการทยอยจ่าย / หักบิล</h4>
                <button
                  type="button"
                  onClick={() => setPayAmountStr(String(remaining))}
                  className="px-2.5 py-1 bg-white hover:bg-blue-100 text-blue-700 border border-blue-300 rounded-lg font-bold text-[10.5px] cursor-pointer"
                >
                  ปิดยอดทั้งหมด ({formatMoney(remaining)} บ.)
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(['transfer', 'cash', 'bill_offset'] as BuildingDebtPaymentType[]).map((pt) => (
                  <button
                    key={pt}
                    type="button"
                    onClick={() => handleSelectPaymentType(pt)}
                    className={`py-2 px-1.5 rounded-xl border font-bold text-[11px] cursor-pointer transition ${
                      paymentType === pt
                        ? 'bg-[#1E3A5F] text-white border-[#162D4A]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {PAYMENT_TYPE_LABEL[pt].label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">จำนวนเงิน (บาท)</label>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={payAmountStr}
                    onChange={(e) => setPayAmountStr(e.target.value)}
                    placeholder={`ไม่เกิน ${remaining}`}
                    className="w-full border border-slate-300 rounded-xl p-2 bg-white font-mono font-bold text-blue-700"
                    required
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">วันที่จ่าย / หัก</label>
                  <input
                    type="date"
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl p-2 bg-white font-mono"
                    required
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">รอบบิลอ้างอิง</label>
                  <input
                    type="text"
                    value={refPeriod}
                    onChange={(e) => setRefPeriod(e.target.value)}
                    placeholder="เช่น 2027-01"
                    className="w-full border border-slate-300 rounded-xl p-2 bg-white font-mono"
                  />
                </div>
              </div>

              <div>
                <input
                  type="text"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  placeholder="หมายเหตุ เช่น โอนคืนงวดที่ 1 / หักค่าส่วนกลางประจำเดือน 2027-01"
                  className="w-full border border-slate-300 rounded-xl p-2 bg-white"
                />
              </div>

              <label className="flex items-start gap-2 cursor-pointer select-none bg-white border border-slate-200 rounded-xl p-2">
                <input
                  type="checkbox"
                  checked={recordExpenseTx}
                  onChange={(e) => setRecordExpenseTx(e.target.checked)}
                  className="w-3.5 h-3.5 mt-0.5 text-blue-600 rounded"
                />
                <span className="text-[11px] text-slate-700 leading-tight">
                  <b>บันทึกลงตารางรายรับ-รายจ่าย (`transactions`) พร้อมกัน</b>
                  <span className="block text-[10px] text-slate-500">
                    ตั้งต้นติ๊กไว้สำหรับโอน/เงินสด • ปิดไว้สำหรับหักบิลเพื่อป้องกันการนับรายจ่ายซ้ำ
                  </span>
                </span>
              </label>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-sm disabled:opacity-50 cursor-pointer"
              >
                {isSubmitting ? 'กำลังบันทึก...' : '💾 บันทึกการจ่ายคืน / หักบิล'}
              </button>
            </form>
          )}

          {/* Repayment History Log */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="font-bold text-slate-800">
                📜 ประวัติการจ่ายคืน / หักบิล ({payments.length} รายการ)
              </h4>
              {loadingDetail && <span className="text-[11px] text-slate-400">กำลังโหลด...</span>}
            </div>
            {payments.length === 0 ? (
              <div className="py-6 text-center text-slate-400 bg-slate-50 border border-slate-200 rounded-xl">
                ยังไม่มีประวัติการจ่ายคืนหรือหักบิล
              </div>
            ) : (
              <div className="border border-slate-200 rounded-xl overflow-hidden overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead className="bg-slate-100 text-slate-600">
                    <tr>
                      <th className="py-1.5 px-2.5 text-left">วันที่ / งวด</th>
                      <th className="py-1.5 px-2 text-left">รูปแบบ</th>
                      <th className="py-1.5 px-2 text-left">หมายเหตุ</th>
                      <th className="py-1.5 px-2 text-right">จำนวนเงิน</th>
                      <th className="py-1.5 px-2 text-right">คงเหลือ</th>
                      <th className="py-1.5 px-2 text-center">ลบ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {payments.map((p) => {
                      const pMeta = PAYMENT_TYPE_LABEL[p.payment_type] || PAYMENT_TYPE_LABEL.transfer;
                      return (
                        <tr key={p.id} className="hover:bg-slate-50">
                          <td className="py-1.5 px-2.5 whitespace-nowrap font-mono text-slate-700">
                            <div>{p.payment_date}</div>
                            {p.ref_period && (
                              <div className="text-[10px] text-slate-400">งวด {p.ref_period}</div>
                            )}
                          </td>
                          <td className="py-1.5 px-2 whitespace-nowrap">
                            <span className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${pMeta.badgeClass}`}>
                              {pMeta.label}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-slate-700">
                            {p.note || '-'}
                            {p.transaction_id && (
                              <span className="ml-1 text-[9.5px] px-1 py-0.2 rounded bg-slate-100 text-slate-500 border border-slate-200">
                                ลงบัญชีแล้ว
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                            -{formatMoney(p.amount)}
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono text-slate-800 whitespace-nowrap">
                            {formatMoney(p.balance_after)}
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() => handleDeletePayment(p)}
                              className="px-1.5 py-0.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold cursor-pointer disabled:opacity-40"
                              title="ลบรายการนี้และคืนยอดหนี้คงเหลือ"
                            >
                              ลบ
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleDeleteDebt}
            className="px-3 py-2 border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 font-bold rounded-xl text-xs cursor-pointer disabled:opacity-50"
          >
            🗑️ ลบรายการหนี้นี้
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-[#1E3A5F] hover:bg-[#162D4A] text-white font-bold rounded-xl text-xs cursor-pointer"
          >
            ปิดหน้าต่าง
          </button>
        </div>
      </div>
    </div>
  );
};
