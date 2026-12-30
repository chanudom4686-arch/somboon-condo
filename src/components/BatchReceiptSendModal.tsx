'use client';

// Batch Receipt Image Generator & LINE Push Modal
// Version 2.37 - Pack Multi-Room Receipts per Owner (<=5 bubbles/Push), Add 0-Quota Save Mode & Live LINE Quota Display

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { Room, MeterLog, CondoConfig } from '@/types/condo';
import {
  formatRoomNo,
  formatBillRoomNo,
  calculateBillWithAutoLateFee,
  generateBillReceiptNo,
  getPrintableCustomItems,
} from '@/utils/billing';
import { DEFAULT_LINE_TEMPLATES, renderTemplatePrimaryText } from '@/utils/lineTemplates';
import { createClient } from '@/utils/supabase/client';
import { toPng } from 'html-to-image';

interface BatchReceiptSendModalProps {
  rooms: Room[];
  logMap: Record<string, MeterLog>;
  config: Partial<CondoConfig>;
  period: string;
  initialFilterMode?: 'unsent' | 'all';
  preselectedRoomNos?: string[];
  onClose: () => void;
  onSuccess: () => void;
}

export const BatchReceiptSendModal: React.FC<BatchReceiptSendModalProps> = ({
  rooms,
  logMap,
  config,
  period,
  initialFilterMode = 'unsent',
  preselectedRoomNos,
  onClose,
  onSuccess,
}) => {
  const supabase = createClient();
  const hiddenReceiptRef = useRef<HTMLDivElement>(null);

  const condoName = config.CONDO_NAME || 'สมบูรณ์คอนโดทาวน์ (674)';

  // All paid rooms
  const paidRooms = rooms.filter((r) => !!logMap[r.room_no]?.is_paid);

  // Filter mode inside modal: 'unsent' (only paid rooms without receipt sent) or 'all'
  const [filterMode, setFilterMode] = useState<'unsent' | 'all'>(initialFilterMode);

  const isRoomReceiptSent = (roomNo: string) => {
    const log = logMap[roomNo];
    if (!log) return false;
    return log.followup_status === 'receipt_sent' || (!!log.slip_url && log.slip_url.includes('receipt'));
  };

  // Eligible rooms based on filter
  const displayedRooms = paidRooms.filter((r) => {
    if (filterMode === 'unsent') {
      return !isRoomReceiptSent(r.room_no);
    }
    return true;
  });

  // Selected room numbers to send
  const [selectedRoomNos, setSelectedRoomNos] = useState<string[]>(() => {
    if (preselectedRoomNos && preselectedRoomNos.length > 0) {
      return preselectedRoomNos;
    }
    // By default, select all displayed rooms that HAVE line_user_id
    return displayedRooms.filter((r) => !!r.line_user_id).map((r) => r.room_no);
  });

  // Sending state & progress
  const [isSending, setIsSending] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number; currentRoom: string } | null>(null);
  const [sendLogs, setSendLogs] = useState<Array<{ roomNo: string; success: boolean; message: string }>>([]);
  const [isFinished, setIsFinished] = useState(false);
  const [totalPushCallsSent, setTotalPushCallsSent] = useState(0);
  const [lastRunMode, setLastRunMode] = useState<'push' | 'save_only'>('push');

  // Live LINE quota state
  const [quotaInfo, setQuotaInfo] = useState<{
    limit: number | null;
    used: number;
    remaining: number | null;
    type: string;
  } | null>(null);
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [quotaError, setQuotaError] = useState<string | null>(null);

  // Active room currently rendering in hidden receipt DOM
  const [renderRoom, setRenderRoom] = useState<Room | null>(null);

  const fetchLineQuota = useCallback(async () => {
    setQuotaLoading(true);
    setQuotaError(null);
    try {
      const res = await fetch('/api/line/quota', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setQuotaInfo(null);
        setQuotaError(data?.error || 'ไม่สามารถตรวจสอบโควต้า LINE ได้');
      } else {
        setQuotaInfo({
          limit: data.limit ?? null,
          used: Number(data.used) || 0,
          remaining: data.remaining ?? null,
          type: data.type || 'limited',
        });
      }
    } catch {
      setQuotaInfo(null);
      setQuotaError('ไม่สามารถตรวจสอบโควต้า LINE ได้');
    } finally {
      setQuotaLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLineQuota();
  }, [fetchLineQuota]);

  const calcPushCallsForImages = (imgCount: number, hasCaption = true) => {
    if (imgCount <= 0) return 0;
    const firstChunkCap = hasCaption ? 4 : 5;
    if (imgCount <= firstChunkCap) return 1;
    return 1 + Math.ceil((imgCount - firstChunkCap) / 5);
  };

  // Group selected rooms that have LINE ID by owner to compute exact Push quota cost
  const pushSummary = useMemo(() => {
    const groups = new Map<string, Room[]>();
    let linkedSelectedCount = 0;
    for (const r of rooms) {
      if (!selectedRoomNos.includes(r.room_no)) continue;
      const uid = (r.line_user_id || '').trim();
      if (!uid) continue;
      linkedSelectedCount++;
      const list = groups.get(uid) || [];
      list.push(r);
      groups.set(uid, list);
    }
    let estimatedPushCalls = 0;
    groups.forEach((groupRooms) => {
      estimatedPushCalls += calcPushCallsForImages(groupRooms.length, true);
    });
    const savedQuotaCount = Math.max(0, linkedSelectedCount - estimatedPushCalls);
    return { groups, linkedSelectedCount, estimatedPushCalls, savedQuotaCount };
  }, [rooms, selectedRoomNos]);

  const toggleRoom = (roomNo: string) => {
    setSelectedRoomNos((prev) =>
      prev.includes(roomNo) ? prev.filter((r) => r !== roomNo) : [...prev, roomNo]
    );
  };

  const selectAllLinked = () => {
    const validRooms = displayedRooms.filter((r) => !!r.line_user_id).map((r) => r.room_no);
    setSelectedRoomNos(validRooms);
  };

  const selectAll = () => {
    setSelectedRoomNos(displayedRooms.map((r) => r.room_no));
  };

  const deselectAll = () => {
    setSelectedRoomNos([]);
  };

  const renderUploadAndRecordRoom = async (targetRoom: Room, pushToLine: boolean) => {
    const log = logMap[targetRoom.room_no];
    const bill = calculateBillWithAutoLateFee(targetRoom, log, period, config, null).bill;

    const receiptNo = generateBillReceiptNo(targetRoom.room_no, period, 1);
    const paidMethod =
      log?.paid_type === 'หักจากเงินฝากล่วงหน้า'
        ? 'หักจากเงินฝากล่วงหน้า (Prepaid Deposit)'
        : log?.paid_type === 'cash' || log?.paid_type === 'เงินสด'
        ? 'เงินสด (Cash)'
        : 'โอนเงินเข้าบัญชีธนาคาร (Bank Transfer)';

    // 1. Set renderRoom to update hidden receipt DOM
    setRenderRoom(targetRoom);
    // Wait 120ms for React DOM to paint
    await new Promise((resolve) => setTimeout(resolve, 120));

    if (!hiddenReceiptRef.current) {
      throw new Error('Receipt DOM element not ready');
    }

    // 2. Render DOM to PNG dataUrl (Retina 2.5x for crystal-clear mobile viewing)
    const dataUrl = await toPng(hiddenReceiptRef.current, {
      cacheBust: true,
      pixelRatio: 2.5,
      quality: 1,
      backgroundColor: '#ffffff',
    });

    const blobRes = await fetch(dataUrl);
    const blob = await blobRes.blob();

    // 3. Upload to Supabase Storage
    const receiptNoClean = receiptNo.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filePath = `receipts/${receiptNoClean}_${Date.now()}.png`;

    const { data: uploadData, error: uploadErr } = await supabase.storage
      .from('slips')
      .upload(filePath, blob, {
        contentType: 'image/png',
        upsert: true,
      });

    if (uploadErr) throw uploadErr;

    const { data: urlData } = supabase.storage.from('slips').getPublicUrl(uploadData.path);
    const publicReceiptUrl = urlData.publicUrl;

    // 4. Update meter_logs with slip_url and followup_status: 'receipt_sent'
    await supabase
      .from('meter_logs')
      .update({
        slip_url: publicReceiptUrl,
        followup_status: 'receipt_sent',
        followup_note: pushToLine
          ? new Date().toISOString()
          : `saved_no_push|${new Date().toISOString()}`,
      })
      .eq('period', period)
      .eq('room_no', targetRoom.room_no);

    return { targetRoom, log, bill, receiptNo, paidMethod, publicReceiptUrl };
  };

  const handleRunBatch = async (pushToLine: boolean) => {
    if (selectedRoomNos.length === 0) {
      alert('กรุณาเลือกห้องชุดที่ต้องการดำเนินการอย่างน้อย 1 ห้อง');
      return;
    }

    const roomsToProcess = pushToLine
      ? rooms.filter((r) => selectedRoomNos.includes(r.room_no) && !!r.line_user_id?.trim())
      : rooms.filter((r) => selectedRoomNos.includes(r.room_no));

    if (roomsToProcess.length === 0) {
      alert(
        'ไม่มีห้องที่ผูก LINE ในรายการที่เลือก (หากต้องการสร้างรูปเก็บไว้โดยไม่ส่ง Push ให้กดปุ่ม "สร้างรูปเก็บไว้ 0 โควต้า")'
      );
      return;
    }

    if (
      pushToLine &&
      quotaInfo &&
      quotaInfo.remaining !== null &&
      pushSummary.estimatedPushCalls > quotaInfo.remaining
    ) {
      const ok = window.confirm(
        `⚠️ โควต้า LINE คงเหลือ ${quotaInfo.remaining} ข้อความ อาจไม่พอสำหรับส่ง ${pushSummary.estimatedPushCalls} Push\n\nแนะนำให้กดยกเลิกแล้วใช้ปุ่ม "สร้างรูปเก็บไว้ (0 โควต้า)" แทน หรือยืนยันส่งเท่าที่ส่งได้ต่อหรือไม่?`
      );
      if (!ok) return;
    }

    setIsSending(true);
    setIsFinished(false);
    setSendLogs([]);
    setTotalPushCallsSent(0);
    setLastRunMode(pushToLine ? 'push' : 'save_only');

    const results: Array<{ roomNo: string; success: boolean; message: string }> = [];
    let pushCallsTotal = 0;
    let processedCount = 0;

    if (!pushToLine) {
      // 0-Quota Mode: generate & upload PNGs for webhook "ใบเสร็จ" reply without pushing
      for (const targetRoom of roomsToProcess) {
        processedCount++;
        setProgress({
          current: processedCount,
          total: roomsToProcess.length,
          currentRoom: formatRoomNo(targetRoom.room_no),
        });
        try {
          await renderUploadAndRecordRoom(targetRoom, false);
          results.push({
            roomNo: targetRoom.room_no,
            success: true,
            message: 'สร้างรูปเก็บไว้แล้ว (0 โควต้า)',
          });
        } catch (err: any) {
          console.error(`Save receipt error for room ${targetRoom.room_no}:`, err);
          results.push({
            roomNo: targetRoom.room_no,
            success: false,
            message: err?.message || 'เกิดข้อผิดพลาดในการสร้างรูป',
          });
        }
        setSendLogs([...results]);
      }
    } else {
      // Packed Push Mode: group rooms by line_user_id and send <= 5 message objects per Push
      const groupedMap = new Map<string, Room[]>();
      for (const r of roomsToProcess) {
        const uid = (r.line_user_id || '').trim();
        if (!uid) continue;
        const list = groupedMap.get(uid) || [];
        list.push(r);
        groupedMap.set(uid, list);
      }

      const groupEntries = Array.from(groupedMap.entries());
      for (const [lineUserId, groupRooms] of groupEntries) {
        const uploadedItems: Array<{
          targetRoom: Room;
          log: MeterLog | undefined;
          bill: ReturnType<typeof calculateBillWithAutoLateFee>['bill'];
          receiptNo: string;
          paidMethod: string;
          publicReceiptUrl: string;
        }> = [];

        for (const targetRoom of groupRooms) {
          processedCount++;
          setProgress({
            current: processedCount,
            total: roomsToProcess.length,
            currentRoom: formatRoomNo(targetRoom.room_no),
          });
          try {
            const item = await renderUploadAndRecordRoom(targetRoom, true);
            uploadedItems.push(item);
          } catch (err: any) {
            console.error(`Batch render receipt error for room ${targetRoom.room_no}:`, err);
            results.push({
              roomNo: targetRoom.room_no,
              success: false,
              message: err?.message || 'เกิดข้อผิดพลาดในการสร้างรูป',
            });
            setSendLogs([...results]);
          }
        }

        if (uploadedItems.length === 0) continue;

        try {
          let captionText = '';
          if (uploadedItems.length === 1) {
            const single = uploadedItems[0];
            const isDepositSettlement = single.log?.paid_type === 'หักจากเงินฝากล่วงหน้า';
            const isCash =
              !isDepositSettlement &&
              (single.log?.paid_type === 'cash' || single.log?.paid_type === 'เงินสด');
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
            const paidDateObj = single.log?.paid_timestamp
              ? new Date(single.log.paid_timestamp)
              : new Date();
            const paidDateTh = paidDateObj.toLocaleDateString('th-TH', {
              timeZone: 'Asia/Bangkok',
            });
            const paidDateEn = paidDateObj.toLocaleDateString('en-GB', {
              timeZone: 'Asia/Bangkok',
            });
            captionText = renderTemplatePrimaryText(
              config.LINE_RECEIPT_CAPTION,
              DEFAULT_LINE_TEMPLATES.LINE_RECEIPT_CAPTION.defaultBubbles,
              {
                condo_name: condoName,
                room_no: formatBillRoomNo(single.targetRoom.room_no),
                period,
                receipt_no: single.receiptNo,
                paid_amount: single.bill.total_amount.toLocaleString('th-TH', {
                  minimumFractionDigits: 2,
                }),
                payment_date: paidDateTh,
                payment_date_th: paidDateTh,
                payment_date_en: paidDateEn,
                payment_method: single.paidMethod,
                payment_method_th: paymentMethodTh,
                payment_method_en: paymentMethodEn,
                payment_status_th: '✅ ชำระครบแล้ว',
                payment_status_en: '✅ Paid in Full',
                partial_note: '',
              }
            );
          } else {
            const groupTotal = uploadedItems.reduce(
              (sum, x) => sum + x.bill.total_amount,
              0
            );
            const itemLines = uploadedItems.map(
              (x) =>
                `• ห้อง ${formatBillRoomNo(x.targetRoom.room_no)} — ${x.bill.total_amount.toLocaleString('th-TH', {
                  minimumFractionDigits: 2,
                })} บ. (${x.receiptNo})`
            );
            captionText = [
              `🧾 ใบเสร็จรับเงินรวม ${uploadedItems.length} ห้อง / Official Receipts (${uploadedItems.length} Rooms)`,
              `${condoName} • รอบบิล / Period: ${period}`,
              '',
              ...itemLines,
              '',
              `💰 ยอดรับชำระรวมทั้งหมด / Grand Total: ${groupTotal.toLocaleString('th-TH', {
                minimumFractionDigits: 2,
              })} บาท (THB)`,
              `✅ ชำระครบแล้ว / Paid in Full • ขอบพระคุณครับ 🙏`,
            ].join('\n');
          }

          const pushRes = await fetch('/api/line/push', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mode: 'receipt_batch_images',
              lineUserId,
              period,
              roomNos: uploadedItems.map((x) => x.targetRoom.room_no),
              imageUrls: uploadedItems.map((x) => x.publicReceiptUrl),
              captionText,
            }),
          });

          const pushJson = await pushRes.json();
          if (!pushRes.ok || !pushJson.success) {
            throw new Error(pushJson.error || 'ส่ง LINE ไม่สำเร็จ');
          }

          const usedCalls = Number(pushJson.pushCallsUsed) || 1;
          pushCallsTotal += usedCalls;

          for (const item of uploadedItems) {
            results.push({
              roomNo: item.targetRoom.room_no,
              success: true,
              message:
                uploadedItems.length > 1
                  ? `ส่งแบบแพ็กรวมแล้ว (${usedCalls} Push / ${uploadedItems.length} ห้อง)`
                  : 'ส่งรูปใบเสร็จเข้า LINE สำเร็จ',
            });
          }
        } catch (err: any) {
          console.error('Batch packed push error:', err);
          for (const item of uploadedItems) {
            results.push({
              roomNo: item.targetRoom.room_no,
              success: false,
              message: `${err?.message || 'ส่ง LINE ไม่สำเร็จ'} (บันทึกรูปไว้แล้ว)`,
            });
          }
        }

        setSendLogs([...results]);
      }
    }

    setRenderRoom(null);
    setTotalPushCallsSent(pushCallsTotal);
    setIsSending(false);
    setIsFinished(true);
    fetchLineQuota();
    onSuccess();
  };

  const successCount = sendLogs.filter((l) => l.success).length;
  const failCount = sendLogs.filter((l) => !l.success).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3 overflow-y-auto">
      <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="shrink-0 bg-slate-900 text-white px-5 py-3.5 flex justify-between items-center">
          <div className="flex items-center gap-2">
            <span className="text-xl">📲</span>
            <div>
              <h2 className="font-bold text-sm sm:text-base">ส่งรูปใบเสร็จรับเงินเข้า LINE ลูกบ้าน (รอบบิล {period})</h2>
              <p className="text-xs text-slate-400">
                ระบบสร้างรูปใบเสร็จ PNG สองภาษา 2 ภาษา อัตโนมัติและส่งตรงเข้าแชทลูกบ้าน
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isSending}
            className="text-slate-400 hover:text-white p-1 rounded-full text-lg leading-none disabled:opacity-30"
          >
            ✕
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 overflow-y-auto space-y-3.5 text-xs flex-1 min-h-0">
          {/* Live LINE Quota Banner */}
          <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-slate-700 font-semibold">
              <span>📊 โควต้า LINE เดือนนี้:</span>
              {quotaLoading ? (
                <span className="text-slate-400">กำลังตรวจสอบ...</span>
              ) : quotaInfo && quotaInfo.limit !== null ? (
                <span className="font-mono">
                  ใช้ไป <b className="text-slate-900">{quotaInfo.used}</b> / {quotaInfo.limit} • คงเหลือ{' '}
                  <b className={(quotaInfo.remaining ?? 0) < 30 ? 'text-rose-600' : 'text-emerald-700'}>
                    {quotaInfo.remaining}
                  </b>{' '}
                  ข้อความ
                </span>
              ) : quotaError ? (
                <span className="text-amber-700 text-[11px]">{quotaError}</span>
              ) : (
                <span className="text-emerald-700">ไม่จำกัด</span>
              )}
            </div>
            <button
              type="button"
              onClick={fetchLineQuota}
              disabled={quotaLoading || isSending}
              className="text-[11px] text-blue-600 hover:underline font-bold disabled:opacity-40 cursor-pointer"
            >
              รีเฟรช
            </button>
          </div>

          {quotaInfo &&
            quotaInfo.remaining !== null &&
            pushSummary.estimatedPushCalls > quotaInfo.remaining && (
              <div className="p-2.5 bg-amber-50 border border-amber-300 text-amber-900 rounded-xl text-[11px] font-bold">
                ⚠️ โควต้า LINE คงเหลือ ({quotaInfo.remaining}) ไม่พอสำหรับ {pushSummary.estimatedPushCalls} Push — แนะนำใช้ปุ่ม &quot;สร้างรูปเก็บไว้ (0 โควต้า)&quot; แทน
              </div>
            )}

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={isSending}
                onClick={() => {
                  setFilterMode('unsent');
                  const unsentRooms = paidRooms.filter((r) => !isRoomReceiptSent(r.room_no) && !!r.line_user_id);
                  setSelectedRoomNos(unsentRooms.map((r) => r.room_no));
                }}
                className={`px-3 py-1.5 rounded-xl font-bold transition flex items-center gap-1.5 ${
                  filterMode === 'unsent'
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>⚠️ เฉพาะห้องที่ยังไม่ส่ง</span>
                <span className="bg-white/20 px-1.5 py-0.2 rounded-full text-[10px]">
                  {paidRooms.filter((r) => !isRoomReceiptSent(r.room_no)).length}
                </span>
              </button>

              <button
                type="button"
                disabled={isSending}
                onClick={() => {
                  setFilterMode('all');
                  const allValid = paidRooms.filter((r) => !!r.line_user_id).map((r) => r.room_no);
                  setSelectedRoomNos(allValid);
                }}
                className={`px-3 py-1.5 rounded-xl font-bold transition flex items-center gap-1.5 ${
                  filterMode === 'all'
                    ? 'bg-blue-700 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>ทั้งหมดที่ชำระแล้ว</span>
                <span className="bg-white/20 px-1.5 py-0.2 rounded-full text-[10px]">{paidRooms.length}</span>
              </button>
            </div>

            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                disabled={isSending}
                onClick={selectAllLinked}
                className="text-emerald-700 hover:underline font-bold cursor-pointer"
              >
                เลือกที่มี LINE
              </button>
              <span className="text-slate-300">|</span>
              <button
                type="button"
                disabled={isSending}
                onClick={selectAll}
                className="text-blue-600 hover:underline font-bold cursor-pointer"
              >
                เลือกทั้งหมด
              </button>
              <span className="text-slate-300">|</span>
              <button
                type="button"
                disabled={isSending}
                onClick={deselectAll}
                className="text-slate-500 hover:underline font-bold cursor-pointer"
              >
                ล้าง
              </button>
            </div>
          </div>

          {/* Progress / Running View */}
          {isSending && progress && (
            <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-xl space-y-2">
              <div className="flex justify-between items-center text-blue-900 font-bold">
                <span className="flex items-center gap-1.5">
                  <span className="animate-spin inline-block">⏳</span>
                  <span>กำลังประมวลผล: ห้อง {progress.currentRoom}</span>
                </span>
                <span className="font-mono">
                  {progress.current} / {progress.total} ห้อง ({Math.round((progress.current / progress.total) * 100)}%)
                </span>
              </div>
              <div className="w-full bg-blue-200 rounded-full h-2.5 overflow-hidden">
                <div
                  className="bg-blue-600 h-2.5 rounded-full transition-all duration-300"
                  style={{ width: `${(progress.current / progress.total) * 100}%` }}
                />
              </div>
            </div>
          )}

          {/* Summary Banner after finish */}
          {isFinished && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-900 space-y-1">
              <div className="font-bold flex items-center gap-1.5 text-sm">
                <span>🎉</span>
                <span>
                  {lastRunMode === 'save_only'
                    ? 'สร้างรูปใบเสร็จเก็บไว้เสร็จสิ้นแล้ว!'
                    : 'ส่งรูปใบเสร็จเข้า LINE เสร็จสิ้นแล้ว!'}
                </span>
              </div>
              <div className="text-xs">
                สำเร็จ: <b className="text-emerald-700">{successCount}</b> ห้อง • ไม่สำเร็จ:{' '}
                <b className="text-rose-600">{failCount}</b> ห้อง • ใช้โควต้า LINE จริง:{' '}
                <b className="text-blue-700 font-mono">{totalPushCallsSent}</b> ข้อความ
              </div>
            </div>
          )}

          {/* Rooms Table / List */}
          <div className="border border-slate-200 rounded-xl overflow-hidden max-h-72 overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-100 text-slate-700 font-bold text-[11px] sticky top-0 z-10 border-b">
                <tr>
                  <th className="p-2 text-center w-8">
                    <input
                      type="checkbox"
                      disabled={isSending}
                      checked={
                        displayedRooms.length > 0 &&
                        selectedRoomNos.length >= displayedRooms.length &&
                        displayedRooms.every((r) => selectedRoomNos.includes(r.room_no))
                      }
                      onChange={(e) => (e.target.checked ? selectAll() : deselectAll())}
                    />
                  </th>
                  <th className="p-2">ห้องชุด</th>
                  <th className="p-2">เจ้าของร่วม</th>
                  <th className="p-2 text-right">ยอดชำระ</th>
                  <th className="p-2 text-center">สถานะ LINE</th>
                  <th className="p-2 text-center">สถานะใบเสร็จ</th>
                  {isFinished && <th className="p-2 text-center">ผลลัพธ์</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedRooms.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-6 text-center text-slate-400">
                      ไม่มีห้องชุดที่ตรงตามเงื่อนไข (ส่งรูปใบเสร็จครบทุกห้องแล้ว 🎉)
                    </td>
                  </tr>
                ) : (
                  displayedRooms.map((room) => {
                    const log = logMap[room.room_no];
                    const bill = calculateBillWithAutoLateFee(room, log, period, config, null).bill;
                    const isSelected = selectedRoomNos.includes(room.room_no);
                    const hasLine = !!room.line_user_id;
                    const isSent = isRoomReceiptSent(room.room_no);
                    const roomLog = sendLogs.find((l) => l.roomNo === room.room_no);

                    return (
                      <tr
                        key={room.room_no}
                        className={`hover:bg-slate-50 transition ${isSelected ? 'bg-blue-50/40' : ''}`}
                      >
                        <td className="p-2 text-center">
                          <input
                            type="checkbox"
                            disabled={isSending}
                            checked={isSelected}
                            onChange={() => toggleRoom(room.room_no)}
                          />
                        </td>
                        <td className="p-2 font-mono font-bold text-blue-700">
                          {formatRoomNo(room.room_no)}
                        </td>
                        <td className="p-2 truncate max-w-[120px]">
                          {room.owner_name || room.tenant_name || '-'}
                        </td>
                        <td className="p-2 text-right font-mono font-medium">
                          {bill.total_amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.
                        </td>
                        <td className="p-2 text-center">
                          {hasLine ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                              🟢 ผูก LINE แล้ว
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px]">
                              ⚠️ ยังไม่ผูก
                            </span>
                          )}
                        </td>
                        <td className="p-2 text-center">
                          {isSent ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                              ✅ ส่งแล้ว
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                              ⏳ ยังไม่ส่ง
                            </span>
                          )}
                        </td>
                        {isFinished && (
                          <td className="p-2 text-center text-[10px]">
                            {roomLog ? (
                              roomLog.success ? (
                                <span className="text-emerald-700 font-bold">✓ สำเร็จ</span>
                              ) : (
                                <span className="text-rose-600 font-bold" title={roomLog.message}>
                                  ✕ ล้มเหลว
                                </span>
                              )
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="shrink-0 bg-slate-50 px-5 py-3 border-t flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-slate-600 flex flex-wrap items-center gap-1.5">
            <span>
              เลือก <b className="text-blue-700 font-mono text-sm">{selectedRoomNos.length}</b> ห้อง • ส่ง LINE จริง{' '}
              <b className="text-emerald-700 font-mono text-sm">{pushSummary.estimatedPushCalls}</b> Push
            </span>
            {pushSummary.savedQuotaCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                ประหยัด {pushSummary.savedQuotaCount} โควต้า!
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isSending}
              onClick={onClose}
              className="px-3.5 py-2 border border-slate-300 rounded-xl font-bold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            >
              {isFinished ? 'ปิดหน้าต่าง' : 'ยกเลิก'}
            </button>

            {!isFinished && (
              <>
                <button
                  type="button"
                  disabled={isSending || selectedRoomNos.length === 0}
                  onClick={() => handleRunBatch(false)}
                  className="px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 disabled:opacity-40 font-bold rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                >
                  <span>🖼️</span>
                  <span>
                    {isSending && lastRunMode === 'save_only'
                      ? 'กำลังสร้างรูป...'
                      : 'สร้างรูปเก็บไว้ (0 โควต้า)'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isSending || pushSummary.linkedSelectedCount === 0}
                  onClick={() => handleRunBatch(true)}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                >
                  <span>📲</span>
                  <span>
                    {isSending && lastRunMode === 'push'
                      ? 'กำลังแพ็กและส่ง...'
                      : `แพ็กรวมและส่ง LINE (${pushSummary.estimatedPushCalls} Push)`}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* HIDDEN OFFSCREEN RECEIPT COMPONENT FOR toPng RENDERING (Official Web Layout, High DPI) */}
        <div style={{ position: 'absolute', left: '-9999px', top: '-9999px', width: '560px' }}>
          {renderRoom && (() => {
            const rLog = logMap[renderRoom.room_no];
            const rBill = calculateBillWithAutoLateFee(renderRoom, rLog, period, config, null).bill;
            const rReceiptNo = generateBillReceiptNo(renderRoom.room_no, period, 1);
            const rPaidMethod =
              rLog?.paid_type === 'หักจากเงินฝากล่วงหน้า'
                ? 'หักจากเงินฝากล่วงหน้า (Prepaid Deposit)'
                : rLog?.paid_type === 'cash' || rLog?.paid_type === 'เงินสด'
                ? 'เงินสด (Cash)'
                : 'โอนเงินเข้าบัญชีธนาคาร (Bank Transfer)';
            const rCustomItems = getPrintableCustomItems(rBill.special_items_note, rBill.special_items);
            const rPaidDateStr = rLog?.paid_timestamp
              ? new Date(rLog.paid_timestamp).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' })
              : new Date().toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' });

            return (
              <div
                ref={hiddenReceiptRef}
                style={{ width: '540px' }}
                className="bg-white border-2 border-black rounded-lg p-5 text-black text-xs space-y-2.5 shadow-sm"
              >
                {/* Header (Matching Official Web Printout) */}
                <div className="flex justify-between items-start border-b-2 border-black pb-2 mb-2">
                  <div>
                    <div className="font-bold text-base text-black">{condoName}</div>
                    <div className="text-[12px] font-bold text-black mt-0.5">
                      ใบเสร็จรับเงิน / RECEIPT
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-extrabold text-black text-base border-2 border-black px-2.5 py-0.5 rounded bg-neutral-100 inline-block font-mono">
                      ห้อง / Room {formatBillRoomNo(renderRoom.room_no)}
                    </div>
                    <div className="text-[11px] text-neutral-800 mt-1 font-mono">
                      เลขที่ / No: {rReceiptNo}
                    </div>
                    {renderRoom.owner_name?.trim() && (
                      <div className="text-[11px] font-bold text-black mt-0.5 truncate max-w-[230px] ml-auto">
                        {renderRoom.owner_name.trim()}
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
                    <span className="font-bold underline">{rPaidDateStr}</span>
                  </div>
                </div>

                {/* Meter Info Box */}
                <div className="border border-black rounded p-2 mb-2 bg-white text-xs text-black">
                  <div className="flex justify-between items-center">
                    <span>
                      เลขมิเตอร์น้ำ / Meter: <b>{rBill.prev_meter} ➔ {rBill.curr_meter}</b>
                    </span>
                    <span className="font-bold">ใช้น้ำ / Used: {rBill.units_used} หน่วย (Units)</span>
                  </div>
                </div>

                {/* Calculation Breakdown Table */}
                <table className="w-full text-xs mb-2 text-black border-collapse">
                  <tbody>
                    <tr className="border-b border-neutral-300">
                      <td className="py-1">1. ค่าน้ำประปา / Water Supply ({rBill.units_used} Units × {rBill.water_rate} ฿)</td>
                      <td className="text-right font-mono font-medium">{rBill.water_amount.toFixed(2)}</td>
                    </tr>
                    <tr className="border-b border-neutral-300">
                      <td className="py-1">2. ค่าบำบัดน้ำเสีย / Wastewater ({rBill.units_used} Units × {rBill.wastewater_rate} ฿)</td>
                      <td className="text-right font-mono font-medium">{rBill.wastewater_amount.toFixed(2)}</td>
                    </tr>
                    <tr className="border-b border-neutral-300">
                      <td className="py-1">3. ค่าส่วนกลาง / Common Area Fee</td>
                      <td className="text-right font-mono font-medium">{rBill.common_fee.toFixed(2)}</td>
                    </tr>
                    {rCustomItems.map((cItem, cIdx) => (
                      <tr key={cIdx} className="border-b border-neutral-300 font-semibold">
                        <td className="py-1">{cIdx + 4}. {cItem.label}</td>
                        <td className="text-right font-mono">{cItem.amount > 0 ? `+${cItem.amount.toFixed(2)}` : cItem.amount.toFixed(2)}</td>
                      </tr>
                    ))}
                    {rBill.late_fee > 0 && (
                      <tr className="border-b border-neutral-300 font-semibold text-rose-800">
                        <td className="py-1">เบี้ยปรับชำระล่าช้า / Late Payment Fee</td>
                        <td className="text-right font-mono">+{rBill.late_fee.toFixed(2)}</td>
                      </tr>
                    )}
                    {rBill.contribution_deducted > 0 && (
                      <tr className="border-b border-neutral-300 font-semibold text-blue-800">
                        <td className="py-1">★ หักเงินระดมทุน / Fundraising Credit</td>
                        <td className="text-right font-mono">-{rBill.contribution_deducted.toFixed(2)}</td>
                      </tr>
                    )}
                    {rBill.common_fee_prepaid_deducted > 0 && (
                      <tr className="border-b border-neutral-300 font-semibold text-sky-900">
                        <td className="py-1">★ หักค่าส่วนกลางล่วงหน้า / Common Fee Prepaid</td>
                        <td className="text-right font-mono">-{rBill.common_fee_prepaid_deducted.toFixed(2)}</td>
                      </tr>
                    )}
                    {rBill.owner_advance_deducted > 0 && (
                      <tr className="border-b border-neutral-300 font-semibold text-amber-900">
                        <td className="py-1">★ หักเงินสำรองจ่าย / Owner Advance Credit</td>
                        <td className="text-right font-mono">-{rBill.owner_advance_deducted.toFixed(2)}</td>
                      </tr>
                    )}
                    {rBill.prepaid_deducted > 0 && (
                      <tr className="border-b border-neutral-300 font-semibold text-emerald-800">
                        <td className="py-1">★ หักเงินฝากจ่ายบิล / Bill Deposit</td>
                        <td className="text-right font-mono">-{rBill.prepaid_deducted.toFixed(2)}</td>
                      </tr>
                    )}
                    {rBill.debt_installment_due > 0 && (
                      <>
                        <tr className="border-b border-black font-bold bg-neutral-100">
                          <td className="py-1 px-1">รวมยอดบิลปกติ / Regular Bill Subtotal</td>
                          <td className="text-right font-mono px-1">{rBill.regular_bill_amount.toFixed(2)}</td>
                        </tr>
                        <tr className="bg-neutral-100 border-b border-black">
                          <td colSpan={2} className="font-bold py-1 px-1 text-[11px]">
                            ผ่อนชำระยอดค้าง / Debt Installment
                          </td>
                        </tr>
                        <tr className="border-b border-neutral-300 font-semibold">
                          <td className="py-1">• ชำระหักยอดค้าง / Debt Deduction</td>
                          <td className="text-right font-mono">+{rBill.debt_installment_due.toFixed(2)}</td>
                        </tr>
                      </>
                    )}
                    {rBill.outstanding_balance > 0 && (
                      <tr className="border-b border-neutral-300 font-bold text-amber-900">
                        <td className="py-1">ค้างชำระยกมา / Outstanding Balance</td>
                        <td className="text-right font-mono">+{rBill.outstanding_balance.toFixed(2)}</td>
                      </tr>
                    )}
                  </tbody>
                </table>

                {/* Total Received Box */}
                <div className="border-2 border-black bg-neutral-100 text-black p-2.5 rounded flex justify-between items-center mb-2">
                  <div>
                    <div className="text-xs font-bold text-black">ยอดรับชำระสุทธิ</div>
                    <div className="text-[10px] font-semibold text-neutral-700">TOTAL RECEIVED</div>
                  </div>
                  <div className="text-right">
                    <span className="text-xl font-extrabold text-black font-mono">
                      {rBill.total_amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                    </span>
                    <span className="text-xs font-bold text-black ml-1.5">บาท/THB</span>
                  </div>
                </div>

                {rBill.debt_installment_due > 0 && (
                  <div className="border border-black bg-neutral-50 text-black px-2.5 py-1.5 rounded mb-2 text-[10.5px]">
                    <div className="font-bold">สรุปยอดค้าง / Debt Balance Summary</div>
                    <div className="font-mono mt-0.5">
                      ยกมา / Prev: {rBill.debt_balance_before.toLocaleString('th-TH', { minimumFractionDigits: 2 })} | หักรอบนี้ / Deducted: -{(rLog?.debt_installment_paid !== undefined && rLog?.debt_installment_paid !== null ? Number(rLog.debt_installment_paid) : rBill.debt_installment_due).toLocaleString('th-TH', { minimumFractionDigits: 2 })} | คงเหลือ / Balance: {rBill.debt_balance_after.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.
                    </div>
                  </div>
                )}

                {/* Paid Status & Signature */}
                <div className="bg-white border border-black p-2.5 rounded text-xs text-black flex justify-between items-center">
                  <div className="space-y-1">
                    <div className="font-bold text-black">
                      ✓ ได้รับชำระเงินเรียบร้อยแล้ว / Paid Successfully {rLog?.is_late_payment ? '(ชำระล่าช้า / Late)' : '(ตรงตามกำหนด / On Time)'}
                    </div>
                    <div className="text-neutral-800">
                      รับชำระโดย / Paid by: <b className="underline">{rPaidMethod}</b>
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
        </div>
      </div>
    </div>
  );
};
