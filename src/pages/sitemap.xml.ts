import { tools, href } from '../lib/tools';
import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ site }) => {
  const urls = (['de', 'en'] as const).flatMap((lang) =>
    [undefined, ...tools].map((t) => new URL(href(lang, t), site).href),
  );
  return new Response(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      urls.map((url) => '<url><loc>' + url + '</loc></url>').join('\n') +
      '\n</urlset>',
    { headers: { 'Content-Type': 'application/xml' } },
  );
};
