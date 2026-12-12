// Slack bot (Socket Mode): /report posts the monthly report; questions in its thread
// (or messages that mention the bot) are answered by the analyst with live metrics.
import { App, LogLevel } from '@slack/bolt';
import Anthropic from '@anthropic-ai/sdk';
import { fileURLToPath } from 'node:url';
import { createMetricsRuntime } from '../metrics/runtime.js';
import { parseQuery, runQuery, QueryError } from '../metrics/query.js';
import { buildMonthlyFacts, monthPeriods, previousMonth, FactsError } from './facts.js';
import { runAnalyst, reportMessages, threadMessages, createClaudeClient, DEFAULT_MODEL } from './analyst.js';
import { createThreadStore } from './thread-store.js';

const WORKING = 'Смотрю данные, это займёт до минуты…';

export const HELP_TEXT = [
  '*Puremetics Analyst: что я умею*',
  '• `/report`: отчёт за прошлый месяц в этот канал',
  '• `/report 2026-11`: отчёт за указанный месяц (ГГГГ-ММ)',
  '• Вопрос в треде под отчётом: отвечу без упоминания',
  '• `@Puremetics Analyst вопрос`: в любом месте канала',
  '',
  '*Примеры вопросов*',
  '• Почему упал средний чек?',
  '• Как шли заказы новых клиентов по неделям?',
  '• Сравни октябрь и сентябрь по категориям входа',
  '',
  '_Пока я вижу заказы, продажи, средний чек, новых и повторных клиентов и категории страниц входа. Товаров, остатков, скидок, сессий и рекламы в данных нет._',
  '_Если меня нет в канале: /invite @Puremetics Analyst_',
].join('\n');

/** A message the shop owner can act on; details go to the log without secrets. */
export function explainError(error) {
  if (error instanceof FactsError || error instanceof QueryError) return error.message;
  if (error instanceof Anthropic.APIError) {
    if (error.status === 401) return 'Claude не принял API-ключ. Проверьте ANTHROPIC_API_KEY в .env.';
    if (/credit balance/i.test(error.message ?? '')) return 'На балансе Claude Console закончились средства. Пополните баланс в разделе Billing.';
    if (error.status === 429 || error.status === 529) return 'Claude сейчас перегружен или достигнут лимит запросов. Попробуйте через минуту.';
    return 'Claude вернул ошибку. Попробуйте ещё раз чуть позже.';
  }
  if (error?.data?.error === 'not_in_channel' || error?.data?.error === 'channel_not_found') return 'Бот не состоит в этом канале. Пригласите его командой /invite @Puremetics Analyst и повторите.';
  if (/bigquery|credential|default credentials|permission/i.test(`${error?.name} ${error?.message}`)) {
    return 'Не удалось получить данные BigQuery. Проверьте вход в Google: gcloud auth application-default login.';
  }
  return 'Что-то пошло не так. Подробности в журнале бота.';
}
const logError = (where, error) => console.error(`${where} failed:`, error?.status ?? error?.data?.error ?? error?.code ?? error?.name, error?.message ? `- ${String(error.message).slice(0, 200)}` : '');

export async function startSlackBot({
  env = process.env,
  runtime = createMetricsRuntime({ env }),
  claude = createClaudeClient(env),
  model = env.ANTHROPIC_MODEL || DEFAULT_MODEL,
  store = createThreadStore(fileURLToPath(new URL('../.cache/agent', import.meta.url))),
} = {}) {
  const app = new App({ token: env.SLACK_BOT_TOKEN, appToken: env.SLACK_APP_TOKEN, socketMode: true, logLevel: LogLevel.WARN });

  async function factsFor(month) {
    const today = runtime.today();
    const { current, previous } = monthPeriods(month, today);
    const { rows } = await runtime.rowsFor([{ from: previous.from, to: current.to }]);
    return buildMonthlyFacts(rows, { month, today });
  }

  async function executeTool(name, input) {
    if (name === 'get_month_facts') return factsFor(input.month);
    if (name === 'query_metrics') {
      const query = parseQuery(input);
      const { rows } = await runtime.rowsFor(query.ranges);
      const result = runQuery(query, rows, { today: runtime.today() });
      return { ...result, metrics: result.metrics.map(({ note, ...metric }) => metric) };
    }
    throw new Error(`Неизвестный инструмент: ${name}`);
  }

  // Slack may reserve /help in some workspaces, so /analyst-help is registered as well.
  for (const name of ['/help', '/analyst-help']) {
    app.command(name, async ({ ack }) => { await ack({ response_type: 'ephemeral', text: HELP_TEXT }); });
  }

  app.command('/report', async ({ command, ack, respond, client }) => {
    const month = command.text.trim() || previousMonth(runtime.today());
    await ack({ response_type: 'ephemeral', text: `Готовлю отчёт за ${month}, это займёт до минуты…` });
    try {
      const facts = await factsFor(month);
      const report = await runAnalyst({ client: claude, model, messages: reportMessages(facts), executeTool });
      const posted = await client.chat.postMessage({ channel: command.channel_id, text: report, unfurl_links: false, unfurl_media: false });
      await store.set(command.channel_id, posted.ts, { month, facts, report, history: [] });
    } catch (error) {
      logError('/report', error);
      await respond({ response_type: 'ephemeral', text: `Не получилось подготовить отчёт: ${explainError(error)}` });
    }
  });

  async function answer({ channel, threadTs, text, client }) {
    const question = String(text ?? '').replace(/<@[A-Z0-9]+>/g, '').trim();
    if (!question) return;
    const placeholder = await client.chat.postMessage({ channel, thread_ts: threadTs, text: WORKING });
    try {
      const context = await store.get(channel, threadTs);
      const facts = context?.facts ?? await factsFor(previousMonth(runtime.today())).catch(() => null);
      const reply = await runAnalyst({
        client: claude, model, executeTool,
        messages: threadMessages({ facts, report: context?.report, history: context?.history, question }),
      });
      await client.chat.update({ channel, ts: placeholder.ts, text: reply });
      await store.set(channel, threadTs, {
        month: context?.month ?? null, facts, report: context?.report ?? null,
        history: [...(context?.history ?? []), { question, answer: reply }].slice(-10),
      });
    } catch (error) {
      logError('answer', error);
      await client.chat.update({ channel, ts: placeholder.ts, text: `Не получилось ответить: ${explainError(error)}` }).catch(() => {});
    }
  }

  app.event('app_mention', async ({ event, client }) => {
    await answer({ channel: event.channel, threadTs: event.thread_ts ?? event.ts, text: event.text, client });
  });

  // Replies in a report thread do not need a mention.
  let botUserId = null;
  app.message(async ({ message, client }) => {
    if (message.subtype || message.bot_id || !message.thread_ts || message.thread_ts === message.ts) return;
    if (botUserId && String(message.text ?? '').includes(`<@${botUserId}>`)) return; // handled by app_mention
    if (!(await store.has(message.channel, message.thread_ts))) return;
    await answer({ channel: message.channel, threadTs: message.thread_ts, text: message.text, client });
  });

  await app.start();
  botUserId = (await app.client.auth.test()).user_id ?? null;
  return app;
}
