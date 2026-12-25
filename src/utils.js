const STATION_ROTATION = ['Kabir', 'Laxman', 'Anish', 'Surya'];
const OVERALL_ROTATION = ['Anish', 'Surya', 'Kabir', 'Laxman'];
const ROTATION_ANCHOR = Date.UTC(2026, 8, 22);
const STATION_ANCHOR_INDEX = 1;
const OVERALL_ANCHOR_INDEX = 2;

const positiveModulo = (value, divisor) => ((value % divisor) + divisor) % divisor;

export function getLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getDailyAssignments(date = new Date(), postponedDates = { station: [], overall: [] }) {
  const localDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const isSaturday = new Date(localDay).getUTCDay() === 6;

  if (isSaturday) {
    return { station: null, overall: null, isWorkingDay: false };
  }

  // Fallback for dates before our scheduling anchor
  if (localDay < ROTATION_ANCHOR) {
    return { station: null, overall: OVERALL_ROTATION[0], isWorkingDay: true };
  }

  let overallIndex = OVERALL_ANCHOR_INDEX;
  let stationIndex = STATION_ANCHOR_INDEX;

  let currentStation = null;
  let currentOverall = null;
  let daysSinceLastStation = 0;

  for (let cursor = ROTATION_ANCHOR; cursor <= localDay; cursor += 86400000) {
    const cursorDateObj = new Date(cursor);
    if (cursorDateObj.getUTCDay() === 6) continue; // Skip Saturdays

    const cursorKey = `${cursorDateObj.getUTCFullYear()}-${String(cursorDateObj.getUTCMonth() + 1).padStart(2, '0')}-${String(cursorDateObj.getUTCDate()).padStart(2, '0')}`;
    const isStationPostponed = postponedDates?.station?.includes(cursorKey);
    const isOverallPostponed = postponedDates?.overall?.includes(cursorKey);
    const manualStation = postponedDates?.manualStation?.[cursorKey];
    const manualOverall = postponedDates?.manualOverall?.[cursorKey];

    // --- OVERALL CHECKUP ---
    if (manualOverall) {
      currentOverall = manualOverall;
    } else if (isOverallPostponed) {
      currentOverall = null;
      // We do not advance the overallIndex, effectively "pausing" the rotation for 1 day
    } else {
      currentOverall = OVERALL_ROTATION[overallIndex];
      overallIndex = (overallIndex + 1) % OVERALL_ROTATION.length;
    }

    // --- STATION VISIT ---
    if (manualStation) {
      currentStation = manualStation;
    } else if (isStationPostponed) {
      currentStation = null;
    } else {
      currentStation = STATION_ROTATION[stationIndex];
      stationIndex = (stationIndex + 1) % STATION_ROTATION.length;
    }
  }

  return {
    station: currentStation,
    overall: currentOverall,
    isWorkingDay: true
  };
}

export function getCurrentShiftWindow(date = new Date()) {
  const shiftStart = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
  const shiftEnd = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 0, 0, 0, 0);

  return {
    start: shiftStart.toISOString(),
    end: shiftEnd.toISOString()
  };
}

export function getStoredAssignments(dateKey = getLocalDateKey()) {
  try {
    const raw = localStorage.getItem(`zum_assignments_${dateKey}`);
    if (raw) return JSON.parse(raw);

    const latestRaw = localStorage.getItem('zum_assignments_latest');
    if (latestRaw) {
      const parsed = JSON.parse(latestRaw);
      if (parsed && parsed.date === dateKey && parsed.map) {
        return parsed.map;
      }
    }
    return {};
  } catch (e) {
    return {};
  }
}

export function saveStoredAssignments(map, dateKey = getLocalDateKey()) {
  try {
    localStorage.setItem(`zum_assignments_${dateKey}`, JSON.stringify(map));
    localStorage.setItem('zum_assignments_latest', JSON.stringify({ date: dateKey, map }));
  } catch (e) {}
}

export function parseLocalDateKey(dateKey) {
  if (!dateKey || typeof dateKey !== 'string') return new Date();
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return new Date();
  return new Date(y, m - 1, d);
}

