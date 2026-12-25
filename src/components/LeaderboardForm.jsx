import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, Crown, Award, CheckCircle2, MinusCircle, ShieldCheck, Trash2, Sparkles, X, RefreshCw
} from 'lucide-react';
import { supabase } from '../supabaseClient';
import {
  TEAM_LEADER_SETTING_PREFIX,
  LEADER_SCORE_PREFIX,
  LEADERBOARD_RESET_PREFIX,
  EXCUSED_DEDUCTION_PREFIX,
  JOURNAL_PREFIX,
  buildLeaderScoreType,
  buildExcusedDeductionType,
  parseLeaderScoreRow,
  parseTeamLeaderRow,
  parseLeaderboardResetRow,
  parseExcusedDeductionRow,
  parseJournalRow,
  computeRichLeaderboard,
  getLocalDateKey,
} from '../utils';

const DEFAULT_STAFF = [
  'Kabir', 'Laxman', 'Anish', 'Surya', 'Ram', 'Kiran',
  'Dipesh', 'Sandesh', 'Anuj', 'Priyanshu', 'Bishal', 'Kushal', 'Sushan'
];

const TIMEFRAMES = [
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'alltime', label: 'All time' },
];

function namesMatch(a, b) {
  const ca = String(a || '').trim().toLowerCase();
  const cb = String(b || '').trim().toLowerCase();
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  return ca.split(/\s+/)[0] === cb.split(/\s+/)[0];
}

