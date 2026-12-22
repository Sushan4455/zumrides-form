import { GoogleGenerativeAI } from '@google/generative-ai';
import { supabase } from '../supabaseClient';

export const DEFAULT_SCAN_API_KEY = (import.meta.env.VITE_SCAN_API_KEY || import.meta.env.VITE_GEMINI_API_KEY || '').trim();
export const DEFAULT_GEMINI_API_KEY = (import.meta.env.VITE_GEMINI_API_KEY || DEFAULT_SCAN_API_KEY).trim();
const GEMINI_MODELS = ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest'];
export const GEMINI_KEY_SETTING_PREFIX = 'setting:gemini_key:';

export const getStoredGeminiApiKey = (overrideKey = '') => {
  if (overrideKey && overrideKey.trim()) return overrideKey.trim();
  try {
    const saved = localStorage.getItem('zum_gemini_api_key');
    if (saved && saved.trim()) return saved.trim();
  } catch (e) {}
  return (import.meta.env.VITE_GEMINI_API_KEY || DEFAULT_GEMINI_API_KEY).trim();
};

export const syncGeminiApiKeyFromSupabase = async () => {
  try {
    const { data, error } = await supabase
      .from('schedule_overrides')
      .select('type')
      .eq('date_key', 'GLOBAL')
      .like('type', `${GEMINI_KEY_SETTING_PREFIX}%`)
      .limit(1);
    if (!error && data && data[0]?.type) {
      const key = data[0].type.slice(GEMINI_KEY_SETTING_PREFIX.length).trim();
      if (key) {
        try { localStorage.setItem('zum_gemini_api_key', key); } catch (e) {}
        return key;
      }
    }
  } catch (e) {}
  return getStoredGeminiApiKey();
};

export const saveGeminiApiKeyToSupabase = async (apiKey) => {
  const clean = String(apiKey || '').trim();
  try {
    await supabase
      .from('schedule_overrides')
      .delete()
      .eq('date_key', 'GLOBAL')
      .like('type', `${GEMINI_KEY_SETTING_PREFIX}%`);
    if (clean) {
      await supabase
        .from('schedule_overrides')
        .insert([{ date_key: 'GLOBAL', type: `${GEMINI_KEY_SETTING_PREFIX}${clean}` }]);
    }
  } catch (e) {}
};

const normalizeParts = (promptOrParts) => {
  if (Array.isArray(promptOrParts)) return promptOrParts;
  return [{ text: String(promptOrParts || '') }];
};

const callVertexOrGeminiRest = async (apiKey, modelName, promptOrParts) => {
  const endpoints = [
    `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`,
    `https://aiplatform.googleapis.com/v1/publishers/google/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`
  ];

  const parts = normalizeParts(promptOrParts);
  let lastErr = null;
  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }]
        })
      });
      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`HTTP ${res.status}: ${errBody}`);
      }
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.filter(p => !p.thought).map(p => p.text || '').join('') || '';
      if (text.trim()) return text.trim();
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Gemini API request failed');
};

const generateWithFallback = async (apiKey, promptOrParts) => {
  const parts = normalizeParts(promptOrParts);
  let lastError = null;

  for (const modelName of GEMINI_MODELS) {
    try {
      return await callVertexOrGeminiRest(apiKey, modelName, parts);
    } catch (err) {
      lastError = err;
      try {
        const genAI = new GoogleGenerativeAI(apiKey);
        const model = genAI.getGenerativeModel({ model: modelName });
        const result = await model.generateContent(parts);
        const response = await result.response;
        const text = response.text().trim();
        if (text) return text;
      } catch (sdkErr) {
        lastError = sdkErr;
      }
    }
  }
  throw lastError || new Error('Unable to reach Gemini AI model.');
};

