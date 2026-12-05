import React, { Component, Suspense, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import mascotPhoto from '../assets/mascot-photo.png';

/* ============================================================
   1. КОНФІГУРАЦІЯ ТА ЛІНИВІ ЗАВАНТАЖЕННЯ (ОПТИМІЗАЦІЯ БАНДЛУ)
   ============================================================ */
const Analytics = React.lazy(() => import('@vercel/analytics/react').then((m) => ({ default: m.Analytics })));

const supabaseUrl = process.env.REACT_APP_SUPABASE_URL || 'https://kecltjjcdobidhigmhfd.supabase.co';
const supabaseKey = process.env.REACT_APP_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_9mjyl5UWYQThAxr5gpO28g_Onhjp29N';
const SUPPORT_EMAIL = 'support@abiturient-plus.ua';
const PLATFORM_REVIEW_MARKER = 'Платформа «Абітурієнт+»';

let supabasePromise = null;
const getSupabase = () => {
  if (!supabasePromise) {
    supabasePromise = import('@supabase/supabase-js').then((m) => m.createClient(supabaseUrl, supabaseKey));
  }
  return supabasePromise;
};

const idle = (fn, timeout = 2000) => {
  if (typeof window === 'undefined') return;
  if ('requestIdleCallback' in window) window.requestIdleCallback(fn, { timeout });
  else setTimeout(fn, 200);
};

const getVariant = () => {
  let v;
  try {
    const forced = new URLSearchParams(window.location.search).get('v');
    if (forced === 'a' || forced === 'b') {
      localStorage.setItem('ab_variant', forced);
      v = forced;
    } else {
      v = localStorage.getItem('ab_variant');
      if (v !== 'a' && v !== 'b') {
        v = Math.random() < 0.5 ? 'a' : 'b';
        localStorage.setItem('ab_variant', v);
      }
    }
  } catch {
    v = Math.random() < 0.5 ? 'a' : 'b';
  }
  if (typeof document !== 'undefined') document.documentElement.setAttribute('data-variant', v);
  return v;
};

/* ============================================================
   2. БАЗОВА БЕЗПЕКА: САНІТИЗАЦІЯ, ВАЛІДАЦІЯ ТА АНТИСПАМ
   ============================================================ */
const COOLDOWN_MS = 45000;
const MIN_FILL_MS = 2000;

const Security = {
  sanitize(value, maxLen = 1500) {
    if (typeof value !== 'string') return '';
    return value
      .replace(/[<>]/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .replace(/\s{3,}/g, '  ')
      .trim()
      .slice(0, maxLen);
  },

  // Перевірка необов'язкового контакту (Email, телефон або @username)
  isValidContact(contact) {
    const clean = this.sanitize(contact, 120);
    if (!clean) return true;
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
    const isPhone = /^\+?[\d\s\-()]{9,18}$/.test(clean);
    const isHandle = /^@[a-zA-Z0-9_]{3,32}$/.test(clean);
    return isEmail || isPhone || isHandle;
  },

  // Генерація простої математичної антиспам-перевірки (без сторонніх сервісів)
  createCaptcha() {
    const a = Math.floor(Math.random() * 8) + 2;
    const b = Math.floor(Math.random() * 7) + 1;
    return { a, b, answer: a + b };
  },

  // Перевірка Rate Limiting (таймер між відправками)
  getCooldownLeft(key) {
    try {
      const last = Number(localStorage.getItem(key)) || 0;
      const diff = COOLDOWN_MS - (Date.now() - last);
      return diff > 0 ? Math.ceil(diff / 1000) : 0;
    } catch {
      return 0;
    }
  },

  markSent(key) {
    try {
      localStorage.setItem(key, String(Date.now()));
    } catch {
      // Ігноруємо, якщо storage недоступний
    }
  },

  // Time-trap: захист від миттєвої бот-відправки
  isTooFast(startedAt) {
    return Date.now() - startedAt < MIN_FILL_MS;
  }
};

/* ============================================================
   3. УПОРЯДКОВАНЕ СХОВИЩЕ ДАНИХ ТА АВТОМАТИЗАЦІЯ (БЕЗ ТГ-БОТІВ)
   ============================================================ */
const STORAGE_KEYS = {
  legacyReviews: 'abit_reviews_v2',
  uniReviews: 'abit_uni_reviews_v3',
  platformReviews: 'abit_platform_reviews_v3',
  submissions: 'abit_submissions_v2',
  favorites: 'abit_favorites_v2',
  draftFb: 'abit_draft_fb_v2',
  draftUniReview: 'abit_draft_uni_review_v3',
  draftSurvey: 'abit_draft_platform_survey_v3',
  quickFb: 'abit_quick_fb_v2'
};

const DataStore = {
  read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  },

  write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Перевищено квоту або приватний режим
    }
  },

  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ігноруємо
    }
  },

  // Автоматична генерація унікального номера заявки
  generateTicketId(prefix = 'AB') {
    const rnd = Math.random().toString(36).substring(2, 6).toUpperCase();
    const ts = Date.now().toString(36).slice(-3).toUpperCase();
    return `${prefix}-${ts}${rnd}`;
  },

  // Локальна автоматизація: формування копії заявки у .txt файл
  downloadTicketReceipt(ticket) {
    const lines = [
      '=== ПЛАТФОРМА «АБІТУРІЄНТ+» — ПІДТВЕРДЖЕННЯ ЗВЕРНЕННЯ ===',
      `Номер звернення: ${ticket.ticketId}`,
      `Дата: ${new Date(ticket.createdAt).toLocaleString('uk-UA')}`,
      `Тип: ${ticket.type === 'corruption' ? 'Повідомлення про корупцію' : 'Зворотний зв’язок'}`,
      `Контакт: ${ticket.contact || 'Анонімно'}`,
      `Статус збереження: ${ticket.synced ? 'Синхронізовано з базою' : 'Збережено локально'}`,
      '--------------------------------------------------------',
      'Текст звернення:',
      ticket.text,
      '========================================================'
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zvernennya-${ticket.ticketId}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // Автоматизація без ботів: миттєве формування Email-копії через поштовий клієнт
  buildMailtoLink(ticket) {
    const subject = encodeURIComponent(`[Абітурієнт+] Звернення ${ticket.ticketId}`);
    const body = encodeURIComponent(
      `Номер: ${ticket.ticketId}\nТип: ${ticket.type === 'corruption' ? 'Повідомлення про корупцію' : 'Зворотний зв’язок'}\nКонтакт: ${ticket.contact || 'Анонімно'}\n\nПовідомлення:\n${ticket.text}`
    );
    return `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`;
  }
};

/* ============================================================
   API ДЛЯ ВІДГУКІВ ПРО ПЛАТФОРМУ (SUPABASE)
   ============================================================ */
const PlatformReviewsAPI = {
  async fetchAll() {
    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from('platform_reviews')
      .select('id, name, role, rating, tags, text, created_at')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw error;

    return (data || []).map((row) => ({
      id: row.id,
      name: row.name,
      role: row.role || 'Користувач платформи',
      rating: Number(row.rating) || 5,
      tags: Array.isArray(row.tags) ? row.tags : [],
      text: row.text,
      date: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
      synced: true
    }));
  },

  async create(review, surveyMeta = null) {
    const supabase = await getSupabase();
    const payload = {
      name: Security.sanitize(review.name || 'Анонім', 80),
      role: Security.sanitize(review.role || 'Абітурієнт', 80),
      rating: Math.min(5, Math.max(1, Number(review.rating) || 5)),
      tags: Array.isArray(review.tags)
        ? review.tags.map((t) => Security.sanitize(t, 60)).filter(Boolean).slice(0, 7)
        : [],
      text: Security.sanitize(review.text, 1500),
      survey_data: surveyMeta
    };

    const { data, error } = await supabase
      .from('platform_reviews')
      .insert([payload])
      .select('id, name, role, rating, tags, text, created_at')
      .single();

    if (error) throw error;

    return {
      id: data.id,
      name: data.name,
      role: data.role,
      rating: Number(data.rating),
      tags: Array.isArray(data.tags) ? data.tags : [],
      text: data.text,
      date: new Date(data.created_at).getTime(),
      synced: true
    };
  }
};

/* ============================================================
   4. ДАНІ ПЛАТФОРМИ «АБІТУРІЄНТ +»
   ============================================================ */
const CATS = { all: 'Всі напрямки', tech: 'IT / Tech', law: 'Право', med: 'Медицина', business: 'Бізнес', design: 'Креатив' };
const V = 'https://www.w3schools.com/html/mov_bbb.mp4';
// Оптимізований WebP-формат та фіксована якість для швидшого завантаження
const U = (id) => `https://images.unsplash.com/photo-${id}?auto=format&fm=webp&fit=crop&w=600&q=70`;

const PROFS = [
  { id: 'swe', cat: 'tech', icon: '💻', title: 'Software Engineer', short: 'Створює застосунки, сайти та складні IT-системи.', full: 'Інженер-програміст проєктує, розробляє, тестує й підтримує програмне забезпечення: від додатків до систем керування. Ідеально для старту після школи або переходу з іншої сфери (світчерів).', poster: U('1555066931-4365d14bab8c'), course: 'tech1', opps: ['Робота в глобальних tech-компаніях', 'Віддалена робота', 'Шлях від Trainee до Team Lead'] },
  { id: 'cyber', cat: 'tech', icon: '🛡️', title: 'Фахівець з кібербезпеки', short: 'Захищає дані та системи від хакерських атак.', full: 'Експерт знаходить вразливості раніше за зловмисників. Попит на цю професію шалений серед банків, держави та приватного бізнесу.', poster: U('1526374965328-7f61d4dc18c5'), course: 'tech2', opps: ['Банки, фінтех, blockchain', 'Кіберполіція', 'Bug Bounty програми'] },
  { id: 'law', cat: 'law', icon: '⚖️', title: 'Адвокат / Юрист', short: 'Захищає права людей і бізнесу, супроводжує угоди.', full: 'Юрист досконало знає закони й застосовує їх для захисту клієнта. Відмінний вибір для тих, хто має аналітичний склад розуму та ораторські здібності.', poster: U('1589829085413-56de8ae18c73'), course: 'law1', opps: ['Власна практика', 'Chief Legal Officer', 'Державна служба'] },
  { id: 'pub', cat: 'law', icon: '🏛️', title: 'Публічне управління', short: 'Оптимізує роботу інституцій і громад.', full: 'Для тих, хто хоче змінювати країну: керувати містами, працювати в міністерствах, впроваджувати реформи та розвивати громади.', poster: U('1541872703-74c5e44368f9'), course: 'law2', opps: ['Міністерства', 'Місцеве самоврядування', 'Міжнародні фонди'] },
  { id: 'doc', cat: 'med', icon: '🩺', title: 'Лікар-хірург', short: 'Рятує життя, виконує складні операції.', full: 'Одна з найвідповідальніших професій. Вимагає багаторічного навчання, стресостійкості та ідеального знання анатомії.', poster: U('1579684385127-1ef15d508118'), course: 'med1', opps: ['Провідні клініки', 'Місії «Лікарі без кордонів»', 'Приватна практика'] },
  { id: 'pm', cat: 'business', icon: '👔', title: 'Project Manager', short: 'Керує створенням продуктів і веде команду до результату.', full: 'Диригент команди: не пише код і не малює дизайн, але робить так, щоб все працювало. Найкраща професія для світчерів з гуманітарною або управлінською базою.', poster: U('1522071820081-009f0129c71c'), course: 'bus1', opps: ['IT-компанії', 'R&D хаби', 'Міжнародні агенції'] }
];

const COURSES = [
  { id: 'tech1', cat: 'tech', icon: '💻', title: 'Software Engineering', spec: 'Інженерія / ІТ', desc: 'Логіка програмування, структури даних. Підходить абітурієнтам та світчерам без досвіду.', mods: [['Алгоритмічне мислення', '2 тижні', 'Змінні, цикли, умови.'], ['ООП', '3 тижні', 'Класи, об\'єкти.'], ['Бази даних', '2 тижні', 'Основи SQL.'], ['Проєкт', '2 тижні', 'Власне портфоліо.']] },
  { id: 'tech2', cat: 'tech', icon: '🔐', title: 'Основи кібербезпеки', spec: 'Кібербезпека', desc: 'Основи для майбутніх захисників даних.', mods: [['Архітектура мереж', '2 тижні', 'OSI, TCP/IP.'], ['Linux', '2 тижні', 'Права доступу, bash.'], ['WEB вразливості', '3 тижні', 'SQLi, XSS.']] },
  { id: 'law1', cat: 'law', icon: '⚖️', title: 'Основи юриспруденції', spec: 'Право', desc: 'База для вступу на юридичний або розширення кругозору.', mods: [['Теорія права', '2 тижні', 'Норми та закони.'], ['Цивільне право', '3 тижні', 'Договори.'], ['Кримінальний процес', '2 тижні', 'Суд.']] },
  { id: 'law2', cat: 'law', icon: '🏛️', title: 'Публічне адміністрування', spec: 'Державне управління', desc: 'Управління громадами, проєктами та реформами.', mods: [['Інституції та реформи', '2 тижні', 'Як працюють громади.'], ['Бюджетування', '2 тижні', 'Публічні фінанси.'], ['Проєктний менеджмент', '2 тижні', 'Гранти та програми.']] },
  { id: 'med1', cat: 'med', icon: '🩺', title: 'Вступ до клінічної медицини', spec: 'Медицина', desc: 'Орієнтація у медичних спеціальностях та практиці.', mods: [['Анатомія та фізіологія', '3 тижні', 'Базові системи організму.'], ['Доказова медицина', '2 тижні', 'Клінічні протоколи.'], ['Етика та практика', '2 тижні', 'Робота з пацієнтами.']] },
  { id: 'bus1', cat: 'business', icon: '🚀', title: 'Project Management', spec: 'Менеджмент', desc: 'Курс для майбутніх PM-ів. Ідеально для швидкого старту в ІТ нетехнічним фахівцям.', mods: [['Бізнес-моделі', '2 тижні', 'Canvas.'], ['Agile & Scrum', '3 тижні', 'Спринти, таски.'], ['Soft Skills', '2 тижні', 'Комунікація.']] }
];

// ОКРЕМІ ПОЧАТКОВІ ВІДГУКИ ПРО ЗВО
const INITIAL_UNI_REVIEWS = [
  { id: 'uni-init-1', name: 'Олександр', uni: 'Технічний університет', faculty: 'Факультет комп\'ютерних наук', course: '4 курс (випускник бакалаврату)', tags: ['Електронний відкритий журнал', 'Здача робіт на GitHub', 'Анонімне оцінювання викладачів'], text: 'Жодного натяку на побори, оцінювання суворо за проєктами. Всі лабораторні здаються через GitHub, а бали виставляються у відкритому електронному журналі. Викладачі самі працюють в IT-компаніях і вимагають лише реальних навичок, а не зазубреної теорії з конспекту.', rating: 5, date: Date.now() - 1000000 },
  { id: 'uni-init-2', name: 'Марія', uni: 'Юридичний університет', faculty: 'Інститут права', course: '3 курс', tags: ['Прозора рейтингова система', 'Комісія з доброчесності', 'Судові мут-корти без преференцій'], text: 'Прозора рейтингова система, боялася корупції, але тут все чесно. Кожен бал рахується в особистому кабінеті студента. Студентська рада реально захищає права студентів, а анонімні скриньки та комісія з академічної доброчесності оперативно розбирають будь-які скарги. Хто вчиться — той має стипендію.', rating: 5, date: Date.now() - 5000000 },
  { id: 'uni-init-3', name: 'Дмитро', uni: 'Політехнічний університет', faculty: 'Факультет інформатики та обчислювальної техніки', course: '2 курс', tags: ['Автоматична перевірка тестів', 'Відкриті силабуси'], text: 'Сесія прозора, екзамени письмові з автоматичною перевіркою. Іноді бракує практики, але жодного разу не стикався з вимаганням грошей.', rating: 4, date: Date.now() - 9000000 },
  { id: 'uni-init-4', name: 'Софія', uni: 'Приватний університет', faculty: 'Факультет прикладних наук', course: '3 курс', tags: ['Кодекс академічної честі', 'Менторство від випускників'], text: 'Кодекс честі підписують усі — і студенти, і викладачі. Списування тут просто не прийнято, а викладачі завжди пояснюють оцінки.', rating: 5, date: Date.now() - 12000000 }
];

// ОКРЕМІ ПОЧАТКОВІ ВІДГУКИ ПРО ПЛАТФОРМУ «АБІТУРІЄНТ+»
const INITIAL_PLATFORM_REVIEWS = [
  { id: 'plat-init-1', name: 'Анна', role: 'Абітурієнтка, 11 клас', tags: ['Відеовізитки професій', 'Зручний інтерфейс', 'Силабуси курсів'], text: 'Довго вагалася між правом і проєктним менеджментом. Короткі відеовізитки та силабуси на «Абітурієнт+» допомогли зрозуміти реальні задачі кожної професії без зайвої води.', rating: 5, date: Date.now() - 2200000 },
  { id: 'plat-init-2', name: 'Ігор', role: 'Світчер (перехід в IT)', tags: ['AI-ментор Харік', 'Обрані професії', 'Швидкий пошук'], text: 'Дуже зручно, що платформа підходить не лише школярам, а й дорослим. Зберіг у «Обрані» кібербезпеку та Software Engineering, а Харік допоміг одразу відкрити потрібний силабус.', rating: 5, date: Date.now() - 6400000 },
  { id: 'plat-init-3', name: 'Олена', role: 'Мама абітурієнта', tags: ['Розділ про доброчесність', 'Зрозуміла навігація'], text: 'Окремий плюс за чесні відгуки про ЗВО без цензури. Разом із сином переглянули реальний досвід студентів і зрозуміли, на що звертати увагу при виборі факультету.', rating: 5, date: Date.now() - 10500000 },
  { id: 'plat-init-4', name: 'Максим', role: 'Студент 1 курсу', tags: ['Мобільна версія', 'Безкоштовний доступ'], text: 'Сайт швидко працює зі смартфона, нічого не зависає. Хотілося б ще більше професій із креативного напрямку, але вже зараз платформа дуже корисна.', rating: 4, date: Date.now() - 14000000 }
];

// Зливає списки відгуків без дублів (за id та за парою «ім'я|текст»). Раніші списки мають пріоритет.
const mergePlatformReviews = (...lists) => {
  const seenIds = new Set();
  const seenText = new Set();
  const out = [];
  lists.forEach((list) => {
    (Array.isArray(list) ? list : []).forEach((r) => {
      if (!r) return;
      const idKey = String(r.id);
      const textKey = `${r.name}|${r.text}`;
      if (seenIds.has(idKey) || seenText.has(textKey)) return;
      seenIds.add(idKey);
      seenText.add(textKey);
      out.push(r);
    });
  });
  return out;
};

// Локальний кеш: без стартових відгуків (вони додаються при ініціалізації стейту),
// а невідправлені в БД відгуки мають пріоритет, щоб не втратитись через ліміт.
const persistPlatformReviewsLocally = (list) => {
  const initialIds = new Set(INITIAL_PLATFORM_REVIEWS.map((r) => String(r.id)));
  const own = list.filter((r) => !initialIds.has(String(r.id)));
  const unsynced = own.filter((r) => r.synced === false);
  const rest = own.filter((r) => r.synced !== false);
  DataStore.write(STORAGE_KEYS.platformReviews, [...unsynced, ...rest].slice(0, 30));
};

const UNI_TAG_OPTIONS = [
  'Прозора рейтингова система',
  'Електронний відкритий журнал',
  'Комісія з доброчесності',
  'Відкриті силабуси',
  'Автоматична перевірка тестів',
  'Жодних поборів',
  'Актуальна практика'
];

const PLATFORM_TAG_OPTIONS = [
  'Відеовізитки професій',
  'AI-ментор Харік',
  'Силабуси курсів',
  'Зручний інтерфейс',
  'Мобільна версія',
  'Відгуки про ЗВО',
  'Безкоштовний доступ'
];

const FAQS = [
  { q: 'Чим відрізняються відгуки про ЗВО та відгуки про платформу?', a: 'Відгуки про ЗВО стосуються конкретних університетів, факультетів, викладачів та академічної доброчесності. Відгуки про платформу присвячені саме роботі сервісу «Абітурієнт+»: відеовізиткам, зручності сайту, силабусам і AI-ментору Харіку.' },
  { q: 'Як захищена платформа від спаму та фейкових заявок?', a: 'Усі форми мають багаторівневий антиспам-захист (перевірка полів, приховані пастки для ботів, математичне підтвердження та обмеження частоти відправки). При цьому відгуки публікуються відкрито, без авто-модерації та цензури.' },
  { q: 'Для кого створена платформа «Абітурієнт +»?', a: 'Платформа об\'єднує школярів (подолання невизначеності), шукачів роботи та дорослих, які вирішили змінити професію (світчерів).' },
  { q: 'Чи зберігаються мої обрані професії та чернетки форм?', a: 'Так! Обрані професії, чернетки відгуків та історія ваших звернень автоматично зберігаються у вашому браузері, щоб ви не втратили дані.' },
  { q: 'Чи безкоштовні відеовізитки?', a: 'Так! Наша мета — надати кожному рівний доступ до усвідомленого вибору професії. Усі матеріали безкоштовні.' }
];

const SKY_HEIGHTS = [30, 50, 40, 70, 50, 80, 45, 60, 90, 55, 75, 40, 65, 35];
const GA_ID = 'G-CEBFEDC0W2';
const FONT_URL = 'https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;700;800;900&display=swap';

// Окремі початкові стани для форми відгуку про ЗВО та опитування/відгуку про платформу
const UNI_REVIEW_INITIAL = {
  uniName: '',
  faculty: '',
  course: '',
  userName: '',
  rating: 0,
  tags: [],
  reviewText: ''
};

const PLATFORM_SURVEY_INITIAL = {
  time: '',
  device: '',
  impression: 0,
  functionality: 0,
  convenience: 0,
  readOthers: '',
  useful: '',
  visitAgain: '',
  integrityViewed: '',
  integrityImportant: '',
  watchedVideo: '',
  videoName: '',
  videoRating: 0,
  userName: '',
  userRole: 'Абітурієнт',
  tags: [],
  reviewText: ''
};

/* ============================================================
   5. ХУКИ, ERROR BOUNDARY ТА TOAST-СПОВІЩЕННЯ
   ============================================================ */
class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    console.error('Критична помилка інтерфейсу:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '2rem', fontFamily: 'Montserrat, sans-serif', background: '#EAF2F0', color: '#1D2D2A', textAlign: 'center' }}>
          <div style={{ maxWidth: 480, background: '#fff', padding: '2.5rem', borderRadius: 24, boxShadow: '0 20px 50px rgba(16,64,60,0.15)' }}>
            <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>🛠️</div>
            <h1 style={{ fontSize: '1.6rem', marginBottom: '0.8rem', color: '#10403C' }}>Щось пішло не так</h1>
            <p style={{ color: '#546B67', marginBottom: '1.8rem' }}>Сталася непередбачена помилка відображення. Ваші збережені дані та чернетки в безпеці.</p>
            <button
              type="button"
              onClick={() => { this.setState({ hasError: false }); window.location.reload(); }}
              style={{ background: '#19645E', color: '#fff', border: 0, padding: '1rem 2rem', borderRadius: 50, fontWeight: 800, cursor: 'pointer' }}
            >
              Оновити сторінку
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

let revealIO = null;
const observeReveal = (el) => {
  if (!revealIO) {
    revealIO = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add('in');
          revealIO.unobserve(e.target);
        }
      });
    }, { threshold: 0.12 });
  }
  revealIO.observe(el);
  return () => revealIO && revealIO.unobserve(el);
};

