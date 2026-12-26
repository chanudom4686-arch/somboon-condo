// LINE OA Real-time Monthly Quota API (Read-Only)
// Version 2.37 - Fetch live quota limit, consumption, and remaining messages

import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { cookies } from 'next/headers';

export async function GET() {
  try {
    const cookieStore = await cookies();
    const supabase = createClient(cookieStore);

    const { data: configRow } = await supabase
      .from('condo_config')
      .select('value')
      .eq('key', 'LINE_CHANNEL_ACCESS_TOKEN')
      .maybeSingle();

    const accessToken =
      configRow?.value || process.env.LINE_CHANNEL_ACCESS_TOKEN || '';

    if (!accessToken) {
      return NextResponse.json(
        { error: 'ยังไม่ได้ตั้งค่า LINE Channel Access Token' },
        { status: 400 }
      );
    }

    const headers = {
      Authorization: `Bearer ${accessToken}`,
    };

    const [quotaRes, consumptionRes] = await Promise.all([
      fetch('https://api.line.me/v2/bot/message/quota', {
        headers,
        cache: 'no-store',
      }),
      fetch('https://api.line.me/v2/bot/message/quota/consumption', {
        headers,
        cache: 'no-store',
      }),
    ]);

    if (!quotaRes.ok || !consumptionRes.ok) {
      return NextResponse.json(
        { error: 'ไม่สามารถดึงข้อมูลโควต้า LINE ได้' },
        { status: 502 }
      );
    }

    const quotaJson = await quotaRes.json();
    const consumptionJson = await consumptionRes.json();

    const type: string = quotaJson?.type || 'limited';
    const limit: number | null =
      typeof quotaJson?.value === 'number' ? quotaJson.value : null;
    const used: number =
      typeof consumptionJson?.totalUsage === 'number'
        ? consumptionJson.totalUsage
        : 0;
    const remaining: number | null =
      limit !== null ? Math.max(0, limit - used) : null;

    return NextResponse.json({
      success: true,
      type,
      limit,
      used,
      remaining,
    });
  } catch (err: any) {
    console.error('LINE quota API error:', err);
    return NextResponse.json(
      { error: err?.message || 'เกิดข้อผิดพลาดในการตรวจสอบโควต้า LINE' },
      { status: 500 }
    );
  }
}
