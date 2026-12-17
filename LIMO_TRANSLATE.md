# Limo Translate — checkpoint Translate 5A

Статус: интеграция реализована частично; для реального перевода нужен настроенный работающий провайдер. В этой среде настоящий движок не установлен. Тестовые fixture-ответы не используются в приложении.

## Реально реализовано
TranslationProvider для совместимого LibreTranslate API: GET languages, POST detect и translate. Языки берутся только от провайдера, список не придумывается. Адаптер ограничивает размер ответа64KB, вход4096 символов, timeout8s/общий25s, не следует redirects, передаёт API key только server-side в JSON. Без конфигурации или при сбое возвращается недоступность, обычные сообщения продолжают работать.

Сервер: ручной перевод сообщения с проверкой членства/семейных ограничений до передачи текста и после завершения; исходная запись не меняется. Перевод черновика не отправляет сообщение. Явное согласие для внешнего провайдера привязано к identity endpoint/version и отзывается отдельно. Автоперевод по умолчанию false, настройки личных/групп/каналов и исключённых языков, индивидуальные override чата с CAS. Код/URL/упоминания/команды/эмодзи/переносы/markup delimiters не отправляются как обычный текст и восстанавливаются буквально. RTL выставляется по реальному целевому коду. >32 естественных сегментов отклоняются явно, а не повреждаются.

Кеш — приватный user/message/source_hash/target/provider_id с TTL, повторной проверкой текущего доступа, consent, версии текста и auto-настроек. После редактирования старый перевод не выдаётся; удаление source удаляет cache через FK. Excluded language учитывается даже для кеша ручного перевода. До1000 записей/аккаунт. Кеш не публичный, не попадает в service worker.

UI обоих клиентов: context action, выбор языка, original/translation toggle, copy, retry; composer draft translation с редактированием результата и явным Apply без автоматического send; settings/consent. Auto переводит только видимые incoming сообщения через IntersectionObserver с concurrency2 и серверной opt-in проверкой, не запрашивает всю историю. При закрытии чата/аккаунта наблюдатели/запросы отменяются.

## Конфигурация
BEYOND_TRANSLATE_URL — endpoint совместимого сервиса; BEYOND_TRANSLATE_API_KEY необязателен и только server-side. Внешний endpoint требует HTTPS. BEYOND_TRANSLATE_LOCAL=1 разрешён только для loopback сервера (localhost/127/::1), не выдаёт внешний сервис за локальный. Это server-local, не device-local E2EE engine. BEYOND_TRANSLATE_PROVIDER_VERSION меняется оператором при обновлении модели для инвалидирования кеша; BEYOND_TRANSLATE_NAME — отображаемое имя; BEYOND_TRANSLATE_CACHE_SECONDS — 60–86400. Все flags off до owner configuration; платные API не подключены.

## API /api/beyond/translate
GET capabilities/settings; PUT settings; POST consent {allow}; GET/PUT chats/:id; POST messages/:id {target,auto}; POST text {text,target}. Feature gate, schema4, auth/profile/account binding/family middleware обязательны. Rate limit30 переводов в минуту на аккаунт; провайдерные лимиты отображаются ошибкой, а не фиктивным переводом.

## Осталось
Переводы описаний каналов/сообществ/Mini Apps, заметок по специальным действиям, расшифровок voice (STT отсутствует), полная offline-персистентность и on-device E2EE translation не реализованы. Не обходятся шифрование/приватность. UI/browser/mobile E2E не проверены. Реальный production-провайдер не тестировался: используется только локальный HTTP fixture для проверки адаптера и подменяемый тестовый engine для прав/форматирования.
