import React, { Component, Suspense, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import mascotPhoto from '../assets/mascot-photo.png';

/* ============================================================
   1. КОНФІГУРАЦІЯ, AI API ТА ЛІНИВІ ЗАВАНТАЖЕННЯ
   ============================================================ */
const Analytics = React.lazy(() => import('@vercel/analytics/react').then((m) => ({ default: m.Analytics })));

const supabaseUrl = process.env.REACT_APP_SUPABASE_URL || 'https://kecltjjcdobidhigmhfd.supabase.co';
const supabaseKey = process.env.REACT_APP_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_9mjyl5UWYQThAxr5gpO28g_Onhjp29N';

// Налаштування AI API для Харіка (додай потрібний ключ у .env)
// Тільки два ШІ: Google Gemini (основний) та OpenAI (резервний)
const IS_LOCALHOST = typeof window !== 'undefined'
  && ['localhost', '127.0.0.1'].includes(window.location.hostname);

const GEMINI_API_KEY = (process.env.REACT_APP_GEMINI_API_KEY || '').trim();
const GEMINI_MODEL = [
  (process.env.REACT_APP_GEMINI_MODEL || 'gemini-2.5-flash').trim(),
  'gemini-2.0-flash'
];
const OPENAI_API_KEY = (process.env.REACT_APP_OPENAI_API_KEY || '').trim();
const OPENAI_MODEL = (process.env.REACT_APP_OPENAI_MODEL || 'gpt-4o-mini').trim();

// На localhost не шлём запрос на /api/harik-chat (чтобы не было 404 при npm start)
const AI_PROXY_URL = process.env.REACT_APP_AI_API_URL || (IS_LOCALHOST ? '' : '/api/harik-chat');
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

  isValidContact(contact) {
    const clean = this.sanitize(contact, 120);
    if (!clean) return true;
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
    const isPhone = /^\+?[\d\s\-()]{9,18}$/.test(clean);
    const isHandle = /^@[a-zA-Z0-9_]{3,32}$/.test(clean);
    return isEmail || isPhone || isHandle;
  },

  createCaptcha() {
    const a = Math.floor(Math.random() * 8) + 2;
    const b = Math.floor(Math.random() * 7) + 1;
    return { a, b, answer: a + b };
  },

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
      // ignore
    }
  },

  isTooFast(startedAt) {
    return Date.now() - startedAt < MIN_FILL_MS;
  }
};

/* ============================================================
   3. СХОВИЩЕ ДАНИХ ТА ЕКСПОРТ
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
  quickFb: 'abit_quick_fb_v2',
  lang: 'abit_lang_v1',
  cookieConsent: 'abit_cookie_consent_v1',
  adFree: 'abit_adfree_v1'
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
      // ignore
    }
  },

  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  },

  generateTicketId(prefix = 'AB') {
    const rnd = Math.random().toString(36).substring(2, 6).toUpperCase();
    const ts = Date.now().toString(36).slice(-3).toUpperCase();
    return `${prefix}-${ts}${rnd}`;
  },

  downloadTicketReceipt(ticket) {
    const lines = [
      '=== ПЛАТФОРМА «АБІТУРІЄНТ+» — ПІДТВЕРДЖЕННЯ ЗВЕРНЕННЯ ===',
      `Номер звернення: ${ticket.ticketId}`,
      `Дата: ${new Date(ticket.createdAt).toLocaleString('uk-UA')}`,
      `Тип: ${ticket.type === 'corruption' ? 'Повідомлення про корупцію' : ticket.type === 'ads' ? 'Реклама / Анонс' : 'Зворотний зв’язок'}`,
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

  buildMailtoLink(ticket) {
    const subject = encodeURIComponent(`[Абітурієнт+] Звернення ${ticket.ticketId}`);
    const body = encodeURIComponent(
      `Номер: ${ticket.ticketId}\nТип: ${ticket.type}\nКонтакт: ${ticket.contact || 'Анонімно'}\n\nПовідомлення:\n${ticket.text}`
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
   4. ЛОКАЛІЗАЦІЯ (UK / EN) ТА ПОЛІТИКА КОНФІДЕНЦІЙНОСТІ
   (Можеш підставити тексти зі свого окремого файлу прямо сюди)
   ============================================================ */
const I18N = {
  uk: {
    pageTitle: 'Абітурієнт+ | Усвідомлений вибір професії та чесний вступ',
    brand: 'Абітурієнт',
    skipLink: 'Перейти до основного вмісту',
    nav: {
      announcements: 'Анонси',
      professions: 'Професії',
      uniReviews: 'Відгуки про ЗВО',
      platformReviews: 'Про платформу',
      faq: 'FAQ',
      feedback: 'Зворотний зв\'язок',
      buyAdFree: 'Купити без реклами',
      adFreeActive: 'PRO • Без реклами'
    },
    heroA: {
      slogan: 'Обирай свідоме майбутнє',
      title: 'Обери професію без помилок та марних очікувань',
      subtitle: 'Переглядай реальні відеовізитки спеціальностей, стеж за актуальними подіями, зберігай обрані напрямки та читай чесні відгуки.',
      cta1: 'Дивитись професії',
      cta2: 'Відгуки про ЗВО'
    },
    heroB: {
      slogan: 'Вступай чесно',
      title: 'Вступ без хабарів: обирай доброчесні університети',
      subtitle: 'Читай правдиві відгуки про виші, дізнавайся про стажування від партнерів, повідомляй про корупцію анонімно та обирай професію впевнено.',
      cta1: 'Відгуки про ЗВО',
      cta2: 'Відгуки про платформу'
    },
    heroHarik: {
      title: 'Харік',
      bold: 'Шукаєш професію або стажування?',
      text: 'Запитай у чаті про стажування в EPAM, Sigma чи конкурси партнерів!'
    },
    announcements: {
      kicker: '📣 Стрічка подій платформи',
      title: 'Анонси та актуальні події',
      harikCaption: 'Тут можуть бути саме ваші анонси',
      harikSub: 'Проводите День відкритих дверей, хакатон, набір на стажування або вебінар для абітурієнтів? Розмістіть анонс у нашій стрічці!',
      placeBtn: 'Розмістити свій анонс',
      detailsBtn: 'Детальніше',
      promoTag: 'Партнерське місце'
    },
    professions: {
      title: 'Навігація Професіями',
      subtitle: 'Подолай невизначеність! Дізнайся реалії спеціальностей через відеовізитки без «рожевих окулярів» і збережи цікаві варіанти.',
      searchPlaceholder: 'Пошук професії або сфери (напр. IT, юрист, клініки)…',
      favoritesBtn: 'Обрані',
      emptyFav: 'У списку обраних поки порожньо. Натисніть ☆ на картці будь-якої професії, щоб зберегти її.',
      emptySearch: 'За вашим запитом нічого не знайдено.',
      showAll: 'Показати всі професії',
      moreBtn: 'Дивитись відео та деталі',
      careerTitle: 'Кар\'єрні можливості',
      openSyllabus: 'Відкрити силабус курсу',
      savedInFav: 'Збережено в обраних',
      addToFav: 'Додати в обрані',
      programTitle: 'Програма навчання',
      askCourse: 'Поставити питання щодо курсу'
    },
    uniReviews: {
      kicker: '🏛️ Академічна доброчесність',
      title: 'Чесні Відгуки про ЗВО',
      subtitle: 'Реальний досвід студентів щодо якості освіти, викладачів та доброчесності в університетах. Відгуки публікуються напряму без авто-модерації.',
      avgLabel: 'Середня оцінка ЗВО:',
      countLabel: 'Відгуків про ЗВО:',
      shieldLabel: 'Антиспам-захист активний',
      searchPlaceholder: 'Пошук за університетом, факультетом або текстом…',
      sortNewest: 'Спочатку нові',
      sortHighest: 'Спочатку найвища оцінка',
      sortLowest: 'Спочатку найнижча оцінка',
      empty: 'Відгуків про ЗВО за цим запитом не знайдено.',
      reset: 'Скинути пошук',
      roleBadge: 'Про ЗВО',
      leaveBtn: '✍️ Залишити відгук про ЗВО',
      corruptionBtn: '🚨 Повідомити про корупцію'
    },
    platformReviews: {
      kicker: '🚀 Досвід користувачів сервісу',
      title: 'Відгуки про платформу «Абітурієнт+»',
      subtitle: 'Враження абітурієнтів, батьків та світчерів про відеовізитки, зручність інтерфейсу, силабуси та роботу AI-ментора Харіка.',
      avgLabel: 'Рейтинг платформи:',
      countLabel: 'Відгуків про платформу:',
      openLabel: 'Публікація без цензури',
      searchPlaceholder: 'Пошук у відгуках про платформу (напр. Харік, відео, зручність)…',
      empty: 'Відгуків про платформу за цим запитом не знайдено.',
      roleBadge: 'Про платформу',
      leaveBtn: '⭐ Залишити відгук про платформу'
    },
    faq: {
      title: 'Часті запитання',
      subtitle: 'Усе, що потрібно знати про роботу платформи, збереження даних та прозорість відгуків.'
    },
    cta: {
      title: 'Маєш ідею, анонс або хочеш повідомити про порушення?',
      subtitle: 'Кожному зверненню автоматично присвоюється унікальний номер. Чернетка зберігається автоматично, а копію можна зберегти у файл або на пошту.',
      topicLabel: 'Тема звернення',
      topicFeedback: '💬 Питання / пропозиція щодо платформи',
      topicCorruption: '🚨 Анонімне повідомлення про корупцію у ЗВО',
      topicAds: '📢 Розміщення реклами або анонсу події',
      msgLabel: 'Повідомлення *',
      msgPhFeedback: 'Напишіть ваше питання або ідею покращення...',
      msgPhCorruption: 'Опишіть ситуацію, заклад та деталі (анонімність гарантовано)...',
      msgPhAds: 'Опишіть вашу подію, анонс або рекламну пропозицію та бажані дати публікації...',
      draftSaved: 'Чернетка зберігається автоматично',
      contactLabel: 'Контакт для відповіді (необов\'язково)',
      contactPh: 'Email, телефон або залиште порожнім для анонімності',
      captchaLabel: '🛡️ Антиспам-перевірка: скільки буде',
      captchaPh: 'Відповідь',
      captchaRefresh: 'Інший приклад',
      submit: 'Надіслати звернення',
      sending: 'Надсилання…',
      doneTitle: 'Звернення зареєстровано!',
      downloadTxt: '⬇ Завантажити копію (.txt)',
      openEmail: '✉ Відкрити в Email',
      sendAnother: 'Надіслати ще одне',
      historyTitle: '📂 Ваші збережені звернення'
    },
    adPopup: {
      badge: 'Рекламний блок',
      caption: 'Тут може бути ваша реклама',
      desc: 'Тисячі абітурієнтів, студентів та майбутніх IT-фахівців щодня шукають тут курси, ЗВО й стажування. Залучайте свою аудиторію разом із Харіком!',
      buyBtn: '👑 Купити підписку без реклами',
      placeAdBtn: '📢 Розмістити рекламу',
      close: 'Закрити рекламу'
    },
    subscription: {
      badge: 'Абітурієнт+ PRO',
      title: 'Підписка без реклами',
      subtitle: 'Користуйся платформою максимально комфортно та підтримуй розвиток проєкту.',
      price: '49 ₴ / міс',
      benefits: [
        'Повне вимкнення всіх спливаючих рекламних вікон на сайті',
        'Пріоритетні відповіді AI-ментора Харіка без лімітів',
        'Ранній доступ до закритих стажувань EPAM, Sigma та інших партнерів',
        'Пряма підтримка незалежної антикорупційної платформи'
      ],
      activateBtn: 'Активувати підписку без реклами',
      activeTitle: 'Підписка «Без реклами» активна!',
      activeDesc: 'Дякуємо за підтримку «Абітурієнт+». Спливаюча реклама на сайті повністю вимкнена.',
      deactivateBtn: 'Вимкнути підписку (демо)'
    },
    cookie: {
      title: 'Ми використовуємо файли Cookie 🍪',
      text: 'Файли cookie допомагають зберігати ваші обрані професії, мову інтерфейсу, статус підписки без реклами та покращувати сервіс.',
      acceptAll: 'Прийняти всі',
      necessaryOnly: 'Лише необхідні',
      policyLink: 'Політика конфіденційності'
    },
    footer: {
      rights: 'Платформа «Абітурієнт+». Усвідомлений вибір професії та доброчесна освіта.',
      privacy: 'Політика конфіденційності',
      cookieSettings: 'Налаштування Cookie',
      adFreeLink: 'Підписка без реклами'
    },
    quickFb: {
      btn: 'Оцінити сайт',
      doneBtn: 'Дякуємо!',
      title: 'Чи корисна платформа?',
      yes: '👍 Так, корисно',
      no: '👎 Є що покращити',
      placeholder: 'Що саме сподобалось або чого бракує? (необов\'язково)',
      send: 'Надіслати оцінку',
      again: 'Оцінити ще раз'
    },
    harik: {
      name: 'Харік',
      role: 'AI Ментор',
      welcome: 'Привіт! Я Харік — AI-ментор з підключеним AI API. Обери розділ нижче або напиши будь-яке питання 👇',
      placeholder: 'Напиши Харіку…',
      detailsBtn: 'Переглянути деталі ↗',
      backMain: '⬅️ Головне меню',
      menuCourses: '📚 Напрямки курсів',
      menuInternships: '💼 Можливості стажувань',
      menuContests: '🏆 Конкурси від партнерів',
      menuSupport: '💬 Підтримка',
      chooseDir: 'Обери напрямок:',
      availCourses: 'Доступні курси:',
      backDirs: '⬅️ Напрямки',
      openSyllabus: '📚 Відкрити силабус',
      back: '⬅️ Назад',
      helpQ: 'Чим допомогти?',
      writeUs: '📝 Написати нам',
      reportCorr: '🚨 Повідомити про корупцію',
      placeAd: '📢 Розмістити рекламу / анонс',
      whatNeed: 'Що потрібно?',
      internshipsIntro: 'Актуальні можливості стажувань від наших партнерів (EPAM, Sigma Software та інші). Обери компанію, щоб дізнатися деталі:',
      contestsIntro: 'Актуальні конкурси, кейс-чемпіонати та хакатони від партнерів. Обери подію:',
      backInternships: '⬅️ Всі стажування',
      backContests: '⬅️ Всі конкурси',
      openedSyllabus: 'Відкрив силабус 📚',
      formBelow: 'Форма внизу сторінки ⬇️'
    }
  },
  en: {
    pageTitle: 'Abiturient+ | Smart Career Choice & Transparent Admissions',
    brand: 'Abiturient',
    skipLink: 'Skip to main content',
    nav: {
      announcements: 'Events',
      professions: 'Professions',
      uniReviews: 'University Reviews',
      platformReviews: 'Platform Reviews',
      faq: 'FAQ',
      feedback: 'Contact Us',
      buyAdFree: 'Go Ad-Free',
      adFreeActive: 'PRO • Ad-Free'
    },
    heroA: {
      slogan: 'Choose your future wisely',
      title: 'Pick your career without guesswork or false expectations',
      subtitle: 'Watch real career video cards, follow upcoming events, save favorite fields, and read honest university & platform reviews.',
      cta1: 'Explore Professions',
      cta2: 'University Reviews'
    },
    heroB: {
      slogan: 'Transparent Admissions',
      title: 'Bribe-free education: choose ethical universities',
      subtitle: 'Read uncensored university reviews, discover partner internships, report corruption anonymously, and plan your career with confidence.',
      cta1: 'University Reviews',
      cta2: 'Platform Reviews'
    },
    heroHarik: {
      title: 'Harik',
      bold: 'Looking for a career or internship?',
      text: 'Ask me in chat about EPAM, Sigma internships, or partner contests!'
    },
    announcements: {
      kicker: '📣 Platform Event Feed',
      title: 'Announcements & Current Events',
      harikCaption: 'Your announcements could be right here',
      harikSub: 'Hosting an Open Day, hackathon, internship intake, or webinar for applicants? Feature your announcement in our feed!',
      placeBtn: 'Submit Your Announcement',
      detailsBtn: 'Learn More',
      promoTag: 'Partner Slot'
    },
    professions: {
      title: 'Career Navigator',
      subtitle: 'Overcome uncertainty! Explore real-world job insights through honest video cards and save your top picks.',
      searchPlaceholder: 'Search profession or field (e.g. IT, lawyer, clinics)…',
      favoritesBtn: 'Saved',
      emptyFav: 'Your saved list is empty. Click ☆ on any profession card to bookmark it.',
      emptySearch: 'No professions matched your query.',
      showAll: 'Show all professions',
      moreBtn: 'Watch video & details',
      careerTitle: 'Career Opportunities',
      openSyllabus: 'Open course syllabus',
      savedInFav: 'Saved in Favorites',
      addToFav: 'Add to Favorites',
      programTitle: 'Course Curriculum',
      askCourse: 'Ask about this course'
    },
    uniReviews: {
      kicker: '🏛️ Academic Integrity',
      title: 'Honest University Reviews',
      subtitle: 'Real student stories about teaching quality, transparency, and academic integrity. Published directly without censorship.',
      avgLabel: 'Average Rating:',
      countLabel: 'University Reviews:',
      shieldLabel: 'Anti-spam active',
      searchPlaceholder: 'Search by university, faculty, or text…',
      sortNewest: 'Newest first',
      sortHighest: 'Highest rated',
      sortLowest: 'Lowest rated',
      empty: 'No university reviews matched your search.',
      reset: 'Reset search',
      roleBadge: 'University',
      leaveBtn: '✍️ Write a University Review',
      corruptionBtn: '🚨 Report Corruption'
    },
    platformReviews: {
      kicker: '🚀 User Experience',
      title: 'Reviews about «Abiturient+»',
      subtitle: 'Feedback from applicants, parents, and career switchers about our video cards, syllabi, UI, and AI mentor Harik.',
      avgLabel: 'Platform Rating:',
      countLabel: 'Platform Reviews:',
      openLabel: 'Uncensored publishing',
      searchPlaceholder: 'Search platform reviews (e.g. Harik, video, UI)…',
      empty: 'No platform reviews matched your search.',
      roleBadge: 'Platform',
      leaveBtn: '⭐ Review the Platform'
    },
    faq: {
      title: 'Frequently Asked Questions',
      subtitle: 'Everything you need to know about the platform, data privacy, and transparent reviews.'
    },
    cta: {
      title: 'Have an idea, announcement, or report?',
      subtitle: 'Every submission receives a unique ticket ID. Drafts are saved automatically, and you can export a copy as .txt or via email.',
      topicLabel: 'Submission Topic',
      topicFeedback: '💬 Question / Platform suggestion',
      topicCorruption: '🚨 Anonymous corruption report',
      topicAds: '📢 Advertising or Event Announcement',
      msgLabel: 'Message *',
      msgPhFeedback: 'Write your question or suggestion...',
      msgPhCorruption: 'Describe the situation, institution, and details (anonymity guaranteed)...',
      msgPhAds: 'Describe your event, announcement, or ad campaign and preferred dates...',
      draftSaved: 'Draft auto-saved',
      contactLabel: 'Contact for reply (optional)',
      contactPh: 'Email, phone, or leave blank to stay anonymous',
      captchaLabel: '🛡️ Anti-spam check: how much is',
      captchaPh: 'Answer',
      captchaRefresh: 'New task',
      submit: 'Submit Request',
      sending: 'Sending…',
      doneTitle: 'Request Registered!',
      downloadTxt: '⬇ Download Receipt (.txt)',
      openEmail: '✉ Open in Email',
      sendAnother: 'Send another',
      historyTitle: '📂 Your Saved Requests'
    },
    adPopup: {
      badge: 'Sponsored Spot',
      caption: 'Your ad could be here',
      desc: 'Thousands of applicants, students, and future tech talents browse courses, universities, and internships here daily. Reach them with Harik!',
      buyBtn: '👑 Buy Ad-Free Subscription',
      placeAdBtn: '📢 Place an Ad',
      close: 'Close ad'
    },
    subscription: {
      badge: 'Abiturient+ PRO',
      title: 'Ad-Free Subscription',
      subtitle: 'Enjoy a clean, distraction-free experience while supporting our independent platform.',
      price: '$1.49 / mo (49 ₴)',
      benefits: [
        'Completely disables all popup advertisements across the site',
        'Priority unlimited responses from AI mentor Harik',
        'Early notifications for EPAM, Sigma & partner internships',
        'Direct support for transparent anti-corruption education tools'
      ],
      activateBtn: 'Activate Ad-Free Subscription',
      activeTitle: 'Ad-Free Subscription is Active!',
      activeDesc: 'Thank you for supporting Abiturient+. Popup advertisements are completely disabled.',
      deactivateBtn: 'Cancel Subscription (Demo)'
    },
    cookie: {
      title: 'We use Cookies 🍪',
      text: 'Cookies help us remember your saved professions, language preference, ad-free subscription status, and improve platform performance.',
      acceptAll: 'Accept All',
      necessaryOnly: 'Essential Only',
      policyLink: 'Privacy Policy'
    },
    footer: {
      rights: '«Abiturient+» Platform. Conscious career choice and ethical education.',
      privacy: 'Privacy Policy',
      cookieSettings: 'Cookie Settings',
      adFreeLink: 'Ad-Free Subscription'
    },
    quickFb: {
      btn: 'Rate Site',
      doneBtn: 'Thank you!',
      title: 'Is this platform helpful?',
      yes: '👍 Yes, helpful',
      no: '👎 Needs work',
      placeholder: 'What did you like or miss? (optional)',
      send: 'Send Rating',
      again: 'Rate again'
    },
    harik: {
      name: 'Harik',
      role: 'AI Mentor',
      welcome: 'Hi! I am Harik — your AI mentor powered by AI API. Pick an option below or ask me anything 👇',
      placeholder: 'Message Harik…',
      detailsBtn: 'View details ↗',
      backMain: '⬅️ Main Menu',
      menuCourses: '📚 Course Tracks',
      menuInternships: '💼 Internship Opportunities',
      menuContests: '🏆 Partner Competitions',
      menuSupport: '💬 Support',
      chooseDir: 'Choose a field:',
      availCourses: 'Available courses:',
      backDirs: '⬅️ Fields',
      openSyllabus: '📚 Open Syllabus',
      back: '⬅️ Back',
      helpQ: 'How can I help?',
      writeUs: '📝 Write to us',
      reportCorr: '🚨 Report corruption',
      placeAd: '📢 Place an Ad / Event',
      whatNeed: 'What do you need?',
      internshipsIntro: 'Current internship programs from our partners (EPAM, Sigma Software, and more). Pick a company for details:',
      contestsIntro: 'Upcoming competitions, case challenges, and hackathons from our partners. Pick an event:',
      backInternships: '⬅️ All Internships',
      backContests: '⬅️ All Competitions',
      openedSyllabus: 'Syllabus opened 📚',
      formBelow: 'Form is at the bottom of the page ⬇️'
    }
  }
};