const Reveal = React.memo(({ children, delay = 0, dir = 'up', className = '' }) => {
  const ref = useRef(null);
  useEffect(() => (ref.current ? observeReveal(ref.current) : undefined), []);
  return <div ref={ref} className={`rv rv-${dir} ${className}`} style={{ '--d': delay }}>{children}</div>;
});

const CAN_HOVER = typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

function useTilt() {
  const ref = useRef(null);
  const raf = useRef(0);
  const rect = useRef(null);
  const onMouseEnter = useCallback(() => {
    if (CAN_HOVER && ref.current) rect.current = ref.current.getBoundingClientRect();
  }, []);
  const onMouseMove = useCallback((e) => {
    if (!CAN_HOVER || !ref.current || !rect.current) return;
    const { clientX, clientY } = e;
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const el = ref.current;
      const r = rect.current;
      if (!el || !r) return;
      const x = (clientX - r.left) / r.width - 0.5;
      const y = (clientY - r.top) / r.height - 0.5;
      el.style.transform = `perspective(1000px) rotateY(${x * 10}deg) rotateX(${y * -10}deg) translateY(-8px) scale3d(1.015, 1.015, 1.015)`;
    });
  }, []);
  const onMouseLeave = useCallback(() => {
    cancelAnimationFrame(raf.current);
    rect.current = null;
    if (ref.current) ref.current.style.transform = '';
  }, []);
  return { ref, onMouseEnter, onMouseMove, onMouseLeave };
}

const ToastStack = React.memo(({ toasts, onClose }) => (
  <div className="toast-stack" role="region" aria-label="Сповіщення" aria-live="polite">
    {toasts.map((t) => (
      <div key={t.id} className={`toast toast-${t.type}`} role="status">
        <span className="toast-ico" aria-hidden="true">
          {t.type === 'success' ? '✓' : t.type === 'error' ? '!' : 'i'}
        </span>
        <span className="toast-msg">{t.text}</span>
        <button type="button" className="toast-x" onClick={() => onClose(t.id)} aria-label="Закрити сповіщення">✕</button>
      </div>
    ))}
  </div>
));

/* ============================================================
   6. КОМПОНЕНТИ ІНТЕРФЕЙСУ ТА AI-ПОМІЧНИК
   ============================================================ */
const Mascot = ({ className = '' }) => (
  <div className={`mascot-sprite ${className}`} style={{ backgroundImage: `url(${mascotPhoto})` }} role="img" aria-label="Маскот Харік" />
);

