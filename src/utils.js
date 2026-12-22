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

export function buildJournalType({ id = Date.now(), staffName = 'Staff', entry = '' }) {
  const cleanStaff = encodeURIComponent(String(staffName || 'Staff').trim() || 'Staff');
  const cleanEntry = encodeURIComponent(String(entry || '').trim());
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
  let entry = entryParts.join(':');
  try { staffName = decodeURIComponent(rawStaff); } catch {}
  try { entry = decodeURIComponent(entry); } catch {}
  if (!entry.trim()) return null;
  return {
    id: String(id || row.id || row.type),
    rowId: row.id,
    dateKey: row.date_key,
    staffName: (staffName || 'Staff').trim(),
    entry: entry.trim(),
    rawType: row.type,
    createdAt: row.created_at || null,
  };
}

// ==========================================
// Top Leadership / Gamified Scoreboard
// ==========================================
export const LEADER_SCORE_PREFIX = 'leader_score:';
export const TEAM_LEADER_SETTING_PREFIX = 'setting:team_leader:';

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

export function buildLeaderScoreType({ id = Date.now(), delta = 1, staffName = '', leaderName = 'Leader', note = '' }) {
  const cleanDelta = Number(delta) < 0 ? -1 : 1;
  const cleanStaff = encodeURIComponent(String(staffName || '').trim());
  const cleanLeader = encodeURIComponent(String(leaderName || 'Leader').trim());
  const cleanNote = encodeURIComponent(String(note || '').trim());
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
  return {
    id: String(id || row.id || row.type),
    dateKey: row.date_key,
    delta,
    staffName: staffName.trim(),
    leaderName: (leaderName || 'Leader').trim(),
    note: note.trim(),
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
