# WCB Sites CMS: инвентарь контента worldcashbox.ru

- Статус: Discovery baseline v0
- Дата: 2026-09-15
- Источник: текущий checkout `internal/sites/worldcashbox`
- Связанный manifest: [worldcashbox manifest v0](sites-cms-worldcashbox-manifest-v0.md)

## Граница инвентаря

В checkout найдено 38 публичных `app/**/page.tsx` вне `/admin`. В scope входят их тексты, изображения, SEO, FAQ, CTA и заранее предусмотренные списки. Не входят API routes, admin UI, executable code, CSS/layout, логика фильтров/форм и создание новых URL.

Динамические статьи остаются канонически в Content Hub. CMS может публиковать их read-only projection, но не становится редактором оригинала.

## Семейства страниц

| Семейство | Routes | Текущий источник | Перенос в CMS |
|---|---|---|---|
| Главная | `/` | Композиция компонентов; большая часть copy/media hardcoded в самих компонентах | `home@1`: фиксированные hero, gallery, products intro, services, business types, advantages, partners, TS ПИоТ, FAQ/CTA slots |
| Компания и контакты | `/about`, `/contacts` | Большие JSX-страницы; контакты также повторяются в footer и SEO data | `standard_page@1` плюс общие `site_settings@1`; layout и карта остаются кодом |
| Юридическая | `/privacy` | JSX | `standard_page@1`; только разрешённый rich text и SEO |
| Бизнес-лендинги | `/business/restaurant`, `/business/retail`, `/business/services` | Три близких, но отдельных JSX-файла | `business_landing@1`; общий renderer после parity-проверки |
| Каталог-хабы | `/catalog`, `/oborudovaniekatalog` | Короткие wrappers над существующими компонентами | `catalog_hub@1`; routes сохраняются отдельно, даже если содержание пересекается |
| Типовые категории | `/catalog/acquiring`, `/catalog/banknote`, `/catalog/denezhnyiyaschik`, `/catalog/fiscalnyeregistratory`, `/catalog/onlainkassy`, `/catalog/posoborudovaniye`, `/catalog/printerchekov`, `/catalog/raskhodnyematerialy`, `/catalog/scales`, `/catalog/sistemyvyzovapersonala`, `/catalog/skaneryshtrikhkoda` | `CATALOG_PAGE_CONFIG` + общий `renderCatalogCategoryPage()` | `catalog_category@1`; лучший существующий migration seam |
| Особые категории | `/catalog/izmeneniya`, `/catalog/pricecheckers`, `/catalog/printers-etiketok`, `/catalog/rfid`, `/catalog/skanery`, `/catalog/tsd` | Bespoke JSX по 129–208 строк | route-specific manifests сначала; объединять только после доказанного совпадения |
| Карточка товара | `/products/[id]` | Products data + общий renderer | `product_presentation@1`; цена/остаток остаются ERP projection |
| Услуги и решения | `/services`, `/spisokuslug`, `/avtomatizatsciaobshepita`, `/datamobile`, `/gotovye-komplekty`, `/programmnoeobespechenie`, `/ts-piot`, `/videonabludenie` | Смешение wrappers и bespoke JSX до 512 строк | `solution_landing@1` для совпадающих структур, иначе route-specific fixed manifest |
| Акции | `/promotions` | Promotions data/API + page-level copy | `promotion@1` для записей и `promotions_index@1` для оболочки страницы |
| Блог | `/blog`, `/blog/[slug]` | Hub/articles и renderer | Index copy/SEO можно хранить в CMS; статья остаётся Hub-owned read-only projection |

## Главная страница: component inventory

| Слот | Текущий компонент | Что редактируется | Что остаётся кодом |
|---|---|---|---|
| `hero` | `Hero.tsx` | eyebrow, H1, lead, CTA labels/links, foreground/background media, alt | animation, responsive composition, button behavior |
| `hero_gallery` | `HeroGallery.tsx` | media items и alt в пределах фиксированного лимита | gallery behavior и layout |
| `products_intro` | `ProductsCatalog.tsx` | заголовок, описание, CTA/empty copy | filters, product query, cards, interaction |
| `services` | `Services.tsx` | section copy и заранее заданные service cards | card layout, icons allowlist |
| `business_types` | `BusinessTypes.tsx` | section copy/cards/media | composition и interaction |
| `advantages` | `Advantages.tsx` | факты, подписи, допустимые icon keys | layout/animation |
| `partners` | `Partners.tsx` | логотипы, alt, links | carousel/grid behavior |
| `promotions` | `News.tsx` | записи `promotion` | fetch/state/UI logic |
| `ts_piot` | `TsPiotSection.tsx` | copy, image, CTA | component/layout |
| `blog_preview` | blog preview component | заголовок/CTA оболочки; статьи Hub-owned | article selection/query unless separately specified |
| `faq` | page SEO/FAQ data | question/answer records | accordion behavior/schema output |

