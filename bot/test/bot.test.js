import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { parseMessage, slugify, buildMarkdown, cleanText } from '../src/parse.js';
import worker, { handleUpdate } from '../src/index.js';

test('parseMessage', () => {
  assert.deepEqual(parseMessage('фильм Дюна 9'), { category: 'films', title: 'Дюна', rating: 9, year: null, url: null, review: null });
  assert.deepEqual(parseMessage('Фильм: Дюна (2021) 8,5\nКрасиво.\nОчень.'), {
    category: 'films', title: 'Дюна', rating: 8.5, year: 2021, url: null, review: 'Красиво.\nОчень.',
  });
  assert.equal(parseMessage('сериал 1883 9/10').title, '1883');
  assert.equal(parseMessage('сериал 1883 9/10').rating, 9);
  assert.equal(parseMessage('аниме Атака титанов').rating, null);
  assert.equal(parseMessage('Атака титанов 10').category, null);
  const a = parseMessage('https://example.com/a?b=1 7');
  assert.equal(a.category, 'articles');
  assert.equal(a.url, 'https://example.com/a?b=1');
  assert.equal(a.rating, 7);
  assert.equal(a.title, '');
  assert.equal(parseMessage('манга Берсерк 10').category, 'comics');
});

test('slugify', () => {
  assert.equal(slugify('Атака титанов: Финал'), 'ataka-titanov-final');
  assert.equal(slugify('Мастер и Маргарита'), 'master-i-margarita');
  assert.equal(slugify('Amélie'), 'amelie');
  assert.equal(slugify('!!!'), '');
});

test('cleanText strips bbcode and html', () => {
  assert.equal(cleanText('[character=1]Эрен[/character] и <b>титаны</b>[spoiler]x[/spoiler]'), 'Эрен и титаныx');
});

test('buildMarkdown', () => {
  const md = buildMarkdown({ title: 'Дюна: "часть" 1', category: 'films', rating: 9, date: '2026-12-18', year: 2021, author: null, review: 'Отзыв' });
  assert.equal(md, '---\ntitle: "Дюна: \\"часть\\" 1"\ncategory: films\nrating: 9\ndate: 2026-12-18\nyear: 2021\n---\n\nОтзыв\n');
});

// ---------- сквозной сценарий с подменённым fetch ----------

const env = {
  TELEGRAM_TOKEN: 'T', WEBHOOK_SECRET: 'S', OWNER_ID: '42', TMDB_TOKEN: 'k', GITHUB_TOKEN: 'g',
  GITHUB_REPO: 'johnserik/fck', GITHUB_BRANCH: 'main', SITE_URL: 'https://johnserik.github.io/fck', TIMEZONE: 'Asia/Almaty',
  SHIKIMORI_URL: 'https://shikimori.io',
};
let calls;
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method: init.method || 'GET', body });
    if (url.startsWith('https://api.telegram.org/')) return json({ ok: true, result: {} });
    if (url.includes('/search/movie')) return json({ results: [{ id: 438631, title: 'Дюна', original_title: 'Dune', release_date: '2021-09-15' }, { id: 841, title: 'Дюна', original_title: 'Dune', release_date: '1984-12-14' }] });
    if (url.includes('/movie/438631')) return json({ title: 'Дюна', original_title: 'Dune', release_date: '2021-09-15', overview: 'Пол Атрейдес…', poster_path: '/p.jpg', credits: { crew: [{ job: 'Director', name: 'Дени Вильнёв' }] } });
    if (url.startsWith('https://image.tmdb.org/')) return new Response(new Uint8Array(5000), { headers: { 'content-type': 'image/jpeg' } });
    if (url.includes('/api/animes?')) return json([{ id: 16498, name: 'Shingeki no Kyojin', russian: 'Атака титанов', aired_on: '2013-04-07' }]);
    if (url.includes('/api/animes/16498')) return json({ id: 16498, name: 'Shingeki no Kyojin', russian: 'Атака титанов', aired_on: '2013-04-07', url: '/animes/16498', description: '[character=1]Эрен[/character] клянётся…', image: { original: '/system/animes/original/16498.jpg' }, studios: [{ name: 'Wit Studio' }] });
    if (url.startsWith('https://shikimori.io/system/')) return new Response(new Uint8Array(4000), { headers: { 'content-type': 'image/jpeg' } });
    if (url.includes('/contents/src/content/entries')) return json([{ name: 'dyuna.md' }, { name: 'matrix.md' }]);
    if (url.includes('/contents/public/covers')) return json([{ name: '.gitkeep' }]);
    if (url.endsWith('/git/blobs')) return json({ sha: 'blob' + calls.length });
    if (url.includes('/git/ref/heads/main')) return json({ object: { sha: 'head' } });
    if (url.endsWith('/git/commits/head')) return json({ tree: { sha: 'tree0' } });
    if (url.endsWith('/git/trees')) return json({ sha: 'tree1' });
    if (url.endsWith('/git/commits')) return json({ sha: 'c1' });
    if (url.endsWith('/git/refs/heads/main')) return json({});
    return json({ message: 'unexpected ' + url }, 500);
  };
});

