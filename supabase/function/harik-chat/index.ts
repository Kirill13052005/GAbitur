// Supabase Edge Function: автоматична модерація відгуків.
// Деплой: supabase functions deploy submit-review
// SUPABASE_URL і SUPABASE_SERVICE_ROLE_KEY підставляються платформою автоматично.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

type Status = 'approved' | 'pending' | 'rejected';
type Verdict = { status: Status; reason: string };

/* ---------- Правила автомодерації ---------- */
const PROFANITY = /(хуй|хує|хуї|пизд|єбан|ебан|блят|бляд|сука|сучк|нахуй|підор|пидор|мудак|залуп)/i;
const LINKS = /(https?:\/\/|www\.|t\.me\/|\b[\w-]+\.(com|ua|org|net|ru|xyz)\b|@\w{4,})/i;
const CONTACTS = /([\w.+-]+@[\w-]+\.[\w.]+|\+?\d[\d\s().-]{8,}\d)/;
const FLOOD = /(.)\1{6,}/u;
// Відгуки про корупцію — суть платформи, тому їх НЕ відхиляємо.
// Але звинувачення конкретної посадової особи (декан, ректор…) віддаємо людині на перевірку.
const CORRUPTION = /(хабар|корупц|побор|вимага|за гроші|\$|usd)/i;
const STAFF = /(декан|ректор|проректор|доцент|професор|завкафедр)/i;

function moderate(text: string, name: string, uni: string, rating: number): Verdict {
  if (rating < 1 || rating > 5) return { status: 'rejected', reason: 'Некоректна оцінка.' };
  if (name.length < 1) return { status: 'rejected', reason: 'Вкажіть ім’я (можна вигадане).' };
  if (uni.length < 2) return { status: 'rejected', reason: 'Вкажіть назву ЗВО.' };
  if (text.length < 20) return { status: 'rejected', reason: 'Відгук закороткий: опишіть досвід детальніше (від 20 символів).' };
  if (LINKS.test(text) || LINKS.test(name)) return { status: 'rejected', reason: 'Посилання та нікнейми в відгуках заборонені (спам).' };
  if (CONTACTS.test(text)) return { status: 'rejected', reason: 'Не публікуйте телефони та email: це персональні дані.' };
  if (PROFANITY.test(text) || PROFANITY.test(name)) return { status: 'rejected', reason: 'Знайдено нецензурну лексику.' };
  if (FLOOD.test(text)) return { status: 'rejected', reason: 'Схоже на спам: повторювані символи.' };

  const letters = text.replace(/[^A-Za-zА-Яа-яІіЇїЄєҐґ]/g, '');
  const upper = letters.replace(/[^A-ZА-ЯІЇЄҐ]/g, '');
  if (letters.length > 30 && upper.length / letters.length > 0.7) {
    return { status: 'pending', reason: 'Багато великих літер: на перевірку модератору.' };
  }
  if (CORRUPTION.test(text) && STAFF.test(text)) {
    return { status: 'pending', reason: 'Звинувачення щодо посадової особи: потрібна перевірка людиною.' };
  }
  return { status: 'approved', reason: 'Пройшов усі автоматичні перевірки.' };
}

/* ---------- Санітизація вхідних даних (whitelist полів) ---------- */
const str = (v: unknown, max: number) =>
  String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const num = (v: unknown, min: number, max: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : 0;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: 'Bad JSON' }, 400); }

  const row = {
    user_name: str(b.user_name, 60),
    review_text: str(b.review_text, 2000),
    rating: num(b.rating, 0, 5),
    university: str(b.university, 120),
    faculty: str(b.faculty, 120),
    course: str(b.course, 60),
    time_spent: str(b.time_spent, 30),
    device: str(b.device, 40),
    functionality_rating: num(b.functionality_rating, 0, 5),
    convenience_rating: num(b.convenience_rating, 0, 5),
    read_others: str(b.read_others, 10),
    useful: str(b.useful, 10),
    visit_again: str(b.visit_again, 10),
    integrity_viewed: str(b.integrity_viewed, 10),
    integrity_important: str(b.integrity_important, 10),
    watched_video: str(b.watched_video, 10),
    video_name: str(b.video_name, 120),
    video_rating: num(b.video_rating, 0, 5),
  };

  const verdict = moderate(row.review_text, row.user_name, row.university, row.rating);
  if (verdict.status === 'rejected') return json(verdict);

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  // Дублікати за останні 24 години
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count } = await sb.from('reviews').select('id', { count: 'exact', head: true })
    .eq('review_text', row.review_text).gte('created_at', since);
  if (count && count > 0) return json({ status: 'rejected', reason: 'Такий відгук уже надсилали.' });

  const { error } = await sb.from('reviews').insert([{
    ...row,
    status: verdict.status,
    moderation_note: verdict.reason,
    moderated_at: new Date().toISOString(),
  }]);
  if (error) {
    console.error(error);
    return json({ error: 'DB error' }, 500);
  }
  return json(verdict);
});