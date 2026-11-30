# Changelog

Все заметные изменения Tabhold. Формат — по [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/),
версии — [SemVer](https://semver.org/lang/ru/). Идентификаторы `T-XX` — задачи из [`Todo.md`](Todo.md),
`BUG-0XX` — записи в [`bugs.md`](bugs.md).

## Не выпущено

Изменения в рабочей копии после `0.4.0` (коммит `2a75d6e`), на 2026-11-30 ещё не закоммичены.

### Добавлено

- **Детерминированный замер симуляции** `scripts/sim_bench.js` (`npm run bench:sim`): бой без рендера на картах
  256 / 512 / 1024 с фиксированными сидами, медиана времени и SHA-256 итогового состояния. Совпадение хэша у двух
  версий (`--root`) подтверждает, что оптимизация не изменила поведение; разный хэш между прогонами — код возврата 1.

### Изменено

- **Spatial hash обходит только занятые ячейки.** `SpatialGrid` ведёт список непустых ячеек `occupied`;
  `clear()` и `resolveSeparation()` проходят по нему, а не по всем `cols × rows` ячейкам (65 536 на карте 1024)
  (`js/spatialhash.js:30, 60-71, 157-215`). Список перед обходом сортируется, поэтому порядок пар и результат
  расталкивания прежние. Это узкое место из вывода 1 в [`docs/benchmarks.md`](docs/benchmarks.md).
- **Кэш прямой видимости.** `hasLineOfSight` запоминает ответ по клеткам начала и конца луча до смены стен
  (`js/grid.js:59-104`); сброс — `invalidateLineOfSightCache()` из `applyMapToGrid` (`js/maps.js:767`) и
  `invalidateFlowFieldCache` (`js/flowfield.js:12`).
- **Меньше временных объектов в горячих путях.** `findNearest` переиспользует объект результата и отсекает дальних
  кандидатов по квадрату расстояния (`js/spatialhash.js:93-152`); `hasLineOfSight`, `findBypassDirection`, марш
  врагов (`js/ai.js`) и FSM (`fsmReadFlowSample`, `js/fsm.js:198-225`) считают клетки без промежуточных объектов;
  `resolveUnitEnvironmentCollisions` вынесена из `stepSimulation`, чтобы не создаваться на каждом тике
  (`main.js:93-192`).
- Замер симуляции без рендера (Node, детерминированный бой, 1800 тиков): 6.589 → 0.437 мс на тик на карте 1024,
  итоговое состояние боя совпадает до бита — раздел «Обновление 2026-11-30» в
  [`docs/benchmarks.md`](docs/benchmarks.md).
- **README:** у способностей указаны верные цифры (`2` — форсаж, `1` — щит, `3` — осада, как в `js/input.js:735-746`
  и в обучении), стресс-тест описан как «до 10 000 юнитов» вместо двусмысленного «до 5000×5000 юнитов», в таблицу
  «Прочее» добавлена панель FPS (`` ` ``, `js/ui.js:922`).

### Удалено

- Неиспользуемый код: объект `clock` и переменные `numAllies` / `numEnemies` / `totalUnits` (`main.js`),
  `waveNumberEl` / `waveTimerEl` (`js/ai.js`), `getCurrentLanguage` (`js/i18n.js`), `isAnyModalOpen` и `overlayEl`
  (`js/ui.js`), `totalWorkers` (`js/sim_worker.js`), неиспользуемая `hp` при распаковке буфера (`js/simulation.js`).
- Таблица «Результаты бенчмарка» (FPS на GTX 1650 / M1, проверки пар, время тика физики) из
  `docs/articles/01_flow_fields_and_spatial_hashing.md`: исходных замеров нет в репозитории, подтвердить их нельзя
  (для FPS это отмечено ещё в `recon.md:180`). Вместо неё — ссылка на `docs/benchmarks.md`.

### Тесты

- Vitest: 230 → 231 (сброс кэша видимости, `tests/grid.test.js:151`); помощник `setGrid` сбрасывает кэш
  видимости (`tests/helpers/loadGame.js:77-78`). Playwright после этих изменений не запускался.

## 0.4.0 — 2026-11-27

Изменения относительно `0.3.2` (коммит `19131ac`). Основание — план работ по аудиту 0.3.2 в `Todo.md`.

### Добавлено

- **Отступление и штурм-марш (T-07).** ПКМ — марш/отступление по полю потока без авто-агра
  (`attackMove: false`, `ignoreAggro: true`), `Alt+ПКМ` / `A+ЛКМ` — штурм-марш с янтарным маркером приказа,
  ПКМ по врагу или штабу — фокус-атака (`js/input.js`, `js/fsm.js`, `js/effects.js`).
- **Чистый модуль FSM (T-05).** `js/fsm.js` (`stepUnitFSM`, `recoverIdleEnemyPatrol`) без обращений к
  `THREE`, `document`, `window`; эффекты возвращаются через `ctx.events`. Юнит-тесты переходов
  IDLE / MOVE / CHASE / ATTACK — `tests/fsm.test.js`.
- **Замеры на реальном GPU (T-04).** [`docs/benchmarks.md`](docs/benchmarks.md): RTX 5050 Laptop, обычный матч
  на 256/512/1024 и стресс-тесты до 5000×5000, память после «Сбросить», две вкладки одновременно.
- **Playwright e2e в GitHub Actions (T-01)** — проекты `desktop` + `mobile` (Chromium).
- **Сводка тестов и артефакты в CI (T-18).** Бейдж статуса `Tests` в README; `scripts/ci-summary.js` пишет в
  Job Summary числа из json-отчётов Vitest и Playwright; артефакты `vitest-results` и `playwright-report`
  выгружаются при любом исходе, кроме отмены.
- **Профайлер показывает активную модель симуляции** (`#dbg-sim-model`, T-06).
- **Иконки PWA файлами** `icons/icon-192.png`, `icons/icon-512.png`, `icons/icon.svg` вместо `data:` SVG;
  проверка установки через `Page.getInstallabilityErrors` в `e2e/smoke.e2e.js` (T-12).
- **Плейтест волн в настоящей игре (T-09).** `scripts/playtest_waves.js` (`npm run playtest`) и отчёт
  [`docs/playtest-T09.md`](docs/playtest-T09.md): на 1024 до базы доходят 75 % врагов, штаб пал на 3 картах из 4,
  как и на 256 («Офицер», сид 11, скрипт-игрок без захвата точек).

### Изменено

- **Баланс больших карт (T-09).** Лимит одновременных врагов `maxActiveEnemies` 50 / 75 / 110 и множитель
  походного марша волн и диверсантов `enemyMarchSpeedMult` 1.0 / 1.5 / 2.6 на 256 / 512 / 1024
  (`MAP_SIZE_CONFIGS` в `js/config.js`, `js/ai.js`).
- **Урон по штабу игрока (T-11)** зависит от типа врага и множителя сложности (`getEnemyHQDamage`, `js/ai.js`)
  вместо фиксированных 12 / 30.
- **Радиус захвата кристалла (T-10)** — `1.2 * CELL_SIZE`; кольцо и радиус патруля синхронизированы с логикой
  (`js/resources.js`).
- **Читаемость юнитов (T-08).** Процедурная карта окружения `scene.environment` (`js/scene.js`), осветлённые
  текстуры фракций, `metalness` 0.38 (`js/models.js`); стартовый зум `baseCamDist` 64 / 74 / 85 на
  256 / 512 / 1024 (`js/config.js`). Сравнение до/после — `docs/readability-before.png`, `docs/readability-after.png`.
- **Зум страницы разблокирован (T-13, WCAG 1.4.4).** Щипок по меню и панелям масштабирует страницу, щипок по
  полю — камеру (`#canvas-container`: `touch-action: none`); axe проверяет `meta-viewport` без исключений.
- **Стресс-тест назван честно (T-02).** Оговорка в README и в профайлере (RU/EN): стресс-тест считает упрощённую
  SoA-модель в пуле воркеров, его FPS — верхняя граница, а не измерение игры.
- **SoA-путь — только стенд бенчмарка (T-06).** Воркеры поднимаются по требованию (`ensureWorkers()`) и
  останавливаются после теста; код воркера — один источник `initSimWorkerScope` (`js/sim_worker.js`).
- **`scripts/headless_wave_test.js` (T-12)** грузит `js/config.js`, `js/maps.js`, `js/ai.js` вместо своей копии
  правил волн и сложности.
- **Документация сверена с кодом (T-03).** Каждое `[x]` в `ROADMAP.md` и числа в `AGENTS.md` — со ссылкой на
  `файл:строка` или замер.
- **CI e2e:** лимит job 30 → 45 мин, `globalTimeout` Playwright 40 мин в CI (T-18).
- **Service Worker:** кэш `tabhold-v0.4.0` — у установленного PWA обновятся `index.html`, `style.css` и скрипты.

### Удалено

- `SimulationWorld` и его хуки в `js/units.js`, `main.js`, `js/input.js`, `js/ui.js`: обычный матч больше не
  держит дублирующее SoA-состояние (T-06).
- Дублирующая строка-копия кода воркера `SIM_WORKER_CODE` — теперь собирается из `js/sim_worker.js` (T-06).

### Тесты

- Vitest: 191 → 230 тестов. Playwright `desktop` + `mobile`: 36 → 39 тестов.

### Известные ограничения

- Firefox и настоящий Safari не проверялись: CI гоняет только Chromium (T-14).
- Нет типизации (T-15), inline-обработчики в `index.html` мешают CSP (T-16), ошибки не отправляются наружу
  (T-17), один игровой режим — бесконечные волны (T-19).

## 0.3.2 и ранее

Исправления аудита 0.3.1–0.3.2 (BUG-002…BUG-034) — в [`bugs.md`](bugs.md); история — `git log`.
