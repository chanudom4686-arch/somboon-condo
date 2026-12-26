'use client';

// Room Details & Wallet (Contribution Credit, Common Fee Prepaid & Bill Deposit) Modal
// Version 2.35 - Add Advance/Annual Invoice Generator (before payment) & Audit-Safe Wallet Adjustment / Transfer

import React, { useState, useEffect, useRef } from 'react';
import { Room, WalletLedgerItem, CondoConfig } from '@/types/condo';
import { createClient } from '@/utils/supabase/client';
import { formatRoomNo, formatBillRoomNo, getCommonFeeForRoom } from '@/utils/billing';
import { formatBankNameBilingual } from '@/components/InvoiceA5Card';
import { toPng } from 'html-to-image';

type WalletPocketType = 'common_fee_prepaid' | 'prepaid' | 'contribution';

const WALLET_META: Record<
  WalletPocketType,
  {
    labelTh: string;
    column: 'common_fee_prepaid_credit' | 'prepaid_credit' | 'contribution_credit';
    invoiceTitleTh: string;
    invoiceTitleEn: string;
  }
> = {
  common_fee_prepaid: {
    labelTh: '🏠 ค่าส่วนกลางล่วงหน้า',
    column: 'common_fee_prepaid_credit',
    invoiceTitleTh: 'เรียกเก็บค่าส่วนกลางล่วงหน้า (เฉพาะค่าส่วนกลาง)',
    invoiceTitleEn: 'Advance Common Area Fee Invoice (Common Fee Only)',
  },
  prepaid: {
    labelTh: '💵 เงินฝากเพื่อจ่ายบิล',
    column: 'prepaid_credit',
    invoiceTitleTh: 'เรียกเก็บเงินฝากล่วงหน้าเพื่อจ่ายบิล (ค่าน้ำ/บำบัด/ส่วนกลาง/อื่นๆ)',
    invoiceTitleEn: 'Prepaid Bill Deposit Invoice (Water / Wastewater / Common Fee / Other)',
  },
  contribution: {
    labelTh: '💰 สมทบทุนซ่อมบำรุง',
    column: 'contribution_credit',
    invoiceTitleTh: 'เรียกเก็บเงินสมทบทุนซ่อมบำรุงอาคารชุด',
    invoiceTitleEn: 'Building Maintenance Fund Contribution Invoice',
  },
};

async function fetchImageAsDataUrl(url?: string): Promise<string> {
  if (!url || !url.startsWith('http')) return '';
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) return '';
    const blob = await res.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
  } catch {
    return '';
  }
}

interface RoomDetailModalProps {
  room: Room;
  allRooms?: Room[];
  currentPeriod?: string;
  config?: Partial<CondoConfig>;
  onClose: () => void;
  onRoomUpdated: (updatedRoom: Room) => void;
}

interface AdvanceReceiptState {
  receiptNo: string;
  walletType: WalletPocketType;
  titleTh: string;
  titleEn: string;
  amount: number;
  balanceAfter: number;
  paymentMethod: 'โอนเงิน' | 'เงินสด';
  coverageText: string;
  note: string;
  paidTimestamp: string;
}

interface AdvanceInvoiceState {
  invoiceNo: string;
  walletType: WalletPocketType;
  titleTh: string;
  titleEn: string;
  amount: number;
  coverageText: string;
  note: string;
  issueDate: string;
  dueDate: string;
}

