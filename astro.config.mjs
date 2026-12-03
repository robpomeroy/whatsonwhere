import { defineConfig, passthroughImageService } from 'astro/config';

const siteUrl = process.env.SITE_URL?.trim() || 'https://whatsonwhere.pomeroy.me';
const siteBase = process.env.SITE_BASE?.trim() || '/';

export default defineConfig({
  output: 'static',
  site: siteUrl,
  base: siteBase,
  image: {
    service: passthroughImageService(),
  },
});
