import { defineConfig, envField, passthroughImageService } from 'astro/config';
import { loadEnv } from 'vite';

const mode = process.env.NODE_ENV ?? 'production';
const env = loadEnv(mode, process.cwd(), '');

const siteUrl =
  process.env.SITE_URL?.trim() || env.SITE_URL?.trim() || 'https://whatsonwhere.pomeroy.me';
const siteBase = process.env.SITE_BASE?.trim() || env.SITE_BASE?.trim() || '/';
const outDir = process.env.ASTRO_OUT_DIR?.trim() || './dist';
const publicDir = process.env.ASTRO_PUBLIC_DIR?.trim() || './public';

export default defineConfig({
  output: 'static',
  site: siteUrl,
  base: siteBase,
  outDir,
  publicDir,
  env: {
    schema: {
      PLAUSIBLE_SCRIPT_URL: envField.string({
        context: 'server',
        access: 'public',
        optional: true,
      }),
    },
  },
  image: {
    service: passthroughImageService(),
  },
});
