'use client';

// Printable 4-Bills-Per-A4 / 2-Bills-Per-A4 (A5) Component (Invoices & Receipts)
// Version 2.33 - Official Bill Room No (674/1), Owner Name on Header & Separate 2-Pocket Prepaid Lines

import React, { useState, useMemo } from 'react';
import {
  FileText,
  Receipt,
  LayoutGrid,
  Columns2,
  CheckSquare,
  Clock,
  PhoneOff,
  AlertCircle,
  Filter,
  Printer,
  X,
} from 'lucide-react';
import { BillCalculationResult, CondoConfig, Room, MeterLog } from '@/types/condo';
import { generateBillReceiptNo, getLogPaymentSummary, PriorUnpaidSummary } from '@/utils/billing';

export const DEFAULT_LINE_QR_NOTE =
  'ส่งหลักฐานการจ่าย (โอน/สด) ที่ LINE ด้านข้างทุกครั้ง (ไม่ส่งหลักฐาน = ถือว่ายังไม่ชำระ)\n' +
  'Send payment proof (transfer/cash) via this LINE; otherwise unpaid.';

export const DEFAULT_INVOICE_FOOTER_NOTE =
  '⚠️ หลังวันที่ {due_day}: ปรับ 50 บ./วัน | ติดตามยอดค้าง +100 บ./ห้อง\n' +
  'After {due_day_en}: 50 THB/day late fee | Follow-up +100 THB/room';

function formatBankNameBilingual(name: string): string {
  const clean = (name || '').trim();
  if (!clean) return 'ธนาคารกสิกรไทย (Kasikornbank)';
  if (/[A-Za-z]/.test(clean)) return clean;
  if (clean.includes('กสิกร')) return `${clean} (Kasikornbank)`;
  if (clean.includes('ไทยพาณิชย์')) return `${clean} (SCB)`;
  if (clean.includes('กรุงเทพ')) return `${clean} (Bangkok Bank)`;
  if (clean.includes('กรุงไทย')) return `${clean} (Krungthai Bank)`;
  if (clean.includes('กรุงศรี')) return `${clean} (Krungsri)`;
  if (clean.includes('ออมสิน')) return `${clean} (GSB)`;
  if (clean.includes('ทหารไทยธนชาต') || clean.includes('ทีทีบี')) return `${clean} (ttb)`;
  return clean;
}

export function formatEnglishOrdinal(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

function renderDynamicInvoiceNote(template: string, dueDay: number, dueDate: string): string {
  return template
    .replace(/\*\*/g, '')
    .replace(/\s*•\s*/g, ' | ')
    .replace(/\{due_day\}/g, String(dueDay))
    .replace(/\{due_day_en\}/g, formatEnglishOrdinal(dueDay))
    .replace(/\{due_date\}/g, dueDate);
}

function splitNoteLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^[─━—\-_=]{3,}$/.test(line));
}

interface PrintBillsProps {
  bills: BillCalculationResult[];
  rooms?: Room[];
  logMap?: Record<string, MeterLog>;
  priorUnpaidMap?: Record<string, PriorUnpaidSummary>;
  config: Partial<CondoConfig>;
  qrMap: Record<string, string>;
  docType?: 'invoice' | 'receipt';
  preselectedRoomNos?: string[];
  onClose?: () => void;
}

