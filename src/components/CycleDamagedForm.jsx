import React, { useState } from 'react';
import { ArrowLeft, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { saveToSheet, SHEETS_CYCLE_DAMAGED_URL } from '../utils/persistence';

const DAMAGED_PARTS_OPTIONS = [
  'Frame', 'Basket', 'Front Brake', 'Rear Brake',
  'Front Wheel / Tire', 'Rear Wheel / Tire', 'Chain / Pedal', 'Handlebar / Grip',
  'Seat / Post', 'Light / Horn', 'Display / Throttle', 'Battery / Dock',
  'GPS / IoT', 'Mudguard', 'Kickstand', 'Other'
];

const SEVERITIES = ['Minor', 'Moderate', 'Severe'];
const CYCLE_STATUSES = ['Rideable', 'Needs Workshop', 'Out of Service'];
const CAUSES = ['Accident', 'User Misuse', 'Wear & Tear', 'Vandalism', 'Unknown'];

export default function CycleDamagedForm({ staffName, onBack }) {
  const [reporterName, setReporterName] = useState(staffName || '');
  const [cycleId, setCycleId] = useState('');
  const [damagedParts, setDamagedParts] = useState([]);
  const [severity, setSeverity] = useState('Moderate');
  const [cycleStatus, setCycleStatus] = useState('Needs Workshop');
  const [cause, setCause] = useState('Unknown');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const [saveErr, setSaveErr] = useState('');

  const togglePart = (part) => {
    setDamagedParts(prev => (prev.includes(part) ? prev.filter(p => p !== part) : [...prev, part]));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaveErr('');
    setSaveMsg('');
    const cleanStaff = (reporterName || staffName || '').trim();
    if (!cleanStaff) {
      setSaveErr('Please enter Staff Name.');
      return;
    }
    if (!cycleId.trim()) {
      setSaveErr('Please enter Cycle ID.');
      return;
    }
    if (damagedParts.length === 0 && !description.trim()) {
      setSaveErr('Please select at least one damaged part or enter damage description.');
      return;
    }

    setSubmitting(true);
    try {
      const nowObj = new Date();
      const dateStr = nowObj.toISOString().split('T')[0];
      const timeStr = nowObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
      const partsJoined = damagedParts.join(', ');
      const metaBits = [severity, cycleStatus, cause];
      if (location.trim()) metaBits.push(`Loc: ${location.trim()}`);
      const issueSummary = `[${metaBits.join(' | ')}]${description.trim() ? ` ${description.trim()}` : ''}`;

      const { error } = await supabase.from('tasks').insert([{
        task_type: 'Cycle Damaged',
        cycle_id: cycleId.trim(),
        condition: 'issue',
        issue: issueSummary,
        parts_checked: partsJoined,
        odometer: '',
        staff_name: cleanStaff,
      }]);
      if (error) throw error;

      const sheetRow = {
        date: dateStr,
        time: timeStr,
        staffName: cleanStaff,
        cycleId: cycleId.trim(),
        severity,
        cycleStatus,
        cause,
        location: location.trim(),
        damagedParts: partsJoined,
        damagedPartsList: damagedParts,
        description: description.trim(),
        repairStatus: 'Pending',
      };

      await saveToSheet({ cycleDamaged: [sheetRow] }, SHEETS_CYCLE_DAMAGED_URL);

      setSaveMsg(`Damage report for Cycle #${cycleId.trim()} saved!`);
      setCycleId('');
      setDamagedParts([]);
      setSeverity('Moderate');
      setCycleStatus('Needs Workshop');
      setCause('Unknown');
      setLocation('');
      setDescription('');
    } catch (err) {
      setSaveErr(err?.message || 'Failed to save damage report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="w-9 h-9 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] flex items-center justify-center text-[#1D1D1F] hover:border-[#1D1D1F] transition"
        >
          <ArrowLeft size={18} />
        </button>
        <div className="text-center">
          <h1 className="text-lg font-bold text-[#1D1D1F]">Cycle Damaged</h1>
          <p className="text-[11px] text-[#4F493C]">Report broken or damaged cycles</p>
        </div>
        <div className="w-9" />
      </div>

      <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-[#1D1D1F]">
          <AlertTriangle size={16} className="text-[#B91C1C]" /> Cycle Details
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4F493C] mb-1">Staff Name</label>
            <input
              type="text"
              value={reporterName}
              onChange={e => setReporterName(e.target.value)}
              placeholder="Staff name"
              className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2.5 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4F493C] mb-1">Cycle ID</label>
            <input
              type="text"
              value={cycleId}
              onChange={e => setCycleId(e.target.value)}
              placeholder="e.g. 102"
              className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2.5 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
            />
          </div>
        </div>

        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4F493C] mb-1.5">Severity</label>
          <div className="grid grid-cols-3 gap-2">
            {SEVERITIES.map(opt => {
              const active = severity === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setSeverity(opt)}
                  className={`py-2 rounded-xl text-xs font-bold border transition ${
                    active
                      ? opt === 'Severe'
                        ? 'bg-[#B91C1C] text-white border-[#B91C1C]'
                        : opt === 'Moderate'
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-[#1D1D1F] text-[#F6F1E4] border-[#1D1D1F]'
                      : 'bg-[#EAE0C8] text-[#1D1D1F] border-[#CFC2A3]'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4F493C] mb-1.5">Cycle Status</label>
          <div className="grid grid-cols-3 gap-2">
            {CYCLE_STATUSES.map(opt => {
              const active = cycleStatus === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setCycleStatus(opt)}
                  className={`py-2 px-1 rounded-xl text-[11px] font-bold border transition ${
                    active
                      ? 'bg-[#1D1D1F] text-[#F6F1E4] border-[#1D1D1F]'
                      : 'bg-[#EAE0C8] text-[#1D1D1F] border-[#CFC2A3]'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4F493C] mb-1.5">Cause</label>
          <div className="flex flex-wrap gap-1.5">
            {CAUSES.map(opt => {
              const active = cause === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setCause(opt)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                    active
                      ? 'bg-[#1D1D1F] text-[#F6F1E4] border-[#1D1D1F]'
                      : 'bg-[#EAE0C8] text-[#1D1D1F] border-[#CFC2A3]'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4F493C] mb-1">Location / Station (Optional)</label>
          <input
            type="text"
            value={location}
            onChange={e => setLocation(e.target.value)}
            placeholder="e.g. Lazimpat, Workshop, Patan"
            className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2.5 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
          />
        </div>
      </div>

      <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-sm font-bold text-[#1D1D1F]">Damaged Parts ({damagedParts.length})</span>
          {damagedParts.length > 0 && (
            <button type="button" onClick={() => setDamagedParts([])} className="text-xs font-bold text-[#B91C1C]">
              Clear
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {DAMAGED_PARTS_OPTIONS.map(part => {
            const active = damagedParts.includes(part);
            return (
              <button
                key={part}
                type="button"
                onClick={() => togglePart(part)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                  active
                    ? 'bg-[#B91C1C] text-white border-[#B91C1C]'
                    : 'bg-[#EAE0C8] text-[#1D1D1F] border-[#CFC2A3]'
                }`}
              >
                {part}
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-2">
        <label className="block text-sm font-bold text-[#1D1D1F]">Damage Description</label>
        <textarea
          rows={3}
          value={description}
          onChange={e => setDescription(e.target.value)}
          placeholder="Describe what is broken, missing, or how it got damaged..."
          className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2.5 text-sm text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
        />
      </div>

      {saveErr && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2.5 text-xs font-semibold text-red-700">
          {saveErr}
        </div>
      )}
      {saveMsg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2.5 text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
          <CheckCircle2 size={15} /> {saveMsg}
        </div>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="w-full py-3.5 rounded-2xl bg-[#1D1D1F] text-[#F6F1E4] text-sm font-bold hover:bg-black disabled:opacity-60 transition"
      >
        {submitting ? 'Submitting...' : 'Submit Damage Report'}
      </button>
    </form>
  );
}
