'use client';

// Payment Recording Modal & Automatic Receipt Launcher with LINE Receipt Image Push
// Version 2.38 - 4-pocket wallet (owner_advance), Debt Restructure Plan deduction & bilingual receipt

import React, { useState, useRef } from 'react';
import { Room, MeterLog, CondoConfig } from '@/types/condo';
import { createClient } from '@/utils/supabase/client';
import {
  formatRoomNo,
  formatBillRoomNo,
  generateBillReceiptNo,
  calculateBill,
  isPeriodPastDue,
  calculateSuggestedLateFee,
  calculateBillWithAutoLateFee,
  getPrintableCustomItems,
  getLogPaidAmount,
  isLateFeeManuallyLocked,
  setLateFeeManualLockValue,
  isNormalRoomStatus,
} from '@/utils/billing';
import { commitBillWalletDeductions } from '@/utils/wallet';
import { syncBillDebtDeduction } from '@/utils/debtPlan';
import { DEFAULT_LINE_TEMPLATES, renderTemplatePrimaryText } from '@/utils/lineTemplates';
import { toPng } from 'html-to-image';

interface PaymentModalProps {
  room: Room;
  meterLog?: MeterLog | null;
  period: string;
  config: Partial<CondoConfig>;
  onClose: () => void;
  onPaymentSuccess: (paidRoomNo: string) => void;
  onOpenPrintReceipt?: (paidRoomNo: string) => void;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  room,
  meterLog,
  period,
  config,
  onClose,
  onPaymentSuccess,
  onOpenPrintReceipt,
}) => {
  const supabase = createClient();
  const receiptRef = useRef<HTMLDivElement>(null);

  const dueDay = Number(config.BILL_DUE_DAY) || 10;
  const autoPastDue = isPeriodPastDue(period, dueDay, config.LATE_FEE_CUTOFF_TIME || '09:00');

  const prevM = meterLog ? Number(meterLog.prev_meter) : Number(room.latest_meter) || 0;
  const currM = meterLog ? Number(meterLog.curr_meter) : prevM;
  const initialLateFee = calculateBillWithAutoLateFee(
    room,
    meterLog,
    period,
    config,
    new Date()
  ).bill.late_fee;

  const [isLatePayment, setIsLatePayment] = useState<boolean>(
    meterLog?.is_late_payment !== undefined ? !!meterLog.is_late_payment : autoPastDue || initialLateFee > 0
  );
  const [lateFeeStr, setLateFeeStr] = useState<string>(String(initialLateFee));
  const [lateFeeEditedByAdmin, setLateFeeEditedByAdmin] = useState<boolean>(false);

  const currentLateFee = Math.max(0, parseFloat(lateFeeStr) || 0);
  const isDeductionLocked = Boolean(meterLog?.is_paid || meterLog?.wallet_deduction_committed);
  const contribDeductParam =
    meterLog && meterLog.contribution_deducted !== undefined && meterLog.contribution_deducted !== null
      ? Number(meterLog.contribution_deducted)
      : 0;
  const hasLockedDebtSnapshot = Boolean(
    meterLog &&
      (meterLog.is_paid || meterLog.debt_deduction_committed) &&
      (Number(meterLog.debt_installment_due) > 0 || meterLog.debt_plan_id)
  );
  const lockedDebtSnapshot = hasLockedDebtSnapshot
    ? {
        planId: meterLog?.debt_plan_id || null,
        installmentDue: Math.max(0, Number(meterLog?.debt_installment_due) || 0),
        balanceBefore:
          meterLog?.debt_balance_before !== null && meterLog?.debt_balance_before !== undefined
            ? Number(meterLog.debt_balance_before) || 0
            : 0,
        balanceAfter:
          meterLog?.debt_balance_after !== null && meterLog?.debt_balance_after !== undefined
            ? Number(meterLog.debt_balance_after) || 0
            : 0,
      }
    : null;
  const billCalcOptions = {
    ...(isDeductionLocked
      ? {
          explicitCommonFeePrepaidDeducted: Number(meterLog?.common_fee_prepaid_deducted) || 0,
          explicitOwnerAdvanceDeducted: Number(meterLog?.owner_advance_deducted) || 0,
          useLockedDeductions: true,
        }
      : {}),
    debtPlan: room.active_debt_plan || null,
    lockedDebtSnapshot,
  };
  const lockedPrepaidParam = isDeductionLocked ? Number(meterLog?.prepaid_deducted) || 0 : undefined;

  const billCalc = calculateBill(
    room,
    currM,
    period,
    config,
    meterLog ? Number(meterLog.special_items) || 0 : 0,
    meterLog?.special_items_note || '',
    Number(room.outstanding_balance) || 0,
    prevM,
    currentLateFee,
    contribDeductParam,
    lockedPrepaidParam,
    billCalcOptions
  );

  const totalDue = billCalc.total_amount;
  const alreadyPaid = getLogPaidAmount(meterLog);
  const remainingDue = Math.max(0, Number((totalDue - alreadyPaid).toFixed(2)));
  const hasAnyWalletDeduction =
    billCalc.contribution_deducted > 0 ||
    billCalc.common_fee_prepaid_deducted > 0 ||
    billCalc.owner_advance_deducted > 0 ||
    billCalc.prepaid_deducted > 0;
  const isZeroBahtDepositSettlement = remainingDue === 0 && hasAnyWalletDeduction;

  // Suggested Late Fee calculation (principal strictly excludes negotiated debt!)
  const suggested = calculateSuggestedLateFee(
    room,
    period,
    config,
    Math.max(0, billCalc.regular_bill_amount - currentLateFee),
    undefined,
    alreadyPaid
  );

  const [amountStr, setAmountStr] = useState<string>(String(remainingDue > 0 ? remainingDue : totalDue));
  const [paymentMethod, setPaymentMethod] = useState<'โอนเงิน' | 'เงินสด'>('โอนเงิน');
  const [note, setNote] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Success state for displaying receipt and pushing to LINE
  const [successReceipt, setSuccessReceipt] = useState<{
    receiptNo: string;
    paidAmount: number;
    paidTimestamp: string;
    paymentMethod: string;
    previouslyPaid: number;
    totalPaidAfter: number;
    remainingAfter: number;
    isPartial: boolean;
    debtPaidForPeriod: number;
    debtBalanceBefore: number;
    debtBalanceAfter: number;
  } | null>(null);
  const [isSendingLine, setIsSendingLine] = useState(false);
  const [isSavingReceiptOnly, setIsSavingReceiptOnly] = useState(false);
  const [isDownloadingReceipt, setIsDownloadingReceipt] = useState(false);
  const [lineSendSuccess, setLineSendSuccess] = useState<string | null>(null);
  const [lineSendError, setLineSendError] = useState<string | null>(null);

  // Sync amountStr when lateFee changes
  const handleLateFeeChange = (val: string) => {
    setLateFeeStr(val);
    setLateFeeEditedByAdmin(true);
    const lf = Math.max(0, parseFloat(val) || 0);
    const updatedBill = calculateBill(
      room,
      currM,
      period,
      config,
      meterLog ? Number(meterLog.special_items) || 0 : 0,
      meterLog?.special_items_note || '',
      Number(room.outstanding_balance) || 0,
      prevM,
      lf,
      contribDeductParam,
      lockedPrepaidParam,
      billCalcOptions
    );
    setAmountStr(String(Math.max(0, Number((updatedBill.total_amount - alreadyPaid).toFixed(2)))));
  };

  const amount = parseFloat(amountStr) || 0;
  const isOverpaid = amount > remainingDue;
  const overpaidAmount = isOverpaid ? Number((amount - remainingDue).toFixed(2)) : 0;
  const isPartialPayment = amount > 0 && amount < remainingDue;
  const remainingAfterThisPayment = isPartialPayment ? Number((remainingDue - amount).toFixed(2)) : 0;

  const handleSubmit = async () => {
    if (amount <= 0 && remainingDue > 0) {
      setErrorMessage('กรุณาระบุยอดเงินที่ชำระ');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const nowIso = new Date().toISOString();
      const { count: existingTxCount } = await supabase
        .from('transactions')
        .select('id', { count: 'exact', head: true })
        .eq('type', 'income')
        .eq('room_no', room.room_no)
        .eq('billing_period', period);
      const receiptSeq = (existingTxCount || 0) + 1;
      const receiptNo = generateBillReceiptNo(room.room_no, period, receiptSeq);

      const newPaidAmount = Math.min(totalDue, Number((alreadyPaid + amount).toFixed(2)));
      const willBeFullyPaid = amount >= remainingDue;
      const effectivePaidType = amount > 0 ? paymentMethod : 'หักจากเงินฝากล่วงหน้า';

      // 1. Upsert meter_logs with cumulative paid_amount, wallet deduction snapshots and full-paid flag
      const { error: logErr } = await supabase
        .from('meter_logs')
        .upsert(
          {
            period,
            room_no: room.room_no,
            prev_meter: billCalc.prev_meter,
            curr_meter: billCalc.curr_meter,
            units_used: billCalc.units_used,
            water_amount: billCalc.water_amount,
            wastewater_amount: billCalc.wastewater_amount,
            common_fee_amount: billCalc.common_fee,
            late_fee: currentLateFee,
            special_items: billCalc.special_items,
            special_items_note: billCalc.special_items_note || null,
            contribution_deducted: billCalc.contribution_deducted,
            common_fee_prepaid_deducted: billCalc.common_fee_prepaid_deducted,
            owner_advance_deducted: billCalc.owner_advance_deducted,
            prepaid_deducted: billCalc.prepaid_deducted,
            debt_plan_id: billCalc.debt_plan_id || null,
            debt_installment_due: billCalc.debt_installment_due,
            debt_balance_before: billCalc.debt_plan_id ? billCalc.debt_balance_before : null,
            debt_balance_after: billCalc.debt_plan_id ? billCalc.debt_balance_after : null,
            total_amount: billCalc.total_amount,
            paid_amount: newPaidAmount,
            is_paid: willBeFullyPaid,
            is_late_payment: isLatePayment,
            paid_type: effectivePaidType,
            paid_timestamp: nowIso,
            followup_status: 'none',
            note: meterLog?.note || null,
            recorded_at: meterLog?.recorded_at || nowIso,
          },
          { onConflict: 'period,room_no' }
        );

      if (logErr) throw logErr;

      // 1b. Commit wallet deductions atomically (idempotent — safe on partial payments)
      await commitBillWalletDeductions(supabase, {
        room,
        period,
        contributionDeducted: billCalc.contribution_deducted,
        commonFeePrepaidDeducted: billCalc.common_fee_prepaid_deducted,
        ownerAdvanceDeducted: billCalc.owner_advance_deducted,
        prepaidDeducted: billCalc.prepaid_deducted,
        createdBy: 'admin',
      });

      // 1c. Sync debt restructure plan installment deduction (regular bill settled first; idempotent)
      let debtPaidForPeriod = 0;
      let debtBalBefore = billCalc.debt_balance_before;
      let debtBalAfter = billCalc.debt_balance_after;
      if (billCalc.debt_plan_id && billCalc.debt_installment_due > 0) {
        const debtRes = await syncBillDebtDeduction(supabase, {
          roomNo: room.room_no,
          period,
          planId: billCalc.debt_plan_id,
          regularBillTotal: billCalc.regular_bill_amount,
          debtInstallmentDue: billCalc.debt_installment_due,
          newCumulativePaid: newPaidAmount,
          createdBy: 'admin',
        });
        debtPaidForPeriod = debtRes.totalDebtPaidForPeriod;
        debtBalBefore = debtRes.balanceBefore;
        debtBalAfter = debtRes.balanceAfter;
      }

      // If admin manually adjusted late fee during a partial payment, lock it so daily sync won't overwrite
      if (
        !willBeFullyPaid &&
        lateFeeEditedByAdmin &&
        isNormalRoomStatus(room.status) &&
        currentLateFee !== suggested.totalSuggestedLateFee &&
        !isLateFeeManuallyLocked(config, period, room.room_no)
      ) {
        await supabase.from('condo_config').upsert(
          {
            key: 'LATE_FEE_MANUAL_LOCKS',
            value: setLateFeeManualLockValue(config.LATE_FEE_MANUAL_LOCKS, period, room.room_no, true),
            updated_at: nowIso,
          },
          { onConflict: 'key' }
        );
      }

      // 2. If overpaid, add excess to prepaid_credit (bill deposit wallet)
      if (isOverpaid && overpaidAmount > 0) {
        const { data: freshRoom } = await supabase
          .from('rooms')
          .select('prepaid_credit')
          .eq('room_no', room.room_no)
          .single();
        const newPrepaid = Number(((Number(freshRoom?.prepaid_credit ?? room.prepaid_credit) || 0) + overpaidAmount).toFixed(2));
        await supabase
          .from('rooms')
          .update({
            prepaid_credit: newPrepaid,
            updated_at: nowIso,
          })
          .eq('room_no', room.room_no);

        await supabase.from('wallet_ledger').insert({
          room_no: room.room_no,
          wallet_type: 'prepaid',
          entry_type: 'credit_in',
          amount: overpaidAmount,
          balance_after: newPrepaid,
          ref_period: period,
          description_th: `ชำระบิลรอบ ${period} เกินยอด (${overpaidAmount} บาท) โอนเข้าเงินฝากเพื่อจ่ายบิล`,
          description_en: `Overpayment on period ${period} credited to bill deposit`,
          created_by: 'admin',
        });
      }

      // 3. Record accounting transaction ONLY when cash/transfer amount > 0 (avoid 0-baht rows when settled via deposit)
      if (amount > 0) {
        const { error: txErr } = await supabase.from('transactions').insert({
          fund_type: 'operating',
          type: 'income',
          category: 'รับชำระบิลค่าน้ำและค่าส่วนกลาง',
          amount: amount,
          tx_date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }),
          billing_period: period,
          room_no: room.room_no,
          payment_method: paymentMethod,
          note: `ห้อง ${formatBillRoomNo(room.room_no)} รอบบิล ${period} (ใบเสร็จ: ${receiptNo} • ${paymentMethod}${isLatePayment ? ' • ชำระล่าช้า' : ''}${!willBeFullyPaid ? ` • ชำระบางส่วน (คงเหลือ ${remainingAfterThisPayment.toLocaleString()} บ.)` : alreadyPaid > 0 ? ' • ชำระส่วนที่เหลือครบแล้ว' : ''}) ${note ? `[${note}]` : ''}`,
        });
        if (txErr) console.error('Transaction insert error:', txErr);
      }

      // Show receipt view with option to push image to LINE
      setSuccessReceipt({
        receiptNo,
        paidAmount: amount,
        paidTimestamp: nowIso,
        paymentMethod: effectivePaidType,
        previouslyPaid: alreadyPaid,
        totalPaidAfter: newPaidAmount,
        remainingAfter: remainingAfterThisPayment,
        isPartial: !willBeFullyPaid,
        debtPaidForPeriod,
        debtBalanceBefore: debtBalBefore,
        debtBalanceAfter: debtBalAfter,
      });

      onPaymentSuccess(room.room_no);
    } catch (err: any) {
      console.error('Payment record error:', err);
      setErrorMessage('บันทึกการชำระเงินไม่สำเร็จ: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Shared helper: render receipt DOM node to high-res PNG dataURL (Retina 2.5x)
  const captureReceiptPngDataUrl = async () => {
    if (!receiptRef.current) {
      throw new Error('ไม่สามารถเตรียมพื้นที่สร้างรูปใบเสร็จได้');
    }
    const dataUrl = await toPng(receiptRef.current, {
      cacheBust: true,
      pixelRatio: 2.5,
      quality: 1,
      backgroundColor: '#ffffff',
    });
    const receiptNoClean = (
      successReceipt?.receiptNo || `rec-${room.room_no}`
    ).replace(/[^a-zA-Z0-9_-]/g, '_');
    return { dataUrl, receiptNoClean };
  };

  // Shared helper: upload receipt PNG to Supabase Storage and record slip_url for 0-quota webhook reply
  const uploadAndSaveReceiptImage = async (saveNotePrefix?: string) => {
    const { dataUrl, receiptNoClean } = await captureReceiptPngDataUrl();
    const blobRes = await fetch(dataUrl);
    const blob = await blobRes.blob();
    const filePath = `receipts/${receiptNoClean}_${Date.now()}.png`;

    const { data: uploadData, error: uploadErr } = await supabase.storage
      .from('slips')
      .upload(filePath, blob, {
        contentType: 'image/png',
        upsert: true,
      });

    if (uploadErr) throw uploadErr;

    const { data: urlData } = supabase.storage
      .from('slips')
      .getPublicUrl(uploadData.path);
    const publicReceiptUrl = urlData.publicUrl;

    await supabase
      .from('meter_logs')
      .update({
        slip_url: publicReceiptUrl,
        followup_status: 'receipt_sent',
        followup_note: saveNotePrefix
          ? `${saveNotePrefix}|${new Date().toISOString()}`
          : new Date().toISOString(),
      })
      .eq('period', period)
      .eq('room_no', room.room_no);

    return publicReceiptUrl;
  };

  // 0-Quota: save receipt image in system so resident can type "ใบเสร็จ" in LINE to view for free
  const handleSaveReceiptImageOnly = async () => {
    if (!receiptRef.current) return;
    setIsSavingReceiptOnly(true);
    setLineSendSuccess(null);
    setLineSendError(null);

    try {
      await uploadAndSaveReceiptImage('saved_no_push');
      setLineSendSuccess(
        'บันทึกรูปใบเสร็จเก็บไว้ในระบบแล้ว (0 โควต้า) — ลูกบ้านพิมพ์ "ใบเสร็จ" ใน LINE เพื่อดูได้ฟรีทันที!'
      );
    } catch (err: any) {
      console.error('Save receipt image only error:', err);
      setLineSendError(err?.message || 'เกิดข้อผิดพลาดในการบันทึกรูปใบเสร็จ');
    } finally {
      setIsSavingReceiptOnly(false);
    }
  };

  // 0-Quota: download PNG locally so admin can send it via LINE OA Manager 1:1 chat for free
  const handleDownloadReceiptPng = async () => {
    if (!receiptRef.current) return;
    setIsDownloadingReceipt(true);
    setLineSendSuccess(null);
    setLineSendError(null);

    try {
      const { dataUrl, receiptNoClean } = await captureReceiptPngDataUrl();
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `receipt_${receiptNoClean}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setLineSendSuccess(
        'ดาวน์โหลดรูปใบเสร็จ PNG แล้ว — สามารถลากส่งในแชท 1:1 บน LINE OA Manager ได้ฟรี (0 โควต้า)'
      );
    } catch (err: any) {
      console.error('Download receipt PNG error:', err);
      setLineSendError(err?.message || 'เกิดข้อผิดพลาดในการดาวน์โหลดรูปใบเสร็จ');
    } finally {
      setIsDownloadingReceipt(false);
    }
  };

  // Convert receipt DOM to PNG image, upload to Supabase Storage, and push to LINE
  const handleSendReceiptImageToLine = async () => {
    if (!receiptRef.current) return;
    setIsSendingLine(true);
    setLineSendSuccess(null);
    setLineSendError(null);

    try {
      const publicReceiptUrl = await uploadAndSaveReceiptImage();

      // 5. Call LINE Push API using Studio Receipt Caption Template
      const paidDateObj = successReceipt?.paidTimestamp
        ? new Date(successReceipt.paidTimestamp)
        : new Date();
      const paidDateTh = paidDateObj.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' });
      const paidDateEn = paidDateObj.toLocaleDateString('en-GB', { timeZone: 'Asia/Bangkok' });
      const isDepositSettlement = successReceipt?.paymentMethod === 'หักจากเงินฝากล่วงหน้า';
      const isCash = !isDepositSettlement && paymentMethod === 'เงินสด';
      const paymentMethodTh = isDepositSettlement
        ? 'หักจากเงินฝากล่วงหน้า'
        : isCash
        ? 'เงินสด'
        : 'โอนเงิน';
      const paymentMethodEn = isDepositSettlement
        ? 'Prepaid Deposit Deduction'
        : isCash
        ? 'Cash'
        : 'Bank Transfer';
      const remStr = successReceipt?.isPartial
        ? successReceipt.remainingAfter.toLocaleString('th-TH', { minimumFractionDigits: 2 })
        : '';
      const paymentStatusTh = successReceipt?.isPartial
        ? `🟡 ชำระบางส่วน (คงเหลือค้างชำระ ${remStr} บาท)`
        : '✅ ชำระครบแล้ว';
      const paymentStatusEn = successReceipt?.isPartial
        ? `🟡 Partial Payment (Remaining: ${remStr} THB)`
        : '✅ Paid in Full';
      const partialNoteText = successReceipt?.isPartial
        ? `\n🟡 ชำระบางส่วน • คงเหลือค้างชำระ / Remaining: ${remStr} บาท / THB`
        : '';
      const receiptCaptionText = renderTemplatePrimaryText(
        config.LINE_RECEIPT_CAPTION,
        DEFAULT_LINE_TEMPLATES.LINE_RECEIPT_CAPTION.defaultBubbles,
        {
          condo_name: config.CONDO_NAME || 'สมบูรณ์คอนโดทาวน์ (674)',
          room_no: formatBillRoomNo(room.room_no),
          period,
          receipt_no: successReceipt?.receiptNo || generateBillReceiptNo(room.room_no, period, 1),
          paid_amount: amount.toLocaleString('th-TH', { minimumFractionDigits: 2 }),
          payment_date: paidDateTh,
          payment_date_th: paidDateTh,
          payment_date_en: paidDateEn,
          payment_method: successReceipt?.paymentMethod || paymentMethod,
          payment_method_th: paymentMethodTh,
          payment_method_en: paymentMethodEn,
          payment_status_th: paymentStatusTh,
          payment_status_en: paymentStatusEn,
          partial_note: partialNoteText,
        }
      );

      const pushRes = await fetch('/api/line/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'receipt_image',
          roomNo: room.room_no,
          imageUrl: publicReceiptUrl,
          period,
          receiptText: receiptCaptionText,
        }),
      });

      const pushJson = await pushRes.json();
      if (!pushRes.ok) {
        throw new Error(pushJson.error || 'ส่งรูปใบเสร็จไปที่ LINE ไม่สำเร็จ');
      }

      setLineSendSuccess(`ส่งรูปใบเสร็จเข้า LINE ห้อง ${formatRoomNo(room.room_no)} เรียบร้อยแล้ว!`);
    } catch (err: any) {
      console.error('Send receipt image error:', err);
      setLineSendError(err.message || 'เกิดข้อผิดพลาดในการส่งรูปใบเสร็จ');
    } finally {
      setIsSendingLine(false);
    }
  };

  // ==========================================
  // VIEW: SUCCESS RECEIPT VIEW (AFTER PAYMENT)
  // ==========================================
  if (successReceipt) {
    return (
      <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 overflow-y-auto">
        <div className="bg-white w-full max-w-xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
          {/* Top Bar */}
          <div className="shrink-0 bg-emerald-700 text-white px-5 py-3.5 flex justify-between items-center">
            <div className="flex items-center gap-2">
              <span className="text-xl">✅</span>
              <div>
                <h2 className="font-bold text-sm sm:text-base">บันทึกรับชำระเงินเรียบร้อยแล้ว</h2>
                <p className="text-xs text-emerald-150">เลขที่: {successReceipt.receiptNo}</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="text-white/80 hover:text-white p-1 rounded-full text-lg leading-none shrink-0 cursor-pointer"
            >
              ✕
            </button>
          </div>

          <div className="p-4 space-y-3.5 flex-1 min-h-0 overflow-y-auto overflow-x-auto">
            {/* Visual Receipt Node to capture as Image (Official Web Layout, High DPI) */}
            {(() => {
              const customLineItems = getPrintableCustomItems(billCalc.special_items_note, billCalc.special_items);
              const paidDateStr = new Date(successReceipt.paidTimestamp).toLocaleDateString('th-TH', {
                timeZone: 'Asia/Bangkok',
              });

              return (
                <div
                  ref={receiptRef}
                  style={{ width: '540px' }}
                  className="bg-white border-2 border-black rounded-lg p-5 text-black text-xs space-y-2.5 shadow-sm mx-auto"
                >
                  {/* Header (Matching Official Web Printout) */}
                  <div className="flex justify-between items-start border-b-2 border-black pb-2 mb-2">
                    <div>
                      <div className="font-bold text-base text-black">{config.CONDO_NAME || 'สมบูรณ์คอนโดทาวน์ (674)'}</div>
                      <div className="text-[12px] font-bold text-black mt-0.5">
                        ใบเสร็จรับเงิน / RECEIPT
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-extrabold text-black text-base border-2 border-black px-2.5 py-0.5 rounded bg-neutral-100 inline-block font-mono">
                        ห้อง / Room {formatBillRoomNo(room.room_no)}
                      </div>
                      <div className="text-[11px] text-neutral-800 mt-1 font-mono">
                        เลขที่ / No: {successReceipt.receiptNo}
                      </div>
                      {room.owner_name?.trim() && (
                        <div className="text-[11px] font-bold text-black mt-0.5 truncate max-w-[230px] ml-auto">
                          {room.owner_name.trim()}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Period & Paid Date */}
                  <div className="flex justify-between border border-black bg-neutral-100 px-3 py-1.5 rounded mb-2 text-xs text-black">
                    <div>
                      <span>รอบบิล / Period: </span>
                      <span className="font-bold">{period}</span>
                    </div>
                    <div>
                      <span>วันที่ชำระ / Paid Date: </span>
                      <span className="font-bold underline">{paidDateStr}</span>
                    </div>
                  </div>

                  {/* Meter Info Box */}
                  <div className="border border-black rounded p-2 mb-2 bg-white text-xs text-black">
                    <div className="flex justify-between items-center">
                      <span>
                        เลขมิเตอร์น้ำ / Meter: <b>{billCalc.prev_meter} ➔ {billCalc.curr_meter}</b>
                      </span>
                      <span className="font-bold">ใช้น้ำ / Used: {billCalc.units_used} หน่วย (Units)</span>
                    </div>
                  </div>

                  {/* Calculation Breakdown Table */}
                  <table className="w-full text-xs mb-2 text-black border-collapse">
                    <tbody>
                      <tr className="border-b border-neutral-300">
                        <td className="py-1">1. ค่าน้ำประปา / Water Supply ({billCalc.units_used} Units × {billCalc.water_rate} ฿)</td>
                        <td className="text-right font-mono font-medium">{billCalc.water_amount.toFixed(2)}</td>
                      </tr>
                      <tr className="border-b border-neutral-300">
                        <td className="py-1">2. ค่าบำบัดน้ำเสีย / Wastewater ({billCalc.units_used} Units × {billCalc.wastewater_rate} ฿)</td>
                        <td className="text-right font-mono font-medium">{billCalc.wastewater_amount.toFixed(2)}</td>
                      </tr>
                      <tr className="border-b border-neutral-300">
                        <td className="py-1">3. ค่าส่วนกลาง / Common Area Fee</td>
                        <td className="text-right font-mono font-medium">{billCalc.common_fee.toFixed(2)}</td>
                      </tr>
                      {customLineItems.map((cItem, cIdx) => (
                        <tr key={cIdx} className="border-b border-neutral-300 font-semibold">
                          <td className="py-1">{cIdx + 4}. {cItem.label}</td>
                          <td className="text-right font-mono">{cItem.amount > 0 ? `+${cItem.amount.toFixed(2)}` : cItem.amount.toFixed(2)}</td>
                        </tr>
                      ))}
                      {billCalc.late_fee > 0 && (
                        <tr className="border-b border-neutral-300 font-semibold text-rose-800">
                          <td className="py-1">เบี้ยปรับชำระล่าช้า / Late Payment Fee</td>
                          <td className="text-right font-mono">+{billCalc.late_fee.toFixed(2)}</td>
                        </tr>
                      )}
                      {billCalc.contribution_deducted > 0 && (
                        <tr className="border-b border-neutral-300 font-semibold text-blue-800">
                          <td className="py-1">★ หักเงินระดมทุน / Fundraising Credit</td>
                          <td className="text-right font-mono">-{billCalc.contribution_deducted.toFixed(2)}</td>
                        </tr>
                      )}
                      {billCalc.common_fee_prepaid_deducted > 0 && (
                        <tr className="border-b border-neutral-300 font-semibold text-sky-900">
                          <td className="py-1">★ หักค่าส่วนกลางล่วงหน้า / Common Fee Prepaid</td>
                          <td className="text-right font-mono">-{billCalc.common_fee_prepaid_deducted.toFixed(2)}</td>
                        </tr>
                      )}
                      {billCalc.owner_advance_deducted > 0 && (
                        <tr className="border-b border-neutral-300 font-semibold text-amber-900">
                          <td className="py-1">★ หักเงินสำรองจ่าย / Owner Advance Credit</td>
                          <td className="text-right font-mono">-{billCalc.owner_advance_deducted.toFixed(2)}</td>
                        </tr>
                      )}
                      {billCalc.prepaid_deducted > 0 && (
                        <tr className="border-b border-neutral-300 font-semibold text-emerald-800">
                          <td className="py-1">★ หักเงินฝากจ่ายบิล / Bill Deposit</td>
                          <td className="text-right font-mono">-{billCalc.prepaid_deducted.toFixed(2)}</td>
                        </tr>
                      )}
                      {billCalc.debt_installment_due > 0 && (
                        <>
                          <tr className="border-b border-black font-bold bg-neutral-100">
                            <td className="py-1 px-1">รวมยอดบิลปกติ / Regular Bill Subtotal</td>
                            <td className="text-right font-mono px-1">{billCalc.regular_bill_amount.toFixed(2)}</td>
                          </tr>
                          <tr className="bg-neutral-100 border-b border-black">
                            <td colSpan={2} className="font-bold py-1 px-1 text-[11px]">
                              ผ่อนชำระยอดค้าง / Debt Installment
                            </td>
                          </tr>
                          <tr className="border-b border-neutral-300 font-semibold">
                            <td className="py-1">• ชำระหักยอดค้าง / Debt Deduction</td>
                            <td className="text-right font-mono">
                              +{billCalc.debt_installment_due.toFixed(2)}
                            </td>
                          </tr>
                        </>
                      )}
                      {billCalc.outstanding_balance > 0 && (
                        <tr className="border-b border-neutral-300 font-bold text-amber-900">
                          <td className="py-1">ค้างชำระยกมา / Outstanding Balance</td>
                          <td className="text-right font-mono">+{billCalc.outstanding_balance.toFixed(2)}</td>
                        </tr>
                      )}
                      {successReceipt.previouslyPaid > 0 && (
                        <tr className="border-b border-neutral-300 font-semibold text-emerald-800">
                          <td className="py-1">ชำระแล้วก่อนหน้า / Previously Paid</td>
                          <td className="text-right font-mono">-{successReceipt.previouslyPaid.toFixed(2)}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>

                  {/* Total Received Box */}
                  <div className="border-2 border-black bg-neutral-100 text-black p-2.5 rounded flex justify-between items-center mb-2">
                    <div>
                      <div className="text-xs font-bold text-black">
                        {successReceipt.isPartial || successReceipt.previouslyPaid > 0 ? 'ยอดรับชำระครั้งนี้' : 'ยอดรับชำระสุทธิ'}
                      </div>
                      <div className="text-[10px] font-semibold text-neutral-700">
                        {successReceipt.isPartial || successReceipt.previouslyPaid > 0 ? 'AMOUNT RECEIVED THIS TIME' : 'TOTAL RECEIVED'}
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="text-xl font-extrabold text-black font-mono">
                        {successReceipt.paidAmount.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                      </span>
                      <span className="text-xs font-bold text-black ml-1.5">บาท/THB</span>
                    </div>
                  </div>

                  {billCalc.debt_installment_due > 0 && (
                    <div className="border border-black bg-neutral-50 text-black px-2.5 py-1.5 rounded mb-2 text-[10.5px]">
                      <div className="font-bold">สรุปยอดค้าง / Debt Balance Summary</div>
                      <div className="font-mono mt-0.5">
                        ยกมา / Prev: {successReceipt.debtBalanceBefore.toLocaleString('th-TH', { minimumFractionDigits: 2 })} | หักรอบนี้ / Deducted: -{successReceipt.debtPaidForPeriod.toLocaleString('th-TH', { minimumFractionDigits: 2 })} | คงเหลือ / Balance: {successReceipt.debtBalanceAfter.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.
                      </div>
                    </div>
                  )}

                  {successReceipt.isPartial && (
                    <div className="border-2 border-black bg-neutral-200 text-black px-2.5 py-1.5 rounded flex justify-between items-center mb-2 text-xs font-bold">
                      <span>คงเหลือค้างชำระ / REMAINING BALANCE</span>
                      <span className="font-mono text-sm">
                        {successReceipt.remainingAfter.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท/THB
                      </span>
                    </div>
                  )}

                  {/* Paid Status & Signature */}
                  <div className="bg-white border border-black p-2.5 rounded text-xs text-black flex justify-between items-center">
                    <div className="space-y-1">
                      <div className="font-bold text-black">
                        {successReceipt.isPartial
                          ? `🟡 รับชำระบางส่วน / Partial Payment (คงเหลือ ${successReceipt.remainingAfter.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.)`
                          : `✓ ได้รับชำระเงินเรียบร้อยแล้ว / Paid Successfully ${isLatePayment ? '(ชำระล่าช้า / Late)' : '(ตรงตามกำหนด / On Time)'}`}
                      </div>
                      <div className="text-neutral-800">
                        รับชำระโดย / Paid by: <b className="underline">{successReceipt.paymentMethod}</b>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-neutral-700">ผู้รับเงิน / Authorized Signature</div>
                      <div className="font-bold text-black mt-1.5">________________</div>
                    </div>
                  </div>

                  {/* Notes / Footer */}
                  <div className="mt-1 text-[11px] text-black text-center border-t border-neutral-300 pt-1">
                    <div>{config.RECEIPT_FOOTER_TEXT || 'ออกแบบใบเสร็จรับเงิน ออกโดย วชิรดา'}</div>
                  </div>
                </div>
              );
            })()}

            {/* Notification messages */}
            {lineSendSuccess && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-xl text-xs font-bold text-center">
                ✅ {lineSendSuccess}
              </div>
            )}
            {lineSendError && (
              <div className="p-2.5 bg-rose-50 border border-rose-300 text-rose-800 rounded-xl text-xs font-medium text-center">
                ⚠️ {lineSendError}
              </div>
            )}

            {/* Action Buttons */}
            <div className="space-y-2 pt-1">
              <button
                type="button"
                disabled={isSendingLine || isSavingReceiptOnly || isDownloadingReceipt}
                onClick={handleSendReceiptImageToLine}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
              >
                <span>📲</span>
                <span>
                  {isSendingLine
                    ? 'กำลังสร้างรูปและส่ง LINE...'
                    : 'ส่งรูปใบเสร็จไปที่ LINE ลูกบ้าน (ใช้ 1 โควต้า Push)'}
                </span>
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isSendingLine || isSavingReceiptOnly || isDownloadingReceipt}
                  onClick={handleSaveReceiptImageOnly}
                  className="w-full py-2.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 font-bold rounded-xl text-xs shadow-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50 cursor-pointer"
                >
                  <span>💾</span>
                  <span>
                    {isSavingReceiptOnly
                      ? 'กำลังบันทึกรูป...'
                      : 'บันทึกรูปเก็บไว้ (0 โควต้า)'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isSendingLine || isSavingReceiptOnly || isDownloadingReceipt}
                  onClick={handleDownloadReceiptPng}
                  className="w-full py-2.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 font-bold rounded-xl text-xs shadow-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50 cursor-pointer"
                >
                  <span>⬇️</span>
                  <span>
                    {isDownloadingReceipt
                      ? 'กำลังสร้างไฟล์...'
                      : 'ดาวน์โหลดรูป PNG'}
                  </span>
                </button>
              </div>

              {onOpenPrintReceipt && (
                <button
                  type="button"
                  onClick={() => onOpenPrintReceipt(room.room_no)}
                  className="w-full py-2.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl text-xs shadow-xs flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <span>🖨️</span>
                  <span>พิมพ์ใบเสร็จ A4 (RECEIPT)</span>
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition cursor-pointer"
              >
                เสร็จสิ้น / ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==========================================
  // VIEW: PAYMENT RECORDING FORM
  // ==========================================
  return (
    <div className="fixed inset-0 z-50 bg-[#1E3A5F]/60 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto">
      <div className="bg-white w-full max-w-md rounded-2xl shadow-xl border border-[#D9E2EC] overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="shrink-0 bg-[#1E3A5F] text-[#EDF2F7] px-5 py-3.5 flex justify-between items-center border-b border-[#162D4A]">
          <div>
            <h2 className="font-bold text-sm sm:text-base">💰 บันทึกรับชำระเงิน & ออกใบเสร็จ</h2>
            <p className="text-xs text-[#D9E2EC]">
              ห้อง {formatRoomNo(room.room_no)} • รอบบิล {period}
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#162D4A] text-[#D9E2EC] hover:text-white flex items-center justify-center leading-none shrink-0 cursor-pointer transition"
          >
            ✕
          </button>
        </div>

        {/* Content */}
        <div className="p-4 space-y-3.5 text-xs flex-1 min-h-0 overflow-y-auto">
          {errorMessage && (
            <div className="bg-red-50 border border-red-200 text-red-700 p-2.5 rounded-xl text-xs font-medium">
              {errorMessage}
            </div>
          )}

          {/* Room Summary Header Card */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex justify-between items-center">
            <div>
              <span className="text-slate-500 block text-[10px]">เจ้าของห้อง / ผู้เช่า</span>
              <span className="font-bold text-slate-800 text-sm">
                {room.owner_name || room.tenant_name || 'ท่านเจ้าของร่วม'}
              </span>
              <span className="text-[10px] text-slate-500 block font-mono">
                เบอร์: {room.owner_phone || room.tenant_phone || '-'}
              </span>
            </div>
            <div className="text-right">
              <span className="text-slate-500 block text-[10px]">ยอดที่ต้องชำระตามบิล</span>
              <span className="text-base font-extrabold text-blue-700 font-mono">
                {totalDue.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.
              </span>
            </div>
          </div>

          {/* Debt Restructure Plan Breakdown Summary (Regular Bill + Debt Deduction) */}
          {billCalc.debt_installment_due > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl p-2.5 text-[11px] space-y-1">
              <div className="flex justify-between">
                <span className="text-amber-900">ยอดบิลปกติรอบนี้ / Regular Bill:</span>
                <span className="font-mono font-bold text-slate-900">
                  {billCalc.regular_bill_amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-amber-900">ชำระหักยอดค้าง / Debt Deduction:</span>
                <span className="font-mono font-bold text-amber-800">
                  +{billCalc.debt_installment_due.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.
                </span>
              </div>
              <div className="flex justify-between border-t border-amber-200 pt-1 text-[10.5px] text-amber-950 font-mono">
                <span>ยอดค้างคงเหลือ / Debt Balance:</span>
                <span>
                  {billCalc.debt_balance_before.toLocaleString('th-TH', { minimumFractionDigits: 2 })} ➔{' '}
                  <b>{billCalc.debt_balance_after.toLocaleString('th-TH', { minimumFractionDigits: 2 })}</b> บ.
                </span>
              </div>
            </div>
          )}

          {/* Late Payment & Suggested Late Fee Section */}
          <div className="bg-amber-50/70 border border-amber-300 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={isLatePayment}
                  onChange={(e) => setIsLatePayment(e.target.checked)}
                  className="rounded text-amber-600 w-4 h-4"
                />
                <span>⏰ ชำระล่าช้า (เกินกำหนดวันที่ {dueDay})</span>
              </label>
            </div>

            {/* Suggested Late Fee Recommendation Box */}
            {suggested.totalSuggestedLateFee > 0 && (
              <div className="bg-white border border-amber-400 rounded-lg p-2.5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-amber-950 flex items-center gap-1">
                    <span>💡</span> ค่าปรับที่แนะนำตามเกณฑ์:{' '}
                    <b className="font-mono text-rose-700 text-xs">
                      {suggested.totalSuggestedLateFee.toLocaleString()} บาท
                    </b>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleLateFeeChange(String(suggested.totalSuggestedLateFee))}
                    className="px-2 py-0.5 bg-amber-600 hover:bg-amber-700 text-white rounded text-[10px] font-bold shadow-xs transition"
                  >
                    นำยอดนี้ไปใช้
                  </button>
                </div>
                <p className="text-[9.5px] text-amber-800 font-mono">
                  สูตร: {suggested.formulaExplanation}
                </p>
              </div>
            )}

            {isLatePayment && (
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-amber-900 font-medium">เบี้ยปรับชำระล่าช้า (บาท):</span>
                <input
                  type="number"
                  step="any"
                  value={lateFeeStr}
                  onChange={(e) => handleLateFeeChange(e.target.value)}
                  className="w-28 border border-amber-400 rounded-lg px-2.5 py-1 bg-white font-mono font-bold text-right text-red-600"
                />
              </div>
            )}
          </div>

          {/* Previous Partial Payment Summary */}
          {alreadyPaid > 0 && (
            <div className="bg-orange-50 border border-orange-300 rounded-xl p-2.5 text-[11px] space-y-1">
              <div className="font-bold text-orange-900">🟡 ห้องนี้มีการชำระบางส่วนไว้แล้วในงวด {period}</div>
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-slate-700">
                <span>ยอดบิลเต็ม: <b>{totalDue.toLocaleString('th-TH', { minimumFractionDigits: 2 })}</b> บ.</span>
                <span className="text-emerald-700">ชำระแล้วก่อนหน้า: <b>{alreadyPaid.toLocaleString('th-TH', { minimumFractionDigits: 2 })}</b> บ.</span>
                <span className="text-rose-700">คงเหลือต้องชำระ: <b>{remainingDue.toLocaleString('th-TH', { minimumFractionDigits: 2 })}</b> บ.</span>
              </div>
            </div>
          )}

          {/* Amount Input */}
          <div>
            <label className="text-slate-700 font-bold block mb-1">ยอดเงินที่รับชำระจริง (บาท)</label>
            <input
              type="number"
              step="any"
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              className="w-full text-lg font-bold text-blue-700 font-mono border rounded-xl p-2.5 outline-none focus:ring-2 focus:ring-blue-500"
            />
            {isPartialPayment && (
              <p className="text-orange-700 mt-1 text-[11px] font-medium bg-orange-50 border border-orange-200 rounded-lg p-1.5">
                🟡 ชำระบางส่วน — หลังบันทึกยอดชำระสะสมจะเป็น <b>{(alreadyPaid + amount).toLocaleString('th-TH', { minimumFractionDigits: 2 })}</b> / {totalDue.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท (คงเหลือค้างชำระ <b>{remainingAfterThisPayment.toLocaleString('th-TH', { minimumFractionDigits: 2 })}</b> บาท)
              </p>
            )}
            {isOverpaid && (
              <p className="text-emerald-700 mt-1 text-[11px] font-medium">
                ★ ยอดชำระเกิน {overpaidAmount.toLocaleString()} บาท จะถูกนำไปสะสมเป็น <b>เงินฝากเพื่อจ่ายบิล</b> สำหรับหักบิลเดือนถัดไปอัตโนมัติ
              </p>
            )}
          </div>

          {/* Payment Method */}
          <div>
            <label className="text-slate-700 font-bold block mb-1.5">วิธีการรับชำระเงิน (ระบุลงในใบเสร็จ)</label>
            <div className="grid grid-cols-2 gap-2.5">
              {[
                { id: 'โอนเงิน', label: '🏦 โอนเงินเข้าบัญชี' },
                { id: 'เงินสด', label: '💵 เงินสด' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPaymentMethod(m.id as 'โอนเงิน' | 'เงินสด')}
                  className={`py-2.5 px-2 text-center rounded-xl border font-bold transition ${
                    paymentMethod === m.id
                      ? 'border-blue-600 bg-blue-50 text-blue-700 shadow-xs'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Note */}
          <div>
            <label className="text-slate-500 block mb-0.5">หมายเหตุเพิ่มเติมบนใบเสร็จ (ถ้ามี)</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="เช่น โอนจากธนาคารกสิกรไทย เวลา 14:20 น."
              className="w-full border rounded-lg p-2 text-xs"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 p-3 bg-slate-50 border-t flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 border border-slate-300 text-slate-700 font-medium rounded-xl text-xs hover:bg-slate-100"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleSubmit}
            className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-md disabled:opacity-50"
          >
            {isSubmitting
              ? 'กำลังบันทึก...'
              : isZeroBahtDepositSettlement
              ? '✅ ยืนยันตัดยอดจากเงินฝาก (0.00 บ.)'
              : '🧾 บันทึกรับชำระ & ออกใบเสร็จ'}
          </button>
        </div>
      </div>
    </div>
  );
};