const tgCalls = (method) => calls.filter((c) => c.url.endsWith('/' + method)).map((c) => c.body);
const msg = (text, from = 42) => ({ message: { message_id: 10, chat: { id: 42 }, from: { id: from }, text } });

test('ignores strangers', async () => {
  await handleUpdate(env, msg('фильм Дюна 9', 7));
  assert.equal(calls.length, 0);
});

test('tells the id when OWNER_ID is missing', async () => {
  await handleUpdate({ ...env, OWNER_ID: '' }, msg('/start', 7));
  assert.match(tgCalls('sendMessage')[0].text, /<code>7<\/code>/);
});

test('rejects webhook without secret', async () => {
  const res = await worker.fetch(new Request('https://bot.example/telegram', { method: 'POST', body: '{}' }), env, { waitUntil() {} });
  assert.equal(res.status, 403);
});

test('film: card, then save commits entry and cover', async () => {
  await handleUpdate(env, msg('фильм Дюна (2021) 9\nСмотрел в IMAX.'));
  const photo = tgCalls('sendPhoto')[0];
  assert.equal(photo.photo, 'https://image.tmdb.org/t/p/w500/p.jpg');
  assert.match(photo.caption, /<b>Дюна<\/b>/);
  assert.match(photo.caption, /Дени Вильнёв/);
  assert.match(photo.caption, /оценка 9\/10 · с отзывом/);
  assert.equal(photo.reply_parameters.message_id, 10);
  const saveBtn = photo.reply_markup.inline_keyboard[0][0];
  assert.equal(saveBtn.callback_data, 's|films|mv|438631');

  calls = [];
  await handleUpdate(env, {
    callback_query: {
      id: 'q', from: { id: 42 }, data: saveBtn.callback_data,
      message: { message_id: 11, chat: { id: 42 }, reply_markup: photo.reply_markup, reply_to_message: { message_id: 10, text: 'фильм Дюна (2021) 9\nСмотрел в IMAX.' } },
    },
  });
  const blobs = calls.filter((c) => c.url.endsWith('/git/blobs')).map((c) => c.body);
  assert.equal(blobs.length, 2);
  assert.equal(blobs[0].encoding, 'base64');
  const md = blobs[1].content;
  assert.match(md, /^---\ntitle: "Дюна"\ncategory: films\nrating: 9\ncover: "\/covers\/dyuna-2021.jpg"\ndate: \d{4}-\d\d-\d\d\nauthor: "Дени Вильнёв"\nyear: 2021\ndescription: "Пол Атрейдес…"\n---\n\nСмотрел в IMAX.\n$/);
  const tree = calls.find((c) => c.url.endsWith('/git/trees')).body;
  assert.deepEqual(tree.tree.map((t) => t.path), ['public/covers/dyuna-2021.jpg', 'src/content/entries/dyuna-2021.md']);
  assert.equal(calls.find((c) => c.url.endsWith('/git/refs/heads/main')).method, 'PATCH');
  assert.match(tgCalls('sendMessage').at(-1).text, /https:\/\/johnserik\.github\.io\/fck\/entry\/dyuna-2021\//);
});

test('no category: asks, then anime lookup via Shikimori', async () => {
  await handleUpdate(env, msg('Атака титанов 9'));
  const ask = tgCalls('sendMessage')[0];
  const animeBtn = ask.reply_markup.inline_keyboard.flat().find((b) => b.text === 'аниме');
  calls = [];
  await handleUpdate(env, {
    callback_query: { id: 'q', from: { id: 42 }, data: animeBtn.callback_data, message: { message_id: 11, chat: { id: 42 }, reply_to_message: { message_id: 10, text: 'Атака титанов 9' } } },
  });
  const photo = tgCalls('sendPhoto')[0];
  assert.equal(photo.photo, 'https://shikimori.io/system/animes/original/16498.jpg');
  assert.match(photo.caption, /Эрен клянётся/);
  assert.equal(photo.reply_markup.inline_keyboard[0][0].callback_data, 's|anime|an|16498');
});

test('"не то" lists alternatives', async () => {
  await handleUpdate(env, {
    callback_query: { id: 'q', from: { id: 42 }, data: 'a|films', message: { message_id: 11, chat: { id: 42 }, reply_to_message: { message_id: 10, text: 'фильм Дюна 9' } } },
  });
  const list = tgCalls('sendMessage')[0];
  const opts = list.reply_markup.inline_keyboard.map((r) => r[0].callback_data);
  assert.deepEqual(opts.slice(0, 2), ['p|films|mv|438631', 'p|films|mv|841']);
  for (const row of list.reply_markup.inline_keyboard) for (const b of row) assert.ok(Buffer.byteLength(b.callback_data) <= 64);
});
