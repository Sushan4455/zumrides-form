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

const P_SETTINGS = 'pts_settings:';
const P_LEDGER = 'pts_ledger:';
const P_TASK = 'pts_task:';
const P_DISPUTE = 'pts_dispute:';
const P_RECHECK = 'pts_recheck:';
const P_ATT = 'pts_att:';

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

function makeId() {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function parsePrefixedRows(rows = [], prefix) {
  const byId = new Map();
  rows.forEach(r => {
    if (!r || typeof r.type !== 'string' || !r.type.startsWith(prefix)) return;
    try {
      const obj = JSON.parse(r.type.slice(prefix.length));
      if (!obj) return;
      const id = String(obj.id || r.id || r.type);
      const rev = Number(obj._rev || new Date(obj.updated_at || obj.created_at || 0).getTime() || 0);
      const prev = byId.get(id);
      if (!prev || rev >= prev._rev) {
        byId.set(id, { ...obj, id, _rev: rev });
      }
    } catch {}
  });
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
  );
}

async function savePrefixedRecord(prefix, dateKey, obj) {
  const payload = {
    ...obj,
    id: String(obj.id || makeId()),
    created_at: obj.created_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
    _rev: Date.now(),
  };
  const { error } = await supabase
    .from('schedule_overrides')
    .insert([{ date_key: dateKey, type: `${prefix}${JSON.stringify(payload)}` }]);
  if (error) throw error;
  return payload;
}

export async function loadPointsSystemData() {
  const { data, error } = await supabase
    .from('schedule_overrides')
    .select('*')
    .like('type', 'pts_%')
    .order('id', { ascending: false })
    .limit(2000);

  if (error) throw error;
  const rows = data || [];

  const settingsList = parsePrefixedRows(rows, P_SETTINGS);
  const latestSettings = settingsList.length > 0
    ? { ...DEFAULT_POINTS_SETTINGS, ...settingsList.sort((a, b) => (b._rev || 0) - (a._rev || 0))[0] }
    : { ...DEFAULT_POINTS_SETTINGS };

  return {
    missingTable: false,
    settings: latestSettings,
    ledger: parsePrefixedRows(rows, P_LEDGER),
    workTasks: parsePrefixedRows(rows, P_TASK),
    disputes: parsePrefixedRows(rows, P_DISPUTE),
    rechecks: parsePrefixedRows(rows, P_RECHECK),
    attendance: parsePrefixedRows(rows, P_ATT),
  };
}

export async function savePointsSettings(nextSettings) {
  const payload = {
    id: 'global_settings',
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
  };
  return savePrefixedRecord(P_SETTINGS, 'GLOBAL', payload);
}

export async function insertLedgerEntry(entry) {
  const workDate = entry.work_date || getLocalDateKey();
  return savePrefixedRecord(P_LEDGER, workDate, { ...entry, work_date: workDate });
}

export async function updateLedgerEntry(entry, patch) {
  const workDate = entry.work_date || getLocalDateKey();
  return savePrefixedRecord(P_LEDGER, workDate, { ...entry, ...patch, id: entry.id, work_date: workDate });
}

export async function insertWorkTask(task) {
  const workDate = task.work_date || getLocalDateKey();
  return savePrefixedRecord(P_TASK, workDate, { ...task, work_date: workDate });
}

export async function updateWorkTask(task, patch) {
  const workDate = task.work_date || getLocalDateKey();
  return savePrefixedRecord(P_TASK, workDate, { ...task, ...patch, id: task.id, work_date: workDate });
}

export async function insertDispute(dispute) {
  return savePrefixedRecord(P_DISPUTE, getLocalDateKey(), dispute);
}

export async function updateDispute(dispute, patch) {
  return savePrefixedRecord(P_DISPUTE, getLocalDateKey(), { ...dispute, ...patch, id: dispute.id });
}

export async function updateRecheck(rc, patch) {
  return savePrefixedRecord(P_RECHECK, rc.recheck_date || getLocalDateKey(), { ...rc, ...patch, id: rc.id });
}

export async function insertAttendance(att) {
  const workDate = att.work_date || getLocalDateKey();
  return savePrefixedRecord(P_ATT, workDate, { ...att, work_date: workDate });
}

/**
 * Anti-cheating: Record routine checkup point (+1) at most ONCE per cycle per day.
 */
export async function recordRoutinePointIfEligible({ staffName, cycleId, condition, proofText = '', workDate = getLocalDateKey() }) {
  try {
    const cleanStaff = String(staffName || '').trim();
    const cleanCycle = String(cycleId || '').trim().replace(/^#/, '');
    if (!cleanStaff || !cleanCycle) return { awarded: false, reason: 'missing_fields' };

    const { data: existingRows } = await supabase
      .from('schedule_overrides')
      .select('*')
      .eq('date_key', workDate)
      .like('type', `${P_LEDGER}%`);

    const todaysLedger = parsePrefixedRows(existingRows || [], P_LEDGER);
    const dup = todaysLedger.find(
      r => r.task_type === 'routine' && normCycleId(r.cycle_id) === normCycleId(cleanCycle) && r.status !== 'reversed'
    );
    if (dup) return { awarded: false, reason: 'duplicate_cycle_today' };

    const { data: sRows } = await supabase
      .from('schedule_overrides')
      .select('*')
      .eq('date_key', 'GLOBAL')
      .like('type', `${P_SETTINGS}%`);
    const sList = parsePrefixedRows(sRows || [], P_SETTINGS);
    const pts = Number(sList[0]?.routine_pts ?? DEFAULT_POINTS_SETTINGS.routine_pts);

    await insertLedgerEntry({
      work_date: workDate,
      staff_name: cleanStaff,
      cycle_id: cleanCycle,
      task_type: 'routine',
      proof_text: proofText || `Condition: ${condition || 'good'}`,
      points: pts,
      status: 'approved',
      reason: `Routine checkup on Cycle #${cleanCycle} (${condition === 'issue' ? 'Issue Reported' : 'All Good'})`,
      actor_name: 'System',
    });
    return { awarded: true, points: pts };
  } catch {
    return { awarded: false, reason: 'error' };
  }
}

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

  await insertLedgerEntry({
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
  });

  await insertLedgerEntry({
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
  });
}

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

  const created = [];
  for (const r of picked) {
    const saved = await savePrefixedRecord(P_RECHECK, dateKey, {
      recheck_date: dateKey,
      cycle_id: r.cycle_id,
      original_ledger_id: r.id,
      original_staff: r.staff_name,
      status: 'pending',
    });
    created.push(saved);
  }
  return created;
}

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

  const excludedDates = new Set();
  attendanceRows.forEach(a => {
    if (!inRange(a.work_date)) return;
    const staffKey = normName(a.staff_name);
    if (!staffKey) return;
    if (a.status === 'absent' || a.status === 'approved_leave') {
      excludedDates.add(`${staffKey}::${a.work_date}`);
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

  attendanceRows.forEach(a => {
    if (!inRange(a.work_date) || a.status !== 'worked') return;
    const item = ensure(a.staff_name);
    if (item && !excludedDates.has(`${normName(item.staff)}::${a.work_date}`)) {
      item.workedDates.add(a.work_date);
    }
  });

  ledgerRows.forEach(row => {
    if (!inRange(row.work_date)) return;
    const item = ensure(row.staff_name);
    if (!item) return;
    const pts = Number(row.points) || 0;
    const staffKey = normName(item.staff);

    item.entries.push(row);

    if (row.status === 'approved') {
      item.totalPoints += pts;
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
      const rewardQualified = daysWorked >= minDays;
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