// Smart local fallback refiner if offline or API quota reached
const localSmartRefine = (rawText, style = 'professional') => {
  if (!rawText || !rawText.trim()) return rawText;
  let cleaned = rawText
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\bi\b/g, 'I');
  cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  if (!/[.!?]$/.test(cleaned)) cleaned += '.';

  if (/^no\s+pre[\s-]*task/i.test(cleaned)) {
    return 'Pre-task cross checks were not conducted during this shift as noted by operations.';
  }
  if (/^no\s+routine/i.test(cleaned)) {
    return 'No routine cycle checkup issues were recorded during this operational shift.';
  }
  if (style === 'concise') {
    return cleaned;
  }
  return cleaned;
};

export const refineTextWithAI = async (rawText, customApiKey = '', style = 'professional', sectionTitle = '') => {
  const API_KEY = getStoredGeminiApiKey(customApiKey);

  if (!rawText || !rawText.trim()) {
    return rawText;
  }

  const styleInstruction =
    style === 'grammar'
      ? 'Fix all grammar, spelling, punctuation, and awkward phrasing while keeping the original meaning and length.'
      : style === 'concise'
      ? 'Rewrite into a crisp, concise, and direct operational summary without unnecessary words.'
      : 'Rewrite into a highly professional, clear, and formal tone suitable for an executive operations report.';

  try {
    const prompt = `
You are an expert operational manager tasked with writing formal shift reports.
${sectionTitle ? `Section Title: "${sectionTitle}"` : ''}
${styleInstruction}
Keep all cycle IDs, staff names, numbers, and facts 100% accurate.

CRITICAL RULES:
1. ONLY output the rewritten text.
2. DO NOT add any conversational filler (e.g. "Here is the rewritten text", "Sure", "Certainly").
3. DO NOT complain about missing context or say "No data found". Even if the input is very short, rephrase it into a clean professional statement (e.g. "no pre task due to rain" -> "Pre-task cross checks were suspended due to adverse weather conditions.").
4. Do not invent or fabricate facts.

Raw Text:
"${rawText}"
    `;

    return await generateWithFallback(API_KEY, prompt);
  } catch (error) {
    console.warn('Falling back to smart local refiner:', error);
    return localSmartRefine(rawText, style);
  }
};

