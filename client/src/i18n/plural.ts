type PluralForms = { one: string; few?: string; many?: string; other: string };
/** Plural form for a language tag (ru-RU: 1 виджет, 2 виджета, 5 виджетов). */
export function plural(n: number, forms: PluralForms, locale: string): string {
  const rule = new Intl.PluralRules(locale).select(n) as keyof PluralForms;
  return forms[rule] ?? forms.other;
}
