# GarageAI — цифровой гараж и AI-помощник по обслуживанию автомобиля

![Version](https://img.shields.io/badge/version-1.0.0-dc2626?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-22_LTS-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8_Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/Cloud_SQL-PostgreSQL_16-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Cloudflare](https://img.shields.io/badge/Edge-Cloudflare_Workers-F38020?style=flat-square&logo=cloudflare&logoColor=white)
![Release Gate](https://img.shields.io/badge/Release_Gate-LVL_5_%2863%25_NO--GO%29-f59e0b?style=flat-square)

**GarageAI** — production веб- и мобильное приложение для ведения цифрового гаража: автомобили, пробег, обслуживание, заправки, склад запчастей, напоминания, AI-диагностика, OCR-разбор заказ-нарядов СТО и проекты тюнинга. Приложение поддерживает мгновенный гостевой/демо-режим без обязательной регистрации и изолированные персональные гаражи при входе в аккаунт.

> [!IMPORTANT]
> Сервис развёрнут и проходит автоматические проверки, однако **публичная production-приёмка остаётся `NO-GO`** до независимого подтверждения внешних release gates в [чек-листе релиза](tasks/project-checklist-2026-11-20.md).

---

## Оглавление

1. [Ссылки и контуры окружения](#ссылки)
2. [Игровой Роудмап (RPG Quest Log & Skill Tree)](#игровой-роудмап-rpg-quest-log--skill-tree)
3. [Архитектура системы](#архитектура-системы)
4. [Ключевые возможности](#ключевые-возможности)
5. [Анализ сканирования и гибридный OCR](#краткий-анализ-сканирования-и-ocr)
6. [Инфраструктура: Cloudflare Worker + Cloud Run + Cloud SQL](#публикация-frontend-через-cloudflare)
7. [Каталог автомобилей и база знаний](#каталог-автомобилей)
8. [Быстрый старт и проверка кода](#запуск-проекта)
9. [Навигатор по документации (Гид проекта)](docs/README.md)

---

## Ссылки

| Контур | Адрес | Назначение |
| :--- | :--- | :--- |
| **Production App** | https://garageai.site/ | Основной домен (Cloudflare Worker Edge + Assets) |
| **Worker Mirror** | https://garageai-1-0.sambur91.workers.dev/ | Резервный адрес Cloudflare Worker |
| **GitHub Repo** | https://github.com/AlEX91udemy/GarageAI_1.0 | Исходный код, CI/CD и документация |

Проверка production от 18.11.2026: `https://garageai.site/api/health` и Worker health endpoint отвечают HTTP 200, защищённый `/api/data` без сессии отвечает HTTP 401. Workflow GitHub Actions `44164586629` успешно завершился для `main` (`b2664b3`).

---

## Игровой Роудмап (RPG Quest Log & Skill Tree)

### HUD персонажа проекта (`Production Readiness`)

```text
╔══════════════════════════════════════════════════════════════════════════╗
║  КЛАСС: AI Auto-Mechanic & Digital Garage    РАНГ: Инженер-Механик (V)   ║
║  УРОВЕНЬ: LVL 5 / 10                         СТАТУС РЕЛИЗА: [ NO-GO ]    ║
║  ОПЫТ (XP): [████████████░░░░░░░░] 15 / 24 XP (63%)                      ║
║  БАФФЫ: [Щит CSRF/HttpOnly] [Оптимистичная Блокировка PG] [Гибрид OCR]   ║
╚══════════════════════════════════════════════════════════════════════════╝
```

Каждая закрытая задача из [чек-листа релиза](tasks/project-checklist-2026-11-20.md) приносит **+1 XP**. Достижение **24/24 XP (LVL 10)** разблокирует финальный статус **PUBLIC GO**.

### Дерево прокачки продукта (`Skill Tree`)

```mermaid
flowchart TD
    Core["🏁 АКТ I: Базовый Двигатель (LVL 1–3)<br/>React 19 + Express + JSON/PG + Каталог 200 авто"]
    Sec["🛡️ АКТ II: Броня и Облако (LVL 4–5)<br/>HttpOnly Сессии + CSRF + Cloud Run + Cloudflare Edge"]
    UX["⚡ Ветка А: Бесшовный UX (В работе)<br/>Чистый Mobile View + Демо-гараж в 1 тап + AI на главной"]
    Viral["🔥 Ветка Б: Виральный AI-Механик<br/>Аудит сметы СТО + Карточка экономии для TikTok/Reels"]
    RAG["📚 Ветка В: Энциклопедия и VIN<br/>NHTSA Recalls API + Мануалы Топ-50 + pgvector RAG"]
    Boss["👑 ФИНАЛЬНЫЙ БОСС: Public Launch (LVL 10)<br/>Mailbox Smoke + 30 OCR Ground-Truth + 48ч Мониторинг"]

    Core --> Sec
    Sec --> UX
    Sec --> Viral
    Sec --> RAG
    UX --> Boss
    Viral --> Boss
    RAG --> Boss
```

### Журнал квестов (`Quest Log`)

#### Сюжетная кампания (Main Quests — Инфраструктура и Безопасность)

| Статус | Квест | Награда | Артефакт / Доказательство |
| :---: | :--- | :---: | :--- |
| `[x]` | **Кузница Данных:** Миграция на Cloud SQL PostgreSQL (Schema v3) и Unix-сокеты | `+3 XP` | [`server/postgresPersistence.ts`](server/postgresPersistence.ts) |
| `[x]` | **Неприступный Гараж:** Изоляция тенантов, `HttpOnly` сессии, CSRF и лимиты регистраций | `+4 XP` | [`server/tenant-isolation.integration.test.ts`](server/tenant-isolation.integration.test.ts) |
| `[x]` | **Приватный Орден Агентов:** Python-сервис `agents_service` на Vertex AI (`eu`) | `+3 XP` | [`agents_service/app.py`](agents_service/app.py) (`revision 00061-jus`) |
| `[x]` | **Щит Периметра:** Cloudflare Worker прокси с защитой от спуфинга `X-Forwarded-For` | `+3 XP` | [`cloudflare-entry.ts`](cloudflare-entry.ts) |
| `[x]` | **Чистая Летопись:** Очистка истории Git от старых сессий и проверка Gitleaks | `+2 XP` | [`docs/git-history-secret-remediation.md`](docs/git-history-secret-remediation.md) |

#### Побочные квесты (Side Quests — Продуктовый рост и UX из аудита)

| Статус | Квест | Сложность | Описание и ценность для игрока (водителя) |
| :---: | :--- | :---: | :--- |
| `[x]` | **Пробуждение Холодного Старта** | `★☆☆` | Полноэкранный мобильный режим без фейковой рамки `9:41`, кнопка «Посмотреть демо-авто» и 1-тап доступ к AI и сканеру СТО |
| `[x]` | **Аудитор СТО (Виральный Хит)** | `★★☆` | Проверка сметы/заказ-наряда через AI: поиск навязанных работ, расхождений сумм, вопросы мастеру и копирование карточки разбора ([`src/utils/serviceEstimateAudit.ts`](src/utils/serviceEstimateAudit.ts)) |
| `[x]` | **Оракул NHTSA и VIN-декодер** | `★★☆` | Бесплатная интеграция с NHTSA API: расшифровка VIN и проверка отзывных кампаний Recalls ([`server/nhtsa.ts`](server/nhtsa.ts)) |
| `[x]` | **Сколько реально жрёт авто** | `★☆☆` | Виральная карточка стоимости 1 км и итогов владения с копированием в 1 тап для TikTok/Telegram ([`src/utils/ownershipSummaryCard.ts`](src/utils/ownershipSummaryCard.ts)) |
| `[ ]` | **Библиотека Топ-50 Мануалов** | `★★★` | Наполнение [`src/catalog/ingestedKnowledge.ts`](src/catalog/ingestedKnowledge.ts) проверенными выдержками и регламентами ТО для топ-50 моделей |
| `[ ]` | **Публичная Сервисная Книжка** | `★★☆` | Короткая read-only ссылка на историю обслуживания авто для объявлений о продаже (Авито / Auto.ru / Дром) |

#### Рейд-боссы перед релизом (Boss Fights — Внешние гейты `9 XP`)

* `[ ]` **Босс 1: Почтовый Гонец** — независимый live-smoke доставки email-кодов в реальный почтовый ящик (`+2 XP`).
* `[ ]` **Босс 2: Экзаменатор Документов** — прогон 30+ обезличенных реальных документов с эталонной разметкой (ground truth) и smoke на физических iOS/Android устройствах (`+3 XP`).
* `[ ]` **Босс 3: Хранитель Архивов** — письменное подтверждение происхождения legacy-данных, OEM-источников и ответа GitHub Support по старым PR (`+2 XP`).
* `[ ]` **Босс 4: Дозор 48 Часов** — 48-часовое окно наблюдения в production (`5xx < 1%`, `p95 <= 2s`, бюджет `<= 50 SGD`) и финальный вердикт `GO` (`+2 XP`).

---

## Архитектура системы

```mermaid
flowchart LR
    subgraph Client["Клиент (Web & Mobile PWA)"]
        UI["React 19 + Tailwind 4<br/>WebApp / MobileApp / 3D Viewer"]
        Local["LocalStorage Cache &<br/>Tesseract.js Fallback"]
    end

    subgraph Edge["Cloudflare Edge"]
        CW["Cloudflare Worker<br/>(garageai-1-0 + Static Assets)"]
    end

    subgraph GCP["Google Cloud Platform (europe-west1 / eu)"]
        API["Cloud Run: Express API<br/>(server.ts)"]
        DB[("Cloud SQL:<br/>PostgreSQL 16")]
        AG["Cloud Run: Private Agents<br/>(FastAPI + GenAI SDK)"]
        AI["Vertex AI Gemini /<br/>Document AI / OpenRouter"]
    end

    UI <-->|"HTTPS Same-Origin"| CW
    UI <--> Local
    CW <-->|"Proxy /api/* + CF-Connecting-IP"| API
    API <-->|"Unix Socket + Optimistic Lock"| DB
    API <-->|"OIDC + Shared Token"| AG
    API <--> AI
    AG <--> AI
```

* **Web/API:** Cloudflare Worker + Cloud Run + PostgreSQL/Cloud SQL.
* **Private agents:** Cloud Run revision `garageai-agents-00061-jus`, 100% production traffic, Python image собирается из [`agents_service/Dockerfile`](agents_service/Dockerfile); Vertex smoke подтверждён через `eu`, paid-agent allowlist пуст.
* **CI:** TypeScript, production build, PostgreSQL integration/smoke, Python audit и secret scanning проходят на `main`; текущая ветка проходит 35 тестовых файлов.
* **Безопасность:** `HttpOnly`-сессии, CSRF-защита, rate limits, tenant isolation, fail-closed production storage guard и секреты вне frontend.

Открытые задачи приёмки перечислены в [issue #52](https://github.com/AlEX91udemy/GarageAI_1.0/issues/52) и [release evidence](docs/release-evidence-2026-11-14.md). Сверка workspace/deployed состояния и готовые формы приёмки находятся в [release reconciliation](docs/release-reconciliation-2026-11-20.md). См. также [план готовности](tasks/project-readiness-plan-2026-11-14.md).

## Ключевые возможности

* карточки автомобилей с VIN, пробегом, фотографиями и 3D-моделями;
* история сервисных работ, расходы на обслуживание и автоматическое обновление пробега;
* учёт топлива, расчёт расхода и статистика затрат;
* склад запчастей с остатками, совместимостью и списанием при установке;
* задачи «To-Fix», заводские регламенты ТО, напоминания и этапы тюнинга;
* резервное копирование и восстановление данных с проверкой ссылок между записями;
* AI-сканирование чеков и документов через Google Gemini, Google Document AI или OpenRouter;
* локальный OCR на Tesseract.js с русским и английским языками, подготовкой изображений и ограничением размера входных файлов;
* мобильный сканер штрихкодов, QR-кодов деталей и VIN.

### Что сделано в последнем release

* Исправлен Cloud Build trigger private-agent: production теперь собирает Python-сервис из `agents_service/Dockerfile`, а не корневой Node/Express image.
* Развёрнута и проверена revision `garageai-agents-00053-v8c`; старый runtime guard больше не приводит к падению сервиса при корректном production image.
* Завершены PostgreSQL migration, persistence и HTTP integration checks, включая tenant isolation, сессии, импорт legacy JSON и restore rehearsal.
* Завершены строгая TypeScript-проверка, production build, catalog audit, Python dependency audit и secret scanning в GitHub Actions.
* Исправлены синхронизация гаража, списание деталей при обслуживании, backup/import в рамках текущего аккаунта, генерация ID через `crypto.randomUUID()` и мобильные расчёты.
* Добавлена безопасная конфигурация AI-моделей через окружение, гибридный OCR с Gemini/Document AI и локальный Tesseract fallback.
* Production health contract подтверждён для apex-домена и Cloudflare Worker; неавторизованный доступ к защищённым данным возвращает 401.

Сканер чеков извлекает продавца, дату, итоговую сумму, топливо, работы и запчасти. Результат перед сохранением можно проверить и отредактировать. Для документов доступны облачный OCR и локальный резервный проход; качество зависит от модели, освещения и качества фотографии.

Сервер поддерживает локальное атомарное JSON-хранилище для разработки и PostgreSQL для развёртывания с несколькими экземплярами. В PostgreSQL хранятся пользователи, гаражи с оптимистичной проверкой версий и серверные сессии; включение production-режима защищено флагом `GARAGE_POSTGRES_READY`. Перед реальным трафиком обязательны dry-run и импорт старых JSON-данных, проверенная резервная копия и восстановление, а также тесты изоляции пользователей и сессий. Инструкции: [`docs/postgres-persistence-migration.md`](docs/postgres-persistence-migration.md) и [`docs/cloud-run-deployment.md`](docs/cloud-run-deployment.md).

## Выполненные работы (октябрь 2026)

* Убран обязательный экран входа при запуске: веб-приложение открывает гараж напрямую.
* Веб-режим использует локально сохранённые данные, если API недоступен или требует входа.
* Удалён дублирующий блок «Синхронизация аккаунта» с формой входа и регистрации из мобильного профиля. Статус аккаунта и остальные действия профиля сохранены.
* Исправлена работа настроек гаража: единицы расстояния и топлива, валюта, уведомления и выбранная цветовая схема сохраняются; варианты Dark Racing, Carbon Black и OLED Midnight применяются к приложению.
* Исправлено обновление service worker-кэша; при открытии локального файла file-протокола выполняется переход на серверный адрес localhost:3000.
* Исправлены дублирующиеся обработчики в настройках и контракт рендера моделей каталога.

Проверки последнего цикла: `npm run lint` — успешно; `npm test` — 35 файлов и 197 тестов успешно; `npm run build` — успешно. Тестовое окружение выводит сообщения об отказе API-запросов к localhost:3000, но все тесты завершаются успешно.

### Краткий анализ сканирования и OCR

Для проверки камеры и распознавания выполнен прогон 50 чеков и 100 документов из открытых наборов данных через OpenRouter с моделью `google/gemini-2.5-flash`. По чекам корректно распознано 189 из 200 проверяемых полей (94,5%); успешный JSON получен для всех 50 образцов. По документам совпало 9 665 из 15 662 значимых слов (61,71%); JSON разобран в 99 из 100 случаев. Все 150 запросов получили HTTP 200. Фактическая стоимость прогона составила около $0,1013.

На том же наборе из 100 документов предыдущая модель `google/gemini-2.5-flash-lite` показала 40,68% совпадения текста; прирост составил около 21 процентного пункта. `gemini-2.5-flash` показывает лучшие результаты на этих тестах, но при более высокой стоимости. Для документов сохраняется рекомендация проверять распознанные данные перед сохранением. Подробный отчёт: `artifacts/ocr-benchmark-report.json`; сценарий проверки: `scripts/ocr-benchmark.mjs`.

Дополнительно сравнили три модели на одинаковых 20 документах: `google/gemini-2.5-flash` — 60,60% совпадения слов, `qwen/qwen3-vl-235b-a22b-instruct` — 60,30%, `google/gemini-2.5-pro` — 42,35%. Pro стоила около $0,34 за 20 страниц, поэтому для OCR невыгодна. Бесплатная `dots-studio/dots-3-note-preview:free` не завершила пробный запуск. Ни одна проверенная модель не подтвердила цель 90%; для дальнейшего роста нужны улучшение/разбиение изображения и отдельный OCR-движок либо тест на документном датасете с полноценной OCR-разметкой. Сравнение: `artifacts/document-model-comparison.json`; сценарий: `scripts/compare-document-models.mjs`.

### Гибридный OCR Google Document AI + Gemini

Для документов `scripts/ocr-benchmark.mjs` поддерживает гибридный режим: Google Cloud Document AI сначала извлекает полный оптический текст страницы (`document.text`), после чего Gemini через OpenRouter получает изображение и этот текст для структурированного JSON-ответа. Если Google credentials, процессор или права недоступны, сценарий автоматически использует JPEG-тайлы и OpenRouter без остановки бенчмарка. Чеки продолжают обрабатываться через текущий маршрут OpenRouter.

Для включения Google Document AI задайте в `.env`:

```text
GOOGLE_CLOUD_PROJECT=garageai-512320
DOCUMENT_AI_LOCATION=eu
DOCUMENT_AI_OCR_PROCESSOR_ID=<id OCR-процессора>
DOCUMENT_AI_RECEIPT_PROCESSOR_ID=<id процессора чеков, опционально>
```

Авторизуйте Application Default Credentials под аккаунтом Google Cloud, которому выдана роль `Document AI API User` (`roles/documentai.apiUser`):

```powershell
gcloud auth application-default login
```

Если `gcloud` не добавлен в `PATH`, используйте полный путь к `gcloud.cmd`, например:

```powershell
& "D:\Users\user\AppData\Local\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd" auth application-default login
```

API включается для проекта командой:

```powershell
gcloud services enable documentai.googleapis.com --project=garageai-512320
```

Короткий прогон на 10 чеках и 10 документах:

```powershell
# Не отключайте проверку TLS-сертификатов. При TLS-ошибках исправьте цепочку доверия/настройки прокси.
$env:BENCH_RECEIPT_LIMIT="10"
$env:BENCH_DOCUMENT_LIMIT="10"
node scripts\ocr-benchmark.mjs
```

Отчёт сохраняется в `artifacts/ocr-benchmark-report.json`. Последний проверенный прогон на 10 чеках и 10 документах дал 95% по полям чеков (`38/40`) и следующие метрики FUNSD:

| Режим | Совпадение слов | WER | CER |
| --- | ---: | ---: | ---: |
| `geminiOnly` | 59,75% | 0,62 | 0,42 |
| `hybrid` (Document AI `document.text` + Gemini) | 59,62% | 0,62 | 0,43 |
| `rawDocumentAi` | 59,42% | 0,64 | 0,45 |
| `tesseractFallback` | 34,95% | 0,79 | 0,61 |

В этом прогоне все 10 запросов к OpenRouter получили HTTP 200 и были разобраны как JSON. Ошибочные запуски Google Document AI исключаются из агрегата `rawDocumentAi`, а их `status` и `error` сохраняются в телеметрии каждого документа. Tesseract Worker завершается через `try/finally`.

#### Эксперимент со структурированным контекстом

В отдельной ветке `experiment/structured-hybrid` проверен режим `hybridStructured`: строки Document AI группируются по страницам и колонкам, сортируются по координатам и передаются Gemini как JSON-layout. На той же выборке он дал 59,55%, то есть не превысил `geminiOnly`. Эксперимент сохранён коммитом `e03230a` и не включён в production или основную ветку.

#### Form Parser R&D

Для извлечения бизнес-полей (VIN, госномер, даты и суммы) планируется отдельный процессор Form Parser. Он подключается только после задания `DOCUMENT_AI_FORM_PROCESSOR_ID` в регионе `eu`:

```text
DOCUMENT_AI_LOCATION=eu
DOCUMENT_AI_FORM_PROCESSOR_ID=<id Form Parser>
```

Будущий benchmark будет сравнивать пары «ключ-значение», confidence и fallback на текущий OCR + Gemini. Эти показатели не смешиваются с FUNSD word-accuracy и не считаются подтверждёнными до отдельного прогона.

### Публикация frontend через Cloudflare

#### Статус на 08.11.2026

- Email-code authentication реализована и проверена локальными тестами. В production `RESEND_API_KEY`, `EMAIL_FROM` и `EMAIL_CODE_SECRET` хранятся вне frontend и Cloudflare Assets.
- Cloudflare Worker `garageai-1-0` проксирует API на canary Cloud Run `garageai-web-canary` в проекте `garage-ai-512223`. Для canary зафиксированы проверки health, регистрации, защищённых маршрутов и tenant isolation.
- Cloud SQL schema version 2, Secret Manager, отдельный runtime service account и backup/PITR настроены. Импорт legacy-данных, PostgreSQL preflight, smoke-проверки и restore rehearsal выполнены 11.11.2026; источник legacy bundle из рабочего окружения всё ещё требует независимого подтверждения.
- Production email-code request успешно прошёл 12.11.2026. До публичного релиза остаются реальная проверка доставки в inbox и задокументированное окно наблюдения canary.
- Предыдущий Cloud Run сервис `garage-ai` сохранён для rollback. Нельзя обходить production gate через `GARAGE_ALLOW_EPHEMERAL_STORAGE=true`.
- Подробный журнал текущего развёртывания: [`docs/cloud-deployment-status-2026-11-08.md`](docs/cloud-deployment-status-2026-11-08.md).

#### Email-code authentication

Для регистрации можно указать email, после чего пользователь выбирает вход по одноразовому коду в `AuthGate`. API маршруты: `POST /api/auth/email/request` и `POST /api/auth/email/verify` (также поддерживаются варианты с суффиксом `-code`). Код действует 10 минут, имеет ограничение попыток и rate limits по IP/email. Ответ запроса кода не раскрывает наличие аккаунта.

Локальные переменные: `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_CODE_SECRET`. В Cloud Run их следует хранить в Secret Manager. Не логируйте код, ключ Resend или содержимое писем.

Проект подготовлен к схеме «Cloudflare Worker + Assets для frontend и Cloud Run для Node/Express API». Worker проксирует запросы `/api/*` на Cloud Run через переменную `API_ORIGIN`, поэтому HttpOnly-сессии и CSRF остаются same-origin для браузера.

```powershell
npm run build
npx wrangler login
npx wrangler secret put API_ORIGIN
npm run cloudflare:deploy
```

В `API_ORIGIN` укажите полный HTTPS-адрес развёрнутого Node/Express API Cloud Run. Ключи Gemini, OpenRouter, Document AI и service account не добавляйте в Cloudflare Assets или клиентский код: они должны оставаться переменными окружения API-сервиса.

Для Cloud Run задайте `TRUSTED_PROXY_HOPS=1`, поскольку перед приложением стоит один доверенный reverse proxy. Значение по умолчанию — `0`, чтобы при прямом доступе к Express клиент не мог подделывать IP через `X-Forwarded-For`.

#### Настройки Cloudflare Workers Builds

Если Worker подключён к GitHub через **Settings → Builds**, задайте:

- **Root directory:** пустое поле (корень репозитория, где лежит `wrangler.jsonc`).
- **Build command:** `npm run build`.
- **Deploy command:** `npx --yes wrangler@4.152.0 deploy`.
- **Worker name:** `garageai-1-0` — должен совпадать с полем `name` в `wrangler.jsonc`.

Не используйте `npm run cloudflare:deploy` как Build command: этот скрипт уже запускает сборку и `wrangler deploy`, после чего Workers Builds отдельно выполняет Deploy command. Для ручной публикации из терминала используйте команды выше из корня репозитория.

Если сборка продолжает падать, откройте **Deployments → View Build History → нужная сборка → Build logs**. Статус проверки в GitHub не содержит текст первичной ошибки, поэтому без этих логов нельзя надёжно определить, падает ли установка зависимостей, команда сборки, проверка Wrangler или авторизация Cloudflare.

Изолированный сценарий `scripts/form-parser-benchmark.mjs` уже подготовлен. Он использует 10 чеков SROIE по умолчанию, сохраняет пары `fieldName -> fieldValue`, confidence и совпадение с эталонными полями в `artifacts/form-parser-benchmark-report.json`. До создания процессора сценарий завершается без сетевого вызова со статусом `not_configured`:

```powershell
$env:FORM_BENCH_LIMIT="10"
node scripts\form-parser-benchmark.mjs
```

После создания Form Parser в GCP добавьте ID только в локальное окружение и повторите запуск:

```text
DOCUMENT_AI_LOCATION=eu
DOCUMENT_AI_FORM_PROCESSOR_ID=<id Form Parser>
```


## Каталог автомобилей

### 📊 База моделей
*   **200 моделей** автомобилей популярных на российском рынке
*   **55 базовых моделей** с детальными поколениями, техническими характеристиками и рекомендациями по ТО
*   **145 популярных моделей** российского рынка с указанием доступных типов кузова

### 🎯 Умная фильтрация типов кузова
*   При выборе модели автомобиля автоматически фильтруются только доступные типы кузова
*   Например, Lada 2107 доступна только как седан, а Kalina — в вариантах хэтчбек, седан и универсал
*   Автоматическое переключение на совместимое поколение при выборе несовместимого типа кузова

### 🚗 Структура каталога
*   `src/carCatalog.ts` — базовый каталог с детальными спецификациями
*   `src/popularCarModels.ts` — дополнительные популярные модели с типами кузова
*   `src/components/CarCascadeSelector.tsx` — UI компонент с динамической фильтрацией
*   Все модели протестированы, дубликаты исключены


## История аудита и исправлений

В рамках последнего цикла разработки был проведён полный аудит кодовой базы и внедрены критические исправления. Ниже описаны основные этапы работы.

### 1. Аудит кодовой базы
*   **Анализ инфраструктуры:** Проверка конфигурации Vite, TypeScript (`tsconfig.json`), переменных окружения (`.env.example`) и серверной логики (`server.ts`).
*   **Проверка управления состоянием:** Ревизия синхронизации React-состояния (`src/App.tsx`) с бэкендом (API), включая списки запчастей, задачи "To-Fix" и этапы тюнинга.
*   **Безопасность:** Поиск уязвимостей в аутентификации и утечек данных в UI.

### 2. Выявленные и исправленные проблемы

#### 🔴 Критические исправления (Backend & Security)
*   **Конфигурация Gemini:** Убраны захардкоженные имена моделей в `server.ts`. Теперь версия модели управляется через переменную окружения `GEMINI_MODEL` в `.env`.
*   **Резервное копирование:** Экспорт, импорт и сброс в `DataSyncBackupModal.tsx` работают в рамках текущего авторизованного аккаунта. Сервер проверяет сессию и изоляцию владельца для каждой операции.
*   **Синхронизация данных:** Исправлена потеря данных при перезагрузке страницы.
    *   Добавлена загрузка этапов тюнинга (`tuningStages`) с сервера.
    *   Настроена отправка обновлений регламента ТО (OEM Schedule) на бэкенд.
    *   Реализовано сохранение статуса выполнения задач (`To-Fix`) в базе данных, а не только в локальном стейте.

#### 🟠 Исправления логики и UX (Frontend)
*   **Генерация ID:** Заменена ненадёжная генерация ID через `Date.now()` на `crypto.randomUUID()` для запчастей, задач и автомобилей (исключение коллизий).
*   **Модальные окна:** Устранено дублирование обработчиков `Escape` и конфликты фокуса (`useModalFocus`).
*   **Мобильная версия:** Заменены захардкоженные данные (расходы, последняя заправка) на реальные расчёты из состояния приложения (`HomeScreen.tsx`, `VehicleProfileScreen.tsx`).
*   **Учёт запчастей:** Исправлена логика списания деталей со склада при проведении ТО (`AddServiceModal.tsx`, `App.tsx`).

### 3. Версии и коммиты
*   `fix(audit): fix Gemini model config, OEM schedule sync, garage part IDs, modal focus and mobile stats` — Основной коммит с пакетом исправлений.
*   `fix(app): sync garage part deduction and backup import with backend` — Списание запчастей со склада и импорт бэкапа теперь синхронизируются с бэкендом (без потери записей других авто).
*   `chore: ignore AI Studio debug artifacts and temp media storage` — В `.gitignore` добавлены `artifacts/` и `.aistudio/`.
*   `chore: strict TS mode, prod build minification, manual vendor chunks, windows-compatible clean script` — Включён строгий режим TypeScript, минификация прод-сборки, vendor-чанки для `three`/`react`, Windows-совместимый `clean`-скрипт.
*   `fix: resolve duplicate Tuning API exports, type errors and legacy catalog nulls` — Устранены дублирующиеся экспорты Tuning API в `src/api.ts`, дублирование `totalExpenses` в `HomeScreen.tsx`, типизация `parseEngine` для nullable-лет в `src/catalog/database.ts`, а также использование несуществующих полей `partTitle`/`notes` в `TuningProjectView.tsx` (заменены на `title`/`description` из интерфейса `TuningStage`).

### 4. Результаты финальной валидации
*   **`npm run lint` (TypeScript, strict mode):** 0 ошибок.
*   **`npm test` (Vitest + Happy DOM):** 9 тестовых файлов пройдено, 66 тестов — 100% зелёный результат.

## Запуск проекта

**Требования:** Node.js 22 LTS и npm. Версия 22 используется в Docker и GitHub Actions.

1.  Установите зависимости:
    ```bash
    npm ci
    ```
2.  Создайте локальный файл окружения из безопасного шаблона:
    ```powershell
    Copy-Item .env.example .env
    npm run config:check
    ```

    Не коммитьте `.env`. Для локального старта ключи AI не обязательны: связанные функции останутся отключены. Для production задавайте секреты только через Secret Manager/настройки платформы.

3.  Настройте при необходимости переменные окружения в `.env`:
    *   `GEMINI_API_KEY` — ключ API Google Gemini.
    *   `GEMINI_MODEL` — (опционально) модель по умолчанию.
    *   `OPENROUTER_API_KEY` — общий резервный ключ OpenRouter.
    *   `OPENROUTER_RECEIPT_API_KEY` и `OPENROUTER_DOCUMENT_API_KEY` — отдельные ключи для чеков и документов; если не заданы, используется общий ключ.
    *   `OPENROUTER_RECEIPT_MODEL` и `OPENROUTER_DOCUMENT_MODEL` — модели для соответствующих сценариев.
    *   `GARAGE_DB_FILE` — (опционально) путь к изолированному JSON-хранилищу.

При первом запуске приложение открывает гараж в гостевом режиме без обязательного входа. Данные сохраняются локально; авторизация доступна из профиля для синхронизации с сервером. После входа каждый аккаунт получает свою сессию в HttpOnly cookie и отдельный гараж, данные разных аккаунтов не смешиваются. Исторические версии data/garage_store.json могут оставаться в истории Git; не используйте их как источник актуальных пользовательских данных. Перед импортом используйте только проверенную резервную копию и следуйте docs/postgres-persistence-migration.md.
4.  Запустите сервер разработки:
    ```bash
    npm run dev
    ```

## Проверка кода
*   **Конфигурация окружения:** `npm run config:check` — проверяет полноту `.env.example` и отсутствие credential defaults.
*   **Линтинг/Типизация:** `npm run lint` (TypeScript)
*   **Тесты:** `npm test` (Vitest)
*   **Production build:** `npm run build`
*   **Post-deploy health contract:** после release задайте `GARAGE_PUBLIC_URL=https://<ваш-домен>` и запустите `npm run release:verify-health`. Команда принимает только HTTPS и проверяет, что публичный health endpoint не раскрывает конфигурацию или tenant-данные.

