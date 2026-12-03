# Архитектура Beyond — checkpoint Foundation 1A

Существующий Express API сохраняет cookie auth, профиль, Origin, rate limits и middleware семейного контроля. registerBeyond вызывается после registerFamily. routes.js получает db/platform/betaGrant/emitToUser через аргументы; не импортирует api.js и не создаёт циклическую зависимость. Основной и beta/app API используют существующий роутер.

## Доступ
Четыре ключа зарегистрированы в существующем platform.features и по умолчанию false. Админские изменения проходят прежнюю защиту TOTP и аудит. Доступ — пересечение глобального флага, BEYOND_SCHEMA_ENABLED, отсутствия BEYOND_DISABLED, beta grant (по умолчанию обязателен) и allowlist/детерминированного rollout. Allowlist не обходит выключение или бета-ограничение. Удаление бета-доступа учитывается на следующем запросе. Значения allowlist и секреты в статус не передаются. Статус разрешённости флага не означает готовности модуля: modules содержит фактические capabilities.

## Данные
beyond_hub_layouts: составной ключ user_id/id, имя, проверенный JSON, CAS-версия, дата. beyond_hub_preferences: стартовый экран, активная раскладка, последний чат, CAS-версия. Есть FK пользователя/чата/своей раскладки и индекс последних изменений. Нет таблиц заметок, валюты, новых сообщений или физического хранилища. Запросы всегда ограничены текущим req.user.id. Сохранение раскладки и проверка лимита проходят в BEGIN IMMEDIATE. CAS конфликт возвращает 409 и только текущую собственную запись. Идентификатор заметки проверяется по членству в чате; последний чат скрывается при потере членства. Применение стартового экрана клиентом пока отсутствует.

## Реестр
public/js/beyond/widget-registry.js содержит только общую схему девяти типов виджетов, ограничения размеров, параметры и состояния. Сервер валидирует её. Это не рабочие загрузчики и не готовый визуальный редактор. Cloud/Spaces/Mini Apps нельзя активировать в UI до появления соответствующих серверных адаптеров.

## Синхронизация
После успешного изменения отправляется hub:changed в существующую личную Socket.IO-комнату u:<id>. Событие не содержит раскладку/личные тексты. Клиентская подписка, autosave, обработка конфликтов и offline outbox — следующий этап. Новых фоновых задач и сетевых запросов в интерфейсе нет.

## Миграции
Версия 1 с SHA-256 SQL и отдельной ledger. Применяется только отдельной командой; обычный старт сервера схему Beyond не создаёт. Несовпадение checksum/неизвестная версия блокируют миграцию. Откат пустых таблиц транзакционный; непустых — запрещён. Для них: выключение флагов и возврат к старому коду с сохранением таблиц.

Cloud потребует объектных ссылок/ACL и безопасного удаления. Dev — scoped secrets, worker и SSRF guard. Translate — реальный провайдер, согласие и кеш с проверкой прав. Эти архитектуры ещё не реализованы.

## Интеграция четырёх модулей
Миграции1–4 применяются отдельной командой, прежние checksum не меняются. 1: Hub settings; 2: Cloud objects/files/versions/grants/audit; 3: Dev projects/keys/metrics/versions/reviews/webhooks/outbox/SDK consent/session/settings; 4: Translate global/chat prefs и private source-version cache. Ни одна миграция не меняет users password/coins/subscriptions или исходные messages.

Beyond router регистрируется после family middleware; каждый модуль имеет свой gate и schema floor. Hub не обязателен: при выключенном Hub общий launcher показывает только включённые Cloud/Dev/Translate. Клиентские модальные модули загружаются лениво, визуальные токены общие; основная и beta навигация используют один entry point.

Cloud локально разделяет физический объект и логическую запись/версии; imports удерживают media, chat sends используют hard link и прежний postError. Private content всегда проверяет доступ, no-store, MIME whitelist/sandbox. Существующий media backend сохранён; S3/resumable/public links пока отсутствуют.

Новый Bearer Bot API выполняется теми же handlers старого Bot API. SDK API отдельный узкий scoped transport, не второй чатовый API; SDK session привязана к основной login session в БД, исходный cookie/token не передаётся iframe. Webhook outbox криптографически защищён, DNS привязан к проверенному публичному IPv4. При глобальном отключении Dev worker приостанавливается без удаления pending данных. При действительном отзыве доступа/удалении source private delivery отменяется.

Translate provider настроен только окружением сервера; внешний consent привязан к identity/version провайдера. Source/cache права повторно проверяются после await. Клиент не сохраняет private translations в глобальном SW. Server-side cache scoped user/message/version/target/provider. Никаких fake backend responses или paid APIs в приложении нет.
