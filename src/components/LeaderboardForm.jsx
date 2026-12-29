import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, Crown, Award, CheckCircle2, ShieldCheck, Sparkles, X, RefreshCw,
  Plus, AlertTriangle, ClipboardCheck, Settings, Gift, Shuffle, CalendarOff
} from 'lucide-react';
import { supabase } from '../supabaseClient';
import { TEAM_LEADER_SETTING_PREFIX, parseTeamLeaderRow, getLocalDateKey } from '../utils';
import {
  DEFAULT_POINTS_SETTINGS,
  TASK_TYPE_LABELS,
  namesMatch,
  loadPointsSystemData,
  savePointsSettings,
  applyWrongAllGoodPenalty,
  getLeaderMonthlyBonusUsed,
  generateDailyRandomRechecks,
  computeFairLeaderboard,
} from '../utils/pointsSystem';

const DEFAULT_STAFF = [
  'Kabir', 'Laxman', 'Anish', 'Surya', 'Ram', 'Kiran',
  'Dipesh', 'Sandesh', 'Anuj', 'Priyanshu', 'Bishal', 'Kushal', 'Sushan'
];

const TIMEFRAMES = [
  { key: 'monthly', label: 'Monthly' },
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'alltime', label: 'All time' },
];

export default function LeaderboardForm({ staffName, assignedTeamLeader = '', onBack }) {
  const todayKey = getLocalDateKey();

  const [mainTab, setMainTab] = useState('leaderboard'); // leaderboard | my_points | leader_hub
  const [leaderSubTab, setLeaderSubTab] = useState('approvals'); // approvals | tasks | rechecks | bonus | settings
  const [timeframe, setTimeframe] = useState('monthly');

  const [loading, setLoading] = useState(true);
  const [missingTable, setMissingTable] = useState(false);
  const [settings, setSettings] = useState(DEFAULT_POINTS_SETTINGS);
  const [settingsDraft, setSettingsDraft] = useState(DEFAULT_POINTS_SETTINGS);
  const [ledger, setLedger] = useState([]);
  const [workTasks, setWorkTasks] = useState([]);
  const [disputes, setDisputes] = useState([]);
  const [rechecks, setRechecks] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [liveTeamLeader, setLiveTeamLeader] = useState(assignedTeamLeader || '');
  const [selectedDetailStaff, setSelectedDetailStaff] = useState(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Staff claim form (text-based)
  const [claimType, setClaimType] = useState('battery_test');
  const [claimCycleId, setClaimCycleId] = useState('');
  const [claimProof, setClaimProof] = useState('');

  // Staff dispute form
  const [disputeEntryId, setDisputeEntryId] = useState(null);
  const [disputeReason, setDisputeReason] = useState('');

  // Leader approval repair points map
  const [approvalPtsMap, setApprovalPtsMap] = useState({});

  // Leader Other Work task form
  const [taskTitle, setTaskTitle] = useState('');
  const [taskStaff, setTaskStaff] = useState('');
  const [taskEstHours, setTaskEstHours] = useState('1');
  const [taskDesc, setTaskDesc] = useState('');
  const [closeHoursMap, setCloseHoursMap] = useState({});

  // Leader Recheck wrong-all-good note map
  const [recheckNoteMap, setRecheckNoteMap] = useState({});

  // Leader Bonus form
  const [bonusStaff, setBonusStaff] = useState('');
  const [bonusPts, setBonusPts] = useState('2');
  const [bonusReason, setBonusReason] = useState('');

  // Attendance form
  const [attStaff, setAttStaff] = useState('');
  const [attDate, setAttDate] = useState(todayKey);
  const [attStatus, setAttStatus] = useState('approved_leave');
  const [attNote, setAttNote] = useState('');

  const flash = (msg) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(''), 3500);
  };

  useEffect(() => {
    if (assignedTeamLeader) setLiveTeamLeader(assignedTeamLeader);
  }, [assignedTeamLeader]);

  const loadAll = async () => {
    try {
      const [sys, leaderRes] = await Promise.all([
        loadPointsSystemData(),
        supabase.from('schedule_overrides').select('*').eq('date_key', 'GLOBAL').like('type', `${TEAM_LEADER_SETTING_PREFIX}%`).limit(1),
      ]);
      setMissingTable(sys.missingTable);
      setSettings(sys.settings);
      setSettingsDraft(sys.settings);
      setLedger(sys.ledger);
      setWorkTasks(sys.workTasks);
      setDisputes(sys.disputes);
      setRechecks(sys.rechecks);
      setAttendance(sys.attendance);
      const parsedLeader = leaderRes.data?.[0] ? parseTeamLeaderRow(leaderRes.data[0]) : '';
      if (parsedLeader !== null) setLiveTeamLeader(parsedLeader || '');
    } catch (e) {
      console.error('Points load error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    const channel = supabase
      .channel('web-points-system-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'points_ledger' }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'work_tasks' }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'point_disputes' }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leader_rechecks' }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_attendance' }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'points_settings' }, loadAll)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  const isSuperAdmin = useMemo(
    () => ['mahesh', 'sushan'].some(n => namesMatch(staffName, n)),
    [staffName]
  );

  const isLeaderUnlocked = useMemo(
    () => isSuperAdmin || (Boolean(liveTeamLeader.trim()) && namesMatch(staffName, liveTeamLeader)),
    [isSuperAdmin, staffName, liveTeamLeader]
  );

  const rankings = useMemo(
    () => computeFairLeaderboard({ ledgerRows: ledger, attendanceRows: attendance, settings, timeframe, todayKey }),
    [ledger, attendance, settings, timeframe, todayKey]
  );

  const myRank = useMemo(() => {
    const idx = rankings.findIndex(r => namesMatch(r.staff, staffName));
    if (idx < 0) return null;
    return { ...rankings[idx], rank: idx + 1 };
  }, [rankings, staffName]);

  const myHistory = useMemo(
    () => ledger.filter(r => namesMatch(r.staff_name, staffName)),
    [ledger, staffName]
  );

  const myOpenTasks = useMemo(
    () => workTasks.filter(t => t.status === 'open' && namesMatch(t.assigned_staff, staffName)),
    [workTasks, staffName]
  );

  const selectedDetail = useMemo(() => {
    if (!selectedDetailStaff) return null;
    const idx = rankings.findIndex(r => namesMatch(r.staff, selectedDetailStaff));
    if (idx < 0) return null;
    return { ...rankings[idx], rank: idx + 1 };
  }, [rankings, selectedDetailStaff]);

  const leaderUsedThisMonth = useMemo(
    () => getLeaderMonthlyBonusUsed(ledger, staffName || liveTeamLeader, todayKey),
    [ledger, staffName, liveTeamLeader, todayKey]
  );
  const leaderRemainingBudget = Math.max(0, Number(settings.leader_monthly_budget || 50) - leaderUsedThisMonth);

  const pendingClaims = useMemo(() => ledger.filter(r => r.status === 'pending'), [ledger]);
  const openDisputes = useMemo(() => disputes.filter(d => d.status === 'open'), [disputes]);
  const openWorkTasks = useMemo(() => workTasks.filter(t => t.status === 'open'), [workTasks]);
  const todaysRechecks = useMemo(() => rechecks.filter(r => r.recheck_date === todayKey), [rechecks, todayKey]);
  const publicReasons = useMemo(
    () => ledger.filter(r => ['leader_bonus', 'wrong_all_good_penalty', 'wrong_all_good_reversal', 'dispute_reversal'].includes(r.task_type)),
    [ledger]
  );

  // --- Staff Actions ---
  const handleSubmitClaim = async (e) => {
    e.preventDefault();
    if (!claimProof.trim()) { flash('Please enter text proof / details.'); return; }
    if (claimType !== 'other_work' && !claimCycleId.trim()) { flash('Please enter Cycle ID.'); return; }
    setBusy(true);
    try {
      const defaultPts =
        claimType === 'battery_test' ? settings.battery_test_pts :
        claimType === 'gps_install' ? settings.gps_install_pts :
        claimType === 'diagnosis' ? settings.diagnosis_pts :
        settings.repair_min_pts;

      const { error } = await supabase.from('points_ledger').insert([{
        work_date: todayKey,
        staff_name: staffName || 'Staff',
        cycle_id: claimCycleId.trim().replace(/^#/, ''),
        task_type: claimType,
        proof_text: claimProof.trim(),
        points: Number(defaultPts) || 1,
        status: 'pending',
        reason: `${TASK_TYPE_LABELS[claimType] || claimType} — ${claimProof.trim()}`,
        actor_name: staffName || 'Staff',
      }]);
      if (error) throw error;
      setClaimCycleId('');
      setClaimProof('');
      flash('Submitted for Leader approval (Pending).');
      await loadAll();
    } catch (err) {
      flash(err?.message || 'Failed to submit claim.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitDispute = async (entry) => {
    if (!disputeReason.trim()) { flash('Please write why you dispute this deduction.'); return; }
    setBusy(true);
    try {
      const { error } = await supabase.from('point_disputes').insert([{
        ledger_entry_id: entry.id,
        staff_name: staffName || entry.staff_name,
        reason: disputeReason.trim(),
        status: 'open',
      }]);
      if (error) throw error;
      setDisputeEntryId(null);
      setDisputeReason('');
      flash('Dispute submitted to Leader for review.');
      await loadAll();
    } catch (err) {
      flash(err?.message || 'Failed to submit dispute.');
    } finally {
      setBusy(false);
    }
  };

  // --- Leader Actions ---
  const handleApproveClaim = async (entry, approved) => {
    setBusy(true);
    try {
      let pts = Number(entry.points);
      if (approved && entry.task_type === 'repair') {
        const custom = Number(approvalPtsMap[entry.id] ?? entry.points);
        const minP = Number(settings.repair_min_pts || 3);
        const maxP = Number(settings.repair_max_pts || 8);
        if (isNaN(custom) || custom < minP || custom > maxP) {
          flash(`Repair points must be between ${minP} and ${maxP}.`);
          setBusy(false);
          return;
        }
        pts = custom;
      }
      const { error } = await supabase
        .from('points_ledger')
        .update({
          status: approved ? 'approved' : 'reversed',
          points: approved ? pts : 0,
          actor_name: staffName || liveTeamLeader || 'Leader',
        })
        .eq('id', entry.id);
      if (error) throw error;
      flash(approved ? `Approved +${pts} pts for ${entry.staff_name}.` : `Rejected claim for ${entry.staff_name}.`);
      await loadAll();
    } catch (err) {
      flash(err?.message || 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleResolveDispute = async (disp, overturn) => {
    setBusy(true);
    try {
      const orig = ledger.find(r => r.id === disp.ledger_entry_id);
      const { error } = await supabase
        .from('point_disputes')
        .update({
          status: overturn ? 'overturned' : 'upheld',
          resolved_by: staffName || 'Leader',
          resolution_note: overturn ? 'Overturned by leader' : 'Upheld by leader',
        })
        .eq('id', disp.id);
      if (error) throw error;

      // Immutable ledger: add a compensating positive entry if overturned!
      if (overturn && orig && Number(orig.points) < 0) {
        const refund = Math.abs(Number(orig.points));
        await supabase.from('points_ledger').insert([{
          work_date: todayKey,
          staff_name: orig.staff_name,
          cycle_id: orig.cycle_id || '',
          task_type: 'dispute_reversal',
          proof_text: disp.reason,
          points: refund,
          status: 'approved',
          reason: `Dispute overturned (+${refund} pts restored): ${disp.reason}`,
          actor_name: staffName || 'Leader',
          ref_entry_id: orig.id,
        }]);
      }
      flash(overturn ? 'Dispute overturned — points restored via new ledger entry.' : 'Dispute upheld.');
      await loadAll();
    } catch (err) {
      flash(err?.message || 'Failed to resolve dispute.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateWorkTask = async (e) => {
    e.preventDefault();
    if (!taskTitle.trim() || !taskStaff.trim()) { flash('Enter task title and staff name.'); return; }
    setBusy(true);
    try {
      const { error } = await supabase.from('work_tasks').insert([{
        work_date: todayKey,
        title: taskTitle.trim(),
        description: taskDesc.trim(),
        assigned_staff: taskStaff.trim(),
        created_by: staffName || 'Leader',
        estimated_hours: Number(taskEstHours) || 1,
        status: 'open',
      }]);
      if (error) throw error;
      setTaskTitle('');
      setTaskDesc('');
      setTaskEstHours('1');
      flash(`Task assigned to ${taskStaff.trim()}.`);
      await loadAll();
    } catch (err) {
      flash(err?.message || 'Failed to create task.');
    } finally {
      setBusy(false);
    }
  };

  const handleCloseWorkTask = async (task) => {
    const hrs = Number(closeHoursMap[task.id] ?? task.estimated_hours ?? 1);
    if (isNaN(hrs) || hrs <= 0) { flash('Enter valid hours worked.'); return; }
    const pts = Number((hrs * Number(settings.other_work_pts_per_hr || 3)).toFixed(1));
    setBusy(true);
    try {
      const { error } = await supabase
        .from('work_tasks')
        .update({ status: 'closed', actual_hours: hrs, points_awarded: pts })
        .eq('id', task.id);
      if (error) throw error;

      const { error: ledErr } = await supabase.from('points_ledger').insert([{
        work_date: task.work_date || todayKey,
        staff_name: task.assigned_staff,
        cycle_id: '',
        task_type: 'other_work',
        proof_text: `${hrs}h × ${settings.other_work_pts_per_hr} pts/hr`,
        points: pts,
        status: 'approved',
        reason: `Other Work: ${task.title} (${hrs} hrs)`,
        actor_name: staffName || 'Leader',
      }]);
      if (ledErr) throw ledErr;
      flash(`Closed task & awarded +${pts} pts to ${task.assigned_staff}.`);
      await loadAll();
    } catch (err) {
      flash(err?.message || 'Failed to close task.');
    } finally {
      setBusy(false);
    }
  };

  const handlePickRechecks = async () => {
    setBusy(true);
    try {
      const created = await generateDailyRandomRechecks({
        ledgerRows: ledger,
        existingRechecks: rechecks,
        dateKey: todayKey,
        pct: settings.recheck_sample_pct || 5,
      });
      flash(created.length > 0 ? `Picked ${created.length} random cycle(s) for recheck.` : 'No new routine cycles to pick today.');
      await loadAll();
    } catch (err) {
      flash(err?.message || 'Failed to generate rechecks.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecheckOutcome = async (rc, issueFound) => {
    setBusy(true);
    try {
      const note = String(recheckNoteMap[rc.id] || '').trim();
      if (issueFound) {
        if (!note) { flash('Enter written confirmation note describing the issue.'); setBusy(false); return; }
        const orig = ledger.find(r => r.id === rc.original_ledger_id);
        await applyWrongAllGoodPenalty({
          originalEntry: orig || { id: rc.original_ledger_id, staff_name: rc.original_staff, cycle_id: rc.cycle_id, points: settings.routine_pts, created_at: rc.created_at },
          leaderName: staffName || 'Leader',
          note,
          settings,
        });
      }
      const { error } = await supabase
        .from('leader_rechecks')
        .update({ status: issueFound ? 'issue_found' : 'passed', checked_by: staffName || 'Leader', notes: note })
        .eq('id', rc.id);
      if (error) throw error;
      flash(issueFound ? `Confirmed Wrong "All Good" on #${rc.cycle_id} (-1 & -2 applied).` : `Cycle #${rc.cycle_id} passed recheck.`);
      await loadAll();
    } catch (err) {
      flash(err?.message || 'Recheck action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAwardBonus = async (e) => {
    e.preventDefault();
    const target = bonusStaff.trim();
    const pts = Number(bonusPts);
    const reasonText = bonusReason.trim();
    if (!target) { flash('Select or enter staff name.'); return; }
    if (namesMatch(target, staffName)) { flash('Leaders cannot award bonus points to themselves.'); return; }
    if (isNaN(pts) || pts <= 0) { flash('Enter valid positive bonus points.'); return; }
    if (pts > leaderRemainingBudget) { flash(`Exceeds monthly budget (${leaderRemainingBudget} pts remaining).`); return; }
    if (!reasonText) { flash('A public written reason is required.'); return; }

    setBusy(true);
    try {
      const { error } = await supabase.from('points_ledger').insert([{
        work_date: todayKey,
        staff_name: target,
        cycle_id: '',
        task_type: 'leader_bonus',
        proof_text: reasonText,
        points: pts,
        status: 'approved',
        reason: reasonText,
        actor_name: staffName || liveTeamLeader || 'Leader',
      }]);
      if (error) throw error;
      setBonusReason('');
      flash(`Awarded +${pts} bonus pts to ${target}.`);
      await loadAll();
    } catch (err) {
      flash(err?.message || 'Failed to award bonus.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkAttendance = async (e) => {
    e.preventDefault();
    if (!attStaff.trim()) { flash('Enter staff name.'); return; }
    setBusy(true);
    try {
      const { error } = await supabase.from('staff_attendance').insert([{
        work_date: attDate || todayKey,
        staff_name: attStaff.trim(),
        status: attStatus,
        note: attNote.trim(),
        marked_by: staffName || 'Leader',
      }]);
      if (error) throw error;
      setAttNote('');
      flash(`Marked ${attStaff.trim()} as ${attStatus.replace('_', ' ')} on ${attDate}.`);
      await loadAll();
    } catch (err) {
      flash(err?.message || 'Failed to save attendance.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const saved = await savePointsSettings(settingsDraft);
      setSettings(saved);
      flash('Points & rules settings updated.');
    } catch (err) {
      flash(err?.message || 'Failed to save settings.');
    } finally {
      setBusy(false);
    }
  };

  const [p1, p2, p3] = [rankings[0] || null, rankings[1] || null, rankings[2] || null];
  const restRankings = rankings.slice(3);

  const renderPodiumSlot = (entry, rankNum, isFirst = false) => {
    const isMe = entry && namesMatch(entry.staff, staffName);
    const initial = entry?.staff ? entry.staff.trim().charAt(0).toUpperCase() : '—';
    return (
      <button
        type="button"
        disabled={!entry}
        onClick={() => entry && setSelectedDetailStaff(entry.staff)}
        className={`flex flex-col items-center text-center gap-1 ${isFirst ? 'pb-4' : 'pb-1'} ${entry ? 'cursor-pointer' : 'cursor-default'}`}
      >
        <div className="relative flex flex-col items-center">
          {isFirst && <Crown size={20} className="text-amber-500 fill-amber-400 -mb-1" />}
          <div className={`${isFirst ? 'w-16 h-16 text-xl border-[#1D1D1F]' : 'w-14 h-14 text-lg border-[#CFC2A3]'} rounded-full bg-[#F6F1E4] border-2 flex items-center justify-center font-bold text-[#1D1D1F]`}>
            {initial}
          </div>
          <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-5 h-5 rounded-full bg-[#1D1D1F] text-[#F6F1E4] font-mono text-[11px] font-semibold flex items-center justify-center">
            {rankNum}
          </span>
        </div>
        <span className="font-bold text-xs text-[#1D1D1F] truncate max-w-full pt-1.5">
          {entry ? `${entry.staff}${isMe ? ' (YOU)' : ''}` : '—'}
        </span>
        {entry && (
          <>
            <span className="font-mono text-xs font-bold text-[#1D1D1F]">{entry.score} /day</span>
            <span className="font-mono text-[10px] text-[#4F493C]">
              {entry.totalPoints} pts • {entry.daysWorked}d {entry.rewardQualified ? '✓' : ''}
            </span>
          </>
        )}
      </button>
    );
  };

  return (
    <main className="min-h-[100dvh] bg-transparent px-4 py-6 sm:px-6 flex justify-center">
      {/* Staff Breakdown Modal */}
      {selectedDetail && (
        <div className="fixed inset-0 z-50 bg-[#1D1D1F]/55 flex items-center justify-center p-4" onClick={() => setSelectedDetailStaff(null)}>
          <div className="w-full max-w-md max-h-[85vh] overflow-y-auto rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-5 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-lg font-bold text-[#1D1D1F]">{selectedDetail.staff}</h2>
                <p className="text-xs text-[#4F493C]">
                  Rank #{selectedDetail.rank} • {selectedDetail.rewardQualified ? 'Reward Qualified ✓' : `${selectedDetail.daysWorked}/${selectedDetail.minDaysForReward} days for reward`}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedDetailStaff(null)} className="w-8 h-8 rounded-full bg-[#E2D6BA] flex items-center justify-center">
                <X size={16} />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] py-2.5 text-center">
                <div className="font-mono text-base font-bold text-[#1D1D1F]">{selectedDetail.score}</div>
                <div className="text-[10px] font-semibold text-[#4F493C]">Score/Day</div>
              </div>
              <div className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] py-2.5 text-center">
                <div className="font-mono text-base font-bold text-[#1D1D1F]">{selectedDetail.totalPoints}</div>
                <div className="text-[10px] font-semibold text-[#4F493C]">Total Pts</div>
              </div>
              <div className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] py-2.5 text-center">
                <div className="font-mono text-base font-bold text-[#1D1D1F]">{selectedDetail.daysWorked}d</div>
                <div className="text-[10px] font-semibold text-[#4F493C]">Days Worked</div>
              </div>
            </div>
            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#4F493C]">Ledger Entries</div>
              {selectedDetail.entries.slice(0, 25).map(e => (
                <div key={e.id} className="rounded-xl bg-[#EAE0C8] px-3 py-2 flex items-start gap-2.5">
                  <span className={`px-2 py-0.5 rounded-md font-mono text-xs font-bold shrink-0 ${Number(e.points) >= 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                    {Number(e.points) >= 0 ? `+${e.points}` : e.points}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-[#1D1D1F]">{e.reason || TASK_TYPE_LABELS[e.task_type]}</div>
                    <div className="text-[10px] text-[#4F493C]">{e.work_date} • {e.status.toUpperCase()} • By {e.actor_name || 'System'}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <section className="w-full max-w-md flex flex-col gap-4">
        <header className="relative flex items-center justify-center min-h-[40px]">
          <button type="button" onClick={onBack} className="absolute left-0 w-9 h-9 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] flex items-center justify-center text-[#1D1D1F]">
            <ArrowLeft size={18} />
          </button>
          <h1 className="text-lg font-bold text-[#1D1D1F]">Staff Points</h1>
          <button type="button" onClick={loadAll} className="absolute right-0 w-9 h-9 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] flex items-center justify-center text-[#1D1D1F]">
            <RefreshCw size={15} />
          </button>
        </header>

        {/* Main Navigation Tabs */}
        <div className={`grid ${isLeaderUnlocked ? 'grid-cols-3' : 'grid-cols-2'} gap-1 p-1 rounded-full bg-[#E2D6BA] border border-[#CFC2A3]`}>
          <button type="button" onClick={() => setMainTab('leaderboard')} className={`py-2 rounded-full text-xs font-bold transition ${mainTab === 'leaderboard' ? 'bg-[#1D1D1F] text-[#F6F1E4]' : 'text-[#4F493C]'}`}>
            Leaderboard
          </button>
          <button type="button" onClick={() => setMainTab('my_points')} className={`py-2 rounded-full text-xs font-bold transition ${mainTab === 'my_points' ? 'bg-[#1D1D1F] text-[#F6F1E4]' : 'text-[#4F493C]'}`}>
            My Points
          </button>
          {isLeaderUnlocked && (
            <button type="button" onClick={() => setMainTab('leader_hub')} className={`py-2 rounded-full text-xs font-bold transition ${mainTab === 'leader_hub' ? 'bg-[#1D1D1F] text-[#F6F1E4]' : 'text-[#4F493C]'}`}>
              Leader Hub {(pendingClaims.length + openDisputes.length) > 0 ? `(${pendingClaims.length + openDisputes.length})` : ''}
            </button>
          )}
        </div>

        {missingTable && (
          <div className="rounded-xl bg-amber-50 border border-amber-300 p-3 text-xs text-amber-900">
            <strong>Setup required:</strong> Run <code className="font-mono">supabase_points_system.sql</code> in Supabase SQL Editor to enable the new immutable points ledger.
          </div>
        )}

        {statusMsg && (
          <div className="rounded-xl bg-[#1D1D1F] text-[#F6F1E4] px-3.5 py-2.5 text-xs font-semibold flex items-center gap-2">
            <Sparkles size={14} /> {statusMsg}
          </div>
        )}

        {/* TAB 1: LEADERBOARD */}
        {mainTab === 'leaderboard' && (
          <>
            <div className="grid grid-cols-4 gap-1 p-1 rounded-full bg-[#E2D6BA] border border-[#CFC2A3]">
              {TIMEFRAMES.map(tf => (
                <button key={tf.key} type="button" onClick={() => setTimeframe(tf.key)} className={`py-1.5 rounded-full text-xs font-semibold ${timeframe === tf.key ? 'bg-[#1D1D1F] text-[#F6F1E4]' : 'text-[#4F493C]'}`}>
                  {tf.label}
                </button>
              ))}
            </div>

            {loading ? (
              <div className="text-center py-8 text-xs text-[#4F493C]">Loading fair rankings...</div>
            ) : (
              <>
                <section className="grid grid-cols-3 items-end gap-2 pt-2">
                  {renderPodiumSlot(p2, 2, false)}
                  {renderPodiumSlot(p1, 1, true)}
                  {renderPodiumSlot(p3, 3, false)}
                </section>

                <div className="rounded-2xl bg-[#E2D6BA] border border-[#CFC2A3] p-2.5 space-y-2">
                  <div className="grid grid-cols-[32px_1fr_68px_56px_42px] px-2 text-[10px] font-bold uppercase text-[#4F493C]">
                    <span>#</span><span>Staff</span><span className="text-right">Score</span><span className="text-right">Pts</span><span className="text-right">Days</span>
                  </div>
                  {rankings.length === 0 ? (
                    <div className="text-center py-4 text-xs text-[#4F493C]">No approved points yet in this period.</div>
                  ) : (
                    rankings.map((item, idx) => {
                      const isMe = namesMatch(item.staff, staffName);
                      return (
                        <button
                          key={item.staff}
                          type="button"
                          onClick={() => setSelectedDetailStaff(item.staff)}
                          className={`w-full grid grid-cols-[32px_1fr_68px_56px_42px] items-center px-2.5 py-2.5 rounded-xl text-left transition ${isMe ? 'bg-[#1D1D1F] text-[#F6F1E4]' : 'bg-[#F6F1E4] border border-[#CFC2A3] text-[#1D1D1F]'}`}
                        >
                          <span className="font-mono text-xs font-bold">{idx + 1}</span>
                          <span className="text-xs font-bold truncate pr-1">
                            {item.staff}{isMe ? ' (YOU)' : ''} {item.rewardQualified ? '🏅' : ''}
                          </span>
                          <span className="font-mono text-xs font-bold text-right">{item.score}/d</span>
                          <span className="font-mono text-xs text-right">{item.totalPoints}</span>
                          <span className="font-mono text-xs text-right">{item.daysWorked}d</span>
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Public Bonus & Penalty Reasons */}
                <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-[#1D1D1F]">Public Bonuses &amp; Penalties</h2>
                    <span className="text-[11px] font-mono text-[#4F493C]">{publicReasons.length} logs</span>
                  </div>
                  {publicReasons.length === 0 ? (
                    <p className="text-xs text-[#4F493C]">No bonuses or penalties recorded yet.</p>
                  ) : (
                    publicReasons.slice(0, 20).map(r => (
                      <div key={r.id} className="rounded-xl bg-[#EAE0C8] px-3 py-2 flex items-start gap-2.5">
                        <span className={`px-2 py-0.5 rounded-md font-mono text-xs font-bold shrink-0 ${Number(r.points) >= 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                          {Number(r.points) >= 0 ? `+${r.points}` : r.points}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-[#1D1D1F]">{r.staff_name}: {r.reason}</div>
                          <div className="text-[10px] text-[#4F493C]">By {r.actor_name} • {r.work_date}</div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </>
        )}

        {/* TAB 2: MY POINTS, CLAIMS, ASSIGNED TASKS & DISPUTES */}
        {mainTab === 'my_points' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-[#1D1D1F]">{staffName || 'Staff'}</h2>
                  <p className="text-[11px] text-[#4F493C]">Score = Total Points ÷ Days Worked</p>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${myRank?.rewardQualified ? 'bg-emerald-100 text-emerald-800' : 'bg-[#E2D6BA] text-[#4F493C]'}`}>
                  {myRank?.rewardQualified ? 'Reward Qualified ✓' : `${myRank?.daysWorked || 0}/${settings.min_days_for_reward} days`}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] py-2.5 text-center">
                  <div className="font-mono text-lg font-bold text-[#1D1D1F]">{myRank?.score ?? 0}</div>
                  <div className="text-[10px] font-semibold text-[#4F493C]">Score / Day</div>
                </div>
                <div className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] py-2.5 text-center">
                  <div className="font-mono text-lg font-bold text-[#1D1D1F]">{myRank?.totalPoints ?? 0}</div>
                  <div className="text-[10px] font-semibold text-[#4F493C]">Total Pts</div>
                </div>
                <div className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] py-2.5 text-center">
                  <div className="font-mono text-lg font-bold text-[#1D1D1F]">{myRank?.daysWorked ?? 0}d</div>
                  <div className="text-[10px] font-semibold text-[#4F493C]">Days Worked</div>
                </div>
              </div>
            </div>

            {myOpenTasks.length > 0 && (
              <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-2">
                <h3 className="text-sm font-bold text-[#1D1D1F]">My Assigned Work Tasks ({myOpenTasks.length})</h3>
                {myOpenTasks.map(t => (
                  <div key={t.id} className="rounded-xl bg-[#EAE0C8] p-3">
                    <div className="text-xs font-bold text-[#1D1D1F]">{t.title}</div>
                    {t.description && <div className="text-xs text-[#4F493C] mt-0.5">{t.description}</div>}
                    <div className="text-[10px] text-[#4F493C] mt-1">Est. {t.estimated_hours}h (~{Number(t.estimated_hours) * Number(settings.other_work_pts_per_hr)} pts) • Assigned by {t.created_by}</div>
                  </div>
                ))}
              </div>
            )}

            {/* Text-Based Points Claim Form */}
            <form onSubmit={handleSubmitClaim} className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3">
              <h3 className="text-sm font-bold text-[#1D1D1F]">Claim Work Points (Leader Approval)</h3>
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  { key: 'battery_test', label: `Battery Test (+${settings.battery_test_pts})` },
                  { key: 'gps_install', label: `GPS Install (+${settings.gps_install_pts})` },
                  { key: 'repair', label: `Repair (+${settings.repair_min_pts}–${settings.repair_max_pts})` },
                  { key: 'diagnosis', label: `Diagnosis (+${settings.diagnosis_pts})` },
                ].map(opt => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setClaimType(opt.key)}
                    className={`py-2 px-2 rounded-xl text-xs font-bold border ${claimType === opt.key ? 'bg-[#1D1D1F] text-[#F6F1E4] border-[#1D1D1F]' : 'bg-[#EAE0C8] text-[#1D1D1F] border-[#CFC2A3]'}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={claimCycleId}
                onChange={e => setClaimCycleId(e.target.value)}
                placeholder="Cycle ID (e.g. 102)"
                className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2 text-sm text-[#1D1D1F] outline-none"
              />
              <textarea
                rows={2}
                value={claimProof}
                onChange={e => setClaimProof(e.target.value)}
                placeholder="Text proof: battery reading / live GPS signal confirmation / repair details..."
                className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2 text-sm text-[#1D1D1F] outline-none"
              />
              <button type="submit" disabled={busy} className="w-full py-2.5 rounded-xl bg-[#1D1D1F] text-[#F6F1E4] text-xs font-bold disabled:opacity-50">
                Submit Claim
              </button>
            </form>

            {/* My Immutable Points History + Dispute */}
            <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-[#1D1D1F]">My Points History ({myHistory.length})</h3>
              {myHistory.length === 0 ? (
                <p className="text-xs text-[#4F493C]">No point entries yet.</p>
              ) : (
                myHistory.slice(0, 30).map(e => {
                  const isNeg = Number(e.points) < 0;
                  const existingDispute = disputes.find(d => d.ledger_entry_id === e.id);
                  return (
                    <div key={e.id} className="rounded-xl bg-[#EAE0C8] p-3 space-y-2">
                      <div className="flex items-start gap-2.5">
                        <span className={`px-2 py-0.5 rounded-md font-mono text-xs font-bold shrink-0 ${Number(e.points) >= 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                          {Number(e.points) >= 0 ? `+${e.points}` : e.points}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-[#1D1D1F]">{e.reason || TASK_TYPE_LABELS[e.task_type]}</div>
                          <div className="text-[10px] text-[#4F493C]">{e.work_date} • {e.status.toUpperCase()} • {e.actor_name || 'System'}</div>
                        </div>
                        {isNeg && !existingDispute && (
                          <button type="button" onClick={() => setDisputeEntryId(disputeEntryId === e.id ? null : e.id)} className="px-2.5 py-1 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] text-[10px] font-bold text-[#1D1D1F]">
                            Dispute
                          </button>
                        )}
                        {existingDispute && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                            Dispute: {existingDispute.status}
                          </span>
                        )}
                      </div>
                      {disputeEntryId === e.id && (
                        <div className="flex gap-1.5 pt-1">
                          <input
                            type="text"
                            value={disputeReason}
                            onChange={ev => setDisputeReason(ev.target.value)}
                            placeholder="Write reason for dispute..."
                            className="flex-1 rounded-lg bg-[#F6F1E4] border border-[#CFC2A3] px-2.5 py-1.5 text-xs outline-none"
                          />
                          <button type="button" onClick={() => handleSubmitDispute(e)} disabled={busy} className="px-3 py-1.5 rounded-lg bg-[#1D1D1F] text-[#F6F1E4] text-xs font-bold">
                            Send
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 3: LEADER HUB */}
        {mainTab === 'leader_hub' && isLeaderUnlocked && (
          <div className="space-y-4">
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {[
                { id: 'approvals', label: `Approvals (${pendingClaims.length + openDisputes.length})` },
                { id: 'tasks', label: `Tasks (${openWorkTasks.length})` },
                { id: 'rechecks', label: `5% Recheck (${todaysRechecks.filter(r => r.status === 'pending').length})` },
                { id: 'bonus', label: `Bonus (${leaderRemainingBudget} left)` },
                { id: 'settings', label: 'Settings' },
              ].map(t => (
                <button key={t.id} type="button" onClick={() => setLeaderSubTab(t.id)} className={`whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-bold border ${leaderSubTab === t.id ? 'bg-[#1D1D1F] text-[#F6F1E4] border-[#1D1D1F]' : 'bg-[#F6F1E4] text-[#4F493C] border-[#CFC2A3]'}`}>
                  {t.label}
                </button>
              ))}
            </div>

            {/* SUB-TAB: APPROVALS & DISPUTES */}
            {leaderSubTab === 'approvals' && (
              <div className="space-y-3">
                <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-2.5">
                  <h3 className="text-sm font-bold text-[#1D1D1F]">Pending Work Claims ({pendingClaims.length})</h3>
                  {pendingClaims.length === 0 ? (
                    <p className="text-xs text-[#4F493C]">No pending work claims.</p>
                  ) : pendingClaims.map(c => (
                    <div key={c.id} className="rounded-xl bg-[#EAE0C8] p-3 space-y-2">
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <div className="text-xs font-bold text-[#1D1D1F]">{c.staff_name} • {TASK_TYPE_LABELS[c.task_type] || c.task_type} {c.cycle_id ? `#${c.cycle_id}` : ''}</div>
                          <div className="text-xs text-[#4F493C] mt-0.5">{c.proof_text || c.reason}</div>
                        </div>
                        <span className="font-mono text-xs font-bold text-[#1D1D1F]">+{c.points}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {c.task_type === 'repair' && (
                          <input
                            type="number"
                            min={settings.repair_min_pts}
                            max={settings.repair_max_pts}
                            value={approvalPtsMap[c.id] ?? c.points}
                            onChange={e => setApprovalPtsMap(p => ({ ...p, [c.id]: e.target.value }))}
                            className="w-16 rounded-lg bg-[#F6F1E4] border border-[#CFC2A3] px-2 py-1 text-xs font-mono font-bold text-center"
                            title={`Repair pts (${settings.repair_min_pts}-${settings.repair_max_pts})`}
                          />
                        )}
                        <button type="button" disabled={busy} onClick={() => handleApproveClaim(c, true)} className="flex-1 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold">
                          Approve
                        </button>
                        <button type="button" disabled={busy} onClick={() => handleApproveClaim(c, false)} className="flex-1 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold">
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-2.5">
                  <h3 className="text-sm font-bold text-[#1D1D1F]">Open Staff Disputes ({openDisputes.length})</h3>
                  {openDisputes.length === 0 ? (
                    <p className="text-xs text-[#4F493C]">No open disputes.</p>
                  ) : openDisputes.map(d => (
                    <div key={d.id} className="rounded-xl bg-[#EAE0C8] p-3 space-y-2">
                      <div className="text-xs font-bold text-[#1D1D1F]">{d.staff_name}</div>
                      <div className="text-xs text-[#4F493C]">{d.reason}</div>
                      <div className="flex gap-2">
                        <button type="button" disabled={busy} onClick={() => handleResolveDispute(d, true)} className="flex-1 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold">
                          Overturn (Restore Pts)
                        </button>
                        <button type="button" disabled={busy} onClick={() => handleResolveDispute(d, false)} className="flex-1 py-1.5 rounded-lg bg-[#1D1D1F] text-[#F6F1E4] text-xs font-bold">
                          Uphold
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* SUB-TAB: OTHER ASSIGNED WORK TASKS */}
            {leaderSubTab === 'tasks' && (
              <div className="space-y-3">
                <form onSubmit={handleCreateWorkTask} className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-2.5">
                  <h3 className="text-sm font-bold text-[#1D1D1F]">Assign Other Work (~{settings.other_work_pts_per_hr} pts/hr)</h3>
                  <input type="text" value={taskTitle} onChange={e => setTaskTitle(e.target.value)} placeholder="Task title (e.g. Station cleaning, Dock wiring)" className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2 text-sm outline-none" />
                  <div className="grid grid-cols-2 gap-2">
                    <input type="text" value={taskStaff} onChange={e => setTaskStaff(e.target.value)} placeholder="Staff name" list="leader-staff-list" className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2 text-sm outline-none" />
                    <input type="number" step="0.5" min="0.5" value={taskEstHours} onChange={e => setTaskEstHours(e.target.value)} placeholder="Est. hours" className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2 text-sm outline-none" />
                  </div>
                  <datalist id="leader-staff-list">
                    {DEFAULT_STAFF.map(s => <option key={s} value={s} />)}
                  </datalist>
                  <textarea rows={2} value={taskDesc} onChange={e => setTaskDesc(e.target.value)} placeholder="Details (optional)" className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2 text-sm outline-none" />
                  <button type="submit" disabled={busy} className="w-full py-2.5 rounded-xl bg-[#1D1D1F] text-[#F6F1E4] text-xs font-bold">Create Task</button>
                </form>

                <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-2.5">
                  <h3 className="text-sm font-bold text-[#1D1D1F]">Open Tasks ({openWorkTasks.length})</h3>
                  {openWorkTasks.length === 0 ? (
                    <p className="text-xs text-[#4F493C]">No open assigned tasks.</p>
                  ) : openWorkTasks.map(t => (
                    <div key={t.id} className="rounded-xl bg-[#EAE0C8] p-3 space-y-2">
                      <div className="text-xs font-bold text-[#1D1D1F]">{t.title} — {t.assigned_staff}</div>
                      {t.description && <div className="text-xs text-[#4F493C]">{t.description}</div>}
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          step="0.5"
                          min="0.5"
                          value={closeHoursMap[t.id] ?? t.estimated_hours}
                          onChange={e => setCloseHoursMap(p => ({ ...p, [t.id]: e.target.value }))}
                          className="w-20 rounded-lg bg-[#F6F1E4] border border-[#CFC2A3] px-2 py-1.5 text-xs font-mono"
                          placeholder="Hrs"
                        />
                        <button type="button" disabled={busy} onClick={() => handleCloseWorkTask(t)} className="flex-1 py-1.5 rounded-lg bg-[#1D1D1F] text-[#F6F1E4] text-xs font-bold">
                          Close &amp; Award Pts
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* SUB-TAB: 5% RANDOM RECHECKS & WRONG ALL GOOD */}
            {leaderSubTab === 'rechecks' && (
              <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#1D1D1F]">Daily {settings.recheck_sample_pct}% Random Recheck</h3>
                    <p className="text-[11px] text-[#4F493C]">Wrong "All Good" within 24h removes +1 and deducts -{settings.wrong_all_good_penalty}.</p>
                  </div>
                  <button type="button" disabled={busy} onClick={handlePickRechecks} className="px-3 py-1.5 rounded-full bg-[#1D1D1F] text-[#F6F1E4] text-xs font-bold shrink-0">
                    Pick {settings.recheck_sample_pct}%
                  </button>
                </div>
                {todaysRechecks.length === 0 ? (
                  <p className="text-xs text-[#4F493C]">Tap "Pick {settings.recheck_sample_pct}%" to sample today's checked cycles.</p>
                ) : todaysRechecks.map(rc => (
                  <div key={rc.id} className="rounded-xl bg-[#EAE0C8] p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#1D1D1F]">Cycle #{rc.cycle_id} • {rc.original_staff}</span>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-[#F6F1E4] text-[#4F493C]">{rc.status}</span>
                    </div>
                    {rc.status === 'pending' && (
                      <>
                        <input
                          type="text"
                          value={recheckNoteMap[rc.id] || ''}
                          onChange={e => setRecheckNoteMap(p => ({ ...p, [rc.id]: e.target.value }))}
                          placeholder="If issue existed at checkup, describe it here..."
                          className="w-full rounded-lg bg-[#F6F1E4] border border-[#CFC2A3] px-2.5 py-1.5 text-xs outline-none"
                        />
                        <div className="flex gap-2">
                          <button type="button" disabled={busy} onClick={() => handleRecheckOutcome(rc, false)} className="flex-1 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold">
                            Passed ✓
                          </button>
                          <button type="button" disabled={busy} onClick={() => handleRecheckOutcome(rc, true)} className="flex-1 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold">
                            Wrong "All Good" (-{Number(settings.routine_pts) + Number(settings.wrong_all_good_penalty)})
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* SUB-TAB: LEADER BONUS (50 PTS/MONTH BUDGET) */}
            {leaderSubTab === 'bonus' && (
              <form onSubmit={handleAwardBonus} className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[#1D1D1F]">Leader Bonus Points</h3>
                  <span className="px-2.5 py-1 rounded-full bg-[#E2D6BA] font-mono text-xs font-bold text-[#1D1D1F]">
                    {leaderRemainingBudget} / {settings.leader_monthly_budget} left
                  </span>
                </div>
                <p className="text-[11px] text-[#4F493C]">Reason is public to the whole team. Leaders cannot award points to themselves.</p>
                <div className="grid grid-cols-3 gap-2">
                  <input type="text" value={bonusStaff} onChange={e => setBonusStaff(e.target.value)} placeholder="Staff name" list="leader-staff-list" className="col-span-2 rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2 text-sm outline-none" />
                  <input type="number" min="1" max={leaderRemainingBudget || 50} value={bonusPts} onChange={e => setBonusPts(e.target.value)} placeholder="Pts" className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2 text-sm font-mono outline-none" />
                </div>
                <textarea rows={2} value={bonusReason} onChange={e => setBonusReason(e.target.value)} placeholder="Public reason (required)..." className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2 text-sm outline-none" />
                <button type="submit" disabled={busy || leaderRemainingBudget <= 0} className="w-full py-2.5 rounded-xl bg-[#1D1D1F] text-[#F6F1E4] text-xs font-bold disabled:opacity-50">
                  Award Bonus Points
                </button>
              </form>
            )}

            {/* SUB-TAB: EDITABLE SETTINGS & ATTENDANCE */}
            {leaderSubTab === 'settings' && (
              <div className="space-y-3">
                <form onSubmit={handleSaveSettings} className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-2.5">
                  <h3 className="text-sm font-bold text-[#1D1D1F]">Points &amp; Rules Settings</h3>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      ['routine_pts', 'Routine Checkup'],
                      ['battery_test_pts', 'Battery Test'],
                      ['gps_install_pts', 'GPS Install'],
                      ['diagnosis_pts', 'Diagnosis (Unfixable)'],
                      ['repair_min_pts', 'Repair Min'],
                      ['repair_max_pts', 'Repair Max'],
                      ['other_work_pts_per_hr', 'Other Work / Hr'],
                      ['wrong_all_good_penalty', 'Wrong All-Good Extra'],
                      ['leader_monthly_budget', 'Leader Budget / Mo'],
                      ['min_days_for_reward', 'Min Days / Mo'],
                      ['recheck_sample_pct', 'Recheck Sample %'],
                    ].map(([k, lbl]) => (
                      <div key={k}>
                        <label className="block text-[10px] font-bold uppercase text-[#4F493C] mb-0.5">{lbl}</label>
                        <input
                          type="number"
                          value={settingsDraft[k] ?? ''}
                          onChange={e => setSettingsDraft(p => ({ ...p, [k]: e.target.value }))}
                          className="w-full rounded-lg bg-[#EAE0C8] border border-[#CFC2A3] px-2.5 py-1.5 text-xs font-mono font-bold outline-none"
                        />
                      </div>
                    ))}
                  </div>
                  <button type="submit" disabled={busy} className="w-full py-2.5 rounded-xl bg-[#1D1D1F] text-[#F6F1E4] text-xs font-bold">
                    Save Settings
                  </button>
                </form>

                <form onSubmit={handleMarkAttendance} className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-2.5">
                  <h3 className="text-sm font-bold text-[#1D1D1F]">Attendance (Exclude Absent / Leave)</h3>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="text" value={attStaff} onChange={e => setAttStaff(e.target.value)} placeholder="Staff name" list="leader-staff-list" className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2 text-xs outline-none" />
                    <input type="date" value={attDate} onChange={e => setAttDate(e.target.value)} className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-2.5 py-2 text-xs font-mono outline-none" />
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      ['approved_leave', 'Approved Leave'],
                      ['absent', 'Absent'],
                      ['worked', 'Worked'],
                    ].map(([st, lbl]) => (
                      <button key={st} type="button" onClick={() => setAttStatus(st)} className={`py-2 rounded-lg text-[11px] font-bold border ${attStatus === st ? 'bg-[#1D1D1F] text-[#F6F1E4] border-[#1D1D1F]' : 'bg-[#EAE0C8] text-[#1D1D1F] border-[#CFC2A3]'}`}>
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <input type="text" value={attNote} onChange={e => setAttNote(e.target.value)} placeholder="Note (optional)" className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2 text-xs outline-none" />
                  <button type="submit" disabled={busy} className="w-full py-2 rounded-xl bg-[#1D1D1F] text-[#F6F1E4] text-xs font-bold">
                    Save Attendance
                  </button>
                </form>
              </div>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