export const RoomDetailModal: React.FC<RoomDetailModalProps> = ({
  room,
  allRooms = [],
  currentPeriod,
  config = {},
  onClose,
  onRoomUpdated,
}) => {
  const supabase = createClient();
  const advanceReceiptRef = useRef<HTMLDivElement>(null);
  const advanceInvoiceRef = useRef<HTMLDivElement>(null);
  const [activeTab, setActiveTab] = useState<'info' | 'wallet' | 'status'>('info');

  const otherOwnerRooms = (allRooms || []).filter(
    (r) =>
      r.owner_name &&
      room.owner_name &&
      r.owner_name.trim().toLowerCase() === room.owner_name.trim().toLowerCase() &&
      r.room_no !== room.room_no
  );
  const [syncContactToAllRooms, setSyncContactToAllRooms] = useState(false);

  // Form states
  const [status, setStatus] = useState(room.status || 'ปกติ');
  const [roomType, setRoomType] = useState(room.room_type || 'ห้องเล็ก');
  const [primaryPayer, setPrimaryPayer] = useState(room.primary_payer || 'เจ้าของ');
  const [ownerName, setOwnerName] = useState(room.owner_name || '');
  const [ownerPhone, setOwnerPhone] = useState(room.owner_phone || '');
  const [tenantName, setTenantName] = useState(room.tenant_name || '');
  const [tenantPhone, setTenantPhone] = useState(room.tenant_phone || '');
  const [lineUserId, setLineUserId] = useState(room.line_user_id || '');
  const [language, setLanguage] = useState(room.language || 'ไทย');
  const [latestMeter, setLatestMeter] = useState(String(room.latest_meter || 0));
  const [outstandingBalance, setOutstandingBalance] = useState(String(room.outstanding_balance || 0));
  const [note, setNote] = useState(room.note || '');

  // Wallet operations
  const [walletAmount, setWalletAmount] = useState<string>('');
  const [walletDesc, setWalletDesc] = useState<string>('');
  const [walletPaymentMethod, setWalletPaymentMethod] = useState<'โอนเงิน' | 'เงินสด'>('โอนเงิน');
  const [coverageFrom, setCoverageFrom] = useState<string>(currentPeriod || '');
  const [coverageTo, setCoverageTo] = useState<string>('');
  const [ledger, setLedger] = useState<WalletLedgerItem[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  // Advance / Annual receipt modal state
  const [advanceReceipt, setAdvanceReceipt] = useState<AdvanceReceiptState | null>(null);
  const [isSendingAdvanceLine, setIsSendingAdvanceLine] = useState(false);
  const [advanceLineSuccess, setAdvanceLineSuccess] = useState<string | null>(null);
  const [advanceLineError, setAdvanceLineError] = useState<string | null>(null);

  // Advance / Annual invoice modal state (BEFORE payment — does not mutate DB)
  const [advanceInvoice, setAdvanceInvoice] = useState<AdvanceInvoiceState | null>(null);
  const [invoiceBankQrDataUrl, setInvoiceBankQrDataUrl] = useState('');
  const [invoiceLineQrDataUrl, setInvoiceLineQrDataUrl] = useState('');
  const [isSendingInvoiceLine, setIsSendingInvoiceLine] = useState(false);
  const [invoiceLineSuccess, setInvoiceLineSuccess] = useState<string | null>(null);
  const [invoiceLineError, setInvoiceLineError] = useState<string | null>(null);

  // Audit-safe Wallet Adjustment & Transfer panel state
  const [showWalletTools, setShowWalletTools] = useState(false);
  const [walletToolMode, setWalletToolMode] = useState<'adjust' | 'transfer'>('adjust');
  const [adjustWalletType, setAdjustWalletType] = useState<WalletPocketType>('common_fee_prepaid');
  const [adjustNewBalanceStr, setAdjustNewBalanceStr] = useState<string>('');
  const [adjustReason, setAdjustReason] = useState<string>('');
  const [transferFrom, setTransferFrom] = useState<WalletPocketType>('prepaid');
  const [transferTo, setTransferTo] = useState<WalletPocketType>('common_fee_prepaid');
  const [transferAmountStr, setTransferAmountStr] = useState<string>('');
  const [transferNote, setTransferNote] = useState<string>('');

  // Pre-fetch QR images as Base64 when advance invoice overlay opens (prevents CORS taint in toPng)
  useEffect(() => {
    if (!advanceInvoice) return;
    let active = true;
    const loadQrs = async () => {
      const [bankData, lineData] = await Promise.all([
        fetchImageAsDataUrl(config.BANK_QR_IMAGE_URL),
        config.SHOW_PRINT_LINE_QR !== 'false'
          ? fetchImageAsDataUrl(config.LINE_QR_IMAGE_URL)
          : Promise.resolve(''),
      ]);
      if (active) {
        setInvoiceBankQrDataUrl(bankData);
        setInvoiceLineQrDataUrl(lineData);
      }
    };
    loadQrs();
    return () => {
      active = false;
    };
  }, [advanceInvoice, config.BANK_QR_IMAGE_URL, config.LINE_QR_IMAGE_URL, config.SHOW_PRINT_LINE_QR]);

  const getLocalWalletBalance = (wt: WalletPocketType): number => {
    if (wt === 'common_fee_prepaid') return Number(room.common_fee_prepaid_credit) || 0;
    if (wt === 'prepaid') return Number(room.prepaid_credit) || 0;
    return Number(room.contribution_credit) || 0;
  };

  const monthlyCommonFee = getCommonFeeForRoom(room, config);
  const currentCfPrepaid = Number(room.common_fee_prepaid_credit) || 0;
  const approxCfMonths = monthlyCommonFee > 0 ? Math.floor(currentCfPrepaid / monthlyCommonFee) : 0;

  const computeEndPeriod = (startYm: string, months: number): string => {
    const m = /^(\d{4})-(\d{2})$/.exec((startYm || '').trim());
    if (!m) return '';
    const y = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const total = y * 12 + (mo - 1) + (months - 1);
    const endY = Math.floor(total / 12);
    const endM = (total % 12) + 1;
    return `${endY}-${String(endM).padStart(2, '0')}`;
  };

  const applyCommonFeePreset = (months: 6 | 12) => {
    const totalAmt = monthlyCommonFee * months;
    const startP = coverageFrom.trim() || currentPeriod || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }).slice(0, 7);
    const endP = computeEndPeriod(startP, months);
    setWalletAmount(String(totalAmt));
    setCoverageFrom(startP);
    setCoverageTo(endP);
    setWalletDesc(`ชำระค่าส่วนกลางล่วงหน้า ${months} เดือน${endP ? ` (${startP} ถึง ${endP})` : ''}`);
  };

  const generateAdvanceReceiptNo = (): string => {
    const bkkDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }).replace(/-/g, '');
    const bkkTime = new Date()
      .toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false })
      .replace(':', '');
    return `${formatBillRoomNo(room.room_no)}-ADV-${bkkDate}-${bkkTime}`;
  };

  const loadLedger = async () => {
    const { data } = await supabase
      .from('wallet_ledger')
      .select('*')
      .eq('room_no', room.room_no)
      .order('created_at', { ascending: false });
    if (data) setLedger(data as WalletLedgerItem[]);
  };

  useEffect(() => {
    loadLedger();
  }, [room.room_no]);

  const handleSaveInfo = async () => {
    setIsSubmitting(true);
    setMessage(null);
    try {
      const { data, error } = await supabase
        .from('rooms')
        .update({
          status,
          room_type: roomType,
          primary_payer: primaryPayer,
          owner_name: ownerName,
          owner_phone: ownerPhone,
          tenant_name: tenantName,
          tenant_phone: tenantPhone,
          line_user_id: lineUserId,
          language,
          latest_meter: Number(latestMeter) || 0,
          outstanding_balance: Number(outstandingBalance) || 0,
          note,
          updated_at: new Date().toISOString(),
        })
        .eq('room_no', room.room_no)
        .select()
        .single();

      if (error) throw error;

      // Sync contact info to other rooms of the same owner
      if (syncContactToAllRooms && otherOwnerRooms.length > 0) {
        for (const oroom of otherOwnerRooms) {
          await supabase
            .from('rooms')
            .update({
              owner_name: ownerName,
              owner_phone: ownerPhone,
              line_user_id: lineUserId || oroom.line_user_id,
              updated_at: new Date().toISOString(),
            })
            .eq('room_no', oroom.room_no);
        }
      }

      onRoomUpdated(data as Room);
      setMessage({
        text: `บันทึกข้อมูลสำเร็จ ${syncContactToAllRooms ? `(และซิงค์ข้อมูลไปยังอีก ${otherOwnerRooms.length} ห้องเรียบร้อย)` : ''}`,
        type: 'success',
      });
    } catch (err: any) {
      setMessage({ text: 'บันทึกล้มเหลว: ' + err.message, type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddContribution = async () => {
    const amount = parseFloat(walletAmount);
    if (!amount || amount <= 0) {
      setMessage({ text: 'กรุณากรอกจำนวนเงินที่ถูกต้อง', type: 'error' });
      return;
    }

    setIsSubmitting(true);
    setMessage(null);
    try {
      const newBalance = (Number(room.contribution_credit) || 0) + amount;

      const { data: updatedRoom, error: roomErr } = await supabase
        .from('rooms')
        .update({
          contribution_credit: newBalance,
          updated_at: new Date().toISOString(),
        })
        .eq('room_no', room.room_no)
        .select()
        .single();

      if (roomErr) throw roomErr;

      await supabase.from('wallet_ledger').insert({
        room_no: room.room_no,
        wallet_type: 'contribution',
        entry_type: 'credit_in',
        amount,
        balance_after: newBalance,
        description_th: walletDesc || 'สมทบทุนซ่อมบำรุงตึก',
        description_en: 'Building maintenance fund contribution',
        created_by: 'admin',
      });

      const txDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
      const { error: txErr } = await supabase.from('transactions').insert({
        fund_type: 'maintenance_fund',
        type: 'income',
        category: 'เงินสมทบทุนซ่อมบำรุง',
        amount,
        tx_date: txDate,
        billing_period: currentPeriod || txDate.slice(0, 7),
        room_no: room.room_no,
        payment_method: walletPaymentMethod,
        note: `ห้อง ${formatRoomNo(room.room_no)} สมทบทุนซ่อมตึก (${walletDesc || '-'})`,
      });
      if (txErr) console.error('Contribution transaction insert error:', txErr);

      onRoomUpdated(updatedRoom as Room);
      setWalletAmount('');
      setWalletDesc('');
      loadLedger();
      setMessage({ text: `บันทึกเงินสมทบทุน ${amount.toLocaleString()} บาท สำเร็จ`, type: 'success' });
    } catch (err: any) {
      setMessage({ text: 'เกิดข้อผิดพลาด: ' + err.message, type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddCommonFeePrepaid = async () => {
    const amount = parseFloat(walletAmount);
    if (!amount || amount <= 0) {
      setMessage({ text: 'กรุณากรอกจำนวนเงินที่ถูกต้อง', type: 'error' });
      return;
    }

    setIsSubmitting(true);
    setMessage(null);
    setAdvanceLineSuccess(null);
    setAdvanceLineError(null);
    try {
      const nowIso = new Date().toISOString();
      const txDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
      const receiptNo = generateAdvanceReceiptNo();
      const coverageText =
        coverageFrom.trim() && coverageTo.trim()
          ? `${coverageFrom.trim()} ถึง ${coverageTo.trim()}`
          : coverageFrom.trim() || coverageTo.trim() || '';

      const { data: freshRoom } = await supabase
        .from('rooms')
        .select('common_fee_prepaid_credit, common_fee_paid_until')
        .eq('room_no', room.room_no)
        .single();
      const prevBal = Number(freshRoom?.common_fee_prepaid_credit ?? room.common_fee_prepaid_credit) || 0;
      const newBalance = Number((prevBal + amount).toFixed(2));
      const newPaidUntil = coverageTo.trim() || freshRoom?.common_fee_paid_until || room.common_fee_paid_until || '';

      const { data: updatedRoom, error: roomErr } = await supabase
        .from('rooms')
        .update({
          common_fee_prepaid_credit: newBalance,
          common_fee_paid_until: newPaidUntil,
          updated_at: nowIso,
        })
        .eq('room_no', room.room_no)
        .select()
        .single();

      if (roomErr) throw roomErr;

      const descTh =
        walletDesc.trim() ||
        `รับชำระค่าส่วนกลางล่วงหน้า${coverageText ? ` (${coverageText})` : ''}`;

      await supabase.from('wallet_ledger').insert({
        room_no: room.room_no,
        wallet_type: 'common_fee_prepaid',
        entry_type: 'credit_in',
        amount,
        balance_after: newBalance,
        ref_period: coverageFrom.trim() || currentPeriod || txDate.slice(0, 7),
        description_th: descTh,
        description_en: `Common fee prepaid received${coverageText ? ` (${coverageText})` : ''}`,
        created_by: 'admin',
      });

      const { error: txErr } = await supabase.from('transactions').insert({
        fund_type: 'operating',
        type: 'income',
        category: 'รับชำระค่าส่วนกลางล่วงหน้า',
        amount,
        tx_date: txDate,
        billing_period: currentPeriod || txDate.slice(0, 7),
        room_no: room.room_no,
        payment_method: walletPaymentMethod,
        note: `ห้อง ${formatBillRoomNo(room.room_no)} ${descTh} (ใบเสร็จ: ${receiptNo} • ${walletPaymentMethod})`,
      });
      if (txErr) console.error('Common fee prepaid transaction insert error:', txErr);

      onRoomUpdated(updatedRoom as Room);
      loadLedger();
      setAdvanceReceipt({
        receiptNo,
        walletType: 'common_fee_prepaid',
        titleTh: 'รับชำระค่าส่วนกลางล่วงหน้า (เฉพาะค่าส่วนกลาง)',
        titleEn: 'Advance Common Area Fee Payment (Common Fee Only)',
        amount,
        balanceAfter: newBalance,
        paymentMethod: walletPaymentMethod,
        coverageText,
        note: descTh,
        paidTimestamp: nowIso,
      });
      setWalletAmount('');
      setWalletDesc('');
      setMessage({ text: `รับค่าส่วนกลางล่วงหน้า ${amount.toLocaleString()} บาท สำเร็จ`, type: 'success' });
    } catch (err: any) {
      setMessage({ text: 'เกิดข้อผิดพลาด: ' + err.message, type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddBillPrepaid = async () => {
    const amount = parseFloat(walletAmount);
    if (!amount || amount <= 0) {
      setMessage({ text: 'กรุณากรอกจำนวนเงินที่ถูกต้อง', type: 'error' });
      return;
    }

    setIsSubmitting(true);
    setMessage(null);
    setAdvanceLineSuccess(null);
    setAdvanceLineError(null);
    try {
      const nowIso = new Date().toISOString();
      const txDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
      const receiptNo = generateAdvanceReceiptNo();
      const coverageText =
        coverageFrom.trim() && coverageTo.trim()
          ? `${coverageFrom.trim()} ถึง ${coverageTo.trim()}`
          : coverageFrom.trim() || coverageTo.trim() || '';

      const { data: freshRoom } = await supabase
        .from('rooms')
        .select('prepaid_credit')
        .eq('room_no', room.room_no)
        .single();
      const prevBal = Number(freshRoom?.prepaid_credit ?? room.prepaid_credit) || 0;
      const newBalance = Number((prevBal + amount).toFixed(2));

      const { data: updatedRoom, error: roomErr } = await supabase
        .from('rooms')
        .update({
          prepaid_credit: newBalance,
          updated_at: nowIso,
        })
        .eq('room_no', room.room_no)
        .select()
        .single();

      if (roomErr) throw roomErr;

      const descTh = walletDesc.trim() || 'รับเงินฝากล่วงหน้าเพื่อจ่ายบิล (หักทั้งบิล)';

      await supabase.from('wallet_ledger').insert({
        room_no: room.room_no,
        wallet_type: 'prepaid',
        entry_type: 'credit_in',
        amount,
        balance_after: newBalance,
        ref_period: currentPeriod || txDate.slice(0, 7),
        description_th: descTh,
        description_en: 'General bill deposit received (full bill)',
        created_by: 'admin',
      });

      const { error: txErr } = await supabase.from('transactions').insert({
        fund_type: 'operating',
        type: 'income',
        category: 'รับเงินฝากล่วงหน้าเพื่อจ่ายบิล',
        amount,
        tx_date: txDate,
        billing_period: currentPeriod || txDate.slice(0, 7),
        room_no: room.room_no,
        payment_method: walletPaymentMethod,
        note: `ห้อง ${formatBillRoomNo(room.room_no)} ${descTh} (ใบเสร็จ: ${receiptNo} • ${walletPaymentMethod})`,
      });
      if (txErr) console.error('Bill deposit transaction insert error:', txErr);

      onRoomUpdated(updatedRoom as Room);
      loadLedger();
      setAdvanceReceipt({
        receiptNo,
        walletType: 'prepaid',
        titleTh: 'รับเงินฝากล่วงหน้าเพื่อจ่ายบิล (ค่าน้ำ/บำบัด/ส่วนกลาง/อื่นๆ)',
        titleEn: 'Prepaid Bill Deposit (Water / Wastewater / Common Fee / Other)',
        amount,
        balanceAfter: newBalance,
        paymentMethod: walletPaymentMethod,
        coverageText,
        note: descTh,
        paidTimestamp: nowIso,
      });
      setWalletAmount('');
      setWalletDesc('');
      setMessage({ text: `รับเงินฝากจ่ายบิล ${amount.toLocaleString()} บาท สำเร็จ`, type: 'success' });
    } catch (err: any) {
      setMessage({ text: 'เกิดข้อผิดพลาด: ' + err.message, type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendAdvanceReceiptToLine = async () => {
    if (!advanceReceiptRef.current || !advanceReceipt) return;
    setIsSendingAdvanceLine(true);
    setAdvanceLineSuccess(null);
    setAdvanceLineError(null);
    try {
      const dataUrl = await toPng(advanceReceiptRef.current, {
        cacheBust: true,
        pixelRatio: 2.5,
        quality: 1,
        backgroundColor: '#ffffff',
      });
      const blobRes = await fetch(dataUrl);
      const blob = await blobRes.blob();
      const safeName = advanceReceipt.receiptNo.replace(/[^a-zA-Z0-9_-]/g, '_');
      const filePath = `receipts/${safeName}_${Date.now()}.png`;

      const { data: uploadData, error: uploadErr } = await supabase.storage
        .from('slips')
        .upload(filePath, blob, { contentType: 'image/png', upsert: true });
      if (uploadErr) throw uploadErr;

      const { data: urlData } = supabase.storage.from('slips').getPublicUrl(uploadData.path);
      const paidDateTh = new Date(advanceReceipt.paidTimestamp).toLocaleDateString('th-TH', {
        timeZone: 'Asia/Bangkok',
      });
      const paidDateEn = new Date(advanceReceipt.paidTimestamp).toLocaleDateString('en-GB', {
        timeZone: 'Asia/Bangkok',
      });
      const condoName = config.CONDO_NAME || 'สมบูรณ์คอนโดทาวน์ (674)';
      const billRoomNo = formatBillRoomNo(room.room_no);
      const receiptText =
        `🧾 ใบเสร็จรับเงิน / RECEIPT\n` +
        `${condoName}\n` +
        `ห้อง / Room: ${billRoomNo}\n` +
        `เลขที่ / No: ${advanceReceipt.receiptNo}\n` +
        `รายการ: ${advanceReceipt.titleTh}\n` +
        (advanceReceipt.coverageText ? `ช่วงงวด / Coverage: ${advanceReceipt.coverageText}\n` : '') +
        `ยอดรับชำระ / Amount: ${advanceReceipt.amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท / THB\n` +
        `ยอดคงเหลือในกระเป๋า: ${advanceReceipt.balanceAfter.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท\n` +
        `วิธีชำระ / Method: ${advanceReceipt.paymentMethod === 'เงินสด' ? 'เงินสด / Cash' : 'โอนเงิน / Bank Transfer'}\n` +
        `วันที่ / Date: ${paidDateTh} (${paidDateEn})`;

      const pushRes = await fetch('/api/line/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'receipt_image',
          roomNo: room.room_no,
          imageUrl: urlData.publicUrl,
          period: currentPeriod || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }).slice(0, 7),
          receiptText,
        }),
      });
      const pushJson = await pushRes.json();
      if (!pushRes.ok) {
        throw new Error(pushJson.error || 'ส่งรูปใบเสร็จไปที่ LINE ไม่สำเร็จ');
      }
      setAdvanceLineSuccess(`ส่งรูปใบเสร็จเข้า LINE ห้อง ${billRoomNo} เรียบร้อยแล้ว!`);
    } catch (err: any) {
      setAdvanceLineError(err.message || 'เกิดข้อผิดพลาดในการส่งรูปใบเสร็จ');
    } finally {
      setIsSendingAdvanceLine(false);
    }
  };

  const handlePrintAdvanceReceipt = async () => {
    if (!advanceReceiptRef.current || !advanceReceipt) return;
    try {
      const dataUrl = await toPng(advanceReceiptRef.current, {
        cacheBust: true,
        pixelRatio: 2.5,
        quality: 1,
        backgroundColor: '#ffffff',
      });
      const printWin = window.open('', '_blank', 'width=800,height=700');
      if (!printWin) {
        alert('กรุณาอนุญาต Pop-up เพื่อพิมพ์ใบเสร็จครับ');
        return;
      }
      printWin.document.write(
        `<!doctype html><html><head><meta charset="utf-8"><title>${advanceReceipt.receiptNo}</title>` +
          `<style>body{margin:0;padding:24px;display:flex;justify-content:center;background:#fff}img{max-width:100%;height:auto}@media print{body{padding:0}@page{size:A4 portrait;margin:10mm}}</style>` +
          `</head><body><img src="${dataUrl}" onload="window.print()" /></body></html>`
      );
      printWin.document.close();
    } catch (err: any) {
      alert('ไม่สามารถเปิดหน้าพิมพ์ได้: ' + (err?.message || err));
    }
  };

  const handleOpenReceiptFromLedger = (item: WalletLedgerItem) => {
    setAdvanceLineSuccess(null);
    setAdvanceLineError(null);
    const createdDate = new Date(item.created_at);
    const bkkDate = createdDate.toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }).replace(/-/g, '');
    const bkkTime = createdDate
      .toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false })
      .replace(':', '');
    const receiptNo = `${formatBillRoomNo(room.room_no)}-ADV-${bkkDate}-${bkkTime}`;

    const metaByType: Record<
      'common_fee_prepaid' | 'prepaid' | 'contribution',
      { titleTh: string; titleEn: string }
    > = {
      common_fee_prepaid: {
        titleTh: 'รับชำระค่าส่วนกลางล่วงหน้า (เฉพาะค่าส่วนกลาง)',
        titleEn: 'Advance Common Area Fee Payment (Common Fee Only)',
      },
      prepaid: {
        titleTh: 'รับเงินฝากล่วงหน้าเพื่อจ่ายบิล (ค่าน้ำ/บำบัด/ส่วนกลาง/อื่นๆ)',
        titleEn: 'Prepaid Bill Deposit (Water / Wastewater / Common Fee / Other)',
      },
      contribution: {
        titleTh: 'รับเงินสมทบทุนซ่อมบำรุงอาคารชุด',
        titleEn: 'Building Maintenance Fund Contribution',
      },
    };
    const wType: 'common_fee_prepaid' | 'prepaid' | 'contribution' =
      item.wallet_type === 'common_fee_prepaid' || item.wallet_type === 'contribution'
        ? item.wallet_type
        : 'prepaid';
    const meta = metaByType[wType];

    setAdvanceReceipt({
      receiptNo,
      walletType: wType,
      titleTh: meta.titleTh,
      titleEn: meta.titleEn,
      amount: Math.abs(Number(item.amount) || 0),
      balanceAfter: Number(item.balance_after) || 0,
      paymentMethod: 'โอนเงิน',
      coverageText: item.ref_period || '',
      note: item.description_th || '',
      paidTimestamp: item.created_at,
    });
  };

  const handleOpenAdvanceInvoice = () => {
    const amount = parseFloat(walletAmount);
    if (!amount || amount <= 0) {
      setMessage({
        text: 'กรุณากรอกจำนวนเงิน หรือกดปุ่มลัด 6 เดือน / 12 เดือน ก่อนออกใบแจ้งหนี้',
        type: 'error',
      });
      return;
    }
    setMessage(null);
    setInvoiceLineSuccess(null);
    setInvoiceLineError(null);

    const now = new Date();
    const bkkDateCode = now
      .toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' })
      .replace(/-/g, '');
    const issueDate = now.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' });
    const dueDateObj = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
    const dueDate = dueDateObj.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' });
    const coverageText =
      coverageFrom.trim() && coverageTo.trim()
        ? `${coverageFrom.trim()} ถึง ${coverageTo.trim()}`
        : coverageFrom.trim() || coverageTo.trim() || '';
    const defaultType: WalletPocketType = 'common_fee_prepaid';
    const meta = WALLET_META[defaultType];

    setAdvanceInvoice({
      invoiceNo: `${formatBillRoomNo(room.room_no)}-INV-ADV-${bkkDateCode}`,
      walletType: defaultType,
      titleTh: meta.invoiceTitleTh,
      titleEn: meta.invoiceTitleEn,
      amount,
      coverageText,
      note: walletDesc.trim(),
      issueDate,
      dueDate,
    });
  };

  const handleSendAdvanceInvoiceToLine = async () => {
    if (!advanceInvoiceRef.current || !advanceInvoice) return;
    setIsSendingInvoiceLine(true);
    setInvoiceLineSuccess(null);
    setInvoiceLineError(null);
    try {
      const dataUrl = await toPng(advanceInvoiceRef.current, {
        cacheBust: true,
        pixelRatio: 2.5,
        quality: 1,
        backgroundColor: '#ffffff',
      });
      const blobRes = await fetch(dataUrl);
      const blob = await blobRes.blob();
      const safeName = advanceInvoice.invoiceNo.replace(/[^a-zA-Z0-9_-]/g, '_');
      const filePath = `invoices/advance/${safeName}_${Date.now()}.png`;

      const { data: uploadData, error: uploadErr } = await supabase.storage
        .from('slips')
        .upload(filePath, blob, { contentType: 'image/png', upsert: true });
      if (uploadErr) throw uploadErr;

      const { data: urlData } = supabase.storage.from('slips').getPublicUrl(uploadData.path);
      const condoName = config.CONDO_NAME || 'สมบูรณ์คอนโดทาวน์ (674)';
      const billRoomNo = formatBillRoomNo(room.room_no);
      const displayBank = formatBankNameBilingual(config.BANK_NAME || 'ธนาคารกสิกรไทย');
      const bankAccNo = config.BANK_ACCOUNT_NO || '-';
      const bankAccName = config.BANK_ACCOUNT_NAME || condoName;

      const captionText =
        `📄 ใบแจ้งหนี้ / INVOICE\n` +
        `${condoName}\n` +
        `ห้อง / Room: ${billRoomNo}\n` +
        `เลขที่ / No: ${advanceInvoice.invoiceNo}\n` +
        `รายการ: ${advanceInvoice.titleTh}\n` +
        (advanceInvoice.coverageText ? `ช่วงงวด / Coverage: ${advanceInvoice.coverageText}\n` : '') +
        `ยอดรวมที่ต้องชำระ / Total Due: ${advanceInvoice.amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท / THB\n` +
        `ครบกำหนดชำระ / Due Date: ${advanceInvoice.dueDate}\n\n` +
        `🏦 โอนเงิน / Transfer: ${displayBank}\n` +
        `เลขที่บัญชี / A/C No: ${bankAccNo}\n` +
        `ชื่อบัญชี / A/C Name: ${bankAccName}\n\n` +
        `เมื่อโอนชำระแล้ว รบกวนส่งสลิปในแชตนี้เพื่อออกใบเสร็จรับเงินนะครับ 🙏`;

      const pushRes = await fetch('/api/line/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'invoice_image',
          roomNo: room.room_no,
          imageUrl: urlData.publicUrl,
          period:
            currentPeriod ||
            new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }).slice(0, 7),
          skipMeterLogStatus: true,
          captionText,
        }),
      });
      const pushJson = await pushRes.json();
      if (!pushRes.ok) {
        throw new Error(pushJson.error || 'ส่งรูปใบแจ้งหนี้ไปที่ LINE ไม่สำเร็จ');
      }
      setInvoiceLineSuccess(`ส่งรูปใบแจ้งหนี้เข้า LINE ห้อง ${billRoomNo} เรียบร้อยแล้ว!`);
    } catch (err: any) {
      setInvoiceLineError(err.message || 'เกิดข้อผิดพลาดในการส่งรูปใบแจ้งหนี้');
    } finally {
      setIsSendingInvoiceLine(false);
    }
  };

  const handlePrintAdvanceInvoice = async () => {
    if (!advanceInvoiceRef.current || !advanceInvoice) return;
    try {
      const dataUrl = await toPng(advanceInvoiceRef.current, {
        cacheBust: true,
        pixelRatio: 2.5,
        quality: 1,
        backgroundColor: '#ffffff',
      });
      const printWin = window.open('', '_blank', 'width=800,height=700');
      if (!printWin) {
        alert('กรุณาอนุญาต Pop-up เพื่อพิมพ์ใบแจ้งหนี้ครับ');
        return;
      }
      printWin.document.write(
        `<!doctype html><html><head><meta charset="utf-8"><title>${advanceInvoice.invoiceNo}</title>` +
          `<style>body{margin:0;padding:24px;display:flex;justify-content:center;background:#fff}img{max-width:100%;height:auto}@media print{body{padding:0}@page{size:A4 portrait;margin:10mm}}</style>` +
          `</head><body><img src="${dataUrl}" onload="window.print()" /></body></html>`
      );
      printWin.document.close();
    } catch (err: any) {
      alert('ไม่สามารถเปิดหน้าพิมพ์ได้: ' + (err?.message || err));
    }
  };

  const handleAdjustWalletBalance = async () => {
    const trimmed = adjustNewBalanceStr.trim();
    if (trimmed === '') {
      setMessage({ text: 'กรุณาระบุยอดคงเหลือใหม่ที่ถูกต้อง', type: 'error' });
      return;
    }
    const newBalInput = Number(trimmed);
    if (Number.isNaN(newBalInput) || newBalInput < 0) {
      setMessage({ text: 'ยอดคงเหลือต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป', type: 'error' });
      return;
    }
    const reason = adjustReason.trim();
    if (!reason) {
      setMessage({ text: 'กรุณาระบุเหตุผลในการปรับยอด (เพื่อบันทึกเป็นหลักฐานทางบัญชี)', type: 'error' });
      return;
    }

    const meta = WALLET_META[adjustWalletType];
    const col = meta.column;

    setIsSubmitting(true);
    setMessage(null);
    try {
      const { data: liveRoom, error: fetchErr } = await supabase
        .from('rooms')
        .select('contribution_credit, common_fee_prepaid_credit, prepaid_credit')
        .eq('room_no', room.room_no)
        .single();
      if (fetchErr) throw fetchErr;

      const currentBal = Number(liveRoom?.[col]) || 0;
      const newBal = Number(newBalInput.toFixed(2));
      const diff = Number((newBal - currentBal).toFixed(2));

      if (Math.abs(diff) < 0.001) {
        setMessage({ text: 'ยอดใหม่เท่ากับยอดปัจจุบัน ไม่มีการเปลี่ยนแปลง', type: 'error' });
        return;
      }

      const ok = window.confirm(
        `ยืนยันการปรับยอด ${meta.labelTh} ห้อง ${formatBillRoomNo(room.room_no)}?\n` +
          `• ยอดเดิม: ${currentBal.toLocaleString()} บาท\n` +
          `• ยอดใหม่: ${newBal.toLocaleString()} บาท\n` +
          `• ส่วนต่าง: ${diff > 0 ? '+' : ''}${diff.toLocaleString()} บาท\n` +
          `• เหตุผล: ${reason}\n\n` +
          `(หมายเหตุ: การปรับยอดนี้ไม่แก้ไขรายการบัญชีรายรับ-รายจ่ายในแท็บ 5)`
      );
      if (!ok) return;

      const { data: updatedRoom, error: updErr } = await supabase
        .from('rooms')
        .update({
          [col]: newBal,
          updated_at: new Date().toISOString(),
        })
        .eq('room_no', room.room_no)
        .select()
        .single();
      if (updErr) throw updErr;

      const { error: ledgerErr } = await supabase.from('wallet_ledger').insert({
        room_no: room.room_no,
        wallet_type: adjustWalletType,
        entry_type: 'adjustment',
        amount: diff,
        balance_after: newBal,
        ref_period: currentPeriod || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }).slice(0, 7),
        description_th: `[ปรับยอด] ${reason}`,
        description_en: 'Admin balance adjustment',
        created_by: 'admin',
      });
      if (ledgerErr) throw ledgerErr;

      onRoomUpdated(updatedRoom as Room);
      setAdjustNewBalanceStr('');
      setAdjustReason('');
      loadLedger();
      setMessage({
        text: `ปรับยอด ${meta.labelTh} เป็น ${newBal.toLocaleString()} บาท (${diff > 0 ? '+' : ''}${diff.toLocaleString()}) เรียบร้อยแล้ว`,
        type: 'success',
      });
    } catch (err: any) {
      setMessage({ text: 'ปรับยอดไม่สำเร็จ: ' + err.message, type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTransferWallet = async () => {
    if (transferFrom === transferTo) {
      setMessage({ text: 'กรุณาเลือกกระเป๋าต้นทางและปลายทางให้ต่างกัน', type: 'error' });
      return;
    }
    const amt = parseFloat(transferAmountStr);
    if (!amt || amt <= 0) {
      setMessage({ text: 'กรุณาระบุจำนวนเงินที่ต้องการโอนย้ายให้ถูกต้อง', type: 'error' });
      return;
    }

    const fromMeta = WALLET_META[transferFrom];
    const toMeta = WALLET_META[transferTo];

    setIsSubmitting(true);
    setMessage(null);
    try {
      const { data: liveRoom, error: fetchErr } = await supabase
        .from('rooms')
        .select('contribution_credit, common_fee_prepaid_credit, prepaid_credit')
        .eq('room_no', room.room_no)
        .single();
      if (fetchErr) throw fetchErr;

      const fromBefore = Number(liveRoom?.[fromMeta.column]) || 0;
      const toBefore = Number(liveRoom?.[toMeta.column]) || 0;

      if (amt > fromBefore) {
        setMessage({
          text: `ยอดใน ${fromMeta.labelTh} มีเพียง ${fromBefore.toLocaleString()} บาท ไม่พอสำหรับการโอนย้าย`,
          type: 'error',
        });
        return;
      }

      const ok = window.confirm(
        `ยืนยันโอนย้ายเงิน ${amt.toLocaleString()} บาท ห้อง ${formatBillRoomNo(room.room_no)}?\n` +
          `• จาก: ${fromMeta.labelTh} (${fromBefore.toLocaleString()} ➔ ${(fromBefore - amt).toLocaleString()} บ.)\n` +
          `• ไปยัง: ${toMeta.labelTh} (${toBefore.toLocaleString()} ➔ ${(toBefore + amt).toLocaleString()} บ.)`
      );
      if (!ok) return;

      const fromAfter = Number((fromBefore - amt).toFixed(2));
      const toAfter = Number((toBefore + amt).toFixed(2));

      const { data: updatedRoom, error: updErr } = await supabase
        .from('rooms')
        .update({
          [fromMeta.column]: fromAfter,
          [toMeta.column]: toAfter,
          updated_at: new Date().toISOString(),
        })
        .eq('room_no', room.room_no)
        .select()
        .single();
      if (updErr) throw updErr;

      const refPeriod =
        currentPeriod || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }).slice(0, 7);
      const noteSuffix = transferNote.trim() ? ` (${transferNote.trim()})` : '';

      const { error: ledgerErr } = await supabase.from('wallet_ledger').insert([
        {
          room_no: room.room_no,
          wallet_type: transferFrom,
          entry_type: 'transfer',
          amount: -amt,
          balance_after: fromAfter,
          ref_period: refPeriod,
          description_th: `[โอนออก] ไปยัง ${toMeta.labelTh}${noteSuffix}`,
          description_en: `Transferred out to ${transferTo}`,
          created_by: 'admin',
        },
        {
          room_no: room.room_no,
          wallet_type: transferTo,
          entry_type: 'transfer',
          amount: amt,
          balance_after: toAfter,
          ref_period: refPeriod,
          description_th: `[โอนเข้า] จาก ${fromMeta.labelTh}${noteSuffix}`,
          description_en: `Transferred in from ${transferFrom}`,
          created_by: 'admin',
        },
      ]);
      if (ledgerErr) throw ledgerErr;

      onRoomUpdated(updatedRoom as Room);
      setTransferAmountStr('');
      setTransferNote('');
      loadLedger();
      setMessage({
        text: `โอนย้าย ${amt.toLocaleString()} บาท จาก ${fromMeta.labelTh} ไป ${toMeta.labelTh} เรียบร้อยแล้ว`,
        type: 'success',
      });
    } catch (err: any) {
      setMessage({ text: 'โอนย้ายไม่สำเร็จ: ' + err.message, type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForfeitContributionOnSale = async () => {
    const currentContrib = Number(room.contribution_credit) || 0;
    if (currentContrib <= 0) {
      setMessage({ text: 'ห้องนี้ไม่มียอดสมทบคงเหลือ', type: 'error' });
      return;
    }

    const confirmAction = window.confirm(
      `ยืนยันการตัดยอดเครดิตสมทบทุนจำนวน ${currentContrib.toLocaleString()} บาท ออกเนื่องจากมีการขาย/โอนห้องชุด?\n(ยอดนี้จะถูกเคลียร์เป็น 0 บาทตามนโยบาย)`
    );
    if (!confirmAction) return;

    setIsSubmitting(true);
    try {
      const { data: updatedRoom, error: roomErr } = await supabase
        .from('rooms')
        .update({
          contribution_credit: 0,
          updated_at: new Date().toISOString(),
        })
        .eq('room_no', room.room_no)
        .select()
        .single();

      if (roomErr) throw roomErr;

      await supabase.from('wallet_ledger').insert({
        room_no: room.room_no,
        wallet_type: 'contribution',
        entry_type: 'forfeit_on_sale',
        amount: -currentContrib,
        balance_after: 0,
        description_th: 'ตัดเครดิตสมทบทุนคงเหลือเนื่องจากขาย/โอนห้อง',
        description_en: 'Contribution credit forfeited upon room sale',
        created_by: 'admin',
      });

      onRoomUpdated(updatedRoom as Room);
      loadLedger();
      setMessage({ text: `ตัดยอดเครดิตสมทบทุนเรียบร้อยแล้ว`, type: 'success' });
    } catch (err: any) {
      setMessage({ text: 'เกิดข้อผิดพลาด: ' + err.message, type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#1E3A5F]/60 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto">
      <div className="bg-white w-full max-w-lg rounded-2xl shadow-xl border border-[#D9E2EC] overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header (No Floor Reference) */}
        <div className="bg-[#1E3A5F] text-[#EDF2F7] px-5 py-3.5 flex items-center justify-between border-b border-[#162D4A]">
          <div>
            <h3 className="text-lg font-bold text-[#EDF2F7]">ห้อง {formatRoomNo(room.room_no)}</h3>
            <p className="text-xs text-[#D9E2EC]">ประเภท: {room.room_type} • สถานะ: {room.status}</p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#162D4A] text-[#D9E2EC] hover:text-white flex items-center justify-center cursor-pointer transition"
          >
            ✕
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex border-b border-[#D9E2EC] bg-[#EDF2F7] text-xs font-medium">
          <button
            onClick={() => setActiveTab('info')}
            className={`flex-1 py-2.5 border-b-2 text-center cursor-pointer transition ${
              activeTab === 'info'
                ? 'border-[#1E3A5F] text-[#1E3A5F] font-bold bg-white'
                : 'border-transparent text-[#52657A] hover:text-[#1E3A5F]'
            }`}
          >
            📋 ข้อมูลห้อง & ผู้ติดต่อ
          </button>
          <button
            onClick={() => setActiveTab('wallet')}
            className={`flex-1 py-2.5 border-b-2 text-center ${
              activeTab === 'wallet'
                ? 'border-blue-600 text-blue-600 font-bold bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            💰 เครดิตสมทบ & เงินฝาก
          </button>
          <button
            onClick={() => setActiveTab('status')}
            className={`flex-1 py-2.5 border-b-2 text-center ${
              activeTab === 'status'
                ? 'border-blue-600 text-blue-600 font-bold bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            ⚠️ สถานะห้อง & หนี้ค้าง
          </button>
        </div>

        {message && (
          <div
            className={`mx-4 mt-3 p-2.5 rounded-lg text-xs flex justify-between items-center ${
              message.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-red-50 text-red-800 border border-red-200'
            }`}
          >
            <span>{message.text}</span>
            <button onClick={() => setMessage(null)} className="font-bold">✕</button>
          </div>
        )}

        {/* Tab 1: Info */}
        {activeTab === 'info' && (
          <div className="p-4 space-y-3 overflow-y-auto flex-1 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-slate-600 font-medium block mb-1">ประเภทห้อง (ค่าส่วนกลาง)</label>
                <select
                  value={roomType}
                  onChange={(e) => setRoomType(e.target.value)}
                  className="w-full border rounded-lg p-2 bg-white"
                >
                  <option value="ห้องเล็ก">ห้องเล็ก (300 บาท/เดือน)</option>
                  <option value="ห้องใหญ่">ห้องใหญ่ (500 บาท/เดือน)</option>
                  <option value="ห้องคู่ (600)">ห้องคู่ 2 ห้องเล็ก (600 บาท/เดือน)</option>
                  <option value="ห้องคู่ (1000)">ห้องคู่ 2 ห้องใหญ่ (1,000 บาท/เดือน)</option>
                  <option value="ห้องคู่ (800)">ห้องคู่ เล็ก+ใหญ่ (800 บาท/เดือน)</option>
                </select>
              </div>

              <div>
                <label className="text-slate-600 font-medium block mb-1">ส่งบิลให้ใคร</label>
                <select
                  value={primaryPayer}
                  onChange={(e) => setPrimaryPayer(e.target.value)}
                  className="w-full border rounded-lg p-2 bg-white"
                >
                  <option value="เจ้าของ">เจ้าของห้อง</option>
                  <option value="ผู้เช่า">ผู้เช่า</option>
                  <option value="ทั้งคู่">ส่งทั้งคู่</option>
                </select>
              </div>
            </div>

            <div className="border-t pt-2 mt-2">
              <h4 className="font-bold text-slate-800 mb-2">เจ้าของห้อง</h4>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-500 block mb-0.5">ชื่อ-นามสกุล</label>
                  <input
                    type="text"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    placeholder="เช่น สมชาย ใจดี"
                    className="w-full border rounded p-1.5"
                  />
                </div>
                <div>
                  <label className="text-slate-500 block mb-0.5">เบอร์โทรศัพท์ (ใช้ผูก LINE 4 ตัวท้าย)</label>
                  <input
                    type="tel"
                    value={ownerPhone}
                    onChange={(e) => setOwnerPhone(e.target.value)}
                    placeholder="08X-XXX-XXXX"
                    className="w-full border rounded p-1.5"
                  />
                </div>
              </div>

              {otherOwnerRooms.length > 0 && (
                <div className="mt-2.5 p-2.5 bg-blue-50 border border-blue-300 rounded-xl flex items-start gap-2">
                  <input
                    type="checkbox"
                    id="syncContactRooms"
                    checked={syncContactToAllRooms}
                    onChange={(e) => setSyncContactToAllRooms(e.target.checked)}
                    className="w-4 h-4 text-blue-600 rounded mt-0.5 cursor-pointer"
                  />
                  <label htmlFor="syncContactRooms" className="text-xs text-blue-950 cursor-pointer select-none">
                    <span className="font-bold">👥 ซิงค์ชื่อและเบอร์โทรนี้ไปยังทุกห้องของเจ้าของท่านนี้ด้วย</span>
                    <span className="block text-[10.5px] text-blue-700 mt-0.5 font-mono">
                      ห้อง: {otherOwnerRooms.map((r) => formatRoomNo(r.room_no)).join(', ')} (รวม {otherOwnerRooms.length} ห้อง)
                    </span>
                  </label>
                </div>
              )}
            </div>

            <div className="border-t pt-2 mt-2">
              <h4 className="font-bold text-slate-800 mb-2">ผู้เช่า (ถ้ามี)</h4>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-500 block mb-0.5">ชื่อผู้เช่า</label>
                  <input
                    type="text"
                    value={tenantName}
                    onChange={(e) => setTenantName(e.target.value)}
                    placeholder="ชื่อผู้เช่า"
                    className="w-full border rounded p-1.5"
                  />
                </div>
                <div>
                  <label className="text-slate-500 block mb-0.5">เบอร์โทรผู้เช่า</label>
                  <input
                    type="tel"
                    value={tenantPhone}
                    onChange={(e) => setTenantPhone(e.target.value)}
                    placeholder="08X-XXX-XXXX"
                    className="w-full border rounded p-1.5"
                  />
                </div>
              </div>
            </div>

            <div className="border-t pt-2 mt-2 grid grid-cols-2 gap-2">
              <div>
                <label className="text-slate-500 block mb-0.5">เลขมิเตอร์น้ำล่าสุด</label>
                <input
                  type="number"
                  value={latestMeter}
                  onChange={(e) => setLatestMeter(e.target.value)}
                  className="w-full border rounded p-1.5 font-mono font-bold text-blue-700"
                />
              </div>
              <div>
                <label className="text-slate-500 block mb-0.5">ยอดหนี้ค้างชำระยกมา (บาท)</label>
                <input
                  type="number"
                  step="any"
                  value={outstandingBalance}
                  onChange={(e) => setOutstandingBalance(e.target.value)}
                  className="w-full border rounded p-1.5 font-mono font-bold text-red-600"
                />
              </div>
            </div>

            <div className="border-t pt-2 mt-2 grid grid-cols-2 gap-2">
              <div>
                <label className="text-slate-500 block mb-0.5">LINE User ID</label>
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={lineUserId}
                    onChange={(e) => setLineUserId(e.target.value)}
                    placeholder="ยังไม่ได้ผูก LINE"
                    className="w-full border rounded p-1.5 font-mono"
                  />
                  {lineUserId && (
                    <button
                      type="button"
                      onClick={() => setLineUserId('')}
                      className="px-2 bg-red-100 text-red-700 rounded font-bold shrink-0"
                      title="ล้างค่าเพื่อยกเลิกผูก LINE"
                    >
                      ล้าง
                    </button>
                  )}
                </div>
              </div>
              <div>
                <label className="text-slate-500 block mb-0.5">ภาษาที่ใช้สื่อสาร</label>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="w-full border rounded p-1.5 bg-white"
                >
                  <option value="ไทย">ภาษาไทย (TH)</option>
                  <option value="อังกฤษ">English (EN)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-slate-500 block mb-0.5">หมายเหตุประจำห้อง</label>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="บันทึกข้อความภายใน เช่น มีปัญหาน้ำรั่วซึมบ่อย"
                rows={2}
                className="w-full border rounded p-1.5"
              />
            </div>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleSaveInfo}
              className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg mt-2"
            >
              {isSubmitting ? 'กำลังบันทึก...' : '💾 บันทึกข้อมูลห้อง'}
            </button>
          </div>
        )}

        {/* Tab 2: Wallets (Contribution, Common Fee Prepaid & Bill Deposit) */}
        {activeTab === 'wallet' && (
          <div className="p-4 space-y-4 overflow-y-auto flex-1 text-xs">
            {/* 3 Wallet Balance Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl">
                <div className="text-emerald-800 font-bold text-[11px] mb-0.5">💰 เครดิตสมทบทุน</div>
                <div className="text-lg font-bold text-emerald-900 font-mono">
                  {(Number(room.contribution_credit) || 0).toLocaleString()} <span className="text-[11px] font-normal">บ.</span>
                </div>
                <div className="text-[10px] text-emerald-700 mt-1 leading-tight">
                  *เว้นไว้รอแนวทางการคืน (หักเฉพาะค่าส่วนกลาง)
                </div>
              </div>

              <div className="bg-indigo-50 border border-indigo-300 p-3 rounded-xl">
                <div className="text-indigo-800 font-bold text-[11px] mb-0.5">🏠 ค่าส่วนกลางล่วงหน้า</div>
                <div className="text-lg font-bold text-indigo-950 font-mono">
                  {currentCfPrepaid.toLocaleString()} <span className="text-[11px] font-normal">บ.</span>
                </div>
                <div className="text-[10px] text-indigo-700 mt-1 leading-tight">
                  {currentCfPrepaid > 0 ? (
                    <>≈ <b>{approxCfMonths}</b> เดือน ({monthlyCommonFee.toLocaleString()} บ./ด.)<br /></>
                  ) : null}
                  {room.common_fee_paid_until ? (
                    <>ถึงงวด <b>{room.common_fee_paid_until}</b><br /></>
                  ) : null}
                  *หักเฉพาะค่าส่วนกลาง (ไม่กินค่าน้ำผู้เช่า)
                </div>
              </div>

              <div className="bg-sky-50 border border-sky-200 p-3 rounded-xl">
                <div className="text-sky-800 font-bold text-[11px] mb-0.5">💵 เงินฝากเพื่อจ่ายบิล</div>
                <div className="text-lg font-bold text-sky-900 font-mono">
                  {(Number(room.prepaid_credit) || 0).toLocaleString()} <span className="text-[11px] font-normal">บ.</span>
                </div>
                <div className="text-[10px] text-sky-700 mt-1 leading-tight">
                  *หักทั้งบิล (น้ำ + บำบัด + ส่วนกลาง + อื่นๆ)
                </div>
              </div>
            </div>

            <div className="border rounded-xl p-3 bg-slate-50 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-bold text-slate-800">เพิ่มยอดเงิน / รับชำระล่วงหน้า</h4>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyCommonFeePreset(6)}
                    className="px-2 py-1 bg-indigo-100 hover:bg-indigo-200 text-indigo-900 rounded-lg font-bold text-[10.5px] border border-indigo-300"
                  >
                    6 เดือน ({(monthlyCommonFee * 6).toLocaleString()} บ.)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyCommonFeePreset(12)}
                    className="px-2 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold text-[10.5px]"
                  >
                    12 เดือน ({(monthlyCommonFee * 12).toLocaleString()} บ.)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-500 block mb-1">จำนวนเงิน (บาท)</label>
                  <input
                    type="number"
                    value={walletAmount}
                    onChange={(e) => setWalletAmount(e.target.value)}
                    placeholder={`เช่น ${(monthlyCommonFee * 12).toString()}`}
                    className="w-full border rounded p-1.5 font-bold text-blue-700 bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-500 block mb-1">วิธีชำระ</label>
                  <div className="grid grid-cols-2 gap-1">
                    {(['โอนเงิน', 'เงินสด'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setWalletPaymentMethod(m)}
                        className={`py-1.5 rounded border font-bold text-[11px] transition ${
                          walletPaymentMethod === m
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {m === 'โอนเงิน' ? '🏦 โอน' : '💵 สด'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-500 block mb-1">เริ่มงวด (ไม่บังคับ)</label>
                  <input
                    type="text"
                    value={coverageFrom}
                    onChange={(e) => setCoverageFrom(e.target.value)}
                    placeholder="เช่น 2027-01"
                    className="w-full border rounded p-1.5 bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-500 block mb-1">ถึงงวด (ไม่บังคับ)</label>
                  <input
                    type="text"
                    value={coverageTo}
                    onChange={(e) => setCoverageTo(e.target.value)}
                    placeholder="เช่น 2027-12"
                    className="w-full border rounded p-1.5 bg-white font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="text-slate-500 block mb-1">บันทึกช่วยจำ</label>
                <input
                  type="text"
                  value={walletDesc}
                  onChange={(e) => setWalletDesc(e.target.value)}
                  placeholder="เช่น ชำระค่าส่วนกลางรายปี 2027 หรือ ฝากจ่ายบิลรายเดือน"
                  className="w-full border rounded p-1.5 bg-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleAddCommonFeePrepaid}
                  className="py-2 px-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg text-[11.5px] disabled:opacity-50"
                >
                  🏠 รับค่าส่วนกลางล่วงหน้า (เฉพาะส่วนกลาง)
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleAddBillPrepaid}
                  className="py-2 px-2 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-lg text-[11.5px] disabled:opacity-50"
                >
                  💵 รับเงินฝากจ่ายบิล (หักทั้งบิล)
                </button>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleAddContribution}
                className="w-full py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-lg text-[11px] disabled:opacity-50"
              >
                💰 ＋ สมทบทุนซ่อมตึก (กองทุนซ่อมบำรุง)
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleOpenAdvanceInvoice}
                className="w-full py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-lg text-[11.5px] flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <span>📄</span>
                <span>ออกใบแจ้งหนี้ (ส่งให้ลูกบ้านก่อนโอน — ยังไม่รับเงิน)</span>
              </button>
            </div>

            {/* Collapsible Audit-Safe Wallet Adjustment & Transfer Panel */}
            <div className="border border-slate-300 bg-white rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowWalletTools((prev) => !prev)}
                className="w-full px-3 py-2 bg-slate-100 hover:bg-slate-200 flex items-center justify-between text-left font-bold text-slate-800 text-[11.5px]"
              >
                <span>✏️ ปรับแก้ยอดคงเหลือ / โอนย้ายกระเป๋า (Audit-Safe)</span>
                <span>{showWalletTools ? '▲ ซ่อน' : '▼ เปิด'}</span>
              </button>

              {showWalletTools && (
                <div className="p-3 space-y-3 border-t border-slate-200 text-xs">
                  <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setWalletToolMode('adjust')}
                      className={`py-1.5 rounded-md font-bold text-[11px] transition ${
                        walletToolMode === 'adjust'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      ✏️ ปรับแก้ยอดคงเหลือ
                    </button>
                    <button
                      type="button"
                      onClick={() => setWalletToolMode('transfer')}
                      className={`py-1.5 rounded-md font-bold text-[11px] transition ${
                        walletToolMode === 'transfer'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      🔄 โอนย้ายระหว่างกระเป๋า
                    </button>
                  </div>

                  {walletToolMode === 'adjust' ? (
                    <div className="space-y-2">
                      <div>
                        <label className="text-slate-500 block mb-1">เลือกกระเป๋าที่ต้องการปรับยอด</label>
                        <select
                          value={adjustWalletType}
                          onChange={(e) => {
                            setAdjustWalletType(e.target.value as WalletPocketType);
                            setAdjustNewBalanceStr('');
                          }}
                          className="w-full border rounded-lg p-1.5 bg-white font-semibold"
                        >
                          <option value="common_fee_prepaid">
                            🏠 ค่าส่วนกลางล่วงหน้า (ปัจจุบัน {getLocalWalletBalance('common_fee_prepaid').toLocaleString()} บ.)
                          </option>
                          <option value="prepaid">
                            💵 เงินฝากเพื่อจ่ายบิล (ปัจจุบัน {getLocalWalletBalance('prepaid').toLocaleString()} บ.)
                          </option>
                          <option value="contribution">
                            💰 เครดิตสมทบทุน (ปัจจุบัน {getLocalWalletBalance('contribution').toLocaleString()} บ.)
                          </option>
                        </select>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-slate-500 block mb-1">ยอดคงเหลือใหม่ (บาท)</label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={adjustNewBalanceStr}
                            onChange={(e) => setAdjustNewBalanceStr(e.target.value)}
                            placeholder={String(getLocalWalletBalance(adjustWalletType))}
                            className="w-full border rounded-lg p-1.5 bg-white font-mono font-bold text-indigo-700"
                          />
                        </div>
                        <div className="flex flex-col justify-end">
                          <div className="border rounded-lg p-1.5 bg-slate-50 text-center font-mono text-[11px]">
                            {adjustNewBalanceStr.trim() !== '' && !Number.isNaN(Number(adjustNewBalanceStr)) ? (
                              (() => {
                                const diff = Number(adjustNewBalanceStr) - getLocalWalletBalance(adjustWalletType);
                                return (
                                  <span
                                    className={`font-bold ${
                                      diff > 0 ? 'text-emerald-700' : diff < 0 ? 'text-red-600' : 'text-slate-500'
                                    }`}
                                  >
                                    ส่วนต่าง: {diff > 0 ? '+' : ''}
                                    {diff.toLocaleString('th-TH', { maximumFractionDigits: 2 })} บ.
                                  </span>
                                );
                              })()
                            ) : (
                              <span className="text-slate-400">ระบุยอดใหม่</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div>
                        <label className="text-slate-500 block mb-1">
                          เหตุผลในการปรับยอด <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="text"
                          value={adjustReason}
                          onChange={(e) => setAdjustReason(e.target.value)}
                          placeholder="เช่น คีย์เลขผิด / ปรับให้ตรงสมุดบัญชี"
                          className="w-full border rounded-lg p-1.5 bg-white"
                        />
                      </div>

                      <div className="text-[10.5px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
                        ℹ️ การปรับยอดนี้จะบันทึกประวัติใน <b>ประวัติการเคลื่อนไหว</b> เพื่อตรวจสอบย้อนหลังได้ และ <b>ไม่แก้ไขรายการรายรับ-รายจ่ายในแท็บ 5</b>
                      </div>

                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={handleAdjustWalletBalance}
                        className="w-full py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg text-[11.5px] disabled:opacity-50"
                      >
                        💾 บันทึกการปรับยอดคงเหลือ
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-slate-500 block mb-1">จากกระเป๋า (ต้นทาง)</label>
                          <select
                            value={transferFrom}
                            onChange={(e) => {
                              const nextFrom = e.target.value as WalletPocketType;
                              setTransferFrom(nextFrom);
                              if (nextFrom === transferTo) {
                                const fallback = (['common_fee_prepaid', 'prepaid', 'contribution'] as WalletPocketType[]).find(
                                  (w) => w !== nextFrom
                                );
                                if (fallback) setTransferTo(fallback);
                              }
                            }}
                            className="w-full border rounded-lg p-1.5 bg-white font-semibold"
                          >
                            <option value="prepaid">
                              💵 ฝากจ่ายบิล ({getLocalWalletBalance('prepaid').toLocaleString()} บ.)
                            </option>
                            <option value="common_fee_prepaid">
                              🏠 ส่วนกลางล่วงหน้า ({getLocalWalletBalance('common_fee_prepaid').toLocaleString()} บ.)
                            </option>
                            <option value="contribution">
                              💰 สมทบทุน ({getLocalWalletBalance('contribution').toLocaleString()} บ.)
                            </option>
                          </select>
                        </div>
                        <div>
                          <label className="text-slate-500 block mb-1">ไปยังกระเป๋า (ปลายทาง)</label>
                          <select
                            value={transferTo}
                            onChange={(e) => setTransferTo(e.target.value as WalletPocketType)}
                            className="w-full border rounded-lg p-1.5 bg-white font-semibold"
                          >
                            {(['common_fee_prepaid', 'prepaid', 'contribution'] as WalletPocketType[])
                              .filter((w) => w !== transferFrom)
                              .map((w) => (
                                <option key={w} value={w}>
                                  {WALLET_META[w].labelTh} ({getLocalWalletBalance(w).toLocaleString()} บ.)
                                </option>
                              ))}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-slate-500 block mb-1">จำนวนเงินที่โอนย้าย (บาท)</label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={transferAmountStr}
                            onChange={(e) => setTransferAmountStr(e.target.value)}
                            placeholder={`สูงสุด ${getLocalWalletBalance(transferFrom)}`}
                            className="w-full border rounded-lg p-1.5 bg-white font-mono font-bold text-blue-700"
                          />
                        </div>
                        <div>
                          <label className="text-slate-500 block mb-1">หมายเหตุ (ไม่บังคับ)</label>
                          <input
                            type="text"
                            value={transferNote}
                            onChange={(e) => setTransferNote(e.target.value)}
                            placeholder="เช่น รับผิดกระเป๋า"
                            className="w-full border rounded-lg p-1.5 bg-white"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={handleTransferWallet}
                        className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg text-[11.5px] disabled:opacity-50"
                      >
                        🔄 ยืนยันโอนย้ายเงินระหว่างกระเป๋า
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="border border-amber-200 bg-amber-50/70 p-3 rounded-xl flex items-center justify-between">
              <div>
                <div className="font-bold text-amber-900">กรณีขายห้องชุด / โอนกรรมสิทธิ์</div>
                <div className="text-[11px] text-amber-700">ตัดยอดสมทบทุนคงเหลือออกตามนโยบาย</div>
              </div>
              <button
                type="button"
                onClick={handleForfeitContributionOnSale}
                className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg text-[11px]"
              >
                ตัดเครดิตสมทบออก
              </button>
            </div>

            <div>
              <h4 className="font-bold text-slate-800 mb-2">ประวัติการเคลื่อนไหว</h4>
              {ledger.length === 0 ? (
                <p className="text-slate-400 text-center py-4 bg-slate-50 rounded-lg">ยังไม่มีประวัติการเคลื่อนไหว</p>
              ) : (
                <div className="border rounded-lg overflow-hidden max-h-48 overflow-y-auto">
                  <table className="w-full text-[11px]">
                    <thead className="bg-slate-100 text-slate-600 sticky top-0">
                      <tr>
                        <th className="py-1 px-2 text-left">วันที่</th>
                        <th className="py-1 px-2 text-left">กระเป๋า / รายการ</th>
                        <th className="py-1 px-2 text-right">จำนวน</th>
                        <th className="py-1 px-2 text-right">คงเหลือ</th>
                        <th className="py-1 px-2 text-center">ใบเสร็จ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {ledger.map((item) => {
                        const badgeClass =
                          item.wallet_type === 'contribution'
                            ? 'bg-emerald-100 text-emerald-800'
                            : item.wallet_type === 'common_fee_prepaid'
                            ? 'bg-indigo-100 text-indigo-800'
                            : 'bg-sky-100 text-sky-800';
                        const badgeLabel =
                          item.wallet_type === 'contribution'
                            ? 'สมทบทุน'
                            : item.wallet_type === 'common_fee_prepaid'
                            ? 'ส่วนกลางล่วงหน้า'
                            : 'ฝากจ่ายบิล';
                        const canPrintReceipt = item.entry_type === 'credit_in' && Number(item.amount) > 0;
                        return (
                          <tr key={item.id} className="hover:bg-slate-50">
                            <td className="py-1 px-2 text-slate-500 whitespace-nowrap">
                              {new Date(item.created_at).toLocaleDateString('th-TH')}
                            </td>
                            <td className="py-1 px-2">
                              <span className={`inline-block px-1.5 py-0.5 rounded text-[9.5px] font-bold mr-1 ${badgeClass}`}>
                                {badgeLabel}
                              </span>
                              {item.entry_type === 'adjustment' && (
                                <span className="inline-block px-1 py-0.5 rounded text-[9px] font-bold mr-1 bg-amber-100 text-amber-800">
                                  ปรับยอด
                                </span>
                              )}
                              {item.entry_type === 'transfer' && (
                                <span className="inline-block px-1 py-0.5 rounded text-[9px] font-bold mr-1 bg-slate-200 text-slate-700">
                                  โอนย้าย
                                </span>
                              )}
                              <span className="text-slate-800">
                                {item.description_th || item.entry_type}
                              </span>
                              {item.ref_period && (
                                <span className="ml-1 text-[9.5px] text-slate-500 font-mono">
                                  [{item.ref_period}]
                                </span>
                              )}
                            </td>
                            <td className={`py-1 px-2 text-right font-medium font-mono whitespace-nowrap ${item.amount >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                              {item.amount > 0 ? `+${item.amount.toLocaleString()}` : item.amount.toLocaleString()}
                            </td>
                            <td className="py-1 px-2 text-right font-mono whitespace-nowrap">
                              {item.balance_after.toLocaleString()}
                            </td>
                            <td className="py-1 px-2 text-center whitespace-nowrap">
                              {canPrintReceipt ? (
                                <button
                                  type="button"
                                  onClick={() => handleOpenReceiptFromLedger(item)}
                                  className="px-2 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded font-bold text-[10px] transition"
                                  title="เปิดใบเสร็จเพื่อพิมพ์หรือส่ง LINE"
                                >
                                  🧾 ใบเสร็จ
                                </button>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )}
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
        )}

        {/* Tab 3: Status / Problem Room */}
        {activeTab === 'status' && (
          <div className="p-4 space-y-4 overflow-y-auto flex-1 text-xs">
            <div>
              <label className="text-slate-700 font-bold block mb-1">สถานะห้อง</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full border rounded-lg p-2 bg-white text-sm font-medium"
              >
                <option value="ปกติ">ปกติ (อยู่อาศัย / ปล่อยเช่าปกติ)</option>
                <option value="ติดต่อไม่ได้">⚠️ ติดต่อไม่ได้ (ออกบิลสะสมหนี้ ไม่ออกกระดาษ/LINE)</option>
                <option value="ธนาคารยึด">🏦 โดนธนาคารยึด (รอสถาบันการเงินประสานงาน)</option>
                <option value="รอขาย">🏷️ กำลังรอขาย (เตรียมปิดยอดเมื่อโอนกรรมสิทธิ์)</option>
              </select>
            </div>

            <div>
              <label className="text-slate-700 font-bold block mb-1">ยอดหนี้ค้างชำระสะสมยกมา (บาท)</label>
              <input
                type="number"
                step="any"
                value={outstandingBalance}
                onChange={(e) => setOutstandingBalance(e.target.value)}
                className="w-full border rounded-lg p-2 font-mono font-bold text-red-600 text-sm"
              />
            </div>

            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2">
              <h4 className="font-bold text-slate-800">แนวทางสำหรับห้องมีปัญหา:</h4>
              <ul className="list-disc list-inside text-slate-600 space-y-1 text-[11px]">
                <li>ระบบจะคำนวณบิลสะสมหนี้ไว้ทุกเดือนตามปกติ เพื่อใช้เป็นหลักฐานในการคิดเงิน</li>
                <li>ไม่เปลืองกระดาษพิมพ์บิล และไม่ส่ง LINE ให้รบกวน</li>
                <li>เมื่อมีผู้ซื้อหรือธนาคารติดต่อขอโอนกรรมสิทธิ์ สามารถเรียกเก็บยอดหนี้สะสมก่อนออกหนังสือรับรองปลอดหนี้ได้ทันที</li>
              </ul>
            </div>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleSaveInfo}
              className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg mt-2"
            >
              {isSubmitting ? 'กำลังบันทึก...' : '💾 บันทึกสถานะห้อง'}
            </button>
          </div>
        )}
      </div>

      {/* ADVANCE / ANNUAL INVOICE OVERLAY (BEFORE PAYMENT) */}
      {advanceInvoice && (
        <div className="fixed inset-0 z-[60] bg-black/75 flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white w-full max-w-xl rounded-2xl shadow-2xl overflow-hidden flex flex-col my-auto">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex justify-between items-center">
              <div className="flex items-center gap-2">
                <span className="text-xl">📄</span>
                <div>
                  <h2 className="font-bold text-sm sm:text-base">
                    ใบแจ้งหนี้ล่วงหน้า / รายปี (ยังไม่รับเงิน)
                  </h2>
                  <p className="text-xs text-slate-300">เลขที่: {advanceInvoice.invoiceNo}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAdvanceInvoice(null)}
                className="text-white/80 hover:text-white p-1 rounded-full text-lg leading-none"
              >
                ✕
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-x-auto">
              {/* Controls outside captured invoice DOM */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                <div>
                  <label className="text-slate-500 font-semibold block mb-1">ประเภทใบแจ้งหนี้</label>
                  <select
                    value={advanceInvoice.walletType}
                    onChange={(e) => {
                      const wt = e.target.value as WalletPocketType;
                      const meta = WALLET_META[wt];
                      setAdvanceInvoice((prev) =>
                        prev
                          ? {
                              ...prev,
                              walletType: wt,
                              titleTh: meta.invoiceTitleTh,
                              titleEn: meta.invoiceTitleEn,
                            }
                          : prev
                      );
                    }}
                    className="w-full border rounded-lg p-1.5 bg-white font-bold"
                  >
                    <option value="common_fee_prepaid">🏠 ค่าส่วนกลางล่วงหน้า</option>
                    <option value="prepaid">💵 เงินฝากเพื่อจ่ายบิล</option>
                    <option value="contribution">💰 สมทบทุนซ่อมบำรุง</option>
                  </select>
                </div>
                <div>
                  <label className="text-slate-500 font-semibold block mb-1">วันครบกำหนดชำระ</label>
                  <input
                    type="text"
                    value={advanceInvoice.dueDate}
                    onChange={(e) =>
                      setAdvanceInvoice((prev) =>
                        prev ? { ...prev, dueDate: e.target.value } : prev
                      )
                    }
                    className="w-full border rounded-lg p-1.5 bg-white font-mono font-bold"
                  />
                </div>
              </div>

              {/* Captured B&W Official Invoice Card */}
              <div
                ref={advanceInvoiceRef}
                style={{ width: '540px' }}
                className="bg-white border-2 border-black rounded-lg p-5 text-black text-xs space-y-2.5 shadow-sm mx-auto"
              >
                <div className="flex justify-between items-start border-b-2 border-black pb-2 mb-2">
                  <div>
                    <div className="font-bold text-base text-black">
                      {config.CONDO_NAME || 'สมบูรณ์คอนโดทาวน์ (674)'}
                    </div>
                    <div className="text-[12px] font-bold text-black mt-0.5">
                      ใบแจ้งหนี้ / INVOICE
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-extrabold text-black text-base border-2 border-black px-2.5 py-0.5 rounded bg-neutral-100 inline-block font-mono">
                      ห้อง / Room {formatBillRoomNo(room.room_no)}
                    </div>
                    <div className="text-[11px] text-neutral-800 mt-1 font-mono">
                      เลขที่ / No: {advanceInvoice.invoiceNo}
                    </div>
                    {room.owner_name?.trim() && (
                      <div className="text-[11px] font-bold text-black mt-0.5 truncate max-w-[230px] ml-auto">
                        {room.owner_name.trim()}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex justify-between border border-black bg-neutral-100 px-3 py-1.5 rounded mb-2 text-xs text-black">
                  <div>
                    <span>วันที่ออก / Issue Date: </span>
                    <span className="font-bold">{advanceInvoice.issueDate}</span>
                  </div>
                  <div>
                    <span>ครบกำหนด / Due Date: </span>
                    <span className="font-bold underline">{advanceInvoice.dueDate}</span>
                  </div>
                </div>

                <table className="w-full text-xs mb-2 text-black border-collapse">
                  <tbody>
                    <tr className="border-b border-neutral-300">
                      <td className="py-2">
                        <div className="font-bold">{advanceInvoice.titleTh}</div>
                        <div className="text-[10.5px] text-neutral-700">{advanceInvoice.titleEn}</div>
                        {advanceInvoice.coverageText && (
                          <div className="text-[11px] font-semibold mt-0.5">
                            ช่วงงวด / Coverage: {advanceInvoice.coverageText}
                          </div>
                        )}
                        {advanceInvoice.note && (
                          <div className="text-[10.5px] text-neutral-800 mt-0.5">
                            รายละเอียด: {advanceInvoice.note}
                          </div>
                        )}
                      </td>
                      <td className="text-right font-mono font-bold align-top py-2 whitespace-nowrap">
                        {advanceInvoice.amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  </tbody>
                </table>

                <div className="border-2 border-black bg-neutral-100 text-black p-2.5 rounded flex justify-between items-center mb-2">
                  <div>
                    <div className="text-xs font-bold text-black">ยอดรวมที่ต้องชำระทั้งสิ้น</div>
                    <div className="text-[10px] font-semibold text-neutral-700">TOTAL AMOUNT DUE</div>
                  </div>
                  <div className="text-right">
                    <span className="text-xl font-extrabold text-black font-mono">
                      {advanceInvoice.amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                    </span>
                    <span className="text-xs font-bold text-black ml-1.5">บาท/THB</span>
                  </div>
                </div>

                {/* Bank Transfer Info & QR Box */}
                <div className="bg-white border border-black rounded text-black px-3 py-2">
                  <div className="border-b border-black pb-1.5 mb-2 space-y-0.5">
                    <div className="text-[12.5px] font-bold">
                      โอน / Transfer: {formatBankNameBilingual(config.BANK_NAME || 'ธนาคารกสิกรไทย')}
                    </div>
                    <div className="font-mono font-black text-[18px] tracking-wide leading-tight">
                      {config.BANK_ACCOUNT_NO || '-'}
                    </div>
                    <div className="text-[12px] font-bold">
                      ชื่อบัญชี / A/C Name: {config.BANK_ACCOUNT_NAME || config.CONDO_NAME || 'สมบูรณ์คอนโดทาวน์ (674)'}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    {(invoiceBankQrDataUrl || config.BANK_QR_IMAGE_URL) && (
                      <div className="flex flex-col items-center shrink-0">
                        <img
                          src={invoiceBankQrDataUrl || config.BANK_QR_IMAGE_URL}
                          alt="Bank Transfer QR"
                          crossOrigin="anonymous"
                          className="w-20 h-20 border border-black rounded bg-white p-0.5 object-contain"
                        />
                        <span className="font-bold mt-0.5 text-[8.5px]">
                          {config.BANK_QR_NOTE || 'สแกนจ่ายเงิน'}
                        </span>
                      </div>
                    )}
                    {config.SHOW_PRINT_LINE_QR !== 'false' &&
                      (invoiceLineQrDataUrl || config.LINE_QR_IMAGE_URL) && (
                        <div className="flex flex-col items-center shrink-0">
                          <img
                            src={invoiceLineQrDataUrl || config.LINE_QR_IMAGE_URL}
                            alt="LINE OA QR"
                            crossOrigin="anonymous"
                            className="w-20 h-20 border border-black rounded bg-white p-0.5 object-contain"
                          />
                          <span className="font-extrabold mt-0.5 text-[9px]">LINE OA</span>
                        </div>
                      )}
                    <div className="flex-1 text-[10.5px] leading-[1.35] space-y-1">
                      <div className="font-bold text-black">
                        📌 ส่งหลักฐานการโอนที่ LINE ด้านข้างทุกครั้ง
                      </div>
                      <div className="text-neutral-800">
                        Please send your transfer slip via LINE after payment so we can issue an official receipt.
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {invoiceLineSuccess && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-xl text-xs font-bold text-center">
                  ✅ {invoiceLineSuccess}
                </div>
              )}
              {invoiceLineError && (
                <div className="p-2.5 bg-rose-50 border border-rose-300 text-rose-800 rounded-xl text-xs font-medium text-center">
                  ⚠️ {invoiceLineError}
                </div>
              )}

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={isSendingInvoiceLine}
                  onClick={handleSendAdvanceInvoiceToLine}
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow flex items-center justify-center gap-2 transition disabled:opacity-50"
                >
                  <span>📲</span>
                  <span>
                    {isSendingInvoiceLine
                      ? 'กำลังสร้างรูปและส่ง LINE...'
                      : 'ส่งรูปใบแจ้งหนี้ไปที่ LINE ลูกบ้าน'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handlePrintAdvanceInvoice}
                  className="w-full py-2.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl text-xs shadow-xs flex items-center justify-center gap-2 transition"
                >
                  <span>🖨️</span>
                  <span>พิมพ์ใบแจ้งหนี้ A4</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAdvanceInvoice(null)}
                  className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition"
                >
                  ปิดหน้าต่าง
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ADVANCE / ANNUAL DEPOSIT RECEIPT OVERLAY */}
      {advanceReceipt && (
        <div className="fixed inset-0 z-[60] bg-black/75 flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white w-full max-w-xl rounded-2xl shadow-2xl overflow-hidden flex flex-col my-auto">
            <div className="bg-indigo-700 text-white px-5 py-3.5 flex justify-between items-center">
              <div className="flex items-center gap-2">
                <span className="text-xl">🧾</span>
                <div>
                  <h2 className="font-bold text-sm sm:text-base">ออกใบเสร็จรับเงินล่วงหน้าเรียบร้อยแล้ว</h2>
                  <p className="text-xs text-indigo-100">เลขที่: {advanceReceipt.receiptNo}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAdvanceReceipt(null)}
                className="text-white/80 hover:text-white p-1 rounded-full text-lg leading-none"
              >
                ✕
              </button>
            </div>

            <div className="p-4 space-y-3.5 overflow-x-auto">
              <div className="flex items-center justify-center gap-2 text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                <span className="text-slate-600 font-semibold">ช่องทางรับชำระบนใบเสร็จ:</span>
                {(['โอนเงิน', 'เงินสด'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() =>
                      setAdvanceReceipt((prev) => (prev ? { ...prev, paymentMethod: m } : prev))
                    }
                    className={`px-3 py-1 rounded-lg border font-bold text-[11px] transition ${
                      advanceReceipt.paymentMethod === m
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {m === 'โอนเงิน' ? '🏦 โอนเงิน' : '💵 เงินสด'}
                  </button>
                ))}
              </div>

              <div
                ref={advanceReceiptRef}
                style={{ width: '540px' }}
                className="bg-white border-2 border-black rounded-lg p-5 text-black text-xs space-y-2.5 shadow-sm mx-auto"
              >
                <div className="flex justify-between items-start border-b-2 border-black pb-2 mb-2">
                  <div>
                    <div className="font-bold text-base text-black">
                      {config.CONDO_NAME || 'สมบูรณ์คอนโดทาวน์ (674)'}
                    </div>
                    <div className="text-[12px] font-bold text-black mt-0.5">
                      ใบเสร็จรับเงิน / RECEIPT
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-extrabold text-black text-base border-2 border-black px-2.5 py-0.5 rounded bg-neutral-100 inline-block font-mono">
                      ห้อง / Room {formatBillRoomNo(room.room_no)}
                    </div>
                    <div className="text-[11px] text-neutral-800 mt-1 font-mono">
                      เลขที่ / No: {advanceReceipt.receiptNo}
                    </div>
                    {room.owner_name?.trim() && (
                      <div className="text-[11px] font-bold text-black mt-0.5 truncate max-w-[230px] ml-auto">
                        {room.owner_name.trim()}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex justify-between border border-black bg-neutral-100 px-3 py-1.5 rounded mb-2 text-xs text-black">
                  <div>
                    <span>ประเภท / Type: </span>
                    <span className="font-bold">
                      {advanceReceipt.walletType === 'common_fee_prepaid'
                        ? 'ค่าส่วนกลางล่วงหน้า'
                        : advanceReceipt.walletType === 'contribution'
                        ? 'สมทบทุนซ่อมบำรุง'
                        : 'เงินฝากเพื่อจ่ายบิล'}
                    </span>
                  </div>
                  <div>
                    <span>วันที่ชำระ / Paid Date: </span>
                    <span className="font-bold underline">
                      {new Date(advanceReceipt.paidTimestamp).toLocaleDateString('th-TH', {
                        timeZone: 'Asia/Bangkok',
                      })}
                    </span>
                  </div>
                </div>

                <table className="w-full text-xs mb-2 text-black border-collapse">
                  <tbody>
                    <tr className="border-b border-neutral-300">
                      <td className="py-1.5">
                        <div className="font-bold">{advanceReceipt.titleTh}</div>
                        <div className="text-[10.5px] text-neutral-700">{advanceReceipt.titleEn}</div>
                        {advanceReceipt.coverageText && (
                          <div className="text-[11px] font-semibold mt-0.5">
                            ช่วงงวด / Coverage: {advanceReceipt.coverageText}
                          </div>
                        )}
                        {advanceReceipt.note && (
                          <div className="text-[10.5px] text-neutral-800 mt-0.5">
                            รายละเอียด: {advanceReceipt.note}
                          </div>
                        )}
                      </td>
                      <td className="text-right font-mono font-bold align-top py-1.5">
                        {advanceReceipt.amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                    <tr className="border-b border-neutral-300">
                      <td className="py-1 text-neutral-800">
                        ยอดคงเหลือในกระเป๋าหลังรับเงิน / Wallet Balance After
                      </td>
                      <td className="text-right font-mono font-semibold py-1">
                        {advanceReceipt.balanceAfter.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  </tbody>
                </table>

                <div className="border-2 border-black bg-neutral-100 text-black p-2.5 rounded flex justify-between items-center mb-2">
                  <div>
                    <div className="text-xs font-bold text-black">ยอดรับชำระสุทธิ</div>
                    <div className="text-[10px] font-semibold text-neutral-700">TOTAL RECEIVED</div>
                  </div>
                  <div className="text-right">
                    <span className="text-xl font-extrabold text-black font-mono">
                      {advanceReceipt.amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                    </span>
                    <span className="text-xs font-bold text-black ml-1.5">บาท/THB</span>
                  </div>
                </div>

                <div className="bg-white border border-black p-2.5 rounded text-xs text-black flex justify-between items-center">
                  <div className="space-y-1">
                    <div className="font-bold text-black">
                      ✓ ได้รับชำระเงินเรียบร้อยแล้ว / Paid Successfully
                    </div>
                    <div className="text-neutral-800">
                      รับชำระโดย / Paid by: <b className="underline">{advanceReceipt.paymentMethod}</b>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-neutral-700">ผู้รับเงิน / Authorized Signature</div>
                    <div className="font-bold text-black mt-1.5">________________</div>
                  </div>
                </div>

                <div className="mt-1 text-[11px] text-black text-center border-t border-neutral-300 pt-1">
                  <div>{config.RECEIPT_FOOTER_TEXT || 'ออกแบบใบเสร็จรับเงิน ออกโดย วชิรดา'}</div>
                </div>
              </div>

              {advanceLineSuccess && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-xl text-xs font-bold text-center">
                  ✅ {advanceLineSuccess}
                </div>
              )}
              {advanceLineError && (
                <div className="p-2.5 bg-rose-50 border border-rose-300 text-rose-800 rounded-xl text-xs font-medium text-center">
                  ⚠️ {advanceLineError}
                </div>
              )}

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={isSendingAdvanceLine}
                  onClick={handleSendAdvanceReceiptToLine}
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow flex items-center justify-center gap-2 transition disabled:opacity-50"
                >
                  <span>📲</span>
                  <span>
                    {isSendingAdvanceLine ? 'กำลังสร้างรูปและส่ง LINE...' : 'ส่งรูปใบเสร็จไปที่ LINE ลูกบ้าน'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handlePrintAdvanceReceipt}
                  className="w-full py-2.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl text-xs shadow-xs flex items-center justify-center gap-2 transition"
                >
                  <span>🖨️</span>
                  <span>พิมพ์ใบเสร็จ A4</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAdvanceReceipt(null)}
                  className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition"
                >
                  ปิด / กลับหน้ากระเป๋าเงิน
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
