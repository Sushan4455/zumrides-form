import React, { useEffect, useState } from 'react';
import { ArrowLeft, Check, BookOpen, Trash2, Home, ArrowRight } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { buildJournalType, getLocalDateKey, parseJournalRow, JOURNAL_PREFIX } from '../utils';
import { polishJournalEntryWithAI } from '../utils/ai';

const JOURNAL_DRAFT_KEY = 'zum_draft_journal';

const SHIFTS = [
  { id: 'Morning (6–2)', label: 'Morning', hours: '6 AM – 2 PM' },
  { id: 'Day (10–5)', label: 'Day', hours: '10 AM – 5 PM' },
  { id: 'Evening (2–10)', label: 'Evening', hours: '2 PM – 10 PM' },
];

export default function JournalForm({ staffName, onBack, onOpenHomeCycle }) {
  const [shift, setShift] = useState(SHIFTS[0]);
  const [entry, setEntry] = useState(() => {
    try { return localStorage.getItem(JOURNAL_DRAFT_KEY) || ''; } catch { return ''; }
  });
  const [todayEntries, setTodayEntries] = useState([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const [justSaved, setJustSaved] = useState(false);
  const [saveError, setSaveError] = useState('');

  const todayKey = getLocalDateKey();

  const loadTodayEntries = async () => {
    try {
      const { data } = await supabase
        .from('schedule_overrides')
        .select('*')
        .eq('date_key', todayKey)
        .like('type', `${JOURNAL_PREFIX}%`)
        .order('id', { ascending: false });
      const me = (staffName || '').trim().toLowerCase();
      const firstMe = me.split(/\s+/)[0];
      const mine = (data || [])
        .map(parseJournalRow)
        .filter(Boolean)
        .filter(r => {
          const s = r.staffName.toLowerCase();
          return s === me || (firstMe && s.split(/\s+/)[0] === firstMe);
        });
      setTodayEntries(mine);
    } catch {}
  };

  useEffect(() => {
    loadTodayEntries();
  }, [staffName]);

  useEffect(() => {
    try {
      if (entry) localStorage.setItem(JOURNAL_DRAFT_KEY, entry);
      else localStorage.removeItem(JOURNAL_DRAFT_KEY);
    } catch {}
  }, [entry]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    const clean = entry.trim();
    if (!clean) {
      setSaveError('Please write what tasks you did today.');
      return;
    }
    setIsSubmitting(true);
    setSaveError('');
    setSaveMsg('');
    try {
      const originalEntry = `[${shift.id}] ${clean}`;
      const polishedEntry = await polishJournalEntryWithAI(originalEntry);
      const typeStr = buildJournalType({
        id: Date.now(),
        staffName: staffName.trim(),
        entry: originalEntry,
        reportEntry: polishedEntry,
      });
      const { error } = await supabase
        .from('schedule_overrides')
        .insert([{ date_key: todayKey, type: typeStr }]);
      if (error) throw error;
      try { localStorage.removeItem(JOURNAL_DRAFT_KEY); } catch {}
      setEntry('');
      setJustSaved(true);
      setSaveMsg('Journal entry saved for today.');
      await loadTodayEntries();
    } catch (err) {
      setSaveError(err?.message || 'Failed to save journal entry.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteEntry = async (item) => {
    try {
      await supabase
        .from('schedule_overrides')
        .delete()
        .eq('date_key', item.dateKey)
        .eq('type', item.rawType);
      setTodayEntries(prev => prev.filter(x => x.rawType !== item.rawType));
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
        <span className="px-3 py-1.5 rounded-full bg-[#E2D6BA] border border-[#CFC2A3] font-mono text-xs text-[#1D1D1F]">
          Staff: {staffName}
        </span>
      </div>

      <div className="flex items-end justify-between gap-3">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#4F493C]">END-OF-DAY LOG</span>
          <h2 className="text-[26px] font-bold tracking-tight text-[#1D1D1F]">Daily Journal</h2>
        </div>
        <span className="font-mono text-xs text-[#4F493C]">{todayEntries.length} entries</span>
      </div>

      <form onSubmit={handleSubmit} className="bg-[#F6F1E4] border border-[#CFC2A3] rounded-2xl p-4 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[15px] font-semibold text-[#1D1D1F]">Log Today’s Work</h3>
          <span className="font-mono text-xs text-[#4F493C]">Shift: {shift.hours}</span>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#4F493C]">Shift</span>
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#E2D6BA] border border-[#CFC2A3]">
            {SHIFTS.map((s) => {
              const active = shift.id === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setShift(s)}
                  className={`py-2 px-2 rounded-lg text-xs font-semibold transition ${
                    active ? 'bg-[#1D1D1F] text-[#F6F1E4]' : 'text-[#4F493C] hover:text-[#1D1D1F]'
                  }`}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-[11px] font-semibold uppercase tracking-wider text-[#4F493C]">
            What did you complete today?
          </label>
          <div className="rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2 text-xs text-[#4F493C] leading-relaxed">
            <span className="font-semibold text-[#1D1D1F]">Example:</span> Completed routine checkups for cycles #89, #117, #235. Fixed brake issue on cycle #88, swapped 4 low batteries at Station A, and parked home cycle #102.
          </div>
          <textarea
            rows={5}
            value={entry}
            onChange={(e) => { setEntry(e.target.value); setSaveError(''); }}
            placeholder="e.g. Checked cycles #89, #117, fixed lights on #88, swapped batteries..."
            className="w-full p-3.5 rounded-xl bg-[#F6F1E4] border border-[#CFC2A3] text-sm text-[#1D1D1F] placeholder:text-[#4F493C]/70 outline-none focus:border-[#1D1D1F] resize-none"
          />
        </div>

        {saveError && <p className="text-xs text-[#B91C1C] font-medium">{saveError}</p>}
        {saveMsg && (
          <div className="px-3.5 py-2.5 rounded-xl bg-[#DCFCE7] text-[#14532D] text-xs font-medium flex items-center gap-2">
            <Check size={16} />
            <span>{saveMsg}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full py-3 px-4 rounded-xl bg-[#1D1D1F] hover:bg-[#2C2C2E] text-[#F6F1E4] font-semibold text-sm flex items-center justify-center gap-2 transition disabled:opacity-50"
        >
          <BookOpen size={17} />
          <span>{isSubmitting ? 'Saving...' : 'Save Journal Entry'}</span>
        </button>
      </form>

      {(justSaved || todayEntries.length > 0) && onOpenHomeCycle && (
        <button
          type="button"
          onClick={onOpenHomeCycle}
          className="w-full bg-[#F6F1E4] border border-[#1D1D1F] rounded-2xl p-4 flex items-center justify-between gap-3 hover:bg-[#E2D6BA]/50 transition text-left"
        >
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-[#1D1D1F] text-[#F6F1E4] flex items-center justify-center shrink-0">
              <Home size={18} />
            </span>
            <div>
              <div className="text-sm font-semibold text-[#1D1D1F]">Home Cycle</div>
              <div className="text-xs text-[#4F493C]">Log your home cycle &amp; key status now</div>
            </div>
          </div>
          <ArrowRight size={18} className="text-[#1D1D1F] shrink-0" />
        </button>
      )}

      {todayEntries.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] font-semibold text-[#1D1D1F]">Today’s Journal Entries</h3>
            <span className="font-mono text-xs text-[#4F493C]">{todayKey}</span>
          </div>
          {todayEntries.map((item) => (
            <div key={item.rawType} className="bg-[#F6F1E4] border border-[#CFC2A3] rounded-2xl p-4 flex items-start justify-between gap-3">
              <p className="text-sm text-[#1D1D1F] whitespace-pre-wrap leading-relaxed">{item.entry}</p>
              <button
                type="button"
                onClick={() => handleDeleteEntry(item)}
                className="text-[#4F493C] hover:text-[#B91C1C] p-1 transition shrink-0"
                title="Delete entry"
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
