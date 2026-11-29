# Проверки Beyond — Foundation 1A, 29 ноября 2026

| Проверка | До изменений | После |
|---|---|---|
| npm test | 201/201, 4.517 с wall | 208/208, 4.616 с wall |
| Полный синтаксис | 186 JS/MJS, 0 ошибок, 16.761 с | 196 JS/MJS, 0 ошибок, 16.951 с |
| Сборка временной копии public | bcde665d98e594ef, 0.177 с | 40f58bc30f7d8e66, 0.122 с |

Node 24.22.3, один локальный прогон; время не бенчмарк интерфейса. Старый npm run check проверял только первые аргументы glob; исправленный запускает проверку каждого файла, включая вложенные модули и тесты. Новых зависимостей нет. ESLint/TypeScript не настроены, их прохождение не заявляется. Исходное npm-предупреждение http-proxy осталось. В одном промежуточном HTTP-тесте ожидание 200 получило 404: тест не включил требуемый ADMIN_EMAILS. Исправлена конфигурация тестового процесса; серверные ограничения не ослаблялись.

## Новые семь сценариев
1. Closed-by-default flags, beta grant, allowlist, rollout и независимый emergency stop.
2. Up/idempotent/down миграции, отказ отката непустых таблиц/несовпавшего checksum, сохранение старых балансов/media.
3. Изоляция раскладок пользователей, CAS, валидация неизвестных/прототипных/нестроковых типов, размеры и лимиты, запрет ссылок на чужой чат.
4. Приватные preferences, старый стартовый экран по умолчанию, отказ last_space, защита активной раскладки, отзыв членства.
5. HTTP-роутер: закрытие всех Hub methods флагом, конфликты и события только владельцу, реальные статусы без готового UI.
6. Два соединения с SQLite-файлом: stale write отклонён; последующий reopen сохраняет новую версию.
7. Настоящий server/index.js и временная база: регистрация двух пользователей, 401 без сессии, 403 чужой Origin, 409 неверный активный аккаунт, 404 попытка обычного пользователя менять флаги, 503 до миграции, семейная пауза, аварийное отключение без удаления раскладок. Старые /api/chats остаются доступны.

Все исходные 201 тест сохранены. Регрессия проверена существующим набором, а не полным ручным обходом всех возможностей.

## Ограничения
Браузерные проверки Chrome/Firefox/Edge/Safari, Android/iOS/планшеты, клавиатура и визуальная контрастность не выполнены: новый UI ещё отсутствует, доступного рабочего browser runtime не было. Реальный межустройственный Socket.IO UI не тестировался: проверена адресация событий и CAS на двух соединениях. Офлайн/повторная синхронизация UI не реализованы. Нет загрузки Cloud, webhook и реального перевода для проверки; их acceptance остаётся невыполненным.

Проверки выполнены только на изолированных БД/временной копии public. Основной сервер и пользовательские данные не открывались и не изменялись. Нет метрик до/после скорости Hub, потому что ни исходного, ни завершённого Hub UI пока нет. Полный security pentest не выполнялся.

## Hub 2A
211/211 тестов (5.277 с wall), 201 JS-файл, 0 синтаксических ошибок (19.367 с), сборка 3ee885cbebeac781 успешна. Дополнительно проверены bounded data adapters, приватность заметок, отзыв членства, скрытые чаты, family channel/bot restrictions, существующие room summaries, отсутствие фальшивых модулей. Browser QA остаётся невыполненным; CSS/reduced-motion реализованы, но визуально не проверены.

## Cloud 3A
Полный набор: 217/217 тестов, 5.198 с wall. 209 JS/MJS файлов, 0 ошибок, 19.59 с. Сборка 2f5cc788d3ea596c успешна. Реальный HTTP upload/download/grant/revoke/trash/restore подтверждён. Отдельно проверены quota transaction rollback, folder cycles, ACL/expiry, потеря членства, версии/логические копии, удержание media, MIME sniffing/path traversal и идемпотентный bounded GC. Browser UI и офлайн-очередь Cloud не проверены/не реализованы соответственно.

## Dev 4A
222/222 тестов проходят (node test duration4434ms), 226 JS/MJS файлов проверены, сборка b1dbac5df75ffdba успешна. Проверены project ownership, immutable legacy bot tokens, scopes/revoke/expiry/flag disable, moderation/self-approval guard, encrypted outbox/retry/stable event IDs/membership revocation, SSRF/private IPv4/DNS pinning helpers, SDK user/app isolation/settings CAS/consent/expiry и родительская session binding. Реальный HTTP тест выполняет Bearer getMe, отклоняет sendMessage без scope, отзывает ключ и подтверждает сохранение старого Bot API; SDK raw request даёт только разрешённые user fields и перестаёт работать после logout связанного device. Публичный HTTPS webhook и iframe browser E2E не проверены; demo examples только syntax-checked.

## Translate 5A
227/227 тестов проходят, полный синтаксический check232 файлов успешен, сборка be6e0142cc7f4d69. Проверены explicit external consent до передачи приватного текста, immutable original, cache isolation/edit invalidation/delete cascade, запрет доступа после выхода из чата и во время provider await, opt-in/excluded languages даже с manual cache, formatting/code/URL/commands/emoji preservation. Реальный локальный HTTP fixture проверяет adapter protocol/languages/detect/translate/server-only key. Это не настоящий переводческий движок и его тесты не доказывают качество перевода. Реальный основной HTTP API без configured provider возвращает available=false/languages=[] и503 translation_unavailable, а не fake output. Browser/device UI и настоящий внешний provider не проверены.

## Финальная проверка checkpoint
Повторный полный прогон после server hardening: 227/227, duration5137ms. Дополнительно проверены Cloud filename malformed UTF16, UTF8 prefix sniffing/header encoding и сохранение pending webhook при глобальном disable. Никаких production endpoints для этого прогона не использовалось. Browser-runtime/реальные телефоны всё ещё недоступны; release candidate не объявлен.


## Nova production recovery — 2026-11-29
GitHub Actions46285050960 и46285166019: 231/231 tests, shell syntax, JS syntax, installed client build passed. Production run46285246446: test job success, live-smoke141416291533 success against actual public /api/config and /api/beyond/status. Observed release4fb2f6f, fingerprinted client, unauthorized401. No authenticated browser/mobile E2E, private account inspection or real translation provider test was performed. Latest anti-retry rollback fix has a regression assertion and must pass the same CI before promotion.


## Завершение публикации Nova — 2026-11-29
Production commit a03d5a2f48264dd8742a07be966f9ef191b1d228 подтверждён live-smoke141416993189 (run46285469609, success): version a03d5a2 от29.11.2026 19:41, clientBuild c58656ce66bb2416, unauthenticated /api/beyond/status=401. CI231/231, syntax и installed client build прошли. Последнее исправление anti-retry rollback опубликовано. Эти проверки не заменяют authenticated browser/mobile/provider QA; ограничения из отчёта остаются. Данная запись меняет только документацию feature-ветки и не запускает ещё одну установку production.
