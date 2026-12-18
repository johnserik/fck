import { getCollection, type CollectionEntry } from 'astro:content';
import { url } from './url';

export type Entry = CollectionEntry<'entries'>;

export async function getEntries(category?: string) {
  const all = await getCollection('entries', (e) => !category || e.data.category === category);
  return all.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

export function entryUrl(e: Entry) {
  return url(`/entry/${e.id}/`);
}

export function coverUrl(e: Entry) {
  return e.data.cover ? url(e.data.cover) : undefined;
}

/** Стабильный цвет для записи без обложки. */
export function hueFor(text: string) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.codePointAt(0)!) % 360;
  return h;
}

export function formatDate(d: Date) {
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}