const Accordion = React.memo(({ faqs }) => {
  const [act, setAct] = useState(null);
  return (
    <div className="accordion">
      {faqs.map((f, i) => {
        const isOpen = act === i;
        return (
          <div key={f.q} className={`acc-item ${isOpen ? 'open' : ''}`}>
            <h3 className="acc-head">
              <button
                type="button"
                className="acc-btn"
                id={`faq-btn-${i}`}
                aria-expanded={isOpen}
                aria-controls={`faq-panel-${i}`}
                onClick={() => setAct(isOpen ? null : i)}
              >
                <span className="acc-q">{f.q}</span>
                <span className="acc-ico" aria-hidden="true">+</span>
              </button>
            </h3>
            <div className="acc-body" id={`faq-panel-${i}`} role="region" aria-labelledby={`faq-btn-${i}`}>
              <p>{f.a}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
});

const TiltCard = ({ children, className, onClick }) => {
  const { ref, onMouseEnter, onMouseMove, onMouseLeave } = useTilt();
  return (
    <div ref={ref} className={`tilt-card ${className}`} onMouseEnter={onMouseEnter} onMouseMove={onMouseMove} onMouseLeave={onMouseLeave} onClick={onClick}>
      {children}
    </div>
  );
};

const RadioGroup = ({ name, question, options, value, onChange }) => {
  const qid = `q-${name}`;
  return (
    <>
      <div className="s-q" id={qid}>{question}</div>
      <div className="s-radio-group" role="radiogroup" aria-labelledby={qid}>
        {options.map((opt) => (
          <label key={opt}>
            <input type="radio" name={name} value={opt} checked={value === opt} onChange={() => onChange(opt)} /> {opt}
          </label>
        ))}
      </div>
    </>
  );
};

// Механізм швидкого збору додаткового фідбеку (кнопка-підказка + мікро-форма)
const QuickFeedbackWidget = React.memo(({ onNotify, trackEvent }) => {
  const saved = useMemo(() => DataStore.read(STORAGE_KEYS.quickFb, null), []);
  const [open, setOpen] = useState(false);
  const [vote, setVote] = useState(saved?.vote || '');
  const [note, setNote] = useState('');
  const [done, setDone] = useState(Boolean(saved));
  const [sending, setSending] = useState(false);

  const submitQuick = async () => {
    if (!vote || sending) return;
    const payload = {
      vote,
      note: Security.sanitize(note, 300),
      date: Date.now()
    };
    DataStore.write(STORAGE_KEYS.quickFb, payload);

    if (payload.note) {
      setSending(true);
      try {
        await PlatformReviewsAPI.create(
          {
            name: 'Гість сайту',
            role: 'Швидка оцінка',
            rating: vote === 'yes' ? 5 : 2,
            tags: [vote === 'yes' ? 'Корисна платформа' : 'Потрібні покращення'],
            text: payload.note
          },
          { source: 'quick_feedback_widget', vote }
        );
      } catch (err) {
        console.warn('Quick feedback не вдалося відправити в БД:', err);
      } finally {
        setSending(false);
      }
    }

    trackEvent('quick_feedback_submit', { helpful: vote });
    setDone(true);
    setOpen(false);
    onNotify('Дякуємо! Ваша швидка оцінка збережена.', 'success');
  };

  return (
    <div className="qfb-wrap">
      {open && (
        <div className="qfb-card" role="dialog" aria-label="Швидкий фідбек про сайт">
          <div className="qfb-head">
            <b>Чи корисна платформа?</b>
            <button type="button" onClick={() => setOpen(false)} aria-label="Закрити підказку">✕</button>
          </div>
          {done ? (
            <div className="qfb-done">
              <p>Дякуємо за оцінку! Ви вже поділились враженням ({vote === 'yes' ? 'Корисно 👍' : 'Потрібні покращення 👎'}).</p>
              <button type="button" className="qfb-link" onClick={() => { setDone(false); setVote(''); setNote(''); }}>Оцінити ще раз</button>
            </div>
          ) : (
            <>
              <div className="qfb-votes">
                <button type="button" className={vote === 'yes' ? 'active' : ''} onClick={() => setVote('yes')}>👍 Так, корисно</button>
                <button type="button" className={vote === 'no' ? 'active' : ''} onClick={() => setVote('no')}>👎 Є що покращити</button>
              </div>
              {vote && (
                <>
                  <textarea
                    rows={2}
                    maxLength={300}
                    placeholder="Що саме сподобалось або чого бракує? (необов'язково)"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    aria-label="Короткий коментар про сайт"
                  />
                  <button type="button" className="btn btn-primary qfb-send" onClick={submitQuick} disabled={sending}>Надіслати оцінку</button>
                </>
              )}
            </>
          )}
        </div>
      )}
      <button
        type="button"
        className={`qfb-btn ${done ? 'rated' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span aria-hidden="true">{done ? '✓' : '💡'}</span> {done ? 'Дякуємо!' : 'Оцінити сайт'}
      </button>
    </div>
  );
});

function askHarik(q) {
  const s = q.toLowerCase();
  const prof = PROFS.find((p) => s.includes(p.title.toLowerCase().split(' ')[0].slice(0, 5)) || s.includes(p.id));
  if (/привіт|вітаю|hello/.test(s)) return { text: 'Привіт! Я Харік 🦝 Ментор платформи. Що шукаємо?' };
  if (/зво|універ|внз|корупц/.test(s)) return { text: 'Відгуки про ЗВО та доброчесність знаходяться в окремій секції «Чесні відгуки про ЗВО». А ще ти можеш залишити свій відгук про університет без цензури!' };
  if (/платформ|сайт|відгук/.test(s)) return { text: 'Тепер відгуки про ЗВО та відгуки про платформу розділені! Оцінити сервіс можна в секції «Відгуки про платформу».' };
  if (/обране|зберег/.test(s)) return { text: 'Натисни на зірочку на будь-якій картці професії, щоб зберегти її в «Обрані» ⭐' };
  if (prof) return { text: `Чудовий вибір! ${prof.short} Показати деталі?`, open: ['prof', prof] };
  return { text: 'Спробуй запитати про професію, наприклад: «розкажи про юриста» або «що робить кібербезпечник».' };
}

const BACK = { label: '⬅️ Головне меню', a: ['main'] };
const MAIN_MENU = [
  { label: '📚 Напрямки курсів', a: ['cats'] },
  { label: '💬 Підтримка', a: ['support'] }
];

function menuReply([t, v]) {
  if (t === 'cats') return { text: 'Обери напрямок:', kb: [...Object.entries(CATS).filter(([k]) => k !== 'all' && k !== 'design').map(([k, l]) => ({ label: l, a: ['cat', k] })), BACK] };
  if (t === 'cat') return { text: 'Доступні курси:', kb: [...COURSES.filter((c) => c.cat === v).map((c) => ({ label: `${c.icon} ${c.title}`, a: ['course', c.id] })), { label: '⬅️ Напрямки', a: ['cats'] }] };
  if (t === 'course') {
    const c = COURSES.find((x) => x.id === v);
    return { text: `«${c.title}» — ${c.desc}`, kb: [{ label: '📚 Відкрити силабус', a: ['open', c.id] }, { label: '⬅️ Назад', a: ['cat', c.cat] }] };
  }
  if (t === 'support') return { text: 'Чим допомогти?', kb: [{ label: '📝 Написати нам', a: ['form', 'feedback'] }, { label: '🚨 Повідомити про корупцію', a: ['form', 'corruption'] }, BACK] };
  return { text: 'Що потрібно?', kb: MAIN_MENU };
}

const Assistant = React.memo(({ onOpen, onForm }) => {
  const [open, setOpen] = useState(false);
  const [dd, setDd] = useState(false);
  const [msgs, setMsgs] = useState([{ from: 'bot', text: 'Привіт! Я Харік — AI-ментор. Обери, що потрібно 👇', kb: MAIN_MENU }]);
  const [val, setVal] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef(null);

  useEffect(() => { if (open) end.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, busy, open]);

  const reply = (r) => {
    setBusy(true);
    setTimeout(() => { setMsgs((m) => [...m, { from: 'bot', ...r }]); setBusy(false); }, 400);
  };

  const press = (b) => {
    if (busy) return;
    setDd(false);
    setMsgs((m) => [...m, { from: 'me', text: b.label }]);
    const [t, x] = b.a;
    if (t === 'open') { onOpen('course', COURSES.find((c) => c.id === x)); return reply({ text: 'Відкрив силабус 📚', kb: [BACK] }); }
    if (t === 'form') {
      if (window.matchMedia('(max-width: 600px)').matches) setOpen(false);
      onForm(x);
      return reply({ text: 'Форма внизу сторінки ⬇️', kb: [BACK] });
    }
    reply(menuReply(b.a));
  };

  const send = async (q) => {
    const cleanQ = Security.sanitize(q, 300);
    if (!cleanQ || busy) return;
    const userMsg = { from: 'me', text: cleanQ };
    setMsgs((m) => [...m, userMsg]);
    setVal('');
    setBusy(true);

    const fallback = () => {
      const a = askHarik(cleanQ);
      setMsgs((m) => [...m, { from: 'bot', text: a.text, act: a.open, kb: a.open ? undefined : MAIN_MENU }]);
    };

    try {
      const history = [...msgs, userMsg]
        .filter((m) => m.text)
        .map((m) => ({ role: m.from === 'me' ? 'user' : 'assistant', content: m.text }));

      const supabase = await getSupabase();
      const { data, error } = await supabase.functions.invoke('harik-chat', { body: { messages: history } });

      if (!error && data?.reply) {
        const prof = PROFS.find((p) => p.id === data.open);
        setMsgs((m) => [...m, { from: 'bot', text: data.reply, act: prof ? ['prof', prof] : undefined, kb: prof ? undefined : MAIN_MENU }]);
      } else {
        fallback();
      }
    } catch {
      fallback();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ai">
      <div className={`ai-panel ${open ? 'open' : ''}`} role="dialog" aria-label="Чат з AI-ментором Харіком" aria-hidden={!open}>
        <div className="ai-head">
          <div className="ai-ava"><Mascot className="ava-sprite" /></div>
          <div><b>Харік</b><span className="badge">AI Ментор</span></div>
          <button type="button" className="ai-close" onClick={() => setOpen(false)} aria-label="Закрити чат"><span aria-hidden="true">✕</span></button>
        </div>
        <div className="ai-body" role="log" aria-live="polite" aria-relevant="additions">
          {msgs.map((m, i) => (
            <div key={i} className={`msg-wrap ${m.from}`}>
              <div className="msg">{m.text}</div>
              {m.act && <button type="button" className="msg-act" onClick={() => onOpen(m.act[0], m.act[1])}>Переглянути деталі ↗</button>}
              {m.kb && i === msgs.length - 1 && (
                <div className="kb">{m.kb.map((b) => <button type="button" key={b.label} onClick={() => press(b)}>{b.label}</button>)}</div>
              )}
            </div>
          ))}
          {busy && <div className="msg-wrap bot"><div className="msg dots" role="status" aria-label="Харік друкує"><i /><i /><i /></div></div>}
          <div ref={end} />
        </div>
        <div className="chips">
          {MAIN_MENU.map((b) => <button type="button" key={b.label} onClick={() => press(b)}>{b.label}</button>)}
        </div>
        <div className="ai-input">
          {dd && <div className="ai-dd">{MAIN_MENU.map((b) => <button type="button" key={b.label} onClick={() => press(b)}>{b.label}</button>)}</div>}
          <button type="button" className="menu-btn" onClick={() => setDd((d) => !d)} aria-label="Меню чату" aria-expanded={dd}><span aria-hidden="true">☰</span></button>
          <input
            value={val}
            maxLength={300}
            onChange={(e) => setVal(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send(val)}
            placeholder="Напиши Харіку…"
            aria-label="Повідомлення для Харіка"
          />
          <button type="button" className={val.trim() ? 'active' : ''} onClick={() => send(val)} aria-label="Надіслати">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" /></svg>
          </button>
        </div>
      </div>
      <button type="button" className={`ai-fab ${open ? 'hidden' : ''}`} onClick={() => setOpen(true)} aria-label="Відкрити чат з Харіком" tabIndex={open ? -1 : 0}>
        <Mascot className="fab-sprite" />
        <span className="ping" aria-hidden="true" />
      </button>
    </div>
  );
});

/* ============================================================
   7. СТИЛІ
   ============================================================ */
const CSS = `
:root { --primary: #19645E; --primary-light: #248C84; --primary-dark: #10403C; --secondary: #F3B72F; --secondary-hover: #FFD25A; --danger: #D9383A; --bg-main: #EAF2F0; --bg-card: #FFFFFF; --bg-glass: rgba(255, 255, 255, 0.85); --text-dark: #1D2D2A; --text-mut: #546B67; --border: rgba(25, 100, 94, 0.15); --shadow-sm: 0 4px 15px rgba(16, 64, 60, 0.08); --shadow-md: 0 12px 35px rgba(16, 64, 60, 0.12); --shadow-lg: 0 25px 50px rgba(16, 64, 60, 0.2); --shadow-neon: 0 0 20px rgba(243, 183, 47, 0.4); --ease: cubic-bezier(0.25, 1, 0.2, 1); --ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1); }

:root[data-variant="b"] { --primary: #4A3AA7; --primary-light: #6A5BD0; --primary-dark: #2A1F6B; --secondary: #FF7A59; --secondary-hover: #FF9478; --bg-main: #F1EFFB; --text-dark: #25203F; --text-mut: #625C80; --border: rgba(74, 58, 167, 0.15); --shadow-sm: 0 4px 15px rgba(42, 31, 107, 0.08); --shadow-md: 0 12px 35px rgba(42, 31, 107, 0.12); --shadow-lg: 0 25px 50px rgba(42, 31, 107, 0.2); --shadow-neon: 0 0 20px rgba(255, 122, 89, 0.4); }
:root[data-variant="b"] .btn-primary { box-shadow: 0 8px 25px rgba(74, 58, 167, 0.3); }
:root[data-variant="b"] .btn-primary:hover:not(:disabled) { box-shadow: 0 12px 30px rgba(42, 31, 107, 0.4); }
:root[data-variant="b"] .btn-yellow { box-shadow: 0 8px 25px rgba(255, 122, 89, 0.3); }
:root[data-variant="b"] .filter-btn.active { box-shadow: 0 10px 20px rgba(74, 58, 167, 0.3); }
:root[data-variant="b"] .me .msg { box-shadow: 0 5px 15px rgba(74, 58, 167, 0.3); }
:root[data-variant="b"] .ai-input button.active { box-shadow: 0 5px 15px rgba(74, 58, 167, 0.3); }
:root[data-variant="b"] .m-mod-head span { background: rgba(74, 58, 167, 0.1); }
:root[data-variant="b"] .blobs-wrap { background: radial-gradient(circle at 20% 30%, rgba(255,255,255,0.8) 0%, transparent 50%), radial-gradient(circle at 85% 70%, rgba(255, 122, 89, 0.08) 0%, transparent 45%); }
:root[data-variant="b"] .cta-sec { box-shadow: 0 30px 60px rgba(42, 31, 107, 0.4); }

* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: 'Montserrat', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; background: var(--bg-main); color: var(--text-dark); line-height: 1.6; overflow-x: clip; -webkit-tap-highlight-color: transparent; }
button { font-family: inherit; cursor: pointer; border: 0; background: none; color: inherit; }
button:focus:not(:focus-visible) { outline: none; }
a { text-decoration: none; color: inherit; }
ul, ol { list-style: none; }
::-webkit-scrollbar { width: 10px; }
::-webkit-scrollbar-track { background: var(--bg-main); }
::-webkit-scrollbar-thumb { background: var(--primary-light); border-radius: 5px; }

/* Доступність та приховане honeypot-поле */
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.hp-field { position: absolute; left: -9999px; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
.skip-link { position: absolute; left: 1rem; top: -5rem; z-index: 1001; background: var(--primary-dark); color: #fff; padding: 0.8rem 1.3rem; border-radius: 12px; font-weight: 800; transition: top 0.2s; }
.skip-link:focus { top: 1rem; }
a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, video:focus-visible, main:focus-visible { outline: 3px solid var(--primary-light); outline-offset: 3px; }
main:focus { outline: none; }
.cta-sec :focus-visible, .modal-close:focus-visible, .ai-head :focus-visible { outline-color: #fff; }

@keyframes rv-up { from { opacity: 0; transform: translateY(30px); } to { opacity: 1; transform: translateY(0); } }
.container { max-width: 1400px; margin: 0 auto; padding: 0 2rem; }
.progress-bar { position: fixed; top: 0; left: 0; right: 0; height: 4px; background: var(--secondary); transform: scaleX(0); transform-origin: left; z-index: 300; will-change: transform; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 0.6rem; padding: 1.05rem 2.4rem; border-radius: 50px; font-weight: 800; font-size: 0.92rem; text-transform: uppercase; transition: all 0.3s var(--ease-spring); position: relative; z-index: 1; letter-spacing: 0.5px; }
.btn-primary { background: var(--primary); color: #fff; box-shadow: 0 8px 25px rgba(25, 100, 94, 0.3); }
.btn-primary:hover:not(:disabled) { background: var(--primary-dark); transform: translateY(-4px); box-shadow: 0 12px 30px rgba(16, 64, 60, 0.4); }
.btn-primary:disabled { background: #b8c4c2; cursor: not-allowed; box-shadow: none; color: #5c6a68; }
.btn-yellow { background: var(--secondary); color: var(--primary-dark); box-shadow: 0 8px 25px rgba(243, 183, 47, 0.3); }
.btn-yellow:hover:not(:disabled) { background: var(--secondary-hover); transform: translateY(-4px); }
.btn-yellow:disabled { background: #ccc; cursor: not-allowed; box-shadow: none; color: #666; }
.btn-outline { border: 2px solid var(--primary); color: var(--primary); font-weight: 800; }
.btn-outline:hover { background: var(--primary); color: #fff; }
.btn-sm { padding: 0.65rem 1.3rem; font-size: 0.8rem; }
.blobs-wrap { position: fixed; inset: 0; pointer-events: none; z-index: -1; background: radial-gradient(circle at 20% 30%, rgba(255,255,255,0.8) 0%, transparent 50%); }

/* Навігація */
.nav { position: fixed; top: 0; left: 0; right: 0; z-index: 100; transition: all 0.4s var(--ease); padding: 1.5rem 0; }
.nav.scrolled { padding: 0.8rem 0; background: rgba(255, 255, 255, 0.95); backdrop-filter: blur(20px); box-shadow: var(--shadow-sm); border-bottom: 1px solid rgba(255,255,255,0.8); }
.nav-inner { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
.logo { font-size: 1.55rem; font-weight: 900; color: var(--primary-dark); display: flex; align-items: center; gap: 0.5rem; letter-spacing: -0.5px; flex-shrink: 0; }
.logo span { color: var(--secondary); font-size: 1.8rem; }
.logo-icon { display: flex; align-items: center; justify-content: center; width: 42px; height: 42px; background: var(--primary); color: #fff; border-radius: 12px; font-size: 1.3rem; transform: rotate(-8deg); transition: transform 0.4s; }
.logo:hover .logo-icon { transform: rotate(8deg) scale(1.15); }
.nav-links { display: flex; gap: 1.4rem; background: var(--bg-glass); padding: 0.8rem 2rem; border-radius: 50px; border: 1px solid rgba(25, 100, 94, 0.1); box-shadow: var(--shadow-sm); }
.nav-links a { font-weight: 700; font-size: 0.84rem; color: var(--text-mut); transition: color 0.3s, transform 0.2s; text-transform: uppercase; letter-spacing: 0.4px; white-space: nowrap; }
.nav-links a:hover { color: var(--primary); transform: translateY(-2px); }
.burger { display: none; width: 46px; height: 46px; border-radius: 14px; background: var(--primary); flex-direction: column; justify-content: center; align-items: center; gap: 5px; flex-shrink: 0; }
.burger i { display: block; width: 22px; height: 2.5px; background: #fff; border-radius: 2px; transition: transform 0.3s, opacity 0.3s; }
.burger.open i:nth-child(1) { transform: translateY(7.5px) rotate(45deg); }
.burger.open i:nth-child(2) { opacity: 0; }
.burger.open i:nth-child(3) { transform: translateY(-7.5px) rotate(-45deg); }
.mobile-menu { display: none; }

/* Hero */
.hero { min-height: 100svh; display: grid; grid-template-columns: 1fr 1fr; align-items: center; gap: 2rem; padding: 8rem 5vw 200px; position: relative; overflow: hidden; text-align: left; }
.hero-left { position: relative; z-index: 2; }
.hero-slogan { background: var(--secondary); color: var(--primary-dark); font-weight: 900; text-transform: uppercase; letter-spacing: 1.5px; font-size: 0.85rem; padding: 0.5rem 1.2rem; border-radius: 50px; margin-bottom: 1.5rem; display: table; }
.hero h1 { font-size: clamp(2.2rem, 3.6vw, 3.6rem); font-weight: 900; line-height: 1.1; margin-bottom: 1.5rem; letter-spacing: -1px; color: var(--primary-dark); animation: rv-up 0.9s var(--ease); }
.hero h1 span { color: var(--primary-light); display: block; }
.hero p { font-size: 1.05rem; color: var(--text-mut); margin-bottom: 2rem; max-width: 620px; font-weight: 600; animation: rv-up 1.1s var(--ease); }
.hero-actions { display: flex; gap: 1rem; flex-wrap: wrap; }
.hero-right { position: relative; z-index: 2; display: flex; justify-content: center; align-items: flex-end; min-height: 560px; }
.hero-mascot { display: block; width: 100%; height: min(620px, 70vh); object-fit: contain; object-position: center bottom; filter: drop-shadow(0 20px 25px rgba(0,0,0,0.25)); }
.hero-assist { position: absolute; top: 0; left: 0; background: #fff; padding: 1.3rem; border-radius: 20px; border: 2px solid var(--primary); box-shadow: var(--shadow-lg); width: 290px; z-index: 10; text-align: left; }
.hero-assist::after { content: ''; position: absolute; bottom: -12px; left: 60px; border-width: 12px 12px 0; border-style: solid; border-color: var(--primary) transparent transparent; }
.ha-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.8rem; }
.ha-head b { font-size: 0.9rem; font-weight: 900; color: var(--primary-dark); text-transform: uppercase; letter-spacing: 1px; }
.hero-assist .badge { background: var(--primary); color: #fff; font-size: 0.7rem; padding: 3px 8px; border-radius: 50px; font-weight: 800; }
.hero-assist p { font-size: 0.9rem; color: var(--text-dark); margin: 0; line-height: 1.5; font-weight: 600; animation: none; }
.skyline { position: absolute; bottom: 0; left: 0; width: 100%; height: 250px; display: flex; align-items: flex-end; gap: 4px; z-index: 1; justify-content: center; padding: 0 2vw; pointer-events: none; }
.sk-b { background: var(--primary); opacity: 0.85; width: calc(100% / 12); border-radius: 4px 4px 0 0; position: relative; animation: buildUp 1s var(--ease-spring) forwards; transform-origin: bottom; transform: scaleY(0); }
@keyframes buildUp { to { transform: scaleY(1); } }

/* Секції + оптимізація рендеру нижніх секцій */
.sec { padding: 7rem 0; position: relative; z-index: 5; content-visibility: auto; contain-intrinsic-size: 1px 700px; }
.sec-platform { background: rgba(255, 255, 255, 0.52); border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
.sec-title { text-align: center; margin-bottom: 3rem; }
.sec-kicker { display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.42rem 1.05rem; border-radius: 50px; font-size: 0.78rem; font-weight: 900; text-transform: uppercase; letter-spacing: 0.9px; margin-bottom: 1rem; background: #fff; color: var(--primary); border: 1px solid var(--border); box-shadow: var(--shadow-sm); }
.sec-kicker.platform-kicker { background: rgba(243, 183, 47, 0.24); border-color: rgba(243, 183, 47, 0.5); color: var(--primary-dark); }
.sec-title h2 { font-size: clamp(2.1rem, 4vw, 3.4rem); font-weight: 900; color: var(--primary-dark); margin-bottom: 1rem; letter-spacing: -1px; }
.sec-title p { color: var(--text-mut); font-size: 1.1rem; max-width: 680px; margin: 0 auto; font-weight: 500; }

/* Пошук, фільтри, статистика */
.toolbar { display: flex; flex-wrap: wrap; gap: 1rem; justify-content: center; align-items: center; margin-bottom: 1.8rem; }
.search-box { position: relative; flex: 1; min-width: 260px; max-width: 480px; }
.search-box input { width: 100%; padding: 0.95rem 2.8rem 0.95rem 2.8rem; border-radius: 50px; border: 2px solid var(--border); background: #fff; font-family: inherit; font-size: 0.95rem; font-weight: 600; color: var(--text-dark); box-shadow: var(--shadow-sm); transition: border-color 0.25s; }
.search-box input:focus { border-color: var(--primary-light); outline: none; }
.search-ico { position: absolute; left: 1.1rem; top: 50%; transform: translateY(-50%); opacity: 0.6; pointer-events: none; }
.search-clear { position: absolute; right: 0.8rem; top: 50%; transform: translateY(-50%); width: 28px; height: 28px; border-radius: 50%; background: var(--bg-main); color: var(--text-mut); font-size: 0.8rem; font-weight: 800; display: flex; align-items: center; justify-content: center; }
.search-clear:hover { background: var(--primary); color: #fff; }
.sort-select { padding: 0.95rem 1.4rem; border-radius: 50px; border: 2px solid var(--border); background: #fff; font-family: inherit; font-size: 0.9rem; font-weight: 700; color: var(--text-dark); box-shadow: var(--shadow-sm); cursor: pointer; }
.filters { display: flex; flex-wrap: wrap; justify-content: center; gap: 0.85rem; margin-bottom: 3rem; }
.filter-btn { padding: 0.8rem 1.6rem; background: var(--bg-card); border: 2px solid var(--border); border-radius: 50px; font-weight: 800; color: var(--text-mut); transition: all 0.25s; box-shadow: var(--shadow-sm); font-size: 0.9rem; }
.filter-btn:hover { border-color: var(--primary-light); color: var(--primary); transform: translateY(-2px); }
.filter-btn.active { background: var(--primary); color: #fff; border-color: var(--primary); box-shadow: 0 10px 20px rgba(25, 100, 94, 0.3); }
.filter-btn.fav-pill.active { background: var(--secondary); color: var(--primary-dark); border-color: var(--secondary); }
.stats-strip { display: flex; flex-wrap: wrap; justify-content: center; gap: 1rem; margin-bottom: 2.2rem; }
.stat-chip { background: #fff; border: 1px solid var(--border); border-radius: 50px; padding: 0.6rem 1.3rem; font-size: 0.9rem; font-weight: 700; color: var(--text-mut); box-shadow: var(--shadow-sm); display: inline-flex; align-items: center; gap: 0.5rem; }
.stat-chip b { color: var(--primary-dark); font-weight: 900; }
.empty-state { text-align: center; background: #fff; padding: 3rem 1.5rem; border-radius: 24px; border: 1px dashed var(--border); max-width: 560px; margin: 0 auto; }
.empty-state p { color: var(--text-mut); font-weight: 600; margin-bottom: 1.5rem; }

/* Картки професій */
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 330px), 1fr)); gap: 2.2rem; }
.tilt-card { background: var(--bg-card); border-radius: 24px; border: 1px solid var(--border); overflow: hidden; box-shadow: var(--shadow-sm); transition: transform 0.1s, box-shadow 0.3s, border-color 0.3s; display: flex; flex-direction: column; cursor: pointer; height: 100%; transform-style: preserve-3d; position: relative; }
.tilt-card:hover, .tilt-card:focus-within { box-shadow: var(--shadow-lg); z-index: 2; border-color: var(--primary-light); }
.prof-thumb { height: 230px; position: relative; border-bottom: 1px solid var(--border); background: var(--bg-main); overflow: hidden; }
.prof-thumb img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.prof-thumb::after { content: ''; position: absolute; inset: 0; background: linear-gradient(to top, rgba(16, 64, 60, 0.8), transparent); opacity: 0.7; transition: opacity 0.3s; }
:root[data-variant="b"] .prof-thumb::after { background: linear-gradient(to top, rgba(42, 31, 107, 0.8), transparent); }
.prof-cat-badge { position: absolute; top: 14px; left: 14px; z-index: 3; background: rgba(255,255,255,0.92); color: var(--primary-dark); font-size: 0.75rem; font-weight: 800; padding: 0.35rem 0.8rem; border-radius: 50px; }
.fav-btn { position: absolute; top: 12px; right: 12px; z-index: 4; width: 40px; height: 40px; border-radius: 50%; background: rgba(255,255,255,0.92); color: var(--text-mut); font-size: 1.25rem; display: flex; align-items: center; justify-content: center; box-shadow: var(--shadow-sm); transition: transform 0.2s, color 0.2s, background 0.2s; }
.fav-btn:hover { transform: scale(1.12); }
.fav-btn.saved { background: var(--secondary); color: var(--primary-dark); }
.play-btn { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) translateZ(40px); width: 64px; height: 64px; background: rgba(255,255,255,0.25); backdrop-filter: blur(10px); border: 2px solid #fff; border-radius: 50%; display: flex; justify-content: center; align-items: center; color: #fff; font-size: 1.5rem; transition: all 0.35s; z-index: 2; }
.tilt-card:hover .play-btn { background: var(--secondary); border-color: var(--secondary); color: var(--primary-dark); transform: translate(-50%, -50%) translateZ(60px) scale(1.15); box-shadow: var(--shadow-neon); }
.prof-body { padding: 2rem; flex: 1; display: flex; flex-direction: column; transform: translateZ(20px); background: #fff; }
.prof-body h3 { font-size: 1.4rem; font-weight: 900; margin-bottom: 0.6rem; color: var(--primary-dark); }
.prof-body p { color: var(--text-mut); font-size: 0.95rem; margin-bottom: 1.4rem; flex: 1; font-weight: 500; }
.prof-more { color: var(--primary); font-weight: 800; font-size: 0.9rem; display: flex; align-items: center; gap: 0.5rem; transition: gap 0.3s, color 0.3s; text-transform: uppercase; letter-spacing: 0.5px; text-align: left; padding: 0; align-self: flex-start; }
.tilt-card:hover .prof-more { gap: 0.9rem; color: var(--secondary); }

/* Відгуки (окреме оформлення для ЗВО та платформи) */
.review-card { background: #fff; padding: 2.2rem; border-radius: 24px; box-shadow: var(--shadow-sm); border: 1px solid var(--border); transition: transform 0.3s, box-shadow 0.3s; height: 100%; display: flex; flex-direction: column; }
.review-card:hover { transform: translateY(-6px); box-shadow: var(--shadow-md); border-color: var(--primary-light); }
.review-card.uni-card { border-top: 4px solid var(--primary); }
.review-card.platform-card { border-top: 4px solid var(--secondary); }
.r-name { font-weight: 900; color: var(--primary-dark); font-size: 1.12rem; }
.r-text { color: var(--text-mut); font-weight: 500; font-size: 0.95rem; font-style: italic; flex: 1; line-height: 1.6; }
.r-stars { color: var(--secondary); font-size: 1.2rem; letter-spacing: 1px; }
.r-top { display: flex; align-items: center; gap: 1rem; margin-bottom: 1rem; }
.r-ico { width: 50px; height: 50px; border-radius: 50%; background: var(--bg-main); display: flex; align-items: center; justify-content: center; font-size: 1.35rem; flex-shrink: 0; }
.r-ico.platform-ico { background: rgba(243, 183, 47, 0.24); }
.r-ut { flex: 1; min-width: 0; }
.r-fac { font-size: 0.85rem; color: var(--text-mut); font-weight: 600; }
.r-rating { display: flex; align-items: center; gap: 0.6rem; margin-bottom: 0.9rem; flex-wrap: wrap; }
.r-rating b { font-weight: 900; color: var(--primary-dark); }
.r-date { font-size: 0.8rem; color: var(--text-mut); font-weight: 600; }
.r-tags { margin-top: 1.1rem; padding-top: 0.9rem; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 0.35rem; }
.r-tags li { display: flex; gap: 0.5rem; font-size: 0.88rem; font-weight: 600; color: var(--text-dark); }
.r-tags li::before { content: '✓'; color: var(--primary-light); font-weight: 900; }
.r-author { display: flex; align-items: center; gap: 0.8rem; margin-top: 1.1rem; padding-top: 0.9rem; border-top: 1px solid var(--border); }
.r-ava { width: 38px; height: 38px; border-radius: 50%; background: var(--bg-main); color: var(--primary-dark); font-weight: 900; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.r-who { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
.r-who b { font-weight: 800; color: var(--text-dark); }
.r-who span { font-size: 0.8rem; color: var(--text-mut); font-weight: 600; }
.r-role { font-size: 0.78rem; font-weight: 800; padding: 0.35rem 0.85rem; border-radius: 50px; background: var(--bg-main); color: var(--primary); flex-shrink: 0; }
.r-role.platform-role { background: rgba(243, 183, 47, 0.25); color: var(--primary-dark); }

/* Вибір тегів у формах відгуків */
.tag-picker { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.2rem; }
.tag-chip { padding: 0.5rem 0.95rem; border-radius: 50px; border: 2px solid var(--border); background: #fff; font-size: 0.84rem; font-weight: 700; color: var(--text-mut); transition: all 0.2s; }
.tag-chip:hover { border-color: var(--primary-light); color: var(--primary); }
.tag-chip.active { background: var(--primary); border-color: var(--primary); color: #fff; }

/* FAQ */
.accordion { max-width: 850px; margin: 0 auto; display: flex; flex-direction: column; gap: 1.1rem; }
.acc-item { background: #fff; border: 1px solid var(--border); border-radius: 16px; overflow: hidden; transition: all 0.3s; box-shadow: var(--shadow-sm); }
.acc-item:hover { border-color: var(--primary); box-shadow: var(--shadow-md); }
.acc-head { margin: 0; font: inherit; }
.acc-btn { width: 100%; padding: 1.6rem 2rem; display: flex; justify-content: space-between; align-items: center; text-align: left; gap: 1rem; border-radius: 16px; }
.acc-q { font-size: 1.1rem; font-weight: 800; color: var(--primary-dark); }
.acc-ico { font-size: 1.7rem; font-weight: 300; transition: transform 0.35s; color: var(--primary); background: var(--bg-main); width: 38px; height: 38px; border-radius: 50%; display: flex; justify-content: center; align-items: center; flex-shrink: 0; }
.acc-item.open .acc-ico { transform: rotate(45deg); background: var(--primary); color: #fff; }
.acc-body { max-height: 0; overflow: hidden; transition: max-height 0.45s, padding 0.45s, opacity 0.45s, visibility 0.45s; padding: 0 2rem; opacity: 0; visibility: hidden; }
.acc-item.open .acc-body { max-height: 300px; padding: 0 2rem 1.6rem; opacity: 1; visibility: visible; }
.acc-body p { color: var(--text-mut); font-size: 1rem; font-weight: 500; }

/* CTA & Форма зворотного зв'язку */
.cta-sec { margin-top: 3rem; padding: 5.5rem 2rem; border-radius: 32px; background: linear-gradient(135deg, var(--primary-dark), var(--primary)); text-align: center; color: #fff; position: relative; overflow: hidden; box-shadow: 0 30px 60px rgba(16, 64, 60, 0.4); }
.cta-sec::before { content: ''; position: absolute; inset: 0; background: radial-gradient(circle at top right, rgba(243, 183, 47, 0.15), transparent 50%), radial-gradient(circle at bottom left, rgba(255, 255, 255, 0.1), transparent 50%); }
.cta-content { position: relative; z-index: 2; max-width: 720px; margin: 0 auto; }
.cta-sec h2 { font-size: clamp(2.2rem, 4vw, 3.4rem); font-weight: 900; margin-bottom: 1rem; letter-spacing: -1px; }
.cta-sec p { font-size: 1.1rem; margin-bottom: 2.2rem; opacity: 0.92; font-weight: 500; }
.fb-form { display: flex; flex-direction: column; gap: 1rem; text-align: left; }
.fb-field { display: flex; flex-direction: column; gap: 0.35rem; }
.fb-label { font-size: 0.85rem; font-weight: 700; opacity: 0.92; }
.fb-form select, .fb-form textarea, .fb-form input { width: 100%; padding: 0.95rem 1.25rem; border-radius: 14px; border: 2px solid transparent; font-family: inherit; font-size: 0.98rem; font-weight: 600; outline: none; background: rgba(255,255,255,0.96); color: var(--text-dark); }
.fb-form select:focus, .fb-form textarea:focus, .fb-form input:focus { border-color: var(--secondary); }
.field-err { font-size: 0.82rem; font-weight: 700; color: #FFE1E1; background: rgba(217, 56, 58, 0.28); padding: 0.35rem 0.75rem; border-radius: 8px; }
.field-err-light { font-size: 0.82rem; font-weight: 700; color: var(--danger); margin-top: -1rem; margin-bottom: 1rem; }
.captcha-row { display: flex; align-items: center; gap: 0.8rem; flex-wrap: wrap; background: rgba(255,255,255,0.14); padding: 0.9rem 1.1rem; border-radius: 14px; }
.captcha-row.light { background: var(--bg-main); border: 1px solid var(--border); color: var(--text-dark); margin-bottom: 1.2rem; }
.captcha-q { font-weight: 800; font-size: 0.95rem; }
.captcha-row input { width: 100px !important; text-align: center; padding: 0.65rem 0.8rem !important; margin-bottom: 0 !important; }
.captcha-refresh { font-size: 0.8rem; font-weight: 800; text-decoration: underline; opacity: 0.9; }
.fb-meta { display: flex; justify-content: space-between; font-size: 0.78rem; opacity: 0.85; font-weight: 600; }
.fb-done { background: rgba(255,255,255,0.15); border: 1px solid rgba(255,255,255,0.25); padding: 1.8rem; border-radius: 18px; text-align: left; }
.fb-done h3 { font-size: 1.25rem; margin-bottom: 0.5rem; }
.fb-ticket-id { display: inline-block; background: var(--secondary); color: var(--primary-dark); font-weight: 900; padding: 0.25rem 0.8rem; border-radius: 8px; margin: 0.4rem 0 0.8rem; }
.fb-done-actions { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-top: 1.2rem; }
.fb-history { margin-top: 2rem; text-align: left; background: rgba(0,0,0,0.16); padding: 1.2rem 1.4rem; border-radius: 16px; }
.fb-history summary { cursor: pointer; font-weight: 800; font-size: 0.92rem; }
.fb-history ul { margin-top: 0.9rem; display: flex; flex-direction: column; gap: 0.6rem; }
.fb-history li { display: flex; justify-content: space-between; align-items: center; gap: 0.8rem; flex-wrap: wrap; font-size: 0.85rem; background: rgba(255,255,255,0.1); padding: 0.65rem 0.9rem; border-radius: 10px; }

/* Footer */
.footer { padding: 4.5rem 2rem 3rem; text-align: center; color: var(--text-mut); font-size: 0.95rem; font-weight: 600; }
.footer-logo { font-size: 1.8rem; font-weight: 900; color: var(--primary-dark); display: inline-flex; align-items: center; gap: 0.5rem; margin-bottom: 1.2rem; letter-spacing: -0.5px; }
.footer-logo span { color: var(--secondary); font-size: 2rem; }
.footer p { margin-top: 1.2rem; border-top: 1px solid var(--border); padding-top: 2rem; display: inline-block; width: 100%; max-width: 900px; }

/* Reveal */
.rv { opacity: 0; transition: opacity 0.7s var(--ease), transform 0.7s var(--ease); transition-delay: calc(var(--d) * 1s); }
.rv-up { transform: translateY(40px); }
.rv-left { transform: translateX(-40px); }
.rv-right { transform: translateX(40px); }
.rv-scale { transform: scale(0.94); }
.rv.in { opacity: 1; transform: translate(0) scale(1); }

/* Toast-сповіщення */
.toast-stack { position: fixed; top: 88px; right: 20px; z-index: 1200; display: flex; flex-direction: column; gap: 0.65rem; max-width: 360px; width: calc(100vw - 40px); pointer-events: none; }
.toast { pointer-events: auto; display: flex; align-items: center; gap: 0.75rem; background: #fff; color: var(--text-dark); padding: 0.9rem 1.1rem; border-radius: 14px; box-shadow: var(--shadow-lg); border-left: 5px solid var(--primary); font-size: 0.9rem; font-weight: 700; animation: rv-up 0.3s var(--ease); }
.toast-success { border-left-color: #1B9E68; }
.toast-error { border-left-color: var(--danger); }
.toast-ico { width: 24px; height: 24px; border-radius: 50%; background: var(--bg-main); color: var(--primary-dark); display: flex; align-items: center; justify-content: center; font-weight: 900; flex-shrink: 0; }
.toast-error .toast-ico { background: #FDE8E8; color: var(--danger); }
.toast-msg { flex: 1; }
.toast-x { font-size: 0.85rem; opacity: 0.6; padding: 0.2rem; }
.toast-x:hover { opacity: 1; }

/* Швидкий фідбек та кнопка Вгору */
.qfb-wrap { position: fixed; left: 24px; bottom: 24px; z-index: 190; display: flex; flex-direction: column; align-items: flex-start; gap: 0.75rem; }
.qfb-btn { background: #fff; color: var(--primary-dark); border: 2px solid var(--primary); padding: 0.75rem 1.2rem; border-radius: 50px; font-weight: 800; font-size: 0.85rem; box-shadow: var(--shadow-md); display: inline-flex; align-items: center; gap: 0.5rem; transition: transform 0.25s, background 0.25s; }
.qfb-btn:hover { transform: translateY(-3px); background: var(--primary); color: #fff; }
.qfb-btn.rated { border-color: var(--primary-light); opacity: 0.9; }
.qfb-card { width: 310px; max-width: calc(100vw - 48px); background: #fff; border: 1px solid var(--border); border-radius: 20px; padding: 1.2rem; box-shadow: var(--shadow-lg); animation: rv-up 0.25s var(--ease); }
.qfb-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.9rem; color: var(--primary-dark); }
.qfb-votes { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; margin-bottom: 0.8rem; }
.qfb-votes button { padding: 0.7rem 0.5rem; border-radius: 12px; border: 2px solid var(--border); font-weight: 800; font-size: 0.82rem; color: var(--text-dark); transition: all 0.2s; }
.qfb-votes button.active, .qfb-votes button:hover { border-color: var(--primary); background: var(--bg-main); color: var(--primary-dark); }
.qfb-card textarea { width: 100%; border: 2px solid var(--border); border-radius: 12px; padding: 0.7rem; font-family: inherit; font-size: 0.88rem; margin-bottom: 0.75rem; resize: none; }
.qfb-send { width: 100%; padding: 0.75rem 1rem; font-size: 0.82rem; }
.qfb-done p { font-size: 0.88rem; color: var(--text-mut); margin-bottom: 0.6rem; }
.qfb-link { color: var(--primary); font-weight: 800; font-size: 0.85rem; text-decoration: underline; }
.back-top { position: fixed; right: 38px; bottom: 118px; z-index: 185; width: 48px; height: 48px; border-radius: 50%; background: #fff; border: 2px solid var(--border); color: var(--primary-dark); font-size: 1.2rem; font-weight: 900; box-shadow: var(--shadow-md); display: flex; align-items: center; justify-content: center; opacity: 0; pointer-events: none; transform: translateY(15px); transition: all 0.3s; }
.back-top.show { opacity: 1; pointer-events: auto; transform: translateY(0); }
.back-top:hover { background: var(--primary); color: #fff; border-color: var(--primary); }

/* AI-чат */
.ai { position: fixed; right: 28px; bottom: 24px; z-index: 200; display: flex; flex-direction: column; align-items: flex-end; gap: 1rem; }
.ai-fab { width: 72px; height: 72px; border-radius: 50%; background: #fff; border: 3px solid var(--primary); box-shadow: var(--shadow-lg); cursor: pointer; position: relative; overflow: hidden; transition: transform 0.3s; }
.ai-fab:hover { transform: scale(1.12) rotate(-6deg); }
.ai-fab.hidden { opacity: 0; pointer-events: none; transform: scale(0.5); }
.fab-sprite { position: absolute; inset: -15%; background-size: 400% auto; background-position: 84% 15%; pointer-events: none; }
.ping { position: absolute; top: 4px; right: 4px; width: 15px; height: 15px; background: var(--secondary); border-radius: 50%; }
.ping::after { content: ''; position: absolute; inset: 0; border-radius: 50%; background: var(--secondary); animation: ping 2s infinite; }
@keyframes ping { 0% { transform: scale(1); opacity: 0.7; } 70%, 100% { transform: scale(2.2); opacity: 0; } }
.ai-panel { position: absolute; bottom: 0; right: 0; width: 390px; height: 620px; max-height: 84vh; background: var(--bg-glass); backdrop-filter: blur(25px); border-radius: 24px; border: 1px solid rgba(255,255,255,0.8); box-shadow: 0 35px 70px rgba(0,0,0,0.2); display: flex; flex-direction: column; overflow: hidden; transform: translateY(30px) scale(0.95); opacity: 0; pointer-events: none; visibility: hidden; transition: transform 0.45s var(--ease-spring), opacity 0.35s, visibility 0.35s; transform-origin: bottom right; }
.ai-panel.open { transform: translateY(0) scale(1); opacity: 1; pointer-events: auto; visibility: visible; }
.ai-head { background: var(--primary); color: #fff; padding: 1.25rem; display: flex; align-items: center; gap: 1rem; border-bottom: 4px solid var(--secondary); }
.ai-ava { width: 48px; height: 48px; border-radius: 50%; background: #fff; overflow: hidden; position: relative; border: 2px solid var(--secondary); flex-shrink: 0; }
.ava-sprite { position: absolute; inset: -20%; background-size: 400% auto; background-position: 85% 10%; }
.ai-head b { font-size: 1.15rem; display: block; line-height: 1; font-weight: 900; text-transform: uppercase; }
.ai-head .badge { font-size: 0.72rem; background: rgba(255,255,255,0.2); color: #fff; padding: 3px 8px; border-radius: 6px; font-weight: 800; }
.ai-close { margin-left: auto; width: 36px; height: 36px; border-radius: 50%; background: rgba(255,255,255,0.15); display: flex; justify-content: center; align-items: center; transition: background 0.3s, transform 0.3s; font-size: 1.1rem; }
.ai-close:hover { background: var(--secondary); color: var(--primary-dark); transform: rotate(90deg); }
.ai-body { flex: 1; padding: 1.3rem; overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: 1rem; background: rgba(255,255,255,0.6); }
.msg-wrap { display: flex; flex-direction: column; max-width: 85%; animation: rv-up 0.35s var(--ease-spring); }
.msg-wrap.bot { align-self: flex-start; }
.msg-wrap.me { align-self: flex-end; align-items: flex-end; }
.msg { padding: 0.9rem 1.25rem; font-size: 0.92rem; line-height: 1.5; border-radius: 16px; font-weight: 600; }
.bot .msg { background: #fff; color: var(--text-dark); border-bottom-left-radius: 6px; box-shadow: var(--shadow-sm); border: 1px solid var(--border); }
.me .msg { background: var(--primary); color: #fff; border-bottom-right-radius: 6px; box-shadow: 0 5px 15px rgba(25, 100, 94, 0.3); }
.msg.dots { display: flex; gap: 5px; align-items: center; }
.msg.dots i { width: 8px; height: 8px; border-radius: 50%; background: var(--primary-light); animation: blink 1s infinite ease-in-out; }
.msg.dots i:nth-child(2) { animation-delay: 0.15s; }
.msg.dots i:nth-child(3) { animation-delay: 0.3s; }
@keyframes blink { 0%, 80%, 100% { opacity: 0.25; transform: translateY(0); } 40% { opacity: 1; transform: translateY(-3px); } }
.msg-act { margin-top: 0.5rem; background: var(--secondary); color: var(--primary-dark); font-weight: 900; font-size: 0.8rem; padding: 0.5rem 1.1rem; border-radius: 50px; align-self: flex-start; text-transform: uppercase; }
.kb { display: flex; flex-direction: column; gap: 0.4rem; margin-top: 0.5rem; width: 100%; min-width: 220px; }
.kb button { background: #fff; border: 1px solid var(--primary-light); color: var(--primary); font-weight: 800; font-size: 0.84rem; padding: 0.65rem 0.9rem; border-radius: 12px; transition: all 0.2s; }
.kb button:hover { background: var(--primary); color: #fff; }
.chips { padding: 0.5rem 1rem 0.8rem; display: flex; gap: 0.45rem; background: rgba(255,255,255,0.6); }
.chips button { flex: 1; padding: 0.55rem 0.4rem; background: #fff; border: 1px solid var(--primary-light); border-radius: 12px; font-size: 0.76rem; font-weight: 800; color: var(--primary); }
.chips button:hover { background: var(--primary); color: #fff; }
.ai-input { position: relative; padding: 1rem; background: #fff; border-top: 1px solid var(--border); display: flex; gap: 0.7rem; align-items: center; }
.ai-input input { flex: 1; min-width: 0; padding: 0.85rem 1.2rem; border-radius: 50px; border: 2px solid var(--bg-main); outline: none; font-family: inherit; font-size: 0.92rem; font-weight: 600; background: var(--bg-main); }
.ai-input input:focus { border-color: var(--primary-light); background: #fff; }
.ai-input button { flex-shrink: 0; width: 46px; height: 46px; border-radius: 50%; background: var(--bg-main); color: var(--text-mut); display: flex; justify-content: center; align-items: center; transition: all 0.25s; pointer-events: none; }
.ai-input button.active { background: var(--primary); color: #fff; pointer-events: auto; }
.ai-input svg { width: 20px; height: 20px; }
.ai-input .menu-btn { pointer-events: auto; font-size: 1.15rem; color: var(--primary); }
.ai-input .menu-btn:hover { background: var(--primary); color: #fff; }
.ai-dd { position: absolute; bottom: calc(100% - 4px); left: 1rem; background: #fff; border: 1px solid var(--border); border-radius: 16px; box-shadow: var(--shadow-md); padding: 0.4rem; display: flex; flex-direction: column; min-width: 220px; z-index: 5; }
.ai-input .ai-dd button { width: 100%; height: auto; border-radius: 10px; padding: 0.75rem 0.9rem; text-align: left; font-weight: 800; font-size: 0.88rem; color: var(--primary-dark); background: none; pointer-events: auto; justify-content: flex-start; }
.ai-input .ai-dd button:hover { background: var(--bg-main); }

/* Модальні вікна та опитування */
.modal-overlay { position: fixed; inset: 0; background: rgba(29, 45, 42, 0.85); backdrop-filter: blur(10px); z-index: 1000; display: flex; justify-content: center; align-items: center; padding: 2rem; opacity: 0; animation: fadeIn 0.25s forwards; }
@keyframes fadeIn { to { opacity: 1; } }
.modal-content { background: #fff; width: 100%; max-width: 820px; max-height: 90vh; overflow-y: auto; overscroll-behavior: contain; border-radius: 24px; position: relative; transform: translateY(30px) scale(0.96); opacity: 0; animation: popIn 0.4s var(--ease-spring) forwards; box-shadow: 0 50px 100px rgba(0,0,0,0.4); }
@keyframes popIn { to { transform: translateY(0) scale(1); opacity: 1; } }
.modal-close { position: absolute; top: 1.2rem; right: 1.2rem; width: 42px; height: 42px; background: rgba(0,0,0,0.65); color: #fff; border-radius: 50%; display: flex; justify-content: center; align-items: center; z-index: 10; font-size: 1.15rem; transition: all 0.25s; border: 2px solid rgba(255,255,255,0.2); }
.modal-close:hover { background: var(--secondary); color: var(--primary-dark); transform: rotate(90deg); }
.m-video { width: 100%; aspect-ratio: 16/9; background: #000; object-fit: cover; display: block; border-radius: 24px 24px 0 0; }
.m-body { padding: 3rem; }
.m-body h2 { font-size: 2rem; font-weight: 900; color: var(--primary-dark); margin-bottom: 0.9rem; padding-right: 2.5rem; }
.m-body h3 { font-size: 1.25rem; font-weight: 800; color: var(--primary); margin: 2rem 0 0.8rem; }
.m-body p { font-size: 1.05rem; color: var(--text-mut); margin-bottom: 1.2rem; font-weight: 500; }
.m-body ul { padding-left: 1.4rem; margin-bottom: 1.8rem; }
.m-body li { margin-bottom: 0.55rem; font-weight: 700; list-style-type: disc; color: var(--text-dark); }
.modal-content .btn { width: 100%; margin-top: 1.2rem; padding: 1.1rem; font-size: 1rem; }
.m-spec { font-size: 1.1rem; font-weight: 800; color: var(--primary); margin-bottom: 0.35rem; }
.m-mods { display: flex; flex-direction: column; gap: 1rem; counter-reset: mod; margin-top: 1.6rem; }
.m-mod { background: var(--bg-main); border: 1px solid var(--border); border-radius: 16px; padding: 1.5rem 1.5rem 1.5rem 4.2rem; position: relative; }
.m-mod::before { counter-increment: mod; content: '0' counter(mod); position: absolute; left: 1.4rem; top: 1.5rem; font-weight: 900; font-size: 1.15rem; color: var(--primary-light); opacity: 0.7; }
.m-mod-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.4rem; gap: 0.5rem; }
.m-mod-head h4 { font-size: 1.1rem; font-weight: 900; color: var(--text-dark); }
.m-mod-head span { background: rgba(25, 100, 94, 0.1); color: var(--primary-dark); font-weight: 800; font-size: 0.8rem; padding: 0.35rem 0.9rem; border-radius: 50px; text-transform: uppercase; }
.m-mod p { color: var(--text-mut); font-size: 0.96rem; margin: 0; }
.survey-wrap { margin-top: 1rem; }
.survey-done { background: rgba(25, 100, 94, 0.1); color: var(--primary-dark); margin-top: 1.5rem; padding: 1.5rem; border-radius: 16px; font-weight: 700; font-size: 1.05rem; }
.survey-progress { display: flex; gap: 6px; margin-bottom: 1.6rem; }
.survey-progress-bar { flex: 1; height: 6px; background: var(--bg-main); border-radius: 3px; transition: background 0.3s; }
.survey-progress-bar.active { background: var(--primary); }
.s-q { font-weight: 800; color: var(--primary-dark); font-size: 1.05rem; margin-bottom: 0.7rem; margin-top: 1.3rem; }
.s-radio-group { display: flex; flex-direction: column; gap: 0.45rem; margin-bottom: 1.2rem; }
.s-radio-group label { display: flex; align-items: center; gap: 0.75rem; font-weight: 600; font-size: 0.96rem; color: var(--text-dark); cursor: pointer; padding: 0.45rem 0.6rem; border-radius: 8px; }
.s-radio-group label:hover { background: var(--bg-main); }
.s-radio-group input[type="radio"] { width: 1.15rem; height: 1.15rem; accent-color: var(--primary); }
.s-stars { display: flex; gap: 0.25rem; font-size: 1.9rem; user-select: none; margin-bottom: 1.2rem; }
.s-star { color: #b9c5c2; transition: color 0.2s, transform 0.1s; line-height: 1; padding: 0.1rem; }
.s-star.active { color: var(--secondary); }
.s-input, .s-textarea, .s-select { width: 100%; padding: 0.95rem 1.2rem; border-radius: 12px; border: 2px solid var(--border); font-family: inherit; font-size: 0.98rem; font-weight: 600; outline: none; background: #fff; margin-bottom: 1.2rem; color: var(--text-dark); }
.s-input:focus, .s-textarea:focus, .s-select:focus { border-color: var(--primary-light); }
.s-review { border-top: 1px solid var(--border); margin-top: 1.5rem; padding-top: 1.2rem; }
.s-nav { display: flex; gap: 1rem; margin-top: 1.5rem; justify-content: flex-end; }
.s-nav .btn { width: auto; margin-top: 0; }
.center-row { text-align: center; margin-top: 3rem; display: flex; gap: 1rem; justify-content: center; flex-wrap: wrap; }

@media (hover: none) {
  .tilt-card, .tilt-card:hover { transform: none !important; }
  .prof-body { transform: none; }
  .play-btn, .tilt-card:hover .play-btn { transform: translate(-50%, -50%) !important; }
  .review-card:hover, .btn:hover, .filter-btn:hover { transform: none; }
}
@media (max-width: 1120px) {
  .nav-links { gap: 1rem; padding: 0.7rem 1.3rem; }
  .nav-links a { font-size: 0.78rem; }
}
@media (max-width: 960px) {
  .nav-links, .nav-fb { display: none; }
  .burger { display: flex; }
  .mobile-menu { display: flex; flex-direction: column; position: absolute; top: 100%; left: 0; right: 0; background: #fff; padding: 0 1rem; box-shadow: var(--shadow-md); max-height: 0; overflow: hidden; opacity: 0; visibility: hidden; transition: max-height 0.35s var(--ease), opacity 0.25s, visibility 0.25s; }
  .mobile-menu.open { max-height: 80vh; padding: 0.5rem 1rem 1rem; opacity: 1; visibility: visible; }
  .mobile-menu a { padding: 1rem 0.5rem; font-weight: 800; text-transform: uppercase; color: var(--primary-dark); border-bottom: 1px solid var(--border); }
  .mobile-menu a:last-child { border-bottom: 0; }
}
@media (max-width: 900px) {
  .hero { grid-template-columns: 1fr; padding: 7rem 1.5rem 140px; text-align: center; }
  .hero-slogan, .hero p { margin-left: auto; margin-right: auto; }
  .hero-actions { justify-content: center; }
  .hero-right { min-height: 360px; }
  .hero-mascot { height: 340px; }
  .hero-assist { display: none; }
}
@media (max-width: 768px) {
  .container { padding: 0 1rem; }
  .nav { padding: 0.8rem 0; }
  .blobs-wrap { display: none; }
  .modal-overlay { padding: 0; align-items: flex-end; }
  .modal-content { max-height: 92dvh; border-radius: 24px 24px 0 0; }
  .hero { padding: 6rem 1rem 110px; min-height: auto; }
  .hero h1 { font-size: 1.9rem; }
  .hero-actions .btn { width: 100%; }
  .sec { padding: 3.5rem 0; }
  .filters { flex-wrap: nowrap; justify-content: flex-start; overflow-x: auto; gap: 0.55rem; margin: 0 -1rem 1.8rem; padding: 0.3rem 1rem 0.7rem; scrollbar-width: none; }
  .filters::-webkit-scrollbar { display: none; }
  .filter-btn { flex-shrink: 0; padding: 0.65rem 1.15rem; font-size: 0.84rem; }
  .m-body { padding: 1.5rem 1.2rem 2rem; }
  .m-body h2 { font-size: 1.5rem; }
  .m-mod { padding: 1.2rem 1rem 1.2rem 3.2rem; }
  .m-mod::before { left: 1rem; top: 1.2rem; }
  .cta-sec { padding: 3rem 1.2rem; border-radius: 24px; }
  .qfb-wrap { left: 14px; bottom: 16px; }
  .back-top { right: 20px; bottom: 96px; width: 42px; height: 42px; }
  .ai-input input, .fb-form select, .fb-form textarea, .fb-form input, .s-input, .s-textarea, .s-select, .search-box input { font-size: 16px; }
}
@media (max-width: 600px) {
  .ai { right: 14px; bottom: calc(14px + env(safe-area-inset-bottom)); }
  .ai-fab { width: 60px; height: 60px; }
  .ai-panel { position: fixed; inset: 0; width: 100%; height: 100dvh; max-height: none; border-radius: 0; border: 0; }
  .s-nav { flex-direction: column; }
  .s-nav .btn { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; scroll-behavior: auto !important; }
  .rv { opacity: 1; transform: none; }
  .ping::after { animation: none; }
}
`;

/* ============================================================
   8. ГОЛОВНИЙ КОМПОНЕНТ СТОРІНКИ
   ============================================================ */
const MainPage = () => {
  // Фільтри, пошук та збереження обраного
  const [cat, setCat] = useState('all');
  const [profQuery, setProfQuery] = useState('');
  const [favorites, setFavorites] = useState(() => DataStore.read(STORAGE_KEYS.favorites, []));

  // Окремий пошук і сортування для ВІДГУКІВ ПРО ЗВО
  const [uniReviewQuery, setUniReviewQuery] = useState('');
  const [uniReviewSort, setUniReviewSort] = useState('newest');

  // Окремий пошук і сортування для ВІДГУКІВ ПРО ПЛАТФОРМУ
  const [platformReviewQuery, setPlatformReviewQuery] = useState('');
  const [platformReviewSort, setPlatformReviewSort] = useState('newest');

  // Стан інтерфейсу та сповіщень
  const [modal, setModal] = useState(null);
  const [scrolled, setScrolled] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const [menu, setMenu] = useState(false);
  const [lateReady, setLateReady] = useState(false);
  const [toasts, setToasts] = useState([]);

  // Окремі списки відгуків (із збереженням попередніх локальних відгуків ЗВО)
  const [uniReviewsList, setUniReviewsList] = useState(() => {
    const savedUni = DataStore.read(STORAGE_KEYS.uniReviews, null);
    if (Array.isArray(savedUni)) return [...savedUni, ...INITIAL_UNI_REVIEWS];
    const legacy = DataStore.read(STORAGE_KEYS.legacyReviews, []);
    const migrated = Array.isArray(legacy) ? legacy.filter((r) => r.uni !== PLATFORM_REVIEW_MARKER) : [];
    return [...migrated, ...INITIAL_UNI_REVIEWS];
  });

  const [platformReviewsList, setPlatformReviewsList] = useState(() => {
    const savedPlatform = DataStore.read(STORAGE_KEYS.platformReviews, []);
    return [...(Array.isArray(savedPlatform) ? savedPlatform : []), ...INITIAL_PLATFORM_REVIEWS];
  });

  const [submissionsHistory, setSubmissionsHistory] = useState(() => DataStore.read(STORAGE_KEYS.submissions, []));

  // Форма зворотного зв'язку (з автозбереженням чернетки, honeypot та антиспам-капчею)
  const [fb, setFb] = useState(() => {
    const draft = DataStore.read(STORAGE_KEYS.draftFb, null);
    return {
      type: draft?.type || 'feedback',
      text: draft?.text || '',
      contact: draft?.contact || '',
      website: '', // honeypot
      captchaInput: '',
      sentTicket: null
    };
  });
  const [fbCaptcha, setFbCaptcha] = useState(() => Security.createCaptcha());
  const [fbErrors, setFbErrors] = useState({});
  const [fbSubmitting, setFbSubmitting] = useState(false);
  const fbStartedAt = useRef(Date.now());

  // Окрема форма: ВІДГУК ПРО ЗВО
  const [uniReviewData, setUniReviewData] = useState(() => ({
    ...UNI_REVIEW_INITIAL,
    ...(DataStore.read(STORAGE_KEYS.draftUniReview, {}) || {})
  }));
  const [uniReviewHoney, setUniReviewHoney] = useState('');
  const [uniReviewCaptcha, setUniReviewCaptcha] = useState(() => Security.createCaptcha());
  const [uniReviewCaptchaInput, setUniReviewCaptchaInput] = useState('');
  const [uniReviewErrors, setUniReviewErrors] = useState({});
  const [uniReviewSubmitting, setUniReviewSubmitting] = useState(false);
  const [uniReviewSentTicket, setUniReviewSentTicket] = useState(null);
  const uniReviewStartedAt = useRef(Date.now());

  // Окрема форма: ОПИТУВАННЯ + ВІДГУК ПРО ПЛАТФОРМУ (3 кроки)
  const [surveyStep, setSurveyStep] = useState(1);
  const [surveyData, setSurveyData] = useState(() => ({
    ...PLATFORM_SURVEY_INITIAL,
    ...(DataStore.read(STORAGE_KEYS.draftSurvey, {}) || {})
  }));
  const [surveyHoney, setSurveyHoney] = useState('');
  const [surveyCaptcha, setSurveyCaptcha] = useState(() => Security.createCaptcha());
  const [surveyCaptchaInput, setSurveyCaptchaInput] = useState('');
  const [surveyErrors, setSurveyErrors] = useState({});
  const [surveySubmitting, setSurveySubmitting] = useState(false);
  const [surveySentTicket, setSurveySentTicket] = useState(null);
  const surveyStartedAt = useRef(Date.now());

  const [variant] = useState(getVariant);
  const barRef = useRef(null);
  const modalCloseRef = useRef(null);
  const trackedForms = useRef(new Set());
  const trackedSections = useRef(new Set());

  // Система Toast-сповіщень (замість alert)
  const notify = useCallback((text, type = 'info') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev.slice(-2), { id, text, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Автозбереження чернеток усіх форм у DataStore
  useEffect(() => {
    if (!fb.sentTicket) {
      DataStore.write(STORAGE_KEYS.draftFb, { type: fb.type, text: fb.text, contact: fb.contact });
    }
  }, [fb.type, fb.text, fb.contact, fb.sentTicket]);

  useEffect(() => {
    if (!uniReviewSentTicket) {
      DataStore.write(STORAGE_KEYS.draftUniReview, uniReviewData);
    }
  }, [uniReviewData, uniReviewSentTicket]);

  useEffect(() => {
    if (!surveySentTicket) {
      DataStore.write(STORAGE_KEYS.draftSurvey, surveyData);
    }
  }, [surveyData, surveySentTicket]);

  // SEO, шрифт, GA4
  useEffect(() => {
    document.title = 'Абітурієнт+ | Усвідомлений вибір професії та чесний вступ';
    document.documentElement.lang = 'uk';

    const setMetaTag = (name, content, isProperty = false) => {
      const attr = isProperty ? 'property' : 'name';
      let meta = document.querySelector(`meta[${attr}="${name}"]`);
      if (!meta) {
        meta = document.createElement('meta');
        meta.setAttribute(attr, name);
        document.head.appendChild(meta);
      }
      meta.setAttribute('content', content);
    };
    setMetaTag('description', 'Платформа для абітурієнтів: обирай професію за допомогою відеовізиток, читай чесні відгуки про ЗВО та відгуки про платформу окремо.');
    setMetaTag('og:title', 'Абітурієнт+ | Чесний вибір майбутнього', true);
    setMetaTag('og:description', 'Відеовізитки професій, відгуки про університети та відгуки про платформу без цензури.', true);
    setMetaTag('og:type', 'website', true);

    if (!document.getElementById('font-montserrat')) {
      const mk = (rel, href, extra = {}) => {
        const l = document.createElement('link');
        l.rel = rel;
        l.href = href;
        Object.entries(extra).forEach(([k, v]) => l.setAttribute(k, v));
        document.head.appendChild(l);
        return l;
      };
      mk('preconnect', 'https://fonts.googleapis.com');
      mk('preconnect', 'https://fonts.gstatic.com', { crossorigin: '' });
      const css = mk('stylesheet', FONT_URL, { id: 'font-montserrat', media: 'print' });
      css.onload = () => { css.media = 'all'; };
    }

    window.dataLayer = window.dataLayer || [];
    if (!window.gtag) {
      window.gtag = function gtag() { window.dataLayer.push(arguments); };
      window.gtag('js', new Date());
      window.gtag('config', GA_ID, { send_page_view: false });
    }
    const loadGA = () => {
      if (document.getElementById('ga-script')) return;
      const s = document.createElement('script');
      s.id = 'ga-script';
      s.async = true;
      s.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
      document.head.appendChild(s);
    };
    if (document.readyState === 'complete') idle(loadGA, 4000);
    else window.addEventListener('load', () => idle(loadGA, 4000), { once: true });

    idle(() => setLateReady(true), 2500);
  }, []);

  const trackEvent = useCallback((eventName, params = {}) => {
    if (typeof window !== 'undefined' && window.gtag) {
      window.gtag('event', eventName, { ...params, ab_variant: variant });
    }
  }, [variant]);

  useEffect(() => {
    document.documentElement.setAttribute('data-variant', variant);
    if (window.gtag) {
      window.gtag('set', 'user_properties', { ab_variant: variant });
      window.gtag('event', 'page_view', { page_title: 'Головна', page_path: '/', ab_variant: variant });
    }
  }, [variant]);

  // Оптимізований обробник скролу (прогрес-бар, навігація, кнопка Вгору, глибина скролу)
  useEffect(() => {
    const thresholds = [25, 50, 75, 100];
    const done = new Set();
    let ticking = false;
    let lastScrolled = false;
    let lastShowTop = false;
    let maxScroll = 0;

    const measure = () => { maxScroll = document.documentElement.scrollHeight - window.innerHeight; };
    const update = () => {
      ticking = false;
      const y = window.scrollY;
      const ratio = maxScroll > 0 ? Math.min(y / maxScroll, 1) : 0;
      if (barRef.current) barRef.current.style.transform = `scaleX(${ratio})`;

      const s = y > 50;
      if (s !== lastScrolled) { lastScrolled = s; setScrolled(s); }

      const topVisible = y > 500;
      if (topVisible !== lastShowTop) { lastShowTop = topVisible; setShowTop(topVisible); }

      if (maxScroll > 0) {
        const pct = ratio * 100;
        thresholds.forEach((t) => {
          if (pct >= t && !done.has(t)) { done.add(t); trackEvent('scroll_depth', { percent_scrolled: t }); }
        });
      }
    };
    const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };

    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(document.body);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', onScroll);
    };
  }, [trackEvent]);

  // Аналітика перегляду секцій
  useEffect(() => {
    const ids = ['professions', 'reviews', 'platform-reviews', 'faq', 'cta'];
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting && !trackedSections.current.has(entry.target.id)) {
          trackedSections.current.add(entry.target.id);
          trackEvent('page_view', { page_path: `/#${entry.target.id}` });
        }
      });
    }, { threshold: 0.3 });
    ids.forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });
    return () => io.disconnect();
  }, [trackEvent]);

  // Завантаження відгуків із Supabase з автоматичним розділенням на ЗВО та Платформу
  useEffect(() => {
    const elUni = document.getElementById('reviews');
    const elPlat = document.getElementById('platform-reviews');
    if (!elUni && !elPlat) return undefined;
    let cancelled = false;
    let fetched = false;

    const fetchReviews = async () => {
      if (fetched) return;
      fetched = true;
      try {
        const supabase = await getSupabase();
        const { data, error } = await supabase
          .from('reviews')
          .select('id, user_name, university, faculty, course, review_text, rating, created_at')
          .order('created_at', { ascending: false })
          .limit(80);
        if (cancelled) return;
        if (data && !error) {
          const dbUni = [];
          const dbPlatform = [];

          data.forEach((r) => {
            const isPlatform = r.university === PLATFORM_REVIEW_MARKER || r.course === 'Відгук про платформу';
            if (isPlatform) {
              dbPlatform.push({
                id: `db-plat-${r.id}`,
                name: r.user_name,
                role: r.faculty || 'Користувач платформи',
                tags: [],
                text: r.review_text,
                rating: Number(r.rating) || 5,
                date: new Date(r.created_at).getTime()
              });
            } else {
              dbUni.push({
                id: `db-uni-${r.id}`,
                name: r.user_name,
                uni: r.university || 'ЗВО не вказано',
                faculty: r.faculty || '',
                course: r.course || '',
                tags: [],
                text: r.review_text,
                rating: Number(r.rating) || 5,
                date: new Date(r.created_at).getTime()
              });
            }
          });

          const localUni = DataStore.read(STORAGE_KEYS.uniReviews, []);
          const seenUni = new Set(dbUni.map((r) => `${r.name}|${r.text}`));
          const uniqueLocalUni = (Array.isArray(localUni) ? localUni : []).filter((r) => !seenUni.has(`${r.name}|${r.text}`));
          setUniReviewsList([...uniqueLocalUni, ...dbUni, ...INITIAL_UNI_REVIEWS]);

          // Старі відгуки про платформу з таблиці reviews зливаємо зі станом (не перезаписуємо його)
          setPlatformReviewsList((prev) => mergePlatformReviews(dbPlatform, prev));
        }
      } catch (err) {
        console.warn('Працюємо з локальними відгуками (Supabase недоступний):', err);
      }
    };

    const io = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        io.disconnect();
        fetchReviews();
      }
    }, { rootMargin: '600px 0px' });

    if (elUni) io.observe(elUni);
    if (elPlat) io.observe(elPlat);
    return () => { cancelled = true; io.disconnect(); };
  }, []);

  // Завантаження відгуків про платформу з таблиці platform_reviews (Supabase)
  useEffect(() => {
    let cancelled = false;

    const loadPlatformReviews = async () => {
      try {
        const dbReviews = await PlatformReviewsAPI.fetchAll();
        if (cancelled || !dbReviews.length) return;

        setPlatformReviewsList((prev) => {
          // Відгуки з БД + локальні без дублів
          const merged = mergePlatformReviews(dbReviews, prev);
          persistPlatformReviewsLocally(merged);
          return merged;
        });
      } catch (err) {
        console.warn('Не вдалося завантажити відгуки про платформу з Supabase:', err);
      }
    };

    idle(loadPlatformReviews);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    document.body.style.overflow = modal || menu ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [modal, menu]);

  useEffect(() => {
    if (!modal) return undefined;
    const prevFocus = document.activeElement;
    const onKey = (e) => { if (e.key === 'Escape') setModal(null); };
    window.addEventListener('keydown', onKey);
    modalCloseRef.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener('keydown', onKey);
      if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus({ preventScroll: true });
    };
  }, [modal]);

  const handleFormStart = useCallback((formName) => {
    if (!trackedForms.current.has(formName)) {
      trackedForms.current.add(formName);
      trackEvent('form_start', { form_name: formName });
    }
  }, [trackEvent]);

  // Збереження / видалення з обраного
  const toggleFavorite = useCallback((e, profId) => {
    e.stopPropagation();
    setFavorites((prev) => {
      const exists = prev.includes(profId);
      const next = exists ? prev.filter((id) => id !== profId) : [...prev, profId];
      DataStore.write(STORAGE_KEYS.favorites, next);
      trackEvent('toggle_favorite', { prof_id: profId, saved: !exists });
      notify(exists ? 'Прибрано з обраних професій' : 'Професію збережено в «Обрані» ⭐', 'info');
      return next;
    });
  }, [notify, trackEvent]);

  // Фільтрація та пошук професій
  const profs = useMemo(() => {
    const q = profQuery.trim().toLowerCase();
    return PROFS.filter((p) => {
      if (cat === 'favorites' && !favorites.includes(p.id)) return false;
      if (cat !== 'all' && cat !== 'favorites' && p.cat !== cat) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q)
        || p.short.toLowerCase().includes(q)
        || p.full.toLowerCase().includes(q)
        || p.opps.some((o) => o.toLowerCase().includes(q))
      );
    });
  }, [cat, profQuery, favorites]);

  // Статистика, пошук та сортування ВІДГУКІВ ПРО ЗВО
  const uniReviewStats = useMemo(() => {
    const total = uniReviewsList.length;
    const avg = total ? (uniReviewsList.reduce((sum, r) => sum + (Number(r.rating) || 0), 0) / total).toFixed(1) : '0.0';
    return { total, avg };
  }, [uniReviewsList]);

  const filteredUniReviews = useMemo(() => {
    const q = uniReviewQuery.trim().toLowerCase();
    const list = uniReviewsList.filter((r) => {
      if (!q) return true;
      return (
        (r.uni || '').toLowerCase().includes(q)
        || (r.faculty || '').toLowerCase().includes(q)
        || (r.text || '').toLowerCase().includes(q)
        || (r.name || '').toLowerCase().includes(q)
        || (r.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });
    return [...list].sort((a, b) => {
      if (uniReviewSort === 'highest') return b.rating - a.rating || b.date - a.date;
      if (uniReviewSort === 'lowest') return a.rating - b.rating || b.date - a.date;
      return b.date - a.date;
    });
  }, [uniReviewsList, uniReviewQuery, uniReviewSort]);

  // Статистика, пошук та сортування ВІДГУКІВ ПРО ПЛАТФОРМУ
  const platformReviewStats = useMemo(() => {
    const total = platformReviewsList.length;
    const avg = total ? (platformReviewsList.reduce((sum, r) => sum + (Number(r.rating) || 0), 0) / total).toFixed(1) : '0.0';
    return { total, avg };
  }, [platformReviewsList]);

  const filteredPlatformReviews = useMemo(() => {
    const q = platformReviewQuery.trim().toLowerCase();
    const list = platformReviewsList.filter((r) => {
      if (!q) return true;
      return (
        (r.name || '').toLowerCase().includes(q)
        || (r.role || '').toLowerCase().includes(q)
        || (r.text || '').toLowerCase().includes(q)
        || (r.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });
    return [...list].sort((a, b) => {
      if (platformReviewSort === 'highest') return b.rating - a.rating || b.date - a.date;
      if (platformReviewSort === 'lowest') return a.rating - b.rating || b.date - a.date;
      return b.date - a.date;
    });
  }, [platformReviewsList, platformReviewQuery, platformReviewSort]);

  const skylineBlocks = useMemo(() => SKY_HEIGHTS.map((h, i) => (
    <div key={i} className="sk-b" style={{ height: `${h}%`, animationDelay: `${i * 0.05}s` }} />
  )), []);

  const go = useCallback((id, ctaName = null) => {
    if (ctaName) trackEvent('cta_click', { cta_name: ctaName });
    setMenu(false);
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }), 30);
  }, [trackEvent]);

  const openModal = useCallback((type, item) => {
    trackEvent('feature_use', { feature_name: `open_modal_${type}` });
    if (type === 'uni_review') {
      uniReviewStartedAt.current = Date.now();
      setUniReviewErrors({});
      setUniReviewSentTicket(null);
      setUniReviewCaptcha(Security.createCaptcha());
      setUniReviewCaptchaInput('');
    } else if (type === 'platform_survey') {
      surveyStartedAt.current = Date.now();
      setSurveyErrors({});
      setSurveySentTicket(null);
      setSurveyStep(1);
      setSurveyCaptcha(Security.createCaptcha());
      setSurveyCaptchaInput('');
    }
    setModal([type, item]);
  }, [trackEvent]);

  const openForm = useCallback((type) => {
    setFb((f) => ({ ...f, type, sentTicket: null }));
    setFbErrors({});
    fbStartedAt.current = Date.now();
    setTimeout(() => document.getElementById('cta')?.scrollIntoView({ behavior: 'smooth' }), 30);
  }, []);

  // Хелпери для форми відгуку про ЗВО
  const setUniField = (field) => (value) => {
    handleFormStart('uni_review_form');
    setUniReviewData((d) => ({ ...d, [field]: value }));
  };

  const toggleUniTag = (tag) => {
    handleFormStart('uni_review_form');
    setUniReviewData((d) => {
      const current = d.tags || [];
      const exists = current.includes(tag);
      return { ...d, tags: exists ? current.filter((t) => t !== tag) : [...current, tag].slice(0, 4) };
    });
  };

  // Хелпери для форми опитування + відгуку про платформу
  const setSurveyField = (field) => (value) => {
    handleFormStart('platform_survey_form');
    setSurveyData((d) => ({ ...d, [field]: value }));
  };

  const togglePlatformTag = (tag) => {
    handleFormStart('platform_survey_form');
    setSurveyData((d) => {
      const current = d.tags || [];
      const exists = current.includes(tag);
      return { ...d, tags: exists ? current.filter((t) => t !== tag) : [...current, tag].slice(0, 4) };
    });
  };

  const canGoNext1 = surveyData.time && surveyData.device && surveyData.impression > 0 && surveyData.functionality > 0 && surveyData.convenience > 0;
  const canGoNext2 = surveyData.readOthers && surveyData.useful && surveyData.visitAgain && surveyData.integrityViewed && surveyData.integrityImportant;

  // 1. ВІДПРАВКА ОКРЕМОГО ВІДГУКУ ПРО ЗВО
  const submitUniReview = async () => {
    if (uniReviewSubmitting) return;

    if (uniReviewHoney.trim() !== '') {
      notify('Підозрілу автоматичну відправку заблоковано.', 'error');
      return;
    }
    if (Security.isTooFast(uniReviewStartedAt.current)) {
      notify('Будь ласка, не поспішайте — перевірте введені дані.', 'error');
      return;
    }
    const waitSec = Security.getCooldownLeft('last_uni_review_submit');
    if (waitSec > 0) {
      notify(`Зачекайте ще ${waitSec} сек. перед наступним відгуком про ЗВО.`, 'error');
      return;
    }

    const cleanUni = Security.sanitize(uniReviewData.uniName, 140);
    const cleanFaculty = Security.sanitize(uniReviewData.faculty, 140);
    const cleanCourse = Security.sanitize(uniReviewData.course, 60);
    const cleanName = Security.sanitize(uniReviewData.userName, 80);
    const cleanText = Security.sanitize(uniReviewData.reviewText, 1500);

    const errs = {};
    if (cleanUni.length < 2) errs.uniName = 'Вкажіть назву університету (мін. 2 символи).';
    if (!uniReviewData.rating || uniReviewData.rating < 1) errs.rating = 'Оберіть оцінку ЗВО від 1 до 5 зірок.';
    if (cleanName.length < 2) errs.userName = 'Вкажіть ім\'я або псевдонім (мін. 2 символи).';
    if (cleanText.length < 15) errs.reviewText = 'Напишіть змістовний відгук про ЗВО (мін. 15 символів).';
    if (Number(uniReviewCaptchaInput.trim()) !== uniReviewCaptcha.answer) {
      errs.captcha = 'Неправильна відповідь на антиспам-перевірку.';
    }

    setUniReviewErrors(errs);
    if (Object.keys(errs).length > 0) {
      notify('Перевірте виділені поля форми відгуку про ЗВО.', 'error');
      return;
    }

    setUniReviewSubmitting(true);
    const ticketId = DataStore.generateTicketId('UNI');
    const now = Date.now();
    const newUniReview = {
      id: `local-${ticketId}`,
      name: cleanName,
      uni: cleanUni,
      faculty: cleanFaculty,
      course: cleanCourse,
      tags: uniReviewData.tags && uniReviewData.tags.length > 0 ? uniReviewData.tags : ['Опубліковано напряму'],
      text: cleanText,
      rating: uniReviewData.rating,
      date: now
    };

    const dbRow = {
      user_name: cleanName,
      review_text: cleanText,
      rating: uniReviewData.rating,
      university: cleanUni,
      faculty: cleanFaculty,
      course: cleanCourse,
      status: 'approved'
    };

    let synced = false;
    try {
      const supabase = await getSupabase();
      const { error } = await supabase.from('reviews').insert([dbRow]);
      if (!error) synced = true;
    } catch (err) {
      console.warn('Supabase insert (ЗВО) недоступний, зберігаємо локально:', err);
    }

    const prevLocal = DataStore.read(STORAGE_KEYS.uniReviews, []);
    DataStore.write(STORAGE_KEYS.uniReviews, [newUniReview, ...(Array.isArray(prevLocal) ? prevLocal : [])].slice(0, 30));
    DataStore.remove(STORAGE_KEYS.draftUniReview);
    Security.markSent('last_uni_review_submit');

    setUniReviewsList((list) => [newUniReview, ...list]);
    setUniReviewData(UNI_REVIEW_INITIAL);
    setUniReviewCaptcha(Security.createCaptcha());
    setUniReviewCaptchaInput('');
    setUniReviewSentTicket({ ticketId, synced });
    setUniReviewSubmitting(false);

    trackEvent('uni_review_rating', { rating: newUniReview.rating });
    trackEvent('generate_lead', { form_name: 'uni_review_form' });
    notify(`Відгук про ЗВО опубліковано! Номер запису: ${ticketId}`, 'success');
  };

  // 2. ВІДПРАВКА ОКРЕМОГО ВІДГУКУ ТА ОПИТУВАННЯ ПРО ПЛАТФОРМУ
  const submitPlatformSurvey = async () => {
    if (surveySubmitting) return;

    if (surveyHoney.trim() !== '') {
      notify('Підозрілу автоматичну відправку заблоковано.', 'error');
      return;
    }
    if (Security.isTooFast(surveyStartedAt.current)) {
      notify('Будь ласка, не поспішайте — перевірте введені дані.', 'error');
      return;
    }
    const waitSec = Security.getCooldownLeft('last_platform_survey_submit');
    if (waitSec > 0) {
      notify(`Зачекайте ще ${waitSec} сек. перед наступним відгуком про платформу.`, 'error');
      return;
    }

    const cleanName = Security.sanitize(surveyData.userName, 80);
    const cleanRole = Security.sanitize(surveyData.userRole, 80) || 'Абітурієнт';
    const cleanText = Security.sanitize(surveyData.reviewText, 1500);

    const errs = {};
    if (cleanName.length < 2) errs.userName = 'Вкажіть ім\'я або псевдонім (мін. 2 символи).';
    if (cleanText.length < 15) errs.reviewText = 'Напишіть змістовний відгук про платформу (мін. 15 символів).';
    if (Number(surveyCaptchaInput.trim()) !== surveyCaptcha.answer) {
      errs.captcha = 'Неправильна відповідь на антиспам-перевірку.';
    }

    setSurveyErrors(errs);
    if (Object.keys(errs).length > 0) {
      notify('Перевірте виділені поля форми.', 'error');
      return;
    }

    setSurveySubmitting(true);
    const ticketId = DataStore.generateTicketId('PLT');

    // Підсумкова оцінка: середнє по трьох шкалах опитування (якщо вони заповнені)
    const ratings = [surveyData.impression, surveyData.functionality, surveyData.convenience]
      .map(Number)
      .filter(Boolean);
    const avgRating = ratings.length
      ? Math.round(ratings.reduce((sum, n) => sum + n, 0) / ratings.length)
      : 5;

    const draftReview = {
      id: `local-${ticketId}`,
      name: cleanName,
      role: cleanRole,
      rating: avgRating,
      tags: surveyData.tags || [],
      text: cleanText,
      date: Date.now()
    };

    // Додаткові відповіді з анкети зберігаємо в jsonb-поле survey_data
    const surveyMeta = {
      time: surveyData.time,
      device: surveyData.device,
      impression: surveyData.impression,
      functionality: surveyData.functionality,
      convenience: surveyData.convenience,
      readOthers: surveyData.readOthers,
      useful: surveyData.useful,
      visitAgain: surveyData.visitAgain,
      integrityViewed: surveyData.integrityViewed,
      integrityImportant: surveyData.integrityImportant,
      watchedVideo: surveyData.watchedVideo,
      videoName: Security.sanitize(surveyData.videoName, 120),
      videoRating: surveyData.videoRating
    };

    let savedReview;
    let synced = false;
    try {
      savedReview = await PlatformReviewsAPI.create(draftReview, surveyMeta);
      synced = true;
    } catch (err) {
      console.error('Помилка збереження відгуку в Supabase:', err);
      // Fallback: не втрачаємо відгук користувача, зберігаємо локально
      savedReview = { ...draftReview, synced: false };
    }

    setPlatformReviewsList((prev) => {
      const next = [savedReview, ...prev];
      persistPlatformReviewsLocally(next);
      return next;
    });

    DataStore.remove(STORAGE_KEYS.draftSurvey);
    Security.markSent('last_platform_survey_submit');

    setSurveyData(PLATFORM_SURVEY_INITIAL);
    setSurveyCaptcha(Security.createCaptcha());
    setSurveyCaptchaInput('');
    setSurveySentTicket({ ticketId, synced });
    setSurveySubmitting(false);

    trackEvent('platform_feedback_rating', { rating: savedReview.rating });
    trackEvent('generate_lead', { form_name: 'platform_survey_form' });

    if (synced) {
      notify(`Дякуємо! Ваш відгук про сайт збережено в базі даних. Номер запису: ${ticketId}`, 'success');
    } else {
      notify(`Збережено локально (немає зв’язку з базою даних). Номер запису: ${ticketId}`, 'error');
    }
  };

  // Відправка форми зворотного зв'язку (БЕЗ ТГ-ботів, з автоматичним номером та експортом)
  const handleFeedbackSubmit = async (e) => {
    e.preventDefault();
    if (fbSubmitting) return;

    if (fb.website.trim() !== '') {
      notify('Спрацював антиспам-захист.', 'error');
      return;
    }
    if (Security.isTooFast(fbStartedAt.current)) {
      notify('Занадто швидка відправка. Перевірте текст повідомлення.', 'error');
      return;
    }
    const waitSec = Security.getCooldownLeft('last_fb_submit');
    if (waitSec > 0) {
      notify(`Зачекайте ще ${waitSec} сек. перед наступним зверненням.`, 'error');
      return;
    }

    const cleanText = Security.sanitize(fb.text, 2000);
    const cleanContact = Security.sanitize(fb.contact, 120);
    const errs = {};

    if (cleanText.length < 10) errs.text = 'Опишіть звернення детальніше (мінімум 10 символів).';
    if (!Security.isValidContact(cleanContact)) errs.contact = 'Вкажіть коректний Email, телефон або @нікнейм (або залиште поле порожнім).';
    if (Number(fb.captchaInput.trim()) !== fbCaptcha.answer) {
      errs.captcha = 'Неправильна відповідь антиспам-перевірки.';
    }

    setFbErrors(errs);
    if (Object.keys(errs).length > 0) {
      notify('Виправте помилки у формі перед відправкою.', 'error');
      return;
    }

    setFbSubmitting(true);
    const ticketId = DataStore.generateTicketId(fb.type === 'corruption' ? 'COR' : 'FB');
    let synced = false;

    try {
      const supabase = await getSupabase();
      const { error } = await supabase.from('reports').insert([{
        ticket_id: ticketId,
        type: fb.type === 'corruption' ? 'corruption' : 'feedback',
        text: cleanText,
        contact: cleanContact || null
      }]);
      if (!error) synced = true;
    } catch (err) {
      console.warn('Не вдалося синхронізувати з Supabase, збережено локально:', err);
    }

    const ticket = {
      ticketId,
      type: fb.type,
      text: cleanText,
      contact: cleanContact,
      createdAt: Date.now(),
      synced
    };

    const updatedHistory = [ticket, ...submissionsHistory].slice(0, 15);
    DataStore.write(STORAGE_KEYS.submissions, updatedHistory);
    DataStore.remove(STORAGE_KEYS.draftFb);
    Security.markSent('last_fb_submit');

    setSubmissionsHistory(updatedHistory);
    setFb({ type: fb.type, text: '', contact: '', website: '', captchaInput: '', sentTicket: ticket });
    setFbCaptcha(Security.createCaptcha());
    setFbSubmitting(false);

    trackEvent('generate_lead', { form_name: 'footer_feedback_form', type: ticket.type });
    notify(`Звернення ${ticketId} успішно зареєстровано!`, 'success');
  };

  const renderStars = (onSelect, currentVal, label) => (
    <div className="s-stars" role="group" aria-label={label}>
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          type="button"
          key={star}
          className={`s-star ${star <= currentVal ? 'active' : ''}`}
          aria-label={`${star} з 5`}
          aria-pressed={star === currentVal}
          onClick={() => onSelect(star)}
        >
          <span aria-hidden="true">★</span>
        </button>
      ))}
    </div>
  );

  const heroContent = variant === 'a' ? {
    slogan: 'Обирай свідоме майбутнє',
    title: 'Обери професію без помилок та марних очікувань',
    subtitle: 'Переглядай реальні відеовізитки спеціальностей, зберігай обрані напрямки та читай окремо чесні відгуки про ЗВО і платформу.',
    cta1: 'Дивитись професії', cta1Id: 'professions',
    cta2: 'Відгуки про ЗВО', cta2Id: 'reviews'
  } : {
    slogan: 'Вступай чесно',
    title: 'Вступ без хабарів: обирай доброчесні університети',
    subtitle: 'Читай правдиві відгуки про виші, переглядай враження про платформу, повідомляй про корупцію анонімно та обирай професію з упевненістю.',
    cta1: 'Відгуки про ЗВО', cta1Id: 'reviews',
    cta2: 'Відгуки про платформу', cta2Id: 'platform-reviews'
  };

  return (
    <>
      <style>{CSS}</style>
      <a href="#main" className="skip-link">Перейти до основного вмісту</a>
      <div ref={barRef} className="progress-bar" aria-hidden="true" />
      <div className="blobs-wrap" aria-hidden="true" />
      <ToastStack toasts={toasts} onClose={dismissToast} />

      <nav className={`nav ${scrolled ? 'scrolled' : ''}`} aria-label="Головна навігація">
        <div className="container nav-inner">
          <a href="#top" className="logo" onClick={(e) => { e.preventDefault(); go('top', 'nav_logo'); }}>
            <div className="logo-icon" aria-hidden="true">🚀</div> Абітурієнт<span>+</span>
          </a>
          <div className="nav-links">
            <a href="#professions" onClick={(e) => { e.preventDefault(); go('professions', 'nav_professions'); }}>Професії</a>
            <a href="#reviews" onClick={(e) => { e.preventDefault(); go('reviews', 'nav_uni_reviews'); }}>Відгуки про ЗВО</a>
            <a href="#platform-reviews" onClick={(e) => { e.preventDefault(); go('platform-reviews', 'nav_platform_reviews'); }}>Про платформу</a>
            <a href="#faq" onClick={(e) => { e.preventDefault(); go('faq', 'nav_faq'); }}>FAQ</a>
          </div>
          <button type="button" className="btn btn-outline nav-fb" onClick={() => go('cta', 'nav_feedback')}>ЗВОРОТНИЙ ЗВ'ЯЗОК</button>
          <button
            type="button"
            className={`burger ${menu ? 'open' : ''}`}
            onClick={() => setMenu((m) => !m)}
            aria-label="Меню"
            aria-expanded={menu}
            aria-controls="mobile-menu"
          ><i /><i /><i /></button>
        </div>
        <div id="mobile-menu" className={`mobile-menu ${menu ? 'open' : ''}`}>
          <a href="#professions" onClick={(e) => { e.preventDefault(); go('professions', 'nav_mob_professions'); }}>Професії</a>
          <a href="#reviews" onClick={(e) => { e.preventDefault(); go('reviews', 'nav_mob_uni_reviews'); }}>Відгуки про ЗВО</a>
          <a href="#platform-reviews" onClick={(e) => { e.preventDefault(); go('platform-reviews', 'nav_mob_platform_reviews'); }}>Відгуки про платформу</a>
          <a href="#faq" onClick={(e) => { e.preventDefault(); go('faq', 'nav_mob_faq'); }}>FAQ</a>
          <a href="#cta" onClick={(e) => { e.preventDefault(); go('cta', 'nav_mob_feedback'); }}>Зворотний зв'язок</a>
        </div>
      </nav>

      <main id="main" tabIndex={-1}>
        {/* HERO */}
        <section id="top" className="hero" aria-labelledby="hero-title">
          <div className="hero-left">
            <div className="hero-slogan">{heroContent.slogan}</div>
            <h1 id="hero-title">{heroContent.title.split(':').map((part, i) => (i === 1 ? <span key={i}>{part}</span> : part))}</h1>
            <p>{heroContent.subtitle}</p>
            <div className="hero-actions">
              <button type="button" className="btn btn-primary" onClick={() => go(heroContent.cta1Id, 'hero_main_cta')}>{heroContent.cta1}</button>
              <button type="button" className="btn btn-outline" onClick={() => go(heroContent.cta2Id, 'hero_secondary_cta')}>{heroContent.cta2}</button>
            </div>
          </div>
          <div className="hero-right">
            <div className="hero-assist">
              <div className="ha-head"><b>Харік</b><span className="badge">AI</span></div>
              <p><b>Хочеш дізнатися більше про професії?</b><br />Зберігай улюблені напрямки або запитай у чаті!</p>
            </div>
            <img
              className="hero-mascot"
              src={mascotPhoto}
              alt="Маскот Харік"
              width="520"
              height="620"
              decoding="async"
              loading="eager"
              ref={(el) => { if (el) el.setAttribute('fetchpriority', 'high'); }}
            />
          </div>
          <div className="skyline" aria-hidden="true">{skylineBlocks}</div>
        </section>

        {/* ПРОФЕСІЇ + ПОШУК + ФІЛЬТРИ + ОБРАНЕ */}
        <section id="professions" className="sec container" aria-labelledby="professions-title">
          <Reveal className="sec-title">
            <h2 id="professions-title">Навігація Професіями</h2>
            <p>Подолай невизначеність! Дізнайся реалії спеціальностей через відеовізитки без «рожевих окулярів» і збережи цікаві варіанти.</p>
          </Reveal>

          <Reveal delay={0.08}>
            <div className="toolbar">
              <div className="search-box">
                <span className="search-ico" aria-hidden="true">🔍</span>
                <input
                  type="search"
                  value={profQuery}
                  onChange={(e) => setProfQuery(e.target.value)}
                  placeholder="Пошук професії або сфери (напр. IT, юрист, клініки)…"
                  aria-label="Пошук професії"
                />
                {profQuery && (
                  <button type="button" className="search-clear" onClick={() => setProfQuery('')} aria-label="Очистити пошук">✕</button>
                )}
              </div>
            </div>

            <div className="filters" role="group" aria-label="Фільтр за напрямком">
              {Object.entries(CATS).map(([k, v]) => (
                <button
                  type="button"
                  key={k}
                  className={`filter-btn ${cat === k ? 'active' : ''}`}
                  aria-pressed={cat === k}
                  onClick={() => { setCat(k); trackEvent('filter_professions', { category: k }); }}
                >
                  {v}
                </button>
              ))}
              <button
                type="button"
                className={`filter-btn fav-pill ${cat === 'favorites' ? 'active' : ''}`}
                aria-pressed={cat === 'favorites'}
                onClick={() => setCat('favorites')}
              >
                ★ Обрані ({favorites.length})
              </button>
            </div>
          </Reveal>

          {profs.length === 0 ? (
            <div className="empty-state">
              <p>{cat === 'favorites' ? 'У списку обраних поки порожньо. Натисніть ☆ на картці будь-якої професії, щоб зберегти її.' : 'За вашим запитом нічого не знайдено.'}</p>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => { setCat('all'); setProfQuery(''); }}>
                Показати всі професії
              </button>
            </div>
          ) : (
            <div className="grid">
              {profs.map((p, i) => {
                const isSaved = favorites.includes(p.id);
                return (
                  <Reveal key={p.id} delay={i * 0.06}>
                    <TiltCard className="prof-card" onClick={() => openModal('prof', p)}>
                      <div className="prof-thumb">
                        <img src={p.poster} alt={p.title} width="600" height="400" loading="lazy" decoding="async" />
                        <span className="prof-cat-badge">{CATS[p.cat]}</span>
                        <button
                          type="button"
                          className={`fav-btn ${isSaved ? 'saved' : ''}`}
                          onClick={(e) => toggleFavorite(e, p.id)}
                          aria-label={isSaved ? `Прибрати ${p.title} з обраних` : `Зберегти ${p.title} в обрані`}
                          aria-pressed={isSaved}
                        >
                          {isSaved ? '★' : '☆'}
                        </button>
                        <div className="play-btn" aria-hidden="true">▶</div>
                      </div>
                      <div className="prof-body">
                        <h3>{p.icon} {p.title}</h3>
                        <p>{p.short}</p>
                        <button type="button" className="prof-more" onClick={(e) => { e.stopPropagation(); openModal('prof', p); }}>
                          Дивитись відео та деталі <span aria-hidden="true">→</span>
                        </button>
                      </div>
                    </TiltCard>
                  </Reveal>
                );
              })}
            </div>
          )}
        </section>

        {/* ============================================================
            ОКРЕМА СЕКЦІЯ 1: ЧЕСНІ ВІДГУКИ ПРО ЗВО
           ============================================================ */}
        <section id="reviews" className="sec container" aria-labelledby="uni-reviews-title">
          <Reveal className="sec-title">
            <span className="sec-kicker">🏛️ Академічна доброчесність</span>
            <h2 id="uni-reviews-title">Чесні Відгуки про ЗВО</h2>
            <p>Реальний досвід студентів щодо якості освіти, викладачів та доброчесності в університетах. Відгуки публікуються напряму без авто-модерації.</p>
          </Reveal>

          <Reveal delay={0.08}>
            <div className="stats-strip">
              <span className="stat-chip">⭐ Середня оцінка ЗВО: <b>{uniReviewStats.avg} / 5</b></span>
              <span className="stat-chip">🏛️ Відгуків про ЗВО: <b>{uniReviewStats.total}</b></span>
              <span className="stat-chip">🛡️ Антиспам-захист активний</span>
            </div>

            <div className="toolbar">
              <div className="search-box">
                <span className="search-ico" aria-hidden="true">🔎</span>
                <input
                  type="search"
                  value={uniReviewQuery}
                  onChange={(e) => setUniReviewQuery(e.target.value)}
                  placeholder="Пошук за університетом, факультетом або текстом…"
                  aria-label="Пошук відгуків про ЗВО"
                />
                {uniReviewQuery && (
                  <button type="button" className="search-clear" onClick={() => setUniReviewQuery('')} aria-label="Очистити пошук відгуків про ЗВО">✕</button>
                )}
              </div>
              <select
                className="sort-select"
                value={uniReviewSort}
                onChange={(e) => setUniReviewSort(e.target.value)}
                aria-label="Сортування відгуків про ЗВО"
              >
                <option value="newest">Спочатку нові</option>
                <option value="highest">Спочатку найвища оцінка</option>
                <option value="lowest">Спочатку найнижча оцінка</option>
              </select>
            </div>
          </Reveal>

          {filteredUniReviews.length === 0 ? (
            <div className="empty-state">
              <p>Відгуків про ЗВО за цим запитом не знайдено.</p>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setUniReviewQuery('')}>Скинути пошук</button>
            </div>
          ) : (
            <div className="grid">
              {filteredUniReviews.map((r, i) => (
                <Reveal key={r.id || `${r.name}-${r.date}-${i}`} delay={Math.min(i * 0.05, 0.25)}>
                  <article className="review-card uni-card">
                    <div className="r-top">
                      <div className="r-ico" aria-hidden="true">🏛️</div>
                      <div className="r-ut">
                        <div className="r-name">{r.uni}</div>
                        {r.faculty && <div className="r-fac">{r.faculty}</div>}
                      </div>
                    </div>
                    <div className="r-rating">
                      <span className="r-stars" aria-label={`Оцінка ${r.rating} з 5`}>
                        {'★'.repeat(Math.max(1, Math.min(5, r.rating)))}{'☆'.repeat(Math.max(0, 5 - r.rating))}
                      </span>
                      <b>{r.rating}.0</b>
                      <span className="r-date">• {new Date(r.date).toLocaleDateString('uk-UA')}</span>
                    </div>
                    <p className="r-text">«{r.text}»</p>
                    {r.tags && r.tags.length > 0 && (
                      <ul className="r-tags">
                        {r.tags.map((tag) => <li key={tag}>{tag}</li>)}
                      </ul>
                    )}
                    <div className="r-author">
                      <div className="r-ava" aria-hidden="true">{r.name.charAt(0).toUpperCase()}</div>
                      <div className="r-who">
                        <b>{r.name}</b>
                        {r.course && <span>{r.course}</span>}
                      </div>
                      <span className="r-role">Про ЗВО</span>
                    </div>
                  </article>
                </Reveal>
              ))}
            </div>
          )}

          <div className="center-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => openModal('uni_review', null)}
            >
              ✍️ Залишити відгук про ЗВО
            </button>
            <button type="button" className="btn btn-outline" onClick={() => openForm('corruption')}>
              🚨 Повідомити про корупцію
            </button>
          </div>
        </section>

        {/* ============================================================
            ОКРЕМА СЕКЦІЯ 2: ВІДГУКИ ПРО ПЛАТФОРМУ «АБІТУРІЄНТ+»
           ============================================================ */}
        <section id="platform-reviews" className="sec sec-platform" aria-labelledby="platform-reviews-title">
          <div className="container">
            <Reveal className="sec-title">
              <span className="sec-kicker platform-kicker">🚀 Досвід користувачів сервісу</span>
              <h2 id="platform-reviews-title">Відгуки про платформу «Абітурієнт+»</h2>
              <p>Враження абітурієнтів, батьків та світчерів про відеовізитки, зручність інтерфейсу, силабуси та роботу AI-ментора Харіка.</p>
            </Reveal>

            <Reveal delay={0.08}>
              <div className="stats-strip">
                <span className="stat-chip">⭐ Рейтинг платформи: <b>{platformReviewStats.avg} / 5</b></span>
                <span className="stat-chip">💬 Відгуків про платформу: <b>{platformReviewStats.total}</b></span>
                <span className="stat-chip">🔓 Публікація без цензури</span>
              </div>

              <div className="toolbar">
                <div className="search-box">
                  <span className="search-ico" aria-hidden="true">🔎</span>
                  <input
                    type="search"
                    value={platformReviewQuery}
                    onChange={(e) => setPlatformReviewQuery(e.target.value)}
                    placeholder="Пошук у відгуках про платформу (напр. Харік, відео, зручність)…"
                    aria-label="Пошук відгуків про платформу"
                  />
                  {platformReviewQuery && (
                    <button type="button" className="search-clear" onClick={() => setPlatformReviewQuery('')} aria-label="Очистити пошук відгуків про платформу">✕</button>
                  )}
                </div>
                <select
                  className="sort-select"
                  value={platformReviewSort}
                  onChange={(e) => setPlatformReviewSort(e.target.value)}
                  aria-label="Сортування відгуків про платформу"
                >
                  <option value="newest">Спочатку нові</option>
                  <option value="highest">Спочатку найвища оцінка</option>
                  <option value="lowest">Спочатку найнижча оцінка</option>
                </select>
              </div>
            </Reveal>

            {filteredPlatformReviews.length === 0 ? (
              <div className="empty-state">
                <p>Відгуків про платформу за цим запитом не знайдено.</p>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setPlatformReviewQuery('')}>Скинути пошук</button>
              </div>
            ) : (
              <div className="grid">
                {filteredPlatformReviews.map((r, i) => (
                  <Reveal key={r.id || `${r.name}-${r.date}-${i}`} delay={Math.min(i * 0.05, 0.25)}>
                    <article className="review-card platform-card">
                      <div className="r-top">
                        <div className="r-ico platform-ico" aria-hidden="true">🚀</div>
                        <div className="r-ut">
                          <div className="r-name">{r.name}</div>
                          {r.role && <div className="r-fac">{r.role}</div>}
                        </div>
                      </div>
                      <div className="r-rating">
                        <span className="r-stars" aria-label={`Оцінка ${r.rating} з 5`}>
                          {'★'.repeat(Math.max(1, Math.min(5, r.rating)))}{'☆'.repeat(Math.max(0, 5 - r.rating))}
                        </span>
                        <b>{r.rating}.0</b>
                        <span className="r-date">• {new Date(r.date).toLocaleDateString('uk-UA')}</span>
                      </div>
                      <p className="r-text">«{r.text}»</p>
                      {r.tags && r.tags.length > 0 && (
                        <ul className="r-tags">
                          {r.tags.map((tag) => <li key={tag}>{tag}</li>)}
                        </ul>
                      )}
                      <div className="r-author">
                        <div className="r-ava" aria-hidden="true">{r.name.charAt(0).toUpperCase()}</div>
                        <div className="r-who">
                          <b>{r.name}</b>
                          <span>Платформа «Абітурієнт+»</span>
                        </div>
                        <span className="r-role platform-role">Про платформу</span>
                      </div>
                    </article>
                  </Reveal>
                ))}
              </div>
            )}

            <div className="center-row">
              <button
                type="button"
                className="btn btn-yellow"
                onClick={() => openModal('platform_survey', null)}
              >
                ⭐ Залишити відгук про платформу
              </button>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="sec container" aria-labelledby="faq-title">
          <Reveal className="sec-title">
            <h2 id="faq-title">Часті запитання</h2>
            <p>Усе, що потрібно знати про роботу платформи, збереження даних та прозорість відгуків.</p>
          </Reveal>
          <Reveal delay={0.1}><Accordion faqs={FAQS} /></Reveal>
        </section>

        {/* ЗВОРОТНИЙ ЗВ'ЯЗОК + АВТОМАТИЗАЦІЯ ЗВЕРНЕНЬ */}
        <section id="cta" className="sec container" aria-labelledby="cta-title">
          <Reveal className="cta-sec">
            <div className="cta-content">
              <h2 id="cta-title">Маєш ідею або хочеш повідомити про порушення?</h2>
              <p>Кожному зверненню автоматично присвоюється унікальний номер. Чернетка зберігається автоматично, а копію можна зберегти у файл або на пошту.</p>

              {fb.sentTicket ? (
                <div className="fb-done" role="status">
                  <h3>Звернення зареєстровано!</h3>
                  <div className="fb-ticket-id">№ {fb.sentTicket.ticketId}</div>
                  <p style={{ marginBottom: '0.6rem', fontSize: '0.96rem' }}>
                    {fb.sentTicket.synced
                      ? 'Дані успішно збережено в базі та у вашому локальному журналі.'
                      : 'Дані надійно збережено у вашому локальному журналі звернень.'}
                  </p>
                  <div className="fb-done-actions">
                    <button type="button" className="btn btn-yellow btn-sm" onClick={() => DataStore.downloadTicketReceipt(fb.sentTicket)}>
                      ⬇ Завантажити копію (.txt)
                    </button>
                    <a className="btn btn-outline btn-sm" style={{ borderColor: '#fff', color: '#fff' }} href={DataStore.buildMailtoLink(fb.sentTicket)}>
                      ✉ Відкрити в Email
                    </a>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      style={{ borderColor: 'rgba(255,255,255,0.5)', color: '#fff' }}
                      onClick={() => { setFb((f) => ({ ...f, sentTicket: null })); fbStartedAt.current = Date.now(); }}
                    >
                      Надіслати ще одне
                    </button>
                  </div>
                </div>
              ) : (
                <form className="fb-form" onSubmit={handleFeedbackSubmit} noValidate>
                  {/* Honeypot для захисту від спам-ботів */}
                  <input
                    className="hp-field"
                    type="text"
                    name="website"
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden="true"
                    value={fb.website}
                    onChange={(e) => setFb((f) => ({ ...f, website: e.target.value }))}
                  />

                  <div className="fb-field">
                    <label className="fb-label" htmlFor="fb-type">Тема звернення</label>
                    <select
                      id="fb-type"
                      value={fb.type}
                      onFocus={() => handleFormStart('footer_feedback_form')}
                      onChange={(e) => setFb((f) => ({ ...f, type: e.target.value }))}
                    >
                      <option value="feedback">💬 Питання / пропозиція щодо платформи</option>
                      <option value="corruption">🚨 Анонімне повідомлення про корупцію у ЗВО</option>
                    </select>
                  </div>

                  <div className="fb-field">
                    <label className="fb-label" htmlFor="fb-text">Повідомлення *</label>
                    <textarea
                      id="fb-text"
                      rows={4}
                      maxLength={2000}
                      placeholder={fb.type === 'corruption' ? 'Опишіть ситуацію, заклад та деталі (анонімність гарантовано)...' : 'Напишіть ваше питання або ідею покращення...'}
                      value={fb.text}
                      aria-invalid={Boolean(fbErrors.text)}
                      onFocus={() => handleFormStart('footer_feedback_form')}
                      onChange={(e) => {
                        setFb((f) => ({ ...f, text: e.target.value }));
                        if (fbErrors.text) setFbErrors((err) => ({ ...err, text: '' }));
                      }}
                    />
                    <div className="fb-meta">
                      <span>Чернетка зберігається автоматично</span>
                      <span>{fb.text.length} / 2000</span>
                    </div>
                    {fbErrors.text && <span className="field-err" role="alert">{fbErrors.text}</span>}
                  </div>

                  <div className="fb-field">
                    <label className="fb-label" htmlFor="fb-contact">Контакт для відповіді (необов'язково)</label>
                    <input
                      id="fb-contact"
                      type="text"
                      maxLength={120}
                      placeholder="Email, телефон або залиште порожнім для анонімності"
                      value={fb.contact}
                      aria-invalid={Boolean(fbErrors.contact)}
                      onChange={(e) => {
                        setFb((f) => ({ ...f, contact: e.target.value }));
                        if (fbErrors.contact) setFbErrors((err) => ({ ...err, contact: '' }));
                      }}
                    />
                    {fbErrors.contact && <span className="field-err" role="alert">{fbErrors.contact}</span>}
                  </div>

                  {/* Антиспам-перевірка в коді */}
                  <div className="captcha-row">
                    <label className="captcha-q" htmlFor="fb-captcha">
                      🛡️ Антиспам-перевірка: скільки буде {fbCaptcha.a} + {fbCaptcha.b}?
                    </label>
                    <input
                      id="fb-captcha"
                      type="text"
                      inputMode="numeric"
                      maxLength={3}
                      placeholder="Відповідь"
                      value={fb.captchaInput}
                      aria-invalid={Boolean(fbErrors.captcha)}
                      onChange={(e) => {
                        setFb((f) => ({ ...f, captchaInput: e.target.value }));
                        if (fbErrors.captcha) setFbErrors((err) => ({ ...err, captcha: '' }));
                      }}
                    />
                    <button type="button" className="captcha-refresh" onClick={() => setFbCaptcha(Security.createCaptcha())}>
                      Інший приклад
                    </button>
                  </div>
                  {fbErrors.captcha && <span className="field-err" role="alert">{fbErrors.captcha}</span>}

                  <button type="submit" className="btn btn-yellow" disabled={fbSubmitting}>
                    {fbSubmitting ? 'Надсилання…' : 'Надіслати звернення'}
                  </button>
                </form>
              )}

              {submissionsHistory.length > 0 && (
                <details className="fb-history">
                  <summary>📂 Ваші збережені звернення ({submissionsHistory.length})</summary>
                  <ul>
                    {submissionsHistory.map((item) => (
                      <li key={item.ticketId}>
                        <span>
                          <b>{item.ticketId}</b> • {item.type === 'corruption' ? 'Корупція' : 'Фідбек'} • {new Date(item.createdAt).toLocaleDateString('uk-UA')}
                        </span>
                        <button type="button" className="captcha-refresh" onClick={() => DataStore.downloadTicketReceipt(item)}>
                          Завантажити .txt
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </Reveal>
        </section>
      </main>

      <footer className="footer">
        <div className="footer-logo">Абітурієнт<span>+</span></div>
        <p>© {new Date().getFullYear()} Платформа «Абітурієнт+». Усвідомлений вибір професії та доброчесна освіта.</p>
      </footer>

      {/* МОДАЛЬНІ ВІКНА: ПРОФЕСІЯ, СИЛАБУС, ВІДГУК ПРО ЗВО, ВІДГУК ПРО ПЛАТФОРМУ */}
      {modal && (
        <div className="modal-overlay" role="presentation" onClick={() => setModal(null)}>
          <div
            className="modal-content"
            role="dialog"
            aria-modal="true"
            aria-label={
              modal[0] === 'uni_review'
                ? 'Відгук про ЗВО'
                : modal[0] === 'platform_survey'
                  ? 'Опитування та відгук про платформу'
                  : modal[1]?.title
            }
            onClick={(e) => e.stopPropagation()}
          >
            <button ref={modalCloseRef} type="button" className="modal-close" onClick={() => setModal(null)} aria-label="Закрити вікно">✕</button>

            {modal[0] === 'prof' && (() => {
              const prof = modal[1];
              const relatedCourse = COURSES.find((c) => c.id === prof.course);
              const isSaved = favorites.includes(prof.id);
              return (
                <>
                  <video className="m-video" src={V} poster={prof.poster} controls preload="none" />
                  <div className="m-body">
                    <h2>{prof.icon} {prof.title}</h2>
                    <p>{prof.full}</p>
                    <h3>Кар'єрні можливості</h3>
                    <ul>
                      {prof.opps.map((o) => <li key={o}>{o}</li>)}
                    </ul>
                    <div style={{ display: 'flex', gap: '0.8rem', flexWrap: 'wrap' }}>
                      {relatedCourse && (
                        <button type="button" className="btn btn-primary" onClick={() => openModal('course', relatedCourse)}>
                          📚 Відкрити силабус курсу «{relatedCourse.title}»
                        </button>
                      )}
                      <button type="button" className="btn btn-outline" onClick={(e) => toggleFavorite(e, prof.id)}>
                        {isSaved ? '★ Збережено в обраних' : '☆ Додати в обрані'}
                      </button>
                    </div>
                  </div>
                </>
              );
            })()}

            {modal[0] === 'course' && (() => {
              const course = modal[1];
              return (
                <div className="m-body">
                  <div className="m-spec">{CATS[course.cat] || course.spec}</div>
                  <h2>{course.icon} {course.title}</h2>
                  <p>{course.desc}</p>
                  <h3>Програма навчання</h3>
                  <div className="m-mods">
                    {course.mods.map(([title, dur, desc]) => (
                      <div key={title} className="m-mod">
                        <div className="m-mod-head">
                          <h4>{title}</h4>
                          <span>{dur}</span>
                        </div>
                        <p>{desc}</p>
                      </div>
                    ))}
                  </div>
                  <button type="button" className="btn btn-primary" onClick={() => { setModal(null); openForm('feedback'); }}>
                    Поставити питання щодо курсу
                  </button>
                </div>
              );
            })()}

            {/* ОКРЕМА МОДАЛКА 1: ВІДГУК ПРО ЗВО */}
            {modal[0] === 'uni_review' && (
              <div className="m-body">
                <div className="m-spec">🏛️ Розділ «Чесні відгуки про ЗВО»</div>
                <h2>Залишити чесний відгук про ЗВО</h2>
                <p>Поділися досвідом навчання у своєму університеті. Відгук одразу з’явиться в розділі про ЗВО після антиспам-перевірки.</p>

                {uniReviewSentTicket ? (
                  <div className="survey-done" role="status">
                    <p style={{ marginBottom: '0.5rem', color: 'var(--primary-dark)' }}>
                      🎉 Дякуємо! Ваш відгук про ЗВО вже опубліковано.
                    </p>
                    <p style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
                      Номер запису: <b>{uniReviewSentTicket.ticketId}</b> ({uniReviewSentTicket.synced ? 'синхронізовано з базою' : 'збережено локально'}).
                    </p>
                    <button type="button" className="btn btn-primary" onClick={() => setModal(null)}>
                      Переглянути відгуки про ЗВО
                    </button>
                  </div>
                ) : (
                  <div className="survey-wrap">
                    {/* Honeypot */}
                    <input
                      className="hp-field"
                      type="text"
                      name="uni_website"
                      tabIndex={-1}
                      autoComplete="off"
                      aria-hidden="true"
                      value={uniReviewHoney}
                      onChange={(e) => setUniReviewHoney(e.target.value)}
                    />

                    <input
                      className="s-input"
                      type="text"
                      maxLength={140}
                      placeholder="Назва університету (ЗВО) *"
                      value={uniReviewData.uniName}
                      aria-invalid={Boolean(uniReviewErrors.uniName)}
                      onChange={(e) => {
                        setUniField('uniName')(e.target.value);
                        if (uniReviewErrors.uniName) setUniReviewErrors((er) => ({ ...er, uniName: '' }));
                      }}
                    />
                    {uniReviewErrors.uniName && <div className="field-err-light" role="alert">{uniReviewErrors.uniName}</div>}

                    <input
                      className="s-input"
                      type="text"
                      maxLength={140}
                      placeholder="Факультет / спеціальність (необов'язково)"
                      value={uniReviewData.faculty}
                      onChange={(e) => setUniField('faculty')(e.target.value)}
                    />

                    <input
                      className="s-input"
                      type="text"
                      maxLength={60}
                      placeholder="Курс або рік випуску (необов'язково)"
                      value={uniReviewData.course}
                      onChange={(e) => setUniField('course')(e.target.value)}
                    />

                    <input
                      className="s-input"
                      type="text"
                      maxLength={80}
                      placeholder="Ваше ім'я або псевдонім *"
                      value={uniReviewData.userName}
                      aria-invalid={Boolean(uniReviewErrors.userName)}
                      onChange={(e) => {
                        setUniField('userName')(e.target.value);
                        if (uniReviewErrors.userName) setUniReviewErrors((er) => ({ ...er, userName: '' }));
                      }}
                    />
                    {uniReviewErrors.userName && <div className="field-err-light" role="alert">{uniReviewErrors.userName}</div>}

                    <div className="s-q">Оцінка ЗВО та академічної доброчесності *</div>
                    {renderStars((val) => {
                      setUniField('rating')(val);
                      if (uniReviewErrors.rating) setUniReviewErrors((er) => ({ ...er, rating: '' }));
                    }, uniReviewData.rating, 'Оцінка ЗВО')}
                    {uniReviewErrors.rating && <div className="field-err-light" role="alert">{uniReviewErrors.rating}</div>}

                    <div className="s-q">Що хочете відзначити? (до 4 тегів)</div>
                    <div className="tag-picker">
                      {UNI_TAG_OPTIONS.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          className={`tag-chip ${(uniReviewData.tags || []).includes(tag) ? 'active' : ''}`}
                          onClick={() => toggleUniTag(tag)}
                        >
                          {tag}
                        </button>
                      ))}
                    </div>

                    <textarea
                      className="s-textarea"
                      rows={4}
                      maxLength={1500}
                      placeholder="Розкажіть чесно про навчання, викладачів, практику та прозорість оцінювання у ЗВО (мін. 15 символів) *"
                      value={uniReviewData.reviewText}
                      aria-invalid={Boolean(uniReviewErrors.reviewText)}
                      onChange={(e) => {
                        setUniField('reviewText')(e.target.value);
                        if (uniReviewErrors.reviewText) setUniReviewErrors((er) => ({ ...er, reviewText: '' }));
                      }}
                    />
                    {uniReviewErrors.reviewText && <div className="field-err-light" role="alert">{uniReviewErrors.reviewText}</div>}

                    <div className="captcha-row light">
                      <label className="captcha-q" htmlFor="uni-captcha">
                        🛡️ Антиспам: {uniReviewCaptcha.a} + {uniReviewCaptcha.b} =
                      </label>
                      <input
                        id="uni-captcha"
                        className="s-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={3}
                        placeholder="?"
                        value={uniReviewCaptchaInput}
                        aria-invalid={Boolean(uniReviewErrors.captcha)}
                        onChange={(e) => {
                          setUniReviewCaptchaInput(e.target.value);
                          if (uniReviewErrors.captcha) setUniReviewErrors((er) => ({ ...er, captcha: '' }));
                        }}
                      />
                      <button type="button" className="captcha-refresh" onClick={() => setUniReviewCaptcha(Security.createCaptcha())}>
                        Оновити
                      </button>
                    </div>
                    {uniReviewErrors.captcha && <div className="field-err-light" role="alert">{uniReviewErrors.captcha}</div>}

                    <div className="s-nav">
                      <button type="button" className="btn btn-primary" disabled={uniReviewSubmitting} onClick={submitUniReview}>
                        {uniReviewSubmitting ? 'Публікація…' : 'Опублікувати відгук про ЗВО'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ОКРЕМА МОДАЛКА 2: ОПИТУВАННЯ ТА ВІДГУК ПРО ПЛАТФОРМУ */}
            {modal[0] === 'platform_survey' && (
              <div className="m-body">
                <div className="m-spec">🚀 Розділ «Відгуки про платформу»</div>
                <h2>Відгук про платформу «Абітурієнт+»</h2>
                <p>Оціни роботу нашого сервісу та допоможи зробити його зручнішим. Відгук публікується окремо від відгуків про ЗВО.</p>

                {surveySentTicket ? (
                  <div className="survey-done" role="status">
                    <p style={{ marginBottom: '0.5rem', color: 'var(--primary-dark)' }}>
                      🎉 Дякуємо! Ваш відгук про платформу вже опубліковано.
                    </p>
                    <p style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
                      Номер запису: <b>{surveySentTicket.ticketId}</b> ({surveySentTicket.synced ? 'синхронізовано з базою' : 'збережено локально'}).
                    </p>
                    <button type="button" className="btn btn-primary" onClick={() => setModal(null)}>
                      Переглянути відгуки про платформу
                    </button>
                  </div>
                ) : (
                  <div className="survey-wrap">
                    <div className="survey-progress" aria-label={`Крок ${surveyStep} з 3`}>
                      {[1, 2, 3].map((step) => (
                        <div key={step} className={`survey-progress-bar ${surveyStep >= step ? 'active' : ''}`} />
                      ))}
                    </div>

                    {/* Honeypot */}
                    <input
                      className="hp-field"
                      type="text"
                      name="company_url"
                      tabIndex={-1}
                      autoComplete="off"
                      aria-hidden="true"
                      value={surveyHoney}
                      onChange={(e) => setSurveyHoney(e.target.value)}
                    />

                    {surveyStep === 1 && (
                      <div className="survey-block">
                        <RadioGroup
                          name="time"
                          question="1. Скільки часу ви провели на платформі?"
                          options={['До 2 хвилин', '2–5 хвилин', 'Більше 5 хвилин']}
                          value={surveyData.time}
                          onChange={setSurveyField('time')}
                        />
                        <RadioGroup
                          name="device"
                          question="2. З якого пристрою ви користуєтесь сайтом?"
                          options={['Смартфон', 'Ноутбук / ПК', 'Планшет']}
                          value={surveyData.device}
                          onChange={setSurveyField('device')}
                        />
                        <div className="s-q">3. Загальне враження від платформи</div>
                        {renderStars(setSurveyField('impression'), surveyData.impression, 'Загальне враження')}
                        <div className="s-q">4. Оцініть функціональність</div>
                        {renderStars(setSurveyField('functionality'), surveyData.functionality, 'Функціональність')}
                        <div className="s-q">5. Оцініть зручність інтерфейсу</div>
                        {renderStars(setSurveyField('convenience'), surveyData.convenience, 'Зручність')}

                        <div className="s-nav">
                          <button type="button" className="btn btn-primary" disabled={!canGoNext1} onClick={() => setSurveyStep(2)}>
                            Далі →
                          </button>
                        </div>
                      </div>
                    )}

                    {surveyStep === 2 && (
                      <div className="survey-block">
                        <RadioGroup
                          name="readOthers"
                          question="6. Чи читали ви відгуки інших користувачів?"
                          options={['Так', 'Ні']}
                          value={surveyData.readOthers}
                          onChange={setSurveyField('readOthers')}
                        />
                        <RadioGroup
                          name="useful"
                          question="7. Чи була інформація на сайті корисною?"
                          options={['Так, дуже', 'Частково', 'Ні']}
                          value={surveyData.useful}
                          onChange={setSurveyField('useful')}
                        />
                        <RadioGroup
                          name="visitAgain"
                          question="8. Чи повернетесь на платформу знову?"
                          options={['Так', 'Можливо', 'Ні']}
                          value={surveyData.visitAgain}
                          onChange={setSurveyField('visitAgain')}
                        />
                        <RadioGroup
                          name="integrityViewed"
                          question="9. Чи цікавить вас розділ академічної доброчесності ЗВО?"
                          options={['Так', 'Ні']}
                          value={surveyData.integrityViewed}
                          onChange={setSurveyField('integrityViewed')}
                        />
                        <RadioGroup
                          name="integrityImportant"
                          question="10. Наскільки важлива відсутність корупції при виборі ЗВО?"
                          options={['Критично важливо', 'Важливо', 'Не має значення']}
                          value={surveyData.integrityImportant}
                          onChange={setSurveyField('integrityImportant')}
                        />

                        <div className="s-nav">
                          <button type="button" className="btn btn-outline" onClick={() => setSurveyStep(1)}>← Назад</button>
                          <button type="button" className="btn btn-primary" disabled={!canGoNext2} onClick={() => setSurveyStep(3)}>
                            Далі →
                          </button>
                        </div>
                      </div>
                    )}

                    {surveyStep === 3 && (
                      <div className="survey-block">
                        <RadioGroup
                          name="watchedVideo"
                          question="11. Чи переглядали ви відеовізитки професій?"
                          options={['Так', 'Ні']}
                          value={surveyData.watchedVideo}
                          onChange={setSurveyField('watchedVideo')}
                        />
                        {surveyData.watchedVideo === 'Так' && (
                          <>
                            <input
                              className="s-input"
                              type="text"
                              maxLength={120}
                              placeholder="Яку професію переглядали?"
                              value={surveyData.videoName}
                              onChange={(e) => setSurveyField('videoName')(e.target.value)}
                            />
                            <div className="s-q">Оцініть відеовізитку</div>
                            {renderStars(setSurveyField('videoRating'), surveyData.videoRating, 'Оцінка відео')}
                          </>
                        )}

                        <div className="s-review">
                          <h3>Ваш відгук про платформу «Абітурієнт+»</h3>

                          <input
                            className="s-input"
                            type="text"
                            maxLength={80}
                            placeholder="Ваше ім'я або псевдонім *"
                            value={surveyData.userName}
                            aria-invalid={Boolean(surveyErrors.userName)}
                            onChange={(e) => {
                              setSurveyField('userName')(e.target.value);
                              if (surveyErrors.userName) setSurveyErrors((er) => ({ ...er, userName: '' }));
                            }}
                          />
                          {surveyErrors.userName && <div className="field-err-light" role="alert">{surveyErrors.userName}</div>}

                          <select
                            className="s-select"
                            value={surveyData.userRole}
                            onChange={(e) => setSurveyField('userRole')(e.target.value)}
                            aria-label="Ваша роль"
                          >
                            <option value="Абітурієнт">Абітурієнт</option>
                            <option value="Студент">Студент</option>
                            <option value="Світчер (зміна професії)">Світчер (зміна професії)</option>
                            <option value="Батьки абітурієнта">Батьки абітурієнта</option>
                            <option value="Викладач / Ментор">Викладач / Ментор</option>
                          </select>

                          <div className="s-q">Що найбільше сподобалось на платформі? (до 4 тегів)</div>
                          <div className="tag-picker">
                            {PLATFORM_TAG_OPTIONS.map((tag) => (
                              <button
                                key={tag}
                                type="button"
                                className={`tag-chip ${(surveyData.tags || []).includes(tag) ? 'active' : ''}`}
                                onClick={() => togglePlatformTag(tag)}
                              >
                                {tag}
                              </button>
                            ))}
                          </div>

                          <textarea
                            className="s-textarea"
                            rows={4}
                            maxLength={1500}
                            placeholder="Розкажіть, чим допомогла платформа, що сподобалось або що варто покращити (мін. 15 символів) *"
                            value={surveyData.reviewText}
                            aria-invalid={Boolean(surveyErrors.reviewText)}
                            onChange={(e) => {
                              setSurveyField('reviewText')(e.target.value);
                              if (surveyErrors.reviewText) setSurveyErrors((er) => ({ ...er, reviewText: '' }));
                            }}
                          />
                          {surveyErrors.reviewText && <div className="field-err-light" role="alert">{surveyErrors.reviewText}</div>}

                          <div className="captcha-row light">
                            <label className="captcha-q" htmlFor="survey-captcha">
                              🛡️ Антиспам: {surveyCaptcha.a} + {surveyCaptcha.b} =
                            </label>
                            <input
                              id="survey-captcha"
                              className="s-input"
                              type="text"
                              inputMode="numeric"
                              maxLength={3}
                              placeholder="?"
                              value={surveyCaptchaInput}
                              aria-invalid={Boolean(surveyErrors.captcha)}
                              onChange={(e) => {
                                setSurveyCaptchaInput(e.target.value);
                                if (surveyErrors.captcha) setSurveyErrors((er) => ({ ...er, captcha: '' }));
                              }}
                            />
                            <button type="button" className="captcha-refresh" onClick={() => setSurveyCaptcha(Security.createCaptcha())}>
                              Оновити
                            </button>
                          </div>
                          {surveyErrors.captcha && <div className="field-err-light" role="alert">{surveyErrors.captcha}</div>}
                        </div>

                        <div className="s-nav">
                          <button type="button" className="btn btn-outline" onClick={() => setSurveyStep(2)}>← Назад</button>
                          <button type="button" className="btn btn-yellow" disabled={surveySubmitting} onClick={submitPlatformSurvey}>
                            {surveySubmitting ? 'Публікація…' : 'Опублікувати відгук про платформу'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Кнопка швидкого повернення нагору */}
      <button
        type="button"
        className={`back-top ${showTop ? 'show' : ''}`}
        onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        aria-label="Повернутися нагору"
      >
        ↑
      </button>

      {/* Віджет швидкого фідбеку, чат та аналітика (монтуються після першого рендеру) */}
      {lateReady && (
        <>
          <QuickFeedbackWidget onNotify={notify} trackEvent={trackEvent} />
          <Assistant onOpen={openModal} onForm={openForm} />
          <Suspense fallback={null}>
            <Analytics />
          </Suspense>
        </>
      )}
    </>
  );
};

const SafeMainPage = () => (
  <ErrorBoundary>
    <MainPage />
  </ErrorBoundary>
);

export default SafeMainPage;