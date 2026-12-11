// api/harik-chat.js (Vercel Serverless Function — Groq only)

const TIMEOUT_MS = 12000;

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

async function askGroq(messages, systemPrompt, apiKey) {
  const models = [
    ...new Set([
      (process.env.GROQ_MODEL || 'openai/gpt-oss-120b').trim(),
      'openai/gpt-oss-20b',
      'llama-3.1-8b-instant'
    ])
  ];

  const groqMessages = [
    ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
    ...messages
  ];

  const errors = [];

  for (const model of models) {
    const payload = {
      model,
      messages: groqMessages,
      temperature: 0.6,
      max_completion_tokens: 1024,
      ...(model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {})
    };

    const res = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      const data = await res.json();
      const reply = cleanText(data?.choices?.[0]?.message?.content || '');
      if (reply) return reply;
      errors.push(`Groq (${model}) returned empty reply`);
      continue;
    }

    const errBody = await res.text().catch(() => '');
    const msg = `Groq (${model}) HTTP ${res.status}: ${errBody.slice(0, 400)}`;
    console.error(msg);
    errors.push(msg);

    if (res.status !== 404 && res.status !== 429) break;
  }

  const err = new Error(errors[0] || 'Groq failed');
  err.details = errors;
  throw err;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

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

  const groqKey = cleanKey(process.env.GROQ_API_KEY);
  if (!groqKey) {
    return res.status(503).json({
      error: 'Groq is unavailable',
      details: ['GROQ_API_KEY is not set']
    });
  }

  try {
    const reply = await askGroq(messages, systemPrompt, groqKey);
    return res.status(200).json({ reply, provider: 'Groq' });
  } catch (e) {
    return res.status(503).json({
      error: 'Groq is unavailable',
      details: Array.isArray(e.details) ? e.details : [e.message]
    });
  }
}