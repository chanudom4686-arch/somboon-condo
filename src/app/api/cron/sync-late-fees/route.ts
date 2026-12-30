// Auto Late-Fee Sync Endpoint (called daily at 09:00 Asia/Bangkok via Vercel Cron or manually by Admin)
// Version 2.38 - Hydrate active debt restructure plans so 2% rollover interest excludes negotiated debt

import { NextRequest, NextResponse, connection } from 'next/server';
import { cookies } from 'next/headers';
import { createClient } from '@/utils/supabase/server';
import {
  calculateBillWithAutoLateFee,
  isNormalRoomStatus,
  isLateFeeManuallyLocked,
} from '@/utils/billing';
import { hydrateRoomsWithDebtPlans } from '@/utils/debtPlan';
import { Room, MeterLog, DebtRestructurePlan } from '@/types/condo';

async function runSync() {
  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);

  const [{ data: configRows }, { data: roomsData }, { data: unpaidLogsData }, { data: activePlansData }] =
    await Promise.all([
      supabase.from('condo_config').select('key, value'),
      supabase.from('rooms').select('*').neq('status', 'รวมห้องคู่'),
      supabase.from('meter_logs').select('*').eq('is_paid', false),
      supabase.from('debt_restructure_plans').select('*').eq('status', 'active'),
    ]);

  const config: Record<string, string> = {};
  if (configRows) {
    configRows.forEach((c) => {
      config[c.key] = c.value;
    });
  }

  const currentPeriod = config.CURRENT_BILLING_PERIOD || '2026-11';
  const hydratedRooms = hydrateRoomsWithDebtPlans(
    (roomsData || []) as Room[],
    (activePlansData || []) as DebtRestructurePlan[]
  );
  const roomMap: Record<string, Room> = {};
  hydratedRooms.forEach((r) => {
    roomMap[r.room_no] = r;
  });

  const now = new Date();
  let updatedCount = 0;
  let skippedLockedCount = 0;
  let skippedNonNormalCount = 0;

  for (const rawLog of unpaidLogsData || []) {
    const log = rawLog as MeterLog;
    if (!log.period || log.period > currentPeriod) continue;

    const room = roomMap[log.room_no];
    if (!room) continue;

    if (!isNormalRoomStatus(room.status)) {
      skippedNonNormalCount++;
      continue;
    }

    if (isLateFeeManuallyLocked(config, log.period, room.room_no)) {
      skippedLockedCount++;
      continue;
    }

    const isHistorical = log.period < currentPeriod;
    const { bill } = calculateBillWithAutoLateFee(
      room,
      log,
      log.period,
      config,
      now,
      isHistorical ? { includeRoomOutstanding: false } : undefined
    );

    const prevLate = Number(log.late_fee) || 0;
    const prevTotal = Number(log.total_amount) || 0;

    if (Math.abs(prevLate - bill.late_fee) > 0.001 || Math.abs(prevTotal - bill.total_amount) > 0.001) {
      const { error: updErr } = await supabase
        .from('meter_logs')
        .update({
          late_fee: bill.late_fee,
          total_amount: bill.total_amount,
        })
        .eq('id', log.id);

      if (!updErr) {
        updatedCount++;
      } else {
        console.error(`[sync-late-fees] Failed updating ${log.room_no} (${log.period}):`, updErr.message);
      }
    }
  }

  const syncedAt = now.toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' });
  await supabase
    .from('condo_config')
    .upsert(
      { key: 'LAST_LATE_FEE_SYNC', value: syncedAt, updated_at: now.toISOString() },
      { onConflict: 'key' }
    );

  return {
    success: true,
    syncedAt,
    currentPeriod,
    updatedCount,
    skippedLockedCount,
    skippedNonNormalCount,
  };
}

export async function GET(req: NextRequest) {
  await connection();
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const authHeader = req.headers.get('authorization');
    if (authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  try {
    const result = await runSync();
    return NextResponse.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[sync-late-fees] GET error:', err);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST() {
  try {
    const result = await runSync();
    return NextResponse.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[sync-late-fees] POST error:', err);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
