// Разбор сообщения вида «фильм Дюна (2021) 9» + отзыв на следующих строках.

export const CATEGORIES = {
  films: 'фильм',
  series: 'сериал',
  anime: 'аниме',
  books: 'книга',
  comics: 'комикс',
  articles: 'статья',
  other: 'другое',
};

const CATEGORY_WORDS = {
  films: ['фильм', 'фильмы', 'кино', 'мультфильм', 'мульт', 'film', 'movie'],
  series: ['сериал', 'сериалы', 'series', 'tv', 'show'],
  anime: ['аниме', 'anime'],
  books: ['книга', 'книги', 'книгу', 'book'],
  comics: ['комикс', 'комиксы', 'манга', 'манхва', 'comics', 'comic', 'manga'],
  articles: ['статья', 'статьи', 'статью', 'article'],
  other: ['другое', 'прочее', 'other'],
};

const WORD_TO_CATEGORY = Object.fromEntries(
  Object.entries(CATEGORY_WORDS).flatMap(([cat, words]) => words.map((w) => [w, cat])),
);

const URL_RE = /https?:\/\/\S+/i;

/**
 * Возвращает { category, title, rating, year, url, review }.
 * category может быть null, если слово категории не указано.
 */
export function parseMessage(text) {
  const [first = '', ...rest] = String(text || '').trim().split('\n');
  const review = rest.join('\n').trim() || null;
  let line = first.trim();

  let category = null;
  const firstWord = line.split(/\s+/)[0]?.toLowerCase().replace(/[:,.]$/, '');
  if (firstWord && WORD_TO_CATEGORY[firstWord]) {
    category = WORD_TO_CATEGORY[firstWord];
    line = line.slice(line.split(/\s+/)[0].length).trim();
  }

  let url = null;
  const urlMatch = line.match(URL_RE);
  if (urlMatch) {
    url = urlMatch[0];
    line = line.replace(urlMatch[0], ' ').trim();
    if (!category) category = 'articles';
  }

  let rating = null;
  const ratingMatch = line.match(/(?:^|\s)(10|\d)(?:[.,](\d))?(?:\s*\/\s*10)?\s*$/);
  if (ratingMatch) {
    rating = Number(ratingMatch[1] + (ratingMatch[2] ? '.' + ratingMatch[2] : ''));
    line = line.slice(0, ratingMatch.index).trim();
  }

  let year = null;
  const yearMatch = line.match(/\((\d{4})\)\s*$/);
  if (yearMatch) {
    year = Number(yearMatch[1]);
    line = line.slice(0, yearMatch.index).trim();
  }

  const title = line.replace(/^[-—:\s]+|[-—:\s]+$/g, '').trim();
  return { category, title, rating, year, url, review };
}

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  ә: 'a', ғ: 'g', қ: 'k', ң: 'n', ө: 'o', ұ: 'u', ү: 'u', һ: 'h', і: 'i',
};

/** «Атака титанов: Финал» → «ataka-titanov-final». */
export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[а-яёәғқңөұүһі]/g, (ch) => TRANSLIT[ch] ?? '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

/** Убирает HTML и BB-коды Shikimori из описания. */
export function cleanText(s) {
  if (!s) return null;
  let t = String(s)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\[(\w+)(?:=[^\]]*)?\]([\s\S]*?)\[\/\1\]/g, '$2')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    .replace(/&mdash;/g, '—')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return t || null;
}

export function truncate(s, n) {
  if (!s || s.length <= n) return s;
  return s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…';
}

/** Markdown-файл записи в формате сайта. */
export function buildMarkdown(entry) {
  const fields = ['title', 'category', 'rating', 'cover', 'date', 'author', 'year', 'link', 'description'];
  const lines = ['---'];
  for (const key of fields) {
    const v = entry[key];
    if (v === null || v === undefined || v === '') continue;
    if (typeof v === 'number') lines.push(`${key}: ${v}`);
    else if (key === 'date' || key === 'category') lines.push(`${key}: ${v}`);
    else lines.push(`${key}: ${JSON.stringify(String(v))}`);
  }
  lines.push('---', '');
  if (entry.review) lines.push(entry.review, '');
  return lines.join('\n');
}