const PRIVACY_TEXT = {
  uk: {
    title: 'Політика конфіденційності та Cookie',
    updated: 'Оновлено: 2026 рік',
    sections: [
      {
        h: '1. Які дані ми збираємо',
        p: 'Платформа «Абітурієнт+» мінімізує збір персональних даних. Ми зберігаємо лише ті дані, які ви добровільно вводите у формах відгуків або зворотного зв’язку (псевдонім, текст відгуку, опціональний контакт), а також технічні налаштування у локальному сховищі вашого браузера (мова, обрані професії, статус підписки без реклами).'
      },
      {
        h: '2. Використання файлів Cookie',
        p: 'Необхідні cookie та localStorage забезпечують коректну роботу інтерфейсу, захист від спаму та збереження чернеток. Аналітичні cookie (Google Analytics / Vercel Analytics) використовуються лише за вашою згодою для покращення навігації.'
      },
      {
        h: '3. Анонімність та захист даних',
        p: 'Повідомлення про корупцію можна надсилати повністю анонімно без зазначення контактних даних. Ми не передаємо ваші контакти третім особам і застосовуємо санітизацію введених даних.'
      },
      {
        h: '4. Ваші права та контакти',
        p: `Ви можете в будь-який момент змінити налаштування Cookie, очистити локальні дані або надіслати запит на видалення записів на пошту ${SUPPORT_EMAIL}.`
      }
    ]
  },
  en: {
    title: 'Privacy & Cookie Policy',
    updated: 'Updated: 2026',
    sections: [
      {
        h: '1. Data We Collect',
        p: '«Abiturient+» minimizes personal data collection. We only process information you voluntarily submit in review or feedback forms (display name, review text, optional contact) and local browser preferences (selected language, bookmarked professions, ad-free status).'
      },
      {
        h: '2. Cookie Usage',
        p: 'Essential cookies and localStorage ensure core functionality, anti-spam protection, and draft saving. Analytics cookies (Google Analytics / Vercel Analytics) are used only with your consent to improve user experience.'
      },
      {
        h: '3. Anonymity & Security',
        p: 'Corruption reports can be submitted 100% anonymously without providing any contact information. We never sell user data to third parties and apply strict input sanitization.'
      },
      {
        h: '4. Your Rights & Contacts',
        p: `You may update your cookie preferences at any time or request deletion of your submitted records by contacting ${SUPPORT_EMAIL}.`
      }
    ]
  }
};

/* ============================================================
   5. ДАНІ ПЛАТФОРМИ: АНОНСИ, ПАРТНЕРИ, ПРОФЕСІЇ, КУРСИ, FAQ
   ============================================================ */
const ANNOUNCEMENTS = [
  {
    id: 'ann-1',
    date: { uk: 'Щочетверга • 18:00', en: 'Every Thursday • 18:00' },
    tag: { uk: 'Стажування', en: 'Internship' },
    title: {
      uk: 'EPAM University: відкритий набір на безкоштовну підготовку до Java / JS / QA',
      en: 'EPAM University: Open registration for free Java / JS / QA training'
    },
    desc: {
      uk: 'Менторство від інженерів EPAM, реальні командні проєкти та шанс потрапити у лабораторію компанії.',
      en: 'Mentorship from EPAM engineers, real team projects, and a pathway to company labs.'
    }
  },
  {
    id: 'ann-2',
    date: { uk: '20 грудня • Онлайн', en: 'Dec 20 • Online' },
    tag: { uk: 'Конкурс', en: 'Contest' },
    title: {
      uk: 'Sigma Software IT Case Challenge для школярів 10–11 класів та студентів',
      en: 'Sigma Software IT Case Challenge for high schoolers & students'
    },
    desc: {
      uk: 'Розв’яжи реальний бізнес-кейс, отримай фідбек від техлідів Sigma та виграй грант на навчання.',
      en: 'Solve a real tech case, receive feedback from Sigma leads, and win an education grant.'
    }
  },
  {
    id: 'ann-3',
    date: { uk: 'Щонеділі • 12:00', en: 'Every Sunday • 12:00' },
    tag: { uk: 'Вебінар', en: 'Webinar' },
    title: {
      uk: 'День відкритих професій: Q&A з практикуючими юристами, лікарями та PM',
      en: 'Open Career Day: Live Q&A with practicing lawyers, doctors & PMs'
    },
    desc: {
      uk: 'Чесна розмова про зарплати, вступ, робочий день і типові помилки першокурсників.',
      en: 'Honest talk about salaries, admissions, daily workflows, and common freshman mistakes.'
    }
  }
];

const PARTNER_INTERNSHIPS = [
  {
    id: 'epam',
    company: 'EPAM Systems',
    program: 'EPAM University Programs',
    tracks: 'Java, JavaScript, Python, .NET, Cloud & DevOps, QA',
    format: { uk: 'Онлайн • Безкоштовно • 3–6 міс', en: 'Online • Free • 3–6 months' },
    desc: {
      uk: 'Найбільша освітня програма в Україні для студентів і початківців. Навчання з менторами, лабораторна практика та можливість отримати оффер на Junior-позицію.',
      en: 'One of the largest tech training programs for students & juniors. Mentored training, lab projects, and direct Junior job opportunities.'
    }
  },
  {
    id: 'sigma',
    company: 'Sigma Software',
    program: 'Sigma Software University — Internships & Camps',
    tracks: 'Frontend, Backend, UI/UX Design, Data Science, Project Management',
    format: { uk: 'Онлайн / Гібрид • 2–4 міс', en: 'Online / Hybrid • 2–4 months' },
    desc: {
      uk: 'Інтенсивні табори й оплачувані інтернатури від шведсько-української IT-компанії. Робота над навчальними проєктами за стандартами Agile.',
      en: 'Intensive bootcamps and paid internships from the Swedish-Ukrainian IT company. Hands-on Agile project experience.'
    }
  },
  {
    id: 'softserve',
    company: 'SoftServe',
    program: 'SoftServe Academy',
    tracks: 'WebUI, Python, Cybersecurity, Business Analysis, DevOps',
    format: { uk: 'Онлайн • Командна практика', en: 'Online • Team Practice' },
    desc: {
      uk: 'Практичні курси та стажування на реальних демо-проєктах під керівництвом експертів SoftServe.',
      en: 'Practical courses and internships on real demo projects guided by SoftServe experts.'
    }
  },
  {
    id: 'globallogic',
    company: 'GlobalLogic',
    program: 'GlobalLogic Education BaseCamp',
    tracks: 'Embedded C/C++, Java, QA Automation, Cloud Engineering',
    format: { uk: 'Онлайн • 2–3 міс', en: 'Online • 2–3 months' },
    desc: {
      uk: 'Поглиблені технічні BaseCamp-и для студентів інженерних та комп’ютерних спеціальностей.',
      en: 'Deep technical BaseCamps tailored for engineering and computer science students.'
    }
  }
];

const PARTNER_CONTESTS = [
  {
    id: 'epam-hack',
    partner: 'EPAM Systems',
    title: { uk: 'EPAM Student Hackathon', en: 'EPAM Student Hackathon' },
    prize: { uk: 'Гранти, мерч та фаст-трек на стажування', en: 'Grants, merch & internship fast-track' },
    desc: {
      uk: '48-годинний командний хакатон зі створення EdTech та AI-рішень. Можна брати участь навіть без великого досвіду — допомагають ментори.',
      en: '48-hour team hackathon building EdTech & AI solutions. Beginner-friendly with dedicated EPAM mentors.'
    }
  },
  {
    id: 'sigma-case',
    partner: 'Sigma Software',
    title: { uk: 'Sigma Software Case & Coding Challenge', en: 'Sigma Software Case & Coding Challenge' },
    prize: { uk: 'Сертифікати на курси Sigma University + гаджети', en: 'Sigma University vouchers + tech prizes' },
    desc: {
      uk: 'Щорічне змагання з алгоритмічних задач та продуктових кейсів для майбутніх розробників і PM-ів.',
      en: 'Annual competition featuring algorithmic challenges and product cases for aspiring devs & PMs.'
    }
  },
  {
    id: 'genesis-case',
    partner: 'Genesis & KSE',
    title: { uk: 'Product IT Case Championship', en: 'Product IT Case Championship' },
    prize: { uk: 'Співбесіда в продуктові команди + призовий фонд', en: 'Interviews with product teams + prize pool' },
    desc: {
      uk: 'Бізнес- та продуктовий конкурс для тих, хто хоче спробувати себе у маркетингу, аналітиці й управлінні IT-продуктами.',
      en: 'Product and business competition for future analysts, marketers, and IT product managers.'
    }
  }
];

const CATS_I18N = {
  uk: { all: 'Всі напрямки', tech: 'IT / Tech', law: 'Право', med: 'Медицина', business: 'Бізнес', design: 'Креатив' },
  en: { all: 'All Fields', tech: 'IT / Tech', law: 'Law', med: 'Medicine', business: 'Business', design: 'Creative' }
};

const V = 'https://www.w3schools.com/html/mov_bbb.mp4';
const U = (id) => `https://images.unsplash.com/photo-${id}?auto=format&fm=webp&fit=crop&w=600&q=70`;

const PROFS = [
  {
    id: 'swe', cat: 'tech', icon: '💻', course: 'tech1', poster: U('1555066931-4365d14bab8c'),
    title: { uk: 'Software Engineer', en: 'Software Engineer' },
    short: { uk: 'Створює застосунки, сайти та складні IT-системи.', en: 'Builds apps, websites, and scalable software systems.' },
    full: {
      uk: 'Інженер-програміст проєктує, розробляє, тестує й підтримує програмне забезпечення: від додатків до систем керування. Ідеально для старту після школи або переходу з іншої сфери (світчерів).',
      en: 'A Software Engineer designs, builds, tests, and maintains software from mobile apps to enterprise platforms. Great for both school graduates and career switchers.'
    },
    opps: {
      uk: ['Робота в глобальних tech-компаніях', 'Віддалена робота', 'Шлях від Trainee до Team Lead'],
      en: ['Global tech companies', 'Remote-friendly work', 'Clear growth from Trainee to Team Lead']
    }
  },
  {
    id: 'cyber', cat: 'tech', icon: '🛡️', course: 'tech2', poster: U('1526374965328-7f61d4dc18c5'),
    title: { uk: 'Фахівець з кібербезпеки', en: 'Cybersecurity Specialist' },
    short: { uk: 'Захищає дані та системи від хакерських атак.', en: 'Protects critical data and infrastructure from cyber threats.' },
    full: {
      uk: 'Експерт знаходить вразливості раніше за зловмисників. Попит на цю професію шалений серед банків, держави та приватного бізнесу.',
      en: 'Finds vulnerabilities before attackers do. High demand across banks, government agencies, and global tech enterprises.'
    },
    opps: {
      uk: ['Банки, фінтех, blockchain', 'Кіберполіція', 'Bug Bounty програми'],
      en: ['Banking, FinTech & Web3', 'Cyber defense agencies', 'Bug Bounty programs']
    }
  },
  {
    id: 'law', cat: 'law', icon: '⚖️', course: 'law1', poster: U('1589829085413-56de8ae18c73'),
    title: { uk: 'Адвокат / Юрист', en: 'Lawyer / Attorney' },
    short: { uk: 'Захищає права людей і бізнесу, супроводжує угоди.', en: 'Defends rights of people and businesses, structures legal deals.' },
    full: {
      uk: 'Юрист досконало знає закони й застосовує їх для захисту клієнта. Відмінний вибір для тих, хто має аналітичний склад розуму та ораторські здібності.',
      en: 'Applies legislation to protect clients and advise organizations. Ideal for analytical thinkers with strong communication skills.'
    },
    opps: {
      uk: ['Власна практика', 'Chief Legal Officer', 'Державна служба'],
      en: ['Private legal practice', 'Chief Legal Officer', 'Public service & international law']
    }
  },
  {
    id: 'pub', cat: 'law', icon: '🏛️', course: 'law2', poster: U('1541872703-74c5e44368f9'),
    title: { uk: 'Публічне управління', en: 'Public Administration' },
    short: { uk: 'Оптимізує роботу інституцій і громад.', en: 'Modernizes public institutions and local communities.' },
    full: {
      uk: 'Для тих, хто хоче змінювати країну: керувати містами, працювати в міністерствах, впроваджувати реформи та розвивати громади.',
      en: 'For changemakers who want to lead municipalities, implement public reforms, and manage international grant programs.'
    },
    opps: {
      uk: ['Міністерства', 'Місцеве самоврядування', 'Міжнародні фонди'],
      en: ['Ministries & agencies', 'Local governance', 'International NGOs & funds']
    }
  },
  {
    id: 'doc', cat: 'med', icon: '🩺', course: 'med1', poster: U('1579684385127-1ef15d508118'),
    title: { uk: 'Лікар-хірург', en: 'Surgeon / Medical Doctor' },
    short: { uk: 'Рятує життя, виконує складні операції.', en: 'Saves lives and performs complex medical procedures.' },
    full: {
      uk: 'Одна з найвідповідальніших професій. Вимагає багаторічного навчання, стресостійкості та ідеального знання анатомії.',
      en: 'One of the most impactful careers, requiring years of dedicated study, resilience, and deep clinical expertise.'
    },
    opps: {
      uk: ['Провідні клініки', 'Місії «Лікарі без кордонів»', 'Приватна практика'],
      en: ['Leading hospitals', 'Doctors Without Borders', 'Private medical practice']
    }
  },
  {
    id: 'pm', cat: 'business', icon: '👔', course: 'bus1', poster: U('1522071820081-009f0129c71c'),
    title: { uk: 'Project Manager', en: 'Project Manager' },
    short: { uk: 'Керує створенням продуктів і веде команду до результату.', en: 'Leads cross-functional teams to deliver products on time.' },
    full: {
      uk: 'Диригент команди: не пише код і не малює дизайн, але робить так, щоб все працювало. Найкраща професія для світчерів з гуманітарною або управлінською базою.',
      en: 'The conductor of the team: aligns developers, designers, and stakeholders. A top entry point into IT for non-technical backgrounds.'
    },
    opps: {
      uk: ['IT-компанії', 'R&D хаби', 'Міжнародні агенції'],
      en: ['Tech companies', 'R&D hubs', 'Global digital agencies']
    }
  }
];

const COURSES = [
  { id: 'tech1', cat: 'tech', icon: '💻', title: 'Software Engineering', spec: 'Інженерія / IT', desc: { uk: 'Логіка програмування, структури даних. Підходить абітурієнтам та світчерам без досвіду.', en: 'Programming logic and data structures for beginners and career switchers.' }, mods: [['Алгоритмічне мислення / Algorithms', '2w', 'Variables, loops, conditions.'], ['ООП / OOP', '3w', 'Classes & objects.'], ['Бази даних / SQL', '2w', 'Database fundamentals.'], ['Проєкт / Portfolio Project', '2w', 'Hands-on capstone.']] },
  { id: 'tech2', cat: 'tech', icon: '🔐', title: 'Cybersecurity Basics', spec: 'Кібербезпека / Security', desc: { uk: 'Основи для майбутніх захисників даних.', en: 'Essential foundations for future security engineers.' }, mods: [['Архітектура мереж / Networks', '2w', 'OSI, TCP/IP.'], ['Linux', '2w', 'Permissions, bash.'], ['WEB Security', '3w', 'SQLi, XSS prevention.']] },
  { id: 'law1', cat: 'law', icon: '⚖️', title: 'Law Fundamentals', spec: 'Право / Law', desc: { uk: 'База для вступу на юридичний або розширення кругозору.', en: 'Core legal concepts for prospective law students.' }, mods: [['Теорія права / Legal Theory', '2w', 'Norms & statutes.'], ['Цивільне право / Civil Law', '3w', 'Contracts & obligations.'], ['Процес / Litigation', '2w', 'Court fundamentals.']] },
  { id: 'law2', cat: 'law', icon: '🏛️', title: 'Public Administration', spec: 'Державне управління', desc: { uk: 'Управління громадами, проєктами та реформами.', en: 'Community governance, public finance, and reforms.' }, mods: [['Інституції / Institutions', '2w', 'How communities work.'], ['Бюджетування / Budgeting', '2w', 'Public finance.'], ['Проєкти / Grants', '2w', 'Grant management.']] },
  { id: 'med1', cat: 'med', icon: '🩺', title: 'Clinical Medicine Intro', spec: 'Медицина / Medicine', desc: { uk: 'Орієнтація у медичних спеціальностях та практиці.', en: 'Overview of clinical specialties and evidence-based medicine.' }, mods: [['Анатомія / Anatomy', '3w', 'Core body systems.'], ['Доказова медицина / Evidence', '2w', 'Clinical protocols.'], ['Етика / Ethics', '2w', 'Patient communication.']] },
  { id: 'bus1', cat: 'business', icon: '🚀', title: 'Project Management', spec: 'Менеджмент / PM', desc: { uk: 'Курс для майбутніх PM-ів. Ідеально для швидкого старту в ІТ нетехнічним фахівцям.', en: 'Fast track into IT management for non-technical specialists.' }, mods: [['Бізнес-моделі / Business Models', '2w', 'Lean Canvas.'], ['Agile & Scrum', '3w', 'Sprints & backlog.'], ['Soft Skills', '2w', 'Team leadership.']] }
];

const INITIAL_UNI_REVIEWS = [
  { id: 'uni-init-1', name: 'Олександр', uni: 'Технічний університет', faculty: 'Факультет комп\'ютерних наук', course: '4 курс (випускник бакалаврату)', tags: ['Електронний відкритий журнал', 'Здача робіт на GitHub', 'Анонімне оцінювання викладачів'], text: 'Жодного натяку на побори, оцінювання суворо за проєктами. Всі лабораторні здаються через GitHub, а бали виставляються у відкритому електронному журналі. Викладачі самі працюють в IT-компаніях і вимагають лише реальних навичок, а не зазубреної теорії з конспекту.', rating: 5, date: Date.now() - 1000000 },
  { id: 'uni-init-2', name: 'Марія', uni: 'Юридичний університет', faculty: 'Інститут права', course: '3 курс', tags: ['Прозора рейтингова система', 'Комісія з доброчесності', 'Судові мут-корти без преференцій'], text: 'Прозора рейтингова система, боялася корупції, але тут все чесно. Кожен бал рахується в особистому кабінеті студента. Студентська рада реально захищає права студентів, а анонімні скриньки та комісія з академічної доброчесності оперативно розбирають будь-які скарги. Хто вчиться — той має стипендію.', rating: 5, date: Date.now() - 5000000 },
  { id: 'uni-init-3', name: 'Дмитро', uni: 'Політехнічний університет', faculty: 'Факультет інформатики та обчислювальної техніки', course: '2 курс', tags: ['Автоматична перевірка тестів', 'Відкриті силабуси'], text: 'Сесія прозора, екзамени письмові з автоматичною перевіркою. Іноді бракує практики, але жодного разу не стикався з вимаганням грошей.', rating: 4, date: Date.now() - 9000000 },
  { id: 'uni-init-4', name: 'Софія', uni: 'Приватний університет', faculty: 'Факультет прикладних наук', course: '3 курс', tags: ['Кодекс академічної честі', 'Менторство від випускників'], text: 'Кодекс честі підписують усі — і студенти, і викладачі. Списування тут просто не прийнято, а викладачі завжди пояснюють оцінки.', rating: 5, date: Date.now() - 12000000 }
];

const INITIAL_PLATFORM_REVIEWS = [
  { id: 'plat-init-1', name: 'Анна', role: 'Абітурієнтка, 11 клас', tags: ['Відеовізитки професій', 'Зручний інтерфейс', 'Силабуси курсів'], text: 'Довго вагалася між правом і проєктним менеджментом. Короткі відеовізитки та силабуси на «Абітурієнт+» допомогли зрозуміти реальні задачі кожної професії без зайвої води.', rating: 5, date: Date.now() - 2200000 },
  { id: 'plat-init-2', name: 'Ігор', role: 'Світчер (перехід в IT)', tags: ['AI-ментор Харік', 'Обрані професії', 'Швидкий пошук'], text: 'Дуже зручно, що платформа підходить не лише школярам, а й дорослим. Зберіг у «Обрані» кібербезпеку та Software Engineering, а Харік допоміг одразу відкрити потрібний силабус.', rating: 5, date: Date.now() - 6400000 },
  { id: 'plat-init-3', name: 'Олена', role: 'Мама абітурієнта', tags: ['Розділ про доброчесність', 'Зрозуміла навігація'], text: 'Окремий плюс за чесні відгуки про ЗВО без цензури. Разом із сином переглянули реальний досвід студентів і зрозуміли, на що звертати увагу при виборі факультету.', rating: 5, date: Date.now() - 10500000 },
  { id: 'plat-init-4', name: 'Максим', role: 'Студент 1 курсу', tags: ['Мобільна версія', 'Безкоштовний доступ'], text: 'Сайт швидко працює зі смартфона, нічого не зависає. Хотілося б ще більше професій із креативного напрямку, але вже зараз платформа дуже корисна.', rating: 4, date: Date.now() - 14000000 }
];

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

const FAQS_I18N = {
  uk: [
    { q: 'Чим відрізняються відгуки про ЗВО та відгуки про платформу?', a: 'Відгуки про ЗВО стосуються конкретних університетів, факультетів, викладачів та академічної доброчесності. Відгуки про платформу присвячені саме роботі сервісу «Абітурієнт+»: відеовізиткам, зручності сайту, силабусам і AI-ментору Харіку.' },
    { q: 'Як вимкнути спливаючу рекламу на сайті?', a: 'Натисніть кнопку «Купити без реклами» у верхньому меню або прямо у рекламному вікні. Після активації підписки спливаюча реклама повністю зникне.' },
    { q: 'Де знайти стажування та конкурси від EPAM, Sigma та інших партнерів?', a: 'Відкрийте чат із AI-ментором Харіком у правому нижньому кутку та натисніть підказку «Можливості стажувань» або «Конкурси від партнерів», або перегляньте блок «Анонси та актуальні події».' },
    { q: 'Як захищена платформа від спаму та фейкових заявок?', a: 'Усі форми мають багаторівневий антиспам-захист (перевірка полів, приховані пастки для ботів, математичне підтвердження та обмеження частоти відправки).' },
    { q: 'Чи зберігаються мої обрані професії та чернетки форм?', a: 'Так! Обрані професії, обрана мова, чернетки відгуків та історія звернень автоматично зберігаються у вашому браузері.' }
  ],
  en: [
    { q: 'What is the difference between University Reviews and Platform Reviews?', a: 'University Reviews focus on specific institutions, faculties, and academic integrity. Platform Reviews are dedicated to the «Abiturient+» service itself.' },
    { q: 'How can I disable popup advertisements?', a: 'Click the «Go Ad-Free» button in the top navigation bar or inside the popup banner to activate an Ad-Free subscription.' },
    { q: 'Where can I find EPAM, Sigma, and partner internships or contests?', a: 'Open the Harik AI mentor chat in the bottom-right corner and tap «Internship Opportunities» or «Partner Competitions», or check the Announcements section.' },
    { q: 'How is the platform protected against spam?', a: 'All forms use multi-layered anti-spam protection including input sanitization, honeypot traps, math captcha, and rate limiting.' },
    { q: 'Are my bookmarked professions and drafts saved?', a: 'Yes! Saved professions, language choice, ad-free status, and form drafts are automatically stored in your browser.' }
  ]
};