function getPrintableCustomItems(noteStr?: string, totalSpecial = 0): { label: string; amount: number }[] {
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

export const PrintBills4PerA4: React.FC<PrintBillsProps> = ({
  bills,
  rooms = [],
  logMap = {},
  priorUnpaidMap = {},
  config,
  docType: initialDocType = 'invoice',
  preselectedRoomNos = [],
  onClose,
}) => {
  const [docType, setDocType] = useState<'invoice' | 'receipt'>(initialDocType);
  const [billsPerPage, setBillsPerPage] = useState<4 | 2>(4);
  const [excludeProblemRooms, setExcludeProblemRooms] = useState<boolean>(
    preselectedRoomNos.length === 0
  );
  const [onlySelected, setOnlySelected] = useState<boolean>(preselectedRoomNos.length > 0);
  const [onlyUnpaid, setOnlyUnpaid] = useState<boolean>(false);
  const [onlyNoLine, setOnlyNoLine] = useState<boolean>(false);
  const [onlyWithPriorArrears, setOnlyWithPriorArrears] = useState<boolean>(false);
  const [roomSearch, setRoomSearch] = useState<string>('');

  const is2Up = billsPerPage === 2;

  const priorArrearsRoomCount = useMemo(
    () => bills.filter((b) => (priorUnpaidMap[b.room_no]?.total || 0) > 0).length,
    [bills, priorUnpaidMap]
  );

  const roomMap = useMemo(() => {
    const map: Record<string, Room> = {};
    rooms.forEach((r) => {
      map[r.room_no] = r;
    });
    return map;
  }, [rooms]);

  const filteredBills = useMemo(() => {
    return bills.filter((b) => {
      if (onlySelected && preselectedRoomNos.length > 0 && !preselectedRoomNos.includes(b.room_no)) {
        return false;
      }

      const r = roomMap[b.room_no];
      if (!onlySelected && excludeProblemRooms && r && r.status && r.status !== 'ปกติ') {
        return false;
      }

      if (docType === 'invoice') {
        if (onlyUnpaid && logMap[b.room_no]?.is_paid) return false;
        if (onlyNoLine && r?.line_user_id) return false;
        if (onlyWithPriorArrears && (priorUnpaidMap[b.room_no]?.total || 0) <= 0) return false;
      }

      if (docType === 'receipt' && preselectedRoomNos.length === 0) {
        if (!logMap[b.room_no]?.is_paid) return false;
      }

      if (!onlySelected && roomSearch.trim() !== '') {
        const q = roomSearch.trim();
        if (!b.room_no.includes(q) && !b.formatted_room.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [bills, roomMap, logMap, priorUnpaidMap, docType, excludeProblemRooms, onlySelected, onlyUnpaid, onlyNoLine, onlyWithPriorArrears, preselectedRoomNos, roomSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredBills.length / billsPerPage));

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-sm overflow-y-auto print:static print:inset-auto print:z-auto print:bg-white print:overflow-visible print:backdrop-blur-none">
      {/* Top Bar for Screen Preview (Single-Row Icon + Label Toolbar) */}
      <div className="sticky top-0 z-50 bg-[#EDF2F7] border-b border-[#D9E2EC] px-4 py-2.5 shadow-sm print:hidden">
        <div className="max-w-7xl mx-auto flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold text-[#1E3A5F] text-sm sm:text-base">
              {docType === 'receipt'
                ? '🧾 พิมพ์ใบเสร็จรับเงินขาว-ดำ (RECEIPT)'
                : '🖨️ พิมพ์ใบแจ้งหนี้ขาว-ดำ (INVOICE)'}{' '}
              <span className="text-xs font-mono text-[#52657A]">
                ({filteredBills.length} ห้อง / {totalPages} แผ่น A4)
              </span>
            </h2>
            {!onlySelected && (
              <input
                type="text"
                value={roomSearch}
                onChange={(e) => setRoomSearch(e.target.value)}
                placeholder="🔍 ค้นหาเลขห้อง..."
                className="border border-[#D9E2EC] rounded-xl px-3 py-1.5 w-40 bg-white text-xs text-[#1E3A5F] outline-none focus:border-[#1E3A5F]"
              />
            )}
          </div>

          {/* Single-Row Evenly-Spaced Icon Controls with Labels Underneath */}
          <div className="flex items-stretch gap-1.5 overflow-x-auto pb-0.5 text-[10.5px]">
            {/* Doc Type Toggle */}
            <button
              type="button"
              onClick={() => setDocType(docType === 'invoice' ? 'receipt' : 'invoice')}
              title="สลับระหว่าง ใบแจ้งหนี้ (INVOICE) และ ใบเสร็จรับเงิน (RECEIPT)"
              className="flex-1 min-w-[78px] px-2 py-1.5 rounded-xl border border-[#D9E2EC] bg-white hover:bg-[#D9E2EC] text-[#1E3A5F] font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer"
            >
              {docType === 'invoice' ? <FileText className="w-4 h-4 text-[#1E3A5F]" /> : <Receipt className="w-4 h-4 text-[#52657A]" />}
              <span className="whitespace-nowrap">{docType === 'invoice' ? 'ใบแจ้งหนี้' : 'ใบเสร็จ'}</span>
            </button>

            {/* 4-up vs 2-up */}
            <button
              type="button"
              onClick={() => setBillsPerPage(4)}
              title="พิมพ์ 4 ใบต่อ 1 แผ่น A4"
              className={`flex-1 min-w-[72px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                billsPerPage === 4
                  ? 'bg-[#1E3A5F] text-[#EDF2F7] border-[#162D4A] shadow-xs'
                  : 'bg-white text-[#1E3A5F] border-[#D9E2EC] hover:bg-[#D9E2EC]'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
              <span className="whitespace-nowrap">4 ใบ / A4</span>
            </button>

            <button
              type="button"
              onClick={() => setBillsPerPage(2)}
              title="พิมพ์ 2 ใบต่อ 1 แผ่น A4 (ขนาด A5 ใหญ่)"
              className={`flex-1 min-w-[78px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                billsPerPage === 2
                  ? 'bg-[#1E3A5F] text-[#EDF2F7] border-[#162D4A] shadow-xs'
                  : 'bg-white text-[#1E3A5F] border-[#D9E2EC] hover:bg-[#D9E2EC]'
              }`}
            >
              <Columns2 className="w-4 h-4" />
              <span className="whitespace-nowrap">2 ใบ / A4</span>
            </button>

            {preselectedRoomNos.length > 0 && (
              <button
                type="button"
                onClick={() => setOnlySelected(!onlySelected)}
                title={`เฉพาะห้องที่เลือก (${preselectedRoomNos.length} ห้อง)`}
                className={`flex-1 min-w-[82px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                  onlySelected
                    ? 'bg-[#1E3A5F] text-white border-[#162D4A] shadow-xs'
                    : 'bg-white text-[#334E68] border-[#D9E2EC] hover:bg-[#F8FAFC]'
                }`}
              >
                <div className="flex items-center gap-1">
                  <CheckSquare className="w-4 h-4" />
                  <span className="font-mono text-[10px]">{preselectedRoomNos.length}</span>
                </div>
                <span className="whitespace-nowrap">ที่เลือก</span>
              </button>
            )}

            {docType === 'invoice' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const next = !onlyUnpaid;
                    setOnlyUnpaid(next);
                    if (next) setExcludeProblemRooms(false);
                  }}
                  title="เฉพาะห้องที่ยังไม่ชำระ"
                  className={`flex-1 min-w-[78px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                    onlyUnpaid
                      ? 'bg-[#1E3A5F] text-white border-[#162D4A] shadow-xs'
                      : 'bg-white text-[#334E68] border-[#D9E2EC] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <Clock className="w-4 h-4" />
                  <span className="whitespace-nowrap">ยังไม่ชำระ</span>
                </button>

                <button
                  type="button"
                  onClick={() => setOnlyNoLine(!onlyNoLine)}
                  title="เฉพาะห้องที่ไม่มี LINE"
                  className={`flex-1 min-w-[78px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                    onlyNoLine
                      ? 'bg-[#1E3A5F] text-white border-[#162D4A] shadow-xs'
                      : 'bg-white text-[#334E68] border-[#D9E2EC] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <PhoneOff className="w-4 h-4" />
                  <span className="whitespace-nowrap">ไม่มี LINE</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const next = !onlyWithPriorArrears;
                    setOnlyWithPriorArrears(next);
                    if (next) setExcludeProblemRooms(false);
                  }}
                  title={`เฉพาะมีค้างรอบก่อน (${priorArrearsRoomCount} ห้อง)`}
                  className={`flex-1 min-w-[82px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                    onlyWithPriorArrears
                      ? 'bg-[#1E3A5F] text-white border-[#162D4A] shadow-xs'
                      : 'bg-white text-[#334E68] border-[#D9E2EC] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <div className="flex items-center gap-1">
                    <AlertCircle className="w-4 h-4" />
                    <span className="font-mono text-[10px]">{priorArrearsRoomCount}</span>
                  </div>
                  <span className="whitespace-nowrap">ค้างรอบก่อน</span>
                </button>
              </>
            )}

            {!onlySelected && (
              <button
                type="button"
                onClick={() => setExcludeProblemRooms(!excludeProblemRooms)}
                title="ข้ามห้องมีปัญหา"
                className={`flex-1 min-w-[78px] px-2 py-1.5 rounded-xl border font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                  excludeProblemRooms
                    ? 'bg-[#1E3A5F] text-white border-[#162D4A] shadow-xs'
                    : 'bg-white text-[#334E68] border-[#D9E2EC] hover:bg-[#F8FAFC]'
                }`}
              >
                <Filter className="w-4 h-4" />
                <span className="whitespace-nowrap">ข้ามห้องปัญหา</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => window.print()}
              title="สั่งพิมพ์ขาว-ดำ / บันทึก PDF"
              className="flex-1 min-w-[82px] px-2 py-1.5 rounded-xl bg-[#1E3A5F] hover:bg-[#162D4A] text-[#EDF2F7] border border-[#162D4A] font-bold shadow-xs flex flex-col items-center justify-center gap-1 transition cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span className="whitespace-nowrap">พิมพ์ / PDF</span>
            </button>

            {onClose && (
              <button
                type="button"
                onClick={onClose}
                title="ปิดหน้าต่าง"
                className="flex-1 min-w-[68px] px-2 py-1.5 rounded-xl border border-[#D9E2EC] bg-white hover:bg-rose-50 hover:text-rose-700 text-[#1E3A5F] font-bold flex flex-col items-center justify-center gap-1 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span className="whitespace-nowrap">ปิด</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Printable Sheet Container */}
      <div className="p-4 flex flex-col items-center print:p-0 print:block">
        <style
          dangerouslySetInnerHTML={{
            __html: `
          @media print {
            * {
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            html, body {
              background: white !important;
              color: black !important;
              margin: 0 !important;
              padding: 0 !important;
            }
            .print\\:hidden {
              display: none !important;
            }
            @page {
              size: A4 portrait;
              margin: 5mm;
            }
            .a4-page {
              width: 200mm;
              height: 286mm;
              page-break-after: always;
              break-after: page;
              page-break-inside: avoid;
              break-inside: avoid;
              display: grid;
              box-sizing: border-box;
              background: white !important;
            }
            .a4-page-4up {
              grid-template-columns: 1fr 1fr;
              grid-template-rows: 1fr 1fr;
            }
            .a4-page-2up {
              grid-template-columns: 1fr;
              grid-template-rows: 1fr 1fr;
            }
            .a4-page:last-child {
              page-break-after: auto;
              break-after: auto;
            }
          }
          @media screen {
            .a4-page {
              width: 210mm;
              min-height: 297mm;
              background: white;
              margin-bottom: 20px;
              box-shadow: 0 4px 10px -1px rgba(0, 0, 0, 0.18);
              display: grid;
              padding: 5mm;
              box-sizing: border-box;
            }
            .a4-page-4up {
              grid-template-columns: 1fr 1fr;
              grid-template-rows: 1fr 1fr;
            }
            .a4-page-2up {
              grid-template-columns: 1fr;
              grid-template-rows: 1fr 1fr;
            }
          }
        `,
          }}
        />

        {Array.from({ length: totalPages }).map((_, pageIdx) => {
          const pageBills = filteredBills.slice(
            pageIdx * billsPerPage,
            pageIdx * billsPerPage + billsPerPage
          );

          return (
            <div key={pageIdx} className={`a4-page ${is2Up ? 'a4-page-2up' : 'a4-page-4up'}`}>
              {pageBills.map((bill) => {
                const log = logMap[bill.room_no];
                const condoName = config.CONDO_NAME || 'สมบูรณ์คอนโดทาวน์';
                const bankName = config.BANK_NAME || 'ธนาคารกสิกรไทย';
                const displayBankName = formatBankNameBilingual(bankName);
                const bankAccNo = config.BANK_ACCOUNT_NO || 'xxx-x-xxxxx-x';
                const bankAccName = config.BANK_ACCOUNT_NAME || 'นิติบุคคลอาคารชุด สมบูรณ์คอนโดทาวน์';
                const isReceipt = docType === 'receipt';
                const paySummary = getLogPaymentSummary(log, bill.total_amount);
                const isPartialInvoice = !isReceipt && paySummary.status === 'partial';
                const priorUnpaid = !isReceipt ? priorUnpaidMap[bill.room_no] : undefined;
                const priorUnpaidTotal = priorUnpaid?.total || 0;
                const hasPriorSection =
                  !isReceipt &&
                  (bill.outstanding_balance > 0 || (!!priorUnpaid && priorUnpaid.items.length > 0));
                const currentPeriodSubtotal = isPartialInvoice
                  ? paySummary.remainingAmount
                  : bill.total_amount;
                const effectiveTotalForBox = isReceipt
                  ? bill.total_amount
                  : isPartialInvoice
                  ? Number((paySummary.remainingAmount + priorUnpaidTotal).toFixed(2))
                  : Number((bill.total_amount + priorUnpaidTotal).toFixed(2));
                const fmtAmt = (n: number) =>
                  n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                const docNo = isReceipt
                  ? generateBillReceiptNo(bill.room_no, bill.period, 1)
                  : bill.bill_invoice_no || bill.invoice_no;
                const displayBillRoom = bill.bill_room_no || bill.formatted_room;
                const displayOwnerName = (roomMap[bill.room_no]?.owner_name || '').trim();
                const customLineItems = getPrintableCustomItems(
                  bill.special_items_note,
                  bill.special_items
                );
                const paidMethodLabel =
                  log?.paid_type === 'cash' || log?.paid_type === 'เงินสด'
                    ? 'เงินสด (Cash)'
                    : log?.paid_type === 'หักจากเงินฝากล่วงหน้า'
                    ? 'หักจากเงินฝากล่วงหน้า (Prepaid Deposit)'
                    : 'โอนเงินเข้าบัญชีธนาคาร (Bank Transfer)';
                const paidDateStr = log?.paid_timestamp
                  ? new Date(log.paid_timestamp).toLocaleDateString('th-TH', {
                      timeZone: 'Asia/Bangkok',
                    })
                  : new Date().toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' });
                const showLineQr = config.SHOW_PRINT_LINE_QR !== 'false';
                const lineQrUrl = config.LINE_QR_IMAGE_URL || '';
                const bankQrUrl = config.BANK_QR_IMAGE_URL || '';
                const bankQrNote = config.BANK_QR_NOTE || 'สแกนจ่ายค่าห้อง';
                const dueDayNum = Number(config.BILL_DUE_DAY) || 10;
                const rawLineQrNote = (config.LINE_QR_NOTE || '').trim() || DEFAULT_LINE_QR_NOTE;
                const renderedLineQrNoteLines = splitNoteLines(
                  renderDynamicInvoiceNote(rawLineQrNote, dueDayNum, bill.due_date)
                );
                const rawInvoiceFooterNote =
                  (config.INVOICE_FOOTER_NOTE || '').trim() || DEFAULT_INVOICE_FOOTER_NOTE;
                const renderedInvoiceFooterLines = splitNoteLines(
                  renderDynamicInvoiceNote(rawInvoiceFooterNote, dueDayNum, bill.due_date)
                );
                const hasBankQr = !!bankQrUrl;
                const hasLineQr = showLineQr && !!lineQrUrl;
                const receiptFooterText =
                  config.RECEIPT_FOOTER_TEXT || 'ออกแบบใบเสร็จรับเงิน ออกโดย วชิรดา';

                return (
                  <div
                    key={bill.room_no}
                    className={`${
                      is2Up ? 'px-5 py-4' : 'p-2.5'
                    } border border-dashed border-black flex flex-col justify-between text-black box-border bg-white print:h-[143mm] print:overflow-hidden`}
                    style={{ minHeight: '140mm' }}
                  >
                    {/* TOP CONTENT */}
                    <div>
                      {/* Header */}
                      <div
                        className={`flex justify-between items-start border-b-2 border-black ${
                          is2Up ? 'pb-1.5 mb-2' : 'pb-1 mb-1'
                        }`}
                      >
                        <div>
                          <div
                            className={`font-extrabold text-black leading-tight ${
                              is2Up ? 'text-[19px]' : 'text-[13.5px]'
                            }`}
                          >
                            {condoName}
                          </div>
                          <div
                            className={`font-bold text-neutral-800 ${
                              is2Up ? 'text-[12px]' : 'text-[9.5px]'
                            }`}
                          >
                            {isReceipt
                              ? is2Up
                                ? 'ใบเสร็จรับเงิน / OFFICIAL RECEIPT'
                                : 'ใบเสร็จรับเงิน / RECEIPT'
                              : is2Up
                              ? 'ใบแจ้งหนี้ประจำเดือน / MONTHLY INVOICE'
                              : 'ใบแจ้งหนี้ / INVOICE'}
                          </div>
                        </div>
                        <div className="text-right">
                          <div
                            className={`font-extrabold text-black border border-black rounded bg-neutral-100 inline-block leading-tight ${
                              is2Up ? 'text-[17px] px-2.5 py-0.5' : 'text-[13px] px-1.5 py-0.5'
                            }`}
                          >
                            {is2Up ? `ห้อง / Room ${displayBillRoom}` : `ห้อง ${displayBillRoom}`}
                          </div>
                          <div
                            className={`text-neutral-700 mt-0.5 font-mono ${
                              is2Up ? 'text-[11px]' : 'text-[8.5px]'
                            }`}
                          >
                            {is2Up ? `เลขที่ / No: ${docNo}` : docNo}
                          </div>
                          {displayOwnerName && (
                            <div
                              className={`text-neutral-900 mt-0.5 font-bold truncate ml-auto ${
                                is2Up ? 'text-[11.5px] max-w-[240px]' : 'text-[9px] max-w-[165px]'
                              }`}
                            >
                              {displayOwnerName}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Unified Period + Due Date + Meter Info Strip */}
                      {is2Up ? (
                        <div className="flex justify-between items-center border-[1.5px] border-black bg-neutral-100 rounded px-2.5 py-1.5 mb-2 text-[12.5px] text-black">
                          <div>
                            <b>รอบบิล:</b> {bill.period} &nbsp;|&nbsp;{' '}
                            {isReceipt ? (
                              <>
                                <b>วันที่ชำระ / Paid:</b> <u className="font-bold">{paidDateStr}</u>
                              </>
                            ) : (
                              <>
                                <b>ครบกำหนด / Due:</b> <u className="font-bold">{bill.due_date}</u>
                              </>
                            )}
                          </div>
                          <div>
                            <b>มิเตอร์:</b>{' '}
                            <span className="font-mono font-bold">
                              {bill.prev_meter} ➔ {bill.curr_meter}
                            </span>{' '}
                            &nbsp;|&nbsp; <b>ใช้:</b> {bill.units_used} หน่วย
                          </div>
                        </div>
                      ) : (
                        <div className="border border-black bg-neutral-100 rounded px-1.5 py-0.5 mb-1 text-[10.5px] leading-[1.35] text-black">
                          <div className="flex justify-between">
                            <span>
                              <b>รอบ:</b> {bill.period}
                            </span>
                            <span>
                              {isReceipt ? (
                                <>
                                  <b>ชำระวันที่:</b> <u className="font-bold">{paidDateStr}</u>
                                </>
                              ) : (
                                <>
                                  <b>ครบกำหนด / Due:</b> <u className="font-bold">{bill.due_date}</u>
                                </>
                              )}
                            </span>
                          </div>
                          <div className="flex justify-between border-t border-dotted border-neutral-500 mt-0.5 pt-0.5">
                            <span>
                              <b>มิเตอร์:</b>{' '}
                              <span className="font-mono font-bold">
                                {bill.prev_meter}➔{bill.curr_meter}
                              </span>
                            </span>
                            <span>
                              <b>ใช้น้ำ:</b> {bill.units_used} หน่วย
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Calculation Breakdown Table */}
                      <table
                        className={`w-full border-collapse mb-1 text-black ${
                          is2Up ? 'text-[13px]' : 'text-[11px] leading-[1.28]'
                        }`}
                      >
                        <tbody>
                          {!isReceipt && (
                            <tr className="bg-neutral-100 border-y border-black">
                              <td
                                colSpan={2}
                                className={`font-bold ${
                                  is2Up ? 'py-1 px-1.5 text-[11.5px]' : 'py-0.5 px-1 text-[9.5px]'
                                }`}
                              >
                                {is2Up
                                  ? `รายการรอบปัจจุบัน (${bill.period}) / Current Period`
                                  : `รอบปัจจุบัน (${bill.period}) / Current Period`}
                              </td>
                            </tr>
                          )}
                          <tr className="border-b border-neutral-300">
                            <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                              {is2Up
                                ? `1. ค่าน้ำประปา / Water Supply (${bill.units_used} หน่วย × ${bill.water_rate} ฿)`
                                : `1. ค่าน้ำ / Water (${bill.units_used}×${bill.water_rate})`}
                            </td>
                            <td
                              className={`text-right font-mono font-semibold whitespace-nowrap ${
                                is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                              }`}
                            >
                              {fmtAmt(bill.water_amount)}
                            </td>
                          </tr>
                          <tr className="border-b border-neutral-300">
                            <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                              {is2Up
                                ? `2. ค่าบำบัดน้ำเสีย / Wastewater (${bill.units_used} หน่วย × ${bill.wastewater_rate} ฿)`
                                : `2. บำบัดน้ำเสีย / Waste (${bill.units_used}×${bill.wastewater_rate})`}
                            </td>
                            <td
                              className={`text-right font-mono font-semibold whitespace-nowrap ${
                                is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                              }`}
                            >
                              {fmtAmt(bill.wastewater_amount)}
                            </td>
                          </tr>
                          <tr className="border-b border-neutral-300">
                            <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                              {is2Up
                                ? '3. ค่าส่วนกลางประจำเดือน / Common Area Fee'
                                : '3. ค่าส่วนกลาง / Common Fee'}
                            </td>
                            <td
                              className={`text-right font-mono font-semibold whitespace-nowrap ${
                                is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                              }`}
                            >
                              {fmtAmt(bill.common_fee)}
                            </td>
                          </tr>
                          {customLineItems.map((cItem, cIdx) => (
                            <tr key={cIdx} className="border-b border-neutral-300 font-semibold">
                              <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                                {cIdx + 4}. {cItem.label}
                              </td>
                              <td
                                className={`text-right font-mono whitespace-nowrap ${
                                  is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                                }`}
                              >
                                {cItem.amount > 0
                                  ? `+${fmtAmt(cItem.amount)}`
                                  : fmtAmt(cItem.amount)}
                              </td>
                            </tr>
                          ))}
                          {(bill.late_fee || 0) > 0 && (
                            <tr className="border-b border-neutral-300 font-semibold">
                              <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                                {is2Up
                                  ? 'เบี้ยปรับชำระล่าช้า / Late Payment Fee'
                                  : 'ค่าปรับล่าช้า / Late Fee'}
                              </td>
                              <td
                                className={`text-right font-mono whitespace-nowrap ${
                                  is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                                }`}
                              >
                                +{fmtAmt(bill.late_fee)}
                              </td>
                            </tr>
                          )}
                          {bill.contribution_deducted > 0 && (
                            <tr className="border-b border-neutral-300 font-semibold">
                              <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                                ★ หักเงินระดมทุน / Fundraising Credit
                              </td>
                              <td
                                className={`text-right font-mono whitespace-nowrap ${
                                  is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                                }`}
                              >
                                -{fmtAmt(bill.contribution_deducted)}
                              </td>
                            </tr>
                          )}
                          {bill.common_fee_prepaid_deducted > 0 && (
                            <tr className="border-b border-neutral-300 font-semibold">
                              <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                                ★ หักค่าส่วนกลางล่วงหน้า / Common Fee Prepaid
                              </td>
                              <td
                                className={`text-right font-mono whitespace-nowrap ${
                                  is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                                }`}
                              >
                                -{fmtAmt(bill.common_fee_prepaid_deducted)}
                              </td>
                            </tr>
                          )}
                          {bill.owner_advance_deducted > 0 && (
                            <tr className="border-b border-neutral-300 font-semibold">
                              <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                                ★ หักเงินสำรองจ่าย / Owner Advance Credit
                              </td>
                              <td
                                className={`text-right font-mono whitespace-nowrap ${
                                  is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                                }`}
                              >
                                -{fmtAmt(bill.owner_advance_deducted)}
                              </td>
                            </tr>
                          )}
                          {bill.prepaid_deducted > 0 && (
                            <tr className="border-b border-neutral-300 font-semibold">
                              <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                                ★ หักเงินฝากจ่ายบิล / Bill Deposit
                              </td>
                              <td
                                className={`text-right font-mono whitespace-nowrap ${
                                  is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                                }`}
                              >
                                -{fmtAmt(bill.prepaid_deducted)}
                              </td>
                            </tr>
                          )}
                          {bill.debt_installment_due > 0 && (
                            <>
                              <tr className="border-b border-black font-bold bg-neutral-100">
                                <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                                  รวมยอดบิลปกติ / Regular Bill Subtotal
                                </td>
                                <td
                                  className={`text-right font-mono whitespace-nowrap ${
                                    is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                                  }`}
                                >
                                  {fmtAmt(bill.regular_bill_amount)}
                                </td>
                              </tr>
                              <tr className="bg-neutral-100 border-b border-black">
                                <td
                                  colSpan={2}
                                  className={`font-bold ${
                                    is2Up ? 'py-1 px-1.5 text-[11.5px]' : 'py-0.5 px-1 text-[9.5px]'
                                  }`}
                                >
                                  ผ่อนชำระยอดค้าง / Debt Installment
                                </td>
                              </tr>
                              <tr className="border-b border-neutral-300 font-semibold">
                                <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                                  • ชำระหักยอดค้าง / Debt Deduction
                                </td>
                                <td
                                  className={`text-right font-mono whitespace-nowrap ${
                                    is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                                  }`}
                                >
                                  +{fmtAmt(bill.debt_installment_due)}
                                </td>
                              </tr>
                            </>
                          )}
                          {isPartialInvoice && (
                            <tr className="border-b border-neutral-300 font-semibold">
                              <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                                ชำระแล้วบางส่วน / Partial Paid
                              </td>
                              <td
                                className={`text-right font-mono whitespace-nowrap ${
                                  is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                                }`}
                              >
                                -{fmtAmt(paySummary.paidAmount)}
                              </td>
                            </tr>
                          )}
                          {hasPriorSection && (
                            <>
                              <tr className="border-b border-black font-bold">
                                <td className={is2Up ? 'py-1 pl-4 pr-1.5' : 'py-0.5 pl-2 pr-0.5'}>
                                  {is2Up
                                    ? 'รวมค่าใช้จ่ายรอบปัจจุบัน / Current Period Subtotal'
                                    : 'รวมรอบปัจจุบัน / Subtotal'}
                                </td>
                                <td
                                  className={`text-right font-mono whitespace-nowrap ${
                                    is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                                  }`}
                                >
                                  {fmtAmt(currentPeriodSubtotal)}
                                </td>
                              </tr>
                              <tr className="bg-neutral-100 border-b border-black">
                                <td
                                  colSpan={2}
                                  className={`font-bold ${
                                    is2Up ? 'py-1 px-1.5 text-[11.5px]' : 'py-0.5 px-1 text-[9.5px]'
                                  }`}
                                >
                                  {is2Up
                                    ? 'ยอดค้างชำระและค่าปรับจากรอบก่อน / Previous Arrears & Late Fees'
                                    : 'ค้างชำระและค่าปรับ / Previous Arrears'}
                                </td>
                              </tr>
                              {bill.outstanding_balance > 0 && (
                                <tr className="border-b border-neutral-300 font-semibold">
                                  <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                                    {is2Up ? 'ยอดค้างชำระยกมา / Outstanding Balance' : 'ค้างยกมา / Arrears'}
                                  </td>
                                  <td
                                    className={`text-right font-mono whitespace-nowrap ${
                                      is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                                    }`}
                                  >
                                    +{fmtAmt(bill.outstanding_balance)}
                                  </td>
                                </tr>
                              )}
                              {priorUnpaid?.items.map((pu) => (
                                <React.Fragment key={pu.period}>
                                  {pu.principalRemaining > 0 && (
                                    <tr className="border-b border-neutral-300 font-semibold">
                                      <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                                        {is2Up
                                          ? `ค้างชำระรอบ ${pu.period}${
                                              pu.paidAmount > 0
                                                ? ` (ชำระแล้ว ${pu.paidAmount.toLocaleString()} บ.)`
                                                : ''
                                            } / Unpaid Balance`
                                          : `ค้าง ${pu.period}${
                                              pu.paidAmount > 0
                                                ? ` (จ่ายแล้ว ${pu.paidAmount.toLocaleString()})`
                                                : ''
                                            } / Arrears`}
                                      </td>
                                      <td
                                        className={`text-right font-mono whitespace-nowrap ${
                                          is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                                        }`}
                                      >
                                        +{fmtAmt(pu.principalRemaining)}
                                      </td>
                                    </tr>
                                  )}
                                  {pu.lateFeeRemaining > 0 && (
                                    <tr className="border-b border-neutral-300 font-semibold">
                                      <td className={is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'}>
                                        {!pu.isManualLocked && pu.daysLate > 0
                                          ? is2Up
                                            ? `ค่าปรับล่าช้ารอบ ${pu.period} (${pu.daysLate} วัน × ${pu.dailyRate} บ.${
                                                pu.rolloverInterestFee > 0 ? ' + 2%' : ''
                                              }) / Late Fee`
                                            : `ปรับ ${pu.period} (${pu.daysLate} วัน×${pu.dailyRate}${
                                                pu.rolloverInterestFee > 0 ? '+2%' : ''
                                              }) / Late`
                                          : is2Up
                                          ? `ค่าปรับล่าช้ารอบ ${pu.period} (ตามอัตราที่นิติฯ กำหนด) / Late Fee`
                                          : `ปรับ ${pu.period} / Late Fee`}
                                      </td>
                                      <td
                                        className={`text-right font-mono whitespace-nowrap ${
                                          is2Up ? 'py-1 px-1.5' : 'py-0.5 px-0.5'
                                        }`}
                                      >
                                        +{fmtAmt(pu.lateFeeRemaining)}
                                      </td>
                                    </tr>
                                  )}
                                </React.Fragment>
                              ))}
                            </>
                          )}
                        </tbody>
                      </table>
                    </div>

                    {/* BOTTOM 3 ZONES */}
                    <div>
                      {/* Zone 1: Total Box */}
                      <div
                        className={`border-2 border-black bg-neutral-100 text-black rounded flex justify-between items-center ${
                          is2Up ? 'px-3 py-2 mb-2' : 'px-2 py-1 mb-1'
                        }`}
                      >
                        <div>
                          <div
                            className={`font-extrabold text-black leading-tight ${
                              is2Up ? 'text-[14px]' : 'text-[11px]'
                            }`}
                          >
                            {isReceipt
                              ? 'ยอดรับชำระสุทธิ'
                              : isPartialInvoice
                              ? 'ยอดคงเหลือที่ต้องชำระ'
                              : is2Up
                              ? 'ยอดรวมที่ต้องชำระทั้งสิ้น'
                              : 'ยอดรวมที่ต้องชำระ'}
                          </div>
                          <div
                            className={`font-bold text-neutral-700 leading-tight ${
                              is2Up ? 'text-[10px]' : 'text-[8px]'
                            }`}
                          >
                            {isReceipt
                              ? 'TOTAL RECEIVED'
                              : isPartialInvoice
                              ? 'REMAINING DUE'
                              : is2Up
                              ? 'TOTAL AMOUNT DUE'
                              : 'TOTAL DUE'}
                          </div>
                        </div>
                        <div className="text-right">
                          <span
                            className={`font-black text-black font-mono leading-none ${
                              is2Up ? 'text-[24px]' : 'text-[18px]'
                            }`}
                          >
                            {effectiveTotalForBox.toLocaleString('th-TH', {
                              minimumFractionDigits: 2,
                            })}
                          </span>
                          <span
                            className={`font-bold text-black ml-1 ${
                              is2Up ? 'text-[12px]' : 'text-[9.5px]'
                            }`}
                          >
                            {is2Up ? 'บาท / THB' : 'บ.'}
                          </span>
                        </div>
                      </div>

                      {bill.debt_installment_due > 0 && (
                        <div
                          className={`border border-black bg-neutral-50 text-black rounded mb-1 leading-snug ${
                            is2Up ? 'px-2.5 py-1.5 text-[10.5px]' : 'px-1.5 py-0.5 text-[8px]'
                          }`}
                        >
                          <div className="font-bold">สรุปยอดค้าง / Debt Balance Summary</div>
                          <div className="font-mono">
                            ยกมา / Prev: {fmtAmt(bill.debt_balance_before)} | หัก / Deducted: -{fmtAmt(
                              isReceipt && log?.debt_installment_paid !== undefined && log?.debt_installment_paid !== null
                                ? Number(log.debt_installment_paid)
                                : bill.debt_installment_due
                            )} | คงเหลือ / Bal: {fmtAmt(bill.debt_balance_after)} บ.
                          </div>
                        </div>
                      )}

                      {/* Zone 2: Receipt Box OR Bank Full-Width Top + QR + Concise Proof Note */}
                      {isReceipt ? (
                        <div
                          className={`bg-white border border-black rounded text-black flex justify-between items-center ${
                            is2Up ? 'p-3 text-[12px]' : 'p-2 text-[10px]'
                          }`}
                        >
                          <div className="space-y-0.5">
                            <div className="font-bold text-black">
                              ✓ ได้รับชำระเงินเรียบร้อยแล้ว / Paid Successfully{' '}
                              {log?.is_late_payment ? '(ชำระล่าช้า / Late)' : '(ตรงตามกำหนด / On Time)'}
                            </div>
                            <div className="text-black">
                              รับชำระโดย / Paid by: <b className="underline">{paidMethodLabel}</b>
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-neutral-700">ผู้รับเงิน / Authorized Signature</div>
                            <div className="font-bold text-black mt-1">________________</div>
                          </div>
                        </div>
                      ) : (
                        <div
                          className={`bg-white border border-black rounded text-black ${
                            is2Up ? 'px-3 py-2 mb-1.5' : 'px-1.5 py-1 mb-1'
                          }`}
                        >
                          {/* Full-Width Bank Info Top Strip (No truncation!) */}
                          <div
                            className={`border-b border-black ${
                              is2Up
                                ? 'pb-1.5 mb-1.5 flex flex-wrap justify-between items-baseline gap-2 text-[13.5px]'
                                : 'pb-1 mb-1 space-y-0.5'
                            }`}
                          >
                            {is2Up ? (
                              <>
                                <div>
                                  <span className="font-bold">โอนเงิน: {displayBankName}</span>
                                  <span className="font-mono font-black text-[17px] tracking-wide ml-1.5">
                                    {bankAccNo}
                                  </span>
                                </div>
                                <div className="font-bold text-[12.5px]">
                                  ชื่อบัญชี: {bankAccName}
                                  {bill.contribution_after > 0 && (
                                    <span className="font-semibold text-[11.5px] ml-1">
                                      (เงินระดมทุน {bill.contribution_after.toLocaleString()} ฿)
                                    </span>
                                  )}
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="text-[11px] font-bold leading-tight">
                                  โอน: {displayBankName}
                                </div>
                                <div className="font-mono font-black text-[14px] tracking-wide leading-tight">
                                  {bankAccNo}
                                </div>
                                <div className="flex flex-wrap justify-between items-baseline gap-x-1.5 text-[10.5px] font-bold leading-tight">
                                  <span className="break-words">{bankAccName}</span>
                                  {bill.contribution_after > 0 && (
                                    <span className="whitespace-nowrap text-[10px]">
                                      เงินระดมทุน {bill.contribution_after.toLocaleString()}฿
                                    </span>
                                  )}
                                </div>
                              </>
                            )}
                          </div>

                          {/* QR + Concise Proof Submission Note */}
                          <div className={`flex items-center ${is2Up ? 'gap-3' : 'gap-1.5'}`}>
                            {hasBankQr && (
                              <div className="flex flex-col items-center shrink-0">
                                <img
                                  src={bankQrUrl}
                                  alt="Bank Transfer QR"
                                  className={`${
                                    is2Up ? 'w-20 h-20' : 'w-[54px] h-[54px]'
                                  } border border-black rounded bg-white p-0.5 object-contain`}
                                />
                                <span
                                  className={`font-bold mt-0.5 text-center leading-tight ${
                                    is2Up ? 'text-[9px] max-w-[82px]' : 'text-[7px] max-w-[56px] truncate'
                                  }`}
                                >
                                  {bankQrNote || 'QR โอนเงิน'}
                                </span>
                              </div>
                            )}

                            {hasLineQr && (
                              <div className="flex flex-col items-center shrink-0">
                                <img
                                  src={lineQrUrl}
                                  alt="LINE OA QR"
                                  className={`${
                                    is2Up
                                      ? 'w-20 h-20'
                                      : hasBankQr
                                      ? 'w-[54px] h-[54px]'
                                      : 'w-[58px] h-[58px]'
                                  } border border-black rounded bg-white p-0.5 object-contain`}
                                />
                                <span
                                  className={`font-extrabold mt-0.5 text-center leading-tight ${
                                    is2Up ? 'text-[9px]' : 'text-[7.5px]'
                                  }`}
                                >
                                  LINE OA
                                </span>
                              </div>
                            )}

                            <div
                              className={`flex-1 min-w-0 break-words space-y-0.5 ${
                                is2Up ? 'text-[11.5px] leading-[1.4]' : 'text-[8.8px] leading-[1.3]'
                              }`}
                            >
                              {renderedLineQrNoteLines.map((line, idx) => (
                                <div
                                  key={idx}
                                  className={
                                    idx === 0
                                      ? 'font-bold text-black'
                                      : is2Up
                                      ? 'text-[10.5px] font-normal text-neutral-800'
                                      : 'text-[7.9px] font-normal text-neutral-800'
                                  }
                                >
                                  {idx === 0 ? `📌 ${line}` : line}
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Zone 3: Footer Policy */}
                      {isReceipt ? (
                        <div
                          className={`mt-1 text-black text-center border-t border-neutral-400 pt-0.5 ${
                            is2Up ? 'text-[11px]' : 'text-[9px]'
                          }`}
                        >
                          <div>{receiptFooterText}</div>
                        </div>
                      ) : (
                        <div
                          className={`border-t border-black pt-0.5 text-center break-words space-y-0.5 ${
                            is2Up ? 'text-[11px] leading-[1.35]' : 'text-[8.8px] leading-[1.25]'
                          }`}
                        >
                          {renderedInvoiceFooterLines.map((line, idx) => (
                            <div
                              key={idx}
                              className={
                                idx === 0
                                  ? 'font-bold text-black'
                                  : is2Up
                                  ? 'text-[10px] font-normal text-neutral-800'
                                  : 'text-[7.9px] font-normal text-neutral-800'
                              }
                            >
                              {line}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
};
