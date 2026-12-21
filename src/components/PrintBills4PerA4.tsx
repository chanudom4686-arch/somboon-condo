'use client';

// Printable 4-Bills-Per-A4 Component (Invoices & Receipts)
// Version 1.12 - Clean 3-Zone Invoice Bottom Layout, Dynamic {due_day}/{due_day_en} Footer Note, Full Bank Account Name & Tight 4-per-A4 Fit

import React, { useState, useMemo } from 'react';
import { BillCalculationResult, CondoConfig, Room, MeterLog } from '@/types/condo';
import { generateReceiptNo, getLogPaymentSummary, PriorUnpaidSummary } from '@/utils/billing';

export const DEFAULT_LINE_QR_NOTE =
  'หมายเหตุ: เมื่อชำระเงินแล้ว (ทั้งโอนเงินและเงินสด) กรุณาส่งหลักฐานการชำระมาที่แชท LINE ด้านข้างนี้ทุกครั้ง หากไม่ส่งหลักฐาน ระบบจะถือว่ายังไม่ชำระและบันทึกเป็นยอดค้างชำระค่ะ\n' +
  'Note: After paying (bank transfer or cash), please send your payment proof to the LINE chat on the side. Without proof, your payment will be recorded as unpaid/overdue.';

export const DEFAULT_INVOICE_FOOTER_NOTE =
  '⚠️ หมายเหตุ: หากชำระหลังวันที่ {due_day} ของเดือน มีค่าปรับล่าช้า วันละ 50 บาท และกรณีมีเจ้าหน้าที่ติดตามยอดค้างชำระ มีค่าดำเนินการเพิ่ม 100 บาท/ห้อง นะคะ\n' +
  '⚠️ Note: Payments made after the {due_day_en} incur a late fee of 50 THB/day. If staff follow-up is required, an additional 100 THB/room fee will apply.';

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
  qrMap,
  docType: initialDocType = 'invoice',
  preselectedRoomNos = [],
  onClose,
}) => {
  const [docType, setDocType] = useState<'invoice' | 'receipt'>(initialDocType);
  const [excludeProblemRooms, setExcludeProblemRooms] = useState<boolean>(
    preselectedRoomNos.length === 0
  );
  const [onlySelected, setOnlySelected] = useState<boolean>(preselectedRoomNos.length > 0);
  const [onlyUnpaid, setOnlyUnpaid] = useState<boolean>(false);
  const [onlyNoLine, setOnlyNoLine] = useState<boolean>(false);
  const [onlyWithPriorArrears, setOnlyWithPriorArrears] = useState<boolean>(false);
  const [roomSearch, setRoomSearch] = useState<string>('');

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

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-sm overflow-y-auto print:static print:inset-auto print:z-auto print:bg-white print:overflow-visible print:backdrop-blur-none">
      {/* Top Bar for Screen Preview */}
      <div className="sticky top-0 z-50 bg-white border-b px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm print:hidden">
        <div>
          <h2 className="font-bold text-slate-800 text-base sm:text-lg">
            {docType === 'receipt'
              ? '🧾 พิมพ์ใบเสร็จรับเงินขาว-ดำ (RECEIPT)'
              : '🖨️ พิมพ์ใบแจ้งหนี้ขาว-ดำ (INVOICE)'}{' '}
            (แสดง {filteredBills.length} ห้อง / {Math.max(1, Math.ceil(filteredBills.length / 4))} แผ่น A4)
          </h2>
          <p className="text-xs text-slate-500">
            โหมดพิมพ์ขาว-ดำคมชัด (Black & White) จัดหน้า 4 ใบต่อ 1 แผ่น A4 พร้อมเส้นประสำหรับตัดแจก
          </p>
        </div>

        {/* Print Filter Controls */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={docType}
            onChange={(e) => setDocType(e.target.value as 'invoice' | 'receipt')}
            className="border-2 border-slate-800 rounded-lg px-2.5 py-1.5 bg-slate-100 font-bold text-slate-900"
          >
            <option value="invoice">📄 ใบแจ้งหนี้ (INVOICE - ขาวดำ)</option>
            <option value="receipt">🧾 ใบเสร็จรับเงิน (RECEIPT - ขาวดำ)</option>
          </select>

          {preselectedRoomNos.length > 0 && (
            <label className="flex items-center gap-1.5 bg-slate-200 text-slate-900 px-3 py-1.5 rounded-lg cursor-pointer font-bold">
              <input
                type="checkbox"
                checked={onlySelected}
                onChange={(e) => setOnlySelected(e.target.checked)}
                className="rounded text-slate-900"
              />
              <span>เฉพาะห้องที่เลือก ({preselectedRoomNos.length} ห้อง)</span>
            </label>
          )}

          {docType === 'invoice' && (
            <>
              <label className="flex items-center gap-1.5 bg-amber-50 border border-amber-300 text-amber-900 px-3 py-1.5 rounded-lg cursor-pointer font-bold">
                <input
                  type="checkbox"
                  checked={onlyUnpaid}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setOnlyUnpaid(checked);
                    if (checked) setExcludeProblemRooms(false);
                  }}
                  className="rounded text-amber-700"
                />
                <span>⏳ เฉพาะยังไม่ชำระ</span>
              </label>
              <label className="flex items-center gap-1.5 bg-rose-50 border border-rose-300 text-rose-900 px-3 py-1.5 rounded-lg cursor-pointer font-bold">
                <input
                  type="checkbox"
                  checked={onlyNoLine}
                  onChange={(e) => setOnlyNoLine(e.target.checked)}
                  className="rounded text-rose-700"
                />
                <span>📵 เฉพาะไม่มี LINE</span>
              </label>
              <label className="flex items-center gap-1.5 bg-red-50 border border-red-300 text-red-900 px-3 py-1.5 rounded-lg cursor-pointer font-bold">
                <input
                  type="checkbox"
                  checked={onlyWithPriorArrears}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setOnlyWithPriorArrears(checked);
                    if (checked) setExcludeProblemRooms(false);
                  }}
                  className="rounded text-red-700"
                />
                <span>🔴 เฉพาะมีค้างรอบก่อน ({priorArrearsRoomCount})</span>
              </label>
            </>
          )}

          {!onlySelected && (
            <>
              <label className="flex items-center gap-1.5 bg-slate-100 px-3 py-1.5 rounded-lg cursor-pointer font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={excludeProblemRooms}
                  onChange={(e) => setExcludeProblemRooms(e.target.checked)}
                  className="rounded text-slate-900"
                />
                <span>ข้ามห้องมีปัญหา</span>
              </label>

              <input
                type="text"
                value={roomSearch}
                onChange={(e) => setRoomSearch(e.target.value)}
                placeholder="🔍 ค้นหาเลขห้อง..."
                className="border rounded-lg px-2.5 py-1.5 w-36 bg-white"
              />
            </>
          )}

          <button
            onClick={() => window.print()}
            className="px-4 py-2 bg-slate-900 hover:bg-black text-white font-bold rounded-lg shadow flex items-center gap-1.5 text-xs sm:text-sm"
          >
            <span>🖨️ สั่งพิมพ์ขาว-ดำ / บันทึก PDF</span>
          </button>

          {onClose && (
            <button
              onClick={onClose}
              className="px-3 py-2 border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg text-xs sm:text-sm font-medium"
            >
              ปิดหน้าต่าง
            </button>
          )}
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
              grid-template-columns: 1fr 1fr;
              grid-template-rows: 1fr 1fr;
              box-sizing: border-box;
              background: white !important;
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
              box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.15);
              display: grid;
              grid-template-columns: 1fr 1fr;
              grid-template-rows: 1fr 1fr;
              padding: 5mm;
              box-sizing: border-box;
            }
          }
        `,
          }}
        />

        {Array.from({ length: Math.max(1, Math.ceil(filteredBills.length / 4)) }).map((_, pageIdx) => {
          const pageBills = filteredBills.slice(pageIdx * 4, pageIdx * 4 + 4);

          return (
            <div key={pageIdx} className="a4-page">
              {pageBills.map((bill) => {
                const qrUrl = qrMap[bill.room_no] || '';
                const log = logMap[bill.room_no];
                const condoName = config.CONDO_NAME || 'สมบูรณ์คอนโดทาวน์ (674)';
                const bankName = config.BANK_NAME || 'กสิกรไทย';
                const bankAccNo = config.BANK_ACCOUNT_NO || 'xxx-x-xxxxx-x';
                const bankAccName = config.BANK_ACCOUNT_NAME || 'นิติบุคคลอาคารชุด สมบูรณ์คอนโดทาวน์';
                const isReceipt = docType === 'receipt';
                const paySummary = getLogPaymentSummary(log, bill.total_amount);
                const isPartialInvoice = !isReceipt && paySummary.status === 'partial';
                const priorUnpaid = !isReceipt ? priorUnpaidMap[bill.room_no] : undefined;
                const priorUnpaidTotal = priorUnpaid?.total || 0;
                const hasPriorSection = !isReceipt && (bill.outstanding_balance > 0 || (!!priorUnpaid && priorUnpaid.items.length > 0));
                const currentPeriodSubtotal = isPartialInvoice ? paySummary.remainingAmount : bill.total_amount;
                const effectiveTotalForBox = isReceipt
                  ? bill.total_amount
                  : isPartialInvoice
                  ? Number((paySummary.remainingAmount + priorUnpaidTotal).toFixed(2))
                  : Number((bill.total_amount + priorUnpaidTotal).toFixed(2));
                const fmtAmt = (n: number) =>
                  n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                const docNo = isReceipt ? generateReceiptNo(bill.invoice_no, 1) : bill.invoice_no;
                const customLineItems = getPrintableCustomItems(bill.special_items_note, bill.special_items);
                const paidMethodLabel =
                  log?.paid_type === 'cash' || log?.paid_type === 'เงินสด'
                    ? 'เงินสด (Cash)'
                    : 'โอนเงินเข้าบัญชีธนาคาร (Bank Transfer)';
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
                const receiptFooterText = config.RECEIPT_FOOTER_TEXT || 'ออกแบบใบเสร็จรับเงิน ออกโดย วชิรดา';

                return (
                  <div
                    key={bill.room_no}
                    className="p-2.5 border border-dashed border-black flex flex-col justify-between text-black text-xs box-border bg-white print:h-[143mm] print:overflow-hidden"
                    style={{ minHeight: '140mm' }}
                  >
                    {/* Header (100% Black & White) */}
                    <div>
                      <div className="flex justify-between items-start border-b-2 border-black pb-1 mb-1">
                        <div>
                          <div className="font-bold text-sm text-black leading-tight">{condoName}</div>
                          <div className="text-[10px] font-bold text-black">
                            {isReceipt ? 'ใบเสร็จรับเงิน / RECEIPT' : 'ใบแจ้งหนี้ประจำเดือน / INVOICE'}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-extrabold text-black text-sm border border-black px-2 py-0.5 rounded bg-neutral-100 inline-block leading-tight">
                            ห้อง / Room {bill.formatted_room}
                          </div>
                          <div className="text-[9.5px] text-neutral-800 mt-0.5 font-mono">เลขที่ / No: {docNo}</div>
                        </div>
                      </div>

                      {/* Period & Due Date */}
                      <div className="flex justify-between border border-black bg-neutral-100 px-2 py-0.5 rounded mb-1 text-[10.5px] text-black">
                        <div>
                          <span>รอบบิล / Period: </span>
                          <span className="font-bold">{bill.period}</span>
                        </div>
                        <div>
                          {isReceipt ? (
                            <>
                              <span>วันที่ชำระ / Paid Date: </span>
                              <span className="font-bold underline">
                                {log?.paid_timestamp
                                  ? new Date(log.paid_timestamp).toLocaleDateString('th-TH', {
                                      timeZone: 'Asia/Bangkok',
                                    })
                                  : new Date().toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' })}
                              </span>
                            </>
                          ) : (
                            <>
                              <span>ครบกำหนด / Due Date: </span>
                              <span className="font-bold underline">{bill.due_date}</span>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Meter Info Box */}
                      <div className="border border-black rounded px-2 py-0.5 mb-1 bg-white text-[10.5px] text-black">
                        <div className="flex justify-between items-center">
                          <span>
                            เลขมิเตอร์น้ำ / Meter: <b>{bill.prev_meter} ➔ {bill.curr_meter}</b>
                          </span>
                          <span className="font-bold">ใช้น้ำ / Used: {bill.units_used} หน่วย (Units)</span>
                        </div>
                      </div>

                      {/* Calculation Breakdown Table (Pure Black & White) */}
                      <table className={`w-full mb-1.5 text-black ${hasPriorSection ? 'text-[10.5px]' : 'text-[11px]'}`}>
                        <tbody>
                          {!isReceipt && (
                            <tr className="bg-neutral-100 border-y border-black">
                              <td colSpan={2} className="py-0.5 px-1 font-bold text-[10px]">
                                รายการรอบปัจจุบัน ({bill.period}) / Current Period
                              </td>
                            </tr>
                          )}
                          <tr className="border-b border-neutral-300">
                            <td className="py-0.5">
                              1. ค่าน้ำประปา / Water Supply ({bill.units_used} หน่วย × {bill.water_rate} ฿)
                            </td>
                            <td className="text-right font-mono font-medium whitespace-nowrap">
                              {fmtAmt(bill.water_amount)}
                            </td>
                          </tr>
                          <tr className="border-b border-neutral-300">
                            <td className="py-0.5">
                              2. ค่าบำบัดน้ำเสีย / Wastewater ({bill.units_used} หน่วย × {bill.wastewater_rate} ฿)
                            </td>
                            <td className="text-right font-mono font-medium whitespace-nowrap">
                              {fmtAmt(bill.wastewater_amount)}
                            </td>
                          </tr>
                          <tr className="border-b border-neutral-300">
                            <td className="py-0.5">3. ค่าส่วนกลาง / Common Area Fee</td>
                            <td className="text-right font-mono font-medium whitespace-nowrap">
                              {fmtAmt(bill.common_fee)}
                            </td>
                          </tr>
                          {customLineItems.map((cItem, cIdx) => (
                            <tr key={cIdx} className="border-b border-neutral-300 font-semibold">
                              <td className="py-0.5">
                                {cIdx + 4}. {cItem.label}
                              </td>
                              <td className="text-right font-mono whitespace-nowrap">
                                {cItem.amount > 0 ? `+${fmtAmt(cItem.amount)}` : fmtAmt(cItem.amount)}
                              </td>
                            </tr>
                          ))}
                          {(bill.late_fee || 0) > 0 && (
                            <tr className="border-b border-neutral-300 font-semibold">
                              <td className="py-0.5">เบี้ยปรับชำระล่าช้า / Late Payment Fee</td>
                              <td className="text-right font-mono whitespace-nowrap">+{fmtAmt(bill.late_fee)}</td>
                            </tr>
                          )}
                          {bill.contribution_deducted > 0 && (
                            <tr className="border-b border-neutral-300 font-semibold">
                              <td className="py-0.5">★ หักเครดิตสมทบทุน / Fund Credit</td>
                              <td className="text-right font-mono whitespace-nowrap">-{fmtAmt(bill.contribution_deducted)}</td>
                            </tr>
                          )}
                          {bill.prepaid_deducted > 0 && (
                            <tr className="border-b border-neutral-300 font-semibold">
                              <td className="py-0.5">★ หักเงินฝากล่วงหน้า / Prepaid Deposit</td>
                              <td className="text-right font-mono whitespace-nowrap">-{fmtAmt(bill.prepaid_deducted)}</td>
                            </tr>
                          )}
                          {isPartialInvoice && (
                            <tr className="border-b border-neutral-300 font-semibold">
                              <td className="py-0.5">ชำระแล้วบางส่วน / Partial Paid</td>
                              <td className="text-right font-mono whitespace-nowrap">-{fmtAmt(paySummary.paidAmount)}</td>
                            </tr>
                          )}
                          {hasPriorSection && (
                            <>
                              <tr className="border-b border-black font-bold">
                                <td className="py-0.5 pl-2">
                                  รวมค่าใช้จ่ายรอบปัจจุบัน / Current Period Subtotal
                                </td>
                                <td className="text-right font-mono whitespace-nowrap">
                                  {fmtAmt(currentPeriodSubtotal)}
                                </td>
                              </tr>
                              <tr className="bg-neutral-100 border-b border-black">
                                <td colSpan={2} className="pt-1 pb-0.5 px-1 font-bold text-[10px]">
                                  ยอดค้างชำระและค่าปรับจากรอบก่อน / Previous Arrears & Late Fees
                                </td>
                              </tr>
                              {bill.outstanding_balance > 0 && (
                                <tr className="border-b border-neutral-300 font-semibold">
                                  <td className="py-0.5">• ยอดค้างชำระยกมา / Outstanding Balance</td>
                                  <td className="text-right font-mono whitespace-nowrap">
                                    +{fmtAmt(bill.outstanding_balance)}
                                  </td>
                                </tr>
                              )}
                              {priorUnpaid?.items.map((pu) => (
                                <React.Fragment key={pu.period}>
                                  {pu.principalRemaining > 0 && (
                                    <tr className="border-b border-neutral-300 font-semibold">
                                      <td className="py-0.5">
                                        • ยอดค้างชำระรอบ {pu.period}
                                        {pu.paidAmount > 0 ? ` (ชำระแล้ว ${pu.paidAmount.toLocaleString()} บ.)` : ''} / Unpaid Balance ({pu.period})
                                      </td>
                                      <td className="text-right font-mono whitespace-nowrap">
                                        +{fmtAmt(pu.principalRemaining)}
                                      </td>
                                    </tr>
                                  )}
                                  {pu.lateFeeRemaining > 0 && (
                                    <tr className="border-b border-neutral-300 font-semibold">
                                      <td className="py-0.5 leading-tight">
                                        <div>
                                          • ค่าปรับล่าช้ารอบ {pu.period}{' '}
                                          {!pu.isManualLocked && pu.daysLate > 0
                                            ? `(เกินกำหนด ${pu.daysLate} วัน × ${pu.dailyRate} บ.${pu.rolloverInterestFee > 0 ? ' + ดอกเบี้ย 2%' : ''})`
                                            : '(ตามอัตราที่นิติฯ กำหนด)'}
                                        </div>
                                        <div className="text-[9.5px] font-normal text-neutral-800 pl-2">
                                          {!pu.isManualLocked && pu.daysLate > 0
                                            ? `Late Fee ${pu.period} (${pu.daysLate} days × ${pu.dailyRate} ฿/day${pu.rolloverInterestFee > 0 ? ' + 2% interest' : ''})`
                                            : `Late Fee ${pu.period}`}
                                        </div>
                                      </td>
                                      <td className="text-right font-mono align-top pt-0.5 whitespace-nowrap">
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

                    {/* Total & Payment Section (Black & White High-Contrast) */}
                    <div>
                      <div className="border-2 border-black bg-neutral-100 text-black px-2 py-1.5 rounded flex justify-between items-center mb-1">
                        <div>
                          <div className="text-[11px] font-bold text-black leading-tight">
                            {isReceipt
                              ? 'ยอดรับชำระสุทธิ'
                              : isPartialInvoice
                              ? 'ยอดคงเหลือที่ต้องชำระ'
                              : 'ยอดรวมที่ต้องชำระทั้งสิ้น'}
                          </div>
                          <div className="text-[8.5px] font-semibold text-neutral-700 leading-tight">
                            {isReceipt
                              ? 'TOTAL RECEIVED'
                              : isPartialInvoice
                              ? 'REMAINING DUE'
                              : 'TOTAL AMOUNT DUE'}
                          </div>
                        </div>
                        <div className="text-right">
                          <span className="text-lg font-extrabold text-black font-mono leading-none">
                            {effectiveTotalForBox.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                          </span>
                          <span className="text-[10px] font-bold text-black ml-1">บาท/THB</span>
                        </div>
                      </div>

                      {isReceipt ? (
                        <div className="bg-white border border-black p-2 rounded text-[10px] text-black flex justify-between items-center">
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
                        <div className="flex gap-2 items-center bg-white p-1.5 rounded border border-black text-black">
                          {/* 1. Bank Payment QR (ONLY if user uploaded bank QR image) */}
                          {hasBankQr && (
                            <div className="flex flex-col items-center shrink-0">
                              <img
                                src={bankQrUrl}
                                alt="Bank Transfer QR"
                                className="w-14 h-14 border border-black rounded bg-white p-0.5 object-contain"
                              />
                              <span className="text-[7px] font-bold mt-0.5 text-center max-w-[60px] truncate leading-tight">
                                {bankQrNote || 'QR โอนเงิน'}
                              </span>
                            </div>
                          )}

                          {/* 2. LINE OA QR Code (If enabled and uploaded) */}
                          {hasLineQr && (
                            <div className="flex flex-col items-center shrink-0">
                              <img
                                src={lineQrUrl}
                                alt="LINE OA QR"
                                className={`${hasBankQr ? 'w-14 h-14' : 'w-16 h-16'} border border-black rounded bg-white p-0.5 object-contain`}
                              />
                              <span className="text-[7.5px] font-bold mt-0.5 text-center max-w-[68px] leading-tight">
                                LINE OA
                              </span>
                            </div>
                          )}

                          {/* Bank details & bilingual slip submission instructions */}
                          <div className="flex-1 min-w-0 space-y-1 text-black">
                            <div className="border-b border-black pb-1 text-[8.5px] leading-tight">
                              <div>
                                <span className="font-bold">โอน / Bank:</span> {bankName} •{' '}
                                <span className="font-mono font-extrabold text-[9.5px]">{bankAccNo}</span>
                              </div>
                              <div className="font-semibold break-words">{bankAccName}</div>
                              {bill.contribution_after > 0 && (
                                <div className="font-semibold text-[8px] mt-0.5">
                                  เครดิตคงเหลือ / Credit: {bill.contribution_after.toLocaleString()} ฿
                                </div>
                              )}
                            </div>

                            <div className="text-[7.5px] leading-[1.28] text-black whitespace-pre-line break-words space-y-0.5">
                              {renderedLineQrNoteLines.map((line, idx) => (
                                <div
                                  key={idx}
                                  className={idx === 0 ? 'font-bold' : 'font-normal text-neutral-900'}
                                >
                                  {idx === 0 ? `📌 ${line}` : line}
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Notes / Footer */}
                      {isReceipt ? (
                        <div className="mt-1 text-[9px] text-black text-center border-t border-neutral-400 pt-0.5">
                          <div>{receiptFooterText}</div>
                        </div>
                      ) : (
                        <div className="mt-1 border-t border-black pt-1 text-[7.5px] leading-[1.28] text-black space-y-0.5 break-words">
                          {renderedInvoiceFooterLines.map((line, idx) => (
                            <div
                              key={idx}
                              className={idx === 0 ? 'font-bold' : 'font-normal text-neutral-900'}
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
