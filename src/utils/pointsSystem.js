import { supabase } from '../supabaseClient';
import { getLocalDateKey } from '../utils';

export const DEFAULT_POINTS_SETTINGS = {
  routine_pts: 1,
  battery_test_pts: 2,
  gps_install_pts: 5,
  repair_min_pts: 3,
  repair_max_pts: 8,
  other_work_pts_per_hr: 3,
  diagnosis_pts: 2,
  wrong_all_good_penalty: 2,
  leader_monthly_budget: 50,
  min_days_for_reward: 15,
  recheck_sample_pct: 5,
};

export const TASK_TYPE_LABELS = {
  routine: 'Routine Checkup',
  battery_test: 'Battery Test',
  gps_install: 'GPS Installation',
  repair: 'Repair',
  diagnosis: 'Diagnosis (Unfixable)',
  other_work: 'Other Assigned Work',
  leader_bonus: 'Leader Bonus',
  wrong_all_good_reversal: 'Wrong "All Good" Reversal',
  wrong_all_good_penalty: 'Wrong "All Good" Penalty',
  dispute_reversal: 'Dispute Overturned',
};

export function normName(n) {
  return String(n || '').trim().toLowerCase();
}

export function namesMatch(a, b) {
  const ca = normName(a);
  const cb = normName(b);
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  return ca.split(/\s+/)[0] === cb.split(/\s+/)[0];
}