const SKY_HEIGHTS = [30, 50, 40, 70, 50, 80, 45, 60, 90, 55, 75, 40, 65, 35];
const GA_ID = 'G-CEBFEDC0W2';
const FONT_URL = 'https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;700;800;900&display=swap';

const UNI_REVIEW_INITIAL = { uniName: '', faculty: '', course: '', userName: '', rating: 0, tags: [], reviewText: '' };
const PLATFORM_SURVEY_INITIAL = {
  time: '', device: '', impression: 0, functionality: 0, convenience: 0,
  readOthers: '', useful: '', visitAgain: '', integrityViewed: '', integrityImportant: '',
  watchedVideo: '', videoName: '', videoRating: 0, userName: '', userRole: 'Абітурієнт', tags: [], reviewText: ''
};

/* ============================================================
   6. AI API КЛІЄНТ ДЛЯ ХАРІКА (GEMINI / GROQ / OPENAI / FREE AI / FALLBACK)
   ============================================================ */
function buildHarikSystemPrompt(lang) {
  const profList = PROFS.map((p) => `${p.title[lang]} (id: ${p.id}): ${p.short[lang]}`).join('; ');
  const internList = PARTNER_INTERNSHIPS.map((i) => `${i.company} — ${i.program} (${i.tracks})`).join('; ');
  const contestList = PARTNER_CONTESTS.map((c) => `${c.partner} — ${c.title[lang]} (${c.prize[lang]})`).join('; ');
  return lang === 'en'
    ? `You are Harik, a friendly raccoon AI career mentor on the "Abiturient+" platform. Reply concisely (2–4 sentences) in English without markdown symbols. Platform professions: ${profList}. Partner internships: ${internList}. Partner competitions: ${contestList}. Help applicants choose careers, find internships/contests, and navigate the platform.`
    : `Ти — Харік, дружній єнот AI-ментор платформи «Абітурієнт+». Відповідай лаконічно (2–4 речення) українською мовою без markdown-зірочок. Професії на платформі: ${profList}. Стажування партнерів: ${internList}. Конкурси партнерів: ${contestList}. Допомагай абітурієнтам обирати професію, знаходити стажування та орієнтуватися на сайті.`;
}

function askHarikLocal(q, lang = 'uk') {
  const s = q.toLowerCase();
  const prof = PROFS.find(
    (p) => s.includes(p.title.uk.toLowerCase().split(' ')[0].slice(0, 5))
      || s.includes(p.title.en.toLowerCase().split(' ')[0].slice(0, 5))
      || s.includes(p.id)
  );
  if (/стажув|intern|epam|епам|sigma|сігма|сигма|softserve|globallogic/.test(s)) {
    return {
      text: lang === 'en'
        ? 'We partner with EPAM Systems, Sigma Software, SoftServe, and GlobalLogic! Tap «💼 Internship Opportunities» below to view all programs.'
        : 'У нас є актуальні стажування від EPAM Systems, Sigma Software, SoftServe та GlobalLogic! Натисни «💼 Можливості стажувань» нижче, щоб переглянути список.'
    };
  }
  if (/конкурс|хакатон|contest|hackathon|змаган/.test(s)) {
    return {
      text: lang === 'en'
        ? 'Check out EPAM Student Hackathon, Sigma Case Challenge, and Genesis Championship via «🏆 Partner Competitions» below!'
        : 'Є круті конкурси від EPAM, Sigma Software та Genesis! Натисни кнопку «🏆 Конкурси від партнерів» нижче.'
    };
  }
  if (/реклам|підписк|ad-free|pro/.test(s)) {
    return {
      text: lang === 'en'
        ? 'You can disable all popup ads anytime using the «Go Ad-Free» button in the top menu!'
        : 'Вимкнути всю спливаючу рекламу можна кнопкою «Купити без реклами» у верхньому меню сайту!'
    };
  }
  if (/привіт|вітаю|hello|hi/.test(s)) {
    return {
      text: lang === 'en'
        ? 'Hi! I am Harik 🦝 your career mentor. Ask me about professions, EPAM/Sigma internships, or partner contests!'
        : 'Привіт! Я Харік 🦝 Ментор платформи. Запитуй про професії, стажування в EPAM/Sigma або конкурси партнерів!'
    };
  }
  if (/зво|універ|внз|корупц|univ|corrupt/.test(s)) {
    return {
      text: lang === 'en'
        ? 'Honest university reviews are in the «Honest University Reviews» section, and you can report corruption anonymously at the bottom of the page.'
        : 'Відгуки про ЗВО та доброчесність знаходяться в секції «Чесні відгуки про ЗВО», а повідомити про корупцію можна анонімно у формі внизу.'
    };
  }
  if (prof) {
    return {
      text: lang === 'en'
        ? `Great choice! ${prof.short.en} Want to open full details?`
        : `Чудовий вибір! ${prof.short.uk} Показати деталі?`,
      open: ['prof', prof]
    };
  }
  return {
    text: lang === 'en'
      ? 'Try asking about a career (e.g., "Software Engineer"), or ask about EPAM / Sigma internships and partner contests!'
      : 'Спробуй запитати про професію (напр. «кібербезпека» або «юрист»), або про стажування в EPAM / Sigma та конкурси партнерів!'
  };
}

const fetchWithTimeout = async (url, options = {}, timeoutMs = 15000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const detectMentionedProf = (text = '') => {
  const s = text.toLowerCase();
  return PROFS.find(
    (p) => s.includes(p.title.uk.toLowerCase())
      || s.includes(p.title.en.toLowerCase())
      || (p.id === 'cyber' && /кібербезпек|cyber/.test(s))
      || (p.id === 'swe' && /програміст|software|розробник/.test(s))
      || (p.id === 'law' && /юрист|адвокат|lawyer/.test(s))
      || (p.id === 'doc' && /хірург|лікар|surgeon/.test(s))
      || (p.id === 'pm' && /project manager|проєктн/.test(s))
  );
};

const cleanAiText = (txt = '') => txt
  .replace(/\*\*(.*?)\*\*/g, '$1')
  .replace(/__(.*?)__/g, '$1')
  .replace(/^#+\s+/gm, '')
  .trim();

const buildGeminiUrl = (model, key) => {
  const m = encodeURIComponent(model);
  const k = encodeURIComponent(key);
  if (key.startsWith('AQ.')) {
    return `https://aiplatform.googleapis.com/v1/publishers/google/models/${m}:generateContent?key=${k}`;
  }
  return `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${k}`;
};

const toGeminiContents = (messages) => {
  const mapped = messages
    .map((m) => ({
      role: m.role === 'user' ? 'user' : 'model',
      text: String(m.content || '').trim()
    }))
    .filter((m) => m.text);

  const firstUser = mapped.findIndex((m) => m.role === 'user');
  if (firstUser === -1) return [];

  const result = [];
  for (const item of mapped.slice(firstUser)) {
    const prev = result[result.length - 1];
    if (prev && prev.role === item.role) {
      prev.parts[0].text += `\n${item.text}`;
    } else {
      result.push({ role: item.role, parts: [{ text: item.text }] });
    }
  }
  return result;
};

const HarikAI = {
  async send(history, lang) {
    const systemPrompt = buildHarikSystemPrompt(lang);
    const recentHistory = history.slice(-10);

    // 1. Серверний проксі (працює після деплою на Vercel)
    if (AI_PROXY_URL) {
      try {
        const res = await fetchWithTimeout(AI_PROXY_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messages: recentHistory, lang, systemPrompt })
        });
        if (res.ok) {
          const data = await res.json();
          const reply = cleanAiText(data?.reply || '');
          if (reply) return { reply, open: data?.open, provider: data?.provider || 'Gemini' };
        }
      } catch (e) {
        console.warn('Proxy недоступний:', e);
      }
    }

    // 2. Google Gemini / Vertex AI
    if (GEMINI_API_KEY) {
      const contents = toGeminiContents(recentHistory);
      for (const model of [...new Set(GEMINI_MODEL)]) {
        try {
          const res = await fetchWithTimeout(buildGeminiUrl(model, GEMINI_API_KEY), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents,
              generationConfig: { temperature: 0.7, maxOutputTokens: 450 }
            })
          });

          if (res.ok) {
            const data = await res.json();
            const reply = cleanAiText(data?.candidates?.[0]?.content?.parts?.[0]?.text || '');
            if (reply) return { reply, provider: 'Gemini' };
          } else {
            const errText = await res.text().catch(() => '');
            console.warn(`Gemini (${model}) -> ${res.status}:`, errText);
            if (res.status !== 404) break;
          }
        } catch (e) {
          console.warn(`Gemini (${model}) помилка:`, e);
        }
      }
    }

    // 3. OpenAI (резерв)
    if (OPENAI_API_KEY) {
      try {
        const res = await fetchWithTimeout('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${OPENAI_API_KEY}`
          },
          body: JSON.stringify({
            model: OPENAI_MODEL,
            messages: [{ role: 'system', content: systemPrompt }, ...recentHistory],
            temperature: 0.7,
            max_tokens: 450
          })
        });

        if (res.ok) {
          const data = await res.json();
          const reply = cleanAiText(data?.choices?.[0]?.message?.content || '');
          if (reply) return { reply, provider: 'OpenAI' };
        } else {
          const errText = await res.text().catch(() => '');
          console.warn(`OpenAI -> ${res.status}:`, errText);
        }
      } catch (e) {
        console.warn('OpenAI помилка:', e);
      }
    }

    throw new Error('Gemini and OpenAI are unavailable');
  }
};
/* ============================================================
   7. ХУКИ, ERROR BOUNDARY ТА ДОПОМІЖНІ КОМПОНЕНТИ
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
            <p style={{ color: '#546B67', marginBottom: '1.8rem' }}>Сталася непередбачена помилка відображення. Ваші збережені дані в безпеці.</p>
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

/* ============================================================
   НОВІ КОМПОНЕНТИ: СПЛИВАЮЧА РЕКЛАМА ТА COOKIE-БАНЕР
   ============================================================ */
