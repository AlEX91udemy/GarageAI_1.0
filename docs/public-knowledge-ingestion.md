# Наполнение базы автомобильных инструкций

GarageAI хранит не копии чужих руководств, а нормализованные выдержки, ссылки и provenance. Это позволяет показывать пользователю проверяемый источник и соблюдать условия доступа к документам.

## Приоритет источников

1. Официальное руководство производителя для конкретного рынка, года, двигателя и VIN.
2. Официальные сервисные бюллетени и документы дилера.
3. Государственные и независимые базы безопасности и отзывных кампаний.
4. Авторитетные технические каталоги для справочных характеристик.

В src/catalog/publicSources.ts хранится реестр точек входа. Перед публикацией нового фрагмента нужно добавить URL, издателя, тип источника, дату проверки, область действия и ограничение применимости.

Реестр не означает, что каждый URL является официальным руководством. Источник с типом technical_database или market используется только как справочный и не может один подтвердить заводской интервал или совместимость детали.

## Контракт импортируемого фрагмента

Импортируемый фрагмент должен содержать id, текст и metadata: заголовок, марку, модель, поколение, рынок, диапазон годов, двигатель, коробку, категорию, source, sourceType, sourceId и reviewedAt. Для каждого фрагмента сохраняйте раздел или страницу, HTTPS URL и SHA-256 оригинального файла. Проверка POST /api/knowledge/chunks/validate и загрузка data/knowledge_chunks.json отклоняют ссылку на страницу производителя без проверенного документа.

Не импортируйте документ целиком без проверки лицензии. Конфликтующие значения не объединяются автоматически: официальный документ получает приоритет, а спорный фрагмент остаётся provisional.

## Проверка перед публикацией

- подтвердить, что URL открывается и относится к заявленному издателю;
- проверить применимость к рынку, году, двигателю, коробке и кузову;
- сверить единицы измерения и интервалы;
- добавить тест на фильтрацию и provenance;
- для безопасности оставить понятный уровень риска и инструкцию прекратить эксплуатацию, если это требуется.

Если точное руководство не совпадает с профилем автомобиля, API возвращает общие или серийные советы с низкой или средней уверенностью и направляет пользователя к официальному документу. Проверенные выдержки применяются только при совпадении конфигурации.

## Отечественные марки

В реестр добавлены официальные точки входа LADA/АвтоВАЗ, УАЗ, ГАЗ, Москвич и Sollers. Для них действуют отдельные правила подбора руководства и проверки узлов после большого пробега. На дату 2026-11-14 HTTPS-проверка российских доменов из рабочего окружения завершилась ошибкой TLS, поэтому эти записи помечены network_unverified. Это ссылки для дальнейшего импорта, а не подтверждённые выдержки из PDF.

Перед публикацией конкретной инструкции нужно открыть страницу вручную, скачать разрешённый документ, записать его версию, страницу или раздел и SHA-256 хеш. Только после этого фрагмент можно добавить через валидатор импорта.

## Актуализация источников в приложении

GET /api/knowledge/sources отдаёт реестр источников и последние статусы проверки. Авторизованный пользователь может вызвать POST /api/knowledge/sources/refresh: сервер проверяет доступность ссылок методом HEAD, сохраняет время проверки в памяти процесса и возвращает статусы reachable, http_error или network_error. Эта операция проверяет доступность страницы; она не скачивает документ и не изменяет подтверждённые фрагменты базы автоматически.

## Фактически загруженные материалы (обновлено 2026-12-15)

