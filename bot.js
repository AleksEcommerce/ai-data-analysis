// Starts the Puremetics Analyst Slack bot: npm run bot
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: fileURLToPath(new URL('.env', import.meta.url)), quiet: true });
const missing = ['ANTHROPIC_API_KEY', 'SLACK_BOT_TOKEN', 'SLACK_APP_TOKEN'].filter(name => !process.env[name]);
if (missing.length) {
  console.error(`В .env не заданы: ${missing.join(', ')}. Инструкция: README.md, раздел «Slack-агент».`);
  process.exit(1);
}
const { startSlackBot } = await import('./agent/slack-bot.js');
const app = await startSlackBot();
console.log('Puremetics Analyst запущен (Socket Mode). В Slack: /report или вопрос в треде отчёта. Остановить: Ctrl+C.');
console.log(`Инструменты агента: ${app.toolNames.join(', ')}`);
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await app.stop().catch(() => {}); process.exit(0); });
