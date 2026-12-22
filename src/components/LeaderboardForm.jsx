import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, Crown, Award, CheckCircle2, MinusCircle, ShieldCheck, Trash2, Sparkles
} from 'lucide-react';
import { supabase } from '../supabaseClient';
import {
  TEAM_LEADER_SETTING_PREFIX,
  LEADER_SCORE_PREFIX,
  buildLeaderScoreType,
  parseLeaderScoreRow,
  parseTeamLeaderRow,
  computeLeaderboard,
  getLocalDateKey,
} from '../utils';

const DEFAULT_STAFF = [
  'Kabir', 'Laxman', 'Anish', 'Surya', 'Ram', 'Kiran',
  'Dipesh', 'Sandesh', 'Anuj', 'Priyanshu', 'Bishal', 'Kushal', 'Sushan'
];

const TIMEFRAMES = [
  { key: 'daily', label: 'Daily' },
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
  const monthPrefix = todayKey.slice(0, 7);

  const [timeframe, setTimeframe] = useState('daily');
  const [scoreRows, setScoreRows] = useState([]);
  const [liveTeamLeader, setLiveTeamLeader] = useState(assignedTeamLeader || '');
  const [loading, setLoading] = useState(true);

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
      const [scoresRes, leaderRes] = await Promise.all([
        supabase
          .from('schedule_overrides')
          .select('*')
          .like('type', `${LEADER_SCORE_PREFIX}%`)
          .order('id', { ascending: false })
          .limit(500),
        supabase
          .from('schedule_overrides')
          .select('*')
          .eq('date_key', 'GLOBAL')
          .like('type', `${TEAM_LEADER_SETTING_PREFIX}%`)
          .limit(1),
      ]);

      const parsedScores = (scoresRes.data || []).map(parseLeaderScoreRow).filter(Boolean);
      setScoreRows(parsedScores);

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
    const poll = setInterval(loadLive, 10000);
    const channel = supabase
      .channel('web-leaderboard-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'schedule_overrides' }, loadLive)
      .subscribe();
    return () => {
      clearInterval(poll);
      supabase.removeChannel(channel);
    };
  }, []);

  const isLeaderUnlocked = useMemo(() => {
    if (!liveTeamLeader || !staffName) return false;
    return namesMatch(staffName, liveTeamLeader);
  }, [liveTeamLeader, staffName]);

  const filteredScoreRows = useMemo(() => {
    if (timeframe === 'daily') return scoreRows.filter(r => r.dateKey === todayKey);
    if (timeframe === 'monthly') return scoreRows.filter(r => (r.dateKey || '').startsWith(monthPrefix));
    return scoreRows;
  }, [scoreRows, timeframe, todayKey, monthPrefix]);

  // Strictly real-time rankings (empty slots show "Not set yet")
  const rankings = useMemo(
    () => computeLeaderboard(filteredScoreRows, [], todayKey),
    [filteredScoreRows, todayKey]
  );

  const myActivity = useMemo(
    () => filteredScoreRows.filter(r => namesMatch(r.staffName, staffName)),
    [filteredScoreRows, staffName]
  );

  const myRank = useMemo(() => {
    const idx = (rankings || []).findIndex(r => namesMatch(r.staff, staffName));
    return idx >= 0 ? { rank: idx + 1, ...rankings[idx] } : null;
  }, [rankings, staffName]);

  const [p1, p2, p3, ...restRankings] = rankings;

  const handleSubmitScore = async (e) => {
    e.preventDefault();
    const target = selectedStaff.trim();
    if (submitting || !target) {
      setStatusMsg('Please write or select a staff name.');
      return;
    }
    setSubmitting(true);
    setStatusMsg('');
    try {
      const payload = buildLeaderScoreType({
        staffName: target,
        delta: selectedDelta,
        reason: reason.trim() || (selectedDelta > 0 ? 'Worked perfectly' : 'Needs improvement'),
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
    const ptsLabel = entry ? `${entry.totalPoints} ${Math.abs(entry.totalPoints) === 1 ? 'point' : 'points'}` : 'Not set yet';

    return (
      <div className={`flex flex-col items-center text-center gap-2 ${isFirst ? 'pb-4' : 'pb-1'}`}>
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
        </div>
      </div>
    );
  };

  return (
    <main className="min-h-[100dvh] bg-transparent px-4 py-6 sm:px-6 sm:py-10 flex justify-center">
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
        </header>

        {/* Timeframe Segmented Pills: Daily / Monthly / All time */}
        <div className="w-full grid grid-cols-3 gap-1 p-1 rounded-full bg-[#E2D6BA] border border-[#CFC2A3]">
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
                      <div
                        key={item.staff}
                        className={`rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                          isMe
                            ? 'bg-[#1D1D1F] text-[#F6F1E4]'
                            : 'bg-[#F6F1E4] border border-[#CFC2A3] text-[#1D1D1F]'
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
                          <span className="text-sm font-semibold truncate">
                            {item.staff}{isMe ? ' (YOU)' : ''}
                          </span>
                        </div>
                        <span className="font-mono text-xs shrink-0">
                          {item.totalPoints} {Math.abs(item.totalPoints) === 1 ? 'point' : 'points'}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </>
        )}

        {/* Non-Leader View: Your Points & Feedback */}
        {!isLeaderUnlocked && (
          <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#1D1D1F]">Your Points & Feedback</h2>
              <span className="px-2.5 py-1 rounded-full bg-[#E2D6BA] border border-[#CFC2A3] font-mono text-[11px] font-semibold text-[#1D1D1F]">
                {myRank ? `#${myRank.rank} • ${myRank.totalPoints} pts` : 'Not set yet'}
              </span>
            </div>
            {myActivity.length === 0 ? (
              <p className="text-xs text-[#4F493C]">
                Not set yet — no points or feedback recorded for {staffName || 'you'} in this period.
              </p>
            ) : (
              <div className="space-y-2">
                {myActivity.slice(0, 15).map((item) => (
                  <div key={item.rawType} className="flex items-start gap-2.5 rounded-xl bg-[#EAE0C8] px-3 py-2.5">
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
                Reason / Feedback
              </label>
              <textarea
                rows={2}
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
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#4F493C]">Recent Activity</div>
                {filteredScoreRows.slice(0, 12).map((item) => (
                  <div key={item.rawType} className="flex items-center gap-2.5 rounded-xl bg-[#EAE0C8] px-3 py-2">
                    <span className={`px-2 py-0.5 rounded-md font-mono text-xs font-bold shrink-0 ${item.delta > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                      {item.delta > 0 ? '+1' : '-1'}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-[#1D1D1F] truncate">{item.staffName}</div>
                      <div className="text-[11px] text-[#4F493C] truncate">{item.reason} • {item.dateKey}</div>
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
