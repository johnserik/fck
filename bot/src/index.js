// Телеграм-бот: «фильм Дюна 9» → карточка с обложкой → кнопка «Сохранить» → запись на сайте.
//
// Бот не хранит состояние. Каждая его карточка отправляется ответом на ваше сообщение,
// поэтому при нажатии кнопки он заново читает исходный текст (название, оценку, отзыв),
// а в данных кнопки лежат только категория, источник и id.

import { parseMessage, slugify, escapeHtml, truncate, buildMarkdown, CATEGORIES } from './parse.js';
import { searchCategory, search, details, pageDetails, SOURCES_BY_CATEGORY, SOURCE_NAMES } from './sources.js';
import { listNames, uniqueName, commitFiles, toBase64 } from './github.js';

const HELP = `Пришлите название и оценку, например:

<code>фильм Дюна 9</code>
<code>сериал Тьма 8.5</code>
<code>аниме Атака титанов 9</code>
<code>книга Мастер и Маргарита 10</code>
<code>манга Берсерк 9</code>
<code>статья https://example.com/post 7</code>
<code>другое Поход в горы 10</code>

Год можно уточнить в скобках: <code>фильм Дюна (2021) 9</code>.
Со второй строки можно написать отзыв, он попадёт на страницу записи.
Если не указать категорию, я спрошу её кнопками.`;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/telegram' && request.method === 'POST') {
      if (!env.WEBHOOK_SECRET || request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.WEBHOOK_SECRET) {
        return new Response('forbidden', { status: 403 });
      }
      const update = await request.json();
      // Отвечаем Telegram сразу, а работу доделываем в фоне, чтобы он не слал повторы.
      ctx.waitUntil(handleUpdate(env, update).catch((e) => console.error('update failed', e)));
      return new Response('ok');
    }

    if (url.pathname === '/setup') {
      if (!env.WEBHOOK_SECRET || url.searchParams.get('secret') !== env.WEBHOOK_SECRET) {
        return new Response('Добавьте ?secret=<ваш WEBHOOK_SECRET> к адресу.', { status: 403 });
      }
      const res = await tg(env, 'setWebhook', {
        url: `${url.origin}/telegram`,
        secret_token: env.WEBHOOK_SECRET,
        allowed_updates: ['message', 'callback_query'],
        drop_pending_updates: true,
      });
      await tg(env, 'setMyCommands', { commands: [{ command: 'help', description: 'Как добавить запись' }] }).catch(() => {});
      return new Response(
        res.ok ? 'Готово! Вебхук установлен, напишите боту /start.' : `Не получилось: ${JSON.stringify(res)}`,
        { headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
      );
    }

    return new Response('fck bot работает', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  },
};

// ---------- Telegram API ----------

export async function tg(env, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ ok: false }));
  if (!data.ok) console.warn(method, data.description);
  return data;
}

