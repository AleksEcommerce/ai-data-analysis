import { appSettings } from './app.js';

// Server-side settings. Change here or override with environment variables.
// The cache day defaults to the shop time zone (SHOP_TIMEZONE, Europe/Berlin).
export function reportCacheSettings(env = process.env) {
  const enabled = env.BIGQUERY_CACHE_ENABLED ?? 'true';
  if (!['true', 'false'].includes(enabled)) throw new Error('BIGQUERY_CACHE_ENABLED must be true or false');
  const timeZone = env.BIGQUERY_CACHE_TIMEZONE || appSettings(env).shopTimeZone;
  new Intl.DateTimeFormat('en-CA', { timeZone }).format(); // Fail early on invalid zones.
  return { enabled: enabled === 'true', timeZone };
}
