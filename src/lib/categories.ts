export const categories = [
  { slug: 'films', name: 'фильмы' },
  { slug: 'series', name: 'сериалы' },
  { slug: 'anime', name: 'аниме' },
  { slug: 'books', name: 'книги' },
  { slug: 'comics', name: 'комиксы' },
  { slug: 'articles', name: 'статьи' },
  { slug: 'other', name: 'другое' },
] as const;

export type CategorySlug = (typeof categories)[number]['slug'];
export const categorySlugs = categories.map((c) => c.slug) as [CategorySlug, ...CategorySlug[]];

export function categoryName(slug: string) {
  return categories.find((c) => c.slug === slug)?.name ?? slug;
}