Порядок этих слотов фиксирован в `home@1`. CMS не предоставляет команды add/remove/reorder section.

## Глобальный контент

`site_settings@1` должен устранить дублирование следующих значений:

- бренд и canonical site identity;
- телефон и display phone;
- email;
- полный адрес и часы работы;
- основные CTA labels/targets;
- footer contact copy и ecosystem links;
- default social/OG image;
- legal organization details, если они выводятся renderer'ом.

Навигация v1 имеет фиксированный набор keys, href и порядок. Редактируются label и accessibility text; изменение route/order остаётся code change.

## SEO и URL

`lib/seo/pages.ts` — полезный migration source для title, description, FAQ и structured content, но не будущий write-owner. После cutover CMS владеет SEO-полями, а renderer строит metadata/schema из release snapshot.

Legacy routes сохраняются буквально. В частности, CMS не переименовывает и не сливает:

- `/avtomatizatsciaobshepita`;
- `/services` и `/spisokuslug`;
- `/catalog` и `/oborudovaniekatalog`.

Исправление slug требует отдельного redirect/canonical/analytics плана и не является побочным эффектом миграции контента.

## Каталог и СБИС

| Поля | Owner | Правило |
|---|---|---|
| External/product/warehouse IDs | СБИС | read-only mapping |
| Цена, остаток, freshness | СБИС | CMS показывает состояние, но не редактирует |
| Витринное название, описание, характеристики, изображения, SEO, visibility/order | CMS | последующий импорт не перезаписывает |
| Категория/подкатегория | CMS | СБИС/rule может предложить mapping; применение требует подтверждения; подтверждённое значение не меняется скрыто |

## Медиа baseline

Текущий checkout содержит около 1 398 изображений общим объёмом 398,21 MB. По content hash это около 986 уникальных файлов и 265,30 MB; потенциальная экономия от exact deduplication — около 132,91 MB.

Это измерение checkout, а не полный production backup. Перед миграцией требуется экспорт с checksum manifest. Для планирования `worldcashbox` резервируется 1–2 GB начального object storage с учётом оригиналов, variants, revisions и rollback window.

## Основные риски миграции

| Риск | Контроль |
|---|---|
| Контент распределён между JSX, component constants, JSON и SEO maps | manifest-by-route + field-level inventory перед каждым batch |
| Один факт или контакт продублирован в нескольких местах | сначала `site_settings`, затем запрет локальных fallback после cutover |
| Рефакторинг меняет внешний вид вместе с источником данных | before/after screenshots на desktop/mobile и DOM/metadata assertions |
| Bespoke page насильно приводится к слишком общей schema | route-specific manifest допустим в v1 |
| Legacy URL «исправляется» без SEO-плана | routes/href locked в manifest |
| Прямая запись JSON создаёт partial state | только immutable release и atomic activation |
| Импорт СБИС возвращает старую категорию | category CMS-owned; importer создаёт proposal/conflict |
| Asset удалён, но нужен старому release | immutable URL и reference-aware retention |
| Динамический Hub content становится редактируемой копией | read-only projection и deep-link к owner |

## Migration batches

1. `site_settings`, navigation labels, footer и общие SEO defaults.
2. Главная страница целиком через `home@1`.
3. `about`, `contacts`, `privacy`.
4. Business landings.
5. Catalog hubs и типовые category pages.
6. Особые catalog pages.
7. Services/solution landings.
8. Promotions index и promotion records.
9. Blog index; проверка Hub projection для article pages.
10. Product presentation, category proposal flow и catalog cutover.

Каждый batch проходит preview, visual/SEO parity, publish acknowledgement и rollback. Последовательность поставки не уменьшает утверждённый продуктовый scope всех существующих страниц.

## Definition of Done инвентаризации

- Все 38 public routes сопоставлены manifest family или route-specific schema.
- Для каждого поля указан owner и migration source.
- Hardcoded text/media не остаётся вне списка осознанных code-owned исключений.
- Повторяющиеся факты вынесены в `site_settings`, а не копируются между page entries.
- Routes и structural slots помечены locked.
- Для каждого batch заданы preview, parity, reconciliation и rollback checks.
