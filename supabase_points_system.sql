-- ============================================================
-- Zum Operations: Fair Staff Points System (Text-Based Ledger)
-- Run this once in Supabase -> SQL Editor -> New Query -> Run
-- ============================================================

-- 1. Editable Points & Rules Settings (single row id = 1)
CREATE TABLE IF NOT EXISTS public.points_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  routine_pts NUMERIC NOT NULL DEFAULT 1,
  battery_test_pts NUMERIC NOT NULL DEFAULT 2,
  gps_install_pts NUMERIC NOT NULL DEFAULT 5,
  repair_min_pts NUMERIC NOT NULL DEFAULT 3,
  repair_max_pts NUMERIC NOT NULL DEFAULT 8,
  other_work_pts_per_hr NUMERIC NOT NULL DEFAULT 3,
  diagnosis_pts NUMERIC NOT NULL DEFAULT 2,
  wrong_all_good_penalty NUMERIC NOT NULL DEFAULT 2,
  leader_monthly_budget NUMERIC NOT NULL DEFAULT 50,
  min_days_for_reward INTEGER NOT NULL DEFAULT 15,
  recheck_sample_pct INTEGER NOT NULL DEFAULT 5,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.points_settings (id) VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- 2. Immutable Append-Only Points Ledger (NEVER edit totals directly)
CREATE TABLE IF NOT EXISTS public.points_ledger (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  work_date TEXT NOT NULL,
  staff_name TEXT NOT NULL,
  cycle_id TEXT DEFAULT '',
  task_type TEXT NOT NULL, -- routine | battery_test | gps_install | repair | diagnosis | other_work | leader_bonus | wrong_all_good_reversal | wrong_all_good_penalty | dispute_reversal
  proof_text TEXT DEFAULT '',
  points NUMERIC NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'approved', -- pending | approved | reversed
  reason TEXT DEFAULT '',
  actor_name TEXT DEFAULT '',
  ref_entry_id BIGINT REFERENCES public.points_ledger(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_points_ledger_work_date ON public.points_ledger (work_date);
CREATE INDEX IF NOT EXISTS idx_points_ledger_staff ON public.points_ledger (staff_name);
CREATE INDEX IF NOT EXISTS idx_points_ledger_cycle_date ON public.points_ledger (cycle_id, work_date);

-- 3. Other Assigned Work Tasks (~3 pts/hr, created & closed by Leader)
CREATE TABLE IF NOT EXISTS public.work_tasks (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  work_date TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  assigned_staff TEXT NOT NULL,
  created_by TEXT NOT NULL,
  estimated_hours NUMERIC DEFAULT 1,
  actual_hours NUMERIC DEFAULT 0,
  points_awarded NUMERIC DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open', -- open | closed
  completion_note TEXT DEFAULT ''
);

-- 4. Staff Point Disputes (text-based)
CREATE TABLE IF NOT EXISTS public.point_disputes (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  ledger_entry_id BIGINT NOT NULL REFERENCES public.points_ledger(id) ON DELETE CASCADE,
  staff_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open | upheld | overturned
  resolved_by TEXT DEFAULT '',
  resolution_note TEXT DEFAULT ''
);

-- 5. Daily 5% Random Leader Rechecks
CREATE TABLE IF NOT EXISTS public.leader_rechecks (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  recheck_date TEXT NOT NULL,
  cycle_id TEXT NOT NULL,
  original_ledger_id BIGINT REFERENCES public.points_ledger(id) ON DELETE SET NULL,
  original_staff TEXT NOT NULL,
  checked_by TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', -- pending | passed | issue_found
  notes TEXT DEFAULT ''
);

-- 6. Staff Attendance (absent / approved_leave excluded from days worked)
CREATE TABLE IF NOT EXISTS public.staff_attendance (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  work_date TEXT NOT NULL,
  staff_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'worked', -- worked | absent | approved_leave
  note TEXT DEFAULT '',
  marked_by TEXT DEFAULT ''
);

-- Enable RLS with open app policies (matches existing Zum tables)
ALTER TABLE public.points_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.points_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.point_disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leader_rechecks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_attendance ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['points_settings','points_ledger','work_tasks','point_disputes','leader_rechecks','staff_attendance']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "allow_all_select_%s" ON public.%I', tbl, tbl);
    EXECUTE format('DROP POLICY IF EXISTS "allow_all_insert_%s" ON public.%I', tbl, tbl);
    EXECUTE format('DROP POLICY IF EXISTS "allow_all_update_%s" ON public.%I', tbl, tbl);
    EXECUTE format('DROP POLICY IF EXISTS "allow_all_delete_%s" ON public.%I', tbl, tbl);
    EXECUTE format('CREATE POLICY "allow_all_select_%s" ON public.%I FOR SELECT USING (true)', tbl, tbl);
    EXECUTE format('CREATE POLICY "allow_all_insert_%s" ON public.%I FOR INSERT WITH CHECK (true)', tbl, tbl);
    EXECUTE format('CREATE POLICY "allow_all_update_%s" ON public.%I FOR UPDATE USING (true) WITH CHECK (true)', tbl, tbl);
    EXECUTE format('CREATE POLICY "allow_all_delete_%s" ON public.%I FOR DELETE USING (true)', tbl, tbl);
  END LOOP;
END $$;
