import React, { useState, useEffect, useMemo, useRef } from "react";
import { ClipboardList, MessageSquare, WifiOff, BellRing, CheckCircle2, KeyRound, ShieldCheck, Download, Volume2, X } from "lucide-react";
import TaskForm from "./components/TaskForm";
import FeedbackForm from "./components/FeedbackForm";
import OfflineCyclesForm from "./components/OfflineCyclesForm";
import AdminDashboard from "./components/AdminDashboard";
import { supabase } from "./supabaseClient";
import {
  getLocalDateKey,
  parseKeyTakenRow,
  isDueForKeyCheck,
  formatDateKeyLabel,
  getLocalKeyReminders,
  saveLocalKeyReminders,
  removeLocalKeyReminderByKey,
  parseAdminNotifyRow,
  playNotificationSound,
  unlockNotificationAudio,
  PUSH_SUB_PREFIX,
  buildPushSubType,
  urlBase64ToUint8Array
} from "./utils";
import { GEMINI_KEY_SETTING_PREFIX } from "./utils/ai";

function App() {
  const [isAdminView, setIsAdminView] = useState(() => window.location.pathname === '/admin');
  const [installPromptEvent, setInstallPromptEvent] = useState(null);
  const [showIosInstallHint, setShowIosInstallHint] = useState(false);
  const isIosBrowser = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isStandalone = window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true;
    return isIos && !isStandalone;
  }, []);
  const [selectedTask, setSelectedTask] = useState(null);
  const [staffName, setStaffName] = useState(() => localStorage.getItem('zum_staffName') || '');
  const [nameError, setNameError] = useState(false);
  const [postponements, setPostponements] = useState({ station: [], overall: [], manualStation: {}, manualOverall: {} });
  const [hiddenForms, setHiddenForms] = useState({});
  const [pendingKeyReminders, setPendingKeyReminders] = useState([]);
  const [resolvingKeyId, setResolvingKeyId] = useState(null);
  const [keyNoticeMsg, setKeyNoticeMsg] = useState('');
  const [adminNotices, setAdminNotices] = useState([]);
  const [pushStatus, setPushStatus] = useState(() => {
    if (typeof window === 'undefined' || !('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) {
      return 'unsupported';
    }
    return Notification.permission === 'granted' ? 'granted' : Notification.permission === 'denied' ? 'denied' : 'prompt';
  });
  const [dismissedNoticeIds, setDismissedNoticeIds] = useState(() => {
    try {
      const raw = localStorage.getItem('zum_dismissed_admin_notices');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const chimedNoticeIdsRef = useRef(new Set());

  useEffect(() => {
    try { localStorage.removeItem('zum_selectedTask'); } catch {}
  }, []);

  useEffect(() => {
    if (staffName) localStorage.setItem('zum_staffName', staffName);
  }, [staffName]);

  useEffect(() => {
    const onPopState = () => setIsAdminView(window.location.pathname === '/admin');
    const onBeforeInstallPrompt = (e) => {
      e.preventDefault();
      setInstallPromptEvent(e);
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    };
  }, []);

  const openAdmin = () => {
    setSelectedTask(null);
    setIsAdminView(true);
    if (window.location.pathname !== '/admin') {
      window.history.pushState({}, '', '/admin');
    }
  };

  const closeAdmin = () => {
    setIsAdminView(false);
    if (window.location.pathname === '/admin') {
      window.history.pushState({}, '', '/');
    }
  };

  const handleInstallApp = async () => {
    if (!installPromptEvent) return;
    installPromptEvent.prompt();
    try {
      await installPromptEvent.userChoice;
    } catch {}
    setInstallPromptEvent(null);
  };

  const syncPushSubscription = async (targetName, askPermission = false) => {
    const vapidKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY || '').trim();
    if (!vapidKey || !('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) {
      return;
    }
    try {
      if (askPermission) {
        setPushStatus('subscribing');
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') {
          setPushStatus(perm === 'denied' ? 'denied' : 'prompt');
          return;
        }
      } else if (Notification.permission !== 'granted') {
        return;
      }

      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidKey)
        });
      }
      const subJson = sub.toJSON ? sub.toJSON() : JSON.parse(JSON.stringify(sub));
      if (!subJson?.endpoint) return;

      const cleanStaff = (targetName || 'Staff').trim() || 'Staff';
      const newType = buildPushSubType(cleanStaff, subJson);
      const { data: existing } = await supabase
        .from('schedule_overrides')
        .select('id, type')
        .eq('date_key', 'PUSH_SUB');
      const matchingRows = (existing || []).filter(r => typeof r.type === 'string' && r.type.includes(subJson.endpoint));
      const alreadyExact = matchingRows.some(r => r.type === newType);
      if (!alreadyExact) {
        if (matchingRows.length > 0) {
          await supabase
            .from('schedule_overrides')
            .delete()
            .in('id', matchingRows.map(r => r.id));
        }
        await supabase
          .from('schedule_overrides')
          .insert([{ date_key: 'PUSH_SUB', type: newType }]);
      }
      setPushStatus('granted');
    } catch {
      setPushStatus(Notification.permission === 'granted' ? 'granted' : 'prompt');
    }
  };

  useEffect(() => {
    if (!isAdminView && pushStatus === 'granted') {
      syncPushSubscription(staffName, false);
    }
  }, [staffName, isAdminView, pushStatus]);

  useEffect(() => {
    const unlock = () => unlockNotificationAudio();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    // Only fetch for non-admin to avoid double fetching since AdminDashboard handles itself
    if (!isAdminView && !selectedTask) {
      const fetchPostponementsAndKeys = async () => {
        const todayKey = getLocalDateKey();
        try {
          const { data, error } = await supabase.from('schedule_overrides').select('*');
          if (error && error.code !== '42P01') throw error;
          if (data) {
            const st = data.filter(d => d.type === 'station').map(d => d.date_key);
            const ov = data.filter(d => d.type === 'overall').map(d => d.date_key);
            
            const manualSt = {};
            const manualOv = {};
            data.forEach(d => {
              if (d.type.startsWith('station:')) manualSt[d.date_key] = d.type.split(':')[1];
              if (d.type.startsWith('overall:')) manualOv[d.date_key] = d.type.split(':')[1];
            });
            const hiddenMap = {};
            data.forEach(d => {
              if (d.date_key === 'GLOBAL' && d.type.startsWith('setting:hide_')) {
                hiddenMap[d.type.split('setting:hide_')[1]] = true;
              }
              if (d.date_key === 'GLOBAL' && d.type.startsWith(GEMINI_KEY_SETTING_PREFIX)) {
                const remoteKey = d.type.slice(GEMINI_KEY_SETTING_PREFIX.length).trim();
                if (remoteKey) {
                  try { localStorage.setItem('zum_gemini_api_key', remoteKey); } catch (err) {}
                }
              }
            });
            setHiddenForms(hiddenMap);
            setPostponements({ station: st, overall: ov, manualStation: manualSt, manualOverall: manualOv });

            const allKeyReminders = data.map(parseKeyTakenRow).filter(Boolean);
            saveLocalKeyReminders(allKeyReminders);
            setPendingKeyReminders(allKeyReminders.filter(item => isDueForKeyCheck(item.dateKey, todayKey)));

            const parsedNotices = data
              .map(parseAdminNotifyRow)
              .filter(n => n && (n.dateKey === todayKey || n.dateKey === 'GLOBAL'));
            setAdminNotices(parsedNotices);
          }
        } catch (e) {
          console.log('Error fetching postponements:', e);
          const localDue = getLocalKeyReminders().filter(item => isDueForKeyCheck(item.dateKey, todayKey));
          setPendingKeyReminders(localDue);
        }
      };

      fetchPostponementsAndKeys();
      const pollId = setInterval(fetchPostponementsAndKeys, 20000);
      const channel = supabase
        .channel('staff-admin-notices')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'schedule_overrides' },
          () => { fetchPostponementsAndKeys(); }
        )
        .subscribe();

      return () => {
        clearInterval(pollId);
        supabase.removeChannel(channel);
      };
    }
  }, [selectedTask, isAdminView]);

  const visibleAdminNotices = useMemo(() => {
    const me = (staffName || '').trim().toLowerCase();
    return adminNotices
      .filter(n => {
        if (dismissedNoticeIds.includes(n.id)) return false;
        const target = (n.targetStaff || 'ALL').trim().toLowerCase();
        return target === 'all' || (me && target === me);
      })
      .sort((a, b) => Number(b.id) - Number(a.id));
  }, [adminNotices, dismissedNoticeIds, staffName]);

  useEffect(() => {
    if (visibleAdminNotices.length === 0) return;
    let hasNew = false;
    visibleAdminNotices.forEach(n => {
      if (!chimedNoticeIdsRef.current.has(n.id)) {
        chimedNoticeIdsRef.current.add(n.id);
        hasNew = true;
      }
    });
    if (hasNew) {
      playNotificationSound();
    }
  }, [visibleAdminNotices]);

  const handleDismissAdminNotice = async (notice) => {
    const nextDismissed = Array.from(new Set([...dismissedNoticeIds, notice.id]));
    setDismissedNoticeIds(nextDismissed);
    try { localStorage.setItem('zum_dismissed_admin_notices', JSON.stringify(nextDismissed.slice(-50))); } catch {}
    // If targeted specifically to this staff member, also clear it from Supabase
    if ((notice.targetStaff || '').trim().toLowerCase() !== 'all') {
      try {
        await supabase
          .from('schedule_overrides')
          .delete()
          .eq('date_key', notice.dateKey)
          .eq('type', notice.rawType);
      } catch {}
    }
  };

  const sortedPendingKeyReminders = useMemo(() => {
    const me = (staffName || '').trim().toLowerCase();
    if (!me) return [];
    return pendingKeyReminders
      .filter(r => (r.staffName || '').trim().toLowerCase() === me)
      .sort((a, b) => (a.dateKey < b.dateKey ? 1 : -1));
  }, [pendingKeyReminders, staffName]);

  const handleMarkKeyPlaced = async (reminder) => {
    const uniqueKey = `${reminder.dateKey}::${reminder.rawType}`;
    setResolvingKeyId(uniqueKey);
    try {
      await supabase
        .from('schedule_overrides')
        .delete()
        .eq('date_key', reminder.dateKey)
        .eq('type', reminder.rawType);
    } catch (e) {
      console.error('Error clearing key reminder:', e);
    }
    removeLocalKeyReminderByKey(reminder.dateKey, reminder.rawType);
    setPendingKeyReminders(prev => prev.filter(r => !(r.dateKey === reminder.dateKey && r.rawType === reminder.rawType)));
    setKeyNoticeMsg(`Key for Cycle #${reminder.cycleId} marked as placed / returned.`);
    setTimeout(() => setKeyNoticeMsg(''), 3000);
    setResolvingKeyId(null);
  };

  if (isAdminView) {
      return <AdminDashboard onExitAdmin={closeAdmin} />;
  }

  if (selectedTask && (staffName || selectedTask === 'home_cycle')) {
    return (
      <main className="min-h-[100dvh] bg-gray-50 px-3 py-4 sm:px-6 sm:py-12 flex justify-center">
        <div className="w-full max-w-md bg-transparent py-1 sm:py-4">
          {selectedTask === 'feedback' ? (
            <FeedbackForm staffName={staffName} onBack={() => setSelectedTask(null)} />
          ) : selectedTask === 'offline_cycles' ? (
            <OfflineCyclesForm staffName={staffName} onBack={() => setSelectedTask(null)} />
          ) : (
            <TaskForm taskType={selectedTask} staffName={staffName} onBack={() => setSelectedTask(null)} />
          )}
        </div>
      </main>
    );
  }

  const inspectionForms = [
    { key: 'routine', label: 'Routine', icon: ClipboardList, task: 'routine' },
    { key: 'pretask', label: 'Check List', icon: ClipboardList, task: 'pretask' },
    { key: 'overall', label: 'Overall', icon: ClipboardList, task: 'overall' },
    { key: 'maintenance', label: 'Maintenance', icon: ClipboardList, task: 'maintenance' },
    { key: 'battery_swap', label: 'Standard Battery Swap', icon: ClipboardList, task: 'battery_swap' },
    { key: 'home_battery_swap', label: 'Battery Swap', icon: ClipboardList, task: 'home_battery_swap' },
    { key: 'home_cycle', label: 'Home Cycle', icon: ClipboardList, task: 'home_cycle' },
    { key: 'battery_test', label: 'Battery Test', icon: ClipboardList, task: 'battery_test' },
  ].filter(form => !hiddenForms[form.key]);

  const toolForms = [
    { key: 'offline_cycles', label: 'Offline Cycles', icon: WifiOff, task: 'offline_cycles', isPrimary: true },
    { key: 'feedback', label: 'Cycle Feedback', icon: MessageSquare, task: 'feedback', isPrimary: false }
  ].filter(form => !hiddenForms[form.key]);

  const dynamicStaffSuggestions = [
    'Kabir', 'Laxman', 'Anish', 'Surya', 'Ram', 'Kiran', 'Dipesh', 'Sandesh', 'Anuj', 'Priyanshu', 'Bishal', 'Kushal'
  ];

  return (
    <main className="min-h-[100dvh] bg-gray-50 px-3 py-6 sm:px-6 sm:py-12 flex items-center justify-center">
      <section className="w-full max-w-md bg-transparent">
        <div className="flex flex-col gap-5 sm:gap-8">
          <h1 className="text-2xl font-semibold text-center text-gray-900">Zum Operations</h1>

          <div>
            <label className="block text-sm font-medium text-gray-500 mb-2">Your Name</label>
            <input 
              type="text"
              list="staff-names"
              placeholder="Select or type your name..."
              value={staffName} 
              onChange={(e) => { setStaffName(e.target.value); setNameError(false); }} 
              className={`w-full rounded-xl bg-gray-100 px-4 py-3.5 sm:py-4 text-base font-medium text-gray-900 outline-none focus:ring-2 focus:ring-black ${nameError ? 'border border-red-500' : 'border-none'}`}
            />
            <datalist id="staff-names">
              {dynamicStaffSuggestions.map(name => (
                <option key={name} value={name} />
              ))}
            </datalist>
            {nameError && <p className="text-red-500 text-sm mt-2 font-medium">Please select or type your name first!</p>}
          </div>

          {visibleAdminNotices.length > 0 && (
            <div className="flex flex-col gap-2.5">
              {visibleAdminNotices.map((notice) => (
                <div key={`${notice.dateKey}::${notice.rawType}`} className="rounded-2xl bg-gray-900 text-white p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 mt-0.5">
                        {notice.category === 'key_place' ? <KeyRound size={16} /> : <BellRing size={16} />}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold uppercase tracking-wider text-amber-400">
                          {notice.category === 'key_place' ? 'Key Place Reminder' : 'Home Cycle Update'}
                        </div>
                        <p className="text-sm font-medium text-white mt-0.5">{notice.message}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => playNotificationSound()}
                        className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition"
                        title="Play sound"
                      >
                        <Volume2 size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDismissAdminNotice(notice)}
                        className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition"
                        title="Dismiss"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 flex gap-2">
                    {notice.category === 'home_cycle' && (
                      <button
                        type="button"
                        onClick={() => {
                          handleDismissAdminNotice(notice);
                          setSelectedTask('home_cycle');
                        }}
                        className="flex-1 py-2 px-3 rounded-xl bg-white text-gray-900 text-xs font-semibold hover:bg-gray-100 transition"
                      >
                        Open Home Cycle
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDismissAdminNotice(notice)}
                      className="py-2 px-3 rounded-xl bg-white/15 text-white text-xs font-semibold hover:bg-white/25 transition"
                    >
                      Done
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {sortedPendingKeyReminders.length > 0 && (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4">
              <div className="flex items-start gap-2.5 mb-3">
                <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 mt-0.5">
                  <BellRing size={16} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-amber-950">Check Key Place</h2>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-200/80 text-amber-950">
                      {sortedPendingKeyReminders.length} pending
                    </span>
                  </div>
                  <p className="text-xs text-amber-800 mt-0.5">
                    Cycle key was taken on a previous day. Please check the key place and confirm once placed.
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                {sortedPendingKeyReminders.map((rem) => {
                  const remKey = `${rem.dateKey}::${rem.rawType}`;
                  const isMine = (staffName || '').trim().toLowerCase() === rem.staffName.toLowerCase();
                  return (
                    <div key={remKey} className="bg-white rounded-xl p-3 border border-amber-200/80 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <KeyRound size={13} className="text-amber-600 shrink-0" />
                          <span className="text-sm font-semibold text-gray-900">Cycle #{rem.cycleId}</span>
                          {isMine && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-900">
                              Your key
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-gray-500 mt-0.5 truncate">
                          {rem.staffName} • {formatDateKeyLabel(rem.dateKey)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={resolvingKeyId === remKey}
                        onClick={() => handleMarkKeyPlaced(rem)}
                        className="shrink-0 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition active:scale-95 disabled:opacity-50 flex items-center gap-1"
                      >
                        <CheckCircle2 size={14} />
                        {resolvingKeyId === remKey ? 'Saving...' : 'Key Placed'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {keyNoticeMsg && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-medium text-emerald-800 flex items-center gap-2">
              <CheckCircle2 size={15} className="shrink-0 text-emerald-600" />
              <span>{keyNoticeMsg}</span>
            </div>
          )}

          <div className="space-y-5 sm:space-y-6">
            
            {/* Section 1: Tasks */}
            {inspectionForms.length > 0 && (
              <div className="space-y-2.5 sm:space-y-3">
                <h2 className="text-xs font-bold text-gray-400 uppercase tracking-wider px-1">Inspections & Checkups</h2>
                <div className="grid grid-cols-2 gap-2.5 sm:gap-4">
                  {inspectionForms.map((form, index) => {
                    const Icon = form.icon;
                    const isLastOdd = (inspectionForms.length % 2 !== 0) && (index === inspectionForms.length - 1);
                    const hasKeyBadge = form.key === 'home_cycle' && sortedPendingKeyReminders.length > 0;
                    return (
                      <button
                        key={form.key}
                        onClick={() => {
                          if (!staffName) return setNameError(true);
                          setSelectedTask(form.task);
                        }}
                        className={`relative min-h-20 sm:min-h-28 rounded-2xl bg-gray-100 p-3 sm:p-5 text-gray-900 border-none transition hover:bg-gray-200 active:scale-[0.98] flex flex-col items-center justify-center gap-1.5 sm:gap-2 ${isLastOdd ? 'col-span-2' : 'col-span-1'}`}
                      >
                        {hasKeyBadge && (
                          <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500 text-white">
                            <KeyRound size={10} /> {sortedPendingKeyReminders.length}
                          </span>
                        )}
                        <Icon size={22} className="shrink-0" /> <span className="text-center text-xs sm:text-sm font-medium">{form.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Section 2: Tools & Feedback */}
            {toolForms.length > 0 && (
              <div className="space-y-2.5 sm:space-y-3">
                {toolForms.map((tool) => {
                  const Icon = tool.icon;
                  return (
                    <button
                      key={tool.key}
                      onClick={() => {
                        if (!staffName.trim()) return setNameError(true);
                        setSelectedTask(tool.task);
                      }}
                      className={tool.isPrimary 
                        ? "w-full min-h-12 sm:min-h-14 rounded-2xl bg-gray-900 px-4 sm:px-5 py-3.5 sm:py-4 text-white font-semibold border-none transition hover:bg-black active:scale-[0.99] flex items-center justify-center gap-2 text-sm sm:text-base"
                        : "w-full min-h-12 sm:min-h-14 rounded-2xl bg-gray-100 px-4 sm:px-5 py-3.5 sm:py-4 text-gray-900 font-semibold border-none transition hover:bg-gray-200 active:scale-[0.99] flex items-center justify-center gap-2 text-sm sm:text-base"
                      }
                    >
                      <Icon size={18} /> <span>{tool.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {inspectionForms.length === 0 && toolForms.length === 0 && (
              <div className="text-center py-8 text-gray-400 text-sm">
                No active forms available.
              </div>
            )}

          </div>

          <div className="pt-2 flex items-center justify-center flex-wrap gap-2.5 text-xs text-gray-400">
            <button
              type="button"
              onClick={openAdmin}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full hover:bg-gray-200/70 hover:text-gray-700 transition font-medium"
            >
              <ShieldCheck size={14} /> Admin Console
            </button>
            {pushStatus !== 'unsupported' && pushStatus !== 'denied' && import.meta.env.VITE_VAPID_PUBLIC_KEY && (
              <button
                type="button"
                disabled={pushStatus === 'subscribing'}
                onClick={() => syncPushSubscription(staffName, true)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full transition font-medium ${
                  pushStatus === 'granted'
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                }`}
              >
                <BellRing size={14} />
                {pushStatus === 'granted' ? 'Lock-Screen Alerts On' : pushStatus === 'subscribing' ? 'Enabling...' : 'Enable Alerts'}
              </button>
            )}
            {(installPromptEvent || isIosBrowser) && (
              <button
                type="button"
                onClick={installPromptEvent ? handleInstallApp : () => setShowIosInstallHint(v => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gray-200/80 text-gray-700 hover:bg-gray-300/80 transition font-medium"
              >
                <Download size={14} /> Install App
              </button>
            )}
          </div>
          {showIosInstallHint && (
            <div className="rounded-xl bg-gray-100 border border-gray-200 px-3.5 py-2.5 text-xs text-gray-700 text-center">
              On iPhone/iPad: tap the <strong>Share</strong> button in Safari, then tap <strong>Add to Home Screen</strong>.
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

export default App;
