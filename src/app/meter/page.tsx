'use client';

// Staff Meter Reading App (Dedicated Route: /meter)
// Version 1.10 - Note badges & filter, remove dangerous '2026-11' fallback period, and sync header version

import React, { useState, useEffect, useMemo } from 'react';
import { createClient } from '@/utils/supabase/client';
import { Room, MeterLog, CondoConfig, DebtRestructurePlan } from '@/types/condo';
import { formatRoomNo } from '@/utils/billing';
import { hydrateRoomsWithDebtPlans } from '@/utils/debtPlan';
import { MeterReadingModal } from '@/components/MeterReadingModal';

export default function StaffMeterReadingPage() {
  const supabase = createClient();

  const [rooms, setRooms] = useState<Room[]>([]);
  const [meterLogs, setMeterLogs] = useState<MeterLog[]>([]);
  const [config, setConfig] = useState<Partial<CondoConfig>>({});
  const [period, setPeriod] = useState<string>('');
  const [condoName, setCondoName] = useState<string>('สมบูรณ์คอนโดทาวน์ (674)');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Search & Status Filter (Room Range Buttons Removed)
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'unread' | 'read' | 'has_note'>('all');

  const [readingRoom, setReadingRoom] = useState<Room | null>(null);

  const fetchData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const { data: configData, error: configErr } = await supabase
        .from('condo_config')
        .select('key, value');

      if (configErr) {
        throw new Error(configErr.message);
      }

      let currentPeriod = '';
      const configMap: Record<string, string> = {};
      if (configData) {
        configData.forEach((c) => {
          configMap[c.key] = c.value;
          if (c.key === 'CURRENT_BILLING_PERIOD') currentPeriod = (c.value || '').trim();
          if (c.key === 'CONDO_NAME' && c.value) setCondoName(c.value);
        });
      }

      if (!currentPeriod) {
        setPeriod('');
        setLoadError('ไม่สามารถโหลดรอบบิลปัจจุบันจากระบบได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วกดลองใหม่');
        return;
      }

      setConfig(configMap);
      setPeriod(currentPeriod);

      const [{ data: roomsData, error: roomsErr }, { data: activePlansData }] = await Promise.all([
        supabase
          .from('rooms')
          .select('*')
          .neq('status', 'รวมห้องคู่')
          .order('room_no', { ascending: true }),
        supabase
          .from('debt_restructure_plans')
          .select('*')
          .eq('status', 'active'),
      ]);
      if (roomsErr) throw new Error(roomsErr.message);
      if (roomsData) {
        const filteredRooms = (roomsData as Room[]).filter(
          (r) => !['065', '145', '165', '187'].includes(r.room_no)
        );
        setRooms(
          hydrateRoomsWithDebtPlans(
            filteredRooms,
            (activePlansData || []) as DebtRestructurePlan[]
          )
        );
      }

      const { data: logsData, error: logsErr } = await supabase
        .from('meter_logs')
        .select('*')
        .eq('period', currentPeriod);
      if (logsErr) throw new Error(logsErr.message);
      if (logsData) setMeterLogs(logsData as MeterLog[]);
    } catch (err) {
      console.error('Fetch error:', err);
      setLoadError('ไม่สามารถโหลดรอบบิลปัจจุบันจากระบบได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วกดลองใหม่');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const logMap = useMemo(() => {
    const map: Record<string, MeterLog> = {};
    meterLogs.forEach((l) => {
      map[l.room_no] = l;
    });
    return map;
  }, [meterLogs]);

  const readCount = useMemo(
    () => rooms.filter((r) => !!logMap[r.room_no]).length,
    [rooms, logMap]
  );
  const noteCount = useMemo(
    () => rooms.filter((r) => !!logMap[r.room_no]?.note?.trim()).length,
    [rooms, logMap]
  );
  const totalCount = rooms.length || 191;
  const readPercentage = Math.round((readCount / totalCount) * 100);

  const filteredRooms = useMemo(() => {
    return rooms.filter((r) => {
      const formatted = formatRoomNo(r.room_no);
      const matchesSearch =
        searchQuery === '' ||
        r.room_no.includes(searchQuery) ||
        formatted.includes(searchQuery);

      const isRead = !!logMap[r.room_no];
      const hasNote = !!logMap[r.room_no]?.note?.trim();
      let matchesStatus = true;
      if (filterStatus === 'unread') matchesStatus = !isRead;
      if (filterStatus === 'read') matchesStatus = isRead;
      if (filterStatus === 'has_note') matchesStatus = hasNote;

      return matchesSearch && matchesStatus;
    });
  }, [rooms, searchQuery, filterStatus, logMap]);

  const getNextUnreadRoom = (currentRoomNo: string): Room | null => {
    const currentIndex = rooms.findIndex((r) => r.room_no === currentRoomNo);
    for (let i = currentIndex + 1; i < rooms.length; i++) {
      if (!logMap[rooms[i].room_no]) return rooms[i];
    }
    for (let i = 0; i < currentIndex; i++) {
      if (!logMap[rooms[i].room_no]) return rooms[i];
    }
    return null;
  };

  return (
    <div className="min-h-screen bg-[#EDF2F7] text-[#1E3A5F] pb-12">
      {/* Top Mobile App Bar (Mocha Bean) */}
      <header className="bg-[#1E3A5F] text-[#EDF2F7] sticky top-0 z-40 shadow-sm border-b border-[#162D4A]">
        <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#D9E2EC] text-[#1E3A5F] flex items-center justify-center text-lg shadow-xs">
              📱
            </div>
            <div>
              <h1 className="font-bold text-base leading-tight text-[#EDF2F7]">{condoName}</h1>
              <p className="text-xs text-[#D9E2EC] font-medium">แอปจดมิเตอร์น้ำ (พนักงาน) • v1.10</p>
            </div>
          </div>
          <div className="text-right">
            <span className="text-[10px] text-[#D9E2EC] block">รอบบิล</span>
            <span className="text-xs font-bold text-[#D9E2EC] font-mono bg-[#162D4A] px-2.5 py-1 rounded-lg border border-[#52657A]/60">
              {period || 'รอโหลด'}
            </span>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-3xl mx-auto px-3 py-4 space-y-3">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-[#52657A]">
            <div className="w-9 h-9 border-4 border-[#1E3A5F] border-t-transparent rounded-full animate-spin mb-3" />
            <p className="text-sm font-medium">กำลังโหลดข้อมูลห้อง...</p>
          </div>
        ) : loadError || !period ? (
          <div className="bg-rose-50 border border-rose-300 text-rose-900 p-6 rounded-2xl shadow-sm text-center space-y-3 mt-6">
            <div className="text-3xl">⚠️</div>
            <h2 className="font-bold text-base">ไม่สามารถเปิดหน้าจดมิเตอร์ได้ชั่วคราว</h2>
            <p className="text-xs text-rose-800">
              {loadError || 'ไม่พบรอบบิลปัจจุบันจากฐานข้อมูล ระบบระงับการบันทึกไว้ชั่วคราวเพื่อป้องกันการบันทึกผิดรอบบิล'}
            </p>
            <button
              type="button"
              onClick={fetchData}
              className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow cursor-pointer"
            >
              🔄 ลองโหลดใหม่
            </button>
          </div>
        ) : (
          <>
            {/* Progress Card */}
            <div className="bg-white p-4 rounded-2xl shadow-xs border border-[#D9E2EC]/90">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div>
                  <div className="text-xs text-[#52657A] font-medium">ความคืบหน้าการจดมิเตอร์</div>
                  <div className="text-lg font-bold text-[#1E3A5F]">
                    จดแล้ว <span className="text-[#52657A] font-mono">{readCount}</span> / {totalCount} มิเตอร์ ({readPercentage}%)
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = rooms.find((r) => !logMap[r.room_no]);
                    if (next) setReadingRoom(next);
                    else alert('ยอดเยี่ยม! คุณจดมิเตอร์ครบทุกห้องแล้ว 🎉');
                  }}
                  className="px-4 py-2.5 bg-[#1E3A5F] hover:bg-[#162D4A] active:scale-95 text-[#EDF2F7] font-bold text-xs rounded-xl shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                >
                  ▶ ไปห้องที่ยังไม่จด
                </button>
              </div>

              <div className="w-full bg-[#D9E2EC] h-3 rounded-full overflow-hidden">
                <div
                  className="bg-gradient-to-r from-[#52657A] to-[#1E3A5F] h-full rounded-full transition-all duration-300"
                  style={{ width: `${readPercentage}%` }}
                />
              </div>
            </div>

            {/* Search & Read Status Filter */}
            <div className="bg-white p-3.5 rounded-2xl shadow-xs border border-[#D9E2EC]/90 space-y-2.5 text-xs">
              <div className="relative">
                <span className="absolute left-3.5 top-2.5 text-[#52657A] text-sm">🔍</span>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="พิมพ์เลขห้องเพื่อค้นหา เช่น 005, 64-65, 144-145..."
                  className="w-full pl-10 pr-8 py-2.5 bg-[#EDF2F7] border border-[#D9E2EC] rounded-xl outline-none focus:bg-white focus:border-[#1E3A5F] focus:ring-2 focus:ring-[#52657A]/60 font-medium text-[#1E3A5F] placeholder:text-[#52657A]"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-3 top-2.5 text-[#52657A] hover:text-[#1E3A5F] text-sm cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setFilterStatus('all')}
                  className={`py-2.5 text-center rounded-xl font-bold transition cursor-pointer border ${
                    filterStatus === 'all'
                      ? 'bg-[#1E3A5F] text-white border-[#162D4A] shadow-xs'
                      : 'bg-white text-[#334E68] border-[#D9E2EC] hover:bg-[#F8FAFC]'
                  }`}
                >
                  ทั้งหมด ({rooms.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterStatus('unread')}
                  className={`py-2.5 text-center rounded-xl font-bold transition cursor-pointer border ${
                    filterStatus === 'unread'
                      ? 'bg-[#1E3A5F] text-white border-[#162D4A] shadow-xs'
                      : 'bg-white text-[#334E68] border-[#D9E2EC] hover:bg-[#F8FAFC]'
                  }`}
                >
                  ⏳ ยังไม่จด ({rooms.length - readCount})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterStatus('read')}
                  className={`py-2.5 text-center rounded-xl font-bold transition cursor-pointer border ${
                    filterStatus === 'read'
                      ? 'bg-[#1E3A5F] text-white border-[#162D4A] shadow-xs'
                      : 'bg-white text-[#334E68] border-[#D9E2EC] hover:bg-[#F8FAFC]'
                  }`}
                >
                  ✅ จดแล้ว ({readCount})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterStatus('has_note')}
                  className={`py-2.5 text-center rounded-xl font-bold transition cursor-pointer border ${
                    filterStatus === 'has_note'
                      ? 'bg-[#1E3A5F] text-white border-[#162D4A] shadow-xs'
                      : 'bg-white text-[#334E68] border-[#D9E2EC] hover:bg-[#F8FAFC]'
                  }`}
                >
                  📝 มีหมายเหตุ ({noteCount})
                </button>
              </div>
            </div>

            {/* Room List */}
            <div className="space-y-2.5">
              {filteredRooms.length === 0 ? (
                <div className="bg-white p-8 text-center text-[#52657A] rounded-2xl border border-[#D9E2EC]">
                  ไม่พบห้องที่ตรงกับเงื่อนไขค้นหา
                </div>
              ) : (
                filteredRooms.map((room) => {
                  const log = logMap[room.room_no];
                  const isRead = !!log;
                  const prevM = log ? Number(log.prev_meter) : Number(room.latest_meter) || 0;
                  const currM = log ? Number(log.curr_meter) : prevM;
                  const units = log ? Number(log.units_used) : 0;
                  const isPaired = room.room_no.includes('-');

                  return (
                    <div
                      key={room.room_no}
                      onClick={() => setReadingRoom(room)}
                      className={`p-3.5 rounded-2xl border transition active:scale-[0.99] cursor-pointer flex items-center justify-between gap-3 shadow-xs ${
                        isRead
                          ? 'bg-[#D9E2EC]/45 border-[#52657A]'
                          : 'bg-white border-[#D9E2EC]/90 hover:border-[#52657A]'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`px-2.5 min-w-[52px] h-12 rounded-xl flex items-center justify-center font-bold font-mono text-sm shadow-xs shrink-0 ${
                            isRead
                              ? 'bg-emerald-600 text-white'
                              : 'bg-[#1E3A5F] text-[#EDF2F7]'
                          }`}
                        >
                          {room.room_no === '064-065' ? '64-65' : room.room_no}
                        </div>
                        <div>
                          <div className="font-bold text-[#1E3A5F] text-sm flex items-center gap-1.5">
                            <span>ห้อง {formatRoomNo(room.room_no)}</span>
                            {isPaired && (
                              <span className="text-[10px] bg-[#D9E2EC] text-[#1E3A5F] px-1.5 py-0.5 rounded font-bold">
                                ห้องคู่ (มิเตอร์เดียว)
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[#52657A] mt-0.5">
                            ครั้งก่อน: <span className="font-mono font-bold text-[#1E3A5F]">{prevM}</span>
                            {isRead && (
                              <span className="ml-2 text-emerald-800 font-medium">
                                ➔ ครั้งนี้: <b className="font-mono text-[#1E3A5F]">{currM}</b> ({units} หน่วย)
                              </span>
                            )}
                          </div>
                          {log?.note?.trim() && (
                            <div className="mt-1.5 inline-flex items-start gap-1 px-2 py-0.5 bg-[#EDF2F7] border border-[#D9E2EC] text-[#1E3A5F] rounded-lg text-[11px] font-medium max-w-full">
                              <span className="shrink-0">📝</span>
                              <span className="break-words">หมายเหตุ: {log.note}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5">
                        {log?.meter_photo_url && (
                          <img
                            src={log.meter_photo_url}
                            alt={`มิเตอร์ ${room.room_no}`}
                            className="w-12 h-12 object-cover rounded-lg border border-[#52657A] shadow-xs shrink-0"
                          />
                        )}
                        <div className="text-right">
                          {isRead ? (
                            <div className="flex flex-col items-end">
                              <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 text-[11px] font-bold rounded-full">
                                ✅ จดแล้ว
                              </span>
                              <span className="text-[10px] text-[#52657A] mt-1 underline">
                                {log?.meter_photo_url ? 'กดเพื่อดู/แก้ไข' : '⚠️ ยังไม่มีรูป (กดเพิ่ม)'}
                              </span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="px-3.5 py-2 bg-[#52657A] text-white text-xs font-bold rounded-xl shadow-xs hover:bg-[#1E3A5F] transition"
                            >
                              📸 จดมิเตอร์
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </main>

      {readingRoom && period && (
        <MeterReadingModal
          key={readingRoom.room_no}
          room={readingRoom}
          period={period}
          existingLog={logMap[readingRoom.room_no] || null}
          config={config}
          onClose={() => setReadingRoom(null)}
          onSaved={(updatedRoom) => {
            setRooms((prev) =>
              prev.map((r) =>
                r.room_no === updatedRoom.room_no
                  ? {
                      ...updatedRoom,
                      active_debt_plan: updatedRoom.active_debt_plan ?? r.active_debt_plan ?? null,
                    }
                  : r
              )
            );
            fetchData();
          }}
          onNextRoom={() => {
            const next = getNextUnreadRoom(readingRoom.room_no);
            if (next) {
              setReadingRoom(next);
            } else {
              setReadingRoom(null);
              alert('ยินดีด้วย! คุณจดมิเตอร์ครบทุกห้องแล้ว 🎉');
            }
          }}
        />
      )}
    </div>
  );
}
