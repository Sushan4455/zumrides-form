import React, { useEffect, useRef, useState } from 'react';
import {
  Camera, ImagePlus, X, RotateCw, Trash2, Sparkles, Loader2,
  Check, Plus, RefreshCw, SlidersHorizontal, ArrowLeft, FileText
} from 'lucide-react';
import { extractAssignmentsFromImagesWithAI, getStoredGeminiApiKey } from '../utils/ai';

const MAX_DIM = 1600;

// Resize + apply CamScanner-style document enhancement (original | magic | bw) on an offscreen canvas
async function processPageImage(sourceDataUrl, { rotation = 0, filter = 'magic' } = {}) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const rot = ((rotation % 360) + 360) % 360;
      const swap = rot === 90 || rot === 270;
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      const scale = Math.min(1, MAX_DIM / Math.max(w, h));
      w = Math.max(1, Math.round(w * scale));
      h = Math.max(1, Math.round(h * scale));

      const canvas = document.createElement('canvas');
      canvas.width = swap ? h : w;
      canvas.height = swap ? w : h;
      const ctx = canvas.getContext('2d');

      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
      ctx.restore();

      if (filter === 'bw' || filter === 'magic') {
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = imgData.data;
        if (filter === 'bw') {
          // High-contrast CamScanner B&W document look: whitens paper, darkens ink
          for (let i = 0; i < d.length; i += 4) {
            const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
            const boosted = Math.min(255, Math.max(0, (lum - 128) * 1.65 + 145));
            d[i] = boosted;
            d[i + 1] = boosted;
            d[i + 2] = boosted;
          }
        } else {
          // Magic Color: gentle contrast + brightness lift for crisp readability
          for (let i = 0; i < d.length; i += 4) {
            d[i] = Math.min(255, Math.max(0, (d[i] - 128) * 1.25 + 138));
            d[i + 1] = Math.min(255, Math.max(0, (d[i + 1] - 128) * 1.25 + 138));
            d[i + 2] = Math.min(255, Math.max(0, (d[i + 2] - 128) * 1.25 + 138));
          }
        }
        ctx.putImageData(imgData, 0, 0);
      }

      resolve(canvas.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = sourceDataUrl;
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

export default function DocumentScanModal({
  open,
  onClose,
  knownStaff = [],
  geminiApiKey = '',
  onSaveGeminiKey,
  onLoadIntoForm,
  onAssignDirectly
}) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const fileInputRef = useRef(null);

  const [mode, setMode] = useState('camera'); // 'camera' | 'review' | 'results'
  const [cameraError, setCameraError] = useState('');
  const [facingMode, setFacingMode] = useState('environment');
  const [pages, setPages] = useState([]); // [{ id, rawDataUrl, dataUrl, rotation, filter }]
  const [activePageIdx, setActivePageIdx] = useState(0);

  const [isExtracting, setIsExtracting] = useState(false);
  const [extractError, setExtractError] = useState('');
  const [extractedRows, setExtractedRows] = useState([]);
  const [aiNotes, setAiNotes] = useState('');
  const [inlineKeyInput, setInlineKeyInput] = useState('');
  const [isAssigningNow, setIsAssigningNow] = useState(false);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      return undefined;
    }
    if (mode !== 'camera') {
      stopCamera();
      return undefined;
    }

    let cancelled = false;
    const startCamera = async () => {
      setCameraError('');
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setCameraError('Live camera needs HTTPS. Tap "Select Page(s)" below to take or choose photos.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode, width: { ideal: 1920 }, height: { ideal: 1440 } },
          audio: false
        });
        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (err) {
        if (cancelled) return;
        const msg = String(err?.message || err || '');
        setCameraError(
          /permission|notallowed/i.test(msg)
            ? 'Camera permission denied. Allow camera access or tap "Select Page(s)" below.'
            : 'Camera unavailable on this device. Tap "Select Page(s)" below to upload page photos.'
        );
      }
    };

    startCamera();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, mode, facingMode]);

  const handleClose = () => {
    stopCamera();
    setMode('camera');
    setPages([]);
    setActivePageIdx(0);
    setExtractedRows([]);
    setExtractError('');
    setAiNotes('');
    onClose();
  };

  const addProcessedPage = async (rawDataUrl) => {
    const processed = await processPageImage(rawDataUrl, { rotation: 0, filter: 'magic' });
    setPages(prev => {
      const next = [
        ...prev,
        { id: Date.now() + Math.random(), rawDataUrl, dataUrl: processed, rotation: 0, filter: 'magic' }
      ];
      setActivePageIdx(next.length - 1);
      return next;
    });
  };

  const handleCaptureFrame = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    const raw = canvas.toDataURL('image/jpeg', 0.92);
    if (navigator.vibrate) navigator.vibrate(50);
    await addProcessedPage(raw);
    setMode('review');
  };

  const handleSelectFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    for (const file of files) {
      try {
        const raw = await readFileAsDataUrl(file);
        await addProcessedPage(raw);
      } catch { /* ignore unreadable file */ }
    }
    setMode('review');
  };

  const updateActivePage = async (patch) => {
    const target = pages[activePageIdx];
    if (!target) return;
    const nextRotation = patch.rotation !== undefined ? patch.rotation : target.rotation;
    const nextFilter = patch.filter !== undefined ? patch.filter : target.filter;
    const updatedUrl = await processPageImage(target.rawDataUrl, {
      rotation: nextRotation,
      filter: nextFilter
    });
    setPages(prev =>
      prev.map((p, idx) =>
        idx === activePageIdx
          ? { ...p, rotation: nextRotation, filter: nextFilter, dataUrl: updatedUrl }
          : p
      )
    );
  };

  const removePage = (idx) => {
    setPages(prev => {
      const next = prev.filter((_, i) => i !== idx);
      if (next.length === 0) {
        setMode('camera');
        setActivePageIdx(0);
      } else {
        setActivePageIdx(Math.min(idx, next.length - 1));
      }
      return next;
    });
  };

  const handleRunAIExtract = async () => {
    setExtractError('');
    setIsExtracting(true);
    try {
      const activeKey = getStoredGeminiApiKey(inlineKeyInput || geminiApiKey);
      const result = await extractAssignmentsFromImagesWithAI(pages, knownStaff, activeKey);
      if (result.assignments.length === 0) {
        setExtractError('AI read the page(s) but could not find any staff + cycle pairs. Try a clearer photo or B&W filter.');
        setIsExtracting(false);
        return;
      }
      setExtractedRows(result.assignments.map((r, i) => ({ id: Date.now() + i, ...r })));
      setAiNotes(result.notes || '');
      setMode('results');
    } catch (err) {
      setExtractError(err?.message || 'Failed to scan page with AI.');
    } finally {
      setIsExtracting(false);
    }
  };

  const handleApplyToForm = () => {
    const valid = extractedRows.filter(r => r.staff.trim() && r.cycles.trim());
    if (valid.length === 0) return;
    onLoadIntoForm(valid);
    handleClose();
  };

  const handleDirectAssign = async () => {
    const valid = extractedRows.filter(r => r.staff.trim() && r.cycles.trim());
    if (valid.length === 0) return;
    setIsAssigningNow(true);
    try {
      await onAssignDirectly(valid);
      handleClose();
    } finally {
      setIsAssigningNow(false);
    }
  };

  if (!open) return null;

  const activePage = pages[activePageIdx];
  const hasApiKey = Boolean(getStoredGeminiApiKey(inlineKeyInput || geminiApiKey));

  return (
    <div className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden flex flex-col max-h-[94vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-black/[0.06] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            {mode !== 'camera' && (
              <button
                type="button"
                onClick={() => setMode(mode === 'results' ? 'review' : 'camera')}
                className="p-1.5 rounded-full bg-[#F5F5F7] hover:bg-[#E8E8ED] text-[#1D1D1F] transition"
                title="Back"
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <div>
              <h3 className="text-[16px] font-semibold text-[#1D1D1F] flex items-center gap-2">
                <FileText size={17} />
                {mode === 'camera'
                  ? 'Scan Assignment Page'
                  : mode === 'review'
                  ? `Review Scanned Pages (${pages.length})`
                  : `AI Extracted (${extractedRows.length} Staff)`}
              </h3>
              <p className="text-[11px] text-[#86868B]">
                {mode === 'camera'
                  ? 'Snap or select paper / notebook pages like CamScanner'
                  : mode === 'review'
                  ? 'Enhance contrast, add more pages, or extract with AI'
                  : 'Verify staff names & cycles before assigning'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-2 rounded-full bg-[#F5F5F7] hover:bg-[#E8E8ED] text-[#1D1D1F] transition"
            aria-label="Close scanner"
          >
            <X size={17} />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1">
          {mode === 'camera' && (
            <div className="flex flex-col gap-3.5">
              <div className="relative w-full aspect-[3/4] max-h-[52vh] bg-[#111] rounded-2xl overflow-hidden">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
                {/* CamScanner-style corner guides */}
                {!cameraError && (
                  <div className="pointer-events-none absolute inset-5 border border-white/25 rounded-xl">
                    <span className="absolute -top-0.5 -left-0.5 w-5 h-5 border-t-[3px] border-l-[3px] border-emerald-400 rounded-tl-md" />
                    <span className="absolute -top-0.5 -right-0.5 w-5 h-5 border-t-[3px] border-r-[3px] border-emerald-400 rounded-tr-md" />
                    <span className="absolute -bottom-0.5 -left-0.5 w-5 h-5 border-b-[3px] border-l-[3px] border-emerald-400 rounded-bl-md" />
                    <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 border-b-[3px] border-r-[3px] border-emerald-400 rounded-br-md" />
                  </div>
                )}
                {cameraError && (
                  <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-white/90 text-sm">
                    {cameraError}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 py-3 px-4 rounded-2xl bg-[#F5F5F7] hover:bg-[#E8E8ED] text-[#1D1D1F] text-sm font-semibold flex items-center justify-center gap-2 transition active:scale-[0.98]"
                >
                  <ImagePlus size={17} /> Select Page(s)
                </button>

                {!cameraError && (
                  <button
                    type="button"
                    onClick={handleCaptureFrame}
                    className="flex-1 py-3 px-4 rounded-2xl bg-[#1D1D1F] hover:bg-black text-white text-sm font-semibold flex items-center justify-center gap-2 transition active:scale-[0.98]"
                  >
                    <Camera size={17} /> Capture Page
                  </button>
                )}

                {!cameraError && (
                  <button
                    type="button"
                    onClick={() => setFacingMode(m => (m === 'environment' ? 'user' : 'environment'))}
                    className="p-3 rounded-2xl bg-[#F5F5F7] hover:bg-[#E8E8ED] text-[#1D1D1F] transition"
                    title="Switch camera"
                  >
                    <RefreshCw size={17} />
                  </button>
                )}
              </div>

              {pages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMode('review')}
                  className="w-full py-2.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-semibold hover:bg-emerald-100 transition"
                >
                  Continue with {pages.length} captured page{pages.length > 1 ? 's' : ''} →
                </button>
              )}
            </div>
          )}

          {mode === 'review' && activePage && (
            <div className="flex flex-col gap-3.5">
              {/* Preview */}
              <div className="relative bg-[#111] rounded-2xl overflow-hidden flex items-center justify-center max-h-[42vh]">
                <img
                  src={activePage.dataUrl}
                  alt={`Page ${activePageIdx + 1}`}
                  className="max-h-[42vh] w-auto object-contain"
                />
              </div>

              {/* CamScanner Filters & Rotate */}
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F5F5F7] p-2 rounded-2xl">
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-semibold text-[#86868B] px-2 flex items-center gap-1">
                    <SlidersHorizontal size={12} /> Scan:
                  </span>
                  {[
                    { id: 'magic', label: 'Magic Color' },
                    { id: 'bw', label: 'B&W Doc' },
                    { id: 'original', label: 'Original' }
                  ].map(f => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => updateActivePage({ filter: f.id })}
                      className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                        activePage.filter === f.id
                          ? 'bg-[#1D1D1F] text-white'
                          : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => updateActivePage({ rotation: (activePage.rotation + 90) % 360 })}
                    className="p-2 rounded-xl bg-white text-[#1D1D1F] hover:bg-black/[0.05] transition"
                    title="Rotate 90°"
                  >
                    <RotateCw size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => removePage(activePageIdx)}
                    className="p-2 rounded-xl bg-white text-red-600 hover:bg-red-50 transition"
                    title="Remove page"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              {/* Page Thumbnails + Add Page */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {pages.map((p, idx) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setActivePageIdx(idx)}
                    className={`relative shrink-0 w-14 h-16 rounded-xl overflow-hidden border-2 transition ${
                      idx === activePageIdx ? 'border-[#1D1D1F]' : 'border-transparent opacity-70 hover:opacity-100'
                    }`}
                  >
                    <img src={p.dataUrl} alt={`Page ${idx + 1}`} className="w-full h-full object-cover" />
                    <span className="absolute bottom-0.5 right-0.5 bg-black/75 text-white text-[9px] font-bold px-1 rounded">
                      {idx + 1}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setMode('camera')}
                  className="shrink-0 w-14 h-16 rounded-xl border border-dashed border-black/20 bg-[#F5F5F7] hover:bg-[#E8E8ED] flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold text-[#6E6E73]"
                >
                  <Camera size={15} />
                  <span>+ Cam</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="shrink-0 w-14 h-16 rounded-xl border border-dashed border-black/20 bg-[#F5F5F7] hover:bg-[#E8E8ED] flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold text-[#6E6E73]"
                >
                  <ImagePlus size={15} />
                  <span>+ File</span>
                </button>
              </div>

              {!hasApiKey && (
                <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col gap-2">
                  <label className="text-xs font-semibold text-amber-900">
                    Gemini API Key needed to read the scanned page:
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={inlineKeyInput}
                      onChange={(e) => setInlineKeyInput(e.target.value)}
                      placeholder="Paste Gemini API key..."
                      className="flex-1 px-3 py-2 rounded-xl bg-white border border-amber-300 text-xs text-[#1D1D1F] outline-none"
                    />
                    {inlineKeyInput.trim() && onSaveGeminiKey && (
                      <button
                        type="button"
                        onClick={() => onSaveGeminiKey(inlineKeyInput.trim())}
                        className="px-3 py-2 rounded-xl bg-amber-900 text-white text-xs font-semibold"
                      >
                        Save Key
                      </button>
                    )}
                  </div>
                </div>
              )}

              {extractError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  {extractError}
                </div>
              )}

              <button
                type="button"
                disabled={isExtracting}
                onClick={handleRunAIExtract}
                className="w-full py-3.5 rounded-2xl bg-[#1D1D1F] hover:bg-black text-white text-sm font-semibold flex items-center justify-center gap-2 transition active:scale-[0.99] disabled:opacity-50"
              >
                {isExtracting ? (
                  <>
                    <Loader2 size={17} className="animate-spin" /> Reading {pages.length} page{pages.length > 1 ? 's' : ''} with AI...
                  </>
                ) : (
                  <>
                    <Sparkles size={17} /> Extract Staff &amp; Cycles with AI
                  </>
                )}
              </button>
            </div>
          )}

          {mode === 'results' && (
            <div className="flex flex-col gap-3">
              {aiNotes && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  <span className="font-semibold">AI Note:</span> {aiNotes}
                </div>
              )}

              <div className="flex flex-col gap-2.5">
                {extractedRows.map((row) => (
                  <div key={row.id} className="grid grid-cols-12 gap-2 items-center bg-[#F5F5F7] p-2.5 rounded-2xl border border-black/[0.05]">
                    <div className="col-span-4">
                      <input
                        type="text"
                        list="admin-staff-suggestions"
                        value={row.staff}
                        onChange={(e) =>
                          setExtractedRows(prev => prev.map(r => (r.id === row.id ? { ...r, staff: e.target.value } : r)))
                        }
                        placeholder="Staff name"
                        className="w-full px-3 py-2 rounded-xl bg-white border border-black/[0.08] text-xs font-semibold text-[#1D1D1F] outline-none"
                      />
                    </div>
                    <div className="col-span-7">
                      <input
                        type="text"
                        value={row.cycles}
                        onChange={(e) =>
                          setExtractedRows(prev => prev.map(r => (r.id === row.id ? { ...r, cycles: e.target.value } : r)))
                        }
                        placeholder="e.g. 101, 55, 89"
                        className="w-full px-3 py-2 rounded-xl bg-white border border-black/[0.08] text-xs text-[#1D1D1F] outline-none"
                      />
                    </div>
                    <div className="col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setExtractedRows(prev => prev.filter(r => r.id !== row.id))}
                        className="p-1.5 text-[#86868B] hover:text-red-600 rounded-lg"
                        title="Remove"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setExtractedRows(prev => [...prev, { id: Date.now() + Math.random(), staff: '', cycles: '' }])}
                className="self-start px-3 py-1.5 rounded-full bg-[#F5F5F7] hover:bg-[#E8E8ED] text-xs font-semibold text-[#1D1D1F] flex items-center gap-1"
              >
                <Plus size={13} /> Add Row
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={handleApplyToForm}
                  className="py-3 px-4 rounded-2xl bg-[#F5F5F7] hover:bg-[#E8E8ED] text-[#1D1D1F] text-sm font-semibold transition"
                >
                  Load into Assigner
                </button>
                <button
                  type="button"
                  disabled={isAssigningNow}
                  onClick={handleDirectAssign}
                  className="py-3 px-4 rounded-2xl bg-[#1D1D1F] hover:bg-black text-white text-sm font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                >
                  <Check size={16} />
                  {isAssigningNow ? 'Assigning...' : `Assign All (${extractedRows.filter(r => r.staff.trim() && r.cycles.trim()).length})`}
                </button>
              </div>
            </div>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={handleSelectFiles}
        />
      </div>
    </div>
  );
}
