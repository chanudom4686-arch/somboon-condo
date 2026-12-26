'use client';

// Batch Invoice Image Generator & LINE Push Modal (Portrait 4-per-A4 Default & Landscape A5)
// Version 2.33 - Pass Owner Name to SingleRoomInvoiceA5Card & Official Bill Room No in Caption

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { toPng } from 'html-to-image';
import { BillCalculationResult, CondoConfig, MeterLog, Room } from '@/types/condo';
import { formatRoomNo, formatBillRoomNo, getLogPaymentSummary, PriorUnpaidSummary } from '@/utils/billing';
import { createClient } from '@/utils/supabase/client';
import {
  buildInvoiceCaptionText,
  ConsolidatedInvoiceA5Card,
  InvoiceImageLayout,
  SingleRoomInvoiceA5Card,
} from '@/components/InvoiceA5Card';

interface BatchInvoiceSendModalProps {
  rooms: Room[];
  billMap: Record<string, BillCalculationResult>;
  logMap: Record<string, MeterLog>;
  priorUnpaidMap: Record<string, PriorUnpaidSummary>;
  config: Partial<CondoConfig>;
  period: string;
  preselectedRoomNos?: string[];
  onClose: () => void;
  onSuccess: () => void;
}

interface InvoiceSendTarget {
  key: string;
  type: 'single' | 'consolidated';
  lineUserId: string;
  ownerName: string;
  rooms: Room[];
  totalDue: number;
  dueDate: string;
  hasUnverified: boolean;
}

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