// Removes cycle ID lists from an individual staff summary line while keeping counts and the work done.
// e.g. "Routine checkups on 6 cycles (225, 89, 124...)" -> "Routine checkups on 6 cycles"
//      "Repaired cycle #249 and 101" -> "Repaired 2 cycles"
export const stripCycleIdsFromSummary = (line) => {
  if (!line) return line;
  let out = String(line);
  const idToken = '#?[A-Za-z]{0,4}-?\\d+[A-Za-z]?';
  const idList = `${idToken}(?:\\s*(?:,|;|/|&|and)\\s*${idToken})*(?:\\s*,?\\s*(?:\\.\\.\\.|…|etc\\.?))?`;

  // 1. Parenthesised ID lists: "(225, 89, 124...)" / "(Cycle 225, 89)" / "(IDs: 12, 14)"
  out = out.replace(new RegExp(`\\s*\\(\\s*(?:cycles?|ids?|cycle\\s*ids?)?\\s*:?\\s*${idList}\\s*\\)`, 'gi'), '');

  // 2. "cycle(s) #249, 101 and 55" -> "3 cycles"
  out = out.replace(new RegExp(`\\bcycles?\\s*(?:ids?\\s*)?(?:no\\.?\\s*)?:?\\s*(${idList})`, 'gi'), (match, ids) => {
    const count = (ids.match(/\d+/g) || []).length || 1;
    return `${count} cycle${count > 1 ? 's' : ''}`;
  });

  // 3. Leftover hash IDs: "#249"
  out = out.replace(/\s*#\d+[A-Za-z]?\b/g, '');

  // 4. Tidy whitespace / punctuation
  out = out
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,;.])/g, '$1')
    .replace(/([,;])\1+/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return out;
};

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const analyzeReportAndGenerateSummariesWithAI = async (reportSnapshot, customApiKey = '') => {
  const API_KEY = getStoredGeminiApiKey(customApiKey);

  const prompt = `
You are an executive operations analyst for Zum Operations.
Analyze the entire daily shift report data below and generate three professional sections.

The snapshot contains:
- "sections": every report section with its tables and free text ("text" / "paragraphs"). Text inside sections may have been WRITTEN MANUALLY BY THE ADMIN (e.g. station visit notes, extra work, remarks, other tasks).
- "adminNotes": notes the admin typed for specific sections (Station Visit, Extra Work & Remarks, Mechanical, custom sections, etc.). Treat these as real work records.
- "staffWorkLive": automatically counted work per staff member from submitted forms.
- "knownStaff": the list of staff names for this shift.

Generate:
1. "opening": The Opening / Executive Operations Summary. Summarize all operational activities, total checkups, issues, repairs, AND any admin-written activities (station visits, other tasks, remarks) in 2 clear, formal paragraphs.
2. "individual": The Individual Staff Work Summary as an array of strings, ONE entry per staff member, formatted "Name: what they did."
   - Include EVERY staff member who did any work — from tables, staffWorkLive, AND from admin-written text/adminNotes. If the admin wrote something like "Laxman went to the station" or "Anish handled battery delivery", that task MUST appear under that person (e.g. "Laxman: Completed the station visit; ...").
   - Merge all of a person's activities into their single line (routine checkups, pre-task, overall checkup, station visit, maintenance/repairs, battery swaps, home cycle, battery tests, and any other task written by the admin).
   - DO NOT list cycle IDs or battery IDs. No parentheses with ID numbers, no "#225", no "cycles 101, 55". Use counts only (e.g. "Completed routine checkups on 6 cycles and an overall checkup on 23 cycles.").
   - Keep each line short and focused purely on what that person did.
3. "closing": The Operational Closing Summary. Synthesize overall shift status, total activities and issues, follow-up action items, and a formal closing statement in 2 paragraphs.

Report Content Snapshot:
${JSON.stringify(reportSnapshot, null, 2)}

CRITICAL RULES:
1. Respond ONLY with a valid JSON object with keys: "opening" (string), "individual" (array of strings), and "closing" (string).
2. Do NOT wrap in markdown code fences (\`\`\`json). Output raw JSON only.
3. Base all numbers, staff names, and activities strictly on the snapshot. Do not invent work.
4. Ensure NO staff member who did work (including work only mentioned in admin-written text) is omitted from "individual".
5. "individual" lines must NOT contain any cycle IDs.
`;

  try {
    let text = await generateWithFallback(API_KEY, prompt);
    text = text.trim();
    if (text.startsWith('```json')) text = text.substring(7);
    else if (text.startsWith('```')) text = text.substring(3);
    if (text.endsWith('```')) text = text.substring(0, text.length - 3);
    const parsed = JSON.parse(text.trim());
    if (parsed && (parsed.opening || parsed.individual || parsed.closing)) {
      if (Array.isArray(parsed.individual)) {
        parsed.individual = parsed.individual.map(stripCycleIdsFromSummary).filter(Boolean);
      } else if (typeof parsed.individual === 'string') {
        parsed.individual = parsed.individual
          .split(/\n+/)
          .map(l => stripCycleIdsFromSummary(l.replace(/^[-*•]\s*/, '')))
          .filter(Boolean);
      }
      return parsed;
    }
  } catch (error) {
    console.warn('Gemini API unreachable, generating smart analytical summary from report DOM:', error);
  }

  // Deterministic intelligent analyzer fallback using the live report snapshot
  const staffMap = new Map(); // name -> ordered list of activity phrases
  const addActivity = (name, phrase) => {
    const n = String(name || '').trim();
    const p = stripCycleIdsFromSummary(String(phrase || '').trim().replace(/[.\s]+$/, ''));
    if (!n || !p || /^(—|grand\s*total|staff|not\s+assigned|none)$/i.test(n)) return;
    // Normalise to an existing name casing if present
    const existingKey = Array.from(staffMap.keys()).find(k => k.toLowerCase() === n.toLowerCase());
    const key = existingKey || n;
    if (!staffMap.has(key)) staffMap.set(key, []);
    const list = staffMap.get(key);
    if (!list.some(x => x.toLowerCase() === p.toLowerCase())) list.push(p);
  };

  let totalTableEntries = 0;
  let totalIssuesOrRepairs = 0;
  const activeSections = [];

  // 1. Counted work from submitted forms (already counts only)
  const staffWithLiveWork = new Set();
  (reportSnapshot.staffWorkLive || []).forEach(line => {
    const idxColon = line.indexOf(':');
    if (idxColon === -1) return;
    const sName = line.slice(0, idxColon).trim();
    line.slice(idxColon + 1).split(';').forEach(part => addActivity(sName, part));
    if (sName) staffWithLiveWork.add(sName.toLowerCase());
  });

  // 2. Tables: count rows per staff per section (no IDs) for staff not already covered above
  const tableCounts = new Map(); // name -> Map(section -> count)
  (reportSnapshot.sections || []).forEach(sec => {
    if (sec.isGeneratedSummary) return;
    const secClean = String(sec.title || '').replace(/^\d+[.)]\s*/, '');
    const tables = sec.tables || [];
    if (tables.length > 0 || (sec.text || '').trim()) activeSections.push(secClean);

    tables.forEach(tbl => {
      const headers = (tbl.headers || []).map(h => (h || '').toLowerCase());
      const staffColIdx = headers.findIndex(h => h.includes('staff') || h === 'name');
      const issueColIdx = headers.findIndex(h => h.includes('issue') || h.includes('repair') || h.includes('fix'));
      (tbl.rows || []).forEach(row => {
        totalTableEntries++;
        if (issueColIdx !== -1 && row[issueColIdx] && row[issueColIdx] !== '—' && !/^no\s+/i.test(row[issueColIdx])) {
          totalIssuesOrRepairs++;
        }
        const sName = staffColIdx !== -1 ? row[staffColIdx] : '';
        if (!sName || /^[\d,\s-]+$/.test(sName) || /grand\s*total/i.test(sName)) return;
        if (staffWithLiveWork.has(sName.trim().toLowerCase())) return;
        if (!tableCounts.has(sName)) tableCounts.set(sName, new Map());
        const m = tableCounts.get(sName);
        m.set(secClean, (m.get(secClean) || 0) + 1);
      });
    });
  });
  tableCounts.forEach((secMap, name) => {
    secMap.forEach((count, secName) => {
      addActivity(name, `${secName} — ${count} record${count > 1 ? 's' : ''}`);
    });
  });

  // 3. Admin-written text: attribute each sentence that mentions a staff member to that person
  const knownStaff = Array.from(new Set([
    ...(reportSnapshot.knownStaff || []),
    ...Array.from(staffMap.keys())
  ])).filter(Boolean);

  const adminTextBlocks = [
    ...(reportSnapshot.adminNotes || []).map(n => ({ section: n.section, text: n.text })),
    ...(reportSnapshot.sections || [])
      .filter(s => !s.isGeneratedSummary && (s.text || '').trim())
      .map(s => ({ section: s.title, text: s.text }))
  ];
  const seenSentences = new Set();
  adminTextBlocks.forEach(block => {
    const secClean = String(block.section || '').replace(/^\d+[.)]\s*/, '');
    const sentences = String(block.text || '')
      .split(/(?<=[.!?])\s+|\n+/)
      .map(s => s.trim())
      .filter(s => s.length > 3);
    sentences.forEach(sentence => {
      // Skip auto-generated boilerplate lines
      if (/^(no\s+.*(recorded|submitted|scheduled)|routine condition checks were completed by|together, they submitted|the tables? below)/i.test(sentence)) return;
      const key = sentence.toLowerCase();
      if (seenSentences.has(key)) return;
      knownStaff.forEach(name => {
        const re = new RegExp(`\\b${escapeRegex(name)}\\b`, 'i');
        if (!re.test(sentence)) return;
        seenSentences.add(key);
        // Remove the staff name at the start to make it read as "what they did"
        let phrase = sentence.replace(new RegExp(`^${escapeRegex(name)}\\s*(?:[:\\-–—]|has|had|was|is)?\\s*`, 'i'), '');
        phrase = phrase.charAt(0).toUpperCase() + phrase.slice(1);
        if (/station/i.test(secClean) && !/station/i.test(phrase)) phrase = `Station visit: ${phrase}`;
        addActivity(name, phrase);
      });
    });
  });

  const staffCount = staffMap.size;
  const opening =
    totalTableEntries > 0 || staffCount > 0
      ? `This report summarizes the operational activities and inspection findings recorded for the current shift. Across the active operational categories (${activeSections.join(', ') || 'routine operations'}), the team documented ${totalTableEntries} table record(s) involving ${staffCount || 'assigned'} staff member(s), with ${totalIssuesOrRepairs} actionable issue or maintenance detail(s) logged for review.\n\nThe sections below detail the inspections, reported conditions, station and other tasks recorded by operations, staff-level contributions, and repair actions completed during the reporting window.`
      : `This report summarizes the operational status recorded for the current shift. All inspection sections, checkup tables, and maintenance logs have been initialized and reviewed for the current reporting window.\n\nThe sections below provide the structured breakdown of routine checkups, pre-task cross checks, overall cycle inspections, station visits, and mechanical maintenance records.`;

  const individual =
    staffCount > 0
      ? Array.from(staffMap.entries()).map(([name, items]) => {
          const sentence = items
            .map((it, i) => (i === 0 ? it.charAt(0).toUpperCase() + it.slice(1) : it.charAt(0).toLowerCase() + it.slice(1)))
            .join('; ');
          return `${name}: ${sentence}.`;
        })
      : [
          'Operations & Maintenance Team: All shift checkup channels and inspection logs were monitored; no individual staff activities were recorded.'
        ];

  const closing =
    totalTableEntries > 0 || staffCount > 0
      ? `In closing, this shift accounted for ${totalTableEntries} documented operational table record(s) across ${staffCount || 'the'} team member(s), including ${totalIssuesOrRepairs} noted issue or repair item(s). Any cycles flagged with mechanical, electrical, or part deficiencies must be verified by the maintenance team prior to redeployment.\n\nThis operational report reflects the verified data, admin remarks, and live inspection tables recorded in the Zum Operations system for the date indicated above.`
      : `In closing, all operational categories for this shift have been reviewed with no unresolved critical incidents remaining outside the documented sections. Any cycles scheduled for upcoming routine or overall inspections should proceed according to the daily assignment roster.\n\nThis operational report reflects the verified information entered in the Zum Operations system for the reporting period shown above.`;

  return { opening, individual, closing };
};

