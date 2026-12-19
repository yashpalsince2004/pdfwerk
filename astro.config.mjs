import { defineConfig } from 'astro/config';
export default defineConfig({
  site: 'https://pdfwerk.de',
  output: 'static',
  trailingSlash: 'always',
  build: { inlineStylesheets: 'always' },
  devToolbar: { enabled: false },
});
