#!/usr/bin/env python3
"""
Automatic sync: copies today's Routine Checkup cycles into Overall Checkup
in Supabase `tasks` table (deduplicated by cycle_id).

Usage:
  python3 scripts/sync_routine_to_overall.py          # run once
  python3 scripts/sync_routine_to_overall.py --watch  # run continuously every 15s
"""

import json
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

SUPABASE_URL = os.environ.get(
    "EXPO_PUBLIC_SUPABASE_URL",
    os.environ.get("VITE_SUPABASE_URL", "https://qgkcfckupnsqnltjlmwq.supabase.co"),
).rstrip("/")

SUPABASE_KEY = os.environ.get(
    "EXPO_PUBLIC_SUPABASE_ANON_KEY",
    os.environ.get("VITE_SUPABASE_ANON_KEY", "sb_publishable_ZfVrgJCYUtI9vXOWH285qQ_FKHdxiTz"),
)


def get_shift_window_iso():
    now = datetime.now().astimezone()
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    end = start + timedelta(days=1)
    return start.astimezone(timezone.utc).isoformat(), end.astimezone(timezone.utc).isoformat()


def supabase_request(path, method="GET", payload=None):
    url = f"{SUPABASE_URL}/rest/v1/{path}"
    headers = {
        "apikey": SUPABASE_KEY,
        "Authorization": f"Bearer {SUPABASE_KEY}",
        "Content-Type": "application/json",
        "Prefer": "return=representation",
    }
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else []


def sync_once():
    start_iso, end_iso = get_shift_window_iso()
    query = urllib.parse.urlencode(
        [
            ("select", "cycle_id,task_type,condition,issue,staff_name,parts_checked,odometer"),
            ("created_at", f"gte.{start_iso}"),
            ("created_at", f"lt.{end_iso}"),
        ]
    )
    rows = supabase_request(f"tasks?{query}")

    existing_overall = set()
    routine_rows = []
    for row in rows:
        t = row.get("task_type")
        cid = str(row.get("cycle_id") or "").strip().lstrip("#").lower()
        if not cid:
            continue
        if t == "Overall Checkup":
            existing_overall.add(cid)
        elif t == "Routine Checkup":
            routine_rows.append((cid, row))

    to_insert = []
    seen = set(existing_overall)
    for cid, row in routine_rows:
        if cid in seen:
            continue
        seen.add(cid)
        to_insert.append(
            {
                "task_type": "Overall Checkup",
                "cycle_id": str(row.get("cycle_id") or "").strip().lstrip("#"),
                "condition": row.get("condition") or "good",
                "issue": row.get("issue") or "",
                "staff_name": row.get("staff_name") or "Staff",
                "parts_checked": row.get("parts_checked") or "",
                "odometer": row.get("odometer") or "",
            }
        )

    if to_insert:
        supabase_request("tasks", method="POST", payload=to_insert)
        print(f"[{datetime.now().strftime('%H:%M:%S')}] Synced {len(to_insert)} routine cycle(s) into Overall Checkup.")
    else:
        print(f"[{datetime.now().strftime('%H:%M:%S')}] Already in sync (0 new routine cycles).")


if __name__ == "__main__":
    watch = "--watch" in sys.argv
    if watch:
        print("Watching Routine Checkup -> Overall Checkup every 15s (Ctrl+C to stop)...")
        while True:
            try:
                sync_once()
            except Exception as exc:
                print(f"Sync error: {exc}")
            time.sleep(15)
    else:
        sync_once()
