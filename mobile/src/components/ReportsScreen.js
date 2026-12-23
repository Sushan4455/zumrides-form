import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, StyleSheet, ActivityIndicator, KeyboardAvoidingView, Platform
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ArrowLeft, RefreshCw, CheckCircle2, MinusCircle, ShieldCheck, Sparkles, Trophy, FileSpreadsheet, Trash2, BookOpen
} from 'lucide-react-native';
import { supabase } from '../supabaseClient';
import { COLORS } from '../theme';
import {
  KNOWN_STAFF,
  LEADER_SCORE_PREFIX,
  LEADERBOARD_RESET_PREFIX,
  RESOLVED_ISSUE_PREFIX,
  JOURNAL_PREFIX,
  buildLeaderScoreType,
  buildLeaderboardResetType,
  buildResolvedIssueType,
  parseLeaderScoreRow,
  parseLeaderboardResetRow,
  parseResolvedIssueRow,
  parseJournalRow,
  computeRichLeaderboard,
  getCurrentShiftWindow,
  getLocalDateKey,
  formatDateKeyLabel,
} from '../utils/operations';

const LEADER_TFS = [
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
];

export default function ReportsScreen({ staffName, onBack }) {
  const [activeTab, setActiveTab] = useState('tables'); // 'tables' | 'leadership'
  const [dayOffset, setDayOffset] = useState(0); // 0 = Today, 1 = Yesterday, 2 = 2 days ago
  const [loading, setLoading] = useState(true);

  // Daily operational report rows
  const [assignedRows, setAssignedRows] = useState([]);
  const [routineRows, setRoutineRows] = useState([]);
  const [overallRows, setOverallRows] = useState([]);
  const [deepCleaningRows, setDeepCleaningRows] = useState([]);
  const [homeCycleRows, setHomeCycleRows] = useState([]);
  const [maintRows, setMaintRows] = useState([]);
  const [resolvedIds, setResolvedIds] = useState(() => new Set());
  const [resolvedCycles, setResolvedCycles] = useState(() => new Set());

  // Top Leadership data
  const [timeframe, setTimeframe] = useState('daily');
  const [scoreRows, setScoreRows] = useState([]);
  const [allTaskRows, setAllTaskRows] = useState([]);
  const [journalRows, setJournalRows] = useState([]);
  const [resetAt, setResetAt] = useState(0);

  // Evaluation form
  const [evalStaff, setEvalStaff] = useState('');
  const [evalDelta, setEvalDelta] = useState(1);
  const [evalReason, setEvalReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const scrollRef = useRef(null);

  const selectedDateObj = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - dayOffset);
    return d;
  }, [dayOffset]);

  const selectedDateKey = useMemo(() => getLocalDateKey(selectedDateObj), [selectedDateObj]);
  const todayKey = getLocalDateKey();

  const loadData = async () => {
    try {
      const { start, end } = getCurrentShiftWindow(selectedDateObj);
      const [dayAssignRes, dayTasksRes, dayHomeRes, dayMaintRes, scoresRes, resetRes, resolvedRes, journalRes, allTasksRes] = await Promise.all([
        supabase.from('assignments').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false }),
        supabase.from('tasks').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false }),
        supabase.from('home_cycles').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false }),
        supabase.from('maintenance').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false }),
        supabase.from('schedule_overrides').select('*').like('type', `${LEADER_SCORE_PREFIX}%`).order('date_key', { ascending: false }).limit(500),
        supabase.from('schedule_overrides').select('*').eq('date_key', 'GLOBAL').like('type', `${LEADERBOARD_RESET_PREFIX}%`),
        supabase.from('schedule_overrides').select('*').eq('date_key', selectedDateKey).like('type', `${RESOLVED_ISSUE_PREFIX}%`),
        supabase.from('schedule_overrides').select('*').like('type', `${JOURNAL_PREFIX}%`).order('date_key', { ascending: false }).limit(500),
        supabase.from('tasks').select('id, task_type, cycle_id, condition, issue, staff_name, created_at').in('task_type', ['Routine Checkup', 'Overall Checkup']).order('created_at', { ascending: false }).limit(1000),
      ]);

      const rIds = new Set();
      const rCyc = new Set();
      (resolvedRes?.data || []).map(parseResolvedIssueRow).filter(Boolean).forEach(p => {
        if (p.taskId) rIds.add(p.taskId);
        if (p.cycleId) rCyc.add(p.cycleId.trim().toLowerCase());
      });
      setResolvedIds(rIds);
      setResolvedCycles(rCyc);

      const maxReset = (resetRes.data || []).reduce((m, r) => Math.max(m, parseLeaderboardResetRow(r)), 0);
      setResetAt(maxReset);

      const rawAssign = dayAssignRes.data || [];
      const seenAssign = new Set();
      const latestAssign = [];
      rawAssign.forEach(r => {
        const key = String(r.staff_name || '').trim().toLowerCase();
        if (!key || seenAssign.has(key)) return;
        seenAssign.add(key);
        if (String(r.cycles || '').trim()) latestAssign.push(r);
      });
      setAssignedRows(latestAssign);
      const dayTasks = dayTasksRes.data || [];
      setRoutineRows(dayTasks.filter(r => r.task_type === 'Routine Checkup'));
      setOverallRows(dayTasks.filter(r => r.task_type === 'Overall Checkup'));
      setDeepCleaningRows(dayTasks.filter(r => r.task_type === 'Deep Cleaning'));
      setHomeCycleRows(dayHomeRes.data || []);
      setMaintRows(dayMaintRes.data || []);

      setScoreRows((scoresRes.data || []).map(parseLeaderScoreRow).filter(Boolean));
      setJournalRows((journalRes.data || []).map(parseJournalRow).filter(Boolean));
      setAllTaskRows(allTasksRes.data || []);
    } catch (e) {
      console.warn('Reports load error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    loadData();
    const channel = supabase
      .channel('mobile-superadmin-reports')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'assignments' }, loadData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, loadData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'home_cycles' }, loadData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'maintenance' }, loadData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'schedule_overrides' }, loadData)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedDateKey]);

  const rankings = useMemo(
    () => computeRichLeaderboard({ scoreRows, taskRows: allTaskRows, journalRows, timeframe, todayKey, resetAt }),
    [scoreRows, allTaskRows, journalRows, timeframe, todayKey, resetAt]
  );

  const handleResetLeaderboard = async () => {
    try {
      const nowMs = Date.now();
      await supabase.from('schedule_overrides').delete().like('type', `${LEADER_SCORE_PREFIX}%`);
      await supabase.from('schedule_overrides').delete().eq('date_key', 'GLOBAL').like('type', `${LEADERBOARD_RESET_PREFIX}%`);
      await supabase.from('schedule_overrides').insert([{ date_key: 'GLOBAL', type: buildLeaderboardResetType(nowMs) }]);
      setResetAt(nowMs);
      setScoreRows([]);
      setStatusMsg('Leaderboard reset to 0 for all timeframes.');
      setTimeout(() => setStatusMsg(''), 3000);
    } catch (e) {
      setStatusMsg(e?.message || 'Failed to reset leaderboard.');
    }
  };

  const handleEvaluate = async () => {
    const target = evalStaff.trim();
    const note = evalReason.trim();
    if (submitting || !target) {
      setStatusMsg('Select or enter a staff name.');
      return;
    }
    if (!note) {
      setStatusMsg('Please write an evaluation reason.');
      return;
    }
    setSubmitting(true);
    setStatusMsg('');
    try {
      const payload = buildLeaderScoreType({
        staffName: target,
        delta: evalDelta,
        reason: note,
        leaderName: `${staffName || 'Superadmin'} (Superadmin)`,
      });
      const { error } = await supabase
        .from('schedule_overrides')
        .insert([{ date_key: todayKey, type: payload }]);
      if (error) throw error;
      setEvalReason('');
      setStatusMsg(evalDelta > 0 ? `+1 point awarded to ${target}.` : `-1 point deducted from ${target}.`);
      await loadData();
      setTimeout(() => setStatusMsg(''), 3000);
    } catch (e) {
      setStatusMsg(e?.message || 'Failed to save evaluation.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteAssignmentRow = async (row) => {
    try {
      const { data: delData, error } = await supabase.from('assignments').delete().eq('id', row.id).select('id');
      if (error || !delData || delData.length === 0) {
        await supabase.from('assignments').insert([{ staff_name: row.staff_name, cycles: '' }]);
      }
      setAssignedRows(prev => prev.filter(r => r.id !== row.id));
    } catch (e) {
      setStatusMsg(e?.message || 'Failed to delete assignment.');
    }
  };

  const handleClearAllAssigned = async () => {
    try {
      const ids = assignedRows.map(r => r.id).filter(Boolean);
      if (ids.length === 0) return;
      const { data: delData, error } = await supabase.from('assignments').delete().in('id', ids).select('id');
      if (error || !delData || delData.length === 0) {
        await supabase.from('assignments').insert(assignedRows.map(r => ({ staff_name: r.staff_name, cycles: '' })));
      }
      setAssignedRows([]);
    } catch (e) {
      setStatusMsg(e?.message || 'Failed to clear assignments.');
    }
  };

  const isIssueUnresolved = (r) =>
    r.condition === 'issue' &&
    !resolvedIds.has(String(r.id)) &&
    !resolvedCycles.has(String(r.cycle_id || '').trim().toLowerCase());

  const handleMarkSolved = async (row) => {
    try {
      const cleanCyc = String(row.cycle_id || '').trim().toLowerCase();
      setResolvedIds(prev => new Set([...prev, String(row.id)]));
      if (cleanCyc) setResolvedCycles(prev => new Set([...prev, cleanCyc]));
      try {
        await supabase.from('tasks').update({ condition: 'good', issue: '' }).eq('id', row.id).select('id');
      } catch {}
      try {
        await supabase.from('schedule_overrides').insert([{
          date_key: selectedDateKey,
          type: buildResolvedIssueType(row.id, row.cycle_id),
        }]);
      } catch {}
    } catch (e) {
      setStatusMsg(e?.message || 'Failed to mark solved.');
    }
  };

  const handleDeleteTaskRow = async (row, listType) => {
    try {
      const { error } = await supabase.from('tasks').delete().eq('id', row.id);
      if (error) throw error;
      if (listType === 'routine') setRoutineRows(prev => prev.filter(r => r.id !== row.id));
      else if (listType === 'deep_cleaning') setDeepCleaningRows(prev => prev.filter(r => r.id !== row.id));
      else setOverallRows(prev => prev.filter(r => r.id !== row.id));
    } catch (e) {
      setStatusMsg(e?.message || 'Failed to delete record.');
    }
  };

  const handleDeleteMaintRow = async (row) => {
    try {
      const { error } = await supabase.from('maintenance').delete().eq('id', row.id);
      if (error) throw error;
      setMaintRows(prev => prev.filter(r => r.id !== row.id));
    } catch (e) {
      setStatusMsg(e?.message || 'Failed to delete maintenance record.');
    }
  };

  const handleDeleteHomeCycle = async (row) => {
    try {
      const { error } = await supabase.from('home_cycles').delete().eq('id', row.id);
      if (error) throw error;
      if (row.home_cycle_id) {
        try {
          await supabase
            .from('schedule_overrides')
            .delete()
            .like('type', `key_taken:${encodeURIComponent(String(row.home_cycle_id).trim())}:%`);
        } catch {}
      }
      setHomeCycleRows(prev => prev.filter(r => r.id !== row.id));
    } catch (e) {
      setStatusMsg(e?.message || 'Failed to delete home cycle.');
    }
  };

  const renderTableCard = (title, count, headers, rows, colWidths, onDeleteRow = null, headerAction = null, onSolveRow = null) => (
    <View style={styles.tableCard}>
      <View style={styles.tableHeaderRow}>
        <Text style={styles.tableTitle}>{title}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {headerAction}
          <View style={styles.countBadge}>
            <Text style={styles.countBadgeText}>{count}</Text>
          </View>
        </View>
      </View>
      {rows.length === 0 ? (
        <Text style={styles.emptyText}>No records for {formatDateKeyLabel(selectedDateKey)}.</Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View>
            <View style={styles.tHead}>
              {headers.map((h, i) => (
                <Text key={h} style={[styles.tHeadCell, { width: colWidths[i] }]}>{h}</Text>
              ))}
              {onSolveRow && <Text style={[styles.tHeadCell, { width: 64 }]}>Action</Text>}
              {onDeleteRow && <Text style={[styles.tHeadCell, { width: 38 }]}>Del</Text>}
            </View>
            {rows.map((cells, rIdx) => (
              <View key={rIdx} style={[styles.tRow, rIdx % 2 === 1 && styles.tRowAlt, { alignItems: 'center' }]}>
                {cells.map((val, cIdx) => (
                  <Text key={cIdx} style={[styles.tCell, { width: colWidths[cIdx] }]} numberOfLines={2}>
                    {val || '—'}
                  </Text>
                ))}
                {onSolveRow && (
                  <View style={{ width: 64, alignItems: 'flex-start' }}>
                    {onSolveRow(rIdx) ? (
                      <TouchableOpacity onPress={onSolveRow(rIdx)} style={styles.solveMiniBtn}>
                        <Text style={styles.solveMiniText}>Solve</Text>
                      </TouchableOpacity>
                    ) : (
                      <Text style={styles.solvedMiniText}>—</Text>
                    )}
                  </View>
                )}
                {onDeleteRow && (
                  <TouchableOpacity
                    onPress={() => onDeleteRow(rIdx)}
                    style={{ width: 38, alignItems: 'center', paddingVertical: 4 }}
                  >
                    <Trash2 size={14} color="#DC2626" />
                  </TouchableOpacity>
                )}
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </View>
  );

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 24}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onBack} style={styles.backCircle}>
            <ArrowLeft size={18} color={COLORS.text} />
          </TouchableOpacity>
          <View style={{ alignItems: 'center' }}>
            <Text style={styles.headerTitle}>Superadmin Reports</Text>
            <Text style={styles.headerSub}>{staffName}</Text>
          </View>
          <TouchableOpacity onPress={loadData} style={styles.backCircle}>
            <RefreshCw size={16} color={COLORS.text} />
          </TouchableOpacity>
        </View>

        {/* Top Switch: Daily Tables vs Leadership & Evaluation */}
        <View style={styles.topTabsWrap}>
          <TouchableOpacity
            onPress={() => setActiveTab('tables')}
            style={[styles.topTabBtn, activeTab === 'tables' && styles.topTabActive]}
          >
            <FileSpreadsheet size={14} color={activeTab === 'tables' ? COLORS.onPrimary : COLORS.muted} />
            <Text style={[styles.topTabText, activeTab === 'tables' && styles.topTabTextActive]}>Reports</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setActiveTab('journals')}
            style={[styles.topTabBtn, activeTab === 'journals' && styles.topTabActive]}
          >
            <BookOpen size={14} color={activeTab === 'journals' ? COLORS.onPrimary : COLORS.muted} />
            <Text style={[styles.topTabText, activeTab === 'journals' && styles.topTabTextActive]}>Journals</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setActiveTab('leadership')}
            style={[styles.topTabBtn, activeTab === 'leadership' && styles.topTabActive]}
          >
            <Trophy size={14} color={activeTab === 'leadership' ? COLORS.onPrimary : COLORS.muted} />
            <Text style={[styles.topTabText, activeTab === 'leadership' && styles.topTabTextActive]}>Leadership</Text>
          </TouchableOpacity>
        </View>

        <ScrollView ref={scrollRef} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
          {activeTab === 'tables' ? (
            <>
              {/* Quick Date Selector */}
              <View style={styles.dateRow}>
                {[0, 1, 2].map(offset => {
                  const d = new Date();
                  d.setDate(d.getDate() - offset);
                  const dk = getLocalDateKey(d);
                  const active = dayOffset === offset;
                  return (
                    <TouchableOpacity
                      key={offset}
                      onPress={() => setDayOffset(offset)}
                      style={[styles.dateChip, active && styles.dateChipActive]}
                    >
                      <Text style={[styles.dateChipText, active && styles.dateChipTextActive]}>
                        {offset === 0 ? 'Today' : offset === 1 ? 'Yesterday' : formatDateKeyLabel(dk)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {loading ? (
                <ActivityIndicator size="small" color={COLORS.primary} style={{ marginVertical: 24 }} />
              ) : (
                <>
                  {renderTableCard(
                    'Assigned Cycles',
                    assignedRows.length,
                    ['Staff', 'Assigned Cycles'],
                    assignedRows.map(r => [r.staff_name, r.cycles]),
                    [100, 190],
                    (idx) => handleDeleteAssignmentRow(assignedRows[idx]),
                    assignedRows.length > 0 ? (
                      <TouchableOpacity onPress={handleClearAllAssigned} style={styles.clearAllBtn}>
                        <Text style={styles.clearAllBtnText}>Clear All</Text>
                      </TouchableOpacity>
                    ) : null
                  )}

                  {renderTableCard(
                    'Routine Checkup',
                    routineRows.length,
                    ['Staff', 'Cycle', 'Status', 'Issue'],
                    routineRows.map(r => [r.staff_name, `#${r.cycle_id}`, isIssueUnresolved(r) ? 'Issue' : 'Good', isIssueUnresolved(r) ? (r.issue || '—') : '—']),
                    [90, 60, 56, 120],
                    (idx) => handleDeleteTaskRow(routineRows[idx], 'routine'),
                    null,
                    (idx) => isIssueUnresolved(routineRows[idx]) ? () => handleMarkSolved(routineRows[idx]) : null
                  )}

                  {renderTableCard(
                    'Overall Checkup',
                    overallRows.length,
                    ['Staff', 'Cycle', 'Status', 'Details'],
                    overallRows.map(r => [r.staff_name, `#${r.cycle_id}`, isIssueUnresolved(r) ? 'Issue' : 'Good', isIssueUnresolved(r) ? (r.issue || r.parts_checked || '—') : (r.parts_checked || '—')]),
                    [90, 60, 56, 130],
                    (idx) => handleDeleteTaskRow(overallRows[idx], 'overall'),
                    null,
                    (idx) => isIssueUnresolved(overallRows[idx]) ? () => handleMarkSolved(overallRows[idx]) : null
                  )}

                  {renderTableCard(
                    'Deep Cleaning',
                    deepCleaningRows.length,
                    ['Staff', 'Cycle', 'Status', 'GPS / IoT / Details'],
                    deepCleaningRows.map(r => [r.staff_name, `#${r.cycle_id}`, isIssueUnresolved(r) ? 'Issue' : 'Good', r.issue || r.parts_checked || '—']),
                    [90, 60, 56, 170],
                    (idx) => handleDeleteTaskRow(deepCleaningRows[idx], 'deep_cleaning'),
                    null,
                    (idx) => isIssueUnresolved(deepCleaningRows[idx]) ? () => handleMarkSolved(deepCleaningRows[idx]) : null
                  )}

                  {renderTableCard(
                    'Home Cycle',
                    homeCycleRows.length,
                    ['Staff', 'Cycle', 'Battery', 'Key', 'In/Out %'],
                    homeCycleRows.map(r => [
                      r.manual_name,
                      `#${r.home_cycle_id || '—'}`,
                      r.old_battery_id || r.new_battery_id || '—',
                      (r.key_taken || r.key_status === 'key_taken') ? 'Taken' : (r.key_returned || r.key_status === 'key_placed') ? 'Placed' : '—',
                      (r.in_percentage || r.out_percentage) ? `${r.in_percentage || '—'} / ${r.out_percentage || '—'}` : '—',
                    ]),
                    [88, 60, 86, 62, 74],
                    (idx) => handleDeleteHomeCycle(homeCycleRows[idx])
                  )}

                  {renderTableCard(
                    'Maintenance',
                    maintRows.length,
                    ['Staff', 'Cycle', 'Fix Description', 'Status'],
                    maintRows.map(r => [r.staff_name, `#${r.cycle_id}`, r.fix_description, r.status || 'Repaired']),
                    [88, 60, 150, 74],
                    (idx) => handleDeleteMaintRow(maintRows[idx])
                  )}
                </>
              )}
            </>
          ) : activeTab === 'journals' ? (
            <>
              <View style={styles.dateRow}>
                {[0, 1, 2].map(offset => {
                  const d = new Date();
                  d.setDate(d.getDate() - offset);
                  const dk = getLocalDateKey(d);
                  const active = dayOffset === offset;
                  return (
                    <TouchableOpacity
                      key={offset}
                      onPress={() => setDayOffset(offset)}
                      style={[styles.dateChip, active && styles.dateChipActive]}
                    >
                      <Text style={[styles.dateChipText, active && styles.dateChipTextActive]}>
                        {offset === 0 ? 'Today' : offset === 1 ? 'Yesterday' : formatDateKeyLabel(dk)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {(() => {
                const dayJournals = journalRows.filter(j => j.dateKey === selectedDateKey);
                return (
                  <>
                    <View style={styles.tableHeaderRow}>
                      <Text style={styles.tableTitle}>Daily Journals</Text>
                      <View style={styles.countBadge}>
                        <Text style={styles.countBadgeText}>{dayJournals.length} entries</Text>
                      </View>
                    </View>
                    {loading ? (
                      <ActivityIndicator size="small" color={COLORS.primary} style={{ marginVertical: 24 }} />
                    ) : dayJournals.length === 0 ? (
                      <View style={styles.tableCard}>
                        <Text style={styles.emptyText}>No journals written on {formatDateKeyLabel(selectedDateKey)}.</Text>
                      </View>
                    ) : (
                      dayJournals.map(j => {
                        const polished = j.reportEntry || j.entry;
                        const differs = j.entry && polished && j.entry.trim() !== polished.trim();
                        const time = j.createdAt
                          ? new Date(j.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : '';
                        return (
                          <View key={j.rawType} style={styles.tableCard}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                              <View style={styles.journalAvatar}>
                                <Text style={styles.journalAvatarText}>{j.staffName.charAt(0).toUpperCase()}</Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={styles.tableTitle}>{j.staffName}</Text>
                                {!!time && <Text style={styles.headerSub}>{time}</Text>}
                              </View>
                            </View>
                            <Text style={styles.journalBody}>{polished}</Text>
                            {differs && (
                              <View style={styles.journalOriginal}>
                                <Text style={styles.label}>ORIGINAL (AS WRITTEN)</Text>
                                <Text style={styles.journalOriginalText}>{j.entry}</Text>
                              </View>
                            )}
                          </View>
                        );
                      })
                    )}
                  </>
                );
              })()}
            </>
          ) : (
            <>
              <View style={styles.tfWrap}>
                {LEADER_TFS.map(tf => {
                  const active = timeframe === tf.key;
                  return (
                    <TouchableOpacity
                      key={tf.key}
                      onPress={() => setTimeframe(tf.key)}
                      style={[styles.tfBtn, active && styles.tfBtnActive]}
                    >
                      <Text style={[styles.tfText, active && styles.tfTextActive]}>{tf.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Leadership Table */}
              {renderTableCard(
                `Top Leadership (${LEADER_TFS.find(t => t.key === timeframe)?.label})`,
                rankings.length,
                ['#', 'Staff', 'Routine', 'Journal', 'Leader', 'Acc%', 'Pts'],
                rankings.map((r, i) => [
                  String(i + 1),
                  r.staff,
                  `+${r.routinePoints}`,
                  `+${r.journalPoints}`,
                  `+${r.leaderPositive}/-${r.leaderDeductions}`,
                  r.accuracy != null ? `${r.accuracy}%` : '—',
                  String(r.totalPoints),
                ]),
                [30, 92, 58, 56, 66, 48, 44],
                null,
                (
                  <TouchableOpacity onPress={handleResetLeaderboard} style={styles.clearAllBtn}>
                    <Text style={styles.clearAllBtnText}>Reset to 0</Text>
                  </TouchableOpacity>
                )
              )}

              {/* Superadmin Evaluation Card */}
              <View style={styles.tableCard}>
                <View style={styles.tableHeaderRow}>
                  <Text style={styles.tableTitle}>Evaluate Staff</Text>
                  <View style={styles.superBadge}>
                    <ShieldCheck size={12} color={COLORS.primary} />
                    <Text style={styles.superBadgeText}>Superadmin</Text>
                  </View>
                </View>

                <Text style={styles.label}>STAFF NAME</Text>
                <TextInput
                  value={evalStaff}
                  onChangeText={setEvalStaff}
                  placeholder="Write or pick staff name..."
                  placeholderTextColor={COLORS.subtle}
                  style={styles.input}
                />

                <View style={styles.chipGrid}>
                  {KNOWN_STAFF.slice(0, 9).map(name => {
                    const active = evalStaff.trim().toLowerCase() === name.toLowerCase();
                    return (
                      <TouchableOpacity
                        key={name}
                        onPress={() => setEvalStaff(name)}
                        style={[styles.staffChip, active && styles.staffChipActive]}
                      >
                        <Text style={[styles.staffChipText, active && styles.staffChipTextActive]}>{name}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.label}>EVALUATION</Text>
                <View style={styles.perfRow}>
                  <TouchableOpacity
                    onPress={() => setEvalDelta(1)}
                    style={[styles.perfBtn, evalDelta === 1 && styles.perfBtnPos]}
                  >
                    <CheckCircle2 size={15} color={evalDelta === 1 ? '#15803D' : COLORS.muted} />
                    <Text style={[styles.perfText, evalDelta === 1 && { color: '#15803D', fontWeight: '700' }]}>
                      Perfect (+1)
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setEvalDelta(-1)}
                    style={[styles.perfBtn, evalDelta === -1 && styles.perfBtnNeg]}
                  >
                    <MinusCircle size={15} color={evalDelta === -1 ? '#B91C1C' : COLORS.muted} />
                    <Text style={[styles.perfText, evalDelta === -1 && { color: '#B91C1C', fontWeight: '700' }]}>
                      Deduct (-1)
                    </Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.label}>REASON / EVALUATION NOTE</Text>
                <TextInput
                  value={evalReason}
                  onChangeText={setEvalReason}
                  onFocus={() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 180)}
                  placeholder="Write evaluation feedback..."
                  placeholderTextColor={COLORS.subtle}
                  multiline
                  style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]}
                />

                {!!statusMsg && (
                  <View style={styles.statusBanner}>
                    <Sparkles size={14} color={COLORS.primary} />
                    <Text style={styles.statusText}>{statusMsg}</Text>
                  </View>
                )}

                <TouchableOpacity
                  disabled={submitting}
                  onPress={handleEvaluate}
                  style={[styles.primaryBtn, submitting && { opacity: 0.6 }]}
                >
                  <Text style={styles.primaryBtnText}>
                    {submitting ? 'Saving...' : evalDelta > 0 ? 'Save +1 Evaluation' : 'Save -1 Evaluation'}
                  </Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  backCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 18, fontWeight: '700', color: COLORS.text },
  headerSub: { fontSize: 11, fontWeight: '600', color: COLORS.muted },
  topTabsWrap: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 10,
    backgroundColor: COLORS.cardAlt,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 4,
    gap: 4,
  },
  topTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
  },
  topTabActive: { backgroundColor: COLORS.primary },
  topTabText: { fontSize: 12, fontWeight: '600', color: COLORS.muted },
  topTabTextActive: { color: COLORS.onPrimary },
  container: { paddingHorizontal: 16, paddingBottom: 140, gap: 14 },
  dateRow: { flexDirection: 'row', gap: 8 },
  dateChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  dateChipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  dateChipText: { fontSize: 12, fontWeight: '600', color: COLORS.text },
  dateChipTextActive: { color: COLORS.onPrimary },
  tableCard: {
    backgroundColor: COLORS.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    gap: 10,
  },
  tableHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tableTitle: { fontSize: 15, fontWeight: '700', color: COLORS.text },
  countBadge: {
    backgroundColor: COLORS.cardAlt,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  countBadgeText: { fontSize: 11, fontWeight: '700', color: COLORS.text },
  clearAllBtn: { backgroundColor: '#FEE2E2', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  clearAllBtnText: { fontSize: 11, fontWeight: '700', color: '#B91C1C' },
  solveMiniBtn: { backgroundColor: COLORS.primary, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  solveMiniText: { color: COLORS.onPrimary, fontSize: 10, fontWeight: '700' },
  solvedMiniText: { color: COLORS.subtle, fontSize: 11 },
  emptyText: { fontSize: 12, color: COLORS.muted, paddingVertical: 4 },
  journalAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.cardAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  journalAvatarText: { fontSize: 14, fontWeight: '800', color: COLORS.text },
  journalBody: { fontSize: 14, lineHeight: 21, color: COLORS.text },
  journalOriginal: { backgroundColor: COLORS.bg, borderRadius: 10, padding: 10, gap: 4 },
  journalOriginalText: { fontSize: 12, lineHeight: 18, color: COLORS.muted, fontStyle: 'italic' },
  tHead: {
    flexDirection: 'row',
    backgroundColor: COLORS.cardAlt,
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 8,
  },
  tHeadCell: { fontSize: 11, fontWeight: '700', color: COLORS.text, paddingRight: 6 },
  tRow: {
    flexDirection: 'row',
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  tRowAlt: { backgroundColor: COLORS.bg },
  tCell: { fontSize: 12, color: COLORS.text, paddingRight: 6 },
  tfWrap: {
    flexDirection: 'row',
    backgroundColor: COLORS.cardAlt,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 4,
    gap: 4,
  },
  tfBtn: { flex: 1, paddingVertical: 9, borderRadius: 999, alignItems: 'center' },
  tfBtnActive: { backgroundColor: COLORS.primary },
  tfText: { fontSize: 12, fontWeight: '600', color: COLORS.muted },
  tfTextActive: { color: COLORS.onPrimary },
  superBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.cardAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  superBadgeText: { fontSize: 11, fontWeight: '700', color: COLORS.text },
  label: { fontSize: 11, fontWeight: '700', color: COLORS.muted, letterSpacing: 0.7, marginTop: 2 },
  input: {
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.text,
  },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  staffChip: {
    width: '31.5%',
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: COLORS.cardAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  staffChipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  staffChipText: { fontSize: 12, fontWeight: '600', color: COLORS.text },
  staffChipTextActive: { color: COLORS.onPrimary },
  perfRow: { flexDirection: 'row', gap: 8 },
  perfBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: COLORS.cardAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  perfBtnPos: { backgroundColor: '#DCFCE7', borderColor: '#16A34A' },
  perfBtnNeg: { backgroundColor: '#FEE2E2', borderColor: '#DC2626' },
  perfText: { fontSize: 13, fontWeight: '600', color: COLORS.text },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.cardAlt,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  statusText: { fontSize: 12, fontWeight: '600', color: COLORS.text },
  primaryBtn: { backgroundColor: COLORS.primary, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  primaryBtnText: { color: COLORS.onPrimary, fontSize: 14, fontWeight: '700' },
});
