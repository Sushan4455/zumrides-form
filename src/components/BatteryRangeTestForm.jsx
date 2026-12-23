import React, { useEffect, useState } from 'react';
import { ArrowLeft, Plus, Trash2, Timer, CheckCircle2, RotateCcw, BatteryCharging } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { saveToSheet, SHEETS_BATTERY_RANGE_TEST_URL } from '../utils/persistence';

const DRAFT_KEY = 'zum_battery_range_test_draft_v1';

const createCheckpoint = (index = 0) => ({
  id: `${Date.now()}_${index}_${Math.random().toString(36).slice(2, 6)}`,
  distanceKm: (index + 1) * 3,
  immOdo: '',
  immVolt: '',
  immPct: '',
  rest5Odo: '',
  rest5Volt: '',
  rest5Pct: '',
  notes: '',
  timerEndAt: null,
});

function formatCountdown(msLeft) {
  if (msLeft <= 0) return '00:00';
  const totalSec = Math.ceil(msLeft / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function BatteryRangeTestForm({ staffName, onBack }) {
  const [testerName, setTesterName] = useState(staffName || '');
  const [cycleId, setCycleId] = useState('');
  const [batteryId, setBatteryId] = useState('');
  const [startOdo, setStartOdo] = useState('');
  const [startVolt, setStartVolt] = useState('');
  const [startPct, setStartPct] = useState('');
  const [checkpoints, setCheckpoints] = useState([createCheckpoint(0)]);
  const [nowTick, setNowTick] = useState(Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const [saveErr, setSaveErr] = useState('');
  const [draftLoaded, setDraftLoaded] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.testerName) setTesterName(parsed.testerName);
        if (parsed.cycleId) setCycleId(parsed.cycleId);
        if (parsed.batteryId) setBatteryId(parsed.batteryId);
        if (parsed.startOdo) setStartOdo(parsed.startOdo);
        if (parsed.startVolt) setStartVolt(parsed.startVolt);
        if (parsed.startPct) setStartPct(parsed.startPct);
        if (Array.isArray(parsed.checkpoints) && parsed.checkpoints.length > 0) {
          setCheckpoints(parsed.checkpoints);
        }
      }
    } catch {}
    setDraftLoaded(true);
  }, []);

  useEffect(() => {
    if (!draftLoaded) return;
    try {
      localStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({ testerName, cycleId, batteryId, startOdo, startVolt, startPct, checkpoints })
      );
    } catch {}
  }, [draftLoaded, testerName, cycleId, batteryId, startOdo, startVolt, startPct, checkpoints]);

  useEffect(() => {
    const hasActive = checkpoints.some(cp => cp.timerEndAt && cp.timerEndAt > Date.now());
    if (!hasActive) return;
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [checkpoints]);

  const updateCheckpoint = (id, field, value) => {
    setCheckpoints(prev => prev.map(cp => (cp.id === id ? { ...cp, [field]: value } : cp)));
  };

  const addCheckpoint = () => {
    setCheckpoints(prev => [...prev, createCheckpoint(prev.length)]);
  };

  const removeCheckpoint = (id) => {
    if (checkpoints.length <= 1) return;
    setCheckpoints(prev =>
      prev
        .filter(cp => cp.id !== id)
        .map((cp, idx) => ({ ...cp, distanceKm: (idx + 1) * 3 }))
    );
  };

  const startRestTimer = (id) => {
    setNowTick(Date.now());
    updateCheckpoint(id, 'timerEndAt', Date.now() + 2 * 60 * 1000);
  };

  const clearDraft = () => {
    if (!window.confirm('Clear all starting readings and 3km checkpoints?')) return;
    setCycleId('');
    setBatteryId('');
    setStartOdo('');
    setStartVolt('');
    setStartPct('');
    setCheckpoints([createCheckpoint(0)]);
    try { localStorage.removeItem(DRAFT_KEY); } catch {}
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaveErr('');
    setSaveMsg('');
    const cleanStaff = (testerName || staffName || '').trim();
    if (!cleanStaff) {
      setSaveErr('Please enter Staff Name.');
      return;
    }
    if (!cycleId.trim() || !batteryId.trim()) {
      setSaveErr('Please enter both Cycle ID and Battery ID.');
      return;
    }
    if (!startOdo.trim() || !startVolt.trim() || !startPct.trim()) {
      setSaveErr('Please enter Starting Odo, Starting Volt, and Starting Battery %.');
      return;
    }

    const filledCheckpoints = checkpoints.filter(
      cp => cp.immOdo.trim() || cp.immVolt.trim() || cp.immPct.trim() || cp.rest5Volt.trim() || cp.rest5Pct.trim()
    );
    if (filledCheckpoints.length === 0) {
      setSaveErr('Please fill at least one 3km checkpoint before saving.');
      return;
    }

    setSubmitting(true);
    try {
      const nowObj = new Date();
      const dateStr = nowObj.toISOString().split('T')[0];
      const timeStr = nowObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });

      const dbRows = filledCheckpoints.map(cp => {
        const immV = parseFloat(cp.immVolt);
        const r5V = parseFloat(cp.rest5Volt);
        const voltRecovery = !isNaN(immV) && !isNaN(r5V) ? Number((r5V - immV).toFixed(2)) : null;
        return {
          staff_name: cleanStaff,
          cycle_id: cycleId.trim(),
          battery_id: batteryId.trim(),
          start_odo: startOdo.trim(),
          start_voltage: startVolt.trim(),
          start_battery_pct: startPct.trim(),
          checkpoint_km: cp.distanceKm,
          immediate_odo: cp.immOdo.trim(),
          immediate_voltage: cp.immVolt.trim(),
          immediate_battery_pct: cp.immPct.trim(),
          after_5min_odo: (cp.rest5Odo || cp.immOdo || '').trim(),
          after_5min_voltage: cp.rest5Volt.trim(),
          after_5min_battery_pct: cp.rest5Pct.trim(),
          volt_recovery: voltRecovery != null ? String(voltRecovery) : '',
          notes: (cp.notes || '').trim(),
        };
      });

      const { error } = await supabase.from('battery_range_tests').insert(dbRows);
      if (error) {
        const fallbackRows = dbRows.map(r => ({
          staff_name: r.staff_name,
          battery_id: `${r.battery_id} (Cyc #${r.cycle_id})`,
          actual_battery_percentage: r.after_5min_battery_pct || r.immediate_battery_pct,
          actual_voltage: r.after_5min_voltage || r.immediate_voltage,
          status: `3km Range (${r.checkpoint_km}km)`,
          start_time: dateStr,
          end_time: timeStr,
          before_battery_percentage: r.start_battery_pct,
          before_voltage: r.start_voltage,
          odometer: r.immediate_odo || r.start_odo,
          notes: `Start: ${r.start_odo}km/${r.start_voltage}V/${r.start_battery_pct}% | Imm@${r.checkpoint_km}km: ${r.immediate_odo}km/${r.immediate_voltage}V/${r.immediate_battery_pct}% | +2m: ${r.after_5min_odo}km/${r.after_5min_voltage}V/${r.after_5min_battery_pct}%${r.notes ? ` | ${r.notes}` : ''}`,
        }));
        const { error: fbErr } = await supabase.from('battery_tests').insert(fallbackRows);
        if (fbErr) throw fbErr;
      }

      const sheetRows = dbRows.map(r => ({
        date: dateStr,
        time: timeStr,
        staffName: r.staff_name,
        cycleId: r.cycle_id,
        batteryId: r.battery_id,
        startOdo: r.start_odo,
        startVoltage: r.start_voltage,
        startBatteryPct: r.start_battery_pct,
        checkpointKm: `${r.checkpoint_km} km`,
        immediateOdo: r.immediate_odo,
        immediateVoltage: r.immediate_voltage,
        immediateBatteryPct: r.immediate_battery_pct,
        after2MinOdo: r.after_5min_odo,
        after2MinVoltage: r.after_5min_voltage,
        after2MinBatteryPct: r.after_5min_battery_pct,
        after5MinOdo: r.after_5min_odo,
        after5MinVoltage: r.after_5min_voltage,
        after5MinBatteryPct: r.after_5min_battery_pct,
        voltRecovery: r.volt_recovery,
        notes: r.notes,
      }));

      await saveToSheet({ batteryRangeTest: sheetRows }, SHEETS_BATTERY_RANGE_TEST_URL);

      setSaveMsg(`Saved ${dbRows.length} checkpoint${dbRows.length > 1 ? 's' : ''} to database & sheet!`);
      setCycleId('');
      setBatteryId('');
      setStartOdo('');
      setStartVolt('');
      setStartPct('');
      setCheckpoints([createCheckpoint(0)]);
      try { localStorage.removeItem(DRAFT_KEY); } catch {}
    } catch (err) {
      setSaveErr(err?.message || 'Failed to save battery range test.');
    } finally {
      setSubmitting(false);
    }
  };

  const baseOdoNum = parseFloat(startOdo);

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
          <h1 className="text-lg font-bold text-[#1D1D1F]">3km Battery Range Test</h1>
          <p className="text-[11px] text-[#4F493C]">Auto-draft saved in browser</p>
        </div>
        <button
          type="button"
          onClick={clearDraft}
          title="Clear draft"
          className="w-9 h-9 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] flex items-center justify-center text-[#1D1D1F] hover:border-[#1D1D1F] transition"
        >
          <RotateCcw size={15} />
        </button>
      </div>

      {/* Starting Readings */}
      <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-[#1D1D1F]">
          <BatteryCharging size={16} /> Starting Readings
        </div>
        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4F493C] mb-1">Staff Name</label>
          <input
            type="text"
            value={testerName}
            onChange={e => setTesterName(e.target.value)}
            placeholder="Staff name"
            className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2.5 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
          />
        </div>
        <div className="grid grid-cols-2 gap-2.5">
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
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4F493C] mb-1">Battery ID</label>
            <input
              type="text"
              value={batteryId}
              onChange={e => setBatteryId(e.target.value)}
              placeholder="e.g. BAT-18"
              className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2.5 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
            />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4F493C] mb-1">Start Odo (km)</label>
            <input
              type="number"
              step="0.1"
              value={startOdo}
              onChange={e => setStartOdo(e.target.value)}
              placeholder="1200"
              className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-2.5 py-2 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4F493C] mb-1">Start Volt (V)</label>
            <input
              type="number"
              step="0.1"
              value={startVolt}
              onChange={e => setStartVolt(e.target.value)}
              placeholder="54.6"
              className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-2.5 py-2 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4F493C] mb-1">Start %</label>
            <input
              type="number"
              step="1"
              value={startPct}
              onChange={e => setStartPct(e.target.value)}
              placeholder="100"
              className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-2.5 py-2 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
            />
          </div>
        </div>
      </div>

      {/* Every 3km Checkpoints */}
      {checkpoints.map((cp, idx) => {
        const targetOdo = !isNaN(baseOdoNum) ? (baseOdoNum + cp.distanceKm).toFixed(1).replace(/\.0$/, '') : null;
        const msLeft = cp.timerEndAt ? cp.timerEndAt - nowTick : 0;
        const timerRunning = cp.timerEndAt && msLeft > 0;
        const timerDone = cp.timerEndAt && msLeft <= 0;

        return (
          <div key={cp.id} className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#1D1D1F]">Checkpoint #{idx + 1} — {cp.distanceKm} km</h2>
                {targetOdo && <p className="text-[11px] text-[#4F493C]">Target Odo: ~{targetOdo} km</p>}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => startRestTimer(cp.id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-bold border transition ${
                    timerRunning
                      ? 'bg-[#1D1D1F] text-[#F6F1E4] border-[#1D1D1F]'
                      : timerDone
                      ? 'bg-emerald-100 text-emerald-700 border-emerald-300'
                      : 'bg-[#EAE0C8] text-[#1D1D1F] border-[#CFC2A3]'
                  }`}
                >
                  <Timer size={12} />
                  {timerRunning ? formatCountdown(msLeft) : timerDone ? '2m Done!' : '2m Timer'}
                </button>
                {checkpoints.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeCheckpoint(cp.id)}
                    className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>

            <div>
              <div className="text-xs font-bold text-[#1D1D1F] mb-1.5">Immediately After Stop (0 min rest)</div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#4F493C] mb-1">Odo (km)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={cp.immOdo}
                    onChange={e => updateCheckpoint(cp.id, 'immOdo', e.target.value)}
                    placeholder={targetOdo || '1203'}
                    className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-2.5 py-2 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#4F493C] mb-1">Volt (V)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={cp.immVolt}
                    onChange={e => updateCheckpoint(cp.id, 'immVolt', e.target.value)}
                    placeholder="51.2"
                    className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-2.5 py-2 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#4F493C] mb-1">Battery %</label>
                  <input
                    type="number"
                    step="1"
                    value={cp.immPct}
                    onChange={e => updateCheckpoint(cp.id, 'immPct', e.target.value)}
                    placeholder="85"
                    className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-2.5 py-2 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
                  />
                </div>
              </div>
            </div>

            <div>
              <div className="text-xs font-bold text-[#1D1D1F] mb-1.5">After 2 Mins Rest</div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#4F493C] mb-1">Odo (km)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={cp.rest5Odo}
                    onChange={e => updateCheckpoint(cp.id, 'rest5Odo', e.target.value)}
                    placeholder={cp.immOdo || targetOdo || '1203'}
                    className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-2.5 py-2 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#4F493C] mb-1">Volt (V)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={cp.rest5Volt}
                    onChange={e => updateCheckpoint(cp.id, 'rest5Volt', e.target.value)}
                    placeholder="52.0"
                    className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-2.5 py-2 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#4F493C] mb-1">Battery %</label>
                  <input
                    type="number"
                    step="1"
                    value={cp.rest5Pct}
                    onChange={e => updateCheckpoint(cp.id, 'rest5Pct', e.target.value)}
                    placeholder="88"
                    className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-2.5 py-2 text-sm font-semibold text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-[#4F493C] mb-1">Notes (Optional)</label>
              <input
                type="text"
                value={cp.notes}
                onChange={e => updateCheckpoint(cp.id, 'notes', e.target.value)}
                placeholder="Road slope, load, cutoff, etc."
                className="w-full rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] px-3 py-2 text-sm text-[#1D1D1F] outline-none focus:border-[#1D1D1F]"
              />
            </div>
          </div>
        );
      })}

      <button
        type="button"
        onClick={addCheckpoint}
        className="w-full py-3 rounded-2xl bg-[#F6F1E4] border border-dashed border-[#1D1D1F] text-xs font-bold text-[#1D1D1F] flex items-center justify-center gap-1.5 hover:bg-[#EAE0C8] transition"
      >
        <Plus size={15} /> Add Next 3km Checkpoint ({(checkpoints.length + 1) * 3} km)
      </button>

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
        {submitting ? 'Saving...' : 'Save Battery Range Test'}
      </button>
    </form>
  );
}