export function formatDateKeyLabel(dateKey, todayKey = getLocalDateKey()) {
  if (!dateKey) return '';
  if (dateKey === todayKey) return 'Today';
  const todayDate = parseLocalDateKey(todayKey);
  const yesterday = new Date(todayDate);
  yesterday.setDate(todayDate.getDate() - 1);
  if (dateKey === getLocalDateKey(yesterday)) return 'Yesterday';
  return parseLocalDateKey(dateKey).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: dateKey.slice(0, 4) !== todayKey.slice(0, 4) ? 'numeric' : undefined
  });
}

// ==========================================
// Home Cycle Key Taken / Key Place Reminders
// ==========================================
export const KEY_TAKEN_PREFIX = 'key_taken:';
const LOCAL_KEY_REMINDERS_STORAGE_KEY = 'zum_key_taken_reminders';

export function buildKeyTakenType(cycleId, staffName) {
  const cleanCycle = encodeURIComponent(String(cycleId || '').trim());
  const cleanStaff = encodeURIComponent(String(staffName || 'Staff').trim());
  return `${KEY_TAKEN_PREFIX}${cleanCycle}:${cleanStaff}`;
}

export function parseKeyTakenRow(row) {
  if (!row || typeof row.type !== 'string' || !row.type.startsWith(KEY_TAKEN_PREFIX)) {
    return null;
  }
  const rest = row.type.slice(KEY_TAKEN_PREFIX.length);
  const sepIdx = rest.indexOf(':');
  const rawCycle = sepIdx >= 0 ? rest.slice(0, sepIdx) : rest;
  const rawStaff = sepIdx >= 0 ? rest.slice(sepIdx + 1) : 'Staff';
  let cycleId = rawCycle;
  let staffName = rawStaff;
  try { cycleId = decodeURIComponent(rawCycle); } catch (e) {}
  try { staffName = decodeURIComponent(rawStaff); } catch (e) {}
  return {
    dateKey: row.date_key,
    cycleId: cycleId.trim(),
    staffName: (staffName || 'Staff').trim(),
    rawType: row.type,
    createdAt: row.created_at || null
  };
}

export function isDueForKeyCheck(dateKey, todayKey = getLocalDateKey()) {
  return Boolean(dateKey && todayKey && dateKey < todayKey);
}

export function getLocalKeyReminders() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY_REMINDERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

export function saveLocalKeyReminders(list) {
  try {
    localStorage.setItem(LOCAL_KEY_REMINDERS_STORAGE_KEY, JSON.stringify(Array.isArray(list) ? list : []));
  } catch (e) {}
}

export function addLocalKeyReminder(item) {
  const existing = getLocalKeyReminders();
  const filtered = existing.filter(
    r => !(r.dateKey === item.dateKey && r.rawType === item.rawType)
  );
  saveLocalKeyReminders([...filtered, item]);
}

export function removeLocalKeyReminderByKey(dateKey, rawType) {
  const existing = getLocalKeyReminders();
  saveLocalKeyReminders(
    existing.filter(r => !(r.dateKey === dateKey && r.rawType === rawType))
  );
}

export function removeLocalKeyRemindersByCycle(cycleId) {
  const target = String(cycleId || '').trim().toLowerCase();
  if (!target) return;
  const existing = getLocalKeyReminders();
  saveLocalKeyReminders(
    existing.filter(r => String(r.cycleId || '').trim().toLowerCase() !== target)
  );
}

// ==========================================
// Admin -> Staff Live Notifications + Sound
// ==========================================
export const ADMIN_NOTIFY_PREFIX = 'admin_notify:';

export function buildAdminNotifyType({ id = Date.now(), category = 'general', targetStaff = 'ALL', message = '' }) {
  const cleanCat = String(category || 'general').replace(/:/g, '').trim() || 'general';
  const cleanStaff = encodeURIComponent(String(targetStaff || 'ALL').trim() || 'ALL');
  const cleanMsg = encodeURIComponent(String(message || '').trim());
  return `${ADMIN_NOTIFY_PREFIX}${id}:${cleanCat}:${cleanStaff}:${cleanMsg}`;
}

