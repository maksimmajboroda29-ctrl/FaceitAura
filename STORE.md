# Chrome Web Store listing

## English

**Short description**

Customize FACEIT CS2 with wallpapers and Glass UI, and explore match statistics, Aura Rating, records and forecasts.

**Full description**

FaceitAura adds configurable appearance and match insights to FACEIT CS2. Choose your own wallpaper or the built-in Sakura at Dusk theme, adjust Glass UI and use Clean UI to hide the large Premium banner on the home page.

Player cards show recent match statistics and Aura Rating. Aura Borealis highlights qualifying players and Aura MVP identifies a standout player when complete match data is available. Aura Predict estimates pre-match chances. Aura Rival shows previous meetings, Aura Records displays personal bests, and ELO Forecast offers interactive 5-, 10- and 20-match scenarios.

FaceitAura supports English and Russian. It connects automatically to an HTTPS stats proxy and does not require a FACEIT API key from the user. Forecasts are experimental and depend on data availability. This independent extension is not affiliated with FACEIT.

## Русский

**Краткое описание**

Обои и Glass UI для FACEIT CS2, статистика матча, Aura Rating, личные рекорды и прогнозы.

**Полное описание**

FaceitAura добавляет оформление и аналитику в FACEIT CS2. Выберите свои обои или встроенную тему «Сакура в сумерках», настройте Glass UI и при желании скройте большой баннер Premium на главной странице с помощью Clean UI.

В карточках игроков отображаются недавняя статистика и Aura Rating. Aura Borealis добавляет внешнее свечение, а Aura MVP отмечает лучшего игрока при наличии полных данных. Aura Predict рассчитывает предматчевые вероятности. Aura Rival показывает общие встречи, Aura Records — личные рекорды, а ELO Forecast даёт интерактивный прогноз на 5, 10 и 20 матчей.

Интерфейс доступен на русском и английском языках. Расширение подключается к HTTPS-прокси автоматически. Ключ FACEIT от пользователя не требуется. Прогнозы экспериментальные и зависят от полноты данных. FaceitAura — независимое расширение, которое не связано с FACEIT.

## Permissions / Разрешения

| Manifest | English | Русский |
| --- | --- | --- |
| `storage` | Save extension settings and optional proxy preferences in the browser profile. | Сохраняет настройки расширения и необязательные параметры прокси в профиле браузера. |
| `scripting` | Apply the packaged theme and content script to existing FACEIT tabs on install or update. | Активирует локальные скрипты и оформление в уже открытых вкладках FACEIT при установке или обновлении. |
| `https://www.faceit.com/*`, `https://faceit.com/*` | Run the extension features inside FACEIT pages. | Запускает функции расширения только на страницах FACEIT. |
| `https://faceitaura-proxy.onrender.com/*` | Request public match data and check the built-in proxy's connection. | Запрашивает публичную статистику и проверяет доступность встроенного прокси. |
| Optional `https://*/*` | Request permission for the specific HTTPS origin entered by users who set a custom proxy. | Запрашивает доступ к конкретному HTTPS-адресу, который пользователь указал для своего прокси. |

Privacy policy / Политика конфиденциальности — [PRIVACY.md](PRIVACY.md). The Chrome Web Store package uses Manifest V3 and has `manifest.json` at the ZIP root. [Chrome Web Store packaging guidance](https://developer.chrome.com/docs/webstore/prepare)
