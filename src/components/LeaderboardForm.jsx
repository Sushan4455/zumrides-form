import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Trophy, Award, CheckCircle2, MinusCircle, Trash2 } from 'lucide-react';
import { supabase } from '../supabaseClient';
import {
  buildLeaderScoreType,
  computeLeaderboard,
  getLocalDateKey,
  LEADER_SCORE_PREFIX,
  parseLeaderScoreRow,
  parseTeamLeaderRow,
  TEAM_LEADER_SETTING_PREFIX,
} from '../utils';

const DEFAULT_STAFF = ['Kabir', 'Laxman', 'Anish', 'Surya', 'Ram', 'Kiran', 'Dipesh', 'Sandesh', 'Anuj', 'Priyanshu', 'Bishal', 'Kushal', 'Sushan', 'Rajesh', 'Akash', 'Pramod', 'Manish'];

function namesMatch(a, b) {
  const cleanA = String(a || '').trim().toLowerCase();
  const cleanB = String(b || '').trim().toLowerCase();
  if (!cleanA || !cleanB) return false;
  if (cleanA === cleanB) return true;
  return cleanA.split(/\s+/)[0] === cleanB.split(/\s+/)[0];
}

export default function LeaderboardForm({ staffName, assignedTeamLeader = '', onBack }) {
  const [scoreRows, setScoreRows] = useState([]);
  const [liveTeamLeader, setLiveTeamLeader] = useState(assignedTeamLeader);
  const [selectedStaff, setSelectedStaff] = useState('');
  const [delta, setDelta] = useState(1);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const todayKey = getLocalDateKey();

  const loadLive = async () => {
    try {
      const [scoresRes, leaderRes] = await Promise.all([
        supabase
          .from('schedule_overrides')
          .select('*')
          .like('type', `${LEADER_SCORE_PREFIX}%`)
          .order('id', { ascending: false }),
        supabase
          .from('schedule_overrides')
          .select('*')
          .eq('date_key', 'GLOBAL')
          .like('type', `${TEAM_LEADER_SETTING_PREFIX}%`)
          .order('id', { ascending: false })
          .limit(1),
      ]);
      setScoreRows((scoresRes.data || []).map(parseLeaderScoreRow).filter(Boolean));
      const parsedLeader = leaderRes.data?.[0] ? parseTeamLeaderRow(leaderRes.data[0]) : '';
      setLiveTeamLeader(parsedLeader || '');
    } catch {}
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

  const rankings = useMemo(
    () => computeLeaderboard(scoreRows, DEFAULT_STAFF.slice(0, 4), todayKey),
    [scoreRows, todayKey]
  );

  const myActivity = useMemo(
    () => scoreRows.filter(r => namesMatch(r.staffName, staffName)),
    [scoreRows, staffName]
  );

  const myRank = useMemo(() => {
    const idx = (rankings || []).findIndex(r => namesMatch(r.staff, staffName));
    return idx >= 0 ? { rank: idx + 1, ...rankings[idx] } : null;
  }, [rankings, staffName]);

  const todayActivity = useMemo(
    () => scoreRows.filter(r => r.dateKey === todayKey),
    [scoreRows, todayKey]
  );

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
      const typeStr = buildLeaderScoreType({
        id: Date.now(),
        delta,
        staffName: target,
        leaderName: (staffName || liveTeamLeader || 'Leader').trim(),
        note: note.trim() || (delta > 0 ? 'Great work today' : 'Needs improvement'),
      });
      const { error } = await supabase
        .from('schedule_overrides')
        .insert([{ date_key: todayKey, type: typeStr }]);
      if (error) throw error;
      setSelectedStaff('');
      setNote('');
      setStatusMsg(`${delta > 0 ? '+1 point awarded to' : '-1 point deducted from'} ${target}.`);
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
      setScoreRows(prev => prev.filter(r => r.rawType !== item.rawType));
    } catch {}
  };

  return (
    <div className="w-full flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] text-xs font-medium text-[#1D1D1F] hover:border-[#1D1D1F] transition"
        >
          <ArrowLeft size={15} /> Back
        </button>
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#E2D6BA] border border-[#CFC2A3] font-mono text-xs text-[#1D1D1F]">
          <Award size={14} /> Leader: {liveTeamLeader || 'Not Assigned'}
        </span>
      </div>

      <div className="flex items-end justify-between gap-3">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#4F493C]">LIVE SCOREBOARD</span>
          <h2 className="text-[26px] font-bold tracking-tight text-[#1D1D1F]">Top Leadership</h2>
        </div>
        <span className="font-mono text-xs text-[#4F493C]">{rankings.length} Staff</span>
      </div>

      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-semibold text-[#1D1D1F]">Staff Rankings</h3>
          <span className="font-mono text-xs text-[#4F493C]">REAL-TIME</span>
        </div>
        {rankings.map((row, idx) => (
          <div
            key={row.staff}
            className={`bg-[#F6F1E4] rounded-2xl p-3.5 flex items-center justify-between gap-3 border ${
              idx === 0 ? 'border-[#1D1D1F]' : 'border-[#CFC2A3]'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={`inline-flex items-center justify-center w-9 h-9 rounded-xl font-mono text-xs font-semibold shrink-0 ${
                  idx === 0
                    ? 'bg-[#1D1D1F] text-[#F6F1E4]'
                    : 'bg-[#E2D6BA] border border-[#CFC2A3] text-[#1D1D1F]'
                }`}
              >
                #{idx + 1}
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[15px] font-semibold text-[#1D1D1F]">{row.staff}</span>
                  {idx === 0 && <Trophy size={15} className="text-[#B45309]" />}
                </div>
                <p className="text-xs text-[#4F493C] truncate">
                  {row.latestNote || 'No activity logged yet'}
                </p>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1 shrink-0">
              <span className="font-mono text-xs font-semibold text-[#1D1D1F]">{row.totalPoints} pts</span>
              <span
                className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-semibold ${
                  row.todayDelta > 0
                    ? 'bg-[#DCFCE7] text-[#14532D]'
                    : row.todayDelta < 0
                    ? 'bg-[#FEE2E2] text-[#7F1D1D]'
                    : 'bg-[#E2D6BA] text-[#4F493C]'
                }`}
              >
                {row.todayDelta > 0 ? `+${row.todayDelta}` : row.todayDelta} today
              </span>
            </div>
          </div>
        ))}
      </div>

      {isLeaderUnlocked ? (
        <form onSubmit={handleSubmitScore} className="bg-[#F6F1E4] border border-[#CFC2A3] rounded-2xl p-4 flex flex-col gap-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] font-semibold text-[#1D1D1F]">Score Staff Work</h3>
            <span className="font-mono text-xs text-[#166534] bg-[#DCFCE7] px-2 py-0.5 rounded-full">TEAM LEADER</span>
          </div>

          <div>
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#4F493C] mb-1.5">
              Staff Name (type or pick)
            </span>
            <input
              type="text"
              value={selectedStaff}
              onChange={(e) => setSelectedStaff(e.target.value)}
              placeholder="Write staff name (e.g. Kabir or Sushan Karki)..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F1E4] border border-[#CFC2A3] text-sm text-[#1D1D1F] placeholder:text-[#4F493C]/70 outline-none focus:border-[#1D1D1F] mb-2"
            />
            <div className="grid grid-cols-4 gap-1.5">
              {DEFAULT_STAFF.slice(0, 8).map(s => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSelectedStaff(s)}
                  className={`py-1.5 px-1 rounded-lg text-xs font-semibold transition truncate ${
                    namesMatch(selectedStaff, s)
                      ? 'bg-[#1D1D1F] text-[#F6F1E4]'
                      : 'bg-[#E2D6BA] border border-[#CFC2A3] text-[#1D1D1F]'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setDelta(1)}
              className={`py-2.5 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition ${
                delta > 0
                  ? 'bg-[#DCFCE7] border-[#166534] text-[#14532D]'
                  : 'bg-[#E2D6BA] border-[#CFC2A3] text-[#1D1D1F]'
              }`}
            >
              <CheckCircle2 size={16} /> Perfect (+1 pt)
            </button>
            <button
              type="button"
              onClick={() => setDelta(-1)}
              className={`py-2.5 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition ${
                delta < 0
                  ? 'bg-[#FEE2E2] border-[#B91C1C] text-[#7F1D1D]'
                  : 'bg-[#E2D6BA] border-[#CFC2A3] text-[#1D1D1F]'
              }`}
            >
              <MinusCircle size={16} /> Deduct (-1 pt)
            </button>
          </div>

          <textarea
            rows={2}
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder="Explain what they did perfectly or what needs improvement..."
            className="w-full p-3 rounded-xl bg-[#F6F1E4] border border-[#CFC2A3] text-sm text-[#1D1D1F] placeholder:text-[#4F493C]/70 outline-none focus:border-[#1D1D1F] resize-none"
          />

          {statusMsg && (
            <div className="px-3 py-2 rounded-xl bg-[#DCFCE7] text-[#14532D] text-xs font-medium">
              {statusMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-[#1D1D1F] hover:bg-[#2C2C2E] text-[#F6F1E4] text-sm font-semibold transition disabled:opacity-50"
          >
            {submitting ? 'Saving...' : delta > 0 ? 'Award +1 Point' : 'Deduct -1 Point'}
          </button>
        </form>
      ) : (
        <div className="bg-[#F6F1E4] border border-[#CFC2A3] rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] font-semibold text-[#1D1D1F]">Your Points &amp; Feedback</h3>
            {myRank && (
              <span className="font-mono text-xs font-semibold text-[#1D1D1F] bg-[#E2D6BA] px-2.5 py-0.5 rounded-full">
                Rank #{myRank.rank} • {myRank.totalPoints} pts
              </span>
            )}
          </div>
          {myActivity.length === 0 ? (
            <p className="text-xs text-[#4F493C]">No points or feedback recorded for you yet.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {myActivity.map(item => (
                <div key={item.rawType} className="bg-[#E2D6BA]/60 rounded-xl p-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[11px] font-mono text-[#4F493C]">{item.dateKey}</span>
                    <p className="text-xs font-medium text-[#1D1D1F] mt-0.5">{item.note}</p>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-semibold shrink-0 ${
                    item.delta > 0 ? 'bg-[#DCFCE7] text-[#14532D]' : 'bg-[#FEE2E2] text-[#7F1D1D]'
                  }`}>
                    {item.delta > 0 ? '+1 pt' : '-1 pt'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {todayActivity.length > 0 && (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] font-semibold text-[#1D1D1F]">Points Activity</h3>
            <span className="font-mono text-xs text-[#4F493C]">TODAY</span>
          </div>
          {todayActivity.map(item => (
            <div key={item.rawType} className="bg-[#F6F1E4] border border-[#CFC2A3] rounded-2xl p-3.5 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-[#1D1D1F]">{item.staffName}</span>
                  <span className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-semibold ${
                    item.delta > 0 ? 'bg-[#DCFCE7] text-[#14532D]' : 'bg-[#FEE2E2] text-[#7F1D1D]'
                  }`}>
                    {item.delta > 0 ? '+1 pt' : '-1 pt'}
                  </span>
                </div>
                <p className="text-xs text-[#4F493C] mt-1">{item.note}</p>
              </div>
              {isLeaderUnlocked && (
                <button type="button" onClick={() => handleDeleteScore(item)} className="text-[#4F493C] hover:text-[#B91C1C] p-1">
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
