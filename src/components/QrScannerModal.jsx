import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { X, ImagePlus, Loader2, Camera, RefreshCw, QrCode, Type } from 'lucide-react';
import { readIdFromImageWithAI } from '../utils/ai';

// Every format html5-qrcode can read: QR, Data Matrix, Aztec, PDF417 and 1D barcodes (Code 128/39/93, EAN, UPC, ITF, Codabar...)
const ALL_FORMATS = Object.values(Html5QrcodeSupportedFormats).filter(v => typeof v === 'number');

// Turns a scanned value into a clean ID.
// Battery stickers often encode a URL or JSON instead of the plain number.
export function extractIdFromScan(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';

  // JSON payload: {"id":"BAT-25"} / {"battery":"25"}
  if (text.startsWith('{')) {
    try {
      const obj = JSON.parse(text);
      const key = Object.keys(obj).find(k => /^(battery_?id|battery|bat|cycle_?id|cycle|serial|sn|id|code)$/i.test(k));
      if (key && obj[key] != null) return String(obj[key]).trim();
    } catch { /* not JSON */ }
  }

  // URL payload: https://x.com/battery/BAT-25 or ?id=25
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      for (const p of ['battery_id', 'battery', 'bat', 'cycle_id', 'cycle', 'serial', 'sn', 'id', 'code']) {
        const v = url.searchParams.get(p);
        if (v) return v.trim();
      }
      const segments = url.pathname.split('/').filter(Boolean);
      if (segments.length) return decodeURIComponent(segments[segments.length - 1]).trim();
    } catch { /* not a URL */ }
  }

  // "Battery: 25" / "Battery No# 25" (plain codes like "BAT-25" are kept as-is)
  const labelled = text.match(/^(?:battery|bat|cycle|serial|sn|id)\s*(?:no\.?|number)?\s*[:=#]\s*([A-Za-z0-9-]+)\s*$/i);
  if (labelled) return labelled[1];

  return text;
}

function fileToResizedDataUrl(file, maxDim = 1280) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.onerror = () => reject(new Error('Could not read photo'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

export default function QrScannerModal({
  open,
  title = 'Scan Code',
  fieldType = 'battery',
  defaultMode = 'label', // 'label' reads printed ID like BAT-119; 'qr' scans QR/barcode
  onClose,
  onScan
}) {
  const regionId = useRef(`qr-region-${Math.random().toString(36).slice(2)}`).current;
  const scannerRef = useRef(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const handledRef = useRef(false);
  const fileInputRef = useRef(null);

  const [scanMode, setScanMode] = useState(defaultMode);
  const [status, setStatus] = useState('starting'); // starting | scanning | reading | error
  const [errorMsg, setErrorMsg] = useState('');
  const [cameras, setCameras] = useState([]);
  const [cameraIdx, setCameraIdx] = useState(-1); // -1 = rear camera by facingMode

  useEffect(() => {
    if (open) setScanMode(defaultMode);
  }, [open, defaultMode]);

  const stopAll = async () => {
    const s = scannerRef.current;
    if (s) {
      try { if (s.isScanning) await s.stop(); } catch { /* already stopped */ }
      try { s.clear(); } catch { /* ignore */ }
      scannerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  const finish = async (idValue, rawText = idValue) => {
    if (handledRef.current) return;
    handledRef.current = true;
    if (navigator.vibrate) navigator.vibrate(80);
    await stopAll();
    onScan(idValue, rawText);
    onClose();
  };

  useEffect(() => {
    if (!open) {
      stopAll();
      return undefined;
    }
    handledRef.current = false;
    let cancelled = false;

    const start = async () => {
      await stopAll();
      setStatus('starting');
      setErrorMsg('');

      if (!window.isSecureContext) {
        setStatus('error');
        setErrorMsg('Camera needs a secure (https) connection. Use "Scan from Photo" below instead.');
        return;
      }

      if (scanMode === 'label') {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 1280 } },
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
          setStatus('scanning');
        } catch (err) {
          if (cancelled) return;
          setStatus('error');
          const msg = String(err?.message || err || '');
          setErrorMsg(
            /permission|notallowed/i.test(msg)
              ? 'Camera permission was denied. Allow camera access or use "Scan from Photo".'
              : 'Camera unavailable. Use "Scan from Photo" below.'
          );
        }
        return;
      }

      // QR / Barcode auto-scan mode
      try {
        const scanner = new Html5Qrcode(regionId, {
          formatsToSupport: ALL_FORMATS,
          useBarCodeDetectorIfSupported: true,
          verbose: false
        });
        scannerRef.current = scanner;

        const cameraConfig = cameraIdx >= 0 && cameras[cameraIdx]
          ? { deviceId: { exact: cameras[cameraIdx].id } }
          : { facingMode: 'environment' };

        await scanner.start(
          cameraConfig,
          {
            fps: 12,
            qrbox: (w, h) => {
              const size = Math.floor(Math.min(w, h) * 0.75);
              return { width: Math.min(Math.floor(w * 0.9), Math.floor(size * 1.3)), height: size };
            },
            aspectRatio: 1.0
          },
          (decodedText) => { finish(extractIdFromScan(decodedText), decodedText); },
          () => { /* no code in this frame */ }
        );
        if (cancelled) { await stopAll(); return; }
        setStatus('scanning');

        if (cameras.length === 0) {
          Html5Qrcode.getCameras().then(list => { if (!cancelled) setCameras(list || []); }).catch(() => {});
        }
      } catch (err) {
        if (cancelled) return;
        setStatus('error');
        const msg = String(err?.message || err || '');
        setErrorMsg(
          /permission|notallowed/i.test(msg)
            ? 'Camera permission was denied. Allow camera access or use "Scan from Photo".'
            : /notfound|no camera|overconstrained/i.test(msg)
            ? 'No camera found on this device. Use "Scan from Photo" instead.'
            : 'Could not start the camera. Use "Scan from Photo" instead.'
        );
      }
    };

    start();
    return () => {
      cancelled = true;
      stopAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scanMode, cameraIdx]);

  const handleCaptureLabel = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || status === 'reading') return;
    setStatus('reading');
    setErrorMsg('');
    try {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(vw, vh));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vw * scale));
      canvas.height = Math.max(1, Math.round(vh * scale));
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      const id = await readIdFromImageWithAI(dataUrl, fieldType);
      await finish(id, id);
    } catch (err) {
      setStatus('scanning');
      setErrorMsg(err?.message || 'Could not read ID. Hold closer and try again.');
    }
  };

  const scanFileForCode = async (file) => {
    const fileScanner = new Html5Qrcode(`${regionId}-file`, {
      formatsToSupport: ALL_FORMATS,
      useBarCodeDetectorIfSupported: true,
      verbose: false
    });
    try {
      const text = await fileScanner.scanFile(file, false);
      return text;
    } finally {
      try { fileScanner.clear(); } catch { /* ignore */ }
    }
  };

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg('');

    if (scanMode === 'label') {
      setStatus('reading');
      try {
        const dataUrl = await fileToResizedDataUrl(file);
        const id = await readIdFromImageWithAI(dataUrl, fieldType);
        await finish(id, id);
      } catch (aiErr) {
        try {
          const text = await scanFileForCode(file);
          await finish(extractIdFromScan(text), text);
        } catch {
          setStatus('scanning');
          setErrorMsg(aiErr?.message || 'Could not read ID from that photo. Try again closer.');
        }
      }
      return;
    }

    await stopAll();
    setStatus('reading');
    try {
      const text = await scanFileForCode(file);
      await finish(extractIdFromScan(text), text);
    } catch {
      try {
        const dataUrl = await fileToResizedDataUrl(file);
        const id = await readIdFromImageWithAI(dataUrl, fieldType);
        await finish(id, id);
      } catch (aiErr) {
        setStatus('error');
        setErrorMsg(aiErr?.message || 'No QR code or readable ID found in that photo.');
      }
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[100] bg-black/80 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-4 pb-6">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-base font-semibold text-gray-900 flex items-center gap-2">
            <Camera size={18} /> {title}
          </h3>
          <button
            type="button"
            onClick={async () => { await stopAll(); onClose(); }}
            className="p-2 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-700"
            aria-label="Close scanner"
          >
            <X size={18} />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="grid grid-cols-2 gap-1.5 bg-gray-100 p-1 rounded-xl mb-3">
          <button
            type="button"
            onClick={() => setScanMode('label')}
            className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              scanMode === 'label' ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-500 hover:text-gray-900'
            }`}
          >
            <Type size={14} /> Battery / Label ID
          </button>
          <button
            type="button"
            onClick={() => setScanMode('qr')}
            className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              scanMode === 'qr' ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-500 hover:text-gray-900'
            }`}
          >
            <QrCode size={14} /> QR / Barcode
          </button>
        </div>

        <div className="relative w-full aspect-square bg-gray-900 rounded-2xl overflow-hidden">
          {scanMode === 'label' ? (
            <>
              <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
              {status === 'scanning' && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-[72%] h-[42%] border-2 border-emerald-400 rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                </div>
              )}
            </>
          ) : (
            <div id={regionId} className="w-full h-full [&_video]:object-cover [&_video]:w-full [&_video]:h-full" />
          )}

          {(status === 'starting' || status === 'reading') && (
            <div className="absolute inset-0 bg-black/55 flex flex-col items-center justify-center text-white text-sm gap-2">
              <Loader2 size={24} className="animate-spin" />
              {status === 'reading' ? 'Reading ID from sticker...' : 'Starting camera...'}
            </div>
          )}
          {status === 'error' && (
            <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-white/90 text-sm">
              {errorMsg}
            </div>
          )}
        </div>
        <div id={`${regionId}-file`} className="hidden" />

        {errorMsg && status !== 'error' && (
          <p className="text-xs text-red-600 font-medium text-center mt-2">{errorMsg}</p>
        )}

        <p className="text-xs text-gray-500 text-center mt-2.5">
          {scanMode === 'label'
            ? 'Center the sticker (e.g. BAT-119) inside the box and tap "Scan ID".'
            : 'Point the camera at a QR code or barcode to auto-scan.'}
        </p>

        <div className="flex gap-2 mt-3.5">
          {scanMode === 'label' && status !== 'error' && (
            <button
              type="button"
              disabled={status !== 'scanning'}
              onClick={handleCaptureLabel}
              className="flex-1 py-3 rounded-xl bg-gray-900 hover:bg-black text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Camera size={16} /> Scan ID
            </button>
          )}
          <button
            type="button"
            disabled={status === 'reading'}
            onClick={() => fileInputRef.current?.click()}
            className="flex-1 py-3 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-900 text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <ImagePlus size={16} /> From Photo
          </button>
          {scanMode === 'qr' && cameras.length > 1 && (
            <button
              type="button"
              onClick={() => setCameraIdx(i => (i + 1) % cameras.length)}
              className="px-4 py-3 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-900 text-sm font-semibold flex items-center justify-center gap-2"
              title="Switch camera"
            >
              <RefreshCw size={16} />
            </button>
          )}
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={handleFile}
        />
      </div>
    </div>
  );
}