export function parseAdminNotifyRow(row) {
  if (!row || typeof row.type !== 'string' || !row.type.startsWith(ADMIN_NOTIFY_PREFIX)) {
    return null;
  }
  const parts = row.type.slice(ADMIN_NOTIFY_PREFIX.length).split(':');
  if (parts.length < 4) return null;
  const [id, category, rawStaff, ...msgParts] = parts;
  let targetStaff = rawStaff;
  let message = msgParts.join(':');
  try { targetStaff = decodeURIComponent(rawStaff); } catch {}
  try { message = decodeURIComponent(message); } catch {}
  if (!message.trim()) return null;
  return {
    id: String(id || row.type),
    dateKey: row.date_key,
    category: category || 'general',
    targetStaff: (targetStaff || 'ALL').trim(),
    message: message.trim(),
    rawType: row.type,
    createdAt: row.created_at || null
  };
}

let sharedAudioCtx = null;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

export function unlockNotificationAudio() {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  } catch {}
}

export const PUSH_SUB_PREFIX = 'push_sub:';

export function buildPushSubType(staffName, subscription) {
  const cleanStaff = encodeURIComponent(String(staffName || 'Staff').trim() || 'Staff');
  return `${PUSH_SUB_PREFIX}${cleanStaff}:${JSON.stringify(subscription)}`;
}

export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

// ==========================================
// Staff Daily Journal Entries
// ==========================================
export const JOURNAL_PREFIX = 'journal:';

export function buildJournalType({ id = Date.now(), staffName = 'Staff', entry = '', reportEntry = '' }) {
  const cleanStaff = encodeURIComponent(String(staffName || 'Staff').trim() || 'Staff');
  const cleanEntry = encodeURIComponent(String(entry || '').trim());
  const cleanReport = String(reportEntry || '').trim();
  if (cleanReport && cleanReport !== String(entry || '').trim()) {
    return `${JOURNAL_PREFIX}${id}:${cleanStaff}:${cleanEntry}::${encodeURIComponent(cleanReport)}`;
  }
  return `${JOURNAL_PREFIX}${id}:${cleanStaff}:${cleanEntry}`;
}

export function parseJournalRow(row) {
  if (!row || typeof row.type !== 'string' || !row.type.startsWith(JOURNAL_PREFIX)) {
    return null;
  }
  const parts = row.type.slice(JOURNAL_PREFIX.length).split(':');
  if (parts.length < 3) return null;
  const [id, rawStaff, ...entryParts] = parts;
  let staffName = rawStaff;
  const combinedEntry = entryParts.join(':');
  const sepIdx = combinedEntry.indexOf('::');
  let rawEntry = sepIdx >= 0 ? combinedEntry.slice(0, sepIdx) : combinedEntry;
  let rawReport = sepIdx >= 0 ? combinedEntry.slice(sepIdx + 2) : '';
  let entry = rawEntry;
  let reportEntry = rawReport;
  try { staffName = decodeURIComponent(rawStaff); } catch {}
  try { entry = decodeURIComponent(rawEntry); } catch {}
  try { reportEntry = rawReport ? decodeURIComponent(rawReport) : ''; } catch {}
  if (!entry.trim()) return null;
  return {
    id: String(id || row.id || row.type),
    rowId: row.id,
    dateKey: row.date_key,
    staffName: (staffName || 'Staff').trim(),
    entry: entry.trim(),
    reportEntry: (reportEntry || entry).trim(),
    rawType: row.type,
    createdAt: row.created_at || null,
  };
}

// ==========================================
// Top Leadership / Gamified Scoreboard
// ==========================================
export const LEADER_SCORE_PREFIX = 'leader_score:';
export const TEAM_LEADER_SETTING_PREFIX = 'setting:team_leader:';
export const LEADERBOARD_RESET_PREFIX = 'setting:leaderboard_reset:';
export const RESOLVED_ISSUE_PREFIX = 'resolved_issue:';
export const EXCUSED_DEDUCTION_PREFIX = 'excused_deduction:';

