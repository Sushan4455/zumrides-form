import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, StyleSheet, ActivityIndicator, Alert, Modal
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import {
  ArrowLeft, BellRing, FileText, Save, Sparkles, Trash2, Users, ClipboardList, Database,
  AlertTriangle, Wrench, Send, X, Camera, KeyRound, Home, BookOpen
} from 'lucide-react-native';
import { supabase } from '../supabaseClient';
import { COLORS } from '../theme';
import {
  KNOWN_STAFF,
  getCurrentShiftWindow,
  getLocalDateKey,
  formatDateKeyLabel,
  buildAdminNotifyType,
  parseAdminNotifyRow,
  ADMIN_NOTIFY_PREFIX,
  parseJournalRow,
  JOURNAL_PREFIX,
  buildTeamLeaderType,
  parseTeamLeaderRow,
  TEAM_LEADER_SETTING_PREFIX,
  LEADER_SCORE_PREFIX,
  LEADERBOARD_RESET_PREFIX,
  buildLeaderboardResetType,
  RESOLVED_ISSUE_PREFIX,
  buildResolvedIssueType,
  parseResolvedIssueRow,
  extractAssignmentsFromBase64WithAI,
  generateReportSummaryWithAI,
} from '../utils/operations';

export default function AdminScreen({ onExitAdmin }) {
  const [password, setPassword] = useState('');
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authError, setAuthError] = useState('');

  const [activeTab, setActiveTab] = useState('reports'); // reports | assign | archive | issues | repaired
  const [loading, setLoading] = useState(false);
  const [reportData, setReportData] = useState({ routine: {}, pretask: {}, overall: [], deep_cleaning: [], maintenance: [], battery_swaps: [], home_cycles: [], battery_tests: [] });
  const [assignments, setAssignments] = useState({});
  const [assignmentRows, setAssignmentRows] = useState([]);
  const [archiveRows, setArchiveRows] = useState([]);
  const [archiveSearch, setArchiveSearch] = useState('');

  // Report summary overrides
  const [overrides, setOverrides] = useState({ executive: '', routine: '', individual: '', extra: '', exportedRoutine: null });
  const [savingReport, setSavingReport] = useState(false);
  const [summarizing, setSummarizing] = useState(false);

  // Assign form
  const [assignStaff, setAssignStaff] = useState('');
  const [assignCycles, setAssignCycles] = useState('');
  const [scanningPage, setScanningPage] = useState(false);

  // Notify modal
  const [showNotifyModal, setShowNotifyModal] = useState(false);
  const [notifyCategory, setNotifyCategory] = useState('home_cycle');
  const [notifyTarget, setNotifyTarget] = useState('ALL');
  const [notifyMessage, setNotifyMessage] = useState('Please update your Home Cycle form now.');
  const [activeNotices, setActiveNotices] = useState([]);
  const [sendingNotify, setSendingNotify] = useState(false);
  const [journalEntries, setJournalEntries] = useState([]);
  const [teamLeaderInput, setTeamLeaderInput] = useState('');
  const [resolvedIssueIds, setResolvedIssueIds] = useState(() => new Set());
  const [resolvedCycleIds, setResolvedCycleIds] = useState(() => new Set());

  const [journalOffset, setJournalOffset] = useState(0);
  const [journalDayEntries, setJournalDayEntries] = useState([]);
  const [journalLoading, setJournalLoading] = useState(false);

  const todayKey = getLocalDateKey();
  const journalDateKey = (() => {
    const d = new Date();
    d.setDate(d.getDate() - journalOffset);
    return getLocalDateKey(d);
  })();

  useEffect(() => {
    if (!isAuthenticated || activeTab !== 'journal') return undefined;
    let cancelled = false;
    const run = async () => {
      setJournalLoading(true);
      try {
        const { data } = await supabase
          .from('schedule_overrides')
          .select('*')
          .eq('date_key', journalDateKey)
          .like('type', `${JOURNAL_PREFIX}%`)
          .order('id', { ascending: true });
        if (!cancelled) setJournalDayEntries((data || []).map(parseJournalRow).filter(Boolean));
      } catch {
        if (!cancelled) setJournalDayEntries([]);
      }
      if (!cancelled) setJournalLoading(false);
    };
    run();
    return () => { cancelled = true; };
  }, [isAuthenticated, activeTab, journalDateKey]);

  const fetchAllAdminData = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    try {
      const { start, end } = getCurrentShiftWindow();
      const [tasksRes, maintRes, swapRes, homeRes, testRes, assignRes, syncRes, journalRes, leaderRes, resolvedRes] = await Promise.all([
        supabase.from('tasks').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: true }),
        supabase.from('maintenance').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false }),
        supabase.from('battery_swaps').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false }),
        supabase.from('home_cycles').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false }),
        supabase.from('battery_tests').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false }),
        supabase.from('assignments').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false }),
        supabase.from('schedule_overrides').select('*').eq('date_key', todayKey).like('type', 'report_sync:%').order('date_key', { ascending: false }).limit(1),
        supabase.from('schedule_overrides').select('*').eq('date_key', todayKey).like('type', `${JOURNAL_PREFIX}%`).order('date_key', { ascending: true }),
        supabase.from('schedule_overrides').select('*').eq('date_key', 'GLOBAL').like('type', `${TEAM_LEADER_SETTING_PREFIX}%`).limit(1),
        supabase.from('schedule_overrides').select('*').eq('date_key', todayKey).like('type', `${RESOLVED_ISSUE_PREFIX}%`),
      ]);

      const rTaskSet = new Set();
      const rCycleSet = new Set();
      (resolvedRes?.data || []).map(parseResolvedIssueRow).filter(Boolean).forEach(p => {
        if (p.taskId) rTaskSet.add(p.taskId);
        if (p.cycleId) rCycleSet.add(p.cycleId.trim().toLowerCase());
      });
      setResolvedIssueIds(rTaskSet);
      setResolvedCycleIds(rCycleSet);

      const routine = {};
      const pretask = {};
      const overall = [];
      const deepCleaning = [];
      (tasksRes.data || []).forEach(r => {
        const s = (r.staff_name || 'Unknown').trim();
        if (r.task_type === 'Routine Checkup') {
          if (!routine[s]) routine[s] = [];
          routine[s].push(r);
        } else if (r.task_type === 'Pre-Task Check' || r.task_type === 'Pre-Task Cross Check') {
          if (!pretask[s]) pretask[s] = [];
          pretask[s].push(r);
        } else if (r.task_type === 'Overall Checkup') {
          overall.push(r);
        } else if (r.task_type === 'Deep Cleaning') {
          deepCleaning.push(r);
        }
      });

      setReportData({
        routine,
        pretask,
        overall,
        deep_cleaning: deepCleaning,
        maintenance: maintRes.data || [],
        battery_swaps: swapRes.data || [],
        home_cycles: homeRes.data || [],
        battery_tests: testRes.data || [],
      });

      const aRows = assignRes.data || [];
      setAssignmentRows(aRows);
      const aMap = {};
      const seenAssignStaff = new Set();
      aRows.forEach(r => {
        const s = (r.staff_name || '').trim();
        const key = s.toLowerCase();
        if (!s || seenAssignStaff.has(key)) return;
        seenAssignStaff.add(key);
        if (String(r.cycles || '').trim()) {
          aMap[s] = String(r.cycles).trim();
        }
      });
      setAssignments(aMap);

      const combined = [
        ...(tasksRes.data || []).map(r => ({ ...r, source: 'tasks', title: `${r.task_type} • #${r.cycle_id}` })),
        ...(maintRes.data || []).map(r => ({ ...r, source: 'maintenance', title: `Maintenance • #${r.cycle_id}` })),
        ...(swapRes.data || []).map(r => ({ ...r, source: 'battery_swaps', title: `Swap • #${r.cycle_id}` })),
        ...(homeRes.data || []).map(r => ({ ...r, source: 'home_cycles', title: `Home Cycle • #${r.home_cycle_id}` })),
      ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      setArchiveRows(combined);

      setJournalEntries((journalRes?.data || []).map(parseJournalRow).filter(Boolean));
      const parsedLeader = leaderRes?.data?.[0] ? parseTeamLeaderRow(leaderRes.data[0]) : '';
      if (parsedLeader !== null) setTeamLeaderInput(parsedLeader || '');
      if (syncRes.data?.[0]?.type) {
        try {
          const parsed = JSON.parse(syncRes.data[0].type.slice('report_sync:'.length));
          if (parsed?.overrides) setOverrides(prev => ({ ...prev, ...parsed.overrides }));
        } catch {}
      }
    } catch (e) {
      console.warn(e);
    }
    setLoading(false);
  }, [isAuthenticated, todayKey]);

  useEffect(() => {
    fetchAllAdminData();
  }, [fetchAllAdminData]);

  const handleLogin = () => {
    if (password !== 'Admin123') {
      setAuthError('Invalid admin password.');
      return;
    }
    setAuthError('');
    setIsAuthenticated(true);
  };

  const handleSaveReport = async (nextOverrides = overrides) => {
    setSavingReport(true);
    try {
      const payload = { overrides: nextOverrides, updatedAt: Date.now() };
      await supabase.from('schedule_overrides').delete().eq('date_key', todayKey).like('type', 'report_sync:%');
      await supabase.from('schedule_overrides').insert([{ date_key: todayKey, type: `report_sync:${JSON.stringify(payload)}` }]);
      Alert.alert('Saved', 'Daily Report saved and synced.');
    } catch (e) {
      Alert.alert('Error', e?.message || 'Failed to save report.');
    }
    setSavingReport(false);
  };

  const handleAutoSummarize = async () => {
    setSummarizing(true);
    try {
      const journalText = journalEntries.map(j => `${j.staffName}: ${j.reportEntry || j.entry}`).join('\n');
      const context = JSON.stringify({
        routine: Object.entries(reportData.routine).map(([s, rows]) => ({ staff: s, count: rows.length })),
        maintenance: reportData.maintenance.length,
        batterySwaps: reportData.battery_swaps.length,
        homeCycles: reportData.home_cycles.length,
        journals: journalEntries.map(j => ({ staff: j.staffName, entry: j.reportEntry || j.entry })),
      });
      const res = await generateReportSummaryWithAI(context);
      const next = {
        ...overrides,
        executive: res.executive || overrides.executive,
        individual: res.individual || journalText || overrides.individual,
        extra: res.extra || overrides.extra,
      };
      setOverrides(next);
      await handleSaveReport(next);
    } catch (e) {
      Alert.alert('AI Error', e?.message || 'Could not summarize.');
    }
    setSummarizing(false);
  };

  const handleExportPdf = async () => {
    const routineRows = Object.entries(reportData.routine).map(([s, rows]) =>
      `<tr><td>${s}</td><td>${rows.map(r => r.cycle_id).join(', ')}</td><td>${rows.length}</td></tr>`
    ).join('');
    const html = `
      <html><body style="font-family: -apple-system, sans-serif; padding: 24px;">
        <h2>Daily Operations Report</h2>
        <p>Date: ${todayKey}</p>
        <h3>1. Operational Opening Summary</h3>
        <p>${overrides.executive || 'Routine and operational checks recorded for this shift.'}</p>
        <h3>2. Routine Cycle Checkups</h3>
        <table border="1" cellspacing="0" cellpadding="6" style="width:100%; border-collapse:collapse;">
          <tr><th>Staff</th><th>Cycle IDs</th><th>Total</th></tr>
          ${routineRows || '<tr><td colspan="3">No routine checkups recorded.</td></tr>'}
        </table>
        <h3>9. Individual Staff Work Summary (Performance & Journals)</h3>
        <p>${overrides.individual || (journalEntries.length ? journalEntries.map(j => `<strong>${j.staffName}:</strong> ${j.reportEntry || j.entry}`).join('<br/>') : 'See routine and maintenance records above.')}</p>
        <h3>11. Operational Closing Summary</h3>
        <p>${overrides.extra || 'Shift operations completed.'}</p>
      </body></html>
    `;
    const { uri } = await Print.printToFileAsync({ html });
    await Sharing.shareAsync(uri);
  };

  const handleSaveTeamLeader = async () => {
    const clean = teamLeaderInput.trim();
    try {
      await supabase
        .from('schedule_overrides')
        .delete()
        .eq('date_key', 'GLOBAL')
        .like('type', `${TEAM_LEADER_SETTING_PREFIX}%`);
      if (clean) {
        const { error } = await supabase
          .from('schedule_overrides')
          .insert([{ date_key: 'GLOBAL', type: buildTeamLeaderType(clean) }]);
        if (error) throw error;
      }
      Alert.alert('Saved', clean ? `Team Leader set to ${clean}.` : 'Team Leader cleared.');
    } catch (e) {
      Alert.alert('Error', e?.message || 'Failed to save Team Leader.');
    }
  };

  const handleResetLeaderboard = () => {
    Alert.alert(
      'Reset Leaderboard to 0',
      'This will reset Daily, Weekly, Monthly, and All-Time leaderboard points to 0 for all staff. Continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset to 0',
          style: 'destructive',
          onPress: async () => {
            try {
              const nowMs = Date.now();
              await supabase.from('schedule_overrides').delete().like('type', `${LEADER_SCORE_PREFIX}%`);
              await supabase.from('schedule_overrides').delete().eq('date_key', 'GLOBAL').like('type', `${LEADERBOARD_RESET_PREFIX}%`);
              const { error } = await supabase
                .from('schedule_overrides')
                .insert([{ date_key: 'GLOBAL', type: buildLeaderboardResetType(nowMs) }]);
              if (error) throw error;
              Alert.alert('Reset Complete', 'Leaderboard has been reset to 0 for all staff.');
            } catch (e) {
              Alert.alert('Error', e?.message || 'Failed to reset leaderboard.');
            }
          },
        },
      ]
    );
  };

  const handleAddAssignment = async () => {
    const s = assignStaff.trim();
    const c = assignCycles.trim();
    if (!s || !c) return;
    const { error } = await supabase.from('assignments').insert([{ staff_name: s, cycles: c }]);
    if (error) {
      Alert.alert('Error', error.message);
      return;
    }
    setAssignStaff('');
    setAssignCycles('');
    fetchAllAdminData();
  };

  const handleDeleteAssignment = async (staff) => {
    try {
      const target = String(staff || '').trim().toLowerCase();
      const ids = assignmentRows
        .filter(r => String(r.staff_name || '').trim().toLowerCase() === target)
        .map(r => r.id)
        .filter(Boolean);
      let actuallyDeleted = false;
      if (ids.length > 0) {
        const { data: delData, error } = await supabase.from('assignments').delete().in('id', ids).select('id');
        if (!error && delData && delData.length > 0) actuallyDeleted = true;
      }
      if (!actuallyDeleted) {
        await supabase.from('assignments').insert([{ staff_name: staff, cycles: '' }]);
      }
      setAssignmentRows(prev => prev.filter(r => String(r.staff_name || '').trim().toLowerCase() !== target));
      setAssignments(prev => {
        const next = { ...prev };
        delete next[staff];
        return next;
      });
    } catch (e) {
      Alert.alert('Error', e?.message || 'Failed to delete assignment.');
    }
  };

  const handleClearAllAssignments = async () => {
    try {
      const staffNames = Object.keys(assignments);
      const ids = assignmentRows.map(r => r.id).filter(Boolean);
      let actuallyDeleted = false;
      if (ids.length > 0) {
        const { data: delData, error } = await supabase.from('assignments').delete().in('id', ids).select('id');
        if (!error && delData && delData.length > 0) actuallyDeleted = true;
      }
      if (!actuallyDeleted && staffNames.length > 0) {
        await supabase.from('assignments').insert(staffNames.map(s => ({ staff_name: s, cycles: '' })));
      }
      setAssignmentRows([]);
      setAssignments({});
    } catch (e) {
      Alert.alert('Error', e?.message || 'Failed to clear assignments.');
    }
  };

  const handleScanAssignmentPage = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        base64: true,
        quality: 0.75,
      });
      if (res.canceled || !res.assets?.[0]?.base64) return;
      setScanningPage(true);
      const extracted = await extractAssignmentsFromBase64WithAI([{
        base64: res.assets[0].base64,
        mimeType: res.assets[0].mimeType || 'image/jpeg',
      }]);
      if (extracted.length === 0) {
        Alert.alert('No assignments found', 'Could not read staff/cycle pairs from that photo.');
      } else {
        // Replace today's previous assignments: tombstone any previous staff not in the new scan
        const scannedKeys = new Set(extracted.map(r => String(r.staff || '').trim().toLowerCase()));
        const removedStaff = Object.keys(assignments).filter(s => !scannedKeys.has(s.trim().toLowerCase()));
        const payload = [
          ...removedStaff.map(s => ({ staff_name: s, cycles: '' })),
          ...extracted.map(r => ({ staff_name: r.staff, cycles: r.cycles })),
        ];
        const { error } = await supabase.from('assignments').insert(payload);
        if (error) throw error;
        Alert.alert('Replaced', `Updated today's assignments for ${extracted.length} staff.`);
        fetchAllAdminData();
      }
    } catch (e) {
      Alert.alert('Scan Error', e?.message || 'Failed to scan page.');
    }
    setScanningPage(false);
  };

  const handleExportAssignmentsToReport = async () => {
    const next = {
      ...overrides,
      exportedRoutine: { dateKey: todayKey, assignments },
    };
    setOverrides(next);
    await handleSaveReport(next);
    setActiveTab('reports');
  };

  const handleDeleteRecord = async (source, id) => {
    Alert.alert('Delete Record', `Delete this record from ${source}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const { data, error } = await supabase.from(source).delete().eq('id', id).select('id');
          if (error || !data?.length) {
            Alert.alert('Error', error?.message || 'Could not delete record.');
            return;
          }
          fetchAllAdminData();
        },
      },
    ]);
  };

  const loadNotices = async () => {
    const { data } = await supabase
      .from('schedule_overrides')
      .select('*')
      .like('type', `${ADMIN_NOTIFY_PREFIX}%`)
      .order('id', { ascending: false });
    setActiveNotices((data || []).map(parseAdminNotifyRow).filter(Boolean));
  };

  const handleSendNotification = async () => {
    if (!notifyMessage.trim() || sendingNotify) return;
    setSendingNotify(true);
    try {
      const typeStr = buildAdminNotifyType({
        id: Date.now(),
        category: notifyCategory,
        targetStaff: notifyTarget,
        message: notifyMessage.trim(),
      });
      const { error } = await supabase.from('schedule_overrides').insert([{ date_key: todayKey, type: typeStr }]);
      if (error) throw error;
      Alert.alert('Sent', `Notification sent to ${notifyTarget === 'ALL' ? 'All Staff' : notifyTarget}.`);
      loadNotices();
    } catch (e) {
      Alert.alert('Error', e?.message || 'Failed to send notification.');
    }
    setSendingNotify(false);
  };

  if (!isAuthenticated) {
    return (
      <SafeAreaView style={styles.authSafe}>
        <View style={styles.authBox}>
          <Text style={styles.eyebrow}>ADMIN CONSOLE</Text>
          <Text style={styles.authTitle}>Zum Operations</Text>
          {authError ? <Text style={styles.authError}>{authError}</Text> : null}
          <TextInput
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            placeholder="Admin password"
            placeholderTextColor={COLORS.subtle}
            style={styles.authInput}
          />
          <TouchableOpacity onPress={handleLogin} style={styles.authBtn}>
            <Text style={styles.authBtnText}>Continue</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onExitAdmin} style={styles.backLink}>
            <Text style={styles.backLinkText}>← Back to Staff Form</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const handleMarkIssueSolved = async (item) => {
    try {
      const cleanCycle = String(item.cycle_id || '').trim().toLowerCase();
      setResolvedIssueIds(prev => new Set([...prev, String(item.id)]));
      if (cleanCycle) setResolvedCycleIds(prev => new Set([...prev, cleanCycle]));

      try {
        await supabase.from('tasks').update({ condition: 'good', issue: '' }).eq('id', item.id).select('id');
      } catch {}
      try {
        await supabase.from('schedule_overrides').insert([{
          date_key: todayKey,
          type: buildResolvedIssueType(item.id, item.cycle_id),
        }]);
      } catch {}
      fetchAllAdminData();
    } catch (e) {
      Alert.alert('Error', e?.message || 'Failed to mark solved.');
    }
  };

  const activeIssues = archiveRows.filter(r =>
    r.condition === 'issue' &&
    !resolvedIssueIds.has(String(r.id)) &&
    !resolvedCycleIds.has(String(r.cycle_id || '').trim().toLowerCase())
  );
  const isUnresolved = (r) =>
    r.condition === 'issue' &&
    !resolvedIssueIds.has(String(r.id)) &&
    !resolvedCycleIds.has(String(r.cycle_id || '').trim().toLowerCase());
  const routineTotal = Object.values(reportData.routine).reduce((n, rows) => n + rows.length, 0);
  const filteredArchive = archiveRows.filter(r =>
    !archiveSearch.trim() ||
    JSON.stringify(r).toLowerCase().includes(archiveSearch.trim().toLowerCase())
  );

  return (
    <SafeAreaView style={styles.safe}>
      <Modal visible={showNotifyModal} transparent animationType="slide" onRequestClose={() => setShowNotifyModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.modalTitle}>Notify Staff (With Sound)</Text>
              <TouchableOpacity onPress={() => setShowNotifyModal(false)}>
                <X size={20} color={COLORS.text} />
              </TouchableOpacity>
            </View>
            <View style={[styles.rowGap, { marginTop: 12 }]}>
              <TouchableOpacity
                onPress={() => { setNotifyCategory('home_cycle'); setNotifyMessage('Please update your Home Cycle form now.'); }}
                style={[styles.presetBtn, notifyCategory === 'home_cycle' && styles.presetActive]}
              >
                <Home size={14} color={notifyCategory === 'home_cycle' ? '#FFF' : COLORS.text} />
                <Text style={[styles.presetText, notifyCategory === 'home_cycle' && { color: '#FFF' }]}>Update Home Cycle</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => { setNotifyCategory('key_place'); setNotifyMessage('Please put the cycle key in the Key Place.'); }}
                style={[styles.presetBtn, notifyCategory === 'key_place' && { backgroundColor: COLORS.amber }]}
              >
                <KeyRound size={14} color={notifyCategory === 'key_place' ? '#FFF' : COLORS.text} />
                <Text style={[styles.presetText, notifyCategory === 'key_place' && { color: '#FFF' }]}>Key Place</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => { setNotifyCategory('journal'); setNotifyMessage("Please write your Daily Journal entry for today's tasks."); }}
                style={[styles.presetBtn, notifyCategory === 'journal' && styles.presetActive]}
              >
                <BookOpen size={14} color={notifyCategory === 'journal' ? '#FFF' : COLORS.text} />
                <Text style={[styles.presetText, notifyCategory === 'journal' && { color: '#FFF' }]}>Journal</Text>
              </TouchableOpacity>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 10 }}>
              {['ALL', ...KNOWN_STAFF].map(s => (
                <TouchableOpacity
                  key={s}
                  onPress={() => setNotifyTarget(s)}
                  style={[styles.staffPill, notifyTarget === s && styles.staffPillActive]}
                >
                  <Text style={[styles.staffPillText, notifyTarget === s && { color: '#FFF' }]}>{s === 'ALL' ? 'All Staff' : s}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TextInput
              value={notifyMessage}
              onChangeText={setNotifyMessage}
              multiline
              style={styles.textArea}
            />
            <TouchableOpacity onPress={handleSendNotification} disabled={sendingNotify} style={styles.sendNotifyBtn}>
              <Send size={15} color="#FFF" />
              <Text style={styles.sendNotifyText}>{sendingNotify ? 'Sending...' : 'Send Notification'}</Text>
            </TouchableOpacity>
            {activeNotices.length > 0 && (
              <ScrollView style={{ maxHeight: 140, marginTop: 12 }}>
                {activeNotices.map(n => (
                  <View key={n.rawType} style={styles.noticeRow}>
                    <Text style={styles.noticeText} numberOfLines={1}>{n.targetStaff}: {n.message}</Text>
                    <TouchableOpacity onPress={async () => {
                      await supabase.from('schedule_overrides').delete().eq('date_key', n.dateKey).eq('type', n.rawType);
                      loadNotices();
                    }}>
                      <Trash2 size={14} color={COLORS.danger} />
                    </TouchableOpacity>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      <View style={rs.header}>
        <TouchableOpacity onPress={onExitAdmin} style={styles.iconBtn}>
          <ArrowLeft size={18} color={COLORS.text} />
        </TouchableOpacity>
        <View style={{ alignItems: 'center' }}>
          <Text style={rs.headerTitle}>Admin Console</Text>
          <Text style={rs.headerSub}>{formatDateKeyLabel(todayKey)}</Text>
        </View>
        <TouchableOpacity onPress={() => { setShowNotifyModal(true); loadNotices(); }} style={rs.bellBtn}>
          <BellRing size={16} color="#78350F" />
        </TouchableOpacity>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={rs.tabsBar}
        contentContainerStyle={{ paddingHorizontal: 16, gap: 8, alignItems: 'center' }}
      >
        {[
          { id: 'reports', label: 'Reports', icon: ClipboardList },
          { id: 'journal', label: 'Journals', icon: BookOpen, count: journalEntries.length },
          { id: 'assign', label: 'Assign', icon: Users },
          { id: 'issues', label: 'Issues', icon: AlertTriangle, count: activeIssues.length, alert: activeIssues.length > 0 },
          { id: 'archive', label: 'Archive', icon: Database },
          { id: 'repaired', label: 'Repaired', icon: Wrench },
        ].map(t => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <TouchableOpacity key={t.id} onPress={() => setActiveTab(t.id)} style={[rs.tabPill, active && rs.tabPillActive]}>
              <Icon size={14} color={active ? COLORS.onPrimary : COLORS.muted} />
              <Text style={[rs.tabText, active && { color: COLORS.onPrimary }]}>{t.label}</Text>
              {t.count != null && t.count > 0 && (
                <View style={[rs.tabCount, t.alert && { backgroundColor: COLORS.danger }, active && !t.alert && { backgroundColor: COLORS.onPrimary }]}>
                  <Text style={[rs.tabCountText, active && !t.alert && { color: COLORS.primary }]}>{t.count}</Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {loading && <ActivityIndicator color={COLORS.primary} style={{ marginVertical: 12 }} />}

        {activeTab === 'reports' && (
          <View style={styles.sectionGap}>
            {/* Actions */}
            <View style={rs.actionRow}>
              <TouchableOpacity onPress={() => handleSaveReport()} disabled={savingReport} style={rs.actionBtn}>
                <Save size={15} color={COLORS.text} />
                <Text style={rs.actionText}>{savingReport ? 'Saving...' : 'Save'}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleAutoSummarize} disabled={summarizing} style={rs.actionBtn}>
                <Sparkles size={15} color={COLORS.text} />
                <Text style={rs.actionText}>{summarizing ? 'AI...' : 'AI Summary'}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleExportPdf} style={[rs.actionBtn, rs.actionBtnDark]}>
                <FileText size={15} color={COLORS.onPrimary} />
                <Text style={[rs.actionText, { color: COLORS.onPrimary }]}>Export PDF</Text>
              </TouchableOpacity>
            </View>

            {/* At a glance */}
            <View style={rs.statGrid}>
              <StatTile label="Routine" value={routineTotal} />
              <StatTile label="Overall" value={reportData.overall.length} />
              <StatTile label="Open Issues" value={activeIssues.length} tone={activeIssues.length > 0 ? 'danger' : 'ok'} />
              <StatTile label="Repairs" value={reportData.maintenance.length} />
              <StatTile label="Home Cycles" value={reportData.home_cycles.length} />
              <StatTile label="Journals" value={journalEntries.length} />
            </View>

            <Section num="1" title="Opening Summary">
              <TextInput
                value={overrides.executive}
                onChangeText={(t) => setOverrides(p => ({ ...p, executive: t }))}
                placeholder="Write the opening summary..."
                placeholderTextColor={COLORS.subtle}
                multiline
                style={styles.textArea}
              />
            </Section>

            <Section num="2" title="Routine Checkups" count={routineTotal}>
              {Object.keys(reportData.routine).length === 0 ? (
                <Text style={rs.empty}>No routine checkups yet today.</Text>
              ) : (
                Object.entries(reportData.routine).map(([staff, rows]) => (
                  <View key={staff} style={rs.staffBlock}>
                    <View style={rs.rowBetween}>
                      <Text style={rs.rowMain}>{staff}</Text>
                      <Text style={rs.rowCount}>{rows.length} cycles</Text>
                    </View>
                    <View style={rs.chipWrap}>
                      {rows.map(r => {
                        const bad = isUnresolved(r);
                        return (
                          <View key={r.id} style={[rs.cycleChip, bad && rs.cycleChipBad]}>
                            <Text style={[rs.cycleChipText, bad && { color: COLORS.danger }]}>#{r.cycle_id}</Text>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                ))
              )}
            </Section>

            <Section num="3" title="Overall Checkups" count={reportData.overall.length}>
              {reportData.overall.length === 0 ? (
                <Text style={rs.empty}>No overall checkups yet today.</Text>
              ) : (
                reportData.overall.map(r => {
                  const bad = isUnresolved(r);
                  return (
                    <View key={r.id} style={rs.row}>
                      <View style={{ flex: 1 }}>
                        <Text style={rs.rowMain}>Cycle #{r.cycle_id}</Text>
                        <Text style={rs.rowSub} numberOfLines={2}>
                          {r.staff_name}{bad && r.issue ? ` • ${r.issue}` : ''}
                        </Text>
                      </View>
                      <StatusPill good={!bad} />
                    </View>
                  );
                })
              )}
            </Section>

            <Section num="4" title="Deep Cleaning" count={reportData.deep_cleaning.length}>
              {reportData.deep_cleaning.length === 0 ? (
                <Text style={rs.empty}>No deep cleaning records today.</Text>
              ) : (
                reportData.deep_cleaning.map(r => {
                  const bad = isUnresolved(r);
                  return (
                    <View key={r.id} style={rs.row}>
                      <View style={{ flex: 1 }}>
                        <Text style={rs.rowMain}>Cycle #{r.cycle_id}</Text>
                        <Text style={rs.rowSub} numberOfLines={3}>{r.staff_name} • {r.issue || 'All parts checked'}</Text>
                      </View>
                      <StatusPill good={!bad} />
                    </View>
                  );
                })
              )}
            </Section>

            <Section num="5" title="Maintenance & Repairs" count={reportData.maintenance.length}>
              {reportData.maintenance.length === 0 ? (
                <Text style={rs.empty}>No repairs logged today.</Text>
              ) : (
                reportData.maintenance.map(m => (
                  <View key={m.id} style={rs.row}>
                    <View style={{ flex: 1 }}>
                      <Text style={rs.rowMain}>Cycle #{m.cycle_id}</Text>
                      <Text style={rs.rowSub} numberOfLines={3}>{m.staff_name} • {m.fix_description}</Text>
                    </View>
                    <View style={rs.neutralPill}><Text style={rs.neutralPillText}>{m.status || 'Repaired'}</Text></View>
                  </View>
                ))
              )}
            </Section>

            <Section num="6" title="Home Cycles" count={reportData.home_cycles.length}>
              {reportData.home_cycles.length === 0 ? (
                <Text style={rs.empty}>No home cycle updates today.</Text>
              ) : (
                reportData.home_cycles.map(h => {
                  const keyState = (h.key_taken || h.key_status === 'key_taken') ? 'Key Taken' : (h.key_returned || h.key_status === 'key_placed') ? 'Key Placed' : '—';
                  return (
                    <View key={h.id} style={rs.row}>
                      <View style={{ flex: 1 }}>
                        <Text style={rs.rowMain}>Cycle #{h.home_cycle_id}</Text>
                        <Text style={rs.rowSub} numberOfLines={2}>{h.manual_name || 'Staff'}{h.old_battery_id ? ` • Battery ${h.old_battery_id}` : ''}</Text>
                      </View>
                      <View style={rs.neutralPill}><Text style={rs.neutralPillText}>{keyState}</Text></View>
                    </View>
                  );
                })
              )}
            </Section>

            <Section num="7" title="Battery Swaps & Tests" count={reportData.battery_swaps.length + reportData.battery_tests.length}>
              {reportData.battery_swaps.length + reportData.battery_tests.length === 0 ? (
                <Text style={rs.empty}>No battery activity today.</Text>
              ) : (
                <>
                  {reportData.battery_swaps.map(b => (
                    <View key={`s-${b.id}`} style={rs.row}>
                      <View style={{ flex: 1 }}>
                        <Text style={rs.rowMain}>Swap • Cycle #{b.cycle_id}</Text>
                        <Text style={rs.rowSub} numberOfLines={2}>{b.staff_name} • {b.in_battery_id || '—'} → {b.out_battery_id || '—'}</Text>
                      </View>
                    </View>
                  ))}
                  {reportData.battery_tests.map(b => (
                    <View key={`t-${b.id}`} style={rs.row}>
                      <View style={{ flex: 1 }}>
                        <Text style={rs.rowMain}>Test • {b.battery_id}</Text>
                        <Text style={rs.rowSub} numberOfLines={2}>{b.staff_name} • {b.status || '—'}</Text>
                      </View>
                    </View>
                  ))}
                </>
              )}
            </Section>

            <Section
              num="8"
              title="Staff Journals"
              count={journalEntries.length}
              right={journalEntries.length > 0 ? (
                <TouchableOpacity onPress={() => { setJournalOffset(0); setActiveTab('journal'); }}>
                  <Text style={rs.link}>View all</Text>
                </TouchableOpacity>
              ) : null}
            >
              {journalEntries.length === 0 ? (
                <Text style={rs.empty}>No journals written yet today.</Text>
              ) : (
                journalEntries.slice(0, 4).map(j => (
                  <View key={j.rawType} style={rs.journalMini}>
                    <Text style={rs.rowMain}>{j.staffName}</Text>
                    <Text style={rs.rowSub} numberOfLines={3}>{j.reportEntry || j.entry}</Text>
                  </View>
                ))
              )}
              <Text style={rs.fieldLabel}>INDIVIDUAL STAFF SUMMARY (EDITABLE)</Text>
              <TextInput
                value={overrides.individual}
                onChangeText={(t) => setOverrides(p => ({ ...p, individual: t }))}
                placeholder="Individual staff performance summary..."
                placeholderTextColor={COLORS.subtle}
                multiline
                style={styles.textArea}
              />
            </Section>

            <Section num="9" title="Closing Summary">
              <TextInput
                value={overrides.extra}
                onChangeText={(t) => setOverrides(p => ({ ...p, extra: t }))}
                placeholder="Write the closing summary..."
                placeholderTextColor={COLORS.subtle}
                multiline
                style={styles.textArea}
              />
            </Section>
          </View>
        )}

        {activeTab === 'journal' && (
          <View style={styles.sectionGap}>
            <View style={rs.dayRow}>
              {[0, 1, 2].map(off => {
                const d = new Date();
                d.setDate(d.getDate() - off);
                const active = journalOffset === off;
                return (
                  <TouchableOpacity key={off} onPress={() => setJournalOffset(off)} style={[rs.dayChip, active && rs.dayChipActive]}>
                    <Text style={[rs.dayChipText, active && { color: COLORS.onPrimary }]}>
                      {off === 0 ? 'Today' : off === 1 ? 'Yesterday' : formatDateKeyLabel(getLocalDateKey(d))}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={rs.journalHeadRow}>
              <Text style={rs.journalHeadTitle}>Daily Journals</Text>
              <View style={rs.countPill}><Text style={rs.countPillText}>{journalDayEntries.length} entries</Text></View>
            </View>

            {journalLoading ? (
              <ActivityIndicator color={COLORS.primary} style={{ marginVertical: 20 }} />
            ) : journalDayEntries.length === 0 ? (
              <View style={rs.emptyCard}>
                <BookOpen size={22} color={COLORS.subtle} />
                <Text style={rs.empty}>No journals written for this day.</Text>
              </View>
            ) : (
              journalDayEntries.map(j => {
                const polished = j.reportEntry || j.entry;
                const differs = j.entry && polished && j.entry.trim() !== polished.trim();
                const time = j.createdAt
                  ? new Date(j.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  : '';
                return (
                  <View key={j.rawType} style={rs.journalCard}>
                    <View style={rs.journalTop}>
                      <View style={rs.avatar}><Text style={rs.avatarText}>{j.staffName.charAt(0).toUpperCase()}</Text></View>
                      <View style={{ flex: 1 }}>
                        <Text style={rs.rowMain}>{j.staffName}</Text>
                        {!!time && <Text style={rs.rowSub}>{time}</Text>}
                      </View>
                    </View>
                    <Text style={rs.journalBody}>{polished}</Text>
                    {differs && (
                      <View style={rs.originalBox}>
                        <Text style={rs.fieldLabel}>ORIGINAL (AS WRITTEN)</Text>
                        <Text style={rs.originalText}>{j.entry}</Text>
                      </View>
                    )}
                  </View>
                );
              })
            )}
          </View>
        )}

        {activeTab === 'assign' && (
          <View style={styles.sectionGap}>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Assign Team Leader</Text>
              <Text style={styles.mutedText}>Only the assigned Team Leader can award or deduct points on Top Leadership.</Text>
              <View style={styles.rowGap}>
                <TextInput
                  value={teamLeaderInput}
                  onChangeText={setTeamLeaderInput}
                  placeholder="Leader name (e.g. Kabir)"
                  placeholderTextColor={COLORS.subtle}
                  style={[styles.input, { flex: 1 }]}
                />
                <TouchableOpacity onPress={handleSaveTeamLeader} style={styles.exportChip}>
                  <Text style={styles.exportChipText}>Save</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                onPress={handleResetLeaderboard}
                style={[styles.clearAllChip, { alignSelf: 'flex-start', marginTop: 8 }]}
              >
                <Text style={styles.clearAllChipText}>Reset Leaderboard to 0</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Assign Cycles ({todayKey})</Text>
              <TextInput value={assignStaff} onChangeText={setAssignStaff} placeholder="Staff name" placeholderTextColor={COLORS.subtle} style={styles.input} />
              <TextInput value={assignCycles} onChangeText={setAssignCycles} placeholder="Cycle IDs (e.g. 101, 55, 89)" placeholderTextColor={COLORS.subtle} style={styles.input} />
              <View style={styles.rowGap}>
                <TouchableOpacity onPress={handleAddAssignment} style={[styles.sendNotifyBtn, { flex: 1 }]}>
                  <Text style={styles.sendNotifyText}>Save Assignment</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={handleScanAssignmentPage} disabled={scanningPage} style={styles.actionBtn}>
                  <Camera size={15} color={COLORS.text} />
                  <Text style={styles.actionBtnText}>{scanningPage ? 'Scanning...' : 'Scan Page'}</Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Today's Assigned Cycles</Text>
                {Object.keys(assignments).length > 0 && (
                  <View style={styles.rowGap}>
                    <TouchableOpacity onPress={handleExportAssignmentsToReport} style={styles.exportChip}>
                      <Text style={styles.exportChipText}>Export</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={handleClearAllAssignments} style={styles.clearAllChip}>
                      <Text style={styles.clearAllChipText}>Clear All</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
              {Object.keys(assignments).length === 0 ? (
                <Text style={styles.emptyText}>No cycles assigned for today.</Text>
              ) : (
                Object.entries(assignments).map(([staff, cyc]) => (
                  <View key={staff} style={styles.tableRow}>
                    <Text style={styles.tableStaff}>{staff}</Text>
                    <Text style={styles.tableCycles}>{cyc}</Text>
                    <TouchableOpacity onPress={() => handleDeleteAssignment(staff)} style={styles.assignDelBtn}>
                      <Trash2 size={15} color={COLORS.danger} />
                    </TouchableOpacity>
                  </View>
                ))
              )}
            </View>
          </View>
        )}

        {activeTab === 'archive' && (
          <View style={styles.sectionGap}>
            <TextInput
              value={archiveSearch}
              onChangeText={setArchiveSearch}
              placeholder="Search records..."
              placeholderTextColor={COLORS.subtle}
              style={styles.input}
            />
            {filteredArchive.map(item => (
              <View key={`${item.source}-${item.id}`} style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>{item.title}</Text>
                  <TouchableOpacity onPress={() => handleDeleteRecord(item.source, item.id)}>
                    <Trash2 size={16} color={COLORS.danger} />
                  </TouchableOpacity>
                </View>
                <Text style={styles.mutedText}>{item.staff_name || item.manual_name || 'Staff'} • {item.issue || item.fix_description || item.condition || 'OK'}</Text>
              </View>
            ))}
          </View>
        )}

        {activeTab === 'issues' && (
          <View style={styles.sectionGap}>
            {activeIssues.length === 0 ? (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>All Clear</Text>
                <Text style={styles.mutedText}>No unresolved cycle issues today.</Text>
              </View>
            ) : activeIssues.map(item => (
              <View key={`issue-${item.id}`} style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={styles.cardTitle}>Cycle #{item.cycle_id}</Text>
                    <Text style={styles.issueSub}>{item.task_type} • {item.staff_name}</Text>
                  </View>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => handleMarkIssueSolved(item)}
                    style={styles.solveBtn}
                  >
                    <Text style={styles.solveBtnText}>Mark Solved</Text>
                  </TouchableOpacity>
                </View>
                <View style={styles.issueDetailBox}>
                  <Text style={styles.issueDetailText}>{item.issue || 'Issue reported'}</Text>
                </View>
              </View>
            ))}
          </View>
        )}

        {activeTab === 'repaired' && (
          <View style={styles.sectionGap}>
            {reportData.maintenance.length === 0 ? (
              <Text style={styles.mutedText}>No maintenance records today.</Text>
            ) : reportData.maintenance.map(m => (
              <View key={`maint-${m.id}`} style={styles.card}>
                <Text style={styles.cardTitle}>Cycle #{m.cycle_id} — {m.staff_name}</Text>
                <Text style={styles.mutedText}>{m.fix_description}</Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Section({ num, title, count, right, children }) {
  return (
    <View style={rs.section}>
      <View style={rs.sectionHead}>
        <View style={rs.numBadge}><Text style={rs.numBadgeText}>{num}</Text></View>
        <Text style={rs.sectionTitle}>{title}</Text>
        {count != null && (
          <View style={rs.countPill}><Text style={rs.countPillText}>{count}</Text></View>
        )}
        {right}
      </View>
      <View style={rs.sectionBody}>{children}</View>
    </View>
  );
}

function StatTile({ label, value, tone }) {
  const danger = tone === 'danger';
  return (
    <View style={[rs.statTile, danger && rs.statTileDanger]}>
      <Text style={[rs.statValue, danger && { color: COLORS.danger }]}>{value}</Text>
      <Text style={rs.statLabel}>{label}</Text>
    </View>
  );
}

function StatusPill({ good }) {
  return (
    <View style={[rs.statusPill, good ? rs.statusGood : rs.statusBad]}>
      <Text style={[rs.statusPillText, { color: good ? COLORS.success : COLORS.danger }]}>{good ? 'Good' : 'Issue'}</Text>
    </View>
  );
}

const rs = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
  },
  headerTitle: { fontSize: 18, fontWeight: '800', color: COLORS.text, letterSpacing: -0.3 },
  headerSub: { fontSize: 11, fontWeight: '600', color: COLORS.muted, marginTop: 1 },
  bellBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.amberBg,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabsBar: { flexGrow: 0, maxHeight: 48, marginBottom: 8 },
  tabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: COLORS.input,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  tabPillActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  tabText: { fontSize: 12, fontWeight: '700', color: COLORS.muted },
  tabCount: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabCountText: { fontSize: 10, fontWeight: '800', color: COLORS.onPrimary },
  actionRow: { flexDirection: 'row', gap: 8 },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  actionBtnDark: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  actionText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statTile: {
    width: '31.5%',
    backgroundColor: COLORS.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingVertical: 12,
    alignItems: 'center',
  },
  statTileDanger: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  statValue: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  statLabel: { fontSize: 10, fontWeight: '700', color: COLORS.muted, letterSpacing: 0.4, marginTop: 2 },
  section: {
    backgroundColor: COLORS.card,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: '#F1EAD6',
  },
  numBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numBadgeText: { fontSize: 11, fontWeight: '800', color: COLORS.onPrimary },
  sectionTitle: { flex: 1, fontSize: 14, fontWeight: '800', color: COLORS.text },
  sectionBody: { padding: 14, gap: 10 },
  countPill: {
    backgroundColor: COLORS.input,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  countPillText: { fontSize: 11, fontWeight: '800', color: COLORS.text },
  link: { fontSize: 12, fontWeight: '700', color: COLORS.amber },
  empty: { fontSize: 12, color: COLORS.subtle },
  emptyCard: {
    backgroundColor: COLORS.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowMain: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  rowSub: { fontSize: 12, color: COLORS.muted, marginTop: 2, lineHeight: 17 },
  rowCount: { fontSize: 11, fontWeight: '700', color: COLORS.subtle },
  staffBlock: { gap: 8, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  cycleChip: {
    backgroundColor: COLORS.input,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  cycleChipBad: { backgroundColor: '#FEE2E2', borderColor: '#FECACA' },
  cycleChipText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  statusPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  statusGood: { backgroundColor: COLORS.successBg },
  statusBad: { backgroundColor: '#FEE2E2' },
  statusPillText: { fontSize: 11, fontWeight: '800' },
  neutralPill: {
    backgroundColor: COLORS.input,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  neutralPillText: { fontSize: 11, fontWeight: '700', color: COLORS.text },
  journalMini: { gap: 2, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  fieldLabel: { fontSize: 10, fontWeight: '800', color: COLORS.subtle, letterSpacing: 0.8, marginTop: 4 },
  dayRow: { flexDirection: 'row', gap: 8 },
  dayChip: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  dayChipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  dayChipText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  journalHeadRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  journalHeadTitle: { fontSize: 15, fontWeight: '800', color: COLORS.text },
  journalCard: {
    backgroundColor: COLORS.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    gap: 10,
  },
  journalTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.input,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 14, fontWeight: '800', color: COLORS.text },
  journalBody: { fontSize: 14, lineHeight: 21, color: COLORS.text },
  originalBox: { backgroundColor: COLORS.bg, borderRadius: 10, padding: 10, gap: 4 },
  originalText: { fontSize: 12, lineHeight: 18, color: COLORS.muted, fontStyle: 'italic' },
});

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  authSafe: { flex: 1, backgroundColor: COLORS.bg, justifyContent: 'center', paddingHorizontal: 28 },
  authBox: { alignItems: 'center' },
  eyebrow: { fontSize: 11, fontWeight: '700', letterSpacing: 2, color: COLORS.subtle, marginBottom: 6 },
  authTitle: { fontSize: 26, fontWeight: '700', color: COLORS.text, marginBottom: 24 },
  authError: { color: COLORS.danger, fontSize: 13, marginBottom: 12 },
  authInput: {
    width: '100%',
    backgroundColor: 'rgba(0,0,0,0.05)',
    borderRadius: 16,
    paddingVertical: 16,
    paddingHorizontal: 18,
    fontSize: 16,
    textAlign: 'center',
    color: COLORS.text,
    marginBottom: 12,
  },
  authBtn: {
    width: '100%',
    backgroundColor: COLORS.primary,
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
  },
  authBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  backLink: { marginTop: 20 },
  backLinkText: { fontSize: 13, fontWeight: '500', color: COLORS.subtle },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: COLORS.card,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  topTitle: { fontSize: 17, fontWeight: '700', color: COLORS.text },
  notifyBtn: {
    backgroundColor: COLORS.card,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  notifyBtnText: { color: COLORS.text, fontSize: 12, fontWeight: '600' },
  tabs: { maxHeight: 44, marginBottom: 6 },
  tabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.card,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  tabPillActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  tabText: { fontSize: 12, fontWeight: '600', color: COLORS.muted },
  content: { padding: 16, paddingBottom: 120 },
  sectionGap: { gap: 12 },
  rowGap: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  actionBtn: {
    flex: 1,
    backgroundColor: COLORS.card,
    borderRadius: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  actionBtnText: { fontSize: 12, fontWeight: '600', color: COLORS.text },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 8,
  },
  cardTitle: { fontSize: 14, fontWeight: '700', color: COLORS.text },
  mutedText: { fontSize: 13, color: COLORS.muted },
  input: {
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
    color: COLORS.text,
  },
  textArea: {
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    padding: 12,
    fontSize: 14,
    color: COLORS.text,
    minHeight: 74,
    textAlignVertical: 'top',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: 8,
  },
  tableStaff: { fontSize: 13, fontWeight: '600', color: COLORS.text, width: 80 },
  tableCycles: { fontSize: 12, color: COLORS.muted, flex: 1 },
  tableTotal: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  exportChip: { backgroundColor: COLORS.primary, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  exportChipText: { color: '#FFFFFF', fontSize: 11, fontWeight: '600' },
  clearAllChip: { backgroundColor: '#FEE2E2', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  clearAllChipText: { color: '#B91C1C', fontSize: 11, fontWeight: '700' },
  assignDelBtn: { padding: 6, marginLeft: 4 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: COLORS.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderColor: COLORS.border, padding: 18, paddingBottom: 32 },
  modalTitle: { fontSize: 16, fontWeight: '700', color: COLORS.text },
  presetBtn: {
    flex: 1,
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  presetActive: { backgroundColor: COLORS.primary },
  presetText: { fontSize: 12, fontWeight: '600', color: COLORS.text },
  staffPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: COLORS.bg,
    marginRight: 6,
  },
  staffPillActive: { backgroundColor: COLORS.primary },
  staffPillText: { fontSize: 12, fontWeight: '600', color: COLORS.text },
  sendNotifyBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 14,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 8,
  },
  sendNotifyText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  noticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  noticeText: { fontSize: 12, color: COLORS.text, flex: 1, marginRight: 8 },
  issueSub: { fontSize: 11, color: COLORS.muted, marginTop: 2 },
  issueDetailBox: {
    backgroundColor: COLORS.bg,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    marginTop: 4,
  },
  issueDetailText: { fontSize: 13, color: COLORS.text, fontWeight: '500' },
  solveBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  solveBtnText: { color: COLORS.onPrimary, fontSize: 11, fontWeight: '700' },
});
