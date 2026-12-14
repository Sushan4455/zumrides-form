import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const webpush = require('web-push');

const PUSH_SUB_PREFIX = 'push_sub:';

function parsePushSubRow(row) {
  if (!row || typeof row.type !== 'string' || !row.type.startsWith(PUSH_SUB_PREFIX)) {
    return null;
  }
  const rest = row.type.slice(PUSH_SUB_PREFIX.length);
  const firstColon = rest.indexOf(':');
  if (firstColon < 0) return null;
  const rawStaff = rest.slice(0, firstColon);
  const rawJson = rest.slice(firstColon + 1);
  let staffName = rawStaff;
  try { staffName = decodeURIComponent(rawStaff); } catch {}
  try {
    const subscription = JSON.parse(rawJson);
    if (!subscription || !subscription.endpoint) return null;
    return { id: row.id, staffName: (staffName || '').trim(), subscription };
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const publicKey = (process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:admin@zumrides.com').trim();
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const supabaseKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  if (!publicKey || !privateKey) {
    return res.status(500).json({
      error: 'VAPID keys are not configured. Set VITE_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in Vercel Environment Variables.'
    });
  }
  if (!supabaseUrl || !supabaseKey) {
    return res.status(500).json({ error: 'Supabase URL/key not configured on server.' });
  }

  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);

    const {
      title = 'Zum Operations',
      body = 'Please check Zum Operations.',
      category = 'general',
      targetStaff = 'ALL',
      url = '/'
    } = req.body || {};
    const subRes = await fetch(
      `${supabaseUrl}/rest/v1/schedule_overrides?date_key=eq.PUSH_SUB&select=id,type`,
      {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`
        }
      }
    );

    if (!subRes.ok) {
      const errText = await subRes.text();
      return res.status(500).json({ error: `Failed to fetch push subscriptions: ${errText}` });
    }

    const rows = await subRes.json();
    const targetLower = String(targetStaff || 'ALL').trim().toLowerCase();

    // Deduplicate by endpoint, keeping only matching staff (or all when targetStaff === 'ALL')
    const byEndpoint = new Map();
    for (const row of rows || []) {
      const parsed = parsePushSubRow(row);
      if (!parsed) continue;
      if (targetLower !== 'all' && parsed.staffName.toLowerCase() !== targetLower) continue;
      byEndpoint.set(parsed.subscription.endpoint, parsed);
    }

    const targets = Array.from(byEndpoint.values());
    const payload = JSON.stringify({ title, body, category, url });

    let sent = 0;
    let failed = 0;
    const expiredIds = [];

    await Promise.all(
      targets.map(async (item) => {
        try {
          await webpush.sendNotification(item.subscription, payload);
          sent += 1;
        } catch (err) {
          failed += 1;
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            expiredIds.push(item.id);
          }
        }
      })
    );

    if (expiredIds.length > 0) {
      await fetch(
        `${supabaseUrl}/rest/v1/schedule_overrides?id=in.(${expiredIds.join(',')})`,
        {
          method: 'DELETE',
          headers: {
            apikey: supabaseKey,
            Authorization: `Bearer ${supabaseKey}`
          }
        }
      ).catch(() => {});
    }

    return res.status(200).json({ sent, failed, totalTargets: targets.length });
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Push send failed' });
  }
}
