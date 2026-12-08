import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { X, ImagePlus, Loader2, Camera, RefreshCw } from 'lucide-react';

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

export default function QrScannerModal({ open, title = 'Scan Code', onClose, onScan }) {
  const regionId = useRef(`qr-region-${Math.random().toString(36).slice(2)}`).current;
  const scannerRef = useRef(null);
  const handledRef = useRef(false);
  const fileInputRef = useRef(null);
  const [status, setStatus] = useState('starting'); // starting | scanning | error
  const [errorMsg, setErrorMsg] = useState('');
  const [cameras, setCameras] = useState([]);
  const [cameraIdx, setCameraIdx] = useState(-1); // -1 = rear camera by facingMode

  const stopScanner = async () => {
    const s = scannerRef.current;
    if (!s) return;
    try {
      if (s.isScanning) await s.stop();
    } catch { /* already stopped */ }
    try { s.clear(); } catch { /* ignore */ }
  };

  const finish = async (rawText) => {
    if (handledRef.current) return;
    handledRef.current = true;
    if (navigator.vibrate) navigator.vibrate(80);
    await stopScanner();
    onScan(extractIdFromScan(rawText), rawText);
    onClose();
  };

  useEffect(() => {
    if (!open) return undefined;
    handledRef.current = false;
    let cancelled = false;

    const start = async () => {
      setStatus('starting');
      setErrorMsg('');
      if (!window.isSecureContext) {
        setStatus('error');
        setErrorMsg('Camera needs a secure (https) connection. Use "Scan from Photo" below instead.');
        return;
      }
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
              // Wider box helps long 1D barcodes on battery labels
              return { width: Math.min(Math.floor(w * 0.9), Math.floor(size * 1.3)), height: size };
            },
            aspectRatio: 1.0
          },
          (decodedText) => { finish(decodedText); },
          () => { /* no code in this frame */ }
        );
        if (cancelled) { await stopScanner(); return; }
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
            ? 'Camera permission was denied. Allow camera access in your browser settings, or use "Scan from Photo".'
            : /notfound|no camera|overconstrained/i.test(msg)
            ? 'No camera found on this device. Use "Scan from Photo" instead.'
            : 'Could not start the camera. Use "Scan from Photo" instead.'
        );
      }
    };

    start();
    return () => {
      cancelled = true;
      stopScanner();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, cameraIdx]);

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg('');
    await stopScanner();
    try {
      const fileScanner = new Html5Qrcode(`${regionId}-file`, {
        formatsToSupport: ALL_FORMATS,
        useBarCodeDetectorIfSupported: true,
        verbose: false
      });
      const text = await fileScanner.scanFile(file, false);
      try { fileScanner.clear(); } catch { /* ignore */ }
      finish(text);
    } catch {
      setStatus('error');
      setErrorMsg('No QR code or barcode found in that photo. Try again closer, with good light.');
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
            onClick={async () => { await stopScanner(); onClose(); }}
            className="p-2 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-700"
            aria-label="Close scanner"
          >
            <X size={18} />
          </button>
        </div>

        <div className="relative w-full aspect-square bg-gray-900 rounded-2xl overflow-hidden">
          <div id={regionId} className="w-full h-full [&_video]:object-cover [&_video]:w-full [&_video]:h-full" />
          {status === 'starting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-white/80 text-sm gap-2">
              <Loader2 size={22} className="animate-spin" /> Starting camera...
            </div>
          )}
          {status === 'error' && (
            <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-white/90 text-sm">
              {errorMsg}
            </div>
          )}
        </div>
        <div id={`${regionId}-file`} className="hidden" />

        <p className="text-xs text-gray-500 text-center mt-3">
          Point the camera at the QR code or barcode on the battery / cycle.
        </p>

        <div className="flex gap-2 mt-4">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex-1 py-3 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-900 text-sm font-semibold flex items-center justify-center gap-2"
          >
            <ImagePlus size={16} /> Scan from Photo
          </button>
          {cameras.length > 1 && (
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