const AdPopup = React.memo(({ open, lang, onClose, onBuyAdFree, onPlaceAd }) => {
  if (!open) return null;
  const t = I18N[lang].adPopup;
  return (
    <div className="ad-overlay" role="dialog" aria-modal="true" aria-label={t.caption} onClick={onClose}>
      <div className="ad-card" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="ad-close" onClick={onClose} aria-label={t.close}>✕</button>
        <div className="ad-visual">
          <span className="ad-badge">{t.badge}</span>
          <img src={mascotPhoto} alt="Харік" className="ad-mascot-img" />
        </div>
        <div className="ad-body">
          <h3>{t.caption}</h3>
          <p>{t.desc}</p>
          <div className="ad-actions">
            <button type="button" className="btn btn-yellow" onClick={onBuyAdFree}>
              {t.buyBtn}
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={onPlaceAd}>
              {t.placeAdBtn}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

const CookieBanner = React.memo(({ visible, lang, onAcceptAll, onNecessaryOnly, onOpenPolicy }) => {
  if (!visible) return null;
  const t = I18N[lang].cookie;
  return (
    <div className="cookie-banner" role="dialog" aria-label={t.title}>
      <div className="cookie-content">
        <div className="cookie-text">
          <b>{t.title}</b>
          <p>
            {t.text}{' '}
            <button type="button" className="cookie-link" onClick={onOpenPolicy}>
              {t.policyLink}
            </button>
          </p>
        </div>
        <div className="cookie-actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={onAcceptAll}>{t.acceptAll}</button>
          <button type="button" className="btn btn-outline btn-sm" onClick={onNecessaryOnly}>{t.necessaryOnly}</button>
        </div>
      </div>
    </div>
  );
});

/* ============================================================
   ШВИДКИЙ ФІДБЕК ТА ОНОВЛЕНИЙ AI-ПОМІЧНИК ХАРІК
   ============================================================ */
const QuickFeedbackWidget = React.memo(({ lang, onNotify, trackEvent }) => {
  const saved = useMemo(() => DataStore.read(STORAGE_KEYS.quickFb, null), []);
  const [open, setOpen] = useState(false);
  const [vote, setVote] = useState(saved?.vote || '');
  const [note, setNote] = useState('');
  const [done, setDone] = useState(Boolean(saved));
  const [sending, setSending] = useState(false);
  const t = I18N[lang].quickFb;

  const submitQuick = async () => {
    if (!vote || sending) return;
    const payload = { vote, note: Security.sanitize(note, 300), date: Date.now() };
    DataStore.write(STORAGE_KEYS.quickFb, payload);

    if (payload.note) {
      setSending(true);
      try {
        await PlatformReviewsAPI.create(
          {
            name: lang === 'en' ? 'Site Guest' : 'Гість сайту',
            role: lang === 'en' ? 'Quick Rating' : 'Швидка оцінка',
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
    onNotify(lang === 'en' ? 'Thank you! Your quick rating is saved.' : 'Дякуємо! Ваша швидка оцінка збережена.', 'success');
  };

  return (
    <div className="qfb-wrap">
      {open && (
        <div className="qfb-card" role="dialog" aria-label={t.title}>
          <div className="qfb-head">
            <b>{t.title}</b>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close">✕</button>
          </div>
          {done ? (
            <div className="qfb-done">
              <p>{lang === 'en' ? 'Thanks for rating!' : 'Дякуємо за оцінку!'}</p>
              <button type="button" className="qfb-link" onClick={() => { setDone(false); setVote(''); setNote(''); }}>{t.again}</button>
            </div>
          ) : (
            <>
              <div className="qfb-votes">
                <button type="button" className={vote === 'yes' ? 'active' : ''} onClick={() => setVote('yes')}>{t.yes}</button>
                <button type="button" className={vote === 'no' ? 'active' : ''} onClick={() => setVote('no')}>{t.no}</button>
              </div>
              {vote && (
                <>
                  <textarea rows={2} maxLength={300} placeholder={t.placeholder} value={note} onChange={(e) => setNote(e.target.value)} />
                  <button type="button" className="btn btn-primary qfb-send" onClick={submitQuick} disabled={sending}>{t.send}</button>
                </>
              )}
            </>
          )}
        </div>
      )}
      <button type="button" className={`qfb-btn ${done ? 'rated' : ''}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span aria-hidden="true">{done ? '✓' : '💡'}</span> {done ? t.doneBtn : t.btn}
      </button>
    </div>
  );
});

const Assistant = React.memo(({ lang, onOpen, onForm }) => {
  const th = I18N[lang].harik;
  const cats = CATS_I18N[lang];

  const mainMenu = useMemo(() => ([
    { label: th.menuCourses, a: ['cats'] },
    { label: th.menuInternships, a: ['internships'] },
    { label: th.menuContests, a: ['contests'] },
    { label: th.menuSupport, a: ['support'] }
  ]), [th]);

  const backMain = useMemo(() => ({ label: th.backMain, a: ['main'] }), [th]);

  const [open, setOpen] = useState(false);
  const [dd, setDd] = useState(false);
  const [aiBadge, setAiBadge] = useState('Gemini • OpenAI');
  const [msgs, setMsgs] = useState(() => [{ from: 'bot', text: th.welcome, kb: mainMenu }]);
  const [val, setVal] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef(null);

  useEffect(() => {
    setMsgs((prev) => (prev.length === 1 ? [{ from: 'bot', text: th.welcome, kb: mainMenu }] : prev));
  }, [th.welcome, mainMenu]);

  useEffect(() => {
    if (open) end.current?.scrollIntoView({ behavior: 'smooth' });
  }, [msgs, busy, open]);

  const buildMenuReply = useCallback(([t, v]) => {
    if (t === 'cats') {
      return {
        text: th.chooseDir,
        kb: [
          ...Object.entries(cats)
            .filter(([k]) => k !== 'all' && k !== 'design')
            .map(([k, l]) => ({ label: l, a: ['cat', k] })),
          backMain
        ]
      };
    }
    if (t === 'cat') {
      return {
        text: th.availCourses,
        kb: [
          ...COURSES.filter((c) => c.cat === v).map((c) => ({ label: `${c.icon} ${c.title}`, a: ['course', c.id] })),
          { label: th.backDirs, a: ['cats'] }
        ]
      };
    }
    if (t === 'course') {
      const c = COURSES.find((x) => x.id === v);
      return {
        text: `«${c.title}» — ${c.desc[lang]}`,
        kb: [{ label: th.openSyllabus, a: ['open', c.id] }, { label: th.back, a: ['cat', c.cat] }]
      };
    }
    if (t === 'internships') {
      return {
        text: th.internshipsIntro,
        kb: [
          ...PARTNER_INTERNSHIPS.map((item) => ({ label: `🏢 ${item.company} — ${item.program.split(' ')[0]}`, a: ['internship_item', item.id] })),
          backMain
        ]
      };
    }
    if (t === 'internship_item') {
      const item = PARTNER_INTERNSHIPS.find((x) => x.id === v);
      return {
        text: `💼 ${item.company}\n${item.program}\n📌 ${item.tracks}\n⏱ ${item.format[lang]}\n\n${item.desc[lang]}`,
        kb: [{ label: th.backInternships, a: ['internships'] }, backMain]
      };
    }
    if (t === 'contests') {
      return {
        text: th.contestsIntro,
        kb: [
          ...PARTNER_CONTESTS.map((c) => ({ label: `🏆 ${c.partner}: ${c.title[lang]}`, a: ['contest_item', c.id] })),
          backMain
        ]
      };
    }
    if (t === 'contest_item') {
      const c = PARTNER_CONTESTS.find((x) => x.id === v);
      return {
        text: `🏆 ${c.title[lang]} (${c.partner})\n🎁 ${c.prize[lang]}\n\n${c.desc[lang]}`,
        kb: [{ label: th.backContests, a: ['contests'] }, backMain]
      };
    }
    if (t === 'support') {
      return {
        text: th.helpQ,
        kb: [
          { label: th.writeUs, a: ['form', 'feedback'] },
          { label: th.reportCorr, a: ['form', 'corruption'] },
          { label: th.placeAd, a: ['form', 'ads'] },
          backMain
        ]
      };
    }
    return { text: th.whatNeed, kb: mainMenu };
  }, [th, cats, lang, backMain, mainMenu]);

  const reply = (r) => {
    setBusy(true);
    setTimeout(() => { setMsgs((m) => [...m, { from: 'bot', ...r }]); setBusy(false); }, 320);
  };

  const press = (b) => {
    if (busy) return;
    setDd(false);
    setMsgs((m) => [...m, { from: 'me', text: b.label }]);
    const [t, x] = b.a;
    if (t === 'open') {
      onOpen('course', COURSES.find((c) => c.id === x));
      return reply({ text: th.openedSyllabus, kb: [backMain] });
    }
    if (t === 'form') {
      if (window.matchMedia('(max-width: 600px)').matches) setOpen(false);
      onForm(x);
      return reply({ text: th.formBelow, kb: [backMain] });
    }
    reply(buildMenuReply(b.a));
  };

  const send = async (q) => {
    const cleanQ = Security.sanitize(q, 300);
    if (!cleanQ || busy) return;
    const userMsg = { from: 'me', text: cleanQ };
    setMsgs((m) => [...m, userMsg]);
    setVal('');
    setBusy(true);

    const fallback = () => {
      const a = askHarikLocal(cleanQ, lang);
      setMsgs((m) => [...m, { from: 'bot', text: a.text, act: a.open, kb: a.open ? undefined : mainMenu }]);
    };

    try {
      const history = [...msgs, userMsg]
        .filter((m) => m.text)
        .map((m) => ({ role: m.from === 'me' ? 'user' : 'assistant', content: m.text }));

      const data = await HarikAI.send(history, lang);
      if (data?.reply) {
        if (data.provider) setAiBadge(data.provider);
        const prof = PROFS.find((p) => p.id === data.open) || detectMentionedProf(`${cleanQ} ${data.reply}`);
        setMsgs((m) => [
          ...m,
          {
            from: 'bot',
            text: data.reply,
            act: prof ? ['prof', prof] : undefined,
            kb: prof ? undefined : mainMenu
          }
        ]);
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
      <div className={`ai-panel ${open ? 'open' : ''}`} role="dialog" aria-label="AI Chat Harik" aria-hidden={!open}>
        <div className="ai-head">
          <div className="ai-ava"><Mascot className="ava-img" /></div>
          <div>
            <b>{th.name}</b>
            <span className="badge">{th.role} • {aiBadge}</span>
          </div>
          <button type="button" className="ai-close" onClick={() => setOpen(false)} aria-label="Close chat">
            <span aria-hidden="true">✕</span>
          </button>
        </div>

        <div className="ai-body" role="log" aria-live="polite" aria-relevant="additions">
          {msgs.map((m, i) => (
            <div key={i} className={`msg-wrap ${m.from}`}>
              <div className="msg" style={{ whiteSpace: 'pre-line' }}>{m.text}</div>
              {m.act && <button type="button" className="msg-act" onClick={() => onOpen(m.act[0], m.act[1])}>{th.detailsBtn}</button>}
              {m.kb && i === msgs.length - 1 && (
                <div className="kb">{m.kb.map((b) => <button type="button" key={b.label} onClick={() => press(b)}>{b.label}</button>)}</div>
              )}
            </div>
          ))}
          {busy && <div className="msg-wrap bot"><div className="msg dots" role="status" aria-label="Typing"><i /><i /><i /></div></div>}
          <div ref={end} />
        </div>

        <div className="chips">
          {mainMenu.map((b) => <button type="button" key={b.label} onClick={() => press(b)}>{b.label}</button>)}
        </div>

        <div className="ai-input">
          {dd && <div className="ai-dd">{mainMenu.map((b) => <button type="button" key={b.label} onClick={() => press(b)}>{b.label}</button>)}</div>}
          <button type="button" className="menu-btn" onClick={() => setDd((d) => !d)} aria-label="Chat menu" aria-expanded={dd}><span aria-hidden="true">☰</span></button>
          <input
            value={val}
            maxLength={300}
            onChange={(e) => setVal(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send(val)}
            placeholder={th.placeholder}
            aria-label={th.placeholder}
          />
          <button type="button" className={val.trim() ? 'active' : ''} onClick={() => send(val)} aria-label="Send">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" /></svg>
          </button>
        </div>
      </div>

      <button type="button" className={`ai-fab ${open ? 'hidden' : ''}`} onClick={() => setOpen(true)} aria-label="Open chat with Harik" tabIndex={open ? -1 : 0}>
        <span className="ai-fab-circle">
          <Mascot className="fab-img" />
        </span>
        <span className="ping" aria-hidden="true" />
      </button>
    </div>
  );
});

/* ============================================================
   8. СТИЛІ (ВКЛЮЧАЮЧИ НОВІ БЛОКИ)
   ============================================================ */
const CSS = `
:root { --primary: #19645E; --primary-light: #248C84; --primary-dark: #10403C; --secondary: #F3B72F; --secondary-hover: #FFD25A; --danger: #D9383A; --bg-main: #EAF2F0; --bg-card: #FFFFFF; --bg-glass: rgba(255, 255, 255, 0.85); --text-dark: #1D2D2A; --text-mut: #546B67; --border: rgba(25, 100, 94, 0.15); --shadow-sm: 0 4px 15px rgba(16, 64, 60, 0.08); --shadow-md: 0 12px 35px rgba(16, 64, 60, 0.12); --shadow-lg: 0 25px 50px rgba(16, 64, 60, 0.2); --shadow-neon: 0 0 20px rgba(243, 183, 47, 0.4); --ease: cubic-bezier(0.25, 1, 0.2, 1); --ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1); }

:root[data-variant="b"] { --primary: #4A3AA7; --primary-light: #6A5BD0; --primary-dark: #2A1F6B; --secondary: #FF7A59; --secondary-hover: #FF9478; --bg-main: #F1EFFB; --text-dark: #25203F; --text-mut: #625C80; --border: rgba(74, 58, 167, 0.15); --shadow-sm: 0 4px 15px rgba(42, 31, 107, 0.08); --shadow-md: 0 12px 35px rgba(42, 31, 107, 0.12); --shadow-lg: 0 25px 50px rgba(42, 31, 107, 0.2); --shadow-neon: 0 0 20px rgba(255, 122, 89, 0.4); }
:root[data-variant="b"] .btn-primary { box-shadow: 0 8px 25px rgba(74, 58, 167, 0.3); }
:root[data-variant="b"] .btn-yellow { box-shadow: 0 8px 25px rgba(255, 122, 89, 0.3); }
:root[data-variant="b"] .filter-btn.active { box-shadow: 0 10px 20px rgba(74, 58, 167, 0.3); }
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

.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.hp-field { position: absolute; left: -9999px; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
.skip-link { position: absolute; left: 1rem; top: -5rem; z-index: 1001; background: var(--primary-dark); color: #fff; padding: 0.8rem 1.3rem; border-radius: 12px; font-weight: 800; transition: top 0.2s; }
.skip-link:focus { top: 1rem; }
a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, video:focus-visible, main:focus-visible { outline: 3px solid var(--primary-light); outline-offset: 3px; }
main:focus { outline: none; }

@keyframes rv-up { from { opacity: 0; transform: translateY(30px); } to { opacity: 1; transform: translateY(0); } }
.container { max-width: 1400px; margin: 0 auto; padding: 0 2rem; }
.progress-bar { position: fixed; top: 0; left: 0; right: 0; height: 4px; background: var(--secondary); transform: scaleX(0); transform-origin: left; z-index: 300; will-change: transform; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 0.55rem; padding: 1rem 2.1rem; border-radius: 50px; font-weight: 800; font-size: 0.88rem; text-transform: uppercase; transition: all 0.3s var(--ease-spring); position: relative; z-index: 1; letter-spacing: 0.4px; }
.btn-primary { background: var(--primary); color: #fff; box-shadow: 0 8px 25px rgba(25, 100, 94, 0.3); }
.btn-primary:hover:not(:disabled) { background: var(--primary-dark); transform: translateY(-3px); }
.btn-primary:disabled { background: #b8c4c2; cursor: not-allowed; box-shadow: none; color: #5c6a68; }
.btn-yellow { background: var(--secondary); color: var(--primary-dark); box-shadow: 0 8px 25px rgba(243, 183, 47, 0.3); }
.btn-yellow:hover:not(:disabled) { background: var(--secondary-hover); transform: translateY(-3px); }
.btn-yellow:disabled { background: #ccc; cursor: not-allowed; box-shadow: none; color: #666; }
.btn-outline { border: 2px solid var(--primary); color: var(--primary); font-weight: 800; }
.btn-outline:hover { background: var(--primary); color: #fff; }
.btn-sm { padding: 0.6rem 1.2rem; font-size: 0.78rem; }
.blobs-wrap { position: fixed; inset: 0; pointer-events: none; z-index: -1; background: radial-gradient(circle at 20% 30%, rgba(255,255,255,0.8) 0%, transparent 50%); }

/* Навігація + Перемикач мови + Постійна кнопка «Купити без реклами» */
.nav { position: fixed; top: 0; left: 0; right: 0; z-index: 100; transition: all 0.4s var(--ease); padding: 1.2rem 0; }
.nav.scrolled { padding: 0.7rem 0; background: rgba(255, 255, 255, 0.95); backdrop-filter: blur(20px); box-shadow: var(--shadow-sm); border-bottom: 1px solid rgba(255,255,255,0.8); }
.nav-inner { display: flex; justify-content: space-between; align-items: center; gap: 0.85rem; }
.logo { font-size: 1.45rem; font-weight: 900; color: var(--primary-dark); display: flex; align-items: center; gap: 0.5rem; letter-spacing: -0.5px; flex-shrink: 0; }
.logo span { color: var(--secondary); font-size: 1.7rem; }
.logo-icon { display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; background: var(--primary); color: #fff; border-radius: 12px; font-size: 1.25rem; transform: rotate(-8deg); transition: transform 0.4s; }
.logo:hover .logo-icon { transform: rotate(8deg) scale(1.12); }
.nav-links { display: flex; gap: 1.15rem; background: var(--bg-glass); padding: 0.72rem 1.5rem; border-radius: 50px; border: 1px solid rgba(25, 100, 94, 0.1); box-shadow: var(--shadow-sm); }
.nav-links a { font-weight: 700; font-size: 0.8rem; color: var(--text-mut); transition: color 0.3s; text-transform: uppercase; letter-spacing: 0.35px; white-space: nowrap; }
.nav-links a:hover { color: var(--primary); }
.nav-controls { display: flex; align-items: center; gap: 0.55rem; flex-shrink: 0; }
.lang-switch { display: inline-flex; background: #fff; border: 2px solid var(--border); border-radius: 50px; padding: 2px; box-shadow: var(--shadow-sm); }
.lang-switch button { padding: 0.38rem 0.72rem; border-radius: 50px; font-size: 0.76rem; font-weight: 900; color: var(--text-mut); transition: all 0.2s; }
.lang-switch button.active { background: var(--primary); color: #fff; }
.nav-adfree { padding: 0.62rem 1.15rem; border-radius: 50px; font-size: 0.76rem; font-weight: 900; text-transform: uppercase; background: var(--secondary); color: var(--primary-dark); box-shadow: var(--shadow-sm); transition: transform 0.25s, background 0.25s; white-space: nowrap; }
.nav-adfree:hover { transform: translateY(-2px); background: var(--secondary-hover); }
.nav-adfree.active-pro { background: #1B9E68; color: #fff; }
.burger { display: none; width: 44px; height: 44px; border-radius: 14px; background: var(--primary); flex-direction: column; justify-content: center; align-items: center; gap: 5px; flex-shrink: 0; }
.burger i { display: block; width: 20px; height: 2.5px; background: #fff; border-radius: 2px; transition: transform 0.3s, opacity 0.3s; }
.burger.open i:nth-child(1) { transform: translateY(7.5px) rotate(45deg); }
.burger.open i:nth-child(2) { opacity: 0; }
.burger.open i:nth-child(3) { transform: translateY(-7.5px) rotate(-45deg); }
.mobile-menu { display: none; }

/* Hero */
.hero { min-height: 96svh; display: grid; grid-template-columns: 1fr 1fr; align-items: center; gap: 2rem; padding: 8rem 5vw 190px; position: relative; overflow: hidden; text-align: left; }
.hero-left { position: relative; z-index: 2; }
.hero-slogan { background: var(--secondary); color: var(--primary-dark); font-weight: 900; text-transform: uppercase; letter-spacing: 1.5px; font-size: 0.84rem; padding: 0.5rem 1.2rem; border-radius: 50px; margin-bottom: 1.5rem; display: table; }
.hero h1 { font-size: clamp(2.1rem, 3.6vw, 3.5rem); font-weight: 900; line-height: 1.1; margin-bottom: 1.5rem; letter-spacing: -1px; color: var(--primary-dark); animation: rv-up 0.9s var(--ease); }
.hero h1 span { color: var(--primary-light); display: block; }
.hero p { font-size: 1.05rem; color: var(--text-mut); margin-bottom: 2rem; max-width: 620px; font-weight: 600; animation: rv-up 1.1s var(--ease); }
.hero-actions { display: flex; gap: 1rem; flex-wrap: wrap; }
.hero-right { position: relative; z-index: 2; display: flex; justify-content: center; align-items: flex-end; min-height: 540px; }
.hero-mascot { display: block; width: 100%; height: min(600px, 68vh); object-fit: contain; object-position: center bottom; filter: drop-shadow(0 20px 25px rgba(0,0,0,0.25)); }
.hero-assist { position: absolute; top: 0; left: 0; background: #fff; padding: 1.2rem; border-radius: 20px; border: 2px solid var(--primary); box-shadow: var(--shadow-lg); width: 290px; z-index: 10; text-align: left; }
.hero-assist::after { content: ''; position: absolute; bottom: -12px; left: 60px; border-width: 12px 12px 0; border-style: solid; border-color: var(--primary) transparent transparent; }
.ha-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.6rem; }
.ha-head b { font-size: 0.9rem; font-weight: 900; color: var(--primary-dark); text-transform: uppercase; }
.hero-assist .badge { background: var(--primary); color: #fff; font-size: 0.7rem; padding: 3px 8px; border-radius: 50px; font-weight: 800; }
.hero-assist p { font-size: 0.88rem; color: var(--text-dark); margin: 0; line-height: 1.45; font-weight: 600; animation: none; }
.skyline { position: absolute; bottom: 0; left: 0; width: 100%; height: 240px; display: flex; align-items: flex-end; gap: 4px; z-index: 1; justify-content: center; padding: 0 2vw; pointer-events: none; }
.sk-b { background: var(--primary); opacity: 0.85; width: calc(100% / 12); border-radius: 4px 4px 0 0; animation: buildUp 1s var(--ease-spring) forwards; transform-origin: bottom; transform: scaleY(0); }
@keyframes buildUp { to { transform: scaleY(1); } }

/* НОВИЙ БЛОК: ПЛАШКА АНОНСИ ТА АКТУАЛЬНІ ПОДІЇ */
.ann-box { background: #fff; border: 2px solid var(--border); border-radius: 28px; box-shadow: var(--shadow-md); overflow: hidden; display: grid; grid-template-columns: 340px 1fr; }
.ann-promo-side { background: linear-gradient(155deg, var(--primary-dark), var(--primary)); color: #fff; padding: 2.2rem 1.8rem; display: flex; flex-direction: column; align-items: center; text-align: center; justify-content: center; position: relative; }
.ann-promo-tag { background: var(--secondary); color: var(--primary-dark); font-size: 0.74rem; font-weight: 900; text-transform: uppercase; letter-spacing: 0.8px; padding: 0.35rem 0.9rem; border-radius: 50px; margin-bottom: 1rem; }
.ann-harik-img { width: 165px; height: 165px; object-fit: contain; filter: drop-shadow(0 12px 18px rgba(0,0,0,0.3)); margin-bottom: 0.9rem; }
.ann-promo-side h3 { font-size: 1.38rem; font-weight: 900; line-height: 1.25; margin-bottom: 0.75rem; color: var(--secondary); }
.ann-promo-side p { font-size: 0.9rem; opacity: 0.92; margin-bottom: 1.4rem; font-weight: 500; }
.ann-list-side { padding: 2rem 2.2rem; display: flex; flex-direction: column; justify-content: center; }
.ann-list { display: flex; flex-direction: column; gap: 1rem; }
.ann-item { display: flex; align-items: flex-start; justify-content: space-between; gap: 1.2rem; padding: 1.2rem 1.35rem; background: var(--bg-main); border: 1px solid var(--border); border-radius: 18px; transition: transform 0.25s, border-color 0.25s, box-shadow 0.25s; }
.ann-item:hover { transform: translateX(4px); border-color: var(--primary-light); box-shadow: var(--shadow-sm); }
.ann-item-meta { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; margin-bottom: 0.4rem; }
.ann-tag { background: var(--primary); color: #fff; font-size: 0.72rem; font-weight: 800; padding: 0.25rem 0.7rem; border-radius: 50px; text-transform: uppercase; }
.ann-date { font-size: 0.8rem; font-weight: 700; color: var(--text-mut); }
.ann-item h4 { font-size: 1.06rem; font-weight: 900; color: var(--primary-dark); margin-bottom: 0.3rem; }
.ann-item p { font-size: 0.9rem; color: var(--text-mut); font-weight: 500; }
.ann-item-placeholder { border: 2px dashed var(--secondary); background: rgba(243, 183, 47, 0.12); align-items: center; }

/* СПЛИВАЮЧА РЕКЛАМА (AD POPUP) */
.ad-overlay { position: fixed; inset: 0; background: rgba(16, 40, 38, 0.78); backdrop-filter: blur(8px); z-index: 1080; display: flex; align-items: center; justify-content: center; padding: 1.5rem; animation: fadeIn 0.25s forwards; }
.ad-card { position: relative; width: 100%; max-width: 500px; background: #fff; border-radius: 28px; overflow: hidden; box-shadow: 0 35px 80px rgba(0,0,0,0.45); border: 3px solid var(--secondary); animation: popIn 0.35s var(--ease-spring) forwards; text-align: center; }
.ad-close { position: absolute; top: 14px; right: 14px; z-index: 5; width: 38px; height: 38px; border-radius: 50%; background: rgba(0,0,0,0.55); color: #fff; font-size: 1.05rem; font-weight: 800; display: flex; align-items: center; justify-content: center; transition: transform 0.2s, background 0.2s; }
.ad-close:hover { background: var(--secondary); color: var(--primary-dark); transform: rotate(90deg); }
.ad-visual { background: linear-gradient(135deg, var(--primary-dark), var(--primary-light)); padding: 1.8rem 1.5rem 0.6rem; position: relative; }
.ad-badge { display: inline-block; background: rgba(255,255,255,0.2); color: #fff; font-size: 0.72rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.8px; padding: 0.3rem 0.85rem; border-radius: 50px; margin-bottom: 0.6rem; }
.ad-mascot-img { display: block; width: 190px; height: 190px; margin: 0 auto; object-fit: contain; filter: drop-shadow(0 16px 20px rgba(0,0,0,0.35)); }
.ad-body { padding: 1.8rem 2rem 2rem; }
.ad-body h3 { font-size: 1.55rem; font-weight: 900; color: var(--primary-dark); margin-bottom: 0.65rem; }
.ad-body p { font-size: 0.94rem; color: var(--text-mut); font-weight: 600; margin-bottom: 1.4rem; }
.ad-actions { display: flex; flex-direction: column; gap: 0.7rem; }
.ad-actions .btn { width: 100%; }

/* COOKIE-БАНЕР */
.cookie-banner { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 950; width: min(920px, calc(100vw - 32px)); background: #fff; border: 2px solid var(--primary); border-radius: 22px; box-shadow: var(--shadow-lg); padding: 1.25rem 1.5rem; animation: rv-up 0.35s var(--ease); }
.cookie-content { display: flex; align-items: center; justify-content: space-between; gap: 1.25rem; flex-wrap: wrap; }
.cookie-text { flex: 1; min-width: 240px; }
.cookie-text b { display: block; color: var(--primary-dark); font-size: 1rem; font-weight: 900; margin-bottom: 0.25rem; }
.cookie-text p { font-size: 0.86rem; color: var(--text-mut); font-weight: 600; }
.cookie-link { color: var(--primary); font-weight: 800; text-decoration: underline; }
.cookie-actions { display: flex; gap: 0.6rem; flex-wrap: wrap; }

/* ПІДПИСКА ТА ПОЛІТИКА У МОДАЛКАХ */
.sub-price { display: inline-block; background: rgba(243, 183, 47, 0.25); color: var(--primary-dark); font-size: 1.6rem; font-weight: 900; padding: 0.5rem 1.3rem; border-radius: 16px; margin-bottom: 1.2rem; }
.policy-sec { margin-bottom: 1.3rem; }
.policy-sec h4 { font-size: 1.08rem; font-weight: 900; color: var(--primary-dark); margin-bottom: 0.4rem; }
.policy-sec p { font-size: 0.96rem; margin-bottom: 0; }

/* Секції */
.sec { padding: 6rem 0; position: relative; z-index: 5; content-visibility: auto; contain-intrinsic-size: 1px 650px; }
.sec-platform { background: rgba(255, 255, 255, 0.52); border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
.sec-title { text-align: center; margin-bottom: 2.8rem; }
.sec-kicker { display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.42rem 1.05rem; border-radius: 50px; font-size: 0.78rem; font-weight: 900; text-transform: uppercase; letter-spacing: 0.9px; margin-bottom: 1rem; background: #fff; color: var(--primary); border: 1px solid var(--border); box-shadow: var(--shadow-sm); }
.sec-kicker.platform-kicker { background: rgba(243, 183, 47, 0.24); border-color: rgba(243, 183, 47, 0.5); color: var(--primary-dark); }
.sec-title h2 { font-size: clamp(2rem, 3.8vw, 3.2rem); font-weight: 900; color: var(--primary-dark); margin-bottom: 1rem; letter-spacing: -1px; }
.sec-title p { color: var(--text-mut); font-size: 1.08rem; max-width: 680px; margin: 0 auto; font-weight: 500; }

/* Пошук, фільтри, статистика */
.toolbar { display: flex; flex-wrap: wrap; gap: 1rem; justify-content: center; align-items: center; margin-bottom: 1.8rem; }
.search-box { position: relative; flex: 1; min-width: 260px; max-width: 480px; }
.search-box input { width: 100%; padding: 0.95rem 2.8rem; border-radius: 50px; border: 2px solid var(--border); background: #fff; font-family: inherit; font-size: 0.95rem; font-weight: 600; color: var(--text-dark); box-shadow: var(--shadow-sm); }
.search-box input:focus { border-color: var(--primary-light); outline: none; }
.search-ico { position: absolute; left: 1.1rem; top: 50%; transform: translateY(-50%); opacity: 0.6; pointer-events: none; }
.search-clear { position: absolute; right: 0.8rem; top: 50%; transform: translateY(-50%); width: 28px; height: 28px; border-radius: 50%; background: var(--bg-main); color: var(--text-mut); font-size: 0.8rem; font-weight: 800; display: flex; align-items: center; justify-content: center; }
.sort-select { padding: 0.95rem 1.4rem; border-radius: 50px; border: 2px solid var(--border); background: #fff; font-family: inherit; font-size: 0.9rem; font-weight: 700; color: var(--text-dark); box-shadow: var(--shadow-sm); cursor: pointer; }
.filters { display: flex; flex-wrap: wrap; justify-content: center; gap: 0.85rem; margin-bottom: 3rem; }
.filter-btn { padding: 0.8rem 1.6rem; background: var(--bg-card); border: 2px solid var(--border); border-radius: 50px; font-weight: 800; color: var(--text-mut); transition: all 0.25s; box-shadow: var(--shadow-sm); font-size: 0.9rem; }
.filter-btn:hover { border-color: var(--primary-light); color: var(--primary); }
.filter-btn.active { background: var(--primary); color: #fff; border-color: var(--primary); }
.filter-btn.fav-pill.active { background: var(--secondary); color: var(--primary-dark); border-color: var(--secondary); }
.stats-strip { display: flex; flex-wrap: wrap; justify-content: center; gap: 1rem; margin-bottom: 2.2rem; }
.stat-chip { background: #fff; border: 1px solid var(--border); border-radius: 50px; padding: 0.6rem 1.3rem; font-size: 0.9rem; font-weight: 700; color: var(--text-mut); box-shadow: var(--shadow-sm); display: inline-flex; align-items: center; gap: 0.5rem; }
.stat-chip b { color: var(--primary-dark); font-weight: 900; }
.empty-state { text-align: center; background: #fff; padding: 3rem 1.5rem; border-radius: 24px; border: 1px dashed var(--border); max-width: 560px; margin: 0 auto; }
.empty-state p { color: var(--text-mut); font-weight: 600; margin-bottom: 1.5rem; }

/* Картки професій */
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 330px), 1fr)); gap: 2.2rem; }
.tilt-card { background: var(--bg-card); border-radius: 24px; border: 1px solid var(--border); overflow: hidden; box-shadow: var(--shadow-sm); transition: transform 0.1s, box-shadow 0.3s, border-color 0.3s; display: flex; flex-direction: column; cursor: pointer; height: 100%; transform-style: preserve-3d; position: relative; }
.tilt-card:hover { box-shadow: var(--shadow-lg); z-index: 2; border-color: var(--primary-light); }
.prof-thumb { height: 225px; position: relative; border-bottom: 1px solid var(--border); background: var(--bg-main); overflow: hidden; }
.prof-thumb img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.prof-thumb::after { content: ''; position: absolute; inset: 0; background: linear-gradient(to top, rgba(16, 64, 60, 0.8), transparent); opacity: 0.7; }
.prof-cat-badge { position: absolute; top: 14px; left: 14px; z-index: 3; background: rgba(255,255,255,0.92); color: var(--primary-dark); font-size: 0.75rem; font-weight: 800; padding: 0.35rem 0.8rem; border-radius: 50px; }
.fav-btn { position: absolute; top: 12px; right: 12px; z-index: 4; width: 40px; height: 40px; border-radius: 50%; background: rgba(255,255,255,0.92); color: var(--text-mut); font-size: 1.25rem; display: flex; align-items: center; justify-content: center; box-shadow: var(--shadow-sm); }
.fav-btn.saved { background: var(--secondary); color: var(--primary-dark); }
.play-btn { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) translateZ(40px); width: 64px; height: 64px; background: rgba(255,255,255,0.25); backdrop-filter: blur(10px); border: 2px solid #fff; border-radius: 50%; display: flex; justify-content: center; align-items: center; color: #fff; font-size: 1.5rem; transition: all 0.35s; z-index: 2; }
.tilt-card:hover .play-btn { background: var(--secondary); border-color: var(--secondary); color: var(--primary-dark); }
.prof-body { padding: 1.9rem; flex: 1; display: flex; flex-direction: column; transform: translateZ(20px); background: #fff; }
.prof-body h3 { font-size: 1.38rem; font-weight: 900; margin-bottom: 0.6rem; color: var(--primary-dark); }
.prof-body p { color: var(--text-mut); font-size: 0.94rem; margin-bottom: 1.4rem; flex: 1; font-weight: 500; }
.prof-more { color: var(--primary); font-weight: 800; font-size: 0.88rem; display: flex; align-items: center; gap: 0.5rem; text-transform: uppercase; padding: 0; align-self: flex-start; }

/* Відгуки */
.review-card { background: #fff; padding: 2.1rem; border-radius: 24px; box-shadow: var(--shadow-sm); border: 1px solid var(--border); transition: transform 0.3s, box-shadow 0.3s; height: 100%; display: flex; flex-direction: column; }
.review-card:hover { transform: translateY(-6px); box-shadow: var(--shadow-md); }
.review-card.uni-card { border-top: 4px solid var(--primary); }
.review-card.platform-card { border-top: 4px solid var(--secondary); }
.r-name { font-weight: 900; color: var(--primary-dark); font-size: 1.1rem; }
.r-text { color: var(--text-mut); font-weight: 500; font-size: 0.94rem; font-style: italic; flex: 1; line-height: 1.6; }
.r-stars { color: var(--secondary); font-size: 1.18rem; letter-spacing: 1px; }
.r-top { display: flex; align-items: center; gap: 1rem; margin-bottom: 1rem; }
.r-ico { width: 48px; height: 48px; border-radius: 50%; background: var(--bg-main); display: flex; align-items: center; justify-content: center; font-size: 1.3rem; flex-shrink: 0; }
.r-ico.platform-ico { background: rgba(243, 183, 47, 0.24); }
.r-ut { flex: 1; min-width: 0; }
.r-fac { font-size: 0.84rem; color: var(--text-mut); font-weight: 600; }
.r-rating { display: flex; align-items: center; gap: 0.6rem; margin-bottom: 0.9rem; flex-wrap: wrap; }
.r-rating b { font-weight: 900; color: var(--primary-dark); }
.r-date { font-size: 0.8rem; color: var(--text-mut); font-weight: 600; }
.r-tags { margin-top: 1.1rem; padding-top: 0.9rem; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 0.35rem; }
.r-tags li { display: flex; gap: 0.5rem; font-size: 0.87rem; font-weight: 600; color: var(--text-dark); }
.r-tags li::before { content: '✓'; color: var(--primary-light); font-weight: 900; }
.r-author { display: flex; align-items: center; gap: 0.8rem; margin-top: 1.1rem; padding-top: 0.9rem; border-top: 1px solid var(--border); }
.r-ava { width: 38px; height: 38px; border-radius: 50%; background: var(--bg-main); color: var(--primary-dark); font-weight: 900; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.r-who { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
.r-who b { font-weight: 800; color: var(--text-dark); }
.r-who span { font-size: 0.8rem; color: var(--text-mut); font-weight: 600; }
.r-role { font-size: 0.76rem; font-weight: 800; padding: 0.35rem 0.85rem; border-radius: 50px; background: var(--bg-main); color: var(--primary); flex-shrink: 0; }
.r-role.platform-role { background: rgba(243, 183, 47, 0.25); color: var(--primary-dark); }
.tag-picker { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.2rem; }
.tag-chip { padding: 0.5rem 0.95rem; border-radius: 50px; border: 2px solid var(--border); background: #fff; font-size: 0.84rem; font-weight: 700; color: var(--text-mut); }
.tag-chip.active { background: var(--primary); border-color: var(--primary); color: #fff; }

/* FAQ */
.accordion { max-width: 850px; margin: 0 auto; display: flex; flex-direction: column; gap: 1.1rem; }
.acc-item { background: #fff; border: 1px solid var(--border); border-radius: 16px; overflow: hidden; box-shadow: var(--shadow-sm); }
.acc-btn { width: 100%; padding: 1.5rem 1.8rem; display: flex; justify-content: space-between; align-items: center; text-align: left; gap: 1rem; }
.acc-q { font-size: 1.06rem; font-weight: 800; color: var(--primary-dark); }
.acc-ico { font-size: 1.6rem; transition: transform 0.35s; color: var(--primary); background: var(--bg-main); width: 38px; height: 38px; border-radius: 50%; display: flex; justify-content: center; align-items: center; flex-shrink: 0; }
.acc-item.open .acc-ico { transform: rotate(45deg); background: var(--primary); color: #fff; }
.acc-body { max-height: 0; overflow: hidden; transition: max-height 0.4s, padding 0.4s, opacity 0.4s; padding: 0 1.8rem; opacity: 0; }
.acc-item.open .acc-body { max-height: 300px; padding: 0 1.8rem 1.5rem; opacity: 1; }
.acc-body p { color: var(--text-mut); font-size: 0.98rem; font-weight: 500; }

/* CTA & Форма */
.cta-sec { margin-top: 2rem; padding: 5rem 2rem; border-radius: 32px; background: linear-gradient(135deg, var(--primary-dark), var(--primary)); text-align: center; color: #fff; position: relative; overflow: hidden; box-shadow: 0 30px 60px rgba(16, 64, 60, 0.4); }
.cta-content { position: relative; z-index: 2; max-width: 720px; margin: 0 auto; }
.cta-sec h2 { font-size: clamp(2rem, 3.8vw, 3.1rem); font-weight: 900; margin-bottom: 1rem; }
.cta-sec p { font-size: 1.05rem; margin-bottom: 2rem; opacity: 0.92; font-weight: 500; }
.fb-form { display: flex; flex-direction: column; gap: 1rem; text-align: left; }
.fb-field { display: flex; flex-direction: column; gap: 0.35rem; }
.fb-label { font-size: 0.85rem; font-weight: 700; opacity: 0.92; }
.fb-form select, .fb-form textarea, .fb-form input { width: 100%; padding: 0.95rem 1.2rem; border-radius: 14px; border: 2px solid transparent; font-family: inherit; font-size: 0.96rem; font-weight: 600; outline: none; background: rgba(255,255,255,0.96); color: var(--text-dark); }
.field-err { font-size: 0.82rem; font-weight: 700; color: #FFE1E1; background: rgba(217, 56, 58, 0.28); padding: 0.35rem 0.75rem; border-radius: 8px; }
.field-err-light { font-size: 0.82rem; font-weight: 700; color: var(--danger); margin-top: -1rem; margin-bottom: 1rem; }
.captcha-row { display: flex; align-items: center; gap: 0.8rem; flex-wrap: wrap; background: rgba(255,255,255,0.14); padding: 0.9rem 1.1rem; border-radius: 14px; }
.captcha-row.light { background: var(--bg-main); border: 1px solid var(--border); color: var(--text-dark); margin-bottom: 1.2rem; }
.captcha-q { font-weight: 800; font-size: 0.94rem; }
.captcha-row input { width: 100px !important; text-align: center; padding: 0.65rem 0.8rem !important; margin-bottom: 0 !important; }
.captcha-refresh { font-size: 0.8rem; font-weight: 800; text-decoration: underline; }
.fb-meta { display: flex; justify-content: space-between; font-size: 0.78rem; opacity: 0.85; font-weight: 600; }
.fb-done { background: rgba(255,255,255,0.15); border: 1px solid rgba(255,255,255,0.25); padding: 1.8rem; border-radius: 18px; text-align: left; }
.fb-ticket-id { display: inline-block; background: var(--secondary); color: var(--primary-dark); font-weight: 900; padding: 0.25rem 0.8rem; border-radius: 8px; margin: 0.4rem 0 0.8rem; }
.fb-done-actions { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-top: 1.2rem; }
.fb-history { margin-top: 2rem; text-align: left; background: rgba(0,0,0,0.16); padding: 1.2rem 1.4rem; border-radius: 16px; }
.fb-history summary { cursor: pointer; font-weight: 800; font-size: 0.92rem; }
.fb-history ul { margin-top: 0.9rem; display: flex; flex-direction: column; gap: 0.6rem; }
.fb-history li { display: flex; justify-content: space-between; align-items: center; gap: 0.8rem; flex-wrap: wrap; font-size: 0.85rem; background: rgba(255,255,255,0.1); padding: 0.65rem 0.9rem; border-radius: 10px; }

/* Footer */
.footer { padding: 4.2rem 2rem 3rem; text-align: center; color: var(--text-mut); font-size: 0.94rem; font-weight: 600; }
.footer-logo { font-size: 1.8rem; font-weight: 900; color: var(--primary-dark); display: inline-flex; align-items: center; gap: 0.5rem; margin-bottom: 1rem; }
.footer-logo span { color: var(--secondary); font-size: 2rem; }
.footer-links { display: flex; justify-content: center; gap: 1.5rem; flex-wrap: wrap; margin-bottom: 1.2rem; }
.footer-links button { color: var(--primary); font-weight: 800; font-size: 0.88rem; text-decoration: underline; }
.footer p { margin-top: 0.8rem; border-top: 1px solid var(--border); padding-top: 1.6rem; display: inline-block; width: 100%; max-width: 900px; }

/* Reveal & Toast */
.rv { opacity: 0; transition: opacity 0.7s var(--ease), transform 0.7s var(--ease); transition-delay: calc(var(--d) * 1s); }
.rv-up { transform: translateY(36px); }
.rv.in { opacity: 1; transform: translate(0) scale(1); }
.toast-stack { position: fixed; top: 88px; right: 20px; z-index: 1200; display: flex; flex-direction: column; gap: 0.65rem; max-width: 360px; width: calc(100vw - 40px); pointer-events: none; }
.toast { pointer-events: auto; display: flex; align-items: center; gap: 0.75rem; background: #fff; color: var(--text-dark); padding: 0.9rem 1.1rem; border-radius: 14px; box-shadow: var(--shadow-lg); border-left: 5px solid var(--primary); font-size: 0.9rem; font-weight: 700; animation: rv-up 0.3s var(--ease); }
.toast-success { border-left-color: #1B9E68; }
.toast-error { border-left-color: var(--danger); }
.toast-ico { width: 24px; height: 24px; border-radius: 50%; background: var(--bg-main); color: var(--primary-dark); display: flex; align-items: center; justify-content: center; font-weight: 900; flex-shrink: 0; }
.toast-msg { flex: 1; }

/* Quick Feedback & Back Top */
.qfb-wrap { position: fixed; left: 24px; bottom: 24px; z-index: 190; display: flex; flex-direction: column; align-items: flex-start; gap: 0.75rem; }
.qfb-btn { background: #fff; color: var(--primary-dark); border: 2px solid var(--primary); padding: 0.75rem 1.2rem; border-radius: 50px; font-weight: 800; font-size: 0.85rem; box-shadow: var(--shadow-md); display: inline-flex; align-items: center; gap: 0.5rem; }
.qfb-btn:hover { background: var(--primary); color: #fff; }
.qfb-card { width: 310px; max-width: calc(100vw - 48px); background: #fff; border: 1px solid var(--border); border-radius: 20px; padding: 1.2rem; box-shadow: var(--shadow-lg); }
.qfb-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.9rem; color: var(--primary-dark); }
.qfb-votes { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; margin-bottom: 0.8rem; }
.qfb-votes button { padding: 0.7rem 0.5rem; border-radius: 12px; border: 2px solid var(--border); font-weight: 800; font-size: 0.82rem; }
.qfb-votes button.active { border-color: var(--primary); background: var(--bg-main); }
.qfb-card textarea { width: 100%; border: 2px solid var(--border); border-radius: 12px; padding: 0.7rem; font-family: inherit; font-size: 0.88rem; margin-bottom: 0.75rem; resize: none; }
.qfb-send { width: 100%; padding: 0.75rem 1rem; font-size: 0.82rem; }
.back-top { position: fixed; right: 38px; bottom: 118px; z-index: 185; width: 48px; height: 48px; border-radius: 50%; background: #fff; border: 2px solid var(--border); color: var(--primary-dark); font-size: 1.2rem; font-weight: 900; box-shadow: var(--shadow-md); display: flex; align-items: center; justify-content: center; opacity: 0; pointer-events: none; transform: translateY(15px); transition: all 0.3s; }
.back-top.show { opacity: 1; pointer-events: auto; transform: translateY(0); }

/* AI-чат */
/* AI-чат */
.ai { position: fixed; right: 28px; bottom: 24px; z-index: 200; display: flex; flex-direction: column; align-items: flex-end; gap: 1rem; }
.ai-fab { width: 72px; height: 72px; padding: 0; border-radius: 50%; background: linear-gradient(145deg, #ffffff, var(--bg-main)); border: 3px solid var(--primary); box-shadow: var(--shadow-lg); cursor: pointer; position: relative; overflow: visible; display: flex; align-items: center; justify-content: center; transition: transform 0.3s; }
.ai-fab:hover { transform: scale(1.08) rotate(-4deg); }
.ai-fab.hidden { opacity: 0; pointer-events: none; transform: scale(0.5); }
.ai-fab-circle { width: 100%; height: 100%; border-radius: 50%; overflow: hidden; display: flex; align-items: center; justify-content: center; background: radial-gradient(circle at 50% 35%, #ffffff 0%, #dcebe7 100%); }
.mascot-img { width: 100%; height: 100%; display: block; object-fit: cover; object-position: center 15%; pointer-events: none; user-select: none; }
.fab-img { transform: scale(1.08); transform-origin: center 20%; }
.ava-img { transform: scale(1.12); transform-origin: center 18%; }
.mascot-fallback { font-size: 2rem; line-height: 1; display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; }
.ping { position: absolute; top: 2px; right: 2px; width: 15px; height: 15px; background: var(--secondary); border: 2px solid #fff; border-radius: 50%; z-index: 3; }
.ping::after { content: ''; position: absolute; inset: 0; border-radius: 50%; background: var(--secondary); animation: ping 2s infinite; }
@keyframes ping { 0% { transform: scale(1); opacity: 0.7; } 70%, 100% { transform: scale(2.2); opacity: 0; } }
.ai-panel { position: absolute; bottom: 0; right: 0; width: 410px; height: 640px; max-height: 85vh; background: var(--bg-glass); backdrop-filter: blur(25px); border-radius: 24px; border: 1px solid rgba(255,255,255,0.85); box-shadow: 0 35px 70px rgba(0,0,0,0.22); display: flex; flex-direction: column; overflow: hidden; transform: translateY(30px) scale(0.95); opacity: 0; pointer-events: none; visibility: hidden; transition: transform 0.4s var(--ease-spring), opacity 0.3s, visibility 0.3s; transform-origin: bottom right; }
.ai-panel.open { transform: translateY(0) scale(1); opacity: 1; pointer-events: auto; visibility: visible; }
.ai-head { background: var(--primary); color: #fff; padding: 1.15rem; display: flex; align-items: center; gap: 0.9rem; border-bottom: 4px solid var(--secondary); }
.ai-ava { width: 48px; height: 48px; border-radius: 50%; background: #fff; overflow: hidden; position: relative; border: 2px solid var(--secondary); flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
.ai-head b { font-size: 1.1rem; display: block; line-height: 1; font-weight: 900; text-transform: uppercase; }
.ai-head .badge { font-size: 0.7rem; background: rgba(255,255,255,0.2); color: #fff; padding: 2px 7px; border-radius: 6px; font-weight: 800; }
.ai-head-actions { margin-left: auto; display: flex; align-items: center; gap: 0.4rem; }
.ai-close { width: 36px; height: 36px; border-radius: 50%; background: rgba(255,255,255,0.15); display: flex; justify-content: center; align-items: center; font-size: 1rem; color: #fff; }
.ai-close:hover { background: var(--secondary); color: var(--primary-dark); }
.ai-settings { padding: 0.9rem 1rem; background: #fff; border-bottom: 1px solid var(--border); display: flex; flex-direction: column; gap: 0.65rem; }
.ai-settings label { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.78rem; font-weight: 800; color: var(--primary-dark); }
.ai-settings select, .ai-settings input { width: 100%; padding: 0.55rem 0.8rem; border-radius: 10px; border: 1.5px solid var(--border); font-family: inherit; font-size: 0.82rem; font-weight: 600; background: var(--bg-main); color: var(--text-dark); }
.ai-body { flex: 1; padding: 1.2rem; overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: 0.95rem; background: rgba(255,255,255,0.68); }
.msg-wrap { display: flex; flex-direction: column; max-width: 88%; animation: rv-up 0.3s var(--ease-spring); }
.msg-wrap.bot { align-self: flex-start; }
.msg-wrap.me { align-self: flex-end; align-items: flex-end; }
.msg { padding: 0.85rem 1.15rem; font-size: 0.9rem; line-height: 1.5; border-radius: 16px; font-weight: 600; }
.bot .msg { background: #fff; color: var(--text-dark); border-bottom-left-radius: 6px; box-shadow: var(--shadow-sm); border: 1px solid var(--border); }
.me .msg { background: var(--primary); color: #fff; border-bottom-right-radius: 6px; }
.msg.dots { display: flex; gap: 5px; align-items: center; }
.msg.dots i { width: 8px; height: 8px; border-radius: 50%; background: var(--primary-light); animation: blink 1s infinite ease-in-out; }
.msg.dots i:nth-child(2) { animation-delay: 0.15s; }
.msg.dots i:nth-child(3) { animation-delay: 0.3s; }
@keyframes blink { 0%, 80%, 100% { opacity: 0.25; } 40% { opacity: 1; } }
.msg-act { margin-top: 0.5rem; background: var(--secondary); color: var(--primary-dark); font-weight: 900; font-size: 0.78rem; padding: 0.48rem 1rem; border-radius: 50px; align-self: flex-start; text-transform: uppercase; }
.kb { display: flex; flex-direction: column; gap: 0.4rem; margin-top: 0.5rem; width: 100%; min-width: 230px; }
.kb button { background: #fff; border: 1px solid var(--primary-light); color: var(--primary); font-weight: 800; font-size: 0.82rem; padding: 0.62rem 0.85rem; border-radius: 12px; text-align: left; transition: all 0.2s; }
.kb button:hover { background: var(--primary); color: #fff; }
.chips { padding: 0.55rem 0.9rem 0.7rem; display: grid; grid-template-columns: 1fr 1fr; gap: 0.4rem; background: rgba(255,255,255,0.82); border-top: 1px solid var(--border); }
.chips button { padding: 0.52rem 0.45rem; background: #fff; border: 1px solid var(--primary-light); border-radius: 10px; font-size: 0.73rem; font-weight: 800; color: var(--primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: all 0.2s; }
.chips button:hover { background: var(--primary); color: #fff; }
.ai-input { position: relative; padding: 0.85rem 0.95rem; background: #fff; border-top: 1px solid var(--border); display: flex; gap: 0.6rem; align-items: center; }
.ai-input input { flex: 1; min-width: 0; padding: 0.8rem 1.1rem; border-radius: 50px; border: 2px solid var(--bg-main); outline: none; font-family: inherit; font-size: 0.9rem; font-weight: 600; background: var(--bg-main); }
.ai-input input:focus { border-color: var(--primary-light); background: #fff; }
.ai-input button { flex-shrink: 0; width: 44px; height: 44px; border-radius: 50%; background: var(--bg-main); color: var(--text-mut); display: flex; justify-content: center; align-items: center; pointer-events: none; }
.ai-input button.active { background: var(--primary); color: #fff; pointer-events: auto; }
.ai-input svg { width: 19px; height: 19px; }
.ai-input .menu-btn { pointer-events: auto; font-size: 1.1rem; color: var(--primary); }
.ai-dd { position: absolute; bottom: calc(100% - 4px); left: 0.9rem; background: #fff; border: 1px solid var(--border); border-radius: 16px; box-shadow: var(--shadow-md); padding: 0.4rem; display: flex; flex-direction: column; min-width: 240px; z-index: 5; }
.ai-input .ai-dd button { width: 100%; height: auto; border-radius: 10px; padding: 0.7rem 0.9rem; text-align: left; font-weight: 800; font-size: 0.85rem; color: var(--primary-dark); background: none; pointer-events: auto; justify-content: flex-start; }
.ai-input .ai-dd button:hover { background: var(--bg-main); }

/* Модальні вікна */
.modal-overlay { position: fixed; inset: 0; background: rgba(29, 45, 42, 0.85); backdrop-filter: blur(10px); z-index: 1000; display: flex; justify-content: center; align-items: center; padding: 2rem; opacity: 0; animation: fadeIn 0.25s forwards; }
@keyframes fadeIn { to { opacity: 1; } }
.modal-content { background: #fff; width: 100%; max-width: 820px; max-height: 90vh; overflow-y: auto; overscroll-behavior: contain; border-radius: 24px; position: relative; transform: translateY(30px) scale(0.96); opacity: 0; animation: popIn 0.4s var(--ease-spring) forwards; box-shadow: 0 50px 100px rgba(0,0,0,0.4); }
@keyframes popIn { to { transform: translateY(0) scale(1); opacity: 1; } }
.modal-close { position: absolute; top: 1.2rem; right: 1.2rem; width: 42px; height: 42px; background: rgba(0,0,0,0.65); color: #fff; border-radius: 50%; display: flex; justify-content: center; align-items: center; z-index: 10; font-size: 1.15rem; }
.modal-close:hover { background: var(--secondary); color: var(--primary-dark); }
.m-video { width: 100%; aspect-ratio: 16/9; background: #000; object-fit: cover; display: block; border-radius: 24px 24px 0 0; }
.m-body { padding: 2.8rem; }
.m-body h2 { font-size: 1.9rem; font-weight: 900; color: var(--primary-dark); margin-bottom: 0.9rem; padding-right: 2.5rem; }
.m-body h3 { font-size: 1.2rem; font-weight: 800; color: var(--primary); margin: 1.8rem 0 0.8rem; }
.m-body p { font-size: 1.02rem; color: var(--text-mut); margin-bottom: 1.2rem; font-weight: 500; }
.m-body ul { padding-left: 1.4rem; margin-bottom: 1.6rem; }
.m-body li { margin-bottom: 0.55rem; font-weight: 700; list-style-type: disc; color: var(--text-dark); }
.modal-content .btn { width: 100%; margin-top: 1rem; padding: 1.05rem; font-size: 0.96rem; }
.m-spec { font-size: 1.02rem; font-weight: 800; color: var(--primary); margin-bottom: 0.35rem; }
.m-mods { display: flex; flex-direction: column; gap: 1rem; counter-reset: mod; margin-top: 1.4rem; }
.m-mod { background: var(--bg-main); border: 1px solid var(--border); border-radius: 16px; padding: 1.4rem 1.4rem 1.4rem 4rem; position: relative; }
.m-mod::before { counter-increment: mod; content: '0' counter(mod); position: absolute; left: 1.3rem; top: 1.4rem; font-weight: 900; font-size: 1.1rem; color: var(--primary-light); opacity: 0.75; }
.m-mod-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.4rem; gap: 0.5rem; }
.m-mod-head h4 { font-size: 1.05rem; font-weight: 900; color: var(--text-dark); }
.m-mod-head span { background: rgba(25, 100, 94, 0.1); color: var(--primary-dark); font-weight: 800; font-size: 0.78rem; padding: 0.3rem 0.8rem; border-radius: 50px; }
.survey-done { background: rgba(25, 100, 94, 0.1); color: var(--primary-dark); margin-top: 1.5rem; padding: 1.5rem; border-radius: 16px; font-weight: 700; }
.survey-progress { display: flex; gap: 6px; margin-bottom: 1.6rem; }
.survey-progress-bar { flex: 1; height: 6px; background: var(--bg-main); border-radius: 3px; }
.survey-progress-bar.active { background: var(--primary); }
.s-q { font-weight: 800; color: var(--primary-dark); font-size: 1.02rem; margin-bottom: 0.7rem; margin-top: 1.2rem; }
.s-radio-group { display: flex; flex-direction: column; gap: 0.45rem; margin-bottom: 1.1rem; }
.s-radio-group label { display: flex; align-items: center; gap: 0.75rem; font-weight: 600; font-size: 0.95rem; cursor: pointer; padding: 0.45rem 0.6rem; border-radius: 8px; }
.s-stars { display: flex; gap: 0.25rem; font-size: 1.85rem; margin-bottom: 1.1rem; }
.s-star { color: #b9c5c2; }
.s-star.active { color: var(--secondary); }
.s-input, .s-textarea, .s-select { width: 100%; padding: 0.9rem 1.15rem; border-radius: 12px; border: 2px solid var(--border); font-family: inherit; font-size: 0.96rem; font-weight: 600; outline: none; background: #fff; margin-bottom: 1.1rem; color: var(--text-dark); }
.s-nav { display: flex; gap: 1rem; margin-top: 1.4rem; justify-content: flex-end; }
.s-nav .btn { width: auto; margin-top: 0; }
.center-row { text-align: center; margin-top: 2.8rem; display: flex; gap: 1rem; justify-content: center; flex-wrap: wrap; }

@media (max-width: 1180px) {
  .nav-links { gap: 0.85rem; padding: 0.65rem 1.1rem; }
  .nav-links a { font-size: 0.75rem; }
  .nav-fb { display: none; }
}
@media (max-width: 980px) {
  .nav-links, .nav-adfree-desktop { display: none; }
  .burger { display: flex; }
  .mobile-menu { display: flex; flex-direction: column; position: absolute; top: 100%; left: 0; right: 0; background: #fff; padding: 0 1rem; box-shadow: var(--shadow-md); max-height: 0; overflow: hidden; opacity: 0; visibility: hidden; transition: max-height 0.35s var(--ease), opacity 0.25s, visibility 0.25s; }
  .mobile-menu.open { max-height: 85vh; padding: 0.6rem 1rem 1.2rem; opacity: 1; visibility: visible; }
  .mobile-menu a, .mobile-menu button { padding: 0.95rem 0.5rem; font-weight: 800; text-transform: uppercase; color: var(--primary-dark); border-bottom: 1px solid var(--border); text-align: left; }
  .ann-box { grid-template-columns: 1fr; }
}
@media (max-width: 900px) {
  .hero { grid-template-columns: 1fr; padding: 7rem 1.5rem 130px; text-align: center; }
  .hero-slogan, .hero p { margin-left: auto; margin-right: auto; }
  .hero-actions { justify-content: center; }
  .hero-right { min-height: 340px; }
  .hero-mascot { height: 320px; }
  .hero-assist { display: none; }
}
@media (max-width: 768px) {
  .container { padding: 0 1rem; }
  .sec { padding: 3.5rem 0; }
  .ann-list-side { padding: 1.4rem 1.1rem; }
  .ann-item { flex-direction: column; }
  .m-body { padding: 1.5rem 1.2rem 2rem; }
  .cta-sec { padding: 3rem 1.2rem; border-radius: 24px; }
  .qfb-wrap { left: 14px; bottom: 16px; }
  .back-top { right: 20px; bottom: 96px; width: 42px; height: 42px; }
}
@media (max-width: 600px) {
  .ai { right: 14px; bottom: calc(14px + env(safe-area-inset-bottom)); }
  .ai-fab { width: 60px; height: 60px; }
  .ai-panel { position: fixed; inset: 0; width: 100%; height: 100dvh; max-height: none; border-radius: 0; border: 0; }
  .s-nav { flex-direction: column; }
  .s-nav .btn { width: 100%; }
}
`;

/* ============================================================
   9. ГОЛОВНИЙ КОМПОНЕНТ СТОРІНКИ
   ============================================================ */
const MainPage = () => {
  // Мова, Cookie та підписка без реклами
  const [lang, setLang] = useState(() => {
    const saved = DataStore.read(STORAGE_KEYS.lang, 'uk');
    return saved === 'en' ? 'en' : 'uk';
  });
  const [cookieConsent, setCookieConsent] = useState(() => DataStore.read(STORAGE_KEYS.cookieConsent, null));
  const [adFree, setAdFree] = useState(() => Boolean(DataStore.read(STORAGE_KEYS.adFree, false)));
  const [adPopupOpen, setAdPopupOpen] = useState(false);

  const t = I18N[lang];
  const cats = CATS_I18N[lang];
  const faqs = FAQS_I18N[lang];
  const privacy = PRIVACY_TEXT[lang];

  // Фільтри, пошук та збереження обраного
  const [cat, setCat] = useState('all');
  const [profQuery, setProfQuery] = useState('');
  const [favorites, setFavorites] = useState(() => DataStore.read(STORAGE_KEYS.favorites, []));

  // Пошук і сортування відгуків
  const [uniReviewQuery, setUniReviewQuery] = useState('');
  const [uniReviewSort, setUniReviewSort] = useState('newest');
  const [platformReviewQuery, setPlatformReviewQuery] = useState('');
  const [platformReviewSort, setPlatformReviewSort] = useState('newest');

  // Стан інтерфейсу
  const [modal, setModal] = useState(null);
  const [scrolled, setScrolled] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const [menu, setMenu] = useState(false);
  const [lateReady, setLateReady] = useState(false);
  const [toasts, setToasts] = useState([]);

  // Відгуки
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

  // Форма зворотного зв'язку
  const [fb, setFb] = useState(() => {
    const draft = DataStore.read(STORAGE_KEYS.draftFb, null);
    return {
      type: draft?.type || 'feedback',
      text: draft?.text || '',
      contact: draft?.contact || '',
      website: '',
      captchaInput: '',
      sentTicket: null
    };
  });
  const [fbCaptcha, setFbCaptcha] = useState(() => Security.createCaptcha());
  const [fbErrors, setFbErrors] = useState({});
  const [fbSubmitting, setFbSubmitting] = useState(false);
  const fbStartedAt = useRef(Date.now());

  // Форма відгуку про ЗВО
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

  // Форма опитування + відгуку про платформу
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

  const notify = useCallback((text, type = 'info') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev.slice(-2), { id, text, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // Перемикання мови
  const switchLang = useCallback((nextLang) => {
    setLang(nextLang);
    DataStore.write(STORAGE_KEYS.lang, nextLang);
    notify(nextLang === 'en' ? 'Language switched to English' : 'Мову змінено на українську', 'info');
  }, [notify]);

  // Автоматичне відкриття спливаючої реклами (якщо не підключена підписка без реклами)
  useEffect(() => {
    if (adFree) {
      setAdPopupOpen(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      setAdPopupOpen((prev) => (modal ? prev : true));
    }, 10000);
    return () => clearTimeout(timer);
  }, [adFree, modal]);

  // Збереження вибору Cookie
  const handleCookieChoice = useCallback((mode) => {
    const payload = { mode, date: Date.now() };
    setCookieConsent(payload);
    DataStore.write(STORAGE_KEYS.cookieConsent, payload);
    notify(
      lang === 'en'
        ? (mode === 'all' ? 'All cookies accepted.' : 'Essential cookies only.')
        : (mode === 'all' ? 'Усі файли Cookie прийнято.' : 'Увімкнено лише необхідні Cookie.'),
      'success'
    );
  }, [lang, notify]);

  // Активація / деактивація підписки без реклами
  const toggleAdFreeSubscription = useCallback((enable) => {
    setAdFree(enable);
    DataStore.write(STORAGE_KEYS.adFree, enable);
    if (enable) setAdPopupOpen(false);
    notify(
      enable
        ? (lang === 'en' ? 'Ad-Free subscription activated! No more popup ads.' : 'Підписку без реклами активовано! Рекламу вимкнено.')
        : (lang === 'en' ? 'Subscription deactivated.' : 'Підписку вимкнено.'),
      enable ? 'success' : 'info'
    );
  }, [lang, notify]);

  // Чернетки форм
  useEffect(() => {
    if (!fb.sentTicket) DataStore.write(STORAGE_KEYS.draftFb, { type: fb.type, text: fb.text, contact: fb.contact });
  }, [fb.type, fb.text, fb.contact, fb.sentTicket]);

  useEffect(() => {
    if (!uniReviewSentTicket) DataStore.write(STORAGE_KEYS.draftUniReview, uniReviewData);
  }, [uniReviewData, uniReviewSentTicket]);

  useEffect(() => {
    if (!surveySentTicket) DataStore.write(STORAGE_KEYS.draftSurvey, surveyData);
  }, [surveyData, surveySentTicket]);

  // SEO, шрифт, GA4 (з урахуванням Cookie)
  useEffect(() => {
    document.title = t.pageTitle;
    document.documentElement.lang = lang;
  }, [lang, t.pageTitle]);

  useEffect(() => {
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

    if (cookieConsent?.mode === 'all') {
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
      idle(loadGA, 3000);
    }

    idle(() => setLateReady(true), 2000);
  }, [cookieConsent]);

  const trackEvent = useCallback((eventName, params = {}) => {
    if (cookieConsent?.mode === 'all' && typeof window !== 'undefined' && window.gtag) {
      window.gtag('event', eventName, { ...params, ab_variant: variant, lang });
    }
  }, [variant, lang, cookieConsent]);

  // Скрол-обробник
  useEffect(() => {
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
  }, []);

  // Перегляд секцій
  useEffect(() => {
    const ids = ['announcements', 'professions', 'reviews', 'platform-reviews', 'faq', 'cta'];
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

  // Завантаження відгуків із Supabase
  useEffect(() => {
    let cancelled = false;
    const loadAll = async () => {
      try {
        const supabase = await getSupabase();
        const { data, error } = await supabase
          .from('reviews')
          .select('id, user_name, university, faculty, course, review_text, rating, created_at')
          .order('created_at', { ascending: false })
          .limit(80);
        if (!cancelled && data && !error) {
          const dbUni = [];
          const dbPlatform = [];
          data.forEach((r) => {
            const isPlatform = r.university === PLATFORM_REVIEW_MARKER || r.course === 'Відгук про платформу';
            if (isPlatform) {
              dbPlatform.push({ id: `db-plat-${r.id}`, name: r.user_name, role: r.faculty || 'Користувач', tags: [], text: r.review_text, rating: Number(r.rating) || 5, date: new Date(r.created_at).getTime() });
            } else {
              dbUni.push({ id: `db-uni-${r.id}`, name: r.user_name, uni: r.university || 'ЗВО', faculty: r.faculty || '', course: r.course || '', tags: [], text: r.review_text, rating: Number(r.rating) || 5, date: new Date(r.created_at).getTime() });
            }
          });
          const localUni = DataStore.read(STORAGE_KEYS.uniReviews, []);
          const seenUni = new Set(dbUni.map((r) => `${r.name}|${r.text}`));
          const uniqueLocalUni = (Array.isArray(localUni) ? localUni : []).filter((r) => !seenUni.has(`${r.name}|${r.text}`));
          setUniReviewsList([...uniqueLocalUni, ...dbUni, ...INITIAL_UNI_REVIEWS]);
          setPlatformReviewsList((prev) => mergePlatformReviews(dbPlatform, prev));
        }
      } catch (err) {
        console.warn('Supabase reviews fallback:', err);
      }

      try {
        const dbPlatformReviews = await PlatformReviewsAPI.fetchAll();
        if (!cancelled && dbPlatformReviews.length) {
          setPlatformReviewsList((prev) => {
            const merged = mergePlatformReviews(dbPlatformReviews, prev);
            persistPlatformReviewsLocally(merged);
            return merged;
          });
        }
      } catch (err) {
        console.warn('Supabase platform_reviews fallback:', err);
      }
    };
    idle(loadAll);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    document.body.style.overflow = modal || menu || adPopupOpen ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [modal, menu, adPopupOpen]);

  useEffect(() => {
    if (!modal && !adPopupOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setModal(null);
        setAdPopupOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    modalCloseRef.current?.focus({ preventScroll: true });
    return () => window.removeEventListener('keydown', onKey);
  }, [modal, adPopupOpen]);

  const handleFormStart = useCallback((formName) => {
    if (!trackedForms.current.has(formName)) {
      trackedForms.current.add(formName);
      trackEvent('form_start', { form_name: formName });
    }
  }, [trackEvent]);

  const toggleFavorite = useCallback((e, profId) => {
    e.stopPropagation();
    setFavorites((prev) => {
      const exists = prev.includes(profId);
      const next = exists ? prev.filter((id) => id !== profId) : [...prev, profId];
      DataStore.write(STORAGE_KEYS.favorites, next);
      notify(
        exists
          ? (lang === 'en' ? 'Removed from saved' : 'Прибрано з обраних професій')
          : (lang === 'en' ? 'Saved to Favorites ⭐' : 'Професію збережено в «Обрані» ⭐'),
        'info'
      );
      return next;
    });
  }, [notify, lang]);

  const profs = useMemo(() => {
    const q = profQuery.trim().toLowerCase();
    return PROFS.filter((p) => {
      if (cat === 'favorites' && !favorites.includes(p.id)) return false;
      if (cat !== 'all' && cat !== 'favorites' && p.cat !== cat) return false;
      if (!q) return true;
      return (
        p.title[lang].toLowerCase().includes(q)
        || p.short[lang].toLowerCase().includes(q)
        || p.full[lang].toLowerCase().includes(q)
        || p.opps[lang].some((o) => o.toLowerCase().includes(q))
      );
    });
  }, [cat, profQuery, favorites, lang]);

  const uniReviewStats = useMemo(() => {
    const total = uniReviewsList.length;
    const avg = total ? (uniReviewsList.reduce((sum, r) => sum + (Number(r.rating) || 0), 0) / total).toFixed(1) : '0.0';
    return { total, avg };
  }, [uniReviewsList]);

  const filteredUniReviews = useMemo(() => {
    const q = uniReviewQuery.trim().toLowerCase();
    const list = uniReviewsList.filter((r) => !q
      || (r.uni || '').toLowerCase().includes(q)
      || (r.faculty || '').toLowerCase().includes(q)
      || (r.text || '').toLowerCase().includes(q)
      || (r.name || '').toLowerCase().includes(q));
    return [...list].sort((a, b) => (uniReviewSort === 'highest' ? b.rating - a.rating : uniReviewSort === 'lowest' ? a.rating - b.rating : b.date - a.date));
  }, [uniReviewsList, uniReviewQuery, uniReviewSort]);

  const platformReviewStats = useMemo(() => {
    const total = platformReviewsList.length;
    const avg = total ? (platformReviewsList.reduce((sum, r) => sum + (Number(r.rating) || 0), 0) / total).toFixed(1) : '0.0';
    return { total, avg };
  }, [platformReviewsList]);

  const filteredPlatformReviews = useMemo(() => {
    const q = platformReviewQuery.trim().toLowerCase();
    const list = platformReviewsList.filter((r) => !q
      || (r.name || '').toLowerCase().includes(q)
      || (r.role || '').toLowerCase().includes(q)
      || (r.text || '').toLowerCase().includes(q));
    return [...list].sort((a, b) => (platformReviewSort === 'highest' ? b.rating - a.rating : platformReviewSort === 'lowest' ? a.rating - b.rating : b.date - a.date));
  }, [platformReviewsList, platformReviewQuery, platformReviewSort]);

  const skylineBlocks = useMemo(() => SKY_HEIGHTS.map((h, i) => (
    <div key={i} className="sk-b" style={{ height: `${h}%`, animationDelay: `${i * 0.05}s` }} />
  )), []);

  const go = useCallback((id, ctaName = null) => {
    if (ctaName) trackEvent('cta_click', { cta_name: ctaName });
    setMenu(false);
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }), 30);
  }, [trackEvent]);

  const openModal = useCallback((type, item = null) => {
    trackEvent('feature_use', { feature_name: `open_modal_${type}` });
    setAdPopupOpen(false);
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
    setAdPopupOpen(false);
    setMenu(false);
    setFb((f) => ({ ...f, type, sentTicket: null }));
    setFbErrors({});
    fbStartedAt.current = Date.now();
    setTimeout(() => document.getElementById('cta')?.scrollIntoView({ behavior: 'smooth' }), 30);
  }, []);

  const setUniField = (field) => (value) => {
    handleFormStart('uni_review_form');
    setUniReviewData((d) => ({ ...d, [field]: value }));
  };

  const toggleUniTag = (tag) => {
    handleFormStart('uni_review_form');
    setUniReviewData((d) => {
      const current = d.tags || [];
      const exists = current.includes(tag);
      return { ...d, tags: exists ? current.filter((x) => x !== tag) : [...current, tag].slice(0, 4) };
    });
  };

  const setSurveyField = (field) => (value) => {
    handleFormStart('platform_survey_form');
    setSurveyData((d) => ({ ...d, [field]: value }));
  };

  const togglePlatformTag = (tag) => {
    handleFormStart('platform_survey_form');
    setSurveyData((d) => {
      const current = d.tags || [];
      const exists = current.includes(tag);
      return { ...d, tags: exists ? current.filter((x) => x !== tag) : [...current, tag].slice(0, 4) };
    });
  };

  const canGoNext1 = surveyData.time && surveyData.device && surveyData.impression > 0 && surveyData.functionality > 0 && surveyData.convenience > 0;
  const canGoNext2 = surveyData.readOthers && surveyData.useful && surveyData.visitAgain && surveyData.integrityViewed && surveyData.integrityImportant;

  // Відправка відгуку про ЗВО
  const submitUniReview = async () => {
    if (uniReviewSubmitting) return;
    if (uniReviewHoney.trim() !== '' || Security.isTooFast(uniReviewStartedAt.current)) {
      notify('Перевірте введені дані.', 'error');
      return;
    }
    const waitSec = Security.getCooldownLeft('last_uni_review_submit');
    if (waitSec > 0) {
      notify(`Зачекайте ще ${waitSec} сек.`, 'error');
      return;
    }

    const cleanUni = Security.sanitize(uniReviewData.uniName, 140);
    const cleanFaculty = Security.sanitize(uniReviewData.faculty, 140);
    const cleanCourse = Security.sanitize(uniReviewData.course, 60);
    const cleanName = Security.sanitize(uniReviewData.userName, 80);
    const cleanText = Security.sanitize(uniReviewData.reviewText, 1500);

    const errs = {};
    if (cleanUni.length < 2) errs.uniName = 'Вкажіть назву університету.';
    if (!uniReviewData.rating) errs.rating = 'Оберіть оцінку ЗВО.';
    if (cleanName.length < 2) errs.userName = 'Вкажіть ім\'я або псевдонім.';
    if (cleanText.length < 15) errs.reviewText = 'Мінімум 15 символів.';
    if (Number(uniReviewCaptchaInput.trim()) !== uniReviewCaptcha.answer) errs.captcha = 'Неправильна відповідь.';

    setUniReviewErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setUniReviewSubmitting(true);
    const ticketId = DataStore.generateTicketId('UNI');
    const newUniReview = {
      id: `local-${ticketId}`,
      name: cleanName,
      uni: cleanUni,
      faculty: cleanFaculty,
      course: cleanCourse,
      tags: uniReviewData.tags?.length ? uniReviewData.tags : ['Опубліковано напряму'],
      text: cleanText,
      rating: uniReviewData.rating,
      date: Date.now()
    };

    let synced = false;
    try {
      const supabase = await getSupabase();
      const { error } = await supabase.from('reviews').insert([{
        user_name: cleanName, review_text: cleanText, rating: uniReviewData.rating,
        university: cleanUni, faculty: cleanFaculty, course: cleanCourse, status: 'approved'
      }]);
      if (!error) synced = true;
    } catch {
      // local fallback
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
    notify(`Відгук про ЗВО опубліковано! (${ticketId})`, 'success');
  };

  // Відправка відгуку про платформу
  const submitPlatformSurvey = async () => {
    if (surveySubmitting) return;
    if (surveyHoney.trim() !== '' || Security.isTooFast(surveyStartedAt.current)) {
      notify('Перевірте введені дані.', 'error');
      return;
    }
    const waitSec = Security.getCooldownLeft('last_platform_survey_submit');
    if (waitSec > 0) {
      notify(`Зачекайте ще ${waitSec} сек.`, 'error');
      return;
    }

    const cleanName = Security.sanitize(surveyData.userName, 80);
    const cleanRole = Security.sanitize(surveyData.userRole, 80) || 'Абітурієнт';
    const cleanText = Security.sanitize(surveyData.reviewText, 1500);
    const errs = {};
    if (cleanName.length < 2) errs.userName = 'Вкажіть ім\'я або псевдонім.';
    if (cleanText.length < 15) errs.reviewText = 'Мінімум 15 символів.';
    if (Number(surveyCaptchaInput.trim()) !== surveyCaptcha.answer) errs.captcha = 'Неправильна відповідь.';
    setSurveyErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSurveySubmitting(true);
    const ticketId = DataStore.generateTicketId('PLT');
    const ratings = [surveyData.impression, surveyData.functionality, surveyData.convenience].map(Number).filter(Boolean);
    const avgRating = ratings.length ? Math.round(ratings.reduce((sum, n) => sum + n, 0) / ratings.length) : 5;

    const draftReview = {
      id: `local-${ticketId}`,
      name: cleanName,
      role: cleanRole,
      rating: avgRating,
      tags: surveyData.tags || [],
      text: cleanText,
      date: Date.now()
    };

    let savedReview;
    let synced = false;
    try {
      savedReview = await PlatformReviewsAPI.create(draftReview, surveyData);
      synced = true;
    } catch {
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
    notify(`Відгук про платформу збережено! (${ticketId})`, 'success');
  };

  // Відправка форми зворотного зв'язку
  const handleFeedbackSubmit = async (e) => {
    e.preventDefault();
    if (fbSubmitting) return;
    if (fb.website.trim() !== '' || Security.isTooFast(fbStartedAt.current)) {
      notify('Спрацював антиспам-захист.', 'error');
      return;
    }
    const waitSec = Security.getCooldownLeft('last_fb_submit');
    if (waitSec > 0) {
      notify(`Зачекайте ще ${waitSec} сек.`, 'error');
      return;
    }

    const cleanText = Security.sanitize(fb.text, 2000);
    const cleanContact = Security.sanitize(fb.contact, 120);
    const errs = {};
    if (cleanText.length < 10) errs.text = 'Мінімум 10 символів.';
    if (!Security.isValidContact(cleanContact)) errs.contact = 'Некоректний контакт.';
    if (Number(fb.captchaInput.trim()) !== fbCaptcha.answer) errs.captcha = 'Неправильна відповідь.';
    setFbErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setFbSubmitting(true);
    const ticketId = DataStore.generateTicketId(fb.type === 'corruption' ? 'COR' : fb.type === 'ads' ? 'AD' : 'FB');
    let synced = false;
    try {
      const supabase = await getSupabase();
      const { error } = await supabase.from('reports').insert([{
        ticket_id: ticketId,
        type: fb.type,
        text: cleanText,
        contact: cleanContact || null
      }]);
      if (!error) synced = true;
    } catch {
      // local fallback
    }

    const ticket = { ticketId, type: fb.type, text: cleanText, contact: cleanContact, createdAt: Date.now(), synced };
    const updatedHistory = [ticket, ...submissionsHistory].slice(0, 15);
    DataStore.write(STORAGE_KEYS.submissions, updatedHistory);
    DataStore.remove(STORAGE_KEYS.draftFb);
    Security.markSent('last_fb_submit');
    setSubmissionsHistory(updatedHistory);
    setFb({ type: fb.type, text: '', contact: '', website: '', captchaInput: '', sentTicket: ticket });
    setFbCaptcha(Security.createCaptcha());
    setFbSubmitting(false);
    notify(`Звернення ${ticketId} зареєстровано!`, 'success');
  };

  const renderStars = (onSelect, currentVal, label) => (
    <div className="s-stars" role="group" aria-label={label}>
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          type="button"
          key={star}
          className={`s-star ${star <= currentVal ? 'active' : ''}`}
          aria-label={`${star} / 5`}
          aria-pressed={star === currentVal}
          onClick={() => onSelect(star)}
        >
          <span aria-hidden="true">★</span>
        </button>
      ))}
    </div>
  );

  const heroContent = variant === 'a'
    ? { ...t.heroA, cta1Id: 'professions', cta2Id: 'reviews' }
    : { ...t.heroB, cta1Id: 'reviews', cta2Id: 'platform-reviews' };

  return (
    <>
      <style>{CSS}</style>
      <a href="#main" className="skip-link">{t.skipLink}</a>
      <div ref={barRef} className="progress-bar" aria-hidden="true" />
      <div className="blobs-wrap" aria-hidden="true" />
      <ToastStack toasts={toasts} onClose={dismissToast} />

      {/* НАВІГАЦІЯ З ПЕРЕМИКАЧЕМ МОВИ ТА ПОСТІЙНОЮ КНОПКОЮ «КУПИТИ БЕЗ РЕКЛАМИ» */}
      <nav className={`nav ${scrolled ? 'scrolled' : ''}`} aria-label="Main navigation">
        <div className="container nav-inner">
          <a href="#top" className="logo" onClick={(e) => { e.preventDefault(); go('top', 'nav_logo'); }}>
            <div className="logo-icon" aria-hidden="true">🚀</div> {t.brand}<span>+</span>
          </a>

          <div className="nav-links">
            <a href="#announcements" onClick={(e) => { e.preventDefault(); go('announcements'); }}>{t.nav.announcements}</a>
            <a href="#professions" onClick={(e) => { e.preventDefault(); go('professions'); }}>{t.nav.professions}</a>
            <a href="#reviews" onClick={(e) => { e.preventDefault(); go('reviews'); }}>{t.nav.uniReviews}</a>
            <a href="#platform-reviews" onClick={(e) => { e.preventDefault(); go('platform-reviews'); }}>{t.nav.platformReviews}</a>
            <a href="#faq" onClick={(e) => { e.preventDefault(); go('faq'); }}>{t.nav.faq}</a>
          </div>

          <div className="nav-controls">
            {/* Перемикач мови UA / EN */}
            <div className="lang-switch" role="group" aria-label="Language switcher">
              <button type="button" className={lang === 'uk' ? 'active' : ''} onClick={() => switchLang('uk')}>UA</button>
              <button type="button" className={lang === 'en' ? 'active' : ''} onClick={() => switchLang('en')}>EN</button>
            </div>

            {/* Постійна кнопка «Купити без реклами» */}
            <button
              type="button"
              className={`nav-adfree nav-adfree-desktop ${adFree ? 'active-pro' : ''}`}
              onClick={() => openModal('subscription')}
            >
              {adFree ? `✓ ${t.nav.adFreeActive}` : `👑 ${t.nav.buyAdFree}`}
            </button>

            <button type="button" className="btn btn-outline btn-sm nav-fb" onClick={() => go('cta', 'nav_feedback')}>
              {t.nav.feedback}
            </button>

            <button
              type="button"
              className={`burger ${menu ? 'open' : ''}`}
              onClick={() => setMenu((m) => !m)}
              aria-label="Menu"
              aria-expanded={menu}
              aria-controls="mobile-menu"
            ><i /><i /><i /></button>
          </div>
        </div>

        <div id="mobile-menu" className={`mobile-menu ${menu ? 'open' : ''}`}>
          <a href="#announcements" onClick={(e) => { e.preventDefault(); go('announcements'); }}>{t.nav.announcements}</a>
          <a href="#professions" onClick={(e) => { e.preventDefault(); go('professions'); }}>{t.nav.professions}</a>
          <a href="#reviews" onClick={(e) => { e.preventDefault(); go('reviews'); }}>{t.nav.uniReviews}</a>
          <a href="#platform-reviews" onClick={(e) => { e.preventDefault(); go('platform-reviews'); }}>{t.nav.platformReviews}</a>
          <a href="#faq" onClick={(e) => { e.preventDefault(); go('faq'); }}>{t.nav.faq}</a>
          <a href="#cta" onClick={(e) => { e.preventDefault(); go('cta'); }}>{t.nav.feedback}</a>
          <button type="button" onClick={() => { setMenu(false); openModal('subscription'); }}>
            {adFree ? `✓ ${t.nav.adFreeActive}` : `👑 ${t.nav.buyAdFree}`}
          </button>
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
              <div className="ha-head"><b>{t.heroHarik.title}</b><span className="badge">AI API</span></div>
              <p><b>{t.heroHarik.bold}</b><br />{t.heroHarik.text}</p>
            </div>
            <img className="hero-mascot" src={mascotPhoto} alt="Харік" width="520" height="600" decoding="async" loading="eager" />
          </div>
          <div className="skyline" aria-hidden="true">{skylineBlocks}</div>
        </section>

        {/* ============================================================
            НОВА ПЛАШКА: АНОНСИ ТА АКТУАЛЬНІ ПОДІЇ (СПИСКОМ + ХАРІК)
           ============================================================ */}
        <section id="announcements" className="sec container" aria-labelledby="announcements-title">
          <Reveal className="sec-title">
            <span className="sec-kicker platform-kicker">{t.announcements.kicker}</span>
            <h2 id="announcements-title">{t.announcements.title}</h2>
          </Reveal>

          <Reveal delay={0.08}>
            <div className="ann-box">
              {/* Ліва промо-плашка з Харіком */}
              <div className="ann-promo-side">
                <span className="ann-promo-tag">{t.announcements.promoTag}</span>
                <img src={mascotPhoto} alt="Харік" className="ann-harik-img" />
                <h3>{t.announcements.harikCaption}</h3>
                <p>{t.announcements.harikSub}</p>
                <button type="button" className="btn btn-yellow btn-sm" onClick={() => openForm('ads')}>
                  📢 {t.announcements.placeBtn}
                </button>
              </div>

              {/* Права частина — оформлена списком */}
              <div className="ann-list-side">
                <ul className="ann-list">
                  {ANNOUNCEMENTS.map((item) => (
                    <li key={item.id} className="ann-item">
                      <div>
                        <div className="ann-item-meta">
                          <span className="ann-tag">{item.tag[lang]}</span>
                          <span className="ann-date">📅 {item.date[lang]}</span>
                        </div>
                        <h4>{item.title[lang]}</h4>
                        <p>{item.desc[lang]}</p>
                      </div>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => openForm('feedback')}>
                        {t.announcements.detailsBtn}
                      </button>
                    </li>
                  ))}

                  {/* Окремий рядок у списку під анонс клієнта */}
                  <li className="ann-item ann-item-placeholder">
                    <div>
                      <div className="ann-item-meta">
                        <span className="ann-tag" style={{ background: 'var(--secondary)', color: 'var(--primary-dark)' }}>
                          ✨ {t.announcements.promoTag}
                        </span>
                      </div>
                      <h4>{t.announcements.harikCaption}</h4>
                      <p>{t.announcements.harikSub}</p>
                    </div>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => openForm('ads')}>
                      + {t.announcements.placeBtn}
                    </button>
                  </li>
                </ul>
              </div>
            </div>
          </Reveal>
        </section>

        {/* ПРОФЕСІЇ */}
        <section id="professions" className="sec container" aria-labelledby="professions-title">
          <Reveal className="sec-title">
            <h2 id="professions-title">{t.professions.title}</h2>
            <p>{t.professions.subtitle}</p>
          </Reveal>

          <Reveal delay={0.08}>
            <div className="toolbar">
              <div className="search-box">
                <span className="search-ico" aria-hidden="true">🔍</span>
                <input
                  type="search"
                  value={profQuery}
                  onChange={(e) => setProfQuery(e.target.value)}
                  placeholder={t.professions.searchPlaceholder}
                  aria-label={t.professions.searchPlaceholder}
                />
                {profQuery && <button type="button" className="search-clear" onClick={() => setProfQuery('')} aria-label="Clear">✕</button>}
              </div>
            </div>

            <div className="filters" role="group">
              {Object.entries(cats).map(([k, v]) => (
                <button type="button" key={k} className={`filter-btn ${cat === k ? 'active' : ''}`} aria-pressed={cat === k} onClick={() => setCat(k)}>
                  {v}
                </button>
              ))}
              <button type="button" className={`filter-btn fav-pill ${cat === 'favorites' ? 'active' : ''}`} aria-pressed={cat === 'favorites'} onClick={() => setCat('favorites')}>
                ★ {t.professions.favoritesBtn} ({favorites.length})
              </button>
            </div>
          </Reveal>

          {profs.length === 0 ? (
            <div className="empty-state">
              <p>{cat === 'favorites' ? t.professions.emptyFav : t.professions.emptySearch}</p>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => { setCat('all'); setProfQuery(''); }}>
                {t.professions.showAll}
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
                        <img src={p.poster} alt={p.title[lang]} width="600" height="400" loading="lazy" decoding="async" />
                        <span className="prof-cat-badge">{cats[p.cat]}</span>
                        <button type="button" className={`fav-btn ${isSaved ? 'saved' : ''}`} onClick={(e) => toggleFavorite(e, p.id)} aria-pressed={isSaved}>
                          {isSaved ? '★' : '☆'}
                        </button>
                        <div className="play-btn" aria-hidden="true">▶</div>
                      </div>
                      <div className="prof-body">
                        <h3>{p.icon} {p.title[lang]}</h3>
                        <p>{p.short[lang]}</p>
                        <button type="button" className="prof-more" onClick={(e) => { e.stopPropagation(); openModal('prof', p); }}>
                          {t.professions.moreBtn} <span aria-hidden="true">→</span>
                        </button>
                      </div>
                    </TiltCard>
                  </Reveal>
                );
              })}
            </div>
          )}
        </section>

        {/* ВІДГУКИ ПРО ЗВО */}
        <section id="reviews" className="sec container" aria-labelledby="uni-reviews-title">
          <Reveal className="sec-title">
            <span className="sec-kicker">{t.uniReviews.kicker}</span>
            <h2 id="uni-reviews-title">{t.uniReviews.title}</h2>
            <p>{t.uniReviews.subtitle}</p>
          </Reveal>

          <Reveal delay={0.08}>
            <div className="stats-strip">
              <span className="stat-chip">⭐ {t.uniReviews.avgLabel} <b>{uniReviewStats.avg} / 5</b></span>
              <span className="stat-chip">🏛️ {t.uniReviews.countLabel} <b>{uniReviewStats.total}</b></span>
              <span className="stat-chip">🛡️ {t.uniReviews.shieldLabel}</span>
            </div>

            <div className="toolbar">
              <div className="search-box">
                <span className="search-ico" aria-hidden="true">🔎</span>
                <input type="search" value={uniReviewQuery} onChange={(e) => setUniReviewQuery(e.target.value)} placeholder={t.uniReviews.searchPlaceholder} />
                {uniReviewQuery && <button type="button" className="search-clear" onClick={() => setUniReviewQuery('')}>✕</button>}
              </div>
              <select className="sort-select" value={uniReviewSort} onChange={(e) => setUniReviewSort(e.target.value)}>
                <option value="newest">{t.uniReviews.sortNewest}</option>
                <option value="highest">{t.uniReviews.sortHighest}</option>
                <option value="lowest">{t.uniReviews.sortLowest}</option>
              </select>
            </div>
          </Reveal>

          {filteredUniReviews.length === 0 ? (
            <div className="empty-state">
              <p>{t.uniReviews.empty}</p>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setUniReviewQuery('')}>{t.uniReviews.reset}</button>
            </div>
          ) : (
            <div className="grid">
              {filteredUniReviews.map((r, i) => (
                <Reveal key={r.id || i} delay={Math.min(i * 0.05, 0.25)}>
                  <article className="review-card uni-card">
                    <div className="r-top">
                     <div className="r-ico" aria-hidden="true">🏛️</div>
                      <div className="r-ut">
                        <div className="r-name">{r.uni}</div>
                        {(r.faculty || r.course) && (
                          <div className="r-fac">
                            {[r.faculty, r.course].filter(Boolean).join(' • ')}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="r-rating">
                      <span className="r-stars" aria-label={`${r.rating} / 5`}>
                        {'★'.repeat(Math.min(5, Math.max(0, Number(r.rating) || 0)))}
                        {'☆'.repeat(5 - Math.min(5, Math.max(0, Number(r.rating) || 0)))}
                      </span>
                      <b>{Number(r.rating || 0).toFixed(1)}</b>
                      {r.date && (
                        <span className="r-date">
                          • {new Date(r.date).toLocaleDateString(lang === 'en' ? 'en-US' : 'uk-UA')}
                        </span>
                      )}
                    </div>

                    <p className="r-text">«{r.text}»</p>

                    {Array.isArray(r.tags) && r.tags.length > 0 && (
                      <ul className="r-tags">
                        {r.tags.map((tag) => <li key={tag}>{tag}</li>)}
                      </ul>
                    )}

                    <div className="r-author">
                      <div className="r-ava" aria-hidden="true">
                        {(r.name || 'А').trim().charAt(0).toUpperCase()}
                      </div>
                      <div className="r-who">
                        <b>{r.name || (lang === 'en' ? 'Anonymous' : 'Анонім')}</b>
                        <span>{r.course || r.faculty || r.uni}</span>
                      </div>
                      <span className="r-role">{t.uniReviews.roleBadge}</span>
                    </div>
                  </article>
                </Reveal>
              ))}
            </div>
          )}

          <div className="center-row">
            <button type="button" className="btn btn-primary" onClick={() => openModal('uni_review')}>
              {t.uniReviews.leaveBtn}
            </button>
            <button type="button" className="btn btn-outline" onClick={() => openForm('corruption')}>
              {t.uniReviews.corruptionBtn}
            </button>
          </div>
        </section>

        {/* ВІДГУКИ ПРО ПЛАТФОРМУ */}
        <section id="platform-reviews" className="sec sec-platform" aria-labelledby="platform-reviews-title">
          <div className="container">
            <Reveal className="sec-title">
              <span className="sec-kicker platform-kicker">{t.platformReviews.kicker}</span>
              <h2 id="platform-reviews-title">{t.platformReviews.title}</h2>
              <p>{t.platformReviews.subtitle}</p>
            </Reveal>

            <Reveal delay={0.08}>
              <div className="stats-strip">
                <span className="stat-chip">⭐ {t.platformReviews.avgLabel} <b>{platformReviewStats.avg} / 5</b></span>
                <span className="stat-chip">💬 {t.platformReviews.countLabel} <b>{platformReviewStats.total}</b></span>
                <span className="stat-chip">✨ {t.platformReviews.openLabel}</span>
              </div>

              <div className="toolbar">
                <div className="search-box">
                  <span className="search-ico" aria-hidden="true">🔎</span>
                  <input
                    type="search"
                    value={platformReviewQuery}
                    onChange={(e) => setPlatformReviewQuery(e.target.value)}
                    placeholder={t.platformReviews.searchPlaceholder}
                    aria-label={t.platformReviews.searchPlaceholder}
                  />
                  {platformReviewQuery && (
                    <button type="button" className="search-clear" onClick={() => setPlatformReviewQuery('')} aria-label="Clear">✕</button>
                  )}
                </div>
                <select className="sort-select" value={platformReviewSort} onChange={(e) => setPlatformReviewSort(e.target.value)}>
                  <option value="newest">{t.uniReviews.sortNewest}</option>
                  <option value="highest">{t.uniReviews.sortHighest}</option>
                  <option value="lowest">{t.uniReviews.sortLowest}</option>
                </select>
              </div>
            </Reveal>

            {filteredPlatformReviews.length === 0 ? (
              <div className="empty-state">
                <p>{t.platformReviews.empty}</p>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setPlatformReviewQuery('')}>
                  {t.uniReviews.reset}
                </button>
              </div>
            ) : (
              <div className="grid">
                {filteredPlatformReviews.map((r, i) => (
                  <Reveal key={r.id || i} delay={Math.min(i * 0.05, 0.25)}>
                    <article className="review-card platform-card">
                      <div className="r-top">
                        <div className="r-ico platform-ico" aria-hidden="true">🚀</div>
                        <div className="r-ut">
                          <div className="r-name">{r.name || (lang === 'en' ? 'Anonymous' : 'Анонім')}</div>
                          <div className="r-fac">{r.role || (lang === 'en' ? 'Platform User' : 'Користувач платформи')}</div>
                        </div>
                      </div>

                      <div className="r-rating">
                        <span className="r-stars" aria-label={`${r.rating} / 5`}>
                          {'★'.repeat(Math.min(5, Math.max(0, Number(r.rating) || 0)))}
                          {'☆'.repeat(5 - Math.min(5, Math.max(0, Number(r.rating) || 0)))}
                        </span>
                        <b>{Number(r.rating || 0).toFixed(1)}</b>
                        {r.date && (
                          <span className="r-date">
                            • {new Date(r.date).toLocaleDateString(lang === 'en' ? 'en-US' : 'uk-UA')}
                          </span>
                        )}
                      </div>

                      <p className="r-text">«{r.text}»</p>

                      {Array.isArray(r.tags) && r.tags.length > 0 && (
                        <ul className="r-tags">
                          {r.tags.map((tag) => <li key={tag}>{tag}</li>)}
                        </ul>
                      )}

                      <div className="r-author">
                        <div className="r-ava" aria-hidden="true">
                          {(r.name || 'А').trim().charAt(0).toUpperCase()}
                        </div>
                        <div className="r-who">
                          <b>{r.name || (lang === 'en' ? 'Anonymous' : 'Анонім')}</b>
                          <span>{r.role}</span>
                        </div>
                        <span className="r-role platform-role">{t.platformReviews.roleBadge}</span>
                      </div>
                    </article>
                  </Reveal>
                ))}
              </div>
            )}

            <div className="center-row">
              <button type="button" className="btn btn-yellow" onClick={() => openModal('platform_survey')}>
                {t.platformReviews.leaveBtn}
              </button>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="sec container" aria-labelledby="faq-title">
          <Reveal className="sec-title">
            <h2 id="faq-title">{t.faq.title}</h2>
            <p>{t.faq.subtitle}</p>
          </Reveal>
          <Reveal delay={0.08}>
            <Accordion faqs={faqs} />
          </Reveal>
        </section>

        {/* CTA ТА ФОРМА ЗВОРОТНОГО ЗВ'ЯЗКУ */}
        <section id="cta" className="sec container" aria-labelledby="cta-title">
          <Reveal>
            <div className="cta-sec">
              <div className="cta-content">
                <h2 id="cta-title">{t.cta.title}</h2>
                <p>{t.cta.subtitle}</p>

                {fb.sentTicket ? (
                  <div className="fb-done" role="status">
                    <h3>✅ {t.cta.doneTitle}</h3>
                    <div className="fb-ticket-id">{fb.sentTicket.ticketId}</div>
                    <p style={{ marginBottom: '0.5rem' }}>
                      {fb.sentTicket.synced
                        ? (lang === 'en' ? 'Saved and synced with database.' : 'Звернення збережено та синхронізовано з базою.')
                        : (lang === 'en' ? 'Saved locally in your browser. You can download a copy or send via email.' : 'Збережено локально у браузері. Ви можете завантажити копію або надіслати на пошту.')}
                    </p>
                    <div className="fb-done-actions">
                      <button type="button" className="btn btn-yellow btn-sm" onClick={() => DataStore.downloadTicketReceipt(fb.sentTicket)}>
                        {t.cta.downloadTxt}
                      </button>
                      <a className="btn btn-outline btn-sm" style={{ borderColor: '#fff', color: '#fff' }} href={DataStore.buildMailtoLink(fb.sentTicket)}>
                        {t.cta.openEmail}
                      </a>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ borderColor: 'rgba(255,255,255,0.5)', color: '#fff' }}
                        onClick={() => { fbStartedAt.current = Date.now(); setFb((f) => ({ ...f, sentTicket: null })); }}
                      >
                        {t.cta.sendAnother}
                      </button>
                    </div>
                  </div>
                ) : (
                  <form className="fb-form" onSubmit={handleFeedbackSubmit} noValidate>
                    <input
                      type="text"
                      name="website"
                      tabIndex={-1}
                      autoComplete="off"
                      className="hp-field"
                      value={fb.website}
                      onChange={(e) => setFb((f) => ({ ...f, website: e.target.value }))}
                      aria-hidden="true"
                    />

                    <div className="fb-field">
                      <label className="fb-label" htmlFor="fb-type">{t.cta.topicLabel}</label>
                      <select
                        id="fb-type"
                        value={fb.type}
                        onChange={(e) => { handleFormStart('feedback_form'); setFb((f) => ({ ...f, type: e.target.value })); }}
                      >
                        <option value="feedback">{t.cta.topicFeedback}</option>
                        <option value="corruption">{t.cta.topicCorruption}</option>
                        <option value="ads">{t.cta.topicAds}</option>
                      </select>
                    </div>

                    <div className="fb-field">
                      <label className="fb-label" htmlFor="fb-text">{t.cta.msgLabel}</label>
                      <textarea
                        id="fb-text"
                        rows={4}
                        maxLength={2000}
                        value={fb.text}
                        onChange={(e) => { handleFormStart('feedback_form'); setFb((f) => ({ ...f, text: e.target.value })); }}
                        placeholder={
                          fb.type === 'corruption'
                            ? t.cta.msgPhCorruption
                            : fb.type === 'ads'
                              ? t.cta.msgPhAds
                              : t.cta.msgPhFeedback
                        }
                      />
                      <div className="fb-meta">
                        <span>💾 {t.cta.draftSaved}</span>
                        <span>{fb.text.length} / 2000</span>
                      </div>
                      {fbErrors.text && <div className="field-err">{fbErrors.text}</div>}
                    </div>

                    <div className="fb-field">
                      <label className="fb-label" htmlFor="fb-contact">{t.cta.contactLabel}</label>
                      <input
                        id="fb-contact"
                        type="text"
                        maxLength={120}
                        value={fb.contact}
                        onChange={(e) => { handleFormStart('feedback_form'); setFb((f) => ({ ...f, contact: e.target.value })); }}
                        placeholder={t.cta.contactPh}
                      />
                      {fbErrors.contact && <div className="field-err">{fbErrors.contact}</div>}
                    </div>

                    <div className="captcha-row">
                      <span className="captcha-q">
                        {t.cta.captchaLabel} {fbCaptcha.a} + {fbCaptcha.b} = ?
                      </span>
                      <input
                        type="number"
                        inputMode="numeric"
                        value={fb.captchaInput}
                        onChange={(e) => setFb((f) => ({ ...f, captchaInput: e.target.value }))}
                        placeholder={t.cta.captchaPh}
                        aria-label={t.cta.captchaPh}
                      />
                      <button
                        type="button"
                        className="captcha-refresh"
                        onClick={() => { setFbCaptcha(Security.createCaptcha()); setFb((f) => ({ ...f, captchaInput: '' })); }}
                      >
                        🔄 {t.cta.captchaRefresh}
                      </button>
                    </div>
                    {fbErrors.captcha && <div className="field-err">{fbErrors.captcha}</div>}

                    <button type="submit" className="btn btn-yellow" disabled={fbSubmitting}>
                      {fbSubmitting ? t.cta.sending : t.cta.submit}
                    </button>
                  </form>
                )}

                {submissionsHistory.length > 0 && (
                  <details className="fb-history">
                    <summary>{t.cta.historyTitle} ({submissionsHistory.length})</summary>
                    <ul>
                      {submissionsHistory.map((item) => (
                        <li key={item.ticketId}>
                          <span>
                            <b>{item.ticketId}</b> • {new Date(item.createdAt).toLocaleDateString(lang === 'en' ? 'en-US' : 'uk-UA')} — {item.text.slice(0, 60)}{item.text.length > 60 ? '…' : ''}
                          </span>
                          <button type="button" className="btn btn-yellow btn-sm" onClick={() => DataStore.downloadTicketReceipt(item)}>
                            .txt
                          </button>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </div>
          </Reveal>
        </section>
      </main>

      {/* ФУТЕР */}
      <footer className="footer">
        <div className="container">
          <div className="footer-logo">🚀 {t.brand}<span>+</span></div>
          <div className="footer-links">
            <button type="button" onClick={() => openModal('privacy')}>{t.footer.privacy}</button>
            <button type="button" onClick={() => setCookieConsent(null)}>{t.footer.cookieSettings}</button>
            <button type="button" onClick={() => openModal('subscription')}>{t.footer.adFreeLink}</button>
          </div>
          <p>© {new Date().getFullYear()} {t.footer.rights}</p>
        </div>
      </footer>

      {/* МОДАЛЬНІ ВІКНА */}
      {modal && (
        <div className="modal-overlay" role="dialog" aria-modal="true" onClick={() => setModal(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <button
              ref={modalCloseRef}
              type="button"
              className="modal-close"
              onClick={() => setModal(null)}
              aria-label="Close"
            >
              ✕
            </button>

            {/* 1. МОДАЛКА ПРОФЕСІЇ */}
            {modal[0] === 'prof' && modal[1] && (() => {
              const p = modal[1];
              const isSaved = favorites.includes(p.id);
              const linkedCourse = COURSES.find((c) => c.id === p.course);
              return (
                <>
                  <video className="m-video" controls poster={p.poster} preload="none">
                    <source src={V} type="video/mp4" />
                  </video>
                  <div className="m-body">
                    <h2>{p.icon} {p.title[lang]}</h2>
                    <p>{p.full[lang]}</p>
                    <h3>{t.professions.careerTitle}</h3>
                    <ul>
                      {p.opps[lang].map((op) => <li key={op}>{op}</li>)}
                    </ul>
                    {linkedCourse && (
                      <button type="button" className="btn btn-primary" onClick={() => openModal('course', linkedCourse)}>
                        📚 {t.professions.openSyllabus}
                      </button>
                    )}
                    <button type="button" className="btn btn-outline" onClick={(e) => toggleFavorite(e, p.id)}>
                      {isSaved ? `★ ${t.professions.savedInFav}` : `☆ ${t.professions.addToFav}`}
                    </button>
                  </div>
                </>
              );
            })()}

            {/* 2. МОДАЛКА СИЛАБУСУ КУРСУ */}
            {modal[0] === 'course' && modal[1] && (() => {
              const c = modal[1];
              return (
                <div className="m-body">
                  <div className="m-spec">{c.icon} {c.spec}</div>
                  <h2>{c.title}</h2>
                  <p>{c.desc[lang]}</p>
                  <h3>{t.professions.programTitle}</h3>
                  <div className="m-mods">
                    {c.mods.map(([title, dur, desc]) => (
                      <div key={title} className="m-mod">
                        <div className="m-mod-head">
                          <h4>{title}</h4>
                          <span>{dur}</span>
                        </div>
                        <p style={{ marginBottom: 0 }}>{desc}</p>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="btn btn-yellow"
                    onClick={() => { setModal(null); openForm('feedback'); }}
                  >
                    💬 {t.professions.askCourse}
                  </button>
                </div>
              );
            })()}

            {/* 3. МОДАЛКА ВІДГУКУ ПРО ЗВО */}
            {modal[0] === 'uni_review' && (
              <div className="m-body">
                <h2>{t.uniReviews.leaveBtn}</h2>
                {uniReviewSentTicket ? (
                  <div className="survey-done" role="status">
                    <p style={{ color: 'var(--primary-dark)', marginBottom: '0.6rem' }}>
                      ✅ {lang === 'en' ? 'Your university review has been published!' : 'Ваш відгук про ЗВО опубліковано!'} ({uniReviewSentTicket.ticketId})
                    </p>
                    <p style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
                      {uniReviewSentTicket.synced
                        ? (lang === 'en' ? 'Synced with the platform database.' : 'Синхронізовано з базою платформи.')
                        : (lang === 'en' ? 'Saved locally in your browser.' : 'Збережено локально у вашому браузері.')}
                    </p>
                    <button type="button" className="btn btn-primary" onClick={() => setModal(null)}>OK</button>
                  </div>
                ) : (
                  <>
                    <input
                      type="text"
                      className="hp-field"
                      tabIndex={-1}
                      autoComplete="off"
                      value={uniReviewHoney}
                      onChange={(e) => setUniReviewHoney(e.target.value)}
                      aria-hidden="true"
                    />

                    <div className="s-q">{lang === 'en' ? 'University name *' : 'Назва ЗВО *'}</div>
                    <input
                      className="s-input"
                      maxLength={140}
                      placeholder={lang === 'en' ? 'e.g. KPI / Karazin University' : 'Напр. ХНУ ім. Каразіна / КПІ'}
                      value={uniReviewData.uniName}
                      onChange={(e) => setUniField('uniName')(e.target.value)}
                    />
                    {uniReviewErrors.uniName && <div className="field-err-light">{uniReviewErrors.uniName}</div>}

                    <div className="s-q">{lang === 'en' ? 'Faculty / Institute (optional)' : 'Факультет / Інститут (необов\'язково)'}</div>
                    <input
                      className="s-input"
                      maxLength={140}
                      placeholder={lang === 'en' ? 'e.g. Faculty of Computer Science' : 'Напр. Факультет комп\'ютерних наук'}
                      value={uniReviewData.faculty}
                      onChange={(e) => setUniField('faculty')(e.target.value)}
                    />

                    <div className="s-q">{lang === 'en' ? 'Year of study / Status (optional)' : 'Курс / Статус (необов\'язково)'}</div>
                    <input
                      className="s-input"
                      maxLength={60}
                      placeholder={lang === 'en' ? 'e.g. 3rd year / Graduate' : 'Напр. 3 курс / Випускник'}
                      value={uniReviewData.course}
                      onChange={(e) => setUniField('course')(e.target.value)}
                    />

                    <div className="s-q">{lang === 'en' ? 'Integrity & education rating *' : 'Оцінка якості та доброчесності *'}</div>
                    {renderStars(setUniField('rating'), uniReviewData.rating, 'University rating')}
                    {uniReviewErrors.rating && <div className="field-err-light">{uniReviewErrors.rating}</div>}

                    <div className="s-q">{lang === 'en' ? 'Key highlights (up to 4)' : 'Ключові особливості (до 4 тегів)'}</div>
                    <div className="tag-picker">
                      {UNI_TAG_OPTIONS.map((tag) => (
                        <button
                          type="button"
                          key={tag}
                          className={`tag-chip ${(uniReviewData.tags || []).includes(tag) ? 'active' : ''}`}
                          onClick={() => toggleUniTag(tag)}
                        >
                          {tag}
                        </button>
                      ))}
                    </div>

                    <div className="s-q">{lang === 'en' ? 'Your name or nickname *' : 'Ваше ім\'я або псевдонім *'}</div>
                    <input
                      className="s-input"
                      maxLength={80}
                      placeholder={lang === 'en' ? 'e.g. Alex' : 'Напр. Олександр'}
                      value={uniReviewData.userName}
                      onChange={(e) => setUniField('userName')(e.target.value)}
                    />
                    {uniReviewErrors.userName && <div className="field-err-light">{uniReviewErrors.userName}</div>}

                    <div className="s-q">{lang === 'en' ? 'Your honest review *' : 'Ваш чесний відгук *'}</div>
                    <textarea
                      className="s-textarea"
                      rows={4}
                      maxLength={1500}
                      placeholder={lang === 'en' ? 'Share details about exams, teachers, and transparency…' : 'Розкажіть про навчання, сесії, викладачів та прозорість оцінювання…'}
                      value={uniReviewData.reviewText}
                      onChange={(e) => setUniField('reviewText')(e.target.value)}
                    />
                    {uniReviewErrors.reviewText && <div className="field-err-light">{uniReviewErrors.reviewText}</div>}

                    <div className="captcha-row light">
                      <span className="captcha-q">
                        {t.cta.captchaLabel} {uniReviewCaptcha.a} + {uniReviewCaptcha.b} = ?
                      </span>
                      <input
                        type="number"
                        inputMode="numeric"
                        className="s-input"
                        value={uniReviewCaptchaInput}
                        onChange={(e) => setUniReviewCaptchaInput(e.target.value)}
                        placeholder={t.cta.captchaPh}
                      />
                      <button
                        type="button"
                        className="captcha-refresh"
                        onClick={() => { setUniReviewCaptcha(Security.createCaptcha()); setUniReviewCaptchaInput(''); }}
                      >
                        🔄 {t.cta.captchaRefresh}
                      </button>
                    </div>
                    {uniReviewErrors.captcha && <div className="field-err-light">{uniReviewErrors.captcha}</div>}

                    <button type="button" className="btn btn-primary" onClick={submitUniReview} disabled={uniReviewSubmitting}>
                      {uniReviewSubmitting ? t.cta.sending : (lang === 'en' ? 'Publish Review' : 'Опублікувати відгук')}
                    </button>
                  </>
                )}
              </div>
            )}

            {/* 4. МОДАЛКА ОПИТУВАННЯ ТА ВІДГУКУ ПРО ПЛАТФОРМУ */}
            {modal[0] === 'platform_survey' && (
              <div className="m-body">
                <h2>{t.platformReviews.leaveBtn}</h2>

                {surveySentTicket ? (
                  <div className="survey-done" role="status">
                    <p style={{ color: 'var(--primary-dark)', marginBottom: '0.6rem' }}>
                      ✅ {lang === 'en' ? 'Thank you! Your platform review is published!' : 'Дякуємо! Ваш відгук про платформу опубліковано!'} ({surveySentTicket.ticketId})
                    </p>
                    <p style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
                      {surveySentTicket.synced
                        ? (lang === 'en' ? 'Saved in database.' : 'Збережено у базі даних.')
                        : (lang === 'en' ? 'Saved locally in your browser.' : 'Збережено локально у вашому браузері.')}
                    </p>
                    <button type="button" className="btn btn-primary" onClick={() => setModal(null)}>OK</button>
                  </div>
                ) : (
                  <>
                    <div className="survey-progress" aria-label={`Step ${surveyStep} of 3`}>
                      {[1, 2, 3].map((step) => (
                        <div key={step} className={`survey-progress-bar ${surveyStep >= step ? 'active' : ''}`} />
                      ))}
                    </div>

                    {surveyStep === 1 && (
                      <>
                        <RadioGroup
                          name="time"
                          question={lang === 'en' ? '1. How long have you been exploring the platform?' : '1. Скільки часу ви переглядаєте платформу?'}
                          options={lang === 'en' ? ['Less than 2 min', '2–5 min', '5–15 min', 'More than 15 min'] : ['Менше 2 хв', '2–5 хв', '5–15 хв', 'Більше 15 хв']}
                          value={surveyData.time}
                          onChange={setSurveyField('time')}
                        />
                        <RadioGroup
                          name="device"
                          question={lang === 'en' ? '2. What device are you using?' : '2. З якого пристрою ви зайшли?'}
                          options={lang === 'en' ? ['Smartphone', 'Laptop / PC', 'Tablet'] : ['Смартфон', 'Ноутбук / ПК', 'Планшет']}
                          value={surveyData.device}
                          onChange={setSurveyField('device')}
                        />
                        <div className="s-q">{lang === 'en' ? '3. Overall impression' : '3. Загальне враження від дизайну'}</div>
                        {renderStars(setSurveyField('impression'), surveyData.impression, 'Impression')}

                        <div className="s-q">{lang === 'en' ? '4. Functionality & features' : '4. Корисність функціоналу'}</div>
                        {renderStars(setSurveyField('functionality'), surveyData.functionality, 'Functionality')}

                        <div className="s-q">{lang === 'en' ? '5. Ease of navigation' : '5. Зручність навігації'}</div>
                        {renderStars(setSurveyField('convenience'), surveyData.convenience, 'Convenience')}

                        <div className="s-nav">
                          <button type="button" className="btn btn-primary" disabled={!canGoNext1} onClick={() => setSurveyStep(2)}>
                            {lang === 'en' ? 'Next →' : 'Далі →'}
                          </button>
                        </div>
                      </>
                    )}

                    {surveyStep === 2 && (
                      <>
                        <RadioGroup
                          name="readOthers"
                          question={lang === 'en' ? '6. Did you read other users’ reviews?' : '6. Чи читали ви відгуки інших користувачів?'}
                          options={lang === 'en' ? ['Yes', 'Partially', 'Not yet'] : ['Так', 'Частково', 'Ще ні']}
                          value={surveyData.readOthers}
                          onChange={setSurveyField('readOthers')}
                        />
                        <RadioGroup
                          name="useful"
                          question={lang === 'en' ? '7. Did the platform help with your career/university choice?' : '7. Чи допомогла платформа визначитися з напрямком?'}
                          options={lang === 'en' ? ['Yes, very helpful', 'Somewhat helpful', 'Still deciding'] : ['Так, дуже допомогла', 'Частково допомогла', 'Ще визначаюсь']}
                          value={surveyData.useful}
                          onChange={setSurveyField('useful')}
                        />
                        <RadioGroup
                          name="visitAgain"
                          question={lang === 'en' ? '8. Would you recommend Abiturient+ to friends?' : '8. Чи порадите «Абітурієнт+» друзям?'}
                          options={lang === 'en' ? ['Definitely yes', 'Probably yes', 'Not sure'] : ['Точно так', 'Швидше так', 'Важко сказати']}
                          value={surveyData.visitAgain}
                          onChange={setSurveyField('visitAgain')}
                        />
                        <RadioGroup
                          name="integrityViewed"
                          question={lang === 'en' ? '9. Did you check the University Integrity section?' : '9. Чи переглядали ви блок доброчесності ЗВО?'}
                          options={lang === 'en' ? ['Yes', 'No'] : ['Так', 'Ні']}
                          value={surveyData.integrityViewed}
                          onChange={setSurveyField('integrityViewed')}
                        />
                        <RadioGroup
                          name="integrityImportant"
                          question={lang === 'en' ? '10. Is corruption-free education important for you?' : '10. Наскільки для вас важлива доброчесність у ЗВО?'}
                          options={lang === 'en' ? ['Critically important', 'Important', 'Neutral'] : ['Критично важливо', 'Важливо', 'Нейтрально']}
                          value={surveyData.integrityImportant}
                          onChange={setSurveyField('integrityImportant')}
                        />

                        <div className="s-nav">
                          <button type="button" className="btn btn-outline" onClick={() => setSurveyStep(1)}>
                            {lang === 'en' ? '← Back' : '← Назад'}
                          </button>
                          <button type="button" className="btn btn-primary" disabled={!canGoNext2} onClick={() => setSurveyStep(3)}>
                            {lang === 'en' ? 'Next →' : 'Далі →'}
                          </button>
                        </div>
                      </>
                    )}

                    {surveyStep === 3 && (
                      <>
                        <input
                          type="text"
                          className="hp-field"
                          tabIndex={-1}
                          autoComplete="off"
                          value={surveyHoney}
                          onChange={(e) => setSurveyHoney(e.target.value)}
                          aria-hidden="true"
                        />

                        <RadioGroup
                          name="watchedVideo"
                          question={lang === 'en' ? 'Did you watch any profession video card?' : 'Чи переглядали ви відеовізитки професій?'}
                          options={lang === 'en' ? ['Yes', 'No'] : ['Так', 'Ні']}
                          value={surveyData.watchedVideo}
                          onChange={setSurveyField('watchedVideo')}
                        />

                        {(surveyData.watchedVideo === 'Так' || surveyData.watchedVideo === 'Yes') && (
                          <>
                            <input
                              className="s-input"
                              maxLength={80}
                              placeholder={lang === 'en' ? 'Which video did you watch?' : 'Яку саме відеовізитку ви дивились?'}
                              value={surveyData.videoName}
                              onChange={(e) => setSurveyField('videoName')(e.target.value)}
                            />
                            <div className="s-q">{lang === 'en' ? 'Rate the video' : 'Оцініть відеовізитку'}</div>
                            {renderStars(setSurveyField('videoRating'), surveyData.videoRating, 'Video rating')}
                          </>
                        )}

                        <div className="s-q">{lang === 'en' ? 'What did you like most? (up to 4)' : 'Що сподобалося найбільше? (до 4 тегів)'}</div>
                        <div className="tag-picker">
                          {PLATFORM_TAG_OPTIONS.map((tag) => (
                            <button
                              type="button"
                              key={tag}
                              className={`tag-chip ${(surveyData.tags || []).includes(tag) ? 'active' : ''}`}
                              onClick={() => togglePlatformTag(tag)}
                            >
                              {tag}
                            </button>
                          ))}
                        </div>

                        <div className="s-q">{lang === 'en' ? 'Your name *' : 'Ваше ім\'я або псевдонім *'}</div>
                        <input
                          className="s-input"
                          maxLength={80}
                          value={surveyData.userName}
                          onChange={(e) => setSurveyField('userName')(e.target.value)}
                          placeholder={lang === 'en' ? 'e.g. Anna' : 'Напр. Анна'}
                        />
                        {surveyErrors.userName && <div className="field-err-light">{surveyErrors.userName}</div>}

                        <div className="s-q">{lang === 'en' ? 'Your role' : 'Хто ви?'}</div>
                        <select
                          className="s-select"
                          value={surveyData.userRole}
                          onChange={(e) => setSurveyField('userRole')(e.target.value)}
                        >
                          <option value="Абітурієнт">{lang === 'en' ? 'Applicant' : 'Абітурієнт'}</option>
                          <option value="Студент">{lang === 'en' ? 'Student' : 'Студент'}</option>
                          <option value="Світчер">{lang === 'en' ? 'Career Switcher' : 'Світчер (зміна професії)'}</option>
                          <option value="Батьки">{lang === 'en' ? 'Parent' : 'Батьки абітурієнта'}</option>
                          <option value="Викладач">{lang === 'en' ? 'Educator' : 'Викладач / Вчитель'}</option>
                        </select>

                        <div className="s-q">{lang === 'en' ? 'Your review about «Abiturient+» *' : 'Ваш відгук про платформу *'}</div>
                        <textarea
                          className="s-textarea"
                          rows={4}
                          maxLength={1500}
                          value={surveyData.reviewText}
                          onChange={(e) => setSurveyField('reviewText')(e.target.value)}
                          placeholder={lang === 'en' ? 'Share your impressions or ideas for improvement…' : 'Поділіться враженнями про сервіс, Харіка чи ідеями покращення…'}
                        />
                        {surveyErrors.reviewText && <div className="field-err-light">{surveyErrors.reviewText}</div>}

                        <div className="captcha-row light">
                          <span className="captcha-q">
                            {t.cta.captchaLabel} {surveyCaptcha.a} + {surveyCaptcha.b} = ?
                          </span>
                          <input
                            type="number"
                            inputMode="numeric"
                            className="s-input"
                            value={surveyCaptchaInput}
                            onChange={(e) => setSurveyCaptchaInput(e.target.value)}
                            placeholder={t.cta.captchaPh}
                          />
                          <button
                            type="button"
                            className="captcha-refresh"
                            onClick={() => { setSurveyCaptcha(Security.createCaptcha()); setSurveyCaptchaInput(''); }}
                          >
                            🔄 {t.cta.captchaRefresh}
                          </button>
                        </div>
                        {surveyErrors.captcha && <div className="field-err-light">{surveyErrors.captcha}</div>}

                        <div className="s-nav">
                          <button type="button" className="btn btn-outline" onClick={() => setSurveyStep(2)}>
                            {lang === 'en' ? '← Back' : '← Назад'}
                          </button>
                          <button type="button" className="btn btn-yellow" disabled={surveySubmitting} onClick={submitPlatformSurvey}>
                            {surveySubmitting ? t.cta.sending : (lang === 'en' ? 'Publish Platform Review' : 'Опублікувати відгук')}
                          </button>
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            )}

            {/* 5. МОДАЛКА ПІДПИСКИ БЕЗ РЕКЛАМИ */}
            {modal[0] === 'subscription' && (
              <div className="m-body">
                <span className="sec-kicker platform-kicker">{t.subscription.badge}</span>
                {adFree ? (
                  <>
                    <h2>✅ {t.subscription.activeTitle}</h2>
                    <p>{t.subscription.activeDesc}</p>
                    <button type="button" className="btn btn-outline" onClick={() => toggleAdFreeSubscription(false)}>
                      {t.subscription.deactivateBtn}
                    </button>
                  </>
                ) : (
                  <>
                    <h2>👑 {t.subscription.title}</h2>
                    <p>{t.subscription.subtitle}</p>
                    <div className="sub-price">{t.subscription.price}</div>
                    <ul>
                      {t.subscription.benefits.map((b) => <li key={b}>{b}</li>)}
                    </ul>
                    <button
                      type="button"
                      className="btn btn-yellow"
                      onClick={() => { toggleAdFreeSubscription(true); setModal(null); }}
                    >
                      👑 {t.subscription.activateBtn}
                    </button>
                  </>
                )}
              </div>
            )}

            {/* 6. МОДАЛКА ПОЛІТИКИ КОНФІДЕНЦІЙНОСТІ */}
            {modal[0] === 'privacy' && (
              <div className="m-body">
                <h2>{privacy.title}</h2>
                <p style={{ fontWeight: 700, color: 'var(--primary)' }}>{privacy.updated}</p>
                {privacy.sections.map((sec) => (
                  <div key={sec.h} className="policy-sec">
                    <h4>{sec.h}</h4>
                    <p>{sec.p}</p>
                  </div>
                ))}
                <button type="button" className="btn btn-primary" onClick={() => setModal(null)}>
                  OK
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* СПЛИВАЮЧА РЕКЛАМА, COOKIE-БАНЕР, ВІДЖЕТИ ТА AI-МЕНТОР */}
      <AdPopup
        open={adPopupOpen && !adFree}
        lang={lang}
        onClose={() => setAdPopupOpen(false)}
        onBuyAdFree={() => openModal('subscription')}
        onPlaceAd={() => openForm('ads')}
      />

      <CookieBanner
        visible={!cookieConsent}
        lang={lang}
        onAcceptAll={() => handleCookieChoice('all')}
        onNecessaryOnly={() => handleCookieChoice('necessary')}
        onOpenPolicy={() => openModal('privacy')}
      />

      <QuickFeedbackWidget lang={lang} onNotify={notify} trackEvent={trackEvent} />

      <button
        type="button"
        className={`back-top ${showTop ? 'show' : ''}`}
        onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        aria-label={lang === 'en' ? 'Back to top' : 'Догори'}
      >
        ↑
      </button>

      <Assistant lang={lang} onOpen={openModal} onForm={openForm} />

      {lateReady && cookieConsent?.mode === 'all' && (
        <Suspense fallback={null}>
          <Analytics />
        </Suspense>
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