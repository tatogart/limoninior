# Подготовка тестового запуска Beyond

Основной сервер не обновлялся. Публичный бета-релиз пока не готов. Выполнять только в изолированной копии: этот checkpoint не содержит UI Hub или остальных модулей.

1. Выбрать feature/limochat-next-beyond. Node >=22.13, npm ci; новых npm-зависимостей нет.
2. Через SQLite Backup API / sqlite3 .backup создать согласованную тестовую копию БД. Не копировать только основной файл работающей WAL-базы; сохранить также пользовательские media отдельно. Проверить восстановление копии.
3. Указать DATA_DIR тестовой копии и отдельный PORT/APP_ORIGIN. Никогда не использовать production DATA_DIR для разработки. Не включать DEV_LOGIN в production.
4. До запуска проверить и применить миграцию на существующей копии:

```sh
node scripts/beyond-migrate.mjs status /absolute/path/to/test-copy/limoninior.db
node scripts/beyond-migrate.mjs up /absolute/path/to/test-copy/limoninior.db
```

5. Переменные:

| Переменная | По умолчанию | Назначение |
|---|---|---|
| BEYOND_SCHEMA_ENABLED | 0 | Разрешить маршруты подготовленной схемы; не применяет миграцию |
| BEYOND_DISABLED | 0 | 1 — аварийно запретить все модули независимо от флагов |
| BEYOND_BETA_ONLY | 1 | Требовать действующий account beta grant |
| BEYOND_TEST_USER_IDS | пусто | ID тестовых аккаунтов через запятую |
| BEYOND_ROLLOUT_PERCENT | 0 | Доля подходящих аккаунтов 0–100, стабильный hash |

6. В существующей админке с TOTP включить только limo_hub_enabled для теста серверных настроек. Остальные ключи limo_cloud_enabled/limo_dev_enabled/limo_translate_enabled оставить false: модулей нет. Allowlist не обходит выключенный глобальный флаг, schema gate или beta gate. BEYOND_BETA_ONLY=0 допускается для явного локального теста.
7. npm test; npm run check; сборку scripts/build-client.mjs выполнять над отдельной установленной копией public, как в существующем deployment. npm start.
8. Проверить /api/beyond/status после входа. Без auth 401; выключенный Hub 403; включённый флаг с отсутствующей миграцией 503; собственная раскладка сохраняется, чужая не читается; UI capability остаётся false. Проверить прежние /api/chats, вход, семейные ограничения. Никакого автоматического присоединения к новостному каналу нет.

Новые worker/storage/translation secrets не требуются для этого checkpoint. Для Cloud/Dev/Translate инфраструктура ещё не готова. Не делать rollout широким до их отдельных проверок. Подробности отката: BEYOND_ROLLBACK.md.

## Cloud 3A
Повторный up применяет только недостающую миграцию 2, сохраняя checksum1. BEYOND_CLOUD_QUOTAS='{"free":104857600}' — пример явного лимита только для изолированного теста, не новая стоимость или тариф. Настоящие лимиты задаёт владелец; без них upload/import закрыты. Настроить BEYOND_CLOUD_MAX_VERSIONS/BEYOND_CLOUD_TRASH_DAYS при необходимости. Флаг Cloud выключен по умолчанию. Объекты хранятся в DATA_DIR/cloud; копия media также обязательна для backup из-за импортов. Для отправки hard links cloud и media должны быть на одном filesystem. GC запускать сначала dry-run, scheduler не настраивался.

## Dev 4A
Up включает миграцию3; отключение флагов сохраняет проекты/ключи/SDK settings. BEYOND_DEV_ENCRYPTION_KEY — независимо сгенерированный base64 32-byte secret, хранить только в серверном окружении, backup отдельно и защищённо; потеря ключа делает pending webhook payload/secrets нечитаемыми. Без него webhook недоступен, остальные Dev функции работают. BEYOND_MINIAPP_ORIGINS — отдельные HTTPS origins, например https://apps.your-domain.example; основной APP_ORIGIN запрещён. Host содержит SDK и приложения из examples. При изменении allowlist обновляется CSP frame-src, нужен перезапуск. Никаких внешних сервисов автоматически не создаётся.

## Translate 5A
Up применяет миграцию4. Для работы нужен собственный или явно разрешённый совместимый LibreTranslate service; он не устанавливается и не оплачивается автоматически. BEYOND_TRANSLATE_URL, BEYOND_TRANSLATE_API_KEY (при необходимости), BEYOND_TRANSLATE_LOCAL=1 только для loopback, BEYOND_TRANSLATE_PROVIDER_VERSION, BEYOND_TRANSLATE_NAME, BEYOND_TRANSLATE_CACHE_SECONDS. До настройки оставить флаг false. Проверить GET capabilities: actual languages и available=true; затем явный consent и ручной тест на тестовом аккаунте. Никогда не проверять провайдера на чужих приватных сообщениях без разрешения. Смена endpoint/version требует нового внешнего согласия.