- 12 локальных PDF (исключены из Git):
  1. `data/manuals/nissan-x-trail-thailand-owner-manual-en.pdf` — Nissan X-Trail T32-A, Nissan Motor (Thailand), редакция 2014 года, рынок TH (`SHA-256: 00936a546890987087bcd85b6c66ef4217f6fda2ab88ef1c849099989d6513b9`; не соответствует X-Trail T31 2008).
  2. `data/manuals/nissan-x-trail-ht33-epower-2023-eur-en.pdf` — Nissan X-Trail HT33 e-POWER, Nissan Automotive Europe SAS, Aug 2023 (`OM23EN-HT33E1EUR`), рынок EU (`SHA-256: 93302f8782b8ac1fa4636104af4416a3c35e346db999186170069c77dd2f620d`).
  3. `data/manuals/mazda-cx-5-2016-us-owners-manual.pdf` — Mazda CX-5 KE, Mazda Motor Corporation / Mazda USA, Print 7 Dec 2016, рынок US (`SHA-256: 9c31b5be3ab549035affc540a12f677c7a17e4a32cc65b936fb689f44e84179a`).
  4. `data/manuals/mazda-cx-5-2021-us-owners-manual.pdf` — Mazda CX-5 KF, Mazda Motor Corporation / Mazda USA, Print 1 July 2020, рынок US (`SHA-256: 539bbe48c9e75f70bf5dc27bf0594e2dcc52a3fe4810925e2d0c9ef59390df54`).
  5. `data/manuals/hyundai-tucson-2022-us-owners-manual.pdf` — Hyundai Tucson NX4 2022, Hyundai Motor America, рынок US (`SHA-256: bda0ecc3b9cd7f7ceceb8ceefe0fcd08c74973ef4bb504389e0e6f2732611b2c`).
  6. `data/manuals/hyundai-tucson-2023-us-owners-manual.pdf` — Hyundai Tucson NX4 2023, Hyundai Motor America, рынок US (`SHA-256: 5b6911d31655aaedaef18cc17bd21cf8093b1f220472d1b4299fc1155f01a0a6`).
  7. `data/manuals/mazda-6-2021-us-owners-manual.pdf` — Mazda6 GJ/GL 2021, Mazda Motor Corporation / Mazda USA, рынок US (`SHA-256: 55c30dd964963db35c5c4c5fe2c33f5b3beee4fd22c2a7ecfc97b3ed48a99a89`).
  8. `data/manuals/nissan-murano-z52-2020-us-owners-manual.pdf` — Nissan Murano Z52-D 2020, Nissan North America (`OM20EA 0Z52U2`, Apr 2020), рынок US (`SHA-256: e57f2e79d23f3483b7926eb6b3d811e6de8cef2ce0c8bc941a1ee96d5eb31787`; URL: `https://www.nissanusa.com/content/dam/Nissan/us/manuals-and-guides/murano/2020/2020-nissan-murano-owner-manual.pdf`).
  9. `data/manuals/nissan-murano-z52-2023-us-owners-manual.pdf` — Nissan Murano Z52-D 2023, Nissan North America (`OM23EA 0Z52U1`, Oct 2022), рынок US (`SHA-256: c5dc2f628dfcd5ca4729adc7d0d56c6c807247457e782a91c35ffe32e446dfd5`; URL: `https://www.nissanusa.com/content/dam/Nissan/us/manuals-and-guides/murano/2023/2023-nissan-murano-owner-manual.pdf`).
  10. `data/manuals/mazda-cx-5-2023-us-owners-manual.pdf` — Mazda CX-5 KF 2023, Mazda Motor Corporation / Mazda USA (Print 1, April 2022), рынок US (`SHA-256: 0449c85f28dc129ba9f93f2e6d0020b48ee96e6af8fe467e33f3e6e92a244abb`; URL: `https://www.mazdausa.com/siteassets/pdf/owners-optimized/2023/cx-5/2023-cx-5-owners-manual.pdf`).
  11. `data/manuals/mazda-3-bm-2016-us-owners-manual.pdf` — Mazda3 BM 2016, Mazda Motor Corporation / Mazda USA (Print 3, Jan 2016), рынок US (`SHA-256: cd1cba83e76bfb9d15afba4dee16d69624588d2e0611ac9c408d140865f0708f`; URL: `https://www.mazdausa.com/siteassets/pdf/owners-optimized/2016/mazda3-4door/2016-mazda3-owners-manual.pdf`).
  12. `data/manuals/hyundai-tucson-tl-2020-us-owners-manual.pdf` — Hyundai Tucson TL 2020, Hyundai Motor America (Nu 2.0 GDI / Theta 2.4 GDI), рынок US (`SHA-256: 7afd3729c66a3cbe2cc4c717a2559415f09e70e1f6b17258290c18982e8d3790`; URL: `https://owners.hyundaiusa.com/content/dam/hyundai/us/myhyundai/manuals/glovebox-manual/2020/tucson/2020-Tucson-Owners-Manual.pdf`).
- 38 проверенных выдержек в `data/knowledge_chunks.json`: 5 для Nissan X-Trail T32-A (TH, 2014, MR20DD/CVT), 3 для Nissan X-Trail HT33 e-POWER (EU, 2023, 1.5 VC-Turbo e-POWER/Редуктор e-4ORCE), 3 для Nissan Murano Z52 (US, 2020, 3.5L V6 VQ35DE/CVT), 3 для Nissan Murano Z52 (US, 2023, 3.5L V6 VQ35DE/CVT), 3 для Mazda CX-5 KE (US, 2016, 2.0L SkyActiv-G/АКПП), 3 для Mazda CX-5 KF Рестайлинг (US, 2021, 2.5L SkyActiv-G/АКПП), 3 для Mazda CX-5 KF Рестайлинг (US, 2023, 2.5L SkyActiv-G/АКПП), 3 для Mazda 3 BM (US, 2016, 2.0L SkyActiv-G/АКПП), 3 для Hyundai Tucson TL (US, 2020, Nu 2.0 GDI G4NC/АКПП), 3 для Hyundai Tucson NX4 (US, 2022, Smartstream G4KN/АКПП), 3 для Hyundai Tucson NX4 (US, 2023, Smartstream G4KN/АКПП) и 3 для Mazda 6 GJ/GL (US, 2021, 2.5L SkyActiv-G/АКПП).
- 40 записей в `src/catalog/publicSources.ts` (12 с подтверждённым документом `document_verified`, остальные — точки входа/селекторы производителя или справочные базы без загруженного конкретного PDF).
- Ограничения по остальным порталам (проверено 2026-12-07): `www.toyota.com` открывает селектор, но CDN `assets.sipb.toyota.com` возвращает `HTTP 403` на прямую загрузку; `www.lada.ru/owners/manuals` возвращает WAF-блокировку (`Case Number: 1168405284`); `owners.kia.com` выдаёт зашифрованные сессионные ссылки на `kiatechinfo.com` с `session_expire.aspx`. Обход ограничений не выполнялся.
- T31 2008: официальное руководство нужного рынка и двигателя в текущем окружении не найдено. Сторонние копии Scribd, агрегаторов и платных сервис-мануалов не включались из-за неподтверждённого происхождения и прав использования.

Кнопка «Источники» в блоке советов запускает такую проверку вручную. Для production следует перенести статусы в PostgreSQL и добавить планировщик с ограничением частоты, чтобы регулярная актуализация не создавала лишний трафик и не обходила правила сайтов.