const send = (env, chatId, text, extra = {}) =>
  tg(env, 'sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...extra });

const replyTo = (messageId) => ({ reply_parameters: { message_id: messageId, allow_sending_without_reply: false } });

const kb = (rows) => ({ reply_markup: { inline_keyboard: rows } });

// ---------- Обработка ----------

function isOwner(env, user) {
  return env.OWNER_ID && String(user?.id) === String(env.OWNER_ID).trim();
}

export async function handleUpdate(env, update) {
  if (update.message) return handleMessage(env, update.message);
  if (update.callback_query) return handleCallback(env, update.callback_query);
}

async function handleMessage(env, msg) {
  const chatId = msg.chat.id;
  if (!env.OWNER_ID) {
    return send(env, chatId, `Ваш Telegram id: <code>${msg.from.id}</code>\nДобавьте его в Cloudflare как секрет OWNER_ID, и бот начнёт работать.`);
  }
  if (!isOwner(env, msg.from)) return; // чужим не отвечаем
  const text = msg.text?.trim();
  if (!text) return send(env, chatId, 'Я понимаю только текст. ' + HELP);
  if (/^\/(start|help)\b/.test(text)) return send(env, chatId, HELP);
  if (/^\/id\b/.test(text)) return send(env, chatId, `Ваш id: <code>${msg.from.id}</code>`);

  const parsed = parseMessage(text);
  if (!parsed.title && !parsed.url) return send(env, chatId, 'Не вижу названия. ' + HELP);

  if (!parsed.category) {
    const cats = Object.entries(CATEGORIES).map(([slug, name]) => ({ text: name, callback_data: `c|${slug}` }));
    return send(env, chatId, `Что такое «${escapeHtml(parsed.title)}»?`, {
      ...replyTo(msg.message_id),
      ...kb([cats.slice(0, 4), cats.slice(4)]),
    });
  }
  return lookup(env, chatId, msg.message_id, parsed);
}

/** Ищет и показывает лучшую карточку. */
async function lookup(env, chatId, origId, parsed) {
  const cat = parsed.category;
  if (cat === 'articles' && parsed.url) {
    let info;
    try {
      info = await pageDetails(parsed.url);
    } catch (e) {
      info = { src: 'url', id: '', title: null, link: parsed.url };
    }
    if (parsed.title) info.title = parsed.title;
    if (!info.title) info.title = new URL(parsed.url).hostname;
    return showCard(env, chatId, origId, parsed, info);
  }
  if (!SOURCES_BY_CATEGORY[cat]?.length) {
    return showCard(env, chatId, origId, parsed, { src: 'none', id: '', title: parsed.title });
  }

  const { results, errors } = await searchCategory(env, cat, parsed.title, parsed.year);
  if (!results.length) {
    const why = errors.length ? `\n\nОшибки: ${escapeHtml(errors.join('; '))}` : '';
    return send(env, chatId, `Ничего не нашёл по «${escapeHtml(parsed.title)}». Можно сохранить без обложки и описания.${why}`, {
      ...replyTo(origId),
      ...kb([[{ text: '✅ Сохранить как есть', callback_data: `s|${cat}|none|` }, { text: '✖️ Отмена', callback_data: 'x' }]]),
    });
  }
  let info;
  try {
    info = await details(env, results[0].src, results[0].id);
  } catch (e) {
    info = results[0];
  }
  return showCard(env, chatId, origId, parsed, info);
}

function caption(parsed, info) {
  const head = [`<b>${escapeHtml(info.title)}</b>`];
  const sub = [info.original && info.original !== info.title ? escapeHtml(info.original) : null, info.year].filter(Boolean);
  if (sub.length) head.push(`<i>${sub.join(', ')}</i>`);
  if (info.author) head.push(escapeHtml(info.author));
  const rating = parsed.rating != null ? `оценка ${parsed.rating}/10` : 'без оценки';
  head.push(`${CATEGORIES[parsed.category]} · ${rating}${parsed.review ? ' · с отзывом' : ''}`);
  let text = head.join('\n');
  const source = info.src && SOURCE_NAMES[info.src] ? `\n\n<i>Источник: ${SOURCE_NAMES[info.src]}</i>` : '';
  if (info.description) {
    const room = 1000 - text.length - source.length - 2;
    if (room > 80) text += '\n\n' + escapeHtml(truncate(info.description, room));
  }
  return text + source;
}

async function showCard(env, chatId, origId, parsed, info) {
  const cat = parsed.category;
  const rows = [[{ text: '✅ Сохранить', callback_data: `s|${cat}|${info.src}|${info.id}` }]];
  if (SOURCES_BY_CATEGORY[cat]?.length) {
    rows[0].push({ text: '🔄 Не то', callback_data: `a|${cat}` });
    rows.push([{ text: 'Сохранить без поиска', callback_data: `s|${cat}|none|` }, { text: '✖️ Отмена', callback_data: 'x' }]);
  } else {
    rows[0].push({ text: '✖️ Отмена', callback_data: 'x' });
  }
  const text = caption(parsed, info);
  if (info.cover) {
    const res = await tg(env, 'sendPhoto', {
      chat_id: chatId, photo: info.cover, caption: text, parse_mode: 'HTML', ...replyTo(origId), ...kb(rows),
    });
    if (res.ok) return res;
  }
  return send(env, chatId, text, { ...replyTo(origId), ...kb(rows) });
}

async function handleCallback(env, cq) {
  const msg = cq.message;
  if (!isOwner(env, cq.from) || !msg) return tg(env, 'answerCallbackQuery', { callback_query_id: cq.id });
  const chatId = msg.chat.id;
  const [action, cat, src, ...idParts] = String(cq.data || '').split('|');
  const id = idParts.join('|');

  if (action === 'x') {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Отменено' });
    return tg(env, 'deleteMessage', { chat_id: chatId, message_id: msg.message_id });
  }

  const orig = msg.reply_to_message;
  if (!orig?.text) {
    return tg(env, 'answerCallbackQuery', {
      callback_query_id: cq.id, text: 'Не вижу исходное сообщение. Пришлите название ещё раз.', show_alert: true,
    });
  }
  const parsed = parseMessage(orig.text);
  parsed.category = cat;

  if (action === 'c' || action === 'p') {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Ищу…' });
    await tg(env, 'deleteMessage', { chat_id: chatId, message_id: msg.message_id });
    if (action === 'c') return lookup(env, chatId, orig.message_id, parsed);
    const info = await details(env, src, id).catch((e) => ({ src, id, title: parsed.title, description: `Ошибка: ${e.message}` }));
    return showCard(env, chatId, orig.message_id, parsed, info);
  }

  if (action === 'a') {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Ищу варианты…' });
    const all = [];
    for (const s of SOURCES_BY_CATEGORY[cat] || []) {
      const found = await search(env, s, parsed.title, parsed.year).catch(() => []);
      all.push(...found);
    }
    await tg(env, 'deleteMessage', { chat_id: chatId, message_id: msg.message_id });
    const rows = all.slice(0, 8).map((r) => {
      const label = [r.title, r.year && `(${r.year})`, r.author && `· ${r.author}`, `· ${SOURCE_NAMES[r.src]}`].filter(Boolean).join(' ');
      return [{ text: truncate(label, 60), callback_data: `p|${cat}|${r.src}|${r.id}` }];
    });
    rows.push([{ text: 'Сохранить без поиска', callback_data: `s|${cat}|none|` }, { text: '✖️ Отмена', callback_data: 'x' }]);
    const text = all.length
      ? 'Выберите подходящий вариант. Если его нет, уточните название или год в скобках и пришлите заново.'
      : 'Других вариантов не нашёл.';
    return send(env, chatId, text, { ...replyTo(orig.message_id), ...kb(rows) });
  }

  if (action === 's') {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Сохраняю…' });
    await tg(env, 'editMessageReplyMarkup', { chat_id: chatId, message_id: msg.message_id, reply_markup: { inline_keyboard: [] } });
    try {
      const { title, pageUrl } = await save(env, parsed, src, id);
      return send(env, chatId, `✅ «${escapeHtml(title)}» сохранено. Через пару минут появится на сайте:\n${escapeHtml(pageUrl)}`, replyTo(orig.message_id));
    } catch (e) {
      console.error(e);
      await tg(env, 'editMessageReplyMarkup', { chat_id: chatId, message_id: msg.message_id, reply_markup: msg.reply_markup });
      return send(env, chatId, `Не получилось сохранить: ${escapeHtml(e.message)}\nМожно нажать «Сохранить» ещё раз.`);
    }
  }

  return tg(env, 'answerCallbackQuery', { callback_query_id: cq.id });
}

// ---------- Сохранение ----------

function today(env) {
  // en-CA даёт формат ГГГГ-ММ-ДД.
  return new Intl.DateTimeFormat('en-CA', { timeZone: env.TIMEZONE || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

const EXT = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };

async function downloadCover(url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'fck-catalog-bot' } });
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const ext = EXT[type];
    if (!ext) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length < 1000 || bytes.length > 5_000_000) return null;
    return { ext, base64: toBase64(bytes) };
  } catch {
    return null;
  }
}

