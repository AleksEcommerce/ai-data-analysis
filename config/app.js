// Application-wide settings. Override with environment variables in .env.
export function appSettings(env = process.env) {
  const shopTimeZone = env.SHOP_TIMEZONE || 'Europe/Berlin';
  new Intl.DateTimeFormat('en-CA', { timeZone: shopTimeZone }).format(); // Fail early on invalid zones.
  return { shopTimeZone };
}
