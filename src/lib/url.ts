const base = import.meta.env.BASE_URL.replace(/\/$/, '');

/** Ссылка внутри сайта с учётом base ('/fck'). */
export function url(path = '/') {
  if (/^https?:\/\//.test(path)) return path;
  return base + (path.startsWith('/') ? path : '/' + path);
}