export const BatchInvoiceSendModal: React.FC<BatchInvoiceSendModalProps> = ({
  rooms,
  billMap,
  logMap,
  priorUnpaidMap,
  config,
  period,
  preselectedRoomNos,
  onClose,
  onSuccess,
}) => {
  const supabase = createClient();
  const hiddenInvoiceRef = useRef<HTMLDivElement>(null);

  const [filterMode, setFilterMode] = useState<'unsent' | 'all'>(() =>
    preselectedRoomNos && preselectedRoomNos.length > 0 ? 'all' : 'unsent'
  );
  const [imageLayout, setImageLayout] = useState<InvoiceImageLayout>('portrait');

  const displayedRooms = useMemo(() => {
    if (filterMode === 'unsent') {
      return rooms.filter((r) => !logMap[r.room_no]?.line_push_status);
    }
    return rooms;
  }, [rooms, logMap, filterMode]);

  const [selectedRoomNos, setSelectedRoomNos] = useState<string[]>(() => {
    if (preselectedRoomNos && preselectedRoomNos.length > 0) {
      return preselectedRoomNos;
    }
    return rooms.filter((r) => !!r.line_user_id && !logMap[r.room_no]?.line_push_status).map((r) => r.room_no);
  });

  const [bankQrDataUrl, setBankQrDataUrl] = useState('');
  const [lineQrDataUrl, setLineQrDataUrl] = useState('');
  const [qrLoading, setQrLoading] = useState(true);

  const [isRunning, setIsRunning] = useState(false);
  const [isFinished, setIsFinished] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number; label: string } | null>(null);
  const [sendLogs, setSendLogs] = useState<Array<{ label: string; success: boolean; message: string }>>([]);
  const [renderTarget, setRenderTarget] = useState<InvoiceSendTarget | null>(null);
  const [previewTargetKey, setPreviewTargetKey] = useState<string>('');

  // Pre-fetch QR images as Base64 once to prevent CORS issues and speed up batch PNG generation
  useEffect(() => {
    let active = true;
    const loadQrs = async () => {
      setQrLoading(true);
      const [bankData, lineData] = await Promise.all([
        fetchImageAsDataUrl(config.BANK_QR_IMAGE_URL),
        config.SHOW_PRINT_LINE_QR !== 'false' ? fetchImageAsDataUrl(config.LINE_QR_IMAGE_URL) : Promise.resolve(''),
      ]);
      if (active) {
        setBankQrDataUrl(bankData);
        setLineQrDataUrl(lineData);
        setQrLoading(false);
      }
    };
    loadQrs();
    return () => {
      active = false;
    };
  }, [config.BANK_QR_IMAGE_URL, config.LINE_QR_IMAGE_URL, config.SHOW_PRINT_LINE_QR]);

  const computeRoomEffectiveTotal = (room: Room): number => {
    const bill = billMap[room.room_no];
    if (!bill) return 0;
    const log = logMap[room.room_no];
    const priorTotal = priorUnpaidMap[room.room_no]?.total || 0;
    const paySummary = getLogPaymentSummary(log, bill.total_amount);
    return paySummary.status === 'partial'
      ? Number((paySummary.remainingAmount + priorTotal).toFixed(2))
      : Number((bill.total_amount + priorTotal).toFixed(2));
  };

  // Group selected rooms by line_user_id (consolidated A5 card when an owner has 2+ rooms)
  const sendTargets = useMemo<InvoiceSendTarget[]>(() => {
    const selectedRooms = rooms.filter((r) => selectedRoomNos.includes(r.room_no) && !!billMap[r.room_no]);
    const groupedByUser = new Map<string, Room[]>();
    const unlinked: Room[] = [];

    for (const r of selectedRooms) {
      const uid = (r.line_user_id || '').trim();
      if (!uid) {
        unlinked.push(r);
      } else {
        const list = groupedByUser.get(uid) || [];
        list.push(r);
        groupedByUser.set(uid, list);
      }
    }

    const targets: InvoiceSendTarget[] = [];

    groupedByUser.forEach((groupRooms, uid) => {
      const totalDue = Number(
        groupRooms.reduce((sum, r) => sum + computeRoomEffectiveTotal(r), 0).toFixed(2)
      );
      const dueDate = billMap[groupRooms[0].room_no]?.due_date || '';
      const ownerName = groupRooms[0].owner_name || groupRooms[0].tenant_name || 'ท่านเจ้าของร่วม';
      targets.push({
        key: groupRooms.length >= 2 ? `user:${uid}` : groupRooms[0].room_no,
        type: groupRooms.length >= 2 ? 'consolidated' : 'single',
        lineUserId: uid,
        ownerName,
        rooms: groupRooms,
        totalDue,
        dueDate,
        hasUnverified: groupRooms.some((r) => !logMap[r.room_no]?.is_verified),
      });
    });

    for (const r of unlinked) {
      targets.push({
        key: r.room_no,
        type: 'single',
        lineUserId: '',
        ownerName: r.owner_name || r.tenant_name || 'ท่านเจ้าของร่วม',
        rooms: [r],
        totalDue: computeRoomEffectiveTotal(r),
        dueDate: billMap[r.room_no]?.due_date || '',
        hasUnverified: !logMap[r.room_no]?.is_verified,
      });
    }

    return targets;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rooms, selectedRoomNos, billMap, logMap, priorUnpaidMap]);

  const activePreviewTarget = useMemo(() => {
    if (sendTargets.length === 0) return null;
    return sendTargets.find((t) => t.key === previewTargetKey) || sendTargets[0];
  }, [sendTargets, previewTargetKey]);

  const unverifiedSelectedRooms = useMemo(
    () => selectedRoomNos.filter((rn) => !logMap[rn]?.is_verified),
    [selectedRoomNos, logMap]
  );

  const pushableTargetCount = useMemo(
    () => sendTargets.filter((t) => !!t.lineUserId).length,
    [sendTargets]
  );

  const toggleRoom = (roomNo: string) => {
    setSelectedRoomNos((prev) =>
      prev.includes(roomNo) ? prev.filter((x) => x !== roomNo) : [...prev, roomNo]
    );
  };

  const selectDisplayedLine = () => {
    setSelectedRoomNos(displayedRooms.filter((r) => !!r.line_user_id).map((r) => r.room_no));
  };

  const selectDisplayedAll = () => {
    setSelectedRoomNos(displayedRooms.map((r) => r.room_no));
  };

  const handleRunBatch = async (pushToLine: boolean) => {
    const activeTargets = pushToLine ? sendTargets.filter((t) => !!t.lineUserId) : sendTargets;
    if (activeTargets.length === 0) {
      alert(
        pushToLine
          ? 'ไม่มีห้องที่ผูก LINE ในรายการที่เลือก กรุณาเลือกอย่างน้อย 1 ห้องที่ผูก LINE แล้ว'
          : 'กรุณาเลือกอย่างน้อย 1 ห้องเพื่อสร้างรูปบิล'
      );
      return;
    }

    if (unverifiedSelectedRooms.length > 0) {
      const previewList = unverifiedSelectedRooms
        .slice(0, 10)
        .map((rn) => formatRoomNo(rn))
        .join(', ');
      const extra =
        unverifiedSelectedRooms.length > 10
          ? ` และอีก ${unverifiedSelectedRooms.length - 10} ห้อง`
          : '';
      const ok = window.confirm(
        `⚠️ พบห้องที่ยังไม่ได้ตรวจยืนยันมิเตอร์ ${unverifiedSelectedRooms.length} ห้อง:\n${previewList}${extra}\n\nต้องการ${
          pushToLine ? 'สร้างรูปและส่งบิล A5 เข้า LINE' : 'สร้างรูปบิล A5 เก็บไว้'
        } ต่อหรือไม่?`
      );
      if (!ok) return;
    }

    setIsRunning(true);
    setIsFinished(false);
    setSendLogs([]);

    // Load existing index JSON so partial batches merge cleanly
    let indexMap: Record<
      string,
      { url: string; total: number; roomNos?: string[]; updatedAt: string }
    > = {};
    try {
      const { data: cfgRow } = await supabase
        .from('condo_config')
        .select('value')
        .eq('key', `INVOICE_IMAGES_${period}`)
        .maybeSingle();
      if (cfgRow?.value) {
        const parsed = JSON.parse(cfgRow.value);
        if (parsed && typeof parsed === 'object') {
          indexMap = parsed;
        }
      }
    } catch {
      indexMap = {};
    }

    const logs: Array<{ label: string; success: boolean; message: string }> = [];

    for (let i = 0; i < activeTargets.length; i++) {
      const target = activeTargets[i];
      const roomLabels = target.rooms.map((r) => formatRoomNo(r.room_no));
      const label =
        target.type === 'consolidated'
          ? `รวม ${target.rooms.length} ห้อง (${roomLabels.join(', ')})`
          : `ห้อง ${roomLabels[0]}`;

      setProgress({ current: i + 1, total: activeTargets.length, label });

      try {
        setRenderTarget(target);
        // Allow React to paint the offscreen A5 card before capture
        await new Promise((resolve) => setTimeout(resolve, 140));

        if (!hiddenInvoiceRef.current) {
          throw new Error('ไม่สามารถเตรียมพื้นที่สร้างรูปบิลได้');
        }

        const dataUrl = await toPng(hiddenInvoiceRef.current, {
          cacheBust: true,
          pixelRatio: imageLayout === 'portrait' ? 2.5 : 2,
          quality: 0.95,
          backgroundColor: '#ffffff',
        });

        const blobRes = await fetch(dataUrl);
        const blob = await blobRes.blob();

        const stamp = Date.now();
        const filePath =
          target.type === 'consolidated'
            ? `invoices/${period}/group_${target.lineUserId.slice(-8)}_${stamp}.png`
            : `invoices/${period}/room_${target.rooms[0].room_no.replace(/[^a-zA-Z0-9_-]/g, '_')}_${stamp}.png`;

        const { data: uploadData, error: uploadErr } = await supabase.storage
          .from('slips')
          .upload(filePath, blob, {
            contentType: 'image/png',
            upsert: true,
          });
        if (uploadErr) throw uploadErr;

        const { data: urlData } = supabase.storage.from('slips').getPublicUrl(uploadData.path);
        const publicUrl = urlData.publicUrl;
        const nowIso = new Date().toISOString();

        if (target.type === 'consolidated') {
          indexMap[`user:${target.lineUserId}`] = {
            url: publicUrl,
            total: target.totalDue,
            roomNos: target.rooms.map((r) => r.room_no),
            updatedAt: nowIso,
          };
        } else {
          indexMap[target.rooms[0].room_no] = {
            url: publicUrl,
            total: target.totalDue,
            updatedAt: nowIso,
          };
        }

        if (pushToLine && target.lineUserId) {
          const partialRemaining = target.rooms.reduce((sum, r) => {
            const ps = getLogPaymentSummary(logMap[r.room_no], billMap[r.room_no]?.total_amount || 0);
            return ps.status === 'partial' ? sum + ps.remainingAmount : sum;
          }, 0);
          const hasPartial = target.rooms.some(
            (r) =>
              getLogPaymentSummary(logMap[r.room_no], billMap[r.room_no]?.total_amount || 0)
                .status === 'partial'
          );
          const paymentStatus = hasPartial
            ? `🟡 ชำระบางส่วน / Partial (คงเหลือ ${partialRemaining.toLocaleString('th-TH', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })} บ.)`
            : `⏳ รอชำระ / Unpaid (ครบกำหนดวันที่ / Due: ${Number(config.BILL_DUE_DAY) || 10})`;

          const captionText = buildInvoiceCaptionText({
            roomLabels: target.rooms.map((r) => formatBillRoomNo(r.room_no)),
            period,
            totalDue: target.totalDue,
            dueDate: target.dueDate,
            config,
            isConsolidated: target.type === 'consolidated',
            ownerName: target.ownerName,
            paymentStatus,
          });

          const res = await fetch('/api/line/push', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mode: 'invoice_image',
              period,
              roomNos: target.rooms.map((r) => r.room_no),
              lineUserId: target.lineUserId,
              imageUrl: publicUrl,
              captionText,
            }),
          });
          const data = await res.json();
          if (!res.ok || !data.success) {
            throw new Error(data.error || 'ส่ง LINE ไม่สำเร็จ');
          }
          logs.push({ label, success: true, message: 'สร้างรูปและส่ง LINE สำเร็จ' });
        } else {
          logs.push({ label, success: true, message: 'สร้างรูปเก็บไว้สำหรับ "ดูบิล" แล้ว' });
        }
      } catch (err: any) {
        logs.push({ label, success: false, message: err?.message || 'เกิดข้อผิดพลาด' });
      }

      setSendLogs([...logs]);
    }

    // Save merged index back to condo_config
    try {
      await supabase.from('condo_config').upsert(
        {
          key: `INVOICE_IMAGES_${period}`,
          value: JSON.stringify(indexMap),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );
    } catch (err) {
      console.error('Failed saving INVOICE_IMAGES index:', err);
    }

    setRenderTarget(null);
    setProgress(null);
    setIsRunning(false);
    setIsFinished(true);
    onSuccess();
  };

  const renderCard = (target: InvoiceSendTarget) => {
    if (target.type === 'consolidated') {
      return (
        <ConsolidatedInvoiceA5Card
          ownerName={target.ownerName}
          items={target.rooms.map((r) => ({
            room: r,
            bill: billMap[r.room_no],
            log: logMap[r.room_no],
            priorUnpaid: priorUnpaidMap[r.room_no],
          }))}
          period={period}
          config={config}
          bankQrDataUrl={bankQrDataUrl}
          lineQrDataUrl={lineQrDataUrl}
          layout={imageLayout}
        />
      );
    }
    const r = target.rooms[0];
    return (
      <SingleRoomInvoiceA5Card
        bill={billMap[r.room_no]}
        ownerName={r.owner_name?.trim() || ''}
        log={logMap[r.room_no]}
        priorUnpaid={priorUnpaidMap[r.room_no]}
        config={config}
        bankQrDataUrl={bankQrDataUrl}
        lineQrDataUrl={lineQrDataUrl}
        layout={imageLayout}
      />
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white w-full max-w-6xl max-h-[94vh] rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-sm sm:text-base flex items-center gap-2">
              <span>🖼️ ส่งใบแจ้งหนี้รูปภาพทาง LINE OA (รอบ {period})</span>
            </h3>
            <p className="text-[11px] text-slate-300 mt-0.5">
              แบบ A: ส่งรูปบิล (แนวตั้ง 4 บิล/A4 หรือ แนวนอน A5) + ข้อความสั้นเลขบัญชีสำหรับคัดลอก • เจ้าของหลายห้องรวมเป็นรูปเดียวอัตโนมัติ
            </p>
          </div>
          <button
            type="button"
            disabled={isRunning}
            onClick={onClose}
            className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 rounded-lg text-xs font-bold disabled:opacity-40 cursor-pointer"
          >
            ✕ ปิด
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-0">
          {/* LEFT: Room Selector & Logs */}
          <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col min-h-0 max-h-[42vh] lg:max-h-none">
            <div className="p-3 border-b bg-slate-50 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFilterMode('unsent')}
                    className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                      filterMode === 'unsent'
                        ? 'bg-blue-600 text-white'
                        : 'bg-white border border-slate-300 text-slate-700'
                    }`}
                  >
                    ยังไม่ส่งบิล
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                      filterMode === 'all'
                        ? 'bg-blue-600 text-white'
                        : 'bg-white border border-slate-300 text-slate-700'
                    }`}
                  >
                    ทั้งหมด ({rooms.length})
                  </button>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={selectDisplayedLine}
                    className="px-2 py-1 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 rounded font-bold cursor-pointer"
                  >
                    เลือกที่มี LINE
                  </button>
                  <button
                    type="button"
                    onClick={selectDisplayedAll}
                    className="px-2 py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded font-bold cursor-pointer"
                  >
                    ทั้งหมด
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedRoomNos([])}
                    className="px-2 py-1 bg-white border border-slate-300 text-slate-600 rounded font-bold cursor-pointer"
                  >
                    ล้าง
                  </button>
                </div>
              </div>

              {unverifiedSelectedRooms.length > 0 && (
                <div className="bg-amber-50 border border-amber-300 text-amber-900 rounded-lg px-2.5 py-1.5 text-[11px] font-bold">
                  ⚠️ ในรายการที่เลือกมีห้องที่ยังไม่ยืนยันมิเตอร์ {unverifiedSelectedRooms.length} ห้อง
                </div>
              )}
              {qrLoading && (
                <div className="text-[11px] text-blue-700 font-semibold">⏳ กำลังเตรียมรูป QR Code...</div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {displayedRooms.length === 0 ? (
                <div className="p-6 text-center text-slate-400 text-xs">ไม่พบห้องตามตัวกรองนี้</div>
              ) : (
                displayedRooms.map((r) => {
                  const checked = selectedRoomNos.includes(r.room_no);
                  const log = logMap[r.room_no];
                  const hasLine = !!r.line_user_id;
                  const targetMatch = sendTargets.find((t) =>
                    t.rooms.some((tr) => tr.room_no === r.room_no)
                  );
                  return (
                    <label
                      key={r.room_no}
                      onClick={() => {
                        if (targetMatch) setPreviewTargetKey(targetMatch.key);
                      }}
                      className={`flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer hover:bg-blue-50/50 ${
                        checked ? 'bg-blue-50/40' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isRunning}
                          onChange={() => toggleRoom(r.room_no)}
                          className="w-4 h-4 accent-emerald-600 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-bold text-slate-800 flex items-center gap-1.5 flex-wrap">
                            <span>{formatRoomNo(r.room_no)}</span>
                            {hasLine ? (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                LINE
                              </span>
                            ) : (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">
                                ยังไม่ผูก LINE
                              </span>
                            )}
                            {!log?.is_verified && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                รอยืนยัน
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {r.owner_name || r.tenant_name || '-'}
                            {log?.line_push_status ? ` • ${log.line_push_status}` : ''}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono font-bold text-slate-700 shrink-0">
                        {computeRoomEffectiveTotal(r).toLocaleString('th-TH', {
                          minimumFractionDigits: 2,
                        })}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* RIGHT: Live A5 Preview & Progress/Logs */}
          <div className="lg:col-span-7 bg-slate-100 flex flex-col min-h-0 overflow-y-auto p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-bold text-slate-700">
                👁️ ตัวอย่างรูปบิลที่จะส่ง (รวมแล้ว {sendTargets.length} รูป จาก {selectedRoomNos.length} ห้อง)
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setImageLayout('portrait')}
                  className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition cursor-pointer ${
                    imageLayout === 'portrait'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  📱 แนวตั้ง (แบบ 4 บิล/A4 — แนะนำ)
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setImageLayout('landscape')}
                  className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition cursor-pointer ${
                    imageLayout === 'landscape'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  📄 แนวนอน (แบบ A5)
                </button>
              </div>
            </div>

            {sendTargets.length > 1 && (
              <div className="flex justify-end">
                <select
                  value={activePreviewTarget?.key || ''}
                  onChange={(e) => setPreviewTargetKey(e.target.value)}
                  className="border border-slate-300 rounded-lg px-2 py-1 bg-white font-semibold text-xs max-w-[300px]"
                >
                  {sendTargets.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.type === 'consolidated'
                        ? `[รวม ${t.rooms.length} ห้อง] ${t.rooms.map((r) => formatRoomNo(r.room_no)).join(', ')}`
                        : formatRoomNo(t.rooms[0].room_no)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {activePreviewTarget ? (
              <div className="overflow-x-auto pb-2">
                <div className="inline-block origin-top-left shadow-lg rounded-sm overflow-hidden bg-white">
                  {renderCard(activePreviewTarget)}
                </div>
              </div>
            ) : (
              <div className="bg-white border border-dashed border-slate-300 rounded-xl p-10 text-center text-slate-400 text-xs">
                เลือกห้องทางซ้ายเพื่อดูตัวอย่างรูปบิล A5
              </div>
            )}

            {/* Progress & Results */}
            {(progress || sendLogs.length > 0) && (
              <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2 text-xs">
                {progress && (
                  <div>
                    <div className="flex justify-between font-bold text-blue-700 mb-1">
                      <span>⏳ กำลังดำเนินการ: {progress.label}</span>
                      <span>
                        {progress.current} / {progress.total}
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 transition-all"
                        style={{ width: `${Math.round((progress.current / progress.total) * 100)}%` }}
                      />
                    </div>
                  </div>
                )}
                {isFinished && (
                  <div className="font-bold text-emerald-700">
                    ✅ ดำเนินการเสร็จสิ้น (สำเร็จ {sendLogs.filter((l) => l.success).length} / {sendLogs.length}{' '}
                    รายการ)
                  </div>
                )}
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100">
                  {sendLogs.map((l, idx) => (
                    <div key={idx} className="py-1 flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-700 truncate">{l.label}</span>
                      <span className={l.success ? 'text-emerald-700 font-bold' : 'text-rose-600 font-bold'}>
                        {l.success ? `✓ ${l.message}` : `✕ ${l.message}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="bg-slate-50 border-t border-slate-200 px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-slate-600 font-medium">
            เลือก <b>{selectedRoomNos.length}</b> ห้อง • สร้างเป็น <b>{sendTargets.length}</b> รูป • ส่ง LINE ได้{' '}
            <b>{pushableTargetCount}</b> แชท
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isRunning || qrLoading || sendTargets.length === 0}
              onClick={() => handleRunBatch(false)}
              className="px-3.5 py-2.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-bold rounded-xl shadow-xs disabled:opacity-40 cursor-pointer"
            >
              🖼️ สร้างรูปเก็บไว้สำหรับ &quot;ดูบิล&quot; (ยังไม่ส่ง Push)
            </button>
            <button
              type="button"
              disabled={isRunning || qrLoading || pushableTargetCount === 0}
              onClick={() => handleRunBatch(true)}
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow disabled:opacity-40 cursor-pointer"
            >
              {isRunning
                ? '⏳ กำลังสร้างรูปและส่ง...'
                : `📲 สร้างรูปและส่งบิล A5 เข้า LINE (${pushableTargetCount} แชท)`}
            </button>
          </div>
        </div>
      </div>

      {/* OFFSCREEN CAPTURE CONTAINER */}
      <div className="fixed left-[-9999px] top-0 pointer-events-none" aria-hidden="true">
        {renderTarget && (
          <div ref={hiddenInvoiceRef} className="inline-block bg-white">
            {renderCard(renderTarget)}
          </div>
        )}
      </div>
    </div>
  );
};
