# Конфиденциальность FaceitAura

[English](#english)

FaceitAura — независимое расширение для FACEIT CS2. Для работы расширения не требуется отдельная учётная запись.

## Данные в браузере

- FaceitAura читает нужные части страниц FACEIT, например ник текущего профиля, составы, идентификатор матча и видимую таблицу результатов. Расширение не запрашивает разрешение на чтение cookies или истории браузера и не извлекает приватный токен FACEIT.
- Настройки, вручную заданный ник и параметры дополнительного прокси сохраняются в `chrome.storage.local`. Если пользователь настраивает закрытый прокси, токен доступа к нему хранится там же и передаётся только этому прокси. Это не ключ FACEIT Data API.
- Загруженные обои хранятся в IndexedDB браузера. Экспорт темы создаёт локальный файл. Расширение не отправляет обои на сервер.
- Ответы статистики кэшируются в браузере. Типичный срок свежести составляет 12 минут, метаданные матчрума хранятся 15–25 секунд, страницы архива — до шести часов, а запрошенные в разделе рекордов старые итоги для проверки Aura MVP — до семи дней. Истёкшие записи очищаются при обслуживании кэша. Снимки Aura Predict живут до 90 дней. Локальные пороги личных рекордов и отметки уведомлений не имеют отдельного срока удаления.

## Данные на сервере

- Расширение обращается к HTTPS-прокси за статистикой, передавая нужные публичные идентификаторы игроков и матчей, ник для поиска профиля и параметры выборки. Прокси передаёт разрешённые запросы в официальный FACEIT Data API с ключом из серверной переменной `FACEIT_DATA_KEY`. Ключ не передаётся расширению.
- Прокси использует IP-адрес соединения или идентификатор настроенного ключа доступа для ограничения нагрузки. Счётчики хранятся в памяти и используют минутные окна. Успешные ответы также кэшируются в памяти. Обычный срок составляет 12 минут, для состояния сервера и свежих итогов — 15–25 секунд, для страниц архива — до часа. Код прокси не записывает эти данные в отдельную базу и не ведёт собственный журнал запросов.
- В коде FaceitAura нет рекламной аналитики, трекеров и отправки данных для продажи. FACEIT и провайдер хостинга обрабатывают соединения по собственным правилам. Если вы подключили сторонний прокси, к нему применяются правила его оператора. [FACEIT](https://www.faceit.com/) · [Render Privacy Policy](https://render.com/privacy)

Для удаления данных из профиля браузера удалите расширение. Обои и оформление можно сбросить отдельно в настройках. Локальные копии экспорта темы удаляются как обычные файлы. Вопросы о конфиденциальности можно сообщить без добавления личных данных через [Issues проекта](https://github.com/maksimmajboroda29-ctrl/FaceitAura/issues).

## English

FaceitAura is an independent extension for FACEIT CS2. It does not require a separate extension account.

### Browser data

- The extension reads relevant FACEIT page content such as the current public nickname, rosters, the match identifier and visible scoreboard. It does not request permission to read cookies or browser history or extract a private FACEIT token.
- Settings, a manually entered nickname and optional proxy settings are saved in `chrome.storage.local`. If you configure a private proxy, its access token is stored there and sent only to that proxy. This token is separate from the FACEIT Data API key.
- Uploaded wallpapers are stored locally in browser IndexedDB. Theme export creates a local file. Wallpapers are not sent to the proxy.
- API responses are cached in the browser. Standard results stay fresh for 12 minutes, matchroom metadata for 15–25 seconds, archive pages for up to six hours and older results fetched for Records MVP verification for up to seven days. The cache is pruned during normal operation. Aura Predict snapshots expire after 90 days. The code does not set a separate expiry for local personal-record baselines and notification history.

### Server data

- The HTTPS proxy receives the public player and match identifiers, nickname lookups and pagination parameters needed to retrieve stats. It calls the official FACEIT Data API using the server-side `FACEIT_DATA_KEY`. The extension does not receive that key.
- The proxy limits traffic using the connection IP address or a configured proxy token identifier. Counters are held in memory with one-minute windows. Successful responses are also cached in memory. The typical lifetime is 12 minutes, health checks and recent results are cached for 15–25 seconds, and archive pages for up to one hour. The proxy code has no separate data store or request log for this data.
- The FaceitAura code contains no advertising analytics, trackers or data sales integration. FACEIT and the hosting provider handle requests under their own policies. A custom proxy is subject to its operator's rules. [FACEIT](https://www.faceit.com/) · [Render Privacy Policy](https://render.com/privacy)

Uninstalling the extension removes its data from the browser profile. You can reset appearance and wallpapers separately in settings. Manually exported theme files can be deleted like other files. Privacy questions can be raised through the [project Issues page](https://github.com/maksimmajboroda29-ctrl/FaceitAura/issues) without including private information.