export const refineReportParagraphsWithAI = async (paragraphsArray, customApiKey = '', style = 'professional') => {
  const API_KEY = getStoredGeminiApiKey(customApiKey);

  if (!API_KEY) {
    throw new Error('Gemini API key is missing. Please enter your Google Gemini API key in the AI settings.');
  }

  if (!Array.isArray(paragraphsArray) || paragraphsArray.length === 0) {
    return paragraphsArray;
  }

  try {
    const prompt = `
You are an expert operational manager refining the language of a daily shift operations report.
You are given a JSON array of strings (paragraphs and issue descriptions from the report).
Refine the English grammar, clarity, and professional executive tone of each string while strictly preserving all cycle IDs, staff names, dates, counts, and technical facts.

CRITICAL RULES:
1. Return ONLY a valid JSON array of strings with the EXACT same number of items and in the EXACT same order as the input array.
2. Do NOT wrap the response in markdown code fences (\`\`\`json). Output raw JSON only.
3. If an item is just a short label, date line (e.g. "Date: ... | Prepared by: ..."), or single number/ID, keep it clean and intact.

Input JSON Array:
${JSON.stringify(paragraphsArray, null, 2)}
    `;

    let text = await generateWithFallback(API_KEY, prompt);
    if (text.startsWith('```json')) text = text.substring(7);
    else if (text.startsWith('```')) text = text.substring(3);
    if (text.endsWith('```')) text = text.substring(0, text.length - 3);

    const parsed = JSON.parse(text.trim());
    if (Array.isArray(parsed) && parsed.length === paragraphsArray.length) {
      return parsed;
    }
    return paragraphsArray;
  } catch (error) {
    console.error('Error refining report paragraphs with AI:', error);
    throw new Error('AI Refine Error: ' + (error.message || 'Unknown error'));
  }
};

