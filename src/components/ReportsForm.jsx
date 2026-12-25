import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, RefreshCw, CheckCircle2, MinusCircle, ShieldCheck, Sparkles, Trophy, FileSpreadsheet, Trash2
} from 'lucide-react';
import { supabase } from '../supabaseClient';
import {
  LEADER_SCORE_PREFIX,
  LEADERBOARD_RESET_PREFIX,
  RESOLVED_ISSUE_PREFIX,
  EXCUSED_DEDUCTION_PREFIX,
  JOURNAL_PREFIX,
  buildLeaderScoreType,
  buildLeaderboardResetType,
  buildResolvedIssueType,
  parseLeaderScoreRow,
  parseLeaderboardResetRow,
  parseResolvedIssueRow,
  parseExcusedDeductionRow,
  parseJournalRow,
  computeRichLeaderboard,
  getCurrentShiftWindow,
  getLocalDateKey,
  formatDateKeyLabel,
} from '../utils';

const DEFAULT_STAFF = [
  'Kabir', 'Laxman', 'Anish', 'Surya', 'Ram', 'Kiran',
  'Dipesh', 'Sandesh', 'Anuj', 'Priyanshu', 'Bishal', 'Kushal', 'Sushan'
];

const LEADER_TFS = [
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
];

export default function ReportsForm({ staffName, onBack }) {
  const [activeTab, setActiveTab] = useState('tables'); // 'tables' | 'leadership'
  const [dayOffset, setDayOffset] = useState(0);
  const [loading, setLoading] = useState(true);

  const [assignedRows, setAssignedRows] = useState([]);
  const [routineRows, setRoutineRows] = useState([]);
  const [overallRows, setOverallRows] = useState([]);
  const [deepCleaningRows, setDeepCleaningRows] = useState([]);
  const [damagedRows, setDamagedRows] = useState([]);
  const [homeCycleRows, setHomeCycleRows] = useState([]);
  const [maintRows, setMaintRows] = useState([]);
  const [resolvedIds, setResolvedIds] = useState(() => new Set());
  const [resolvedCycles, setResolvedCycles] = useState(() => new Set());

  const [timeframe, setTimeframe] = useState('daily');
  const [scoreRows, setScoreRows] = useState([]);
  const [allTaskRows, setAllTaskRows] = useState([]);
  const [journalRows, setJournalRows] = useState([]);
  const [excusedKeys, setExcusedKeys] = useState(() => new Set());
  const [resetAt, setResetAt] = useState(0);

  const [evalStaff, setEvalStaff] = useState('');
  const [evalDelta, setEvalDelta] = useState(1);
  const [evalReason, setEvalReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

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
      const [dayAssignRes, dayTasksRes, dayHomeRes, dayMaintRes, scoresRes, resetRes, resolvedRes, excusedRes, journalRes, allTasksRes] = await Promise.all([
        supabase.from('assignments').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false }),
        supabase.from('tasks').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false }),
        supabase.from('home_cycles').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false }),
        supabase.from('maintenance').select('*').gte('created_at', start).lt('created_at', end).order('created_at', { ascending: false }),
        supabase.from('schedule_overrides').select('*').like('type', `${LEADER_SCORE_PREFIX}%`).order('date_key', { ascending: false }).limit(500),
        supabase.from('schedule_overrides').select('*').eq('date_key', 'GLOBAL').like('type', `${LEADERBOARD_RESET_PREFIX}%`),
        supabase.from('schedule_overrides').select('*').eq('date_key', selectedDateKey).like('type', `${RESOLVED_ISSUE_PREFIX}%`),
        supabase.from('schedule_overrides').select('*').like('type', `${EXCUSED_DEDUCTION_PREFIX}%`).limit(500),
        supabase.from('schedule_overrides').select('*').like('type', `${JOURNAL_PREFIX}%`).order('date_key', { ascending: false }).limit(500),
        supabase.from('tasks').select('id, task_type, cycle_id, condition, issue, staff_name, created_at').in('task_type', ['Routine Checkup', 'Overall Checkup', 'Cycle Damaged']).order('created_at', { ascending: false }).limit(1000),
      ]);
      setExcusedKeys(new Set((excusedRes?.data || []).map(parseExcusedDeductionRow).filter(Boolean)));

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
      setDamagedRows(dayTasks.filter(r => r.task_type === 'Cycle Damaged'));
      setHomeCycleRows(dayHomeRes.data || []);
      setMaintRows(dayMaintRes.data || []);

      setScoreRows((scoresRes.data || []).map(parseLeaderScoreRow).filter(Boolean));
      setJournalRows((journalRes.data || []).map(parseJournalRow).filter(Boolean));
      setAllTaskRows(allTasksRes.data || []);
    } catch (e) {
      console.error('Reports load error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    loadData();
    const channel = supabase
      .channel('web-superadmin-reports')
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
    () => computeRichLeaderboard({ scoreRows, taskRows: allTaskRows, journalRows, excusedKeys, timeframe, todayKey, resetAt }),
    [scoreRows, allTaskRows, journalRows, excusedKeys, timeframe, todayKey, resetAt]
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
    } catch (err) {
      setStatusMsg(err?.message || 'Failed to reset leaderboard.');
    }
  };

  const handleEvaluate = async (e) => {
    e.preventDefault();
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
    } catch (err) {
      setStatusMsg(err?.message || 'Failed to save evaluation.');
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
    } catch (err) {
      setStatusMsg(err?.message || 'Failed to delete assignment.');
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
    } catch (err) {
      setStatusMsg(err?.message || 'Failed to clear assignments.');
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
    } catch (err) {
      setStatusMsg(err?.message || 'Failed to mark solved.');
    }
  };

  const handleDeleteTaskRow = async (row, listType) => {
    try {
      const { error } = await supabase.from('tasks').delete().eq('id', row.id);
      if (error) throw error;
      if (listType === 'routine') setRoutineRows(prev => prev.filter(r => r.id !== row.id));
      else if (listType === 'deep_cleaning') setDeepCleaningRows(prev => prev.filter(r => r.id !== row.id));
      else if (listType === 'cycle_damaged') setDamagedRows(prev => prev.filter(r => r.id !== row.id));
      else setOverallRows(prev => prev.filter(r => r.id !== row.id));
    } catch (err) {
      setStatusMsg(err?.message || 'Failed to delete record.');
    }
  };

  const handleDeleteMaintRow = async (row) => {
    try {
      const { error } = await supabase.from('maintenance').delete().eq('id', row.id);
      if (error) throw error;
      setMaintRows(prev => prev.filter(r => r.id !== row.id));
    } catch (err) {
      setStatusMsg(err?.message || 'Failed to delete maintenance record.');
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
    } catch (err) {
      setStatusMsg(err?.message || 'Failed to delete home cycle.');
    }
  };

  const renderTableCard = (title, headers, rows, onDeleteRow = null, headerAction = null, onSolveRow = null) => (
    <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-[#1D1D1F]">{title}</h2>
        <div className="flex items-center gap-2">
          {headerAction}
          <span className="px-2.5 py-0.5 rounded-full bg-[#E2D6BA] border border-[#CFC2A3] font-mono text-xs font-semibold text-[#1D1D1F]">
            {rows.length}
          </span>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-[#4F493C]">No records for {formatDateKeyLabel(selectedDateKey)}.</p>
      ) : (
        <div className="overflow-x-auto -mx-1 px-1">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#E2D6BA] text-[#1D1D1F]">
                {headers.map(h => (
                  <th key={h} className="py-2 px-2.5 font-semibold whitespace-nowrap first:rounded-l-lg">
                    {h}
                  </th>
                ))}
                {onSolveRow && <th className="py-2 px-2.5 font-semibold">Action</th>}
                {onDeleteRow && <th className="py-2 px-2.5 font-semibold text-right rounded-r-lg">Del</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((cells, rIdx) => (
                <tr key={rIdx} className="border-b border-[#CFC2A3]/60 last:border-none odd:bg-transparent even:bg-[#EAE0C8]/45">
                  {cells.map((val, cIdx) => (
                    <td key={cIdx} className="py-2 px-2.5 text-[#1D1D1F] align-top">
                      {val || '—'}
                    </td>
                  ))}
                  {onSolveRow && (
                    <td className="py-2 px-2.5 align-top">
                      {onSolveRow(rIdx) ? (
                        <button
                          type="button"
                          onClick={onSolveRow(rIdx)}
                          className="px-2.5 py-1 rounded-full bg-[#1D1D1F] text-[#F6F1E4] text-[10px] font-bold hover:bg-black transition"
                        >
                          Solve
                        </button>
                      ) : (
                        <span className="text-[#8A806E]">—</span>
                      )}
                    </td>
                  )}
                  {onDeleteRow && (
                    <td className="py-2 px-2.5 text-right align-top">
                      <button
                        type="button"
                        onClick={() => onDeleteRow(rIdx)}
                        className="p-1 text-red-600 hover:bg-red-50 rounded-lg"
                        title="Delete"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  return (
    <main className="min-h-[100dvh] bg-transparent px-4 py-6 sm:px-6 sm:py-10 flex justify-center">
      <section className="w-full max-w-2xl flex flex-col gap-4">
        <header className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] text-[#1D1D1F] hover:border-[#1D1D1F] transition"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="text-center">
            <h1 className="text-lg font-bold text-[#1D1D1F] tracking-tight">Superadmin Reports</h1>
            <p className="text-[11px] font-medium text-[#4F493C]">{staffName}</p>
          </div>
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] text-[#1D1D1F] hover:border-[#1D1D1F] transition"
            title="Refresh"
          >
            <RefreshCw size={16} />
          </button>
        </header>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#E2D6BA] border border-[#CFC2A3]">
          <button
            type="button"
            onClick={() => setActiveTab('tables')}
            className={`py-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              activeTab === 'tables' ? 'bg-[#1D1D1F] text-[#F6F1E4]' : 'text-[#4F493C]'
            }`}
          >
            <FileSpreadsheet size={14} /> Daily Reports
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('leadership')}
            className={`py-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              activeTab === 'leadership' ? 'bg-[#1D1D1F] text-[#F6F1E4]' : 'text-[#4F493C]'
            }`}
          >
            <Trophy size={14} /> Leadership & Eval
          </button>
        </div>

        {activeTab === 'tables' ? (
          <>
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map(offset => {
                const d = new Date();
                d.setDate(d.getDate() - offset);
                const dk = getLocalDateKey(d);
                const active = dayOffset === offset;
                return (
                  <button
                    key={offset}
                    type="button"
                    onClick={() => setDayOffset(offset)}
                    className={`py-2 rounded-xl text-xs font-semibold border transition ${
                      active
                        ? 'bg-[#1D1D1F] text-[#F6F1E4] border-[#1D1D1F]'
                        : 'bg-[#F6F1E4] text-[#1D1D1F] border-[#CFC2A3]'
                    }`}
                  >
                    {offset === 0 ? 'Today' : offset === 1 ? 'Yesterday' : formatDateKeyLabel(dk)}
                  </button>
                );
              })}
            </div>

            {loading ? (
              <div className="text-center py-8 text-xs text-[#4F493C]">Loading reports...</div>
            ) : (
              <div className="flex flex-col gap-4">
                {renderTableCard(
                  'Assigned Cycles',
                  ['Staff', 'Assigned Cycles'],
                  assignedRows.map(r => [r.staff_name, r.cycles]),
                  (idx) => handleDeleteAssignmentRow(assignedRows[idx]),
                  assignedRows.length > 0 ? (
                    <button
                      type="button"
                      onClick={handleClearAllAssigned}
                      className="px-2.5 py-1 rounded-full bg-red-100 text-red-700 text-[11px] font-bold hover:bg-red-200 transition"
                    >
                      Clear All
                    </button>
                  ) : null
                )}
                {renderTableCard(
                  'Routine Checkup',
                  ['Staff', 'Cycle', 'Status', 'Issue'],
                  routineRows.map(r => [r.staff_name, `#${r.cycle_id}`, isIssueUnresolved(r) ? 'Issue' : 'Good', isIssueUnresolved(r) ? (r.issue || '—') : '—']),
                  (idx) => handleDeleteTaskRow(routineRows[idx], 'routine'),
                  null,
                  (idx) => isIssueUnresolved(routineRows[idx]) ? () => handleMarkSolved(routineRows[idx]) : null
                )}
                {renderTableCard(
                  'Overall Checkup',
                  ['Staff', 'Cycle', 'Status', 'Details'],
                  overallRows.map(r => [r.staff_name, `#${r.cycle_id}`, isIssueUnresolved(r) ? 'Issue' : 'Good', isIssueUnresolved(r) ? (r.issue || r.parts_checked || '—') : (r.parts_checked || '—')]),
                  (idx) => handleDeleteTaskRow(overallRows[idx], 'overall'),
                  null,
                  (idx) => isIssueUnresolved(overallRows[idx]) ? () => handleMarkSolved(overallRows[idx]) : null
                )}
                {renderTableCard(
                  'Deep Cleaning',
                  ['Staff', 'Cycle', 'Status', 'GPS / IoT / Details'],
                  deepCleaningRows.map(r => [r.staff_name, `#${r.cycle_id}`, isIssueUnresolved(r) ? 'Issue' : 'Good', r.issue || r.parts_checked || '—']),
                  (idx) => handleDeleteTaskRow(deepCleaningRows[idx], 'deep_cleaning'),
                  null,
                  (idx) => isIssueUnresolved(deepCleaningRows[idx]) ? () => handleMarkSolved(deepCleaningRows[idx]) : null
                )}
                {renderTableCard(
                  'Cycle Damaged',
                  ['Staff', 'Cycle', 'Status', 'Damaged Parts / Details'],
                  damagedRows.map(r => [r.staff_name, `#${r.cycle_id}`, isIssueUnresolved(r) ? 'Damaged' : 'Solved', [r.parts_checked, r.issue].filter(Boolean).join(' — ') || '—']),
                  (idx) => handleDeleteTaskRow(damagedRows[idx], 'cycle_damaged'),
                  null,
                  (idx) => isIssueUnresolved(damagedRows[idx]) ? () => handleMarkSolved(damagedRows[idx]) : null
                )}
                {renderTableCard(
                  'Home Cycle',
                  ['Staff', 'Cycle', 'Battery', 'Key', 'In/Out %'],
                  homeCycleRows.map(r => [
                    r.manual_name,
                    `#${r.home_cycle_id || '—'}`,
                    r.old_battery_id || r.new_battery_id || '—',
                    (r.key_taken || r.key_status === 'key_taken') ? 'Taken' : (r.key_returned || r.key_status === 'key_placed') ? 'Placed' : '—',
                    (r.in_percentage || r.out_percentage) ? `${r.in_percentage || '—'} / ${r.out_percentage || '—'}` : '—',
                  ]),
                  (idx) => handleDeleteHomeCycle(homeCycleRows[idx])
                )}
                {renderTableCard(
                  'Maintenance',
                  ['Staff', 'Cycle', 'Fix Description', 'Status'],
                  maintRows.map(r => [r.staff_name, `#${r.cycle_id}`, r.fix_description, r.status || 'Repaired']),
                  (idx) => handleDeleteMaintRow(maintRows[idx])
                )}
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-3 gap-1 p-1 rounded-full bg-[#E2D6BA] border border-[#CFC2A3]">
              {LEADER_TFS.map(tf => {
                const active = timeframe === tf.key;
                return (
                  <button
                    key={tf.key}
                    type="button"
                    onClick={() => setTimeframe(tf.key)}
                    className={`py-2 rounded-full text-xs font-semibold transition ${
                      active ? 'bg-[#1D1D1F] text-[#F6F1E4]' : 'text-[#4F493C]'
                    }`}
                  >
                    {tf.label}
                  </button>
                );
              })}
            </div>

            {renderTableCard(
              `Top Leadership (${LEADER_TFS.find(t => t.key === timeframe)?.label})`,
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
              null,
              (
                <button
                  type="button"
                  onClick={handleResetLeaderboard}
                  className="px-2.5 py-1 rounded-full bg-red-100 text-red-700 text-[11px] font-bold hover:bg-red-200 transition"
                >
                  Reset to 0
                </button>
              )
            )}

            <form onSubmit={handleEvaluate} className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#1D1D1F]">Evaluate Staff</h2>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#E2D6BA] border border-[#CFC2A3] font-mono text-[11px] font-semibold text-[#1D1D1F]">
                  <ShieldCheck size={12} /> Superadmin
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#4F493C] mb-1">Staff Name</label>
                <input
                  type="text"
                  value={evalStaff}
                  onChange={(e) => setEvalStaff(e.target.value)}
                  placeholder="Write or pick staff name..."
                  className="w-full rounded-xl bg-[#F6F1E4] border border-[#CFC2A3] px-3 py-2.5 text-sm text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
                />
                <div className="grid grid-cols-3 gap-1.5 mt-2">
                  {DEFAULT_STAFF.slice(0, 9).map(name => {
                    const active = evalStaff.trim().toLowerCase() === name.toLowerCase();
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setEvalStaff(name)}
                        className={`py-2 rounded-lg text-xs font-semibold border transition ${
                          active
                            ? 'bg-[#1D1D1F] text-[#F6F1E4] border-[#1D1D1F]'
                            : 'bg-[#E2D6BA] text-[#1D1D1F] border-[#CFC2A3]'
                        }`}
                      >
                        {name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setEvalDelta(1)}
                  className={`py-2.5 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 ${
                    evalDelta === 1 ? 'bg-emerald-50 border-emerald-600 text-emerald-800' : 'bg-[#E2D6BA] border-[#CFC2A3] text-[#1D1D1F]'
                  }`}
                >
                  <CheckCircle2 size={15} /> Perfect (+1)
                </button>
                <button
                  type="button"
                  onClick={() => setEvalDelta(-1)}
                  className={`py-2.5 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 ${
                    evalDelta === -1 ? 'bg-red-50 border-red-600 text-red-800' : 'bg-[#E2D6BA] border-[#CFC2A3] text-[#1D1D1F]'
                  }`}
                >
                  <MinusCircle size={15} /> Deduct (-1)
                </button>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#4F493C] mb-1">Reason / Evaluation Note</label>
                <textarea
                  rows={2}
                  required
                  value={evalReason}
                  onChange={(e) => setEvalReason(e.target.value)}
                  placeholder="Write evaluation feedback..."
                  className="w-full rounded-xl bg-[#F6F1E4] border border-[#CFC2A3] px-3 py-2.5 text-sm text-[#1D1D1F] outline-none focus:border-[#1D1D1F] resize-none"
                />
              </div>

              {statusMsg && (
                <div className="rounded-xl bg-[#E2D6BA] px-3 py-2 text-xs font-semibold text-[#1D1D1F] flex items-center gap-1.5">
                  <Sparkles size={14} /> {statusMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 rounded-xl bg-[#1D1D1F] text-[#F6F1E4] text-sm font-semibold hover:bg-[#2C2C2E] transition disabled:opacity-50"
              >
                {submitting ? 'Saving...' : evalDelta > 0 ? 'Save +1 Evaluation' : 'Save -1 Evaluation'}
              </button>
            </form>
          </div>
        )}
      </section>
    </main>
  );
}
