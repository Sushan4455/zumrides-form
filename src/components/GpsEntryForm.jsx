import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, AlertTriangle, CheckCircle2, RefreshCw, Radio, Search, ScanLine } from 'lucide-react';
import { SHEETS_GPS_URL } from '../utils/persistence';
import QrScannerModal from './QrScannerModal';

function normVal(v) {
  return String(v || '').trim().replace(/^#/, '').toLowerCase();
}

export default function GpsEntryForm({ staffName, onBack }) {
  const [cycleNo, setCycleNo] = useState('');
  const [gpsNo, setGpsNo] = useState('');
  const [records, setRecords] = useState([]);
  const [loadingList, setLoadingList] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const [saveErr, setSaveErr] = useState('');
  const [search, setSearch] = useState('');
  const [scanField, setScanField] = useState(null); // 'cycle' | 'gps'

  const loadFromSheet = async () => {
    if (!SHEETS_GPS_URL) {
      setLoadingList(false);
      return;
    }
    setLoadingList(true);
    try {
      const res = await fetch(`${SHEETS_GPS_URL}?t=${Date.now()}`, { method: 'GET' });
      const json = await res.json();
      if (json?.ok && Array.isArray(json.rows)) {
        setRecords(json.rows);
      }
    } catch (e) {
      console.warn('GPS sheet read error:', e);
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    loadFromSheet();
  }, []);

  const cycleDuplicate = useMemo(() => {
    const target = normVal(cycleNo);
    if (!target) return null;
    return records.find(r => normVal(r.cycleNo) === target) || null;
  }, [cycleNo, records]);

  const gpsDuplicate = useMemo(() => {
    const target = normVal(gpsNo);
    if (!target) return null;
    return records.find(r => normVal(r.gpsNo) === target) || null;
  }, [gpsNo, records]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = [...records].reverse();
    if (!q) return list;
    return list.filter(
      r => String(r.cycleNo || '').toLowerCase().includes(q) || String(r.gpsNo || '').toLowerCase().includes(q)
    );
  }, [records, search]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaveErr('');
    setSaveMsg('');

    const cleanCycle = cycleNo.trim().replace(/^#/, '');
    const cleanGps = gpsNo.trim();

    if (!SHEETS_GPS_URL) {
      setSaveErr('GPS Google Sheet URL is not connected yet. Deploy the Apps Script and send the URL.');
      return;
    }
    if (!cleanCycle || !cleanGps) {
      setSaveErr('Please enter both Cycle No. and GPS No.');
      return;
    }
    if (cycleDuplicate) {
      setSaveErr(`Already added! Cycle No. #${cycleDuplicate.cycleNo} already has GPS No. ${cycleDuplicate.gpsNo} (S.N. ${cycleDuplicate.sn}).`);
      return;
    }
    if (gpsDuplicate) {
      setSaveErr(`Already added! GPS No. ${gpsDuplicate.gpsNo} is already assigned to Cycle No. #${gpsDuplicate.cycleNo} (S.N. ${gpsDuplicate.sn}).`);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(SHEETS_GPS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          cycleNo: cleanCycle,
          gpsNo: cleanGps,
          staffName: staffName || '',
        }),
      });
      const json = await res.json();
      if (!json?.ok) {
        setSaveErr(json?.message || 'Already added or failed to save.');
        await loadFromSheet();
        return;
      }
      setSaveMsg(`Saved! S.N. ${json.added?.sn || records.length + 1} — Cycle #${cleanCycle} → GPS ${cleanGps}`);
      setCycleNo('');
      setGpsNo('');
      await loadFromSheet();
    } catch {
      // Fallback for strict no-cors browsers: send no-cors and reload from sheet
      try {
        await fetch(SHEETS_GPS_URL, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ cycleNo: cleanCycle, gpsNo: cleanGps, staffName: staffName || '' }),
        });
        setSaveMsg(`Saved Cycle #${cleanCycle} → GPS ${cleanGps}`);
        setCycleNo('');
        setGpsNo('');
        setTimeout(loadFromSheet, 800);
      } catch (err2) {
        setSaveErr(err2?.message || 'Failed to save to Google Sheet.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {scanField && (
        <QrScannerModal
          open={!!scanField}
          title={scanField === 'cycle' ? 'Scan Cycle No.' : 'Scan GPS No.'}
          fieldType={scanField === 'cycle' ? 'cycle' : 'battery'}
          defaultMode={scanField === 'cycle' ? 'qr' : 'ocr'}
          onClose={() => setScanField(null)}
          onScanSuccess={(val) => {
            if (scanField === 'cycle') setCycleNo(String(val || '').trim());
            else setGpsNo(String(val || '').trim());
            setScanField(null);
          }}
        />
      )}

      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="w-9 h-9 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] flex items-center justify-center text-[#1D1D1F] hover:border-[#1D1D1F] transition"
        >
          <ArrowLeft size={18} />
        </button>
        <div className="text-center">
          <h1 className="text-lg font-bold text-[#1D1D1F]">GPS Entry</h1>
          <p className="text-[11px] text-[#4F493C]">Saved directly to Google Sheets</p>
        </div>
        <button
          type="button"
          onClick={loadFromSheet}
          className="w-9 h-9 rounded-full bg-[#F6F1E4] border border-[#CFC2A3] flex items-center justify-center text-[#1D1D1F] hover:border-[#1D1D1F] transition"
          title="Refresh from Google Sheet"
        >
          <RefreshCw size={15} className={loadingList ? 'animate-spin' : ''} />
        </button>
      </div>

      {!SHEETS_GPS_URL && (
        <div className="rounded-xl bg-amber-50 border border-amber-300 px-3 py-2.5 text-xs font-semibold text-amber-900">
          GPS Google Sheet Web App URL is not connected yet. Deploy the Apps Script and send the URL to connect it.
        </div>
      )}

      <form onSubmit={handleSubmit} className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-3.5">
        <div className="flex items-center gap-2 text-sm font-bold text-[#1D1D1F]">
          <Radio size={16} /> Register Cycle &amp; GPS
        </div>

        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4F493C] mb-1">Cycle No.</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={cycleNo}
              onChange={e => { setCycleNo(e.target.value); setSaveErr(''); setSaveMsg(''); }}
              placeholder="e.g. 102"
              className={`flex-1 rounded-xl px-3 py-2.5 text-sm font-semibold text-[#1D1D1F] outline-none border ${
                cycleDuplicate ? 'bg-red-50 border-red-500' : 'bg-[#EAE0C8] border-[#CFC2A3] focus:border-[#1D1D1F]'
              }`}
            />
            <button
              type="button"
              onClick={() => setScanField('cycle')}
              className="px-3.5 rounded-xl bg-[#1D1D1F] text-[#F6F1E4] text-xs font-semibold flex items-center gap-1"
            >
              <ScanLine size={14} /> Scan
            </button>
          </div>
          {cycleDuplicate && (
            <div className="mt-1.5 rounded-lg bg-red-50 border border-red-300 px-2.5 py-1.5 text-xs font-semibold text-red-700 flex items-center gap-1.5">
              <AlertTriangle size={14} className="shrink-0" />
              Already added! Cycle #{cycleDuplicate.cycleNo} already has GPS {cycleDuplicate.gpsNo} (S.N. {cycleDuplicate.sn}).
            </div>
          )}
        </div>

        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-[#4F493C] mb-1">GPS No.</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={gpsNo}
              onChange={e => { setGpsNo(e.target.value); setSaveErr(''); setSaveMsg(''); }}
              placeholder="e.g. 86420105..."
              className={`flex-1 rounded-xl px-3 py-2.5 text-sm font-semibold text-[#1D1D1F] outline-none border ${
                gpsDuplicate ? 'bg-red-50 border-red-500' : 'bg-[#EAE0C8] border-[#CFC2A3] focus:border-[#1D1D1F]'
              }`}
            />
            <button
              type="button"
              onClick={() => setScanField('gps')}
              className="px-3.5 rounded-xl bg-[#1D1D1F] text-[#F6F1E4] text-xs font-semibold flex items-center gap-1"
            >
              <ScanLine size={14} /> Scan
            </button>
          </div>
          {gpsDuplicate && (
            <div className="mt-1.5 rounded-lg bg-red-50 border border-red-300 px-2.5 py-1.5 text-xs font-semibold text-red-700 flex items-center gap-1.5">
              <AlertTriangle size={14} className="shrink-0" />
              Already added! GPS {gpsDuplicate.gpsNo} is already on Cycle #{gpsDuplicate.cycleNo} (S.N. {gpsDuplicate.sn}).
            </div>
          )}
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
          disabled={submitting || !!cycleDuplicate || !!gpsDuplicate}
          className="w-full py-3 rounded-xl bg-[#1D1D1F] text-[#F6F1E4] text-sm font-bold hover:bg-black disabled:opacity-50 transition"
        >
          {submitting ? 'Saving to Sheet...' : 'Save GPS Entry'}
        </button>
      </form>

      {/* Live Saved GPS List from Sheet */}
      <div className="rounded-2xl bg-[#F6F1E4] border border-[#CFC2A3] p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#1D1D1F]">Saved in Sheet ({records.length})</h2>
        </div>
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#4F493C]" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search Cycle No. or GPS No..."
            className="w-full pl-8 pr-3 py-2 rounded-xl bg-[#EAE0C8] border border-[#CFC2A3] text-xs text-[#1D1D1F] outline-none"
          />
        </div>
        {loadingList ? (
          <p className="text-xs text-[#4F493C] py-2">Loading from Google Sheet...</p>
        ) : filteredRecords.length === 0 ? (
          <p className="text-xs text-[#4F493C] py-2">No GPS entries saved yet.</p>
        ) : (
          <div className="max-h-72 overflow-y-auto divide-y divide-[#CFC2A3]/60">
            <div className="grid grid-cols-[44px_80px_1fr] py-1.5 text-[10px] font-bold uppercase text-[#4F493C]">
              <span>S.N.</span><span>Cycle No.</span><span>GPS No.</span>
            </div>
            {filteredRecords.slice(0, 50).map((r, i) => (
              <div key={`${r.sn}-${r.cycleNo}-${i}`} className="grid grid-cols-[44px_80px_1fr] py-2 text-xs text-[#1D1D1F] font-mono">
                <span className="text-[#4F493C]">{r.sn}</span>
                <span className="font-bold">#{r.cycleNo}</span>
                <span className="truncate">{r.gpsNo}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