export async function save(env, parsed, src, id) {
  let info;
  if (src === 'none' || !src) info = { title: parsed.title };
  else if (src === 'url') {
    info = await pageDetails(parsed.url).catch(() => ({ link: parsed.url }));
    info.title = parsed.title || info.title || new URL(parsed.url).hostname;
  } else info = await details(env, src, id);

  const title = info.title || parsed.title;
  const base = slugify(title) || slugify(info.original) || slugify(parsed.title) || `entry-${Date.now()}`;
  const entryNames = await listNames(env, 'src/content/entries');
  const slug = uniqueName(base, entryNames, info.year);

  const files = [];
  let coverPath = null;
  const cover = info.cover ? await downloadCover(info.cover) : null;
  if (cover) {
    const coverNames = await listNames(env, 'public/covers');
    const coverName = uniqueName(slug, coverNames);
    files.push({ path: `public/covers/${coverName}.${cover.ext}`, base64: cover.base64 });
    coverPath = `/covers/${coverName}.${cover.ext}`;
  }

  const markdown = buildMarkdown({
    title,
    category: parsed.category,
    rating: parsed.rating,
    cover: coverPath,
    date: today(env),
    author: info.author,
    year: info.year ?? parsed.year,
    link: parsed.category === 'articles' ? info.link || parsed.url : null,
    description: info.description,
    review: parsed.review,
  });
  files.push({ path: `src/content/entries/${slug}.md`, text: markdown });

  await commitFiles(env, files, `Добавлено через бота: ${title}`);
  const site = (env.SITE_URL || '').replace(/\/$/, '');
  return { title, slug, pageUrl: `${site}/entry/${slug}/` };
}