export function normCycleId(cid) {
  return String(cid || '').trim().replace(/^#/, '').toLowerCase();
}

export async function loadPointsSystemData() {
  const [settingsRes, ledgerRes, tasksRes, disputesRes, rechecksRes, attendanceRes] = await Promise.all([
    supabase.from('points_settings').select('*').eq('id', 1).maybeSingle(),
    supabase.from('points_ledger').select('*').order('created_at', { ascending: false }).limit(1500),
    supabase.from('work_tasks').select('*').order('created_at', { ascending: false }).limit(300),
    supabase.from('point_disputes').select('*').order('created_at', { ascending: false }).limit(300),
    supabase.from('leader_rechecks').select('*').order('created_at', { ascending: false }).limit(300),
    supabase.from('staff_attendance').select('*').order('work_date', { ascending: false }).limit(1000),
  ]);

  const missingTable =
    settingsRes.error?.code === '42P01' ||
    ledgerRes.error?.code === '42P01' ||
    String(ledgerRes.error?.message || '').toLowerCase().includes('points_ledger');

  return {
    missingTable,
    settings: { ...DEFAULT_POINTS_SETTINGS, ...(settingsRes.data || {}) },
    ledger: ledgerRes.data || [],
    workTasks: tasksRes.data || [],
    disputes: disputesRes.data || [],
    rechecks: rechecksRes.data || [],
    attendance: attendanceRes.data || [],
  };
}

export async function savePointsSettings(nextSettings) {
  const payload = {
    id: 1,
    routine_pts: Number(nextSettings.routine_pts) || 1,
    battery_test_pts: Number(nextSettings.battery_test_pts) || 2,
    gps_install_pts: Number(nextSettings.gps_install_pts) || 5,
    repair_min_pts: Number(nextSettings.repair_min_pts) || 3,
    repair_max_pts: Number(nextSettings.repair_max_pts) || 8,
    other_work_pts_per_hr: Number(nextSettings.other_work_pts_per_hr) || 3,
    diagnosis_pts: Number(nextSettings.diagnosis_pts) || 2,
    wrong_all_good_penalty: Number(nextSettings.wrong_all_good_penalty) || 2,
    leader_monthly_budget: Number(nextSettings.leader_monthly_budget) || 50,
    min_days_for_reward: Number(nextSettings.min_days_for_reward) || 15,
    recheck_sample_pct: Number(nextSettings.recheck_sample_pct) || 5,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from('points_settings').upsert([payload], { onConflict: 'id' });
  if (error) throw error;
  return payload;
}

/**
 * Anti-cheating: Record routine checkup point (+1) at most ONCE per cycle per day.
 * Safe no-op if points_ledger table hasn't been created yet.
 */
export async function recordRoutinePointIfEligible({ staffName, cycleId, condition, proofText = '', workDate = getLocalDateKey() }) {
  try {
    const cleanStaff = String(staffName || '').trim();
    const cleanCycle = String(cycleId || '').trim().replace(/^#/, '');
    if (!cleanStaff || !cleanCycle) return { awarded: false, reason: 'missing_fields' };

    // Anti-cheat check: already awarded for this cycle today?
    const { data: existing, error: qErr } = await supabase
      .from('points_ledger')
      .select('id')
      .eq('task_type', 'routine')
      .eq('work_date', workDate)
      .ilike('cycle_id', cleanCycle)
      .neq('status', 'reversed')
      .limit(1);

    if (qErr) return { awarded: false, reason: 'table_unavailable' };
    if (existing && existing.length > 0) {
      return { awarded: false, reason: 'duplicate_cycle_today' };
    }

    const { data: settingsRow } = await supabase.from('points_settings').select('routine_pts').eq('id', 1).maybeSingle();
    const pts = Number(settingsRow?.routine_pts ?? DEFAULT_POINTS_SETTINGS.routine_pts);

    const { error: insErr } = await supabase.from('points_ledger').insert([{
      work_date: workDate,
      staff_name: cleanStaff,
      cycle_id: cleanCycle,
      task_type: 'routine',
      proof_text: proofText || `Condition: ${condition || 'good'}`,
      points: pts,
      status: 'approved',
      reason: `Routine checkup on Cycle #${cleanCycle} (${condition === 'issue' ? 'Issue Reported' : 'All Good'})`,
      actor_name: 'System',
    }]);

    if (insErr) return { awarded: false, reason: insErr.message };
    return { awarded: true, points: pts };
  } catch {
    return { awarded: false, reason: 'error' };
  }
}

/**
 * Immutable append-only Wrong "All Good" Penalty:
 * Within 24h of a routine checkup marked All Good, leader confirms with text notes.
 * Adds TWO new ledger entries: -1 reversal + -2 penalty (never mutates original totals).
 */
export async function applyWrongAllGoodPenalty({ originalEntry, leaderName, note, settings = DEFAULT_POINTS_SETTINGS }) {
  if (!originalEntry) throw new Error('Original routine entry not found.');
  const ageMs = Date.now() - new Date(originalEntry.created_at).getTime();
  if (ageMs > 24 * 60 * 60 * 1000) {
    throw new Error('Wrong "All Good" penalty can only be applied within 24 hours of the checkup.');
  }
  const cleanNote = String(note || '').trim();
  if (!cleanNote) throw new Error('A written confirmation note is required.');

  const routinePts = Math.abs(Number(originalEntry.points || settings.routine_pts || 1));
  const extraPenalty = Math.abs(Number(settings.wrong_all_good_penalty ?? 2));
  const todayKey = getLocalDateKey();

  const rows = [
    {
      work_date: todayKey,
      staff_name: originalEntry.staff_name,
      cycle_id: originalEntry.cycle_id || '',
      task_type: 'wrong_all_good_reversal',
      proof_text: cleanNote,
      points: -routinePts,
      status: 'approved',
      reason: `Cycle #${originalEntry.cycle_id} — Wrong "All Good" (removed +${routinePts} pt): ${cleanNote}`,
      actor_name: leaderName,
      ref_entry_id: originalEntry.id,
    },
    {
      work_date: todayKey,
      staff_name: originalEntry.staff_name,
      cycle_id: originalEntry.cycle_id || '',
      task_type: 'wrong_all_good_penalty',
      proof_text: cleanNote,
      points: -extraPenalty,
      status: 'approved',
      reason: `Cycle #${originalEntry.cycle_id} — Wrong "All Good" penalty (-${extraPenalty} pts): ${cleanNote}`,
      actor_name: leaderName,
      ref_entry_id: originalEntry.id,
    },
  ];

  const { error } = await supabase.from('points_ledger').insert(rows);
  if (error) throw error;
}

/**
 * Compute how many bonus points a leader has already awarded this calendar month.
 */
export function getLeaderMonthlyBonusUsed(ledgerRows = [], leaderName = '', todayKey = getLocalDateKey()) {
  const monthPrefix = todayKey.slice(0, 7);
  return ledgerRows
    .filter(r =>
      r.task_type === 'leader_bonus' &&
      r.status === 'approved' &&
      String(r.work_date || '').startsWith(monthPrefix) &&
      namesMatch(r.actor_name, leaderName)
    )
    .reduce((sum, r) => sum + Math.max(0, Number(r.points) || 0), 0);
}

/**
 * Pick 5% (editable) of today's routine-checked cycles at random for leader recheck.
 */
export async function generateDailyRandomRechecks({ ledgerRows = [], existingRechecks = [], dateKey = getLocalDateKey(), pct = 5 }) {
  const alreadyPicked = new Set(
    existingRechecks
      .filter(r => r.recheck_date === dateKey)
      .map(r => normCycleId(r.cycle_id))
  );

  const todaysRoutines = ledgerRows.filter(
    r => r.task_type === 'routine' && r.work_date === dateKey && r.status === 'approved' && r.cycle_id
  );
  if (todaysRoutines.length === 0) return [];

  const targetCount = Math.max(1, Math.ceil((todaysRoutines.length * (Number(pct) || 5)) / 100));
  const needed = targetCount - alreadyPicked.size;
  if (needed <= 0) return [];

  const pool = todaysRoutines.filter(r => !alreadyPicked.has(normCycleId(r.cycle_id)));
  const shuffled = [...pool].sort(() => Math.random() - 0.5);
  const picked = shuffled.slice(0, needed);
  if (picked.length === 0) return [];

  const toInsert = picked.map(r => ({
    recheck_date: dateKey,
    cycle_id: r.cycle_id,
    original_ledger_id: r.id,
    original_staff: r.staff_name,
    status: 'pending',
  }));
  const { data, error } = await supabase.from('leader_rechecks').insert(toInsert).select('*');
  if (error) throw error;
  return data || [];
}

/**
 * Fair Staff Ranking Engine:
 * - Score = Total Approved Points / Days Worked
 * - Excludes absent & approved_leave days
 * - Days spent on other assigned work count as days worked
 * - Minimum 15 days worked in a month to qualify for reward
 */
export function computeFairLeaderboard({
  ledgerRows = [],
  attendanceRows = [],
  settings = DEFAULT_POINTS_SETTINGS,
  timeframe = 'monthly',
  todayKey = getLocalDateKey(),
} = {}) {
  const monthPrefix = todayKey.slice(0, 7);
  const weekStartKey = (() => {
    const [y, m, d] = todayKey.split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    dt.setDate(dt.getDate() - 6);
    return getLocalDateKey(dt);
  })();

  const inRange = (dk) => {
    if (!dk) return false;
    if (timeframe === 'daily') return dk === todayKey;
    if (timeframe === 'weekly') return dk >= weekStartKey && dk <= todayKey;
    if (timeframe === 'monthly') return dk.startsWith(monthPrefix);
    return true;
  };

  // Track excluded days (absent / approved_leave) per staff::date
  const excludedDates = new Set();
  const explicitWorkedDates = new Map();
  attendanceRows.forEach(a => {
    if (!inRange(a.work_date)) return;
    const staffKey = normName(a.staff_name);
    if (!staffKey) return;
    if (a.status === 'absent' || a.status === 'approved_leave') {
      excludedDates.add(`${staffKey}::${a.work_date}`);
    } else if (a.status === 'worked') {
      if (!explicitWorkedDates.has(staffKey)) explicitWorkedDates.set(staffKey, new Set());
      explicitWorkedDates.get(staffKey).add(a.work_date);
    }
  });

  const map = new Map();
  const ensure = (name) => {
    const clean = String(name || '').trim();
    if (!clean) return null;
    const key = normName(clean);
    if (!map.has(key)) {
      map.set(key, {
        staff: clean,
        totalPoints: 0,
        pendingPoints: 0,
        workedDates: new Set(),
        entries: [],
      });
    }
    return map.get(key);
  };

  // Seed explicit worked days
  attendanceRows.forEach(a => {
    if (!inRange(a.work_date) || a.status !== 'worked') return;
    const item = ensure(a.staff_name);
    if (item && !excludedDates.has(`${normName(item.staff)}::${a.work_date}`)) {
      item.workedDates.add(a.work_date);
    }
  });

  // Aggregate immutable ledger rows
  ledgerRows.forEach(row => {
    if (!inRange(row.work_date)) return;
    const item = ensure(row.staff_name);
    if (!item) return;
    const pts = Number(row.points) || 0;
    const staffKey = normName(item.staff);

    item.entries.push(row);

    if (row.status === 'approved') {
      item.totalPoints += pts;
      // Count work day for real work tasks (routine, battery, gps, repair, diagnosis, other_work)
      const isWorkTask = ['routine', 'battery_test', 'gps_install', 'repair', 'diagnosis', 'other_work'].includes(row.task_type);
      if (isWorkTask && !excludedDates.has(`${staffKey}::${row.work_date}`)) {
        item.workedDates.add(row.work_date);
      }
    } else if (row.status === 'pending') {
      item.pendingPoints += pts;
    }
  });

  const minDays = Number(settings.min_days_for_reward ?? 15);

  return Array.from(map.values())
    .map(item => {
      const daysWorked = item.workedDates.size;
      const score = daysWorked > 0 ? Number((item.totalPoints / daysWorked).toFixed(2)) : Number(item.totalPoints.toFixed(2));
      const rewardQualified = timeframe === 'monthly' ? daysWorked >= minDays : daysWorked >= minDays;
      return {
        staff: item.staff,
        score,
        totalPoints: Number(item.totalPoints.toFixed(1)),
        pendingPoints: Number(item.pendingPoints.toFixed(1)),
        daysWorked,
        rewardQualified,
        minDaysForReward: minDays,
        entries: item.entries.sort((a, b) => new Date(b.created_at) - new Date(a.created_at)),
      };
    })
    .sort((a, b) => b.score - a.score || b.totalPoints - a.totalPoints || a.staff.localeCompare(b.staff));
}
