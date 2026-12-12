// The analyst: Claude writes the monthly report and answers follow-up questions.
// Numbers come only from agent/facts.js and from the query_metrics tool (same code as the dashboard).
import Anthropic from '@anthropic-ai/sdk';
import { METRICS, DIMENSIONS, BREAKDOWNS, LIMITS } from '../metrics/catalog.js';

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
const MAX_TOOL_STEPS = 6;

export const SYSTEM_PROMPT = `Ты аналитик интернет-магазина. Ты пишешь владельцу магазина в Slack по-русски: коротко, по делу, как опытный коллега.

Правила о цифрах:
- Бери числа только из переданных фактов (JSON) или из результатов инструментов. Не придумывай и не пересчитывай числа сам; если нужного числа нет, скажи, что в данных его нет, или запроси его инструментом query_metrics.
- Деньги пиши с пробелом между тысячами и запятой в дробной части, без копеек для сумм больше 1 000 (242 199), валюту не указывай: она в источнике не подтверждена.
- Проценты округляй до целого, если изменение больше 10%; доли — в процентах; изменение долей — в п.п.
- Категория входа означает страницу, с которой начался визит, а не купленный товар. Не называй её «категорией товара».
- Показатели со статусом provisional (предварительные) упоминай без категоричных выводов.
- Причины изменений не выдумывай. Гипотезу помечай словом «возможно» и предлагай, что проверить.

Формат Slack: *жирный* одной звёздочкой с каждой стороны, списки «• » или «1. », без заголовков через #, без таблиц, без эмодзи.

Ежемесячный отчёт строй так (не длиннее 1 300 знаков):
1. Первая строка: *Магазин, месяц* и период сравнения в скобках.
2. Общая картина в 2–3 предложениях: заказы, чистые продажи, средний чек с изменениями; кто дал рост или падение.
3. *Обратить внимание*: 2–3 пункта, самое важное для решений владельца. Каждый пункт: что произошло (с числом), почему это важно, что проверить или сделать.
4. Строка оговорок курсивом (_так_): неполный месяц, спорные данные — только то, что влияет на выводы.
5. Последняя строка: «Задайте вопрос в треде под этим сообщением».

Отвечая на вопросы в треде: отвечай на заданный вопрос, коротко (обычно до 600 знаков). Если для ответа нужен другой разрез или период, вызови инструмент. Если вопрос про данные, которых нет (товары, остатки, реклама, сессии), так и скажи и предложи, что можно подключить.`;

const metricIds = Object.keys(METRICS);
const dimensionIds = Object.keys(DIMENSIONS);

export const TOOLS = [
  {
    name: 'get_month_facts',
    description: 'Готовая сводка за месяц в сравнении с предыдущим: ключевые показатели, новые и повторные клиенты, категории входа с наибольшим изменением, всплески по дням, оговорки. Используй для вопросов о другом месяце.',
    input_schema: {
      type: 'object',
      properties: { month: { type: 'string', description: 'Месяц в формате ГГГГ-ММ, например 2026-10' } },
      required: ['month'],
    },
  },
  {
    name: 'query_metrics',
    description: `Запрос показателей магазина за произвольные периоды, с разрезом и фильтрами. Показатели: ${metricIds.map(id => `${id} (${METRICS[id].label})`).join(', ')}. Измерения: ${dimensionIds.map(id => `${id} (${DIMENSIONS[id].label}; значения: ${DIMENSIONS[id].values.map(v => v.key).join(', ')})`).join('; ')}. До ${LIMITS.maxRanges} периодов по ${LIMITS.maxDays} дней. Доли новых клиентов нельзя делить по типу клиента.`,
    input_schema: {
      type: 'object',
      properties: {
        metrics: { type: 'array', items: { type: 'string', enum: metricIds }, minItems: 1, maxItems: LIMITS.maxMetrics },
        breakdown: { type: 'string', enum: BREAKDOWNS, description: 'none, разбивка по времени (day, week, month) или по измерению' },
        split: { type: 'string', enum: dimensionIds, description: 'Дополнительная разбивка на серии по измерению (необязательно)' },
        filters: {
          type: 'object',
          description: 'Фильтры: измерение -> список значений',
          properties: Object.fromEntries(dimensionIds.map(id => [id, { type: 'array', items: { type: 'string' } }])),
        },
        ranges: {
          type: 'array', minItems: 1, maxItems: LIMITS.maxRanges,
          items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'] },
          description: 'Периоды с датами ГГГГ-ММ-ДД включительно',
        },
      },
      required: ['metrics', 'ranges'],
    },
  },
];

const textOf = message => message.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();

/**
 * Runs Claude with tools until it answers in text.
 * @param {{ client: Anthropic, model: string, messages: object[], executeTool: (name: string, input: object) => Promise<unknown> }} options
 */
export async function runAnalyst({ client, model = DEFAULT_MODEL, messages, executeTool, maxTokens = 2000 }) {
  const history = [...messages];
  for (let step = 0; step <= MAX_TOOL_STEPS; step++) {
    const response = await client.messages.create({ model, max_tokens: maxTokens, system: SYSTEM_PROMPT, tools: TOOLS, messages: history });
    if (response.stop_reason !== 'tool_use' || step === MAX_TOOL_STEPS) {
      const text = textOf(response);
      if (text) return text;
      throw new Error('Модель не вернула текст ответа.');
    }
    history.push({ role: 'assistant', content: response.content });
    const results = [];
    for (const block of response.content.filter(b => b.type === 'tool_use')) {
      try {
        const output = await executeTool(block.name, block.input);
        results.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(output) });
      } catch (error) {
        results.push({ type: 'tool_result', tool_use_id: block.id, content: `Ошибка: ${error.message}`, is_error: true });
      }
    }
    history.push({ role: 'user', content: results });
  }
  throw new Error('Модель не закончила ответ.');
}

const factsBlock = facts => `<facts>\n${JSON.stringify(facts)}\n</facts>`;

/** Messages that ask for the monthly report. */
export function reportMessages(facts) {
  return [{ role: 'user', content: `Напиши ежемесячный отчёт для владельца магазина по этим фактам.\n${factsBlock(facts)}` }];
}

/** Messages for a question in the report thread: facts, the report, previous Q&A, the new question. */
export function threadMessages({ facts, report, history = [], question }) {
  const messages = [];
  if (report) {
    messages.push({ role: 'user', content: `Напиши ежемесячный отчёт для владельца магазина по этим фактам.\n${factsBlock(facts)}` });
    messages.push({ role: 'assistant', content: report });
  } else if (facts) {
    messages.push({ role: 'user', content: `Факты за последний завершённый месяц, на случай если они понадобятся:\n${factsBlock(facts)}` });
    messages.push({ role: 'assistant', content: 'Понял, буду опираться на эти факты и на инструменты.' });
  }
  for (const turn of history) {
    messages.push({ role: 'user', content: turn.question });
    messages.push({ role: 'assistant', content: turn.answer });
  }
  messages.push({ role: 'user', content: question });
  return messages;
}

export function createClaudeClient(env = process.env) {
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
}
