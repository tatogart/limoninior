# Limo Dev — checkpoint Dev 4A

Статус: реализовано частично. Серверные проекты, ключи, Bot API, webhook и SDK работают в тестах; публичный beta release и browser QA не завершены.

## Реальная реализация
Миграция3: проекты со ссылкой на существующего бота (без повторного создания), версии, scoped hash-only ключи с expiry/revoke/atomic rotation, дневные метрики, статусы review/approved/published/rejected/suspended/archived, журнал решений, webhook outbox. Существующие bot token_hash не меняются. Header endpoint /bot/:method использует те же handlers, что прежний /bot:token/:method. Новые ключи разрешают только явно указанные методы/права проекта. Отзыв, ban владельца, beta rollout и семейные ограничения проверяются на каждом запросе.

Cookie API /api/beyond/dev: список проектов и прежних ботов, создание/редактирование с CAS, keys/rotate, versions, metrics, webhook конфигурация/история/test, docs/catalog/launch/consent. UI: проекты/поиск/тип, редактор metadata/origins/scopes/status, создание прежнего бота, script editor и только явная ротация старого токена; key creation показывает секрет один раз, metadata списка его не содержит. Playground вызывает реальный ограниченный /bot/:method с pasted key в памяти, без секретов в URL/истории; state-changing методы требуют подтверждения. По умолчанию getMe; пользователь должен использовать ключ testing-проекта. Секрет не сохраняется в localStorage.

Модерация доступна только существующему TOTP-elevated admin: GET /api/admin/beyond/dev/reviews, POST /projects/:id/review. Владелец не может сам одобрить приложение, публиковать непроверенное или изменять одобренные metadata без возврата в draft. UI review-кнопка только для isAdmin; разблокировка TOTP выполняется прежней админкой.

## Webhooks
Поддержанные реальные события: message.received (только чаты, где присутствует связанный бот) и test. Edit/delete/reaction/member события пока не реализованы и не предлагаются как работающие. BEYOND_DEV_ENCRYPTION_KEY — base64 32-byte key: без него worker/конфигурация недоступны. Secret и payload шифруются AES-256-GCM; secret показывается один раз. HMAC-SHA256 подпись timestamp.payload, headers X-Limo-Event-Id/X-Limo-Timestamp/X-Limo-Signature. Stable event id для дедупликации получателем, до6 попыток с exponential delay, история только status/error без тел. Удалённые сообщения, отзыв bot membership, статуса или доступа владельца отменяют pending delivery. Частные payload очищаются после завершения; история очищается через7 дней.

Только HTTPS/443, без credentials/redirects. DNS A проверяется непосредственно перед соединением, адрес привязывается к TLS connection; private/link-local/loopback/CGNAT/документационные диапазоны запрещены. IPv6-only webhook пока не поддержан. DNS timeout2.5с, HTTP5с. Тестирование доставки использует injected transport; публичный end-to-end HTTPS webhook с внешним endpoint не проверен. Worker single process; доставка at-least-once, получатель обязан дедуплицировать id.

## Mini Apps
См. MINI_APPS_SDK.md. Раздельный HTTPS origin из BEYOND_MINIAPP_ORIGINS обязателен. Нет произвольного кода на origin мессенджера. Новые Mini Apps видны в каталоге testing-владельцу или опубликованными eligible пользователям. Согласие на права, 15-минутные scoped sessions, привязка к родительской login session и account, отзыв, настройки, theme/user permission и host-only уведомления реализованы.

## Примеры
examples/bots/help-bot.mjs, poll-bot.mjs (действующие inline callback polls, не несуществующий sendPoll), examples/webhook/receiver.mjs с подписью/дедупликацией, examples/miniapps notes/tasks + public/sdk/limo-sdk.js. Нужны явные credentials/отдельный origin для запуска; на пользовательских чатах примеры не запускались.

## Оставшиеся задачи
Загрузка иконок/категории/возрастная маркировка, жалобы на mini apps, usage-version analytics, публичный changelog API, browser/device QA, все webhook events кроме message.received, дальнейшая документация/UX и offline docs cache. Новых npm-зависимостей нет. Dev flag по умолчанию false; основной сервер не изменён.