export default function LeaderboardForm({ staffName, assignedTeamLeader = '', onBack }) {
  const todayKey = getLocalDateKey();

  const [timeframe, setTimeframe] = useState('daily');
  const [scoreRows, setScoreRows] = useState([]);
  const [taskRows, setTaskRows] = useState([]);
  const [journalRows, setJournalRows] = useState([]);
  const [excusedKeys, setExcusedKeys] = useState(() => new Set());
  const [resetAt, setResetAt] = useState(0);
  const [liveTeamLeader, setLiveTeamLeader] = useState(assignedTeamLeader || '');
  const [loading, setLoading] = useState(true);
  const [selectedDetailStaff, setSelectedDetailStaff] = useState(null);

  const [selectedStaff, setSelectedStaff] = useState('');
  const [selectedDelta, setSelectedDelta] = useState(1);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    if (assignedTeamLeader) setLiveTeamLeader(assignedTeamLeader);
  }, [assignedTeamLeader]);

  const loadLive = async () => {
    try {
      const [scoresRes, leaderRes, resetRes, excusedRes, journalRes, tasksRes] = await Promise.all([
        supabase
          .from('schedule_overrides')
          .select('*')
          .like('type', `${LEADER_SCORE_PREFIX}%`)
          .order('date_key', { ascending: false })
          .limit(500),
        supabase
          .from('schedule_overrides')
          .select('*')
          .eq('date_key', 'GLOBAL')
          .like('type', `${TEAM_LEADER_SETTING_PREFIX}%`)
          .limit(1),
        supabase
          .from('schedule_overrides')
          .select('*')
          .eq('date_key', 'GLOBAL')
          .like('type', `${LEADERBOARD_RESET_PREFIX}%`),
        supabase
          .from('schedule_overrides')
          .select('*')
          .like('type', `${EXCUSED_DEDUCTION_PREFIX}%`)
          .limit(500),
        supabase
          .from('schedule_overrides')
          .select('*')
          .like('type', `${JOURNAL_PREFIX}%`)
          .order('date_key', { ascending: false })
          .limit(500),
        supabase
          .from('tasks')
          .select('id, task_type, cycle_id, condition, issue, staff_name, created_at')
          .in('task_type', ['Routine Checkup', 'Overall Checkup', 'Cycle Damaged'])
          .order('created_at', { ascending: false })
          .limit(1000),
      ]);

      const maxReset = (resetRes.data || []).reduce((m, r) => Math.max(m, parseLeaderboardResetRow(r)), 0);
      setResetAt(maxReset);
      setExcusedKeys(new Set((excusedRes.data || []).map(parseExcusedDeductionRow).filter(Boolean)));
      const parsedScores = (scoresRes.data || [])
        .map(parseLeaderScoreRow)
        .filter(Boolean)
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      setScoreRows(parsedScores);
      setJournalRows((journalRes.data || []).map(parseJournalRow).filter(Boolean));
      setTaskRows(tasksRes.data || []);

      const parsedLeader = leaderRes.data?.[0] ? parseTeamLeaderRow(leaderRes.data[0]) : '';
      if (parsedLeader !== null) setLiveTeamLeader(parsedLeader || '');
    } catch (e) {
      console.error('Leaderboard load error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLive();
    const poll = setInterval(loadLive, 4000);
    const channel = supabase
      .channel('web-leaderboard-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'schedule_overrides' }, loadLive)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, loadLive)
      .subscribe();
    return () => {
      clearInterval(poll);
      supabase.removeChannel(channel);
    };
  }, []);

  const isSuperAdmin = useMemo(
    () => ['mahesh', 'sushan'].some(n => namesMatch(staffName, n)),
    [staffName]
  );

  const isLeaderUnlocked = useMemo(() => {
    if (isSuperAdmin) return true;
    if (!liveTeamLeader || !staffName) return false;
    return namesMatch(staffName, liveTeamLeader);
  }, [isSuperAdmin, liveTeamLeader, staffName]);

  const rankings = useMemo(
    () => computeRichLeaderboard({ scoreRows, taskRows, journalRows, excusedKeys, timeframe, todayKey, resetAt }),
    [scoreRows, taskRows, journalRows, excusedKeys, timeframe, todayKey, resetAt]
  );

  const handleExcuseDeduction = async (item) => {
    if (!item?.excuseKey) return;
    setExcusedKeys(prev => new Set([...prev, item.excuseKey]));
    try {
      await supabase.from('schedule_overrides').insert([{
        date_key: item.dateKey || todayKey,
        type: buildExcusedDeductionType(item.dateKey || todayKey, item.cycleId, item.staffName),
      }]);
    } catch {}
  };

  const myRank = useMemo(() => {
    const idx = (rankings || []).findIndex(r => namesMatch(r.staff, staffName));
    return idx >= 0 ? { rank: idx + 1, ...rankings[idx] } : null;
  }, [rankings, staffName]);

  const selectedDetail = useMemo(() => {
    if (!selectedDetailStaff) return null;
    const idx = (rankings || []).findIndex(r => r.staff.toLowerCase() === selectedDetailStaff.toLowerCase());
    return idx >= 0 ? { rank: idx + 1, ...rankings[idx] } : null;
  }, [rankings, selectedDetailStaff]);

  const filteredScoreRows = useMemo(() => {
    const monthPrefix = todayKey.slice(0, 7);
    if (timeframe === 'daily') return scoreRows.filter(r => r.dateKey === todayKey);
    if (timeframe === 'monthly') return scoreRows.filter(r => (r.dateKey || '').startsWith(monthPrefix));
    return scoreRows;
  }, [scoreRows, timeframe, todayKey]);

  const [p1, p2, p3, ...restRankings] = rankings;

  const handleSubmitScore = async (e) => {
    e.preventDefault();
    const target = selectedStaff.trim();
    const noteText = reason.trim();
    if (submitting || !target) {
      setStatusMsg('Please write or select a staff name.');
      return;
    }
    if (!noteText) {
      setStatusMsg('Please write a reason / feedback.');
      return;
    }
    setSubmitting(true);
    setStatusMsg('');
    try {
      const payload = buildLeaderScoreType({
        staffName: target,
        delta: selectedDelta,
        reason: noteText,
        leaderName: liveTeamLeader || staffName || 'Team Leader',
      });
      const { error } = await supabase
        .from('schedule_overrides')
        .insert([{ date_key: todayKey, type: payload }]);
      if (error) throw error;
      setReason('');
      setStatusMsg(selectedDelta > 0 ? `+1 point awarded to ${target}.` : `-1 point deducted from ${target}.`);
      await loadLive();
      setTimeout(() => setStatusMsg(''), 3000);
    } catch (err) {
      setStatusMsg(err?.message || 'Failed to save score.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteScore = async (item) => {
    try {
      await supabase
        .from('schedule_overrides')
        .delete()
        .eq('date_key', item.dateKey)
        .eq('type', item.rawType);
    } catch {}
    setScoreRows(prev => prev.filter(r => r.rawType !== item.rawType));
  };

  const renderPodiumSlot = (entry, rankNum, isFirst = false) => {
    const isMe = entry && namesMatch(entry.staff, staffName);
    const initial = entry?.staff ? entry.staff.trim().charAt(0).toUpperCase() : '—';
    const label = entry?.staff ? `${entry.staff}${isMe ? ' (YOU)' : ''}` : 'Not set yet';
    const ptsLabel = entry ? `${entry.totalPoints} ${Math.abs(entry.totalPoints) === 1 ? 'pt' : 'pts'}` : 'Not set yet';

    return (
      <button
        type="button"
        disabled={!entry}
        onClick={() => entry && setSelectedDetailStaff(entry.staff)}
        className={`flex flex-col items-center text-center gap-1.5 ${isFirst ? 'pb-4' : 'pb-1'} ${entry ? 'cursor-pointer hover:opacity-90' : 'cursor-default'}`}
      >
        <div className="relative flex flex-col items-center">
          {isFirst && <Crown size={22} className="text-amber-500 fill-amber-400 -mb-1" />}
          <div
            className={`${isFirst ? 'w-20 h-20 text-2xl border-[#1D1D1F]' : 'w-16 h-16 text-xl border-[#CFC2A3]'} rounded-full bg-[#F6F1E4] border-2 ${!entry ? 'border-dashed text-[#8A806E]' : 'text-[#1D1D1F]'} flex items-center justify-center font-bold`}
          >
            {initial}
          </div>
          <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-[#1D1D1F] text-[#F6F1E4] font-mono text-xs font-semibold flex items-center justify-center">
            {rankNum}
          </span>
        </div>
        <div className="flex flex-col items-center gap-0.5 pt-1 min-w-0 max-w-full">
          <span className={`font-bold truncate max-w-full ${entry ? 'text-sm text-[#1D1D1F]' : 'text-xs text-[#8A806E]'}`}>
            {label}
          </span>
          <div className="inline-flex items-center gap-1">
            {entry && <Award size={13} className="text-amber-600 shrink-0" />}
            <span className={`font-mono text-xs ${isFirst && entry ? 'font-semibold text-[#1D1D1F]' : 'text-[#4F493C]'}`}>
              {ptsLabel}
            </span>
          </div>
          {entry && (
            <span className="font-mono text-[10px] text-[#4F493C]">
              {entry.accuracy != null ? `${entry.accuracy}%` : '—'} • {entry.streak}d
            </span>
          )}
        </div>
      </button>
    );
  };

  return (
    <main className="min-h-[100dvh] bg-transparent px-4 py-6 sm:px-6 sm:py-10 flex justify-center">
      {/* Tap-to-View Score Breakdown Modal (Read-only — staff cannot control points) */}
      {selectedDetail && (
        <div
          className="fixed inset-0 z-50 bg-[#1D1D1F]/55 flex items-center justify-center p-4"
          onClick={() => setSelectedDetailStaff(null)}
        >
          <div
            className="w-full max-w-md max-h-[85vh] overflow-y-auto rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[#1D1D1F]">{selectedDetail.staff}</h2>
                <p className="text-xs text-[#4F493C]">
                  Rank #{selectedDetail.rank}{selectedDetail.latestShift ? ` • ${selectedDetail.latestShift}` : ''} • {selectedDetail.totalPoints} pts
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetailStaff(null)}
                className="w-8 h-8 rounded-full bg-[#E2D6BA] flex items-center justify-center text-[#1D1D1F]"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] py-2.5 text-center">
                <div className="font-mono text-base font-bold text-[#1D1D1F]">{selectedDetail.accuracy != null ? `${selectedDetail.accuracy}%` : '—'}</div>
                <div className="text-[10px] font-semibold text-[#4F493C]">Accuracy</div>
              </div>
              <div className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] py-2.5 text-center">
                <div className="font-mono text-base font-bold text-[#1D1D1F]">{selectedDetail.ptsPerShift}</div>
                <div className="text-[10px] font-semibold text-[#4F493C]">Pts / Shift</div>
              </div>
              <div className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] py-2.5 text-center">
                <div className="font-mono text-base font-bold text-[#1D1D1F]">{selectedDetail.streak}d</div>
                <div className="text-[10px] font-semibold text-[#4F493C]">Clean Streak</div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#4F493C]">
                Point Sources (Auto-Verified)
              </div>
              <div className="rounded-xl bg-[#EAE0C8] px-3 py-2 flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-[#1D1D1F]">Routine + Good Overall</div>
                  <div className="text-[10px] text-[#4F493C]">+1 only when Overall check is Good</div>
                </div>
                <span className="font-mono text-xs font-bold text-emerald-700">+{selectedDetail.routinePoints}</span>
              </div>
              <div className="rounded-xl bg-[#EAE0C8] px-3 py-2 flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-[#1D1D1F]">Daily Journal Logs</div>
                  <div className="text-[10px] text-[#4F493C]">Auto +1 per completed day</div>
                </div>
                <span className="font-mono text-xs font-bold text-emerald-700">+{selectedDetail.journalPoints}</span>
              </div>
              <div className="rounded-xl bg-[#EAE0C8] px-3 py-2 flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-[#1D1D1F]">Overall Issue Deductions</div>
                  <div className="text-[10px] text-[#4F493C]">Auto -1 when Overall finds an issue</div>
                </div>
                <span className="font-mono text-xs font-bold text-red-700">-{selectedDetail.overallIssueDeductions || 0}</span>
              </div>
              <div className="rounded-xl bg-[#EAE0C8] px-3 py-2 flex items-center justify-between">
                <div className="text-xs font-semibold text-[#1D1D1F]">Leader Perfect</div>
                <span className="font-mono text-xs font-bold text-emerald-700">+{selectedDetail.leaderPositive}</span>
              </div>
              <div className="rounded-xl bg-[#EAE0C8] px-3 py-2 flex items-center justify-between">
                <div className="text-xs font-semibold text-[#1D1D1F]">Leader Deductions</div>
                <span className="font-mono text-xs font-bold text-red-700">-{selectedDetail.leaderDeductions}</span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#4F493C]">
                All Point Reasons &amp; Deductions
              </div>
              {selectedDetail.feedback.length === 0 ? (
                <p className="text-xs text-[#4F493C]">No point reasons recorded in this period.</p>
              ) : (
                selectedDetail.feedback.slice(0, 25).map((f, i) => (
                  <div key={f.rawType || i} className="flex items-start gap-2.5 rounded-xl bg-[#EAE0C8] px-3 py-2">
                    <span className={`px-2 py-0.5 rounded-md font-mono text-xs font-bold shrink-0 ${f.delta > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                      {f.delta > 0 ? '+1' : '-1'}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-[#1D1D1F]">{f.reason}</div>
                      <div className="text-[11px] text-[#4F493C]">By {f.leaderName} • {f.dateKey}</div>
                    </div>
                    {f.source === 'overall_issue' && (isLeaderUnlocked || isSuperAdmin) && (
                      <button
                        type="button"
                        onClick={() => handleExcuseDeduction(f)}
                        className="px-2.5 py-1 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] text-[11px] font-bold text-[#1D1D1F] hover:border-[#1D1D1F] shrink-0"
                      >
                        Excuse
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <section className="w-full max-w-md flex flex-col gap-5">
        {/* Centered Header matching Stitch */}
        <header className="relative flex items-center justify-center min-h-[40px]">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Staff Home"
            className="absolute left-0 inline-flex items-center justify-center w-9 h-9 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] text-[#1D1D1F] hover:border-[#1D1D1F] transition"
          >
            <ArrowLeft size={18} />
          </button>
          <h1 className="text-xl font-bold text-[#1D1D1F] tracking-tight">Leaderboard</h1>
          <button
            type="button"
            onClick={loadLive}
            aria-label="Refresh Leaderboard"
            className="absolute right-0 inline-flex items-center justify-center w-9 h-9 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] text-[#1D1D1F] hover:border-[#1D1D1F] transition"
          >
            <RefreshCw size={16} />
          </button>
        </header>

        {/* Timeframe Segmented Pills: Daily / Weekly / Monthly / All time */}
        <div className="w-full grid grid-cols-4 gap-1 p-1 rounded-full bg-[#E2D6BA] border border-[#CFC2A3]">
          {TIMEFRAMES.map(tf => {
            const active = timeframe === tf.key;
            return (
              <button
                key={tf.key}
                type="button"
                onClick={() => setTimeframe(tf.key)}
                className={`py-2 rounded-full text-xs font-semibold transition ${
                  active ? 'bg-[#1D1D1F] text-[#F6F1E4]' : 'text-[#4F493C] hover:text-[#1D1D1F]'
                }`}
              >
                {tf.label}
              </button>
            );
          })}
        </div>

        {loading ? (
          <div className="text-center py-8 text-xs text-[#4F493C]">Loading live rankings...</div>
        ) : (
          <>
            {/* Top 3 Staff Podium (#2 Left, #1 Center Elevated with Crown, #3 Right) */}
            <section className="grid grid-cols-3 items-end gap-2 pt-2">
              {renderPodiumSlot(p2, 2, false)}
              {renderPodiumSlot(p1, 1, true)}
              {renderPodiumSlot(p3, 3, false)}
            </section>

            {rankings.length > 0 && (
              <p className="text-center text-[11px] text-[#4F493C] -mt-2">
                Tap any staff member to view score breakdown
              </p>
            )}

            {/* Column Labels + Ranked List (#4+) */}
            <section className="flex flex-col gap-2">
              <div className="grid grid-cols-[44px_1fr_auto] items-center px-4 text-xs font-semibold text-[#1D1D1F]">
                <span>Rank</span>
                <span>Staff</span>
                <span>Points</span>
              </div>

              <div className="bg-[#E2D6BA] border border-[#CFC2A3] rounded-2xl p-2.5 flex flex-col gap-2">
                {restRankings.length === 0 ? (
                  <div className="text-center py-3 text-xs font-medium text-[#4F493C]">
                    {rankings.length === 0 ? 'Not set yet' : 'No additional rankings yet'}
                  </div>
                ) : (
                  restRankings.map((item, idx) => {
                    const rank = idx + 4;
                    const isMe = namesMatch(item.staff, staffName);
                    return (
                      <button
                        type="button"
                        key={item.staff}
                        onClick={() => setSelectedDetailStaff(item.staff)}
                        className={`w-full text-left rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 transition ${
                          isMe
                            ? 'bg-[#1D1D1F] text-[#F6F1E4]'
                            : 'bg-[#F6F1E4] border border-[#CFC2A3] text-[#1D1D1F] hover:border-[#1D1D1F]'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-5 font-mono text-xs font-semibold">{rank}</span>
                          <span
                            className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                              isMe
                                ? 'bg-[#F6F1E4] text-[#1D1D1F]'
                                : 'bg-[#E2D6BA] border border-[#CFC2A3] text-[#1D1D1F]'
                            }`}
                          >
                            {item.staff.charAt(0).toUpperCase()}
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold truncate">
                              {item.staff}{isMe ? ' (YOU)' : ''}
                            </div>
                            <div className={`font-mono text-[10px] truncate ${isMe ? 'text-[#CFC2A3]' : 'text-[#4F493C]'}`}>
                              {item.accuracy != null ? `${item.accuracy}%` : '—'} • {item.ptsPerShift}/shift • {item.streak}d
                            </div>
                          </div>
                        </div>
                        <span className="font-mono text-xs font-semibold shrink-0">
                          {item.totalPoints} {Math.abs(item.totalPoints) === 1 ? 'pt' : 'pts'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </section>
          </>
        )}

        {/* All Staff Point Reasons & Deductions (Transparent for everyone) */}
        {(() => {
          const allReasons = rankings
            .flatMap(r => (r.feedback || []).map(f => ({ ...f, staffName: f.staffName || r.staff })))
            .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
          return (
            <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#1D1D1F]">All Staff Reasons &amp; Deductions</h2>
                <span className="px-2.5 py-1 rounded-full bg-[#E2D6BA] border border-[#CFC2A3] font-mono text-[11px] font-semibold text-[#1D1D1F]">
                  {allReasons.length} logs
                </span>
              </div>
              {allReasons.length === 0 ? (
                <p className="text-xs text-[#4F493C]">No point credits or deductions recorded yet in this period.</p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-0.5">
                  {allReasons.slice(0, 30).map((item, idx) => (
                    <div key={item.rawType || idx} className="flex items-start gap-2.5 rounded-xl bg-[#EAE0C8] px-3 py-2.5">
                      <span className={`px-2 py-0.5 rounded-md font-mono text-xs font-bold shrink-0 ${item.delta > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                        {item.delta > 0 ? '+1' : '-1'}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[#1D1D1F]">
                          {item.staffName}: {item.reason}
                        </div>
                        <div className="text-[11px] text-[#4F493C] mt-0.5">By {item.leaderName} • {item.dateKey}</div>
                      </div>
                      {item.source === 'overall_issue' && (isLeaderUnlocked || isSuperAdmin) && (
                        <button
                          type="button"
                          onClick={() => handleExcuseDeduction(item)}
                          className="px-2.5 py-1 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] text-[11px] font-bold text-[#1D1D1F] hover:border-[#1D1D1F] shrink-0 self-center"
                        >
                          Excuse
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {/* Non-Leader View: Your Points & Feedback */}
        {!isLeaderUnlocked && (
          <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#1D1D1F]">Your Points & Feedback</h2>
              <span className="px-2.5 py-1 rounded-full bg-[#E2D6BA] border border-[#CFC2A3] font-mono text-[11px] font-semibold text-[#1D1D1F]">
                {myRank ? `#${myRank.rank} • ${myRank.totalPoints} pts` : 'Not set yet'}
              </span>
            </div>
            {myRank && (
              <div className="rounded-xl bg-[#EAE0C8] px-3 py-2 text-[11px] font-semibold text-[#4F493C]">
                Routine+Overall Good: +{myRank.routinePoints} • Journal: +{myRank.journalPoints} • Leader: +{myRank.leaderPositive}/-{myRank.leaderDeductions}
              </div>
            )}
            {(!myRank || myRank.feedback.length === 0) ? (
              <p className="text-xs text-[#4F493C]">
                {myRank
                  ? 'No leader notes recorded yet for this period.'
                  : 'Not set yet — complete Routine Checkup (verified Good in Overall) or Daily Journal to earn points.'}
              </p>
            ) : (
              <div className="space-y-2">
                {myRank.feedback.slice(0, 15).map((item, idx) => (
                  <div key={item.rawType || idx} className="flex items-start gap-2.5 rounded-xl bg-[#EAE0C8] px-3 py-2.5">
                    <span className={`px-2 py-0.5 rounded-md font-mono text-xs font-bold shrink-0 ${item.delta > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                      {item.delta > 0 ? '+1' : '-1'}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-[#1D1D1F]">{item.reason}</div>
                      <div className="text-[11px] text-[#4F493C] mt-0.5">By {item.leaderName} • {item.dateKey}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Team Leader Scoring Card — ONLY visible to Admin-assigned Team Leader */}
        {isLeaderUnlocked && (
          <form onSubmit={handleSubmitScore} className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#1D1D1F]">Score Staff Work</h2>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#E2D6BA] border border-[#CFC2A3] font-mono text-[11px] font-semibold text-[#1D1D1F]">
                <ShieldCheck size={12} /> Leader: {liveTeamLeader}
              </span>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#4F493C] mb-1">
                Staff Name (Write or Pick)
              </label>
              <input
                type="text"
                value={selectedStaff}
                onChange={(e) => setSelectedStaff(e.target.value)}
                placeholder="Write staff name..."
                className="w-full rounded-xl bg-[#F6F1E4] border border-[#CFC2A3] px-3 py-2.5 text-sm text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
              />
              <div className="grid grid-cols-3 gap-1.5 mt-2">
                {DEFAULT_STAFF.slice(0, 9).map(name => {
                  const active = selectedStaff.trim().toLowerCase() === name.toLowerCase();
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setSelectedStaff(name)}
                      className={`py-2 rounded-lg text-xs font-semibold border transition ${
                        active
                          ? 'bg-[#1D1D1F] text-[#F6F1E4] border-[#1D1D1F]'
                          : 'bg-[#E2D6BA] text-[#1D1D1F] border-[#CFC2A3] hover:border-[#1D1D1F]'
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#4F493C] mb-1">
                Performance
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedDelta(1)}
                  className={`py-2.5 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition ${
                    selectedDelta === 1
                      ? 'bg-emerald-50 border-emerald-600 text-emerald-800'
                      : 'bg-[#E2D6BA] border-[#CFC2A3] text-[#1D1D1F]'
                  }`}
                >
                  <CheckCircle2 size={15} /> Perfect (+1 pt)
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDelta(-1)}
                  className={`py-2.5 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition ${
                    selectedDelta === -1
                      ? 'bg-red-50 border-red-600 text-red-800'
                      : 'bg-[#E2D6BA] border-[#CFC2A3] text-[#1D1D1F]'
                  }`}
                >
                  <MinusCircle size={15} /> Deduct (-1 pt)
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#4F493C] mb-1">
                Reason / Feedback (Required)
              </label>
              <textarea
                rows={2}
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Write what they did perfectly or what needs improvement..."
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
              {submitting ? 'Saving...' : selectedDelta > 0 ? 'Award +1 Point' : 'Deduct 1 Point'}
            </button>

            {filteredScoreRows.length > 0 && (
              <div className="pt-3 border-t border-[#CFC2A3] space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#4F493C]">Recent Leader Scores</div>
                {filteredScoreRows.slice(0, 12).map((item) => (
                  <div key={item.rawType} className="flex items-center gap-2.5 rounded-xl bg-[#EAE0C8] px-3 py-2">
                    <span className={`px-2 py-0.5 rounded-md font-mono text-xs font-bold shrink-0 ${item.delta > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                      {item.delta > 0 ? '+1' : '-1'}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-[#1D1D1F] truncate">{item.staffName}</div>
                      <div className="text-[11px] text-[#4F493C] truncate">{item.note || item.reason} • {item.dateKey}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteScore(item)}
                      className="p-1 text-red-600 hover:bg-red-50 rounded-lg"
                      title="Delete entry"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </form>
        )}
      </section>
    </main>
  );
}
