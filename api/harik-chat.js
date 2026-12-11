// api/harik-chat.js (Vercel Serverless Function)

const TIMEOUT_MS = 10000;

const cleanText = (txt = '') => String(txt)
  .replace(/\*\*(.*?)\*\*/g, '$1')
  .replace(/__(.*?)__/g, '$1')
  .replace(/^#+\s+/gm, '')
  .trim();

const cleanKey = (val = '') => String(val)
  .trim()
  .replace(/^['"]+|['"]+$/g, '')
  .trim();

async function fetchWithTimeout(url, options = {}, timeoutMs = TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function getGeminiEndpoints(model, key) {
  const safeModel = encodeURIComponent(model);
  const safeKey = encodeURIComponent(key);

  const vertex = {
    name: 'vertex',
    url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${safeModel}:generateContent?key=${safeKey}`
  };
  const aiStudio = {
    name: 'aistudio',
    url: `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:generateContent?key=${safeKey}`
  };

  return key.startsWith('AQ.') ? [vertex, aiStudio] : [aiStudio];
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .slice(-10)
    .map((m) => ({
      role: m?.role === 'user' ? 'user' : 'assistant',
      content: String(m?.content || '').trim().slice(0, 1000)
    }))
    .filter((m) => m.content.length > 0);
}

// Gemini / Vertex AI вимагають, щоб діалог починався з ролі "user" і ролі чергувалися
function toGeminiContents(messages) {
  const mapped = messages.map((m) => ({
    role: m.role === 'user' ? 'user' : 'model',
    text: m.content
  }));

  const firstUserIdx = mapped.findIndex((m) => m.role === 'user');
  if (firstUserIdx === -1) return [];

  const merged = [];
  for (const item of mapped.slice(firstUserIdx)) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === item.role) {
      prev.parts[0].text += `\n${item.text}`;
    } else {
      merged.push({ role: item.role, parts: [{ text: item.text }] });
    }
  }
  return merged;
}

async function askGemini(messages, systemPrompt, apiKey) {
  const contents = toGeminiContents(messages);
  if (!contents.length) throw new Error('Empty user message');

  const models = [
    ...new Set([
      (process.env.GEMINI_MODEL || process.env.REACT_APP_GEMINI_MODEL || 'gemini-2.5-flash').trim(),
      'gemini-2.0-flash'
    ])
  ];

  const attemptErrors = [];

  for (const model of models) {
    const endpoints = getGeminiEndpoints(model, apiKey);
    let saw404 = false;

    for (const ep of endpoints) {
      const res = await fetchWithTimeout(ep.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}),
          contents,
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 1024
          }
        })
      });

      if (res.ok) {
        const data = await res.json();
        const reply = cleanText(data?.candidates?.[0]?.content?.parts?.[0]?.text || '');
        if (reply) return reply;
        attemptErrors.push(`Gemini [${ep.name}] (${model}) returned empty reply`);
        continue;
      }

      const errBody = await res.text().catch(() => '');
      const msg = `Gemini [${ep.name}] (${model}) HTTP ${res.status}: ${errBody.slice(0, 800)}`;
      console.error(msg);
      attemptErrors.push(msg);

      if (res.status === 404) saw404 = true;
    }

    // Якщо жоден ендпоінт не повернув 404 — проблема в ключі/правах, другу модель не пробуємо
    if (!saw404) break;
  }

  const err = new Error(attemptErrors[0] || 'Gemini failed');
  err.details = attemptErrors;
  throw err;
}

async function askOpenAI(messages, systemPrompt, apiKey) {
  const model = (process.env.OPENAI_MODEL || process.env.REACT_APP_OPENAI_MODEL || 'gpt-4o-mini').trim();
  const openAiMessages = [
    ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
    ...messages
  ];

  const res = await fetchWithTimeout('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages: openAiMessages,
      temperature: 0.7,
      max_tokens: 450
    })
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    const errMsg = `OpenAI (${model}) HTTP ${res.status}: ${errBody.slice(0, 400)}`;
    console.error(errMsg);
    throw new Error(errMsg);
  }

  const data = await res.json();
  const reply = cleanText(data?.choices?.[0]?.message?.content || '');
  if (!reply) throw new Error('OpenAI returned empty reply');
  return reply;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }
  }

  const messages = normalizeMessages(body?.messages);
  const systemPrompt = String(body?.systemPrompt || '').trim().slice(0, 4000);

  if (!messages.length) {
    return res.status(400).json({ error: 'Messages array is required' });
  }

  const geminiKey = cleanKey(process.env.GEMINI_API_KEY || process.env.REACT_APP_GEMINI_API_KEY);
  const openaiKey = cleanKey(process.env.OPENAI_API_KEY || process.env.REACT_APP_OPENAI_API_KEY);

  const errors = [];

  // 1. Основний ШІ — Google Gemini
  if (geminiKey) {
    try {
      const reply = await askGemini(messages, systemPrompt, geminiKey);
      return res.status(200).json({ reply, provider: 'Gemini' });
    } catch (e) {
      if (Array.isArray(e.details)) {
        errors.push(...e.details);
      } else {
        errors.push(e.message);
      }
    }
  } else {
    errors.push('GEMINI_API_KEY is not set');
  }

  // 2. Резервний ШІ — OpenAI
  if (openaiKey) {
    try {
      const reply = await askOpenAI(messages, systemPrompt, openaiKey);
      return res.status(200).json({ reply, provider: 'OpenAI' });
    } catch (e) {
      errors.push(e.message);
    }
  } else {
    errors.push('OPENAI_API_KEY is not set');
  }

  const keyType = !geminiKey
    ? 'empty'
    : geminiKey.startsWith('AQ.')
      ? 'AQ'
      : geminiKey.startsWith('AIza')
        ? 'AIza'
        : 'unknown';

  return res.status(503).json({
    error: 'Both Gemini and OpenAI are unavailable',
    geminiKeyMeta: { type: keyType, length: geminiKey.length },
    details: errors
  });
}