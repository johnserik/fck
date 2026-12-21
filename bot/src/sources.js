// Поиск обложки, года, автора и описания в открытых базах.
// Каждый вариант: { src, id, title, original, year, author, description, cover, link }.

import { cleanText } from './parse.js';

const UA = 'fck-catalog-bot (+https://github.com/johnserik/fck)';

async function getJson(url, init = {}) {
  const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, Accept: 'application/json', ...init.headers } });
  if (!res.ok) throw new Error(`${new URL(url).host} ответил ${res.status}`);
  return res.json();
}

const yearOf = (d) => (d && /^\d{4}/.test(d) ? Number(d.slice(0, 4)) : null);

/** Какие источники искать для категории, по порядку. */
export const SOURCES_BY_CATEGORY = {
  films: ['mv'],
  series: ['tv'],
  anime: ['an', 'tv'],
  books: ['gb', 'ol'],
  comics: ['mg', 'gb'],
  articles: [],
  other: [],
};

export const SOURCE_NAMES = {
  mv: 'TMDB',
  tv: 'TMDB',
  an: 'Shikimori',
  mg: 'Shikimori',
  gb: 'Google Books',
  ol: 'Open Library',
  url: 'страница',
};

// ---------- TMDB ----------

function tmdbFetch(env, path, params = {}) {
  const key = env.TMDB_TOKEN;
  if (!key) throw new Error('Не задан TMDB_TOKEN');
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
  const headers = {};
  // Подходит и «API Read Access Token» (длинный, начинается с eyJ), и короткий «API Key».
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  else url.searchParams.set('api_key', key);
  return getJson(url, { headers });
}

const tmdbImg = (p) => (p ? `https://image.tmdb.org/t/p/w500${p}` : null);

async function tmdbSearch(env, kind, query, year) {
  const params = { query, language: 'ru-RU', include_adult: 'false' };
  if (year) params[kind === 'movie' ? 'year' : 'first_air_date_year'] = year;
  let data = await tmdbFetch(env, `/search/${kind}`, params);
  if (!data.results?.length && year) data = await tmdbFetch(env, `/search/${kind}`, { query, language: 'ru-RU' });
  return (data.results || []).slice(0, 6).map((r) => ({
    src: kind === 'movie' ? 'mv' : 'tv',
    id: String(r.id),
    title: r.title || r.name,
    original: r.original_title || r.original_name,
    year: yearOf(r.release_date || r.first_air_date),
  }));
}

async function tmdbDetails(env, kind, id) {
  const d = await tmdbFetch(env, `/${kind}/${id}`, { language: 'ru-RU', append_to_response: 'credits' });
  let description = d.overview;
  if (!description) {
    const en = await tmdbFetch(env, `/${kind}/${id}`, { language: 'en-US' }).catch(() => null);
    description = en?.overview;
  }
  const people =
    kind === 'movie'
      ? (d.credits?.crew || []).filter((c) => c.job === 'Director').map((c) => c.name)
      : (d.created_by || []).map((c) => c.name);
  return {
    src: kind === 'movie' ? 'mv' : 'tv',
    id: String(id),
    title: d.title || d.name,
    original: d.original_title || d.original_name,
    year: yearOf(d.release_date || d.first_air_date),
    author: people.slice(0, 2).join(', ') || null,
    description: cleanText(description),
    cover: tmdbImg(d.poster_path),
    link: `https://www.themoviedb.org/${kind}/${id}`,
  };
}

// ---------- Shikimori ----------

const shikiBase = (env) => (env.SHIKIMORI_URL || 'https://shikimori.io').replace(/\/$/, '');

async function shikiSearch(env, kind, query, year) {
  const url = new URL(`${shikiBase(env)}/api/${kind}`);
  url.searchParams.set('search', query);
  url.searchParams.set('limit', '8');
  const list = await getJson(url);
  let items = list.map((r) => ({
    src: kind === 'animes' ? 'an' : 'mg',
    id: String(r.id),
    title: r.russian || r.name,
    original: r.name,
    year: yearOf(r.aired_on),
  }));
  if (year) items.sort((a, b) => (b.year === year) - (a.year === year));
  return items.slice(0, 6);
}

async function shikiDetails(env, kind, id) {
  const base = shikiBase(env);
  const d = await getJson(`${base}/api/${kind}/${id}`);
  const img = d.image?.original;
  const people = kind === 'animes' ? (d.studios || []).map((s) => s.name) : (d.publishers || []).map((s) => s.name);
  return {
    src: kind === 'animes' ? 'an' : 'mg',
    id: String(id),
    title: d.russian || d.name,
    original: d.name,
    year: yearOf(d.aired_on),
    author: people.slice(0, 2).join(', ') || null,
    description: cleanText(d.description),
    cover: img && !img.includes('missing') ? new URL(img, base).href : null,
    link: `${base}${d.url || `/${kind}/${id}`}`,
  };
}

// ---------- Google Books ----------

function gbUrl(env, path, params = {}) {
  const url = new URL(`https://www.googleapis.com/books/v1${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (env.GOOGLE_BOOKS_KEY) url.searchParams.set('key', env.GOOGLE_BOOKS_KEY);
  return url;
}

function gbCover(links) {
  const u = links?.extraLarge || links?.large || links?.medium || links?.small || links?.thumbnail;
  return u ? u.replace(/^http:/, 'https:').replace('&edge=curl', '') : null;
}

async function gbSearch(env, query) {
  const data = await getJson(gbUrl(env, '/volumes', { q: query, maxResults: '8', printType: 'books' }));
  return (data.items || []).slice(0, 6).map((r) => ({
    src: 'gb',
    id: r.id,
    title: r.volumeInfo?.title,
    original: null,
    year: yearOf(r.volumeInfo?.publishedDate),
    author: (r.volumeInfo?.authors || []).join(', ') || null,
  }));
}

async function gbDetails(env, id) {
  const d = await getJson(gbUrl(env, `/volumes/${encodeURIComponent(id)}`));
  const v = d.volumeInfo || {};
  return {
    src: 'gb',
    id,
    title: [v.title, v.subtitle].filter(Boolean).join('. '),
    original: null,
    year: yearOf(v.publishedDate),
    author: (v.authors || []).slice(0, 3).join(', ') || null,
    description: cleanText(v.description),
    cover: gbCover(v.imageLinks),
    link: v.infoLink?.replace(/^http:/, 'https:') || null,
  };
}

// ---------- Open Library ----------

async function olSearch(env, query) {
  const url = new URL('https://openlibrary.org/search.json');
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '6');
  url.searchParams.set('fields', 'key,title,author_name,first_publish_year');
  const data = await getJson(url);
  return (data.docs || []).map((r) => ({
    src: 'ol',
    id: r.key.replace('/works/', ''),
    title: r.title,
    original: null,
    year: r.first_publish_year || null,
    author: (r.author_name || []).slice(0, 2).join(', ') || null,
  }));
}

async function olDetails(env, id) {
  const d = await getJson(`https://openlibrary.org/works/${encodeURIComponent(id)}.json`);
  const authors = [];
  for (const a of (d.authors || []).slice(0, 2)) {
    const info = await getJson(`https://openlibrary.org${a.author.key}.json`).catch(() => null);
    if (info?.name) authors.push(info.name);
  }
  const desc = typeof d.description === 'string' ? d.description : d.description?.value;
  return {
    src: 'ol',
    id,
    title: d.title,
    original: null,
    year: yearOf(d.first_publish_date),
    author: authors.join(', ') || null,
    description: cleanText(desc),
    cover: d.covers?.[0] > 0 ? `https://covers.openlibrary.org/b/id/${d.covers[0]}-L.jpg` : null,
    link: `https://openlibrary.org/works/${id}`,
  };
}

// ---------- Статья по ссылке ----------

function meta(html, ...names) {
  for (const name of names) {
    const re = new RegExp(
      `<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`,
      'i',
    );
    const m = html.match(re);
    if (m) return cleanText(m[1] ?? m[2]);
  }
  return null;
}

export async function pageDetails(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow' });
  if (!res.ok) throw new Error(`Страница ответила ${res.status}`);
  const html = (await res.text()).slice(0, 300_000);
  const title = meta(html, 'og:title', 'twitter:title') || cleanText(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]);
  const image = meta(html, 'og:image', 'twitter:image');
  return {
    src: 'url',
    id: '',
    title,
    original: null,
    year: yearOf(meta(html, 'article:published_time', 'datePublished')),
    author: meta(html, 'author', 'article:author'),
    description: meta(html, 'og:description', 'description', 'twitter:description'),
    cover: image ? new URL(image, url).href : null,
    link: url,
  };
}

// ---------- Общий интерфейс ----------

export async function search(env, src, query, year) {
  switch (src) {
    case 'mv': return tmdbSearch(env, 'movie', query, year);
    case 'tv': return tmdbSearch(env, 'tv', query, year);
    case 'an': return shikiSearch(env, 'animes', query, year);
    case 'mg': return shikiSearch(env, 'mangas', query, year);
    case 'gb': return gbSearch(env, query);
    case 'ol': return olSearch(env, query);
    default: return [];
  }
}

export async function details(env, src, id) {
  switch (src) {
    case 'mv': return tmdbDetails(env, 'movie', id);
    case 'tv': return tmdbDetails(env, 'tv', id);
    case 'an': return shikiDetails(env, 'animes', id);
    case 'mg': return shikiDetails(env, 'mangas', id);
    case 'gb': return gbDetails(env, id);
    case 'ol': return olDetails(env, id);
    default: throw new Error(`Неизвестный источник ${src}`);
  }
}

/** Ищет по всем источникам категории, пока не найдёт хоть что-то. */
export async function searchCategory(env, category, query, year) {
  const errors = [];
  for (const src of SOURCES_BY_CATEGORY[category] || []) {
    try {
      const found = await search(env, src, query, year);
      if (found.length) return { results: found, errors };
    } catch (e) {
      errors.push(`${SOURCE_NAMES[src]}: ${e.message}`);
    }
  }
  return { results: [], errors };
}
