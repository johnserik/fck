// @ts-check
import { defineConfig } from 'astro/config';

// Адрес сайта на GitHub Pages: https://johnserik.github.io/fck/
// Если подключите свой домен, поменяйте site на него, а base на '/'.
export default defineConfig({
  site: 'https://johnserik.github.io',
  base: '/fck',
  trailingSlash: 'ignore',
});