export const executeAICommand = async (currentOverrides, userCommand, customApiKey = '') => {
  const API_KEY = getStoredGeminiApiKey(customApiKey);

  if (!API_KEY) {
    throw new Error('Gemini API key is missing. Please enter your Google Gemini API key.');
  }

  try {
    const prompt = `
You are an expert operational manager AI assistant. Your task is to update a shift report's configuration based on the user's command.
The report has 9 sections. The user will ask you to add, remove, or modify something in the report.
You must return the updated sections as a valid JSON object. ONLY return the JSON.

Current Sections Data:
${JSON.stringify(currentOverrides, null, 2)}

User Command:
"${userCommand}"

CRITICAL RULES:
1. Respond ONLY with a valid JSON object containing the exact keys: executive, routine, pretask, overall, station, individual, rider, mechanical, extra.
2. Maintain a highly professional, formal tone.
3. If the user asks to "add" something, append it professionally to the appropriate section.
4. If a section doesn't need changes, leave its text exactly as it was.
5. DO NOT include markdown code block formatting (like \`\`\`json) in your response, output just the raw JSON object string.
`;

    let text = await generateWithFallback(API_KEY, prompt);

    if (text.startsWith('```json')) {
      text = text.substring(7);
    } else if (text.startsWith('```')) {
      text = text.substring(3);
    }
    if (text.endsWith('```')) {
      text = text.substring(0, text.length - 3);
    }

    return JSON.parse(text.trim());
  } catch (error) {
    console.error('Error processing AI command:', error);
    throw new Error('AI Command Error: ' + (error.message || 'Unknown error'));
  }
};

