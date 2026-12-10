![Логотип FaceitAura / FaceitAura icon](extension/assets/icon-128.png)

# FaceitAura

[English](#english) · [GitHub Releases](https://github.com/maksimmajboroda29-ctrl/FaceitAura/releases) · [Конфиденциальность / Privacy](PRIVACY.md)

FaceitAura — независимое расширение для Chrome и Edge, которое добавляет оформление и статистику в FACEIT CS2. Оно не связано с FACEIT, не одобрено и не поддерживается компанией FACEIT.

## Возможности

| Функция | Что она делает |
| --- | --- |
| Custom Wallpapers | Встроенная тема «Сакура в сумерках», свои обои JPG, PNG, WebP и GIF, настройка затемнения, размытия, акцента и скруглений. |
| Glass UI и Clean UI | Полупрозрачные панели с настраиваемым размытием. Clean UI скрывает верхний баннер Premium на главной странице и освобождает его место. |
| Статистика матчрума | AVG Kills, K/D, K/R, ADR, HS% и Winrate за последние 30 завершённых матчей CS2 5v5 с фактическим размером выборки. Текущий ELO и отдельные переключатели показателей. |
| Aura Rating, Borealis и MVP | Aura Rating по недавней выборке до матча и по итогам текущего матча после завершения. Внешнее свечение с регулируемой интенсивностью и отметка Aura MVP при наличии данных всех десяти игроков. |
| Aura Predict и Aura Form | Предматчевая вероятность победы на основе доступных данных. После старта показывается сохранённый прогноз. Aura Form показывает динамику недавних результатов. |
| Aura Rival | Общие встречи, результаты вместе и друг против друга и ссылки на матчи. До 100 проверенных матчей CS2 5v5 из истории текущего профиля. |
| Aura Records | Девять личных рекордов, ссылки на матчи и фильтры на 30, 100 матчей и всю доступную историю. Постепенная загрузка, отмена и необязательные уведомления. |
| ELO Forecast | Прогнозы на 5, 10 и 20 матчей, сценарии, интерактивный график и вероятность достижения выбранного ELO к концу серии. |
| Подключение API | Встроенный HTTPS-прокси, общий кэш и индикатор доступности. Ключ FACEIT хранится только на сервере. |

![Настройки оформления FaceitAura в Chromium, русский интерфейс](docs/images/settings-ru.png)

## Установка и обновление

1. Скачайте **FaceitAura.zip** из [релизов GitHub](https://github.com/maksimmajboroda29-ctrl/FaceitAura/releases) и распакуйте архив.
2. Откройте `chrome://extensions` в Chrome или `edge://extensions` в Edge и включите **Режим разработчика**.
3. Нажмите **Загрузить распакованное расширение** и выберите папку `faceitaura`, в которой находится `manifest.json`.
4. Откройте FACEIT. Настройки доступны через значок FaceitAura в браузере. Для персональной статистики расширение использует текущий профиль FACEIT. Дополнительный аккаунт и API-ключ пользователю не нужны.

Для обновления замените файлы в уже подключённой папке, нажмите **Перезагрузить** у расширения и обновите открытые вкладки FACEIT. Использование того же пути сохраняет локальные настройки Chromium. В разделе **Оформление** можно дополнительно экспортировать тему и обои.

## Известные ограничения

- История, ELO и отдельные показатели зависят от того, что предоставляет FACEIT Data API. Отсутствующее значение отображается как недоступное. Во время сезонной калибровки численный прогноз ELO скрывается, если нет подтверждённого текущего значения.
- Прогнозы экспериментальные. Если исторических изменений ELO недостаточно, ELO Forecast явно указывает условные ±25 ELO для исходов без достаточной выборки. Aura Predict не восстанавливает предматчевый прогноз задним числом.
- Архивные фильтры ограничены историей, доступной через API. Часть статистики может отсутствовать на старых матчах. Для подтверждения Aura MVP данные всех десяти участников должны быть пригодны для расчёта.
- Бесплатный Render может засыпать после простоя. Первый запрос может занять около минуты. Страница показывает состояние запуска и учитывает `Retry-After`. [Документация Render](https://render.com/docs/free)

## Сборка и сервер

```powershell
npm ci
npx playwright-core install chromium
npm test
npm run test:browser
npm run package:extension -- https://faceitaura-proxy.onrender.com/faceit dist/faceitaura
node tests/performance.mjs dist/faceitaura 120 1
```

Сборщик принимает новый путь вывода. Скрипт производительности проверяет 100 SPA-переходов и измеряет нагрузку Chromium на тестовых данных. Последний аргумент задаёт множитель замедления CPU.

Для отдельного прокси задайте `FACEIT_DATA_KEY` в окружении сервера и запустите `node proxy/server.mjs`. Локальный запуск по умолчанию слушает `127.0.0.1:8787`. Для расширения нужен доступный ему HTTPS-адрес с префиксом `/faceit`. Переменные перечислены в [шаблоне окружения](proxy/server.env.example), бесплатный сервис описан в [render.yaml](render.yaml). `/faceit/status` сообщает `ok` после проверки официального API.

Использование данных, сроки кэширования и параметры доступа описаны в [PRIVACY.md](PRIVACY.md). Материалы для магазина и обоснование разрешений находятся в [STORE.md](STORE.md).

## English

FaceitAura is an independent Chrome and Edge extension that adds themes and match analytics to FACEIT CS2. It is not affiliated with, endorsed by, or supported by FACEIT.

### Features

| Feature | What it does |
| --- | --- |
| Custom Wallpapers | Built-in Sakura at Dusk theme, custom JPG, PNG, WebP and GIF backgrounds, plus dimming, blur, accent and corner controls. |
| Glass UI and Clean UI | Adjustable translucent surfaces. Clean UI removes the large Premium banner and its space on the home page. |
| Matchroom stats | AVG Kills, K/D, K/R, ADR, HS% and win rate over the last 30 completed CS2 5v5 matches, with the actual sample size. Current ELO and individual metric toggles. |
| Aura Rating, Borealis and MVP | Recent Aura Rating before a match and match Aura Rating after completion. Adjustable external glow and an Aura MVP badge when all ten players have sufficient data. |
| Aura Predict and Aura Form | Pre-match win probabilities based on available data and a saved projection after the match starts. Aura Form summarizes recent performance. |
| Aura Rival | Shared matches, teammate and opponent results, and matchroom links. Up to 100 verified CS2 5v5 matches from the current profile's history. |
| Aura Records | Nine personal records, matchroom links and filters for 30, 100 or all available matches. Progressive loading, cancellation and optional notifications. |
| ELO Forecast | Five-, ten- and twenty-match scenarios, an interactive chart and the chance of finishing a series at or above a chosen ELO. |
| API connection | Built-in HTTPS proxy, shared caching and a connection indicator. The FACEIT key is kept on the server. |

![FaceitAura appearance settings in Chromium, English interface](docs/images/settings-en.png)

### Install and update

1. Download and extract **FaceitAura.zip** from [GitHub Releases](https://github.com/maksimmajboroda29-ctrl/FaceitAura/releases).
2. Open `chrome://extensions` or `edge://extensions` and enable **Developer mode**.
3. Choose **Load unpacked** and select the `faceitaura` folder containing `manifest.json`.
4. Open FACEIT. Use the FaceitAura browser icon for settings. Personal stats use your current FACEIT profile. You do not need an extra account or a FACEIT API key.

To update, replace the files in the currently loaded folder, click **Reload** for the extension and refresh open FACEIT tabs. Keeping the same folder path preserves the local Chromium settings. You can also export your theme and wallpaper from **Appearance**.

### Limitations

- Match history, ELO and individual metrics depend on FACEIT Data API coverage. Missing values are shown as unavailable. If FACEIT withholds current ELO during calibration, numerical ELO projections are hidden.
- The forecasts are experimental. ELO Forecast discloses a ±25 ELO assumption for outcomes without enough observed changes. Aura Predict does not backfill a pre-match forecast after the match starts.
- The archive is limited to history that the API makes available. Some older matches lack complete stats, and verifying Aura MVP requires usable data for all ten players.
- The free Render service can sleep when idle. It may take about a minute to start. Loading states and retry timing account for this. [Render documentation](https://render.com/docs/free)

### Build, proxy and privacy

Run `npm ci`, `npx playwright-core install chromium`, `npm test` and `npm run test:browser`. Build with `npm run package:extension -- https://faceitaura-proxy.onrender.com/faceit dist/faceitaura`. Use `node tests/performance.mjs dist/faceitaura 120 1` for the 100-transition Chromium benchmark.

To run a separate proxy, set the server-side `FACEIT_DATA_KEY` and start `node proxy/server.mjs`. The local default is `127.0.0.1:8787`. The extension needs a reachable HTTPS endpoint with the `/faceit` prefix. See [render.yaml](render.yaml) and the [environment template](proxy/server.env.example). `/faceit/status` verifies upstream connectivity.

See [PRIVACY.md](PRIVACY.md) for local storage and proxy data handling and [STORE.md](STORE.md) for store descriptions and permission details.
