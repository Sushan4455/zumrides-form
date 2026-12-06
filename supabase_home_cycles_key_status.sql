-- Optional migration: Add key_status column to home_cycles table
-- Note: Tomorrow's "Check Key Place" notifications work immediately even without running this,
-- because pending reminders sync via the existing schedule_overrides table.
-- Running this also stores key_status ('key_taken' or 'key_placed') directly on home_cycles rows.

ALTER TABLE home_cycles
ADD COLUMN IF NOT EXISTS key_status TEXT;

DROP POLICY IF EXISTS "Allow anonymous update on home_cycles" ON home_cycles;
CREATE POLICY "Allow anonymous update on home_cycles"
ON home_cycles FOR UPDATE
TO anon
USING (true)
WITH CHECK (true);