export function buildResolvedIssueType(taskId, cycleId = '') {
  return `${RESOLVED_ISSUE_PREFIX}${encodeURIComponent(String(taskId || ''))}:${encodeURIComponent(String(cycleId || '').trim())}`;
}

export function parseResolvedIssueRow(row) {
  if (!row || typeof row.type !== 'string' || !row.type.startsWith(RESOLVED_ISSUE_PREFIX)) return null;
  const parts = row.type.slice(RESOLVED_ISSUE_PREFIX.length).split(':');
  if (parts.length < 1) return null;
  let taskId = parts[0] || '';
  let cycleId = parts[1] || '';
  try { taskId = decodeURIComponent(taskId); } catch {}
  try { cycleId = decodeURIComponent(cycleId); } catch {}
  return { taskId: String(taskId), cycleId: String(cycleId), dateKey: row.date_key };
}

export function buildLeaderboardResetType(ts = Date.now()) {
  return `${LEADERBOARD_RESET_PREFIX}${ts}`;
}

export function parseLeaderboardResetRow(row) {
  if (!row || typeof row.type !== 'string' || !row.type.startsWith(LEADERBOARD_RESET_PREFIX)) {
    return 0;
  }
  const n = Number(row.type.slice(LEADERBOARD_RESET_PREFIX.length));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function buildExcusedDeductionType(dateKey = getLocalDateKey(), cycleId = '', staffName = '') {
  const cleanCycle = encodeURIComponent(String(cycleId || '').trim().replace(/^#/, '').toLowerCase());
  const cleanStaff = encodeURIComponent(String(staffName || '').trim().toLowerCase());
  return `${EXCUSED_DEDUCTION_PREFIX}${dateKey}:${cleanCycle}:${cleanStaff}`;
}

export function parseExcusedDeductionRow(row) {
  if (!row || typeof row.type !== 'string' || !row.type.startsWith(EXCUSED_DEDUCTION_PREFIX)) {
    return null;
  }
  const parts = row.type.slice(EXCUSED_DEDUCTION_PREFIX.length).split(':');
  if (parts.length < 3) return null;
  let cid = parts[1];
  let staff = parts.slice(2).join(':');
  try { cid = decodeURIComponent(cid); } catch {}
  try { staff = decodeURIComponent(staff); } catch {}
  if (!parts[0] || !cid || !staff) return null;
  return `${parts[0]}::${cid.trim().replace(/^#/, '').toLowerCase()}::${staff.trim().toLowerCase()}`;
}

export function buildTeamLeaderType(leaderName = '') {
  return `${TEAM_LEADER_SETTING_PREFIX}${encodeURIComponent(String(leaderName || '').trim())}`;
}

export function parseTeamLeaderRow(row) {
  if (!row || row.date_key !== 'GLOBAL' || typeof row.type !== 'string' || !row.type.startsWith(TEAM_LEADER_SETTING_PREFIX)) {
    return null;
  }
  const raw = row.type.slice(TEAM_LEADER_SETTING_PREFIX.length);
  try { return decodeURIComponent(raw).trim(); } catch { return raw.trim(); }
}

export function buildLeaderScoreType({ id = Date.now(), delta = 1, staffName = '', leaderName = 'Leader', note = '', reason = '' }) {
  const cleanDelta = Number(delta) < 0 ? -1 : 1;
  const cleanStaff = encodeURIComponent(String(staffName || '').trim());
  const cleanLeader = encodeURIComponent(String(leaderName || 'Leader').trim());
  const cleanNote = encodeURIComponent(String(note || reason || '').trim());
  return `${LEADER_SCORE_PREFIX}${id}:${cleanDelta}:${cleanStaff}:${cleanLeader}:${cleanNote}`;
}

export function parseLeaderScoreRow(row) {
  if (!row || typeof row.type !== 'string' || !row.type.startsWith(LEADER_SCORE_PREFIX)) {
    return null;
  }
  const parts = row.type.slice(LEADER_SCORE_PREFIX.length).split(':');
  if (parts.length < 5) return null;
  const [id, rawDelta, rawStaff, rawLeader, ...noteParts] = parts;
  let staffName = rawStaff;
  let leaderName = rawLeader;
  let note = noteParts.join(':');
  try { staffName = decodeURIComponent(rawStaff); } catch {}
  try { leaderName = decodeURIComponent(rawLeader); } catch {}
  try { note = decodeURIComponent(note); } catch {}
  const delta = Number(rawDelta) < 0 ? -1 : 1;
  if (!staffName.trim()) return null;
  const cleanNote = note.trim();
  return {
    id: String(id || row.id || row.type),
    timestamp: Number(id) || 0,
    dateKey: row.date_key,
    delta,
    staffName: staffName.trim(),
    leaderName: (leaderName || 'Leader').trim(),
    note: cleanNote,
    reason: cleanNote,
    rawType: row.type,
    createdAt: row.created_at || null,
  };
}

export function computeLeaderboard(scoreRows = [], baseStaff = [], todayKey = getLocalDateKey()) {
  const map = new Map();
  const ensure = (name) => {
    const clean = String(name || '').trim();
    if (!clean) return null;
    const key = clean.toLowerCase();
    if (!map.has(key)) {
      map.set(key, { staff: clean, totalPoints: 0, todayDelta: 0, latestNote: '' });
    }
    return map.get(key);
  };
  baseStaff.forEach(ensure);
  scoreRows.forEach((r) => {
    const item = ensure(r.staffName);
    if (!item) return;
    item.totalPoints += r.delta;
    if (r.dateKey === todayKey) item.todayDelta += r.delta;
    if (r.note) item.latestNote = r.note;
  });
  return Array.from(map.values()).sort((a, b) => b.totalPoints - a.totalPoints || a.staff.localeCompare(b.staff));
}

export function computeRichLeaderboard({
  scoreRows = [],
  taskRows = [],
  journalRows = [],
  excusedKeys = new Set(),
  timeframe = 'daily',
  todayKey = getLocalDateKey(),
  resetAt = 0,
} = {}) {
  const monthPrefix = todayKey.slice(0, 7);
  const weekStartKey = (() => {
    const parts = todayKey.split('-').map(Number);
    const d = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
    d.setDate(d.getDate() - 6);
    return getLocalDateKey(d);
  })();
  const inRange = (dateKey) => {
    if (!dateKey) return false;
    if (timeframe === 'daily') return dateKey === todayKey;
    if (timeframe === 'weekly') return dateKey >= weekStartKey && dateKey <= todayKey;
    if (timeframe === 'monthly') return dateKey.startsWith(monthPrefix);
    return true;
  };
  const isAfterReset = (row) => {
    if (!resetAt || resetAt <= 0) return true;
    const ts = row.timestamp
      || (row.created_at ? new Date(row.created_at).getTime() : 0)
      || (row.createdAt ? new Date(row.createdAt).getTime() : 0)
      || (Number(row.id) > 1e11 ? Number(row.id) : 0);
    return ts >= resetAt;
  };
  const normCycle = (cid) => String(cid || '').trim().replace(/^#/, '').toLowerCase();
  const toDateKey = (row) => {
    if (row.dateKey) return row.dateKey;
    if (row.date_key) return row.date_key;
    if (row.created_at) return getLocalDateKey(new Date(row.created_at));
    return todayKey;
  };

  // Map (dateKey::cycleId) -> { hasGood, hasIssue, issues: [] } for Overall Checkup
  // Also track cycles logged as 'Cycle Damaged' so staff aren't auto-penalized for damaged cycles
  const overallStatusMap = new Map();
  const damagedCycleSet = new Set();
  taskRows.forEach((row) => {
    if (!isAfterReset(row)) return;
    const dk = toDateKey(row);
    if (!inRange(dk)) return;
    const cid = normCycle(row.cycle_id);
    if (!cid) return;
    const key = `${dk}::${cid}`;
    if (row.task_type === 'Cycle Damaged') {
      damagedCycleSet.add(key);
      return;
    }
    if (row.task_type !== 'Overall Checkup') return;
    const cur = overallStatusMap.get(key) || { hasGood: false, hasIssue: false, issues: [] };
    if (row.condition === 'issue') {
      cur.hasIssue = true;
      cur.issues.push({
        issue: String(row.issue || '').trim() || 'Issue found in Overall Checkup',
        checker: String(row.staff_name || '').trim() || 'Overall Check',
        timestamp: row.created_at ? new Date(row.created_at).getTime() : 0,
      });
    } else {
      cur.hasGood = true;
    }
    overallStatusMap.set(key, cur);
  });

  const map = new Map();
  const ensure = (name) => {
    const clean = String(name || '').trim();
    if (!clean) return null;
    const key = clean.toLowerCase();
    if (!map.has(key)) {
      map.set(key, {
        staff: clean,
        totalPoints: 0,
        routinePoints: 0,
        routineUnverified: 0,
        overallIssueDeductions: 0,
        journalPoints: 0,
        leaderPositive: 0,
        leaderDeductions: 0,
        shiftDates: new Set(),
        deductionDates: new Set(),
        latestShift: '',
        feedback: [],
      });
    }
    return map.get(key);
  };

  // 1. Routine Checkup: +1 if Overall Checkup is GOOD; -1 if Overall Checkup found an ISSUE on that cycle
  const seenRoutine = new Set();
  taskRows.forEach((row) => {
    if (row.task_type !== 'Routine Checkup') return;
    if (!isAfterReset(row)) return;
    const dk = toDateKey(row);
    if (!inRange(dk)) return;
    const cid = normCycle(row.cycle_id);
    const staff = String(row.staff_name || '').trim();
    if (!cid || !staff) return;
    const uniq = `${dk}::${staff.toLowerCase()}::${cid}`;
    if (seenRoutine.has(uniq)) return;
    seenRoutine.add(uniq);

    const item = ensure(staff);
    if (!item) return;
    item.shiftDates.add(dk);

    const ov = overallStatusMap.get(`${dk}::${cid}`);
    const rowTs = row.created_at ? new Date(row.created_at).getTime() : 0;
    // Fair Auto-Rule:
    // 1. If staff honestly reported an issue in Routine (needs mechanic/repair) -> 0 deduction, never penalized.
    if (row.condition === 'issue') {
      return;
    }
    // 2. Routine = Good + Overall = Good -> +1 pt
    const isGoodVerified = Boolean(ov && ov.hasGood && !ov.hasIssue);
    if (isGoodVerified) {
      item.routinePoints += 1;
      item.totalPoints += 1;
      item.feedback.push({
        staffName: item.staff,
        cycleId: String(row.cycle_id),
        delta: 1,
        reason: `Cycle #${row.cycle_id} — Routine verified Good in Overall`,
        leaderName: 'Auto (Overall Good)',
        dateKey: dk,
        timestamp: rowTs,
        source: 'routine_good',
        rawType: `auto_good:${dk}:${cid}:${staff}`,
      });
    } else if (ov && ov.hasIssue) {
      // 3. Routine = Good + Overall = Issue -> -1 pt ONLY if not logged as Cycle Damaged and not excused by Leader/Superadmin
      const excuseKey = `${dk}::${cid}::${staff.toLowerCase()}`;
      if (damagedCycleSet.has(`${dk}::${cid}`) || (excusedKeys && excusedKeys.has(excuseKey))) {
        return;
      }
      item.overallIssueDeductions += 1;
      item.totalPoints -= 1;
      item.deductionDates.add(dk);
      const firstIss = ov.issues[0] || {};
      const detail = firstIss.issue || 'Issue found in Overall Checkup';
      item.feedback.push({
        staffName: item.staff,
        cycleId: String(row.cycle_id),
        excuseKey,
        delta: -1,
        reason: `Cycle #${row.cycle_id} — Marked Good in Routine, Overall found: ${detail}`,
        leaderName: firstIss.checker ? `Overall (${firstIss.checker})` : 'Auto (Overall Issue)',
        dateKey: dk,
        timestamp: firstIss.timestamp || rowTs,
        source: 'overall_issue',
        rawType: `auto_issue:${dk}:${cid}:${staff}`,
      });
    } else {
      item.routineUnverified += 1;
    }
  });

  // 2. Daily Journal: Auto +1 per day (max 1 per staff per day)
  const seenJournal = new Set();
  journalRows.forEach((row) => {
    if (!isAfterReset(row)) return;
    const dk = toDateKey(row);
    if (!inRange(dk)) return;
    const staff = String(row.staffName || '').trim();
    if (!staff) return;
    const item = ensure(staff);
    if (!item) return;
    item.shiftDates.add(dk);
    if (row.shift) item.latestShift = row.shift;

    const uniq = `${dk}::${staff.toLowerCase()}`;
    if (seenJournal.has(uniq)) return;
    seenJournal.add(uniq);
    item.journalPoints += 1;
    item.totalPoints += 1;
    item.feedback.push({
      staffName: item.staff,
      delta: 1,
      reason: `Daily Journal completed${row.shift ? ` (${row.shift})` : ''}`,
      leaderName: 'Auto (Journal)',
      dateKey: dk,
      timestamp: row.timestamp || 0,
      source: 'journal',
      rawType: `auto_journal:${dk}:${staff}`,
    });
  });

  // 3. Leader Scores (+1 Perfect / -1 Deduct)
  scoreRows.forEach((row) => {
    if (!isAfterReset(row)) return;
    const dk = toDateKey(row);
    if (!inRange(dk)) return;
    const item = ensure(row.staffName);
    if (!item) return;
    item.shiftDates.add(dk);
    if (row.delta > 0) {
      item.leaderPositive += row.delta;
    } else if (row.delta < 0) {
      item.leaderDeductions += Math.abs(row.delta);
      item.deductionDates.add(dk);
    }
    item.totalPoints += row.delta;
    item.feedback.push({
      staffName: item.staff,
      delta: row.delta,
      reason: row.note || row.reason || '—',
      leaderName: row.leaderName || 'Team Leader',
      dateKey: dk,
      timestamp: row.timestamp || 0,
      source: 'leader',
      rawType: row.rawType,
    });
  });

  return Array.from(map.values())
    .map((item) => {
      const positive = item.routinePoints + item.leaderPositive;
      const evaluated = item.routinePoints + item.routineUnverified + item.overallIssueDeductions + item.leaderPositive + item.leaderDeductions;
      const accuracy = evaluated > 0 ? Math.round((positive / evaluated) * 100) : null;
      const shiftCount = Math.max(1, item.shiftDates.size);
      const ptsPerShift = Number((item.totalPoints / shiftCount).toFixed(1));
      const sortedDates = Array.from(item.shiftDates).sort().reverse();
      let streak = 0;
      for (const dk of sortedDates) {
        if (item.deductionDates.has(dk)) break;
        streak += 1;
      }
      return {
        staff: item.staff,
        totalPoints: item.totalPoints,
        routinePoints: item.routinePoints,
        routineUnverified: item.routineUnverified,
        overallIssueDeductions: item.overallIssueDeductions,
        journalPoints: item.journalPoints,
        leaderPositive: item.leaderPositive,
        leaderDeductions: item.leaderDeductions,
        accuracy,
        ptsPerShift,
        streak,
        latestShift: item.latestShift || '',
        feedback: item.feedback.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)),
      };
    })
    .sort((a, b) => b.totalPoints - a.totalPoints || (b.accuracy ?? -1) - (a.accuracy ?? -1) || a.staff.localeCompare(b.staff));
}

export function playNotificationSound() {
  try {
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate([180, 90, 180]);
    }
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const notes = [1046.5, 1318.5, 1567.98]; // C6 -> E6 -> G6 pleasant chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + idx * 0.12;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.22, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.36);
    });
    return true;
  } catch {
    return false;
  }
}