// Extract staff -> cycle assignments from one or more scanned page photos using Gemini Vision
export const extractAssignmentsFromImagesWithAI = async (
  images = [],
  knownStaff = [],
  customApiKey = ''
) => {
  let API_KEY = getStoredGeminiApiKey(customApiKey);
  if (!API_KEY) {
    API_KEY = await syncGeminiApiKeyFromSupabase();
  }
  const keysToTry = Array.from(new Set([API_KEY, DEFAULT_SCAN_API_KEY].filter(Boolean)));
  if (keysToTry.length === 0) {
    throw new Error('Gemini API key is not configured. Add VITE_GEMINI_API_KEY or VITE_SCAN_API_KEY to your .env / deployment settings.');
  }
  if (!Array.isArray(images) || images.length === 0) {
    throw new Error('Please capture or select at least one page image first.');
  }

  const imageParts = images
    .map(img => {
      const dataUrl = img?.dataUrl || '';
      const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        return { inlineData: { mimeType: match[1], data: match[2] } };
      }
      if (img?.base64) {
        return { inlineData: { mimeType: img.mimeType || 'image/jpeg', data: img.base64 } };
      }
      return null;
    })
    .filter(Boolean);

  if (imageParts.length === 0) {
    throw new Error('Could not read the scanned image data.');
  }

  const rosterHint = knownStaff.length > 0
    ? `Known staff names (match spelling when a handwritten/printed name clearly refers to one of them): ${knownStaff.join(', ')}.`
    : '';

  const prompt = `
You are an operations assistant reading scanned paper/notebook/printed sheet photo(s) to assign cycles to staff.
Read EVERY page image carefully (handwritten or printed lists, tables, columns, or notes).
${rosterHint}

Extract every staff member and the cycle IDs/numbers assigned to them.
Rules:
1. Respond ONLY with a valid JSON object:
   {
     "assignments": [
       { "staff": "Kabir", "cycles": ["101", "55", "89"] }
     ],
     "notes": "optional short note if anything was unclear"
   }
2. Do NOT wrap in markdown code fences (\`\`\`json). Output raw JSON only.
3. Strip "#" or "Cycle" prefixes from cycle IDs (e.g. "#101" -> "101", "CYC-25" -> "CYC-25").
4. If the same staff member appears on multiple lines or pages, combine all their cycle IDs without duplicates.
5. Ignore crossed-out items if clearly crossed out. Do not invent any staff or cycle IDs not visible on the page.
`;

  let text = '';
  let lastVisionErr = null;
  for (const keyCandidate of keysToTry) {
    try {
      text = await generateWithFallback(keyCandidate, [{ text: prompt }, ...imageParts]);
      if (text) break;
    } catch (e) {
      lastVisionErr = e;
    }
  }
  if (!text) throw lastVisionErr || new Error('Unable to scan page with AI.');
  text = text.trim();
  if (text.startsWith('```json')) text = text.substring(7);
  else if (text.startsWith('```')) text = text.substring(3);
  if (text.endsWith('```')) text = text.substring(0, text.length - 3);
  text = text.trim();
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : text);
  const rawList = Array.isArray(parsed) ? parsed : (parsed?.assignments || []);

  // Merge & deduplicate by staff name (case-insensitive)
  const merged = new Map();
  rawList.forEach(item => {
    const staff = String(item?.staff || '').trim();
    if (!staff) return;
    const rawCycles = Array.isArray(item?.cycles)
      ? item.cycles
      : String(item?.cycles || '').split(/[,;\s]+/);
    const cleanCycles = rawCycles
      .map(c => String(c || '').replace(/^#/, '').trim())
      .filter(Boolean);
    if (cleanCycles.length === 0) return;

    const existingKey = Array.from(merged.keys()).find(k => k.toLowerCase() === staff.toLowerCase());
    const key = existingKey || staff;
    const prev = merged.get(key) || [];
    merged.set(key, Array.from(new Set([...prev, ...cleanCycles])));
  });

  return {
    assignments: Array.from(merged.entries()).map(([staff, cycles]) => ({
      staff,
      cycles: cycles.join(', ')
    })),
    notes: typeof parsed?.notes === 'string' ? parsed.notes.trim() : ''
  };
};

// Read a printed Battery ID (e.g. "BAT-119") or Cycle ID (e.g. "249") from a sticker photo
export const readIdFromImageWithAI = async (dataUrl, fieldType = 'battery', customApiKey = '') => {
  let API_KEY = getStoredGeminiApiKey(customApiKey);
  if (!API_KEY) {
    API_KEY = await syncGeminiApiKeyFromSupabase();
  }
  const keysToTry = Array.from(new Set([API_KEY, DEFAULT_SCAN_API_KEY].filter(Boolean)));
  if (keysToTry.length === 0) {
    throw new Error('Gemini API key is not configured. Add VITE_GEMINI_API_KEY or VITE_SCAN_API_KEY to your .env / deployment settings.');
  }

  const match = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    throw new Error('Invalid image data.');
  }

  const targetDesc =
    fieldType === 'cycle'
      ? 'Cycle ID (such as a number like "249", "101", or code like "CYC-100")'
      : 'Battery ID written or printed on the battery/sticker (such as "BAT-119", "BAT-25", "B-12", "119", etc.)';

  const prompt = `
Look at this photo and read the ${targetDesc} that is written (handwritten/marker) or printed on the sticker/surface.
Important:
- Read ONLY the human-readable written or printed ID text (for example: ${fieldType === 'cycle' ? '249' : 'BAT-119'}).
- Do NOT decode or return any QR code, barcode, or small factory/manufacturer serial numbers or fine print.
- If multiple labels are visible, return ONLY the main/closest centered one.
- Respond ONLY with the clean ID string. No quotes, no explanation. If none is visible, respond with NONE.
`;

  let text = '';
  let lastVisionErr = null;
  for (const keyCandidate of keysToTry) {
    try {
      text = await generateWithFallback(keyCandidate, [
        { text: prompt },
        { inlineData: { mimeType: match[1], data: match[2] } }
      ]);
      if (text) break;
    } catch (e) {
      lastVisionErr = e;
    }
  }
  if (!text) throw lastVisionErr || new Error('Could not read ID from the sticker.');

  const cleaned = String(text || '')
    .replace(/^["'`\s]+|["'`\s]+$/g, '')
    .split(/\r?\n/)[0]
    .trim();

  if (!cleaned || /^none$/i.test(cleaned)) {
    throw new Error('Could not read a clear ID from the photo. Hold the sticker closer and try again.');
  }
  return cleaned;
};

export const polishJournalEntryWithAI = async (rawEntry) => {
  const cleanInput = String(rawEntry || '').trim();
  if (!cleanInput) return cleanInput;
  const apiKey = await getActiveGeminiKey();
  if (!apiKey) return cleanInput;

  const prompt = `You are an operations editor for Zum Rides (an e-bike / cycle fleet operations team in Nepal).
Rewrite the staff member's daily journal entry into clear, concise, professional operational English for the daily management report.
Rules:
1. If the entry is written in Nepali or Romanized Nepali ("Neplish" — e.g. "bahira", "vitra", "gare", "haleko", "rakhera", "taar", "hawa", "agadi", "paxadi", "samma", "dekhi", "bata", "dock/duck/doct fit", "nut loss"), accurately translate it into natural, professional English.
2. If it is already in English, fix spelling, grammar, and punctuation cleanly (e.g. "doct/duck" -> "dock", "Battry" -> "battery", "fiting" -> "fitting", "cilicon" -> "silicone", "cyl" -> "cycle").
3. Preserve any leading shift tag like [Morning (6–2)], [Day (10–5)], or [Evening (2–10)] EXACTLY as written.
4. Preserve ALL exact cycle numbers, counts, times, station names, error codes (like E07, BMS), and factual details. Do NOT invent any facts.
5. Output ONLY the polished single-paragraph text — no quotes, no intro, no bullet markers unless needed.

Original entry:
${cleanInput}`;

  try {
    const out = await generateWithFallback(apiKey, prompt);
    return (out || cleanInput).replace(/^["'`]+|["'`]+$/g, '').trim() || cleanInput;
  } catch {
    return cleanInput;
  }
};

export const polishIndividualStaffSummaryWithAI = async (staffLines) => {
  const lines = Array.isArray(staffLines) ? staffLines.filter(Boolean) : [];
  if (lines.length === 0) return '';
  const apiKey = await getActiveGeminiKey();
  if (!apiKey) {
    throw new Error('Gemini API key is not configured. Please add your Gemini API key in AI Assistant settings.');
  }

  const prompt = `You are a senior operations manager editing Section 6 ("Individual Staff Work Summary") of the Zum Rides Daily Operations Report.
Below are the raw staff summaries (some contain Romanized Nepali / "Neplish", typos, or rough English).
Rewrite EVERY staff member's entry into clean, crisp, professional operational English.

Strict rules:
1. Keep EVERY staff member in the exact same order, formatted as:
Staff Name: <clean professional English summary>
(separated by a blank line between each staff member).
2. Translate ALL Nepali / Romanized Nepali ("Neplish") accurately into professional English (e.g. "bahira/vitra" = outside/inside, "tent ma rakhera" = moved into the tent, "taar halne" = installed wiring, "agadi ra paxadi ko tire ma hawa haley" = inflated front and rear tires, "nut loss" = loose nut, "duck/doct fit" = dock fitting, "samma" = until, "dekhi/bata" = from).
3. Fix all typos and grammar cleanly ("cyl" -> "cycle", "Battry" -> "battery", "fiting" -> "fitting", "cilicon" -> "silicone", "BMS", "E07").
4. Preserve EVERY exact cycle ID, count, time, station name, and shift tag ([Morning (6–2)], [Day (10–5)], [Evening (2–10)]). Never invent or omit facts.
5. Return ONLY the polished staff summary lines — no markdown bolding (**), no intro, no extra commentary.

Raw Staff Entries:
${lines.join('\n\n')}`;

  const out = await generateWithFallback(apiKey, prompt);
  return String(out || '').replace(/\*\*/g, '').trim();
};
