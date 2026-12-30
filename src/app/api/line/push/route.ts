// LINE OA Push Notification API for Single Room or Selected Batch of Rooms
// Version 2.37 - Add receipt_batch_images mode to pack up to 5 bubbles per Push call

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { cookies } from 'next/headers';
import {
  formatRoomNo,
  calculateBillWithAutoLateFee,
  calculateSuggestedLateFee,
  calculatePriorUnpaidArrears,
  formatPriorUnpaidLines,
  PriorUnpaidSummary,
  getLogPaymentSummary,
} from '@/utils/billing';
import { BillCalculationResult, DebtRestructurePlan, Room } from '@/types/condo';
import { hydrateRoomsWithDebtPlans } from '@/utils/debtPlan';
import {
  parseConfigToBubbles,
  buildLineMessagesFromBubbles,
  DEFAULT_LINE_TEMPLATES,
  renderTemplatePrimaryText,
} from '@/utils/lineTemplates';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      roomNos = [],
      period,
      mode = 'bill',
      customMessage = '',
      roomNo,
      imageUrl,
      receiptText = '',
      userId,
      messages: directMessages,
    } = body;

    const cookieStore = await cookies();
    const supabase = createClient(cookieStore);

    const { data: configRows } = await supabase.from('condo_config').select('key, value');
    const config: Record<string, string> = {};
    if (configRows) {
      configRows.forEach((c) => {
        config[c.key] = c.value;
      });
    }

    const accessToken = config.LINE_CHANNEL_ACCESS_TOKEN || process.env.LINE_CHANNEL_ACCESS_TOKEN || '';
    if (!accessToken) {
      return NextResponse.json({ error: 'ยังไม่ได้ตั้งค่า LINE Channel Access Token' }, { status: 400 });
    }

    const activePeriod = period || config.CURRENT_BILLING_PERIOD || '2026-11';
    const condoName = config.CONDO_NAME || 'สมบูรณ์คอนโดทาวน์ (674)';

    // ==========================================
    // MODE 0: Direct Push to Specific LINE User (e.g. Admin-Assisted Room Linking Welcome)
    // ==========================================
    if (userId && Array.isArray(directMessages) && directMessages.length > 0) {
      const lineRes = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          to: userId,
          messages: directMessages.slice(0, 5),
        }),
      });

      if (!lineRes.ok) {
        const errText = await lineRes.text();
        return NextResponse.json({ error: `ส่ง LINE ไม่สำเร็จ: ${errText}` }, { status: 500 });
      }

      return NextResponse.json({
        success: true,
        sentCount: 1,
      });
    }

    // ==========================================
    // MODE 1: Push Receipt Image to Resident
    // ==========================================
    if (mode === 'receipt_image') {
      const targetRoomNo = roomNo || (Array.isArray(roomNos) && roomNos[0]);
      if (!targetRoomNo || !imageUrl) {
        return NextResponse.json({ error: 'ข้อมูลไม่ครบถ้วน (ต้องการ roomNo และ imageUrl)' }, { status: 400 });
      }

      const { data: roomData } = await supabase
        .from('rooms')
        .select('*')
        .eq('room_no', targetRoomNo)
        .maybeSingle();

      if (!roomData || !roomData.line_user_id) {
        return NextResponse.json({ error: `ห้อง ${formatRoomNo(targetRoomNo)} ยังไม่ได้ลงทะเบียน LINE หรือไม่มี LINE User ID` }, { status: 400 });
      }

      const nowObj = new Date();
      const paidDateTh = nowObj.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' });
      const paidDateEn = nowObj.toLocaleDateString('en-GB', { timeZone: 'Asia/Bangkok' });
      const isCash = body.paymentMethod === 'cash' || body.paymentMethod === 'เงินสด';
      const paymentMethodTh = isCash ? 'เงินสด' : 'โอนเงิน';
      const paymentMethodEn = isCash ? 'Cash' : 'Bank Transfer';

      const fallbackCaption = renderTemplatePrimaryText(
        config.LINE_RECEIPT_CAPTION,
        DEFAULT_LINE_TEMPLATES.LINE_RECEIPT_CAPTION.defaultBubbles,
        {
          condo_name: condoName,
          room_no: formatRoomNo(targetRoomNo),
          period: activePeriod,
          receipt_no: body.receiptNo || `${formatRoomNo(targetRoomNo)}-${activePeriod}-R1`,
          paid_amount: body.paidAmount || '-',
          payment_date: paidDateTh,
          payment_date_th: paidDateTh,
          payment_date_en: paidDateEn,
          payment_method: body.paymentMethod || '-',
          payment_method_th: paymentMethodTh,
          payment_method_en: paymentMethodEn,
          payment_status_th: '✅ ชำระครบแล้ว',
          payment_status_en: '✅ Paid in Full',
          partial_note: '',
        }
      );

      const captionText =
        receiptText ||
        fallbackCaption ||
        `🧾 ใบเสร็จรับเงิน / Official Receipt\nห้อง / Room: ${formatRoomNo(targetRoomNo)} • รอบบิล / Period: ${activePeriod}\n${condoName}\nขอบพระคุณที่ชำระเงินตรงเวลาครับ / Thank you for your payment! 🙏`;

      const lineRes = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          to: roomData.line_user_id,
          messages: [
            {
              type: 'image',
              originalContentUrl: imageUrl,
              previewImageUrl: imageUrl,
            },
            {
              type: 'text',
              text: captionText,
            },
          ],
        }),
      });

      if (!lineRes.ok) {
        const errText = await lineRes.text();
        return NextResponse.json({ error: `ส่ง LINE ไม่สำเร็จ: ${errText}` }, { status: 500 });
      }

      return NextResponse.json({
        success: true,
        message: `ส่งรูปใบเสร็จไปที่ LINE ห้อง ${formatRoomNo(targetRoomNo)} เรียบร้อยแล้ว`,
      });
    }

    // ==========================================
    // MODE 1A: Push Multiple Receipt Images Packed per Owner (<=5 message objects per Push)
    // ==========================================
    if (mode === 'receipt_batch_images') {
      const targetLineUserId: string =
        typeof body.lineUserId === 'string' ? body.lineUserId.trim() : '';
      const imageUrls: string[] = Array.isArray(body.imageUrls)
        ? body.imageUrls.filter(
            (u: unknown): u is string =>
              typeof u === 'string' && u.startsWith('https://')
          )
        : [];
      const captionText: string =
        typeof body.captionText === 'string' ? body.captionText.trim() : '';
      const targetRoomNos: string[] = Array.isArray(body.roomNos)
        ? body.roomNos
        : [];

      if (!targetLineUserId || imageUrls.length === 0) {
        return NextResponse.json(
          { error: 'ข้อมูลไม่ครบถ้วน (ต้องการ lineUserId และ imageUrls)' },
          { status: 400 }
        );
      }

      // Build optimal Push chunks (max 5 message objects per Push; each Push = 1 quota)
      const chunks: Array<Array<Record<string, string>>> = [];
      const firstChunkImageCap = captionText ? 4 : 5;
      const firstImages = imageUrls.slice(0, firstChunkImageCap);
      const firstChunk: Array<Record<string, string>> = firstImages.map((url) => ({
        type: 'image',
        originalContentUrl: url,
        previewImageUrl: url,
      }));
      if (captionText) {
        firstChunk.push({ type: 'text', text: captionText });
      }
      chunks.push(firstChunk);

      for (let i = firstChunkImageCap; i < imageUrls.length; i += 5) {
        chunks.push(
          imageUrls.slice(i, i + 5).map((url) => ({
            type: 'image',
            originalContentUrl: url,
            previewImageUrl: url,
          }))
        );
      }

      let pushCallsUsed = 0;
      for (let idx = 0; idx < chunks.length; idx++) {
        const lineRes = await fetch('https://api.line.me/v2/bot/message/push', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            to: targetLineUserId,
            messages: chunks[idx],
          }),
        });

        if (!lineRes.ok) {
          const errText = await lineRes.text();
          return NextResponse.json(
            {
              error: `ส่ง LINE ไม่สำเร็จ (ชุดที่ ${idx + 1}/${chunks.length}): ${errText}`,
              pushCallsUsed,
            },
            { status: 500 }
          );
        }
        pushCallsUsed++;
      }

      return NextResponse.json({
        success: true,
        pushCallsUsed,
        roomCount: targetRoomNos.length || imageUrls.length,
        imageCount: imageUrls.length,
      });
    }

    // ==========================================
    // MODE 1B: Push A5 Invoice Image + Short Copy-Friendly Caption (Single or Consolidated Multi-Room)
    // ==========================================
    if (mode === 'invoice_image') {
      const targetRoomNos: string[] = Array.isArray(roomNos) && roomNos.length > 0
        ? roomNos
        : roomNo
        ? [roomNo]
        : [];
      const captionText: string = typeof body.captionText === 'string' ? body.captionText : '';
      let targetLineUserId: string = typeof body.lineUserId === 'string' ? body.lineUserId.trim() : '';

      if (!imageUrl || (targetRoomNos.length === 0 && !targetLineUserId)) {
        return NextResponse.json(
          { error: 'ข้อมูลไม่ครบถ้วน (ต้องการ imageUrl และ roomNos หรือ lineUserId)' },
          { status: 400 }
        );
      }

      if (!targetLineUserId && targetRoomNos.length > 0) {
        const { data: roomRow } = await supabase
          .from('rooms')
          .select('line_user_id')
          .eq('room_no', targetRoomNos[0])
          .maybeSingle();
        targetLineUserId = (roomRow?.line_user_id || '').trim();
      }

      if (!targetLineUserId) {
        return NextResponse.json(
          { error: 'ไม่พบ LINE User ID ของห้องที่เลือก' },
          { status: 400 }
        );
      }

      const lineMessages: Array<Record<string, string>> = [
        {
          type: 'image',
          originalContentUrl: imageUrl,
          previewImageUrl: imageUrl,
        },
      ];
      if (captionText.trim()) {
        lineMessages.push({
          type: 'text',
          text: captionText.trim(),
        });
      }

      const lineRes = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          to: targetLineUserId,
          messages: lineMessages,
        }),
      });

      if (!lineRes.ok) {
        const errText = await lineRes.text();
        return NextResponse.json({ error: `ส่ง LINE ไม่สำเร็จ: ${errText}` }, { status: 500 });
      }

      if (targetRoomNos.length > 0 && !body.skipMeterLogStatus) {
        const nowBkkStr = new Date().toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' });
        await supabase
          .from('meter_logs')
          .update({ line_push_status: `ส่งบิลรูป A5 แล้ว (${nowBkkStr})` })
          .eq('period', activePeriod)
          .in('room_no', targetRoomNos);
      }

      return NextResponse.json({
        success: true,
        sentCount: targetRoomNos.length || 1,
        message: 'ส่งรูปใบแจ้งหนี้ A5 เข้า LINE เรียบร้อยแล้ว',
      });
    }

    // ==========================================
    // MODE 2: Push Bill Notifications (Single or Multi-Room Batch)
    // ==========================================
    if (!Array.isArray(roomNos) || roomNos.length === 0) {
      return NextResponse.json({ error: 'กรุณาเลือกห้องที่ต้องการส่ง LINE อย่างน้อย 1 ห้อง' }, { status: 400 });
    }

    const [{ data: rawRoomsData }, { data: activePlansData }] = await Promise.all([
      supabase
        .from('rooms')
        .select('*')
        .in('room_no', roomNos),
      supabase
        .from('debt_restructure_plans')
        .select('*')
        .eq('status', 'active')
        .in('room_no', roomNos),
    ]);
    const roomsData = hydrateRoomsWithDebtPlans(
      (rawRoomsData || []) as Room[],
      (activePlansData || []) as DebtRestructurePlan[]
    );

    const { data: logsData } = await supabase
      .from('meter_logs')
      .select('*')
      .eq('period', activePeriod)
      .in('room_no', roomNos);

    const { data: prevUnpaidLogsData } = await supabase
      .from('meter_logs')
      .select('*')
      .in('room_no', roomNos)
      .lt('period', activePeriod)
      .eq('is_paid', false)
      .order('period', { ascending: true });

    const prevLogsByRoom: Record<string, any[]> = {};
    (prevUnpaidLogsData || []).forEach((pl) => {
      if (!pl.room_no) return;
      if (!prevLogsByRoom[pl.room_no]) prevLogsByRoom[pl.room_no] = [];
      prevLogsByRoom[pl.room_no].push(pl);
    });

    const logMap: Record<string, any> = {};
    (logsData || []).forEach((l) => {
      logMap[l.room_no] = l;
    });

    let sentCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    // Group selected rooms by line_user_id to support Consolidated Push for Multi-Room Owners
    const roomsByLineUser: Record<string, any[]> = {};
    const unlinkedRooms: any[] = [];

    for (const room of roomsData || []) {
      if (!room.line_user_id) {
        skippedCount++;
        unlinkedRooms.push(room);
        continue;
      }
      if (!roomsByLineUser[room.line_user_id]) {
        roomsByLineUser[room.line_user_id] = [];
      }
      roomsByLineUser[room.line_user_id].push(room);
    }

    // Lock to Thailand Timezone (Asia/Bangkok, GMT+7)
    const nowTime = new Date().toLocaleTimeString('th-TH', {
      timeZone: 'Asia/Bangkok',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    for (const [lineUserId, ownerRooms] of Object.entries(roomsByLineUser)) {
      if (ownerRooms.length === 0) continue;

      let lineMessages: any[] = [];
      const bankName = config.BANK_NAME || 'กสิกรไทย';
      const bankAccountNo = config.BANK_ACCOUNT_NO || '-';
      const bankAccountName = config.BANK_ACCOUNT_NAME || condoName;

      const buildExtraLines = (
        bill: BillCalculationResult,
        log?: any,
        priorUnpaid?: PriorUnpaidSummary
      ) => {
        const extraLines: string[] = [];
        if (bill.special_items_note && bill.special_items_note.includes('|')) {
          bill.special_items_note.split('|').forEach((part) => {
            if (part.trim()) extraLines.push(`• ${part.trim()}`);
          });
        } else if (bill.special_items !== 0) {
          extraLines.push(
            `• ${bill.special_items < 0 ? 'ส่วนลดพิเศษ / Special Discount' : 'รายการเพิ่มเติม / Extra Item'} (${bill.special_items_note || '-'}): ${
              bill.special_items > 0 ? '+' : ''
            }${bill.special_items.toLocaleString()} บ. (THB)`
          );
        }
        if (bill.late_fee > 0) {
          extraLines.push(`• เบี้ยปรับล่าช้า / Late Fee: +${bill.late_fee.toLocaleString()} บ. (THB)`);
        }
        if (bill.contribution_deducted > 0) {
          extraLines.push(`• หักเงินระดมทุน / Fundraising Credit: -${bill.contribution_deducted.toLocaleString()} บ. (THB)`);
        }
        if (bill.common_fee_prepaid_deducted > 0) {
          extraLines.push(`• หักค่าส่วนกลางล่วงหน้า / Common Fee Prepaid: -${bill.common_fee_prepaid_deducted.toLocaleString()} บ. (THB)`);
        }
        if (bill.owner_advance_deducted > 0) {
          extraLines.push(`• หักเงินสำรองจ่าย / Owner Advance Credit: -${bill.owner_advance_deducted.toLocaleString()} บ. (THB)`);
        }
        if (bill.prepaid_deducted > 0) {
          extraLines.push(`• หักเงินฝากจ่ายบิล / Bill Deposit: -${bill.prepaid_deducted.toLocaleString()} บ. (THB)`);
        }
        if (bill.debt_installment_due > 0) {
          extraLines.push(
            `• รวมยอดบิลปกติ / Regular Bill Subtotal: ${bill.regular_bill_amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ. (THB)`
          );
          extraLines.push(
            `• ชำระหักยอดค้าง / Debt Deduction: +${bill.debt_installment_due.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ. (THB)`
          );
          extraLines.push(
            `  ยอดค้างคงเหลือ / Remaining Debt: ยกมา/Prev ${bill.debt_balance_before.toLocaleString('th-TH', { minimumFractionDigits: 2 })} | หักรอบนี้/Deducted -${bill.debt_installment_due.toLocaleString('th-TH', { minimumFractionDigits: 2 })} | คงเหลือ/Balance ${bill.debt_balance_after.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ.`
          );
        }
        if (bill.outstanding_balance > 0) {
          extraLines.push(`• ยอดค้างชำระยกมา / Arrears: +${bill.outstanding_balance.toLocaleString()} บ. (THB)`);
        }
        if (priorUnpaid && priorUnpaid.items.length > 0) {
          extraLines.push('📌 ยอดค้างชำระและค่าปรับจากรอบก่อน / Previous Arrears:');
          priorUnpaid.items.forEach((pu) => {
            extraLines.push(...formatPriorUnpaidLines(pu));
          });
        }
        if (log && !log.is_paid) {
          const paySummary = getLogPaymentSummary(log, bill.total_amount);
          if (paySummary.status === 'partial') {
            extraLines.push(
              `• ชำระแล้วบางส่วน / Paid: -${paySummary.paidAmount.toLocaleString('th-TH', {
                minimumFractionDigits: 2,
              })} บ. (THB)`
            );
            extraLines.push(
              `• คงเหลือค้างชำระ (รอบปัจจุบัน) / Current Remaining: ${paySummary.remainingAmount.toLocaleString('th-TH', {
                minimumFractionDigits: 2,
              })} บ. (THB)`
            );
          }
        }
        return extraLines;
      };

      const nowDate = new Date();

      if (ownerRooms.length > 1 && mode !== 'custom') {
        // Consolidated Multi-Room Bill Push via Studio Template
        let consolidatedTotal = 0;
        let commonDueDate = '';
        const roomBlocks: string[] = [];

        for (const room of ownerRooms) {
          const log = logMap[room.room_no];
          const { bill } = calculateBillWithAutoLateFee(room, log, activePeriod, config, nowDate);
          const priorUnpaid = calculatePriorUnpaidArrears(
            room,
            prevLogsByRoom[room.room_no] || [],
            activePeriod,
            config,
            nowDate
          );
          const paySummary = getLogPaymentSummary(log, bill.total_amount);
          const currentRoomDue =
            paySummary.status === 'paid' && priorUnpaid.total > 0
              ? 0
              : paySummary.status === 'partial'
              ? paySummary.remainingAmount
              : bill.total_amount;
          const effectiveRoomDue = Number((currentRoomDue + priorUnpaid.total).toFixed(2));

          consolidatedTotal += effectiveRoomDue;
          if (!commonDueDate) commonDueDate = bill.due_date;

          const extraLines = buildExtraLines(bill, log, priorUnpaid);
          roomBlocks.push(
            `🏠 ห้อง / Room: ${bill.formatted_room}\n` +
            `• ค่าน้ำประปา / Water: ${bill.water_amount.toLocaleString()} บ. (${bill.units_used} Units [${bill.prev_meter}➔${bill.curr_meter}])\n` +
            `• ค่าบำบัดน้ำเสีย / Wastewater: ${bill.wastewater_amount.toLocaleString()} บ.\n` +
            `• ค่าส่วนกลาง / Common Fee: ${bill.common_fee.toLocaleString()} บ.` +
            (extraLines.length > 0 ? '\n' + extraLines.join('\n') : '') +
            `\n➔ รวมห้องนี้ / Subtotal: ${effectiveRoomDue.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บ. (THB)`
          );
        }

        const ownerName = ownerRooms[0]?.owner_name || ownerRooms[0]?.tenant_name || 'ท่านเจ้าของร่วม / Resident';
        const multiBubbles = parseConfigToBubbles(
          config.LINE_BILL_MULTI_ROOM,
          DEFAULT_LINE_TEMPLATES.LINE_BILL_MULTI_ROOM.defaultBubbles
        );
        lineMessages = buildLineMessagesFromBubbles(multiBubbles, {
          room_count: String(ownerRooms.length),
          period: activePeriod,
          condo_name: condoName,
          owner_name: ownerName,
          room_blocks: roomBlocks.join('\n\n'),
          total_all_rooms: consolidatedTotal.toLocaleString('th-TH', { minimumFractionDigits: 2 }),
          due_date: commonDueDate,
          bank_name: bankName,
          bank_account_no: bankAccountNo,
          bank_account_name: bankAccountName,
        });
      } else {
        // Single Room Bill Push or Custom Notice Push
        const room = ownerRooms[0];
        const log = logMap[room.room_no];
        const { bill } = calculateBillWithAutoLateFee(room, log, activePeriod, config, nowDate);
        const priorUnpaid = calculatePriorUnpaidArrears(
          room,
          prevLogsByRoom[room.room_no] || [],
          activePeriod,
          config,
          nowDate
        );
        const paySummary = getLogPaymentSummary(log, bill.total_amount);
        const currentRoomDue =
          paySummary.status === 'paid' && priorUnpaid.total > 0
            ? 0
            : paySummary.status === 'partial'
            ? paySummary.remainingAmount
            : bill.total_amount;
        const effectiveRoomDue = Number((currentRoomDue + priorUnpaid.total).toFixed(2));

        const ownerName = room.owner_name || room.tenant_name || 'ท่านเจ้าของร่วม / Resident';

        if (mode === 'custom' && customMessage.trim() !== '') {
          const suggestedLate = calculateSuggestedLateFee(
            room,
            activePeriod,
            config,
            bill.total_amount - bill.late_fee,
            nowDate
          );
          const customText = customMessage
            .replace(/\{meter_photo\}/g, '')
            .replace(/\{condo_name\}/g, condoName)
            .replace(/\{room_no\}/g, formatRoomNo(room.room_no))
            .replace(/\{owner_name\}/g, ownerName)
            .replace(/\{period\}/g, activePeriod)
            .replace(/\{water_units\}/g, String(bill.units_used))
            .replace(/\{water_amount\}/g, bill.water_amount.toLocaleString('th-TH', { minimumFractionDigits: 2 }))
            .replace(/\{wastewater_amount\}/g, bill.wastewater_amount.toLocaleString('th-TH', { minimumFractionDigits: 2 }))
            .replace(/\{common_fee\}/g, bill.common_fee.toLocaleString('th-TH', { minimumFractionDigits: 2 }))
            .replace(/\{total_due\}/g, effectiveRoomDue.toLocaleString('th-TH', { minimumFractionDigits: 2 }))
            .replace(/\{due_date\}/g, bill.due_date)
            .replace(/\{days_late\}/g, String(suggestedLate.daysLate))
            .replace(/\{bank_name\}/g, bankName)
            .replace(/\{bank_account_no\}/g, bankAccountNo)
            .replace(/\{bank_account_name\}/g, bankAccountName)
            .trim();
          if (customText) {
            lineMessages = [{ type: 'text', text: customText }];
          }
        } else {
          const extraLines = buildExtraLines(bill, log, priorUnpaid);
          const singleBubbles = parseConfigToBubbles(
            config.LINE_BILL_SINGLE_PUSH,
            DEFAULT_LINE_TEMPLATES.LINE_BILL_SINGLE_PUSH.defaultBubbles
          );
          lineMessages = buildLineMessagesFromBubbles(singleBubbles, {
            period: activePeriod,
            condo_name: condoName,
            room_no: formatRoomNo(room.room_no),
            owner_name: ownerName,
            prev_meter: String(bill.prev_meter),
            curr_meter: String(bill.curr_meter),
            water_units: String(bill.units_used),
            water_rate: String(bill.water_rate),
            water_amount: bill.water_amount.toLocaleString(),
            wastewater_rate: String(bill.wastewater_rate),
            wastewater_amount: bill.wastewater_amount.toLocaleString(),
            common_fee: bill.common_fee.toLocaleString(),
            extra_items: extraLines.length > 0 ? extraLines.join('\n') + '\n' : '',
            total_due: effectiveRoomDue.toLocaleString('th-TH', { minimumFractionDigits: 2 }),
            due_date: bill.due_date,
            bank_name: bankName,
            bank_account_no: bankAccountNo,
            bank_account_name: bankAccountName,
          });
        }
      }

      if (lineMessages.length === 0) {
        failedCount += ownerRooms.length;
        continue;
      }

      const res = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          to: lineUserId,
          messages: lineMessages.slice(0, 5),
        }),
      });

      if (res.ok) {
        sentCount += ownerRooms.length;

        // Upsert logs for all rooms in this batch
        for (const r of ownerRooms) {
          const log = logMap[r.room_no];
          const { bill } = calculateBillWithAutoLateFee(r, log, activePeriod, config, nowDate);

          await supabase
            .from('meter_logs')
            .upsert(
              {
                period: activePeriod,
                room_no: r.room_no,
                prev_meter: bill.prev_meter,
                curr_meter: bill.curr_meter,
                units_used: bill.units_used,
                water_amount: bill.water_amount,
                wastewater_amount: bill.wastewater_amount,
                common_fee_amount: bill.common_fee,
                late_fee: bill.late_fee,
                special_items: bill.special_items,
                special_items_note: bill.special_items_note || null,
                contribution_deducted: bill.contribution_deducted,
                common_fee_prepaid_deducted: bill.common_fee_prepaid_deducted,
                owner_advance_deducted: bill.owner_advance_deducted,
                prepaid_deducted: bill.prepaid_deducted,
                debt_plan_id: bill.debt_plan_id || null,
                debt_installment_due: bill.debt_installment_due,
                debt_balance_before: bill.debt_plan_id ? bill.debt_balance_before : null,
                debt_balance_after: bill.debt_plan_id ? bill.debt_balance_after : null,
                total_amount: bill.total_amount,
                line_push_status: `ส่งแล้ว (${nowTime} น.)`,
                followup_status: mode === 'custom' ? 'line_notified' : (log?.followup_status || 'none'),
                recorded_at: log?.recorded_at || new Date().toISOString(),
              },
              { onConflict: 'period,room_no' }
            );
        }
      } else {
        failedCount += ownerRooms.length;
      }
    }

    return NextResponse.json({
      success: true,
      sentCount,
      skippedCount,
      failedCount,
    });
  } catch (err: any) {
    console.error('LINE Push error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}