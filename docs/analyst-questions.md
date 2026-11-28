# Вопросы аналитику

Обновлено: 2026-11-27.
Статус: отправлено / ждёт ответа (обновлять вручную).

Источник: `puremetics-metrics.reporting_looker_studio.puremetics_entry_customer_mix_daily`.
Примеры строк взяты из данных за 2026-10-28..2026-11-26.

Ответы переносятся в карточку источника [data-sources/puremetics_entry_customer_mix_daily.yaml](./data-sources/puremetics_entry_customer_mix_daily.yaml) (статус `confirmed`) и в [SPEC.md](../SPEC.md). Закрытый вопрос отмечается `[x]` с датой и кратким ответом.

## Дата и обновление

- [ ] 1. В каком часовом поясе считается `report_day`: магазина (какой именно?) или UTC?
- [ ] 2. По какому расписанию обновляется `mart.published_puremetics_entry_sales_daily`? Где можно увидеть время последней **успешной** загрузки?
- [ ] 3. Пересчитываются ли прошлые дни? На сколько дней назад данные могут измениться?
- [ ] 4. Может ли последний загруженный день быть неполным?

## Разрезы

- [ ] 5. `entry_category_code` / `entry_category_name`: это категория страницы, с которой начался визит, а не категория купленного товара. Верно?
- [ ] 6. Что попадает в `unknown`, `other_urls`, `service_pages`, `search`? Почему у `unknown` значение `entry_group_kind = UNMAPPED`? За 1–26 ноября на `service_pages` приходится 18,8% `net_sales`, на `unknown` 11,6%: это ожидаемо?
- [ ] 7. `customer_segment`: по какому правилу клиент считается New, а по какому Returning (первый заказ вообще или в каком-то окне)?
- [ ] 8. Представление оставляет только `New Customer Web Orders` и `Returning Customer Web Orders`. Какие ещё сегменты есть в `puremetics_entry_sales_daily` и почему они исключены?

## Показатели

- [ ] 9. В какой валюте `total_sales`, `net_sales`, `aov_weighted_basis`?
- [ ] 10. Чем `total_sales` отличается от `net_sales` (налоги, доставка, скидки)? За 1–26 ноября `total_sales` / `net_sales` = 1,251.
- [ ] 11. Что такое `aov_weighted_basis`? Почему в 63 строках из 484 он отличается от `net_sales`? Пример: 2026-11-02, `general_collections`, New: `net_sales = -32.68`, `aov_weighted_basis = 12.56`.
- [ ] 12. `aov_order_count` во всех строках равен `orders`. Может ли он когда-нибудь отличаться?
- [ ] 13. Средний чек правильно считать как `SUM(aov_weighted_basis) / SUM(aov_order_count)`? Какую формулу использует Looker?

## Возвраты

- [ ] 14. Строки с `orders = 0` и отрицательными `net_sales` и `net_items_sold` являются возвратами? Пример: 2026-11-12, `gesichtspflege`, Returning: `net_sales = -63.65`, `net_items_sold = -5`.
- [ ] 15. Возврат относится к дате возврата или к дате исходного заказа?
- [ ] 16. В какие поля входят возвраты: `total_sales`, `net_sales`, `net_items_sold`? Исключены ли они из `aov_weighted_basis`?

## Формулы Looker Studio

- [ ] 17. Формула вычисляемого поля **New Customer Order Share**.
- [ ] 18. Формула **New Customer Sales Share**: по `total_sales` или по `net_sales`?
- [ ] 19. Есть ли в отчёте другие вычисляемые поля или фильтры графиков (исключение категорий, тестовых заказов и т. п.)?

## Покупатели

- [ ] 20. Есть ли источник с **уникальными** покупателями (новыми и повторными) за произвольный период, а не только с заказами?

## Сверка

- [ ] 21. Итоги из Looker за полный октябрь 2026 без фильтров: `orders`, `total_sales`, `net_sales`, `net_items_sold`, средний чек, обе доли, отдельно по New и Returning.

## Остальные источники

- [ ] 22. Какие из 20 представлений `reporting_looker_studio` используются в текущем отчёте и на каких страницах? Какие из них backup или устаревшие?

## Добавлено в ходе разработки альфы (2026-11-27)

- [ ] 23. Может ли в одной строке смешиваться новый заказ и возврат? Пример: 2026-11-02, `general_collections`, New: `orders = 1`, `net_sales = -32.68`, `net_items_sold = -3`, `aov_weighted_basis = 12.56`. Тогда `net_sales` строки не описывает заказы этого дня.
- [ ] 24. Отсутствие строки за день для сочетания категории и типа клиента всегда означает 0 заказов и 0 продаж? Дашборд заполняет такие дни нулями.
- [ ] 25. Стабильны ли коды `entry_category_code`? Могут ли появиться новые категории или измениться названия `entry_category_name` для прошлых дней?
- [ ] 26. 2026-11-22: 662 заказа повторных клиентов при обычных 30–90 в день, из них 359 со входом через `service_pages` (`net_sales` 21 117,87). Это реальное событие (рассылка, акция) или особенность загрузки? Что входит в `service_pages`?
- [ ] 27. Проверить немецкие названия показателей и разрезов в интерфейсе (`client/src/i18n/de.ts`): Bestellungen, Nettoumsatz, Gesamtumsatz, Verkaufte Artikel, Durchschnittlicher Bestellwert, Bestellanteil Neukunden, Umsatzanteil Neukunden, Kundentyp (Neukunden / Wiederkehrende Kunden), Einstiegskategorie, Art der Einstiegsseite. Как эти показатели называются в отчётах магазина?
