# Mini Apps SDK v1

Реальный протокол и backend реализованы; browser end-to-end ещё не проверен. Код: public/sdk/limo-sdk.js, public/js/beyond/miniapps.js, server/beyond/dev-sdk.js.

## Запуск
1. Отдельный HTTPS host для приложения. BEYOND_MINIAPP_ORIGINS задаёт разрешённые origin через запятую. Главный APP_ORIGIN запрещён даже при ошибочном включении в allowlist.
2. Проект miniapp с URL и origin; scopes user:read/theme:read/settings:write/notifications. Testing доступен владельцу, Published — после admin review.
3. Каталог → явное согласие (checkbox по умолчанию false) → launch. Приложение получает iframe sandbox allow-scripts allow-same-origin только на другом origin, без камеры/микрофона/geolocation/payment.
4. SDK подключить как ES module из своего host. Handshake fragment содержит только version/nonce/parentOrigin, не auth token. event.source, origin, nonce, version и размер RPC проверяются host. Приложению не передаётся основная login session или raw scoped token; host хранит временный SDK token в памяти и выполняет ограниченные запросы.

## Методы
```js
import {LimoSDK} from './limo-sdk.js';
await LimoSDK.ready();
const {user} = await LimoSDK.getUser(); // только при user:read, без email/phone
const theme = await LimoSDK.getTheme(); // theme:read
const entry = await LimoSDK.getSetting('notes');
await LimoSDK.setSetting('notes', 'text', entry.version); // CAS
await LimoSDK.notify('Saved'); // in-app notice, не OS push
await LimoSDK.requestPermission(['settings:write']); // новое явное согласие
```

Настройки изолированы user/project/key, JSON value <=4096 bytes, <=64 keys. RPC inputs <=7KB; server8KB, rate limits. API /miniapps/sdk/:method с Bearer lapp_ token, без cookie-auth; токен hash-only, expires15min, привязан к реальной родительской session (logout/kick сразу аннулирует его), project revision/scopes/current consent/beta/parental/owner ban проверяются при каждом RPC. Основной сессионный токен никогда не передаётся mini app.

Отзыв: DELETE /api/beyond/dev/apps/:id/consent. Старые session tokens перестают действовать, settings сохраняются. При изменении проекта требуется повторное согласие. Protocol version1; неизвестные методы/версии не исполняются. SDK errors возвращаются rejected Promise, оригинальный UI остаётся работоспособным.

## Примеры и ограничения
examples/miniapps/README.md содержит запуск notes/tasks. Нужен отдельный host; эти примеры не опубликованы автоматически. Реальной локальной инфраструктуры внешнего origin здесь нет. Offline SDK/совместимость старых версий (их ранее не было), каталог глобальных favorites/recent, usage-version statistics и иконки ещё требуют расширения.
