'use client';

// A5 / Portrait (4-per-A4) Invoice Image Card Renderer (Single Room & Multi-Room Consolidated) for LINE OA
// Version 2.38 - 4-pocket wallet (owner_advance), bilingual Debt Installment & rename เงินระดมทุน

import React from 'react';
import { BillCalculationResult, CondoConfig, MeterLog, Room } from '@/types/condo';
import { getLogPaymentSummary, getPrintableCustomItems, PriorUnpaidSummary } from '@/utils/billing';
import { DEFAULT_LINE_TEMPLATES, renderTemplatePrimaryText } from '@/utils/lineTemplates';
import {
  DEFAULT_INVOICE_FOOTER_NOTE,
  DEFAULT_LINE_QR_NOTE,
  formatEnglishOrdinal,
} from '@/components/PrintBills4PerA4';

export type InvoiceImageLayout = 'portrait' | 'landscape';

export function formatBankNameBilingual(name: string): string {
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

function fmtAmt(n: number): string {
  return (Number(n) || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function buildInvoiceCaptionText(params: {
  roomLabels: string[];
  period: string;
  totalDue: number;
  dueDate: string;
  config: Partial<CondoConfig>;
  isConsolidated?: boolean;
  ownerName?: string;
  paymentStatus?: string;
  updatedTotalNote?: string;
  pendingNote?: string;
}): string {
  const {
    roomLabels,
    period,
    totalDue,
    dueDate,
    config,
    isConsolidated = false,
    ownerName,
    paymentStatus,
    updatedTotalNote,
    pendingNote,
  } = params;
  const displayBankName = formatBankNameBilingual(config.BANK_NAME || 'ธนาคารกสิกรไทย');
  const bankAccNo = config.BANK_ACCOUNT_NO || '146-8-19743-6';
  const condoName = config.CONDO_NAME || 'สมบูรณ์คอนโดทาวน์ (674)';
  const bankAccName = config.BANK_ACCOUNT_NAME || condoName;
  const bankInfoText = `ธนาคาร (Bank): ${displayBankName}\nเลขที่บัญชี (Account No.): ${bankAccNo}\nชื่อบัญชี (Account Name): ${bankAccName}`;
  const resolvedStatus =
    paymentStatus || `⏳ รอชำระ / Unpaid (ครบกำหนดวันที่ / Due: ${Number(config.BILL_DUE_DAY) || 10})`;

  const baseCaption = isConsolidated
    ? renderTemplatePrimaryText(
        config.LINE_BILL_MULTI_ROOM,
        DEFAULT_LINE_TEMPLATES.LINE_BILL_MULTI_ROOM.defaultBubbles,
        {
          condo_name: condoName,
          owner_name: ownerName || 'ท่านเจ้าของร่วม',
          period,
          room_count: String(roomLabels.length),
          room_list: roomLabels.join(', '),
          room_blocks: '',
          total_all_rooms: fmtAmt(totalDue),
          payment_status: resolvedStatus,
          due_date: dueDate,
          bank_info: bankInfoText,
          bank_name: displayBankName,
          bank_account_no: bankAccNo,
          bank_account_name: bankAccName,
        }
      )
    : renderTemplatePrimaryText(
        config.LINE_BILL_SINGLE_PUSH,
        DEFAULT_LINE_TEMPLATES.LINE_BILL_SINGLE_PUSH.defaultBubbles,
        {
          condo_name: condoName,
          owner_name: ownerName || 'ท่านเจ้าของร่วม',
          period,
          room_no: roomLabels[0] || '-',
          total_due: fmtAmt(totalDue),
          payment_status: resolvedStatus,
          due_date: dueDate,
          bank_info: bankInfoText,
          bank_name: displayBankName,
          bank_account_no: bankAccNo,
          bank_account_name: bankAccName,
        }
      );

  const lines = [baseCaption.trim()];
  if (updatedTotalNote) {
    lines.push(updatedTotalNote);
  }
  if (pendingNote) {
    lines.push('', pendingNote);
  }
  return lines.join('\n');
}

export interface SingleRoomInvoiceA5CardProps {
  bill: BillCalculationResult;
  ownerName?: string;
  log?: MeterLog | null;
  priorUnpaid?: PriorUnpaidSummary;
  config: Partial<CondoConfig>;
  bankQrDataUrl?: string;
  lineQrDataUrl?: string;
  layout?: InvoiceImageLayout;
}

export const SingleRoomInvoiceA5Card: React.FC<SingleRoomInvoiceA5CardProps> = ({
  bill,
  ownerName,
  log,
  priorUnpaid,
  config,
  bankQrDataUrl,
  lineQrDataUrl,
  layout = 'portrait',
}) => {
  const displayOwnerName = (ownerName || '').trim();
  const displayRoomNo = bill.bill_room_no || bill.formatted_room;
  const displayInvoiceNo = bill.bill_invoice_no || bill.invoice_no;
  const condoName = config.CONDO_NAME || 'นิติบุคคลอาคารชุด สมบูรณ์คอนโดทาวน์';
  const displayBankName = formatBankNameBilingual(config.BANK_NAME || 'ธนาคารกสิกรไทย');
  const bankAccNo = config.BANK_ACCOUNT_NO || '146-8-19743-6';
  const bankAccName = config.BANK_ACCOUNT_NAME || condoName;

  const priorUnpaidTotal = priorUnpaid?.total || 0;
  const hasPriorSection = bill.outstanding_balance > 0 || (priorUnpaid?.items?.length || 0) > 0;
  const paySummary = getLogPaymentSummary(log, bill.total_amount);
  const isPartialInvoice = paySummary.status === 'partial';
  const currentPeriodSubtotal = Number(
    Math.max(0, bill.total_amount - bill.outstanding_balance - (isPartialInvoice ? paySummary.paidAmount : 0)).toFixed(2)
  );
  const effectiveTotalForBox = isPartialInvoice
    ? Number((paySummary.remainingAmount + priorUnpaidTotal).toFixed(2))
    : Number((bill.total_amount + priorUnpaidTotal).toFixed(2));

  const customLineItems = getPrintableCustomItems(bill.special_items_note, bill.special_items);

  const showLineQr = config.SHOW_PRINT_LINE_QR !== 'false';
  const bankQrSrc = bankQrDataUrl || config.BANK_QR_IMAGE_URL || '';
  const lineQrSrc = lineQrDataUrl || config.LINE_QR_IMAGE_URL || '';
  const bankQrNote = config.BANK_QR_NOTE || 'สแกนจ่ายค่าห้อง';
  const hasBankQr = !!bankQrSrc;
  const hasLineQr = showLineQr && !!lineQrSrc;

  const dueDayNum = Number(config.BILL_DUE_DAY) || 10;
  const rawLineQrNote = (config.LINE_QR_NOTE || '').trim() || DEFAULT_LINE_QR_NOTE;
  const renderedLineQrNoteLines = splitNoteLines(renderDynamicInvoiceNote(rawLineQrNote, dueDayNum, bill.due_date));
  const rawInvoiceFooterNote = (config.INVOICE_FOOTER_NOTE || '').trim() || DEFAULT_INVOICE_FOOTER_NOTE;
  const renderedInvoiceFooterLines = splitNoteLines(
    renderDynamicInvoiceNote(rawInvoiceFooterNote, dueDayNum, bill.due_date)
  );

  if (layout === 'portrait') {
    return (
      <div
        className="w-[480px] bg-white text-black px-5 py-4 border-2 border-black flex flex-col justify-between box-border font-sans"
        style={{ minHeight: '686px' }}
      >
        {/* TOP CONTENT */}
        <div>
          {/* Header */}
          <div className="flex justify-between items-start border-b-2 border-black pb-2 mb-2 gap-2">
            <div className="min-w-0">
              <div className="font-extrabold text-black leading-tight text-[17px]">{condoName}</div>
              <div className="font-bold text-neutral-800 text-[11px] mt-0.5">ใบแจ้งหนี้ / INVOICE</div>
            </div>
            <div className="text-right shrink-0">
              <div className="font-extrabold text-black border-[1.5px] border-black rounded bg-neutral-100 inline-block leading-tight text-[17px] px-2.5 py-0.5">
                ห้อง {displayRoomNo}
              </div>
              <div className="text-neutral-700 mt-0.5 font-mono text-[10.5px]">{displayInvoiceNo}</div>
              {displayOwnerName && (
                <div className="text-neutral-900 mt-0.5 text-[11px] font-bold truncate max-w-[200px] ml-auto">
                  {displayOwnerName}
                </div>
              )}
            </div>
          </div>

          {/* Unified 2-Line Period + Due Date + Meter Strip */}
          <div className="border-[1.5px] border-black bg-neutral-100 rounded px-2.5 py-1.5 mb-2 text-[13px] leading-[1.35] text-black">
            <div className="flex justify-between">
              <span>
                <b>รอบบิล:</b> {bill.period}
              </span>
              <span>
                <b>ครบกำหนด / Due:</b> <u className="font-bold">{bill.due_date}</u>
              </span>
            </div>
            <div className="flex justify-between border-t border-dotted border-neutral-500 mt-1 pt-1">
              <span>
                <b>มิเตอร์:</b>{' '}
                <span className="font-mono font-bold">
                  {bill.prev_meter} ➔ {bill.curr_meter}
                </span>
              </span>
              <span>
                <b>ใช้น้ำ:</b> {bill.units_used} หน่วย
              </span>
            </div>
          </div>

          {/* Calculation Breakdown Table */}
          <table className="w-full border-collapse mb-2 text-black text-[13.5px]">
            <tbody>
              <tr className="bg-neutral-100 border-y border-black">
                <td colSpan={2} className="font-bold py-1 px-1.5 text-[11.5px]">
                  รอบปัจจุบัน ({bill.period}) / Current Period
                </td>
              </tr>
              <tr className="border-b border-neutral-300">
                <td className="py-1 px-1">
                  1. ค่าน้ำ / Water ({bill.units_used}×{bill.water_rate})
                </td>
                <td className="py-1 px-1 text-right font-mono font-semibold whitespace-nowrap">
                  {fmtAmt(bill.water_amount)}
                </td>
              </tr>
              <tr className="border-b border-neutral-300">
                <td className="py-1 px-1">
                  2. บำบัดน้ำเสีย / Waste ({bill.units_used}×{bill.wastewater_rate})
                </td>
                <td className="py-1 px-1 text-right font-mono font-semibold whitespace-nowrap">
                  {fmtAmt(bill.wastewater_amount)}
                </td>
              </tr>
              <tr className="border-b border-neutral-300">
                <td className="py-1 px-1">3. ค่าส่วนกลาง / Common Fee</td>
                <td className="py-1 px-1 text-right font-mono font-semibold whitespace-nowrap">
                  {fmtAmt(bill.common_fee)}
                </td>
              </tr>
              {customLineItems.map((cItem, cIdx) => (
                <tr key={cIdx} className="border-b border-neutral-300 font-semibold">
                  <td className="py-1 px-1">
                    {cIdx + 4}. {cItem.label}
                  </td>
                  <td className="py-1 px-1 text-right font-mono whitespace-nowrap">
                    {cItem.amount > 0 ? `+${fmtAmt(cItem.amount)}` : fmtAmt(cItem.amount)}
                  </td>
                </tr>
              ))}
              {(bill.late_fee || 0) > 0 && (
                <tr className="border-b border-neutral-300 font-semibold">
                  <td className="py-1 px-1">ค่าปรับล่าช้า / Late Fee</td>
                  <td className="py-1 px-1 text-right font-mono whitespace-nowrap">+{fmtAmt(bill.late_fee)}</td>
                </tr>
              )}
              {bill.contribution_deducted > 0 && (
                <tr className="border-b border-neutral-300 font-semibold">
                  <td className="py-1 px-1">★ หักเงินระดมทุน / Fundraising Credit</td>
                  <td className="py-1 px-1 text-right font-mono whitespace-nowrap">
                    -{fmtAmt(bill.contribution_deducted)}
                  </td>
                </tr>
              )}
              {bill.common_fee_prepaid_deducted > 0 && (
                <tr className="border-b border-neutral-300 font-semibold">
                  <td className="py-1 px-1">★ หักค่าส่วนกลางล่วงหน้า / Common Fee Prepaid</td>
                  <td className="py-1 px-1 text-right font-mono whitespace-nowrap">
                    -{fmtAmt(bill.common_fee_prepaid_deducted)}
                  </td>
                </tr>
              )}
              {bill.owner_advance_deducted > 0 && (
                <tr className="border-b border-neutral-300 font-semibold">
                  <td className="py-1 px-1">★ หักเงินสำรองจ่าย / Owner Advance Credit</td>
                  <td className="py-1 px-1 text-right font-mono whitespace-nowrap">
                    -{fmtAmt(bill.owner_advance_deducted)}
                  </td>
                </tr>
              )}
              {bill.prepaid_deducted > 0 && (
                <tr className="border-b border-neutral-300 font-semibold">
                  <td className="py-1 px-1">★ หักเงินฝากจ่ายบิล / Bill Deposit</td>
                  <td className="py-1 px-1 text-right font-mono whitespace-nowrap">
                    -{fmtAmt(bill.prepaid_deducted)}
                  </td>
                </tr>
              )}
              {bill.debt_installment_due > 0 && (
                <>
                  <tr className="border-b border-black font-bold bg-neutral-100">
                    <td className="py-1 px-1">รวมยอดบิลปกติ / Regular Bill Subtotal</td>
                    <td className="py-1 px-1 text-right font-mono whitespace-nowrap">
                      {fmtAmt(bill.regular_bill_amount)}
                    </td>
                  </tr>
                  <tr className="bg-neutral-100 border-b border-black">
                    <td colSpan={2} className="font-bold py-1 px-1.5 text-[11.5px]">
                      ผ่อนชำระยอดค้าง / Debt Installment
                    </td>
                  </tr>
                  <tr className="border-b border-neutral-300 font-semibold">
                    <td className="py-1 px-1">• ชำระหักยอดค้าง / Debt Deduction</td>
                    <td className="py-1 px-1 text-right font-mono whitespace-nowrap">
                      +{fmtAmt(bill.debt_installment_due)}
                    </td>
                  </tr>
                </>
              )}
              {isPartialInvoice && (
                <tr className="border-b border-neutral-300 font-semibold">
                  <td className="py-1 px-1">ชำระแล้วบางส่วน / Partial Paid</td>
                  <td className="py-1 px-1 text-right font-mono whitespace-nowrap">
                    -{fmtAmt(paySummary.paidAmount)}
                  </td>
                </tr>
              )}
              {hasPriorSection && (
                <>
                  <tr className="border-b border-black font-bold">
                    <td className="py-1 pl-3 pr-1">รวมรอบปัจจุบัน / Subtotal</td>
                    <td className="py-1 px-1 text-right font-mono whitespace-nowrap">
                      {fmtAmt(currentPeriodSubtotal)}
                    </td>
                  </tr>
                  <tr className="bg-neutral-100 border-b border-black">
                    <td colSpan={2} className="font-bold py-1 px-1.5 text-[11.5px]">
                      ค้างชำระและค่าปรับ / Previous Arrears
                    </td>
                  </tr>
                  {bill.outstanding_balance > 0 && (
                    <tr className="border-b border-neutral-300 font-semibold">
                      <td className="py-1 px-1">ค้างยกมา / Arrears</td>
                      <td className="py-1 px-1 text-right font-mono whitespace-nowrap">
                        +{fmtAmt(bill.outstanding_balance)}
                      </td>
                    </tr>
                  )}
                  {priorUnpaid?.items.map((pu) => (
                    <React.Fragment key={pu.period}>
                      {pu.principalRemaining > 0 && (
                        <tr className="border-b border-neutral-300 font-semibold">
                          <td className="py-1 px-1">
                            ค้าง {pu.period}
                            {pu.paidAmount > 0 ? ` (จ่ายแล้ว ${pu.paidAmount.toLocaleString()})` : ''} / Arrears
                          </td>
                          <td className="py-1 px-1 text-right font-mono whitespace-nowrap">
                            +{fmtAmt(pu.principalRemaining)}
                          </td>
                        </tr>
                      )}
                      {pu.lateFeeRemaining > 0 && (
                        <tr className="border-b border-neutral-300 font-semibold">
                          <td className="py-1 px-1">
                            {!pu.isManualLocked && pu.daysLate > 0
                              ? `ปรับ ${pu.period} (${pu.daysLate} วัน×${pu.dailyRate}${
                                  pu.rolloverInterestFee > 0 ? '+2%' : ''
                                }) / Late`
                              : `ปรับ ${pu.period} / Late Fee`}
                          </td>
                          <td className="py-1 px-1 text-right font-mono whitespace-nowrap">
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
          <div className="border-2 border-black bg-neutral-100 text-black rounded flex justify-between items-center px-3 py-2 mb-2">
            <div>
              <div className="font-extrabold text-black leading-tight text-[14px]">
                {isPartialInvoice ? 'ยอดคงเหลือที่ต้องชำระ' : 'ยอดรวมที่ต้องชำระ'}
              </div>
              <div className="font-bold text-neutral-700 leading-tight text-[10px]">
                {isPartialInvoice ? 'REMAINING DUE' : 'TOTAL DUE'}
              </div>
            </div>
            <div className="text-right">
              <span className="font-black text-black font-mono leading-none text-[24px]">
                {fmtAmt(effectiveTotalForBox)}
              </span>
              <span className="font-bold text-black ml-1 text-[12px]">บาท</span>
            </div>
          </div>

          {bill.debt_installment_due > 0 && (
            <div className="border border-black bg-neutral-50 text-black rounded px-2.5 py-1.5 mb-1.5 text-[10px] leading-snug">
              <div className="font-bold">สรุปยอดค้าง / Debt Balance Summary</div>
              <div className="font-mono">
                ยกมา / Prev: {fmtAmt(bill.debt_balance_before)} | หักรอบนี้ / Deducted: -{fmtAmt(bill.debt_installment_due)} | คงเหลือ / Balance: {fmtAmt(bill.debt_balance_after)} บ.
              </div>
            </div>
          )}

          {/* Zone 2: Stacked Bold Bank Transfer Info + QR + Proof Note */}
          <div className="bg-white border border-black rounded text-black px-3 py-2 mb-1.5">
            <div className="border-b border-black pb-1.5 mb-2 space-y-0.5">
              <div className="text-[13.5px] font-bold leading-tight">โอน: {displayBankName}</div>
              <div className="font-mono font-black text-[19px] tracking-wide leading-tight">{bankAccNo}</div>
              <div className="flex flex-wrap justify-between items-baseline gap-x-2 text-[13px] font-bold leading-tight">
                <span className="break-words">{bankAccName}</span>
                {bill.contribution_after > 0 && (
                  <span className="whitespace-nowrap text-[11.5px]">
                    เงินระดมทุน {bill.contribution_after.toLocaleString()}฿
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              {hasBankQr && (
                <div className="flex flex-col items-center shrink-0">
                  <img
                    src={bankQrSrc}
                    alt="Bank Transfer QR"
                    crossOrigin="anonymous"
                    className="w-20 h-20 border border-black rounded bg-white p-0.5 object-contain"
                  />
                  <span className="font-bold mt-0.5 text-center leading-tight text-[8.5px] max-w-[80px] truncate">
                    {bankQrNote}
                  </span>
                </div>
              )}

              {hasLineQr && (
                <div className="flex flex-col items-center shrink-0">
                  <img
                    src={lineQrSrc}
                    alt="LINE OA QR"
                    crossOrigin="anonymous"
                    className="w-20 h-20 border border-black rounded bg-white p-0.5 object-contain"
                  />
                  <span className="font-extrabold mt-0.5 text-center leading-tight text-[9px]">LINE OA</span>
                </div>
              )}

              <div className="flex-1 min-w-0 break-words space-y-0.5 text-[11.5px] leading-[1.35]">
                {renderedLineQrNoteLines.map((line, idx) => (
                  <div
                    key={idx}
                    className={idx === 0 ? 'font-bold text-black' : 'text-[10.5px] font-normal text-neutral-800'}
                  >
                    {idx === 0 ? `📌 ${line}` : line}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Zone 3: Centered Footer Policy */}
          <div className="border-t border-black pt-1 text-center break-words space-y-0.5 text-[11px] leading-[1.3]">
            {renderedInvoiceFooterLines.map((line, idx) => (
              <div
                key={idx}
                className={idx === 0 ? 'font-bold text-black' : 'text-[10px] font-normal text-neutral-800'}
              >
                {line}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="w-[794px] bg-white text-black px-6 py-5 border-2 border-black flex flex-col justify-between box-border font-sans"
      style={{ minHeight: '556px' }}
    >
      {/* TOP CONTENT */}
      <div>
        {/* Header */}
        <div className="flex justify-between items-start border-b-2 border-black pb-2 mb-2.5">
          <div>
            <div className="font-extrabold text-black leading-tight text-[21px]">{condoName}</div>
            <div className="font-bold text-neutral-800 text-[12.5px] mt-0.5">
              ใบแจ้งหนี้ประจำเดือน / MONTHLY INVOICE
            </div>
          </div>
          <div className="text-right">
            <div className="font-extrabold text-black border-[1.5px] border-black rounded bg-neutral-100 inline-block leading-tight text-[18px] px-3 py-1">
              ห้อง / Room {displayRoomNo}
            </div>
            <div className="text-neutral-700 mt-1 font-mono text-[11px]">เลขที่ / No: {displayInvoiceNo}</div>
            {displayOwnerName && (
              <div className="text-neutral-900 mt-0.5 text-[11.5px] font-bold truncate max-w-[260px] ml-auto">
                {displayOwnerName}
              </div>
            )}
          </div>
        </div>

        {/* Unified Period + Due Date + Meter Strip */}
        <div className="flex justify-between items-center border-[1.5px] border-black bg-neutral-100 rounded px-3 py-1.5 mb-2.5 text-[13px] text-black">
          <div>
            <b>รอบบิล:</b> {bill.period} &nbsp;|&nbsp; <b>ครบกำหนด / Due:</b>{' '}
            <u className="font-bold">{bill.due_date}</u>
          </div>
          <div>
            <b>มิเตอร์:</b>{' '}
            <span className="font-mono font-bold">
              {bill.prev_meter} ➔ {bill.curr_meter}
            </span>{' '}
            &nbsp;|&nbsp; <b>ใช้:</b> {bill.units_used} หน่วย
          </div>
        </div>

        {/* Calculation Breakdown Table */}
        <table className="w-full border-collapse mb-2 text-black text-[13.5px]">
          <tbody>
            <tr className="bg-neutral-100 border-y border-black">
              <td colSpan={2} className="font-bold py-1 px-2 text-[12px]">
                รายการรอบปัจจุบัน ({bill.period}) / Current Period
              </td>
            </tr>
            <tr className="border-b border-neutral-300">
              <td className="py-1 px-2">
                1. ค่าน้ำประปา / Water Supply ({bill.units_used} หน่วย × {bill.water_rate} ฿)
              </td>
              <td className="py-1 px-2 text-right font-mono font-semibold whitespace-nowrap">
                {fmtAmt(bill.water_amount)}
              </td>
            </tr>
            <tr className="border-b border-neutral-300">
              <td className="py-1 px-2">
                2. ค่าบำบัดน้ำเสีย / Wastewater ({bill.units_used} หน่วย × {bill.wastewater_rate} ฿)
              </td>
              <td className="py-1 px-2 text-right font-mono font-semibold whitespace-nowrap">
                {fmtAmt(bill.wastewater_amount)}
              </td>
            </tr>
            <tr className="border-b border-neutral-300">
              <td className="py-1 px-2">3. ค่าส่วนกลางประจำเดือน / Common Area Fee</td>
              <td className="py-1 px-2 text-right font-mono font-semibold whitespace-nowrap">
                {fmtAmt(bill.common_fee)}
              </td>
            </tr>
            {customLineItems.map((cItem, cIdx) => (
              <tr key={cIdx} className="border-b border-neutral-300 font-semibold">
                <td className="py-1 px-2">
                  {cIdx + 4}. {cItem.label}
                </td>
                <td className="py-1 px-2 text-right font-mono whitespace-nowrap">
                  {cItem.amount > 0 ? `+${fmtAmt(cItem.amount)}` : fmtAmt(cItem.amount)}
                </td>
              </tr>
            ))}
            {(bill.late_fee || 0) > 0 && (
              <tr className="border-b border-neutral-300 font-semibold">
                <td className="py-1 px-2">เบี้ยปรับชำระล่าช้า / Late Payment Fee</td>
                <td className="py-1 px-2 text-right font-mono whitespace-nowrap">+{fmtAmt(bill.late_fee)}</td>
              </tr>
            )}
            {bill.contribution_deducted > 0 && (
              <tr className="border-b border-neutral-300 font-semibold">
                <td className="py-1 px-2">★ หักเงินระดมทุน / Fundraising Credit</td>
                <td className="py-1 px-2 text-right font-mono whitespace-nowrap">
                  -{fmtAmt(bill.contribution_deducted)}
                </td>
              </tr>
            )}
            {bill.common_fee_prepaid_deducted > 0 && (
              <tr className="border-b border-neutral-300 font-semibold">
                <td className="py-1 px-2">★ หักค่าส่วนกลางล่วงหน้า / Common Fee Prepaid</td>
                <td className="py-1 px-2 text-right font-mono whitespace-nowrap">
                  -{fmtAmt(bill.common_fee_prepaid_deducted)}
                </td>
              </tr>
            )}
            {bill.owner_advance_deducted > 0 && (
              <tr className="border-b border-neutral-300 font-semibold">
                <td className="py-1 px-2">★ หักเงินสำรองจ่าย / Owner Advance Credit</td>
                <td className="py-1 px-2 text-right font-mono whitespace-nowrap">
                  -{fmtAmt(bill.owner_advance_deducted)}
                </td>
              </tr>
            )}
            {bill.prepaid_deducted > 0 && (
              <tr className="border-b border-neutral-300 font-semibold">
                <td className="py-1 px-2">★ หักเงินฝากจ่ายบิล / Bill Deposit</td>
                <td className="py-1 px-2 text-right font-mono whitespace-nowrap">
                  -{fmtAmt(bill.prepaid_deducted)}
                </td>
              </tr>
            )}
            {bill.debt_installment_due > 0 && (
              <>
                <tr className="border-b border-black font-bold bg-neutral-100">
                  <td className="py-1 px-2">รวมยอดบิลปกติ / Regular Bill Subtotal</td>
                  <td className="py-1 px-2 text-right font-mono whitespace-nowrap">
                    {fmtAmt(bill.regular_bill_amount)}
                  </td>
                </tr>
                <tr className="bg-neutral-100 border-b border-black">
                  <td colSpan={2} className="font-bold py-1 px-2 text-[12px]">
                    ผ่อนชำระยอดค้าง / Debt Installment
                  </td>
                </tr>
                <tr className="border-b border-neutral-300 font-semibold">
                  <td className="py-1 px-2">• ชำระหักยอดค้าง / Debt Deduction</td>
                  <td className="py-1 px-2 text-right font-mono whitespace-nowrap">
                    +{fmtAmt(bill.debt_installment_due)}
                  </td>
                </tr>
              </>
            )}
            {isPartialInvoice && (
              <tr className="border-b border-neutral-300 font-semibold">
                <td className="py-1 px-2">ชำระแล้วบางส่วน / Partial Paid</td>
                <td className="py-1 px-2 text-right font-mono whitespace-nowrap">
                  -{fmtAmt(paySummary.paidAmount)}
                </td>
              </tr>
            )}
            {hasPriorSection && (
              <>
                <tr className="border-b border-black font-bold">
                  <td className="py-1 pl-5 pr-2">รวมค่าใช้จ่ายรอบปัจจุบัน / Current Period Subtotal</td>
                  <td className="py-1 px-2 text-right font-mono whitespace-nowrap">
                    {fmtAmt(currentPeriodSubtotal)}
                  </td>
                </tr>
                <tr className="bg-neutral-100 border-b border-black">
                  <td colSpan={2} className="font-bold py-1 px-2 text-[12px]">
                    ยอดค้างชำระและค่าปรับจากรอบก่อน / Previous Arrears &amp; Late Fees
                  </td>
                </tr>
                {bill.outstanding_balance > 0 && (
                  <tr className="border-b border-neutral-300 font-semibold">
                    <td className="py-1 px-2">ยอดค้างชำระยกมา / Outstanding Balance</td>
                    <td className="py-1 px-2 text-right font-mono whitespace-nowrap">
                      +{fmtAmt(bill.outstanding_balance)}
                    </td>
                  </tr>
                )}
                {priorUnpaid?.items.map((pu) => (
                  <React.Fragment key={pu.period}>
                    {pu.principalRemaining > 0 && (
                      <tr className="border-b border-neutral-300 font-semibold">
                        <td className="py-1 px-2">
                          ค้างชำระรอบ {pu.period}
                          {pu.paidAmount > 0 ? ` (ชำระแล้ว ${pu.paidAmount.toLocaleString()} บ.)` : ''} / Unpaid Balance
                        </td>
                        <td className="py-1 px-2 text-right font-mono whitespace-nowrap">
                          +{fmtAmt(pu.principalRemaining)}
                        </td>
                      </tr>
                    )}
                    {pu.lateFeeRemaining > 0 && (
                      <tr className="border-b border-neutral-300 font-semibold">
                        <td className="py-1 px-2">
                          {!pu.isManualLocked && pu.daysLate > 0
                            ? `ค่าปรับล่าช้ารอบ ${pu.period} (${pu.daysLate} วัน × ${pu.dailyRate} บ.${
                                pu.rolloverInterestFee > 0 ? ' + 2%' : ''
                              }) / Late Fee`
                            : `ค่าปรับล่าช้ารอบ ${pu.period} (ตามอัตราที่นิติฯ กำหนด) / Late Fee`}
                        </td>
                        <td className="py-1 px-2 text-right font-mono whitespace-nowrap">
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
        <div className="border-2 border-black bg-neutral-100 text-black rounded flex justify-between items-center px-3.5 py-2 mb-2">
          <div>
            <div className="font-extrabold text-black leading-tight text-[15px]">
              {isPartialInvoice ? 'ยอดคงเหลือที่ต้องชำระ' : 'ยอดรวมที่ต้องชำระทั้งสิ้น'}
            </div>
            <div className="font-bold text-neutral-700 leading-tight text-[10.5px]">
              {isPartialInvoice ? 'REMAINING DUE' : 'TOTAL AMOUNT DUE'}
            </div>
          </div>
          <div className="text-right">
            <span className="font-black text-black font-mono leading-none text-[26px]">
              {fmtAmt(effectiveTotalForBox)}
            </span>
            <span className="font-bold text-black ml-1.5 text-[13px]">บาท / THB</span>
          </div>
        </div>

        {bill.debt_installment_due > 0 && (
          <div className="border border-black bg-neutral-50 text-black rounded px-3 py-1.5 mb-1.5 text-[10.5px] leading-snug">
            <span className="font-bold">สรุปยอดค้าง / Debt Balance Summary: </span>
            <span className="font-mono">
              ยกมา / Prev: {fmtAmt(bill.debt_balance_before)} | หักรอบนี้ / Deducted: -{fmtAmt(bill.debt_installment_due)} | คงเหลือ / Balance: {fmtAmt(bill.debt_balance_after)} บาท / THB
            </span>
          </div>
        )}

        {/* Zone 2: Bank Full-Width Top + QR + Concise Proof Note */}
        <div className="bg-white border border-black rounded text-black px-3 py-2 mb-1.5">
          <div className="border-b border-black pb-1.5 mb-1.5 flex flex-wrap justify-between items-baseline gap-2 text-[13.5px]">
            <div>
              <span className="font-bold">โอนเงิน: {displayBankName}</span>
              <span className="font-mono font-black text-[18px] tracking-wide ml-1.5">{bankAccNo}</span>
            </div>
            <div className="font-bold text-[12.5px]">
              ชื่อบัญชี: {bankAccName}
              {bill.contribution_after > 0 && (
                <span className="font-semibold text-[11.5px] ml-1">
                  (เงินระดมทุน {bill.contribution_after.toLocaleString()} ฿)
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3">
            {hasBankQr && (
              <div className="flex flex-col items-center shrink-0">
                <img
                  src={bankQrSrc}
                  alt="Bank Transfer QR"
                  crossOrigin="anonymous"
                  className="w-20 h-20 border border-black rounded bg-white p-0.5 object-contain"
                />
                <span className="font-bold mt-0.5 text-center leading-tight text-[9px] max-w-[82px]">
                  {bankQrNote}
                </span>
              </div>
            )}

            {hasLineQr && (
              <div className="flex flex-col items-center shrink-0">
                <img
                  src={lineQrSrc}
                  alt="LINE OA QR"
                  crossOrigin="anonymous"
                  className="w-20 h-20 border border-black rounded bg-white p-0.5 object-contain"
                />
                <span className="font-extrabold mt-0.5 text-center leading-tight text-[9px]">LINE OA</span>
              </div>
            )}

            <div className="flex-1 min-w-0 break-words space-y-0.5 text-[11.5px] leading-[1.4]">
              {renderedLineQrNoteLines.map((line, idx) => (
                <div
                  key={idx}
                  className={idx === 0 ? 'font-bold text-black' : 'text-[10.5px] font-normal text-neutral-800'}
                >
                  {idx === 0 ? `📌 ${line}` : line}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Zone 3: Centered Footer Policy */}
        <div className="border-t border-black pt-1 text-center break-words space-y-0.5 text-[11px] leading-[1.35]">
          {renderedInvoiceFooterLines.map((line, idx) => (
            <div
              key={idx}
              className={idx === 0 ? 'font-bold text-black' : 'text-[10px] font-normal text-neutral-800'}
            >
              {line}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export interface ConsolidatedInvoiceItem {
  room: Room;
  bill: BillCalculationResult;
  log?: MeterLog | null;
  priorUnpaid?: PriorUnpaidSummary;
}

export interface ConsolidatedInvoiceA5CardProps {
  ownerName: string;
  items: ConsolidatedInvoiceItem[];
  period: string;
  config: Partial<CondoConfig>;
  bankQrDataUrl?: string;
  lineQrDataUrl?: string;
  layout?: InvoiceImageLayout;
}

export const ConsolidatedInvoiceA5Card: React.FC<ConsolidatedInvoiceA5CardProps> = ({
  ownerName,
  items,
  period,
  config,
  bankQrDataUrl,
  lineQrDataUrl,
  layout = 'portrait',
}) => {
  const condoName = config.CONDO_NAME || 'นิติบุคคลอาคารชุด สมบูรณ์คอนโดทาวน์';
  const displayBankName = formatBankNameBilingual(config.BANK_NAME || 'ธนาคารกสิกรไทย');
  const bankAccNo = config.BANK_ACCOUNT_NO || '146-8-19743-6';
  const bankAccName = config.BANK_ACCOUNT_NAME || condoName;

  const dueDate = items[0]?.bill.due_date || '';
  const dueDayNum = Number(config.BILL_DUE_DAY) || 10;

  let grandTotal = 0;
  const rows = items.map(({ room, bill, log, priorUnpaid }) => {
    const priorTotal = priorUnpaid?.total || 0;
    const paySummary = getLogPaymentSummary(log, bill.total_amount);
    const isPartial = paySummary.status === 'partial';
    const roomEffectiveTotal = isPartial
      ? Number((paySummary.remainingAmount + priorTotal).toFixed(2))
      : Number((bill.total_amount + priorTotal).toFixed(2));
    grandTotal += roomEffectiveTotal;

    const waterAndWaste = Number((bill.water_amount + bill.wastewater_amount).toFixed(2));
    const extrasAndArrears = Number(
      (
        bill.special_items +
        (bill.late_fee || 0) +
        bill.outstanding_balance +
        bill.debt_installment_due +
        priorTotal -
        bill.contribution_deducted -
        bill.common_fee_prepaid_deducted -
        bill.owner_advance_deducted -
        bill.prepaid_deducted -
        (isPartial ? paySummary.paidAmount : 0)
      ).toFixed(2)
    );

    const subNotes: string[] = [];
    if ((bill.late_fee || 0) > 0) subNotes.push(`ค่าปรับ / Late Fee +${bill.late_fee.toLocaleString()}`);
    if (bill.outstanding_balance > 0) subNotes.push(`ค้างยกมา / Arrears +${bill.outstanding_balance.toLocaleString()}`);
    if (priorUnpaid && priorUnpaid.items.length > 0) {
      priorUnpaid.items.forEach((pu) => {
        subNotes.push(`ค้างรอบ ${pu.period} / Unpaid: +${pu.remainingAmount.toLocaleString()}`);
      });
    }
    if (bill.special_items !== 0) {
      subNotes.push(
        `${bill.special_items_note || 'รายการพิเศษ / Extra'} (${bill.special_items > 0 ? '+' : ''}${bill.special_items.toLocaleString()})`
      );
    }
    if (bill.contribution_deducted > 0) subNotes.push(`หักเงินระดมทุน / Fundraising -${bill.contribution_deducted.toLocaleString()}`);
    if (bill.common_fee_prepaid_deducted > 0) {
      subNotes.push(`หักส่วนกลางล่วงหน้า / CF Prepaid -${bill.common_fee_prepaid_deducted.toLocaleString()}`);
    }
    if (bill.owner_advance_deducted > 0) {
      subNotes.push(`หักเงินสำรองจ่าย / Owner Advance -${bill.owner_advance_deducted.toLocaleString()}`);
    }
    if (bill.prepaid_deducted > 0) subNotes.push(`หักเงินฝาก / Deposit -${bill.prepaid_deducted.toLocaleString()}`);
    if (bill.debt_installment_due > 0) {
      subNotes.push(
        `ชำระหักยอดค้าง / Debt Deduction +${bill.debt_installment_due.toLocaleString()} (คงเหลือ / Bal ${bill.debt_balance_after.toLocaleString()})`
      );
    }
    if (isPartial) subNotes.push(`จ่ายแล้ว / Paid -${paySummary.paidAmount.toLocaleString()}`);

    return {
      room,
      bill,
      waterAndWaste,
      extrasAndArrears,
      roomEffectiveTotal,
      subNotes,
    };
  });

  const showLineQr = config.SHOW_PRINT_LINE_QR !== 'false';
  const bankQrSrc = bankQrDataUrl || config.BANK_QR_IMAGE_URL || '';
  const lineQrSrc = lineQrDataUrl || config.LINE_QR_IMAGE_URL || '';
  const bankQrNote = config.BANK_QR_NOTE || 'สแกนจ่ายค่าห้อง';
  const hasBankQr = !!bankQrSrc;
  const hasLineQr = showLineQr && !!lineQrSrc;

  const rawLineQrNote = (config.LINE_QR_NOTE || '').trim() || DEFAULT_LINE_QR_NOTE;
  const renderedLineQrNoteLines = splitNoteLines(renderDynamicInvoiceNote(rawLineQrNote, dueDayNum, dueDate));
  const rawInvoiceFooterNote = (config.INVOICE_FOOTER_NOTE || '').trim() || DEFAULT_INVOICE_FOOTER_NOTE;
  const renderedInvoiceFooterLines = splitNoteLines(
    renderDynamicInvoiceNote(rawInvoiceFooterNote, dueDayNum, dueDate)
  );

  if (layout === 'portrait') {
    return (
      <div
        className="w-[480px] bg-white text-black px-5 py-4 border-2 border-black flex flex-col justify-between box-border font-sans"
        style={{ minHeight: '686px' }}
      >
        {/* TOP CONTENT */}
        <div>
          {/* Header */}
          <div className="flex justify-between items-start border-b-2 border-black pb-2 mb-2 gap-2">
            <div className="min-w-0">
              <div className="font-extrabold text-black leading-tight text-[17px]">{condoName}</div>
              <div className="font-bold text-neutral-800 text-[11px] mt-0.5">
                ใบแจ้งหนี้รวม {items.length} ห้องชุด / CONSOLIDATED INVOICE
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="font-extrabold text-black border-[1.5px] border-black rounded bg-neutral-100 inline-block leading-tight text-[15px] px-2.5 py-0.5">
                {items.length} ห้อง / Rooms
              </div>
              <div className="text-neutral-700 mt-0.5 text-[10.5px] font-semibold">
                {ownerName || 'ท่านเจ้าของร่วม'}
              </div>
            </div>
          </div>

          {/* Period & Due Date Strip */}
          <div className="flex justify-between items-center border-[1.5px] border-black bg-neutral-100 rounded px-2.5 py-1.5 mb-2.5 text-[12.5px] text-black">
            <div>
              <b>รอบบิล / Period:</b> {period}
            </div>
            <div>
              <b>ครบกำหนด / Due:</b> <u className="font-bold">{dueDate}</u>
            </div>
          </div>

          {/* Stacked Per-Room Cards */}
          <div className="space-y-2 mb-2.5">
            {rows.map((r) => (
              <div key={r.room.room_no} className="border border-black rounded p-2.5 bg-white">
                <div className="flex justify-between items-baseline gap-2">
                  <span className="text-[14px] font-extrabold text-black">
                    ห้อง / Room {r.bill.bill_room_no || r.bill.formatted_room}
                  </span>
                  <span className="text-[14px] font-mono font-black text-black whitespace-nowrap">
                    {fmtAmt(r.roomEffectiveTotal)} บาท / THB
                  </span>
                </div>
                <div className="text-[11.5px] text-neutral-800 mt-1">
                  มิเตอร์ / Meter:{' '}
                  <span className="font-mono font-semibold">
                    {r.bill.prev_meter}➔{r.bill.curr_meter}
                  </span>{' '}
                  ({r.bill.units_used} หน่วย / Units)
                </div>
                <div className="text-[11.5px] text-neutral-800 mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5">
                  <span>น้ำ+บำบัด / Water: {fmtAmt(r.waterAndWaste)}</span>
                  <span>| ส่วนกลาง / Common: {fmtAmt(r.bill.common_fee)}</span>
                </div>
                {(r.subNotes.length > 0 || r.extrasAndArrears !== 0) && (
                  <div className="text-[11px] font-semibold text-black border-t border-dotted border-neutral-400 pt-1 mt-1">
                    {r.subNotes.length > 0
                      ? r.subNotes.join(' | ')
                      : `รายการเพิ่มเติม/ค้าง / Extra & Arrears: ${r.extrasAndArrears > 0 ? '+' : ''}${fmtAmt(r.extrasAndArrears)}`}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* BOTTOM 3 ZONES */}
        <div>
          {/* Zone 1: Grand Total Box */}
          <div className="border-2 border-black bg-neutral-100 text-black rounded flex justify-between items-center px-3 py-2 mb-2">
            <div>
              <div className="font-extrabold text-black leading-tight text-[14px]">
                ยอดรวมทุกห้อง ({items.length} ห้อง)
              </div>
              <div className="font-bold text-neutral-700 leading-tight text-[10px]">
                TOTAL AMOUNT DUE ({items.length} ROOMS)
              </div>
            </div>
            <div className="text-right">
              <span className="font-black text-black font-mono leading-none text-[24px]">
                {fmtAmt(grandTotal)}
              </span>
              <span className="font-bold text-black ml-1 text-[11.5px]">บาท / THB</span>
            </div>
          </div>

          {/* Zone 2: Stacked Bold Bank Transfer Info + QR + Proof Note */}
          <div className="bg-white border border-black rounded text-black px-3 py-2 mb-1.5">
            <div className="border-b border-black pb-1.5 mb-2 space-y-0.5">
              <div className="text-[13.5px] font-bold leading-tight">โอน / Transfer: {displayBankName}</div>
              <div className="font-mono font-black text-[19px] tracking-wide leading-tight">{bankAccNo}</div>
              <div className="text-[13px] font-bold leading-tight break-words">{bankAccName}</div>
            </div>

            <div className="flex items-center gap-2.5">
              {hasBankQr && (
                <div className="flex flex-col items-center shrink-0">
                  <img
                    src={bankQrSrc}
                    alt="Bank Transfer QR"
                    crossOrigin="anonymous"
                    className="w-20 h-20 border border-black rounded bg-white p-0.5 object-contain"
                  />
                  <span className="font-bold mt-0.5 text-center leading-tight text-[8.5px] max-w-[80px] truncate">
                    {bankQrNote}
                  </span>
                </div>
              )}

              {hasLineQr && (
                <div className="flex flex-col items-center shrink-0">
                  <img
                    src={lineQrSrc}
                    alt="LINE OA QR"
                    crossOrigin="anonymous"
                    className="w-20 h-20 border border-black rounded bg-white p-0.5 object-contain"
                  />
                  <span className="font-extrabold mt-0.5 text-center leading-tight text-[9px]">LINE OA</span>
                </div>
              )}

              <div className="flex-1 min-w-0 break-words space-y-0.5 text-[11.5px] leading-[1.35]">
                {renderedLineQrNoteLines.map((line, idx) => (
                  <div
                    key={idx}
                    className={idx === 0 ? 'font-bold text-black' : 'text-[10.5px] font-normal text-neutral-800'}
                  >
                    {idx === 0 ? `📌 ${line}` : line}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Zone 3: Centered Footer Policy */}
          <div className="border-t border-black pt-1 text-center break-words space-y-0.5 text-[11px] leading-[1.3]">
            {renderedInvoiceFooterLines.map((line, idx) => (
              <div
                key={idx}
                className={idx === 0 ? 'font-bold text-black' : 'text-[10px] font-normal text-neutral-800'}
              >
                {line}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="w-[794px] bg-white text-black px-6 py-5 border-2 border-black flex flex-col justify-between box-border font-sans"
      style={{ minHeight: '556px' }}
    >
      {/* TOP CONTENT */}
      <div>
        {/* Header */}
        <div className="flex justify-between items-start border-b-2 border-black pb-2 mb-2.5">
          <div>
            <div className="font-extrabold text-black leading-tight text-[21px]">{condoName}</div>
            <div className="font-bold text-neutral-800 text-[12.5px] mt-0.5">
              ใบแจ้งหนี้รวม {items.length} ห้องชุด / CONSOLIDATED INVOICE
            </div>
          </div>
          <div className="text-right">
            <div className="font-extrabold text-black border-[1.5px] border-black rounded bg-neutral-100 inline-block leading-tight text-[17px] px-3 py-1">
              รวม {items.length} ห้อง / Rooms
            </div>
            <div className="text-neutral-700 mt-1 text-[11.5px] font-semibold">
              ผู้รับ / Resident: {ownerName || 'ท่านเจ้าของร่วม'}
            </div>
          </div>
        </div>

        {/* Period & Due Date Strip */}
        <div className="flex justify-between items-center border-[1.5px] border-black bg-neutral-100 rounded px-3 py-1.5 mb-2.5 text-[13px] text-black">
          <div>
            <b>รอบบิล / Period:</b> {period}
          </div>
          <div>
            <b>ครบกำหนดชำระ / Due Date:</b> <u className="font-bold">{dueDate}</u>
          </div>
        </div>

        {/* Consolidated Per-Room Breakdown Table */}
        <table className="w-full border-collapse mb-2.5 text-black text-[12px] border border-black">
          <thead>
            <tr className="bg-neutral-200 border-b-[1.5px] border-black font-bold">
              <th className="py-1.5 px-2 text-left border-r border-neutral-400">ห้อง / Room</th>
              <th className="py-1.5 px-2 text-center border-r border-neutral-400">มิเตอร์ / Meter</th>
              <th className="py-1.5 px-2 text-right border-r border-neutral-400">ค่าน้ำ+บำบัด / Water</th>
              <th className="py-1.5 px-2 text-right border-r border-neutral-400">ส่วนกลาง / Common</th>
              <th className="py-1.5 px-2 text-right border-r border-neutral-400">ค้าง/ปรับ/อื่นๆ / Arrears</th>
              <th className="py-1.5 px-2 text-right">รวม / Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <React.Fragment key={r.room.room_no}>
                <tr className="border-b border-neutral-300">
                  <td className="py-1.5 px-2 font-bold border-r border-neutral-300 whitespace-nowrap">
                    {r.bill.bill_room_no || r.bill.formatted_room}
                  </td>
                  <td className="py-1.5 px-2 text-center font-mono border-r border-neutral-300 whitespace-nowrap text-[11px]">
                    {r.bill.prev_meter}➔{r.bill.curr_meter} ({r.bill.units_used} น./u)
                  </td>
                  <td className="py-1.5 px-2 text-right font-mono border-r border-neutral-300 whitespace-nowrap">
                    {fmtAmt(r.waterAndWaste)}
                  </td>
                  <td className="py-1.5 px-2 text-right font-mono border-r border-neutral-300 whitespace-nowrap">
                    {fmtAmt(r.bill.common_fee)}
                  </td>
                  <td className="py-1.5 px-2 text-right font-mono border-r border-neutral-300 whitespace-nowrap">
                    {r.extrasAndArrears === 0
                      ? '-'
                      : r.extrasAndArrears > 0
                      ? `+${fmtAmt(r.extrasAndArrears)}`
                      : fmtAmt(r.extrasAndArrears)}
                  </td>
                  <td className="py-1.5 px-2 text-right font-mono font-bold whitespace-nowrap">
                    {fmtAmt(r.roomEffectiveTotal)}
                  </td>
                </tr>
                {r.subNotes.length > 0 && (
                  <tr className="border-b border-neutral-300 bg-neutral-50 text-[10.5px] text-neutral-800">
                    <td colSpan={6} className="py-0.5 px-3">
                      ↳ ห้อง / Room {r.bill.bill_room_no || r.bill.formatted_room}: {r.subNotes.join(' | ')}
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {/* BOTTOM 3 ZONES */}
      <div>
        {/* Zone 1: Grand Total Box */}
        <div className="border-2 border-black bg-neutral-100 text-black rounded flex justify-between items-center px-3.5 py-2 mb-2">
          <div>
            <div className="font-extrabold text-black leading-tight text-[15px]">
              ยอดรวมทุกห้องที่ต้องชำระทั้งสิ้น ({items.length} ห้อง)
            </div>
            <div className="font-bold text-neutral-700 leading-tight text-[10.5px]">TOTAL AMOUNT DUE</div>
          </div>
          <div className="text-right">
            <span className="font-black text-black font-mono leading-none text-[26px]">
              {fmtAmt(grandTotal)}
            </span>
            <span className="font-bold text-black ml-1.5 text-[13px]">บาท / THB</span>
          </div>
        </div>

        {/* Zone 2: Bank Full-Width Top + QR + Concise Proof Note */}
        <div className="bg-white border border-black rounded text-black px-3 py-2 mb-1.5">
          <div className="border-b border-black pb-1.5 mb-1.5 flex flex-wrap justify-between items-baseline gap-2 text-[13.5px]">
            <div>
              <span className="font-bold">โอนเงิน / Transfer: {displayBankName}</span>
              <span className="font-mono font-black text-[18px] tracking-wide ml-1.5">{bankAccNo}</span>
            </div>
            <div className="font-bold text-[12.5px]">ชื่อบัญชี / A/C Name: {bankAccName}</div>
          </div>

          <div className="flex items-center gap-3">
            {hasBankQr && (
              <div className="flex flex-col items-center shrink-0">
                <img
                  src={bankQrSrc}
                  alt="Bank Transfer QR"
                  crossOrigin="anonymous"
                  className="w-20 h-20 border border-black rounded bg-white p-0.5 object-contain"
                />
                <span className="font-bold mt-0.5 text-center leading-tight text-[9px] max-w-[82px]">
                  {bankQrNote}
                </span>
              </div>
            )}

            {hasLineQr && (
              <div className="flex flex-col items-center shrink-0">
                <img
                  src={lineQrSrc}
                  alt="LINE OA QR"
                  crossOrigin="anonymous"
                  className="w-20 h-20 border border-black rounded bg-white p-0.5 object-contain"
                />
                <span className="font-extrabold mt-0.5 text-center leading-tight text-[9px]">LINE OA</span>
              </div>
            )}

            <div className="flex-1 min-w-0 break-words space-y-0.5 text-[11.5px] leading-[1.4]">
              {renderedLineQrNoteLines.map((line, idx) => (
                <div
                  key={idx}
                  className={idx === 0 ? 'font-bold text-black' : 'text-[10.5px] font-normal text-neutral-800'}
                >
                  {idx === 0 ? `📌 ${line}` : line}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Zone 3: Centered Footer Policy */}
        <div className="border-t border-black pt-1 text-center break-words space-y-0.5 text-[11px] leading-[1.35]">
          {renderedInvoiceFooterLines.map((line, idx) => (
            <div
              key={idx}
              className={idx === 0 ? 'font-bold text-black' : 'text-[10px] font-normal text-neutral-800'}
            >
              {line}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
