# Beyond — unreleased, Foundation 1A

- Исходный аудит и карта отсутствующих/частичных зависимостей NEXT.
- Четыре выключенных флага в прежней platform.features, независимый emergency stop, beta/allowlist/rollout-проверки.
- Аутентифицированный no-store статус, явно сообщающий об отсутствии UI и модулей.
- Миграция 1: приватные раскладки Hub и настройки стартового экрана, транзакции и безопасный откат.
- Hub settings API: проверка владельца/членства, CAS, лимиты структуры, личное realtime уведомление об изменении.
- Общая схема реестра девяти виджетов без имитации загрузчиков.
- Исправлен npm run check: вместо shell glob, проверявшего лишь первый аргумент node --check, рекурсивно проверяется каждый JS/MJS.
- Тесты: флаги, права, CAS между соединениями, перезапуск базы, реальные HTTP auth/Origin/account/family gates, миграции и сохранение исходных данных.

Без новых npm-зависимостей, без изменения тарифов/экономики/токенов/основного сервера. Это промежуточный checkpoint, не релиз Beyond.

## Hub 2A
Ленивый редактор Hub и реальная навигация обоих клиентов, RU/EN, CAS conflict controls, offline layout-only persistence и отдельные data loaders. Переиспользованы workspace notes, release notes, group calls, существующие сообщения/задачи. Три новых data-security теста. Никакой публикации на основном сервере.

## Cloud 3A
Локальный Cloud с ACL/грантами/квотами, менеджер файлов, версии/корзина, импорт вложений без физического копирования, hard-linked отправка в существующие чаты. Новая миграция2 и bounded GC worker. Отключены public links/resumable/AV до реальной реализации. Подробности ограничений в LIMO_CLOUD.md.

## Dev 4A
Портал проектов и прежних ботов; scoped hashed keys и Bearer Bot API без изменений старых токенов; lifecycle/moderation, metrics/version metadata, webhook message/test с безопасной очередью/подписью/SSRF guard. Mini Apps SDK: отдельный origin, consent, scoped session tied to login, user/theme/settings/notifications и реальные примеры. Часть расширенных portal/SDK возможностей ещё не реализована; см. LIMO_DEV.md.

## Translate 5A
Provider adapter/consent/cache/schema4; ручной, исходящий и opt-in visible incoming перевод, RU/EN, RTL, formatting/code/URL/emoji preservation. Нет фиктивного provider/языков/перевода. Обычная отправка независима. Пять новых тестов + HTTP unavailable case. Реальная модель/дополнительный контент/offline/device E2EE ещё не подключены.
