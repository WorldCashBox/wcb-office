# WCB Sites: renderer manifest `worldcashbox@1`

- Статус: Contract draft v0
- Дата: 2026-09-15
- Site key: `worldcashbox`
- Renderer contract: `worldcashbox@1`
- Инвентарь: [worldcashbox content inventory](sites-cms-worldcashbox-content-inventory.md)

## Назначение

Manifest определяет, какие данные CMS имеет право передать существующему renderer. Он не описывает layout и не является page builder. Неизвестный content type, schema version, section key или поле блокирует release.

## Общий envelope записи

```json
{
  "content_type": "page.home",
  "entry_key": "route:/",
  "schema_version": 1,
  "payload": {},
  "payload_checksum": "sha256:..."
}
```

Инварианты:

- `entry_key` страницы привязан к существующему route;
- route, template, section order и component type не редактируются;
- все ссылки на media используют immutable `asset_id` + version/checksum;
- rich text хранится как ограниченная структурированная модель, не arbitrary HTML/JS;
- локальные значения сайта допустимы как миграционный fallback, но после cutover не становятся вторым write-owner.

## Переиспользуемые типы полей

| Тип | Поля / ограничения |
|---|---|
| `seo@1` | `title`, `description`, `og_asset`, optional `robots`; canonical route locked |
| `hero@1` | `eyebrow`, `title`, `accent`, `lead`, `primary_cta`, optional `secondary_cta`, media refs/alt |
| `cta@1` | `label`, `target`; target только `https`, `mailto`, `tel` или существующий internal route |
| `media_ref@1` | `asset_id`, `version`, `alt`, optional `caption`, `focal_point`; URL не вводится вручную для managed asset |
| `rich_text@1` | paragraphs, lists, emphasis, safe links; без script/style/iframe и произвольных attributes |
| `faq_item@1` | stable item key, `question`, structured `answer` |
| `card@1` | stable item key, title, description, optional allowlisted icon/media, locked target unless schema разрешает |

## Content types

### `site_settings@1`

Одна запись `site:global`:

```text
brand_name
phone.e164 / phone.display
email
address.country / region / locality / street / office / postal_code
business_hours[]
default_cta
default_og_asset
footer.contact_copy
footer.ecosystem_links[]
legal.organization_name / identifiers
```

`site_key`, domains, environment и canonical origin приходят из platform site registry и в CMS entry не редактируются.

### `navigation@1`

Одна запись на navigation surface. Item keys, href и порядок объявлены renderer manifest. Редактируются `label`, optional `short_label` и `aria_label`. Add/remove/reorder запрещены.

### `page.home@1`

Одна запись `route:/`. Фиксированный порядок slots:

```text
seo
hero
hero_gallery
products_intro
services
business_types
advantages
partners
promotions_intro
ts_piot
blog_preview_intro
faq
final_cta
```

Для repeaters manifest задаёт min/max и стабильные item keys. Пользователь меняет содержимое существующих cards; возможность добавить запись допускается только для `hero_gallery`, `partners` и `faq` в установленных пределах. Перестановка section slots запрещена.

### `page.standard@1`

Routes: `/about`, `/contacts`, `/privacy`.

Slots: `seo`, `hero`, `intro`, `content_sections[]`, optional `facts`, optional `media`, optional `faq`, optional `final_cta`. Набор section keys и их порядок фиксируются отдельно для каждого route instance; редактор не меняет тип секции.

### `page.business_landing@1`

Routes: `/business/restaurant`, `/business/retail`, `/business/services`.

Slots: `seo`, `hero`, `pain_points`, `solution`, `features`, `recommended_products`, `steps`, `faq`, `final_cta`. Product references выбираются по стабильному product key; карточка товара не копируется в page payload.

### `page.catalog_hub@1`

Routes: `/catalog`, `/oborudovaniekatalog`.

Slots: `seo`, `hero`, `intro`, `category_refs`, `featured_product_refs`, `help_cta`. Route identity и category targets locked.

### `page.catalog_category@1`

Типовые routes из `CATALOG_PAGE_CONFIG`.

```text
seo
title
subtitle
search_placeholder
empty_state
order_message
order_product_label
intro_rich_text
faq
final_cta
```

`category_key`, filter behavior, `variant`, route и `geoRouteKey` code-owned. CMS не может подменить category filter текстовым полем.

### `page.solution_landing@1`

Применяется только после структурной сверки конкретного route. Slots: `seo`, `hero`, `audience`, `benefits`, `features`, `deliverables`, `steps`, `product_refs`, `faq`, `final_cta`.

Routes, не прошедшие сверку, используют `page.special.<route_key>@1` с тем же набором общих field types, но собственным фиксированным списком slots. Это предпочтительнее ложной универсализации.

### `page.promotions_index@1` и `promotion@1`

Index entry владеет SEO, intro, empty state и final CTA. Каждая акция — отдельная запись с title, summary, body, date interval, terms, CTA, media и visibility. Архивирование не удаляет asset/revision из старого release.

### `page.blog_index@1` и `hub_article_projection@1`

CMS владеет только оболочкой `/blog`: SEO, intro, filters labels, empty state и CTA. Article projection содержит Hub post/version reference и опубликованный snapshot, помечен read-only; edit ведёт в Hub.

### `category@1` и `product_presentation@1`

`category@1`: stable key, CMS-owned display name, parent reference, description, media, SEO, visibility, merchandising order. Proposal от СБИС хранится отдельно и не является текущим значением.

`product_presentation@1`: stable mapping key, витринное название, descriptions, specs, gallery, SEO, visibility, related products, category reference. Price/stock/external IDs приходят read-only ERP projection и не входят в editable payload.

## Route map v0

| Manifest | Routes |
|---|---|
| `page.home@1` | `/` |
| `page.standard@1` | `/about`, `/contacts`, `/privacy` |
| `page.business_landing@1` | `/business/restaurant`, `/business/retail`, `/business/services` |
| `page.catalog_hub@1` | `/catalog`, `/oborudovaniekatalog` |
| `page.catalog_category@1` | `/catalog/acquiring`, `/catalog/banknote`, `/catalog/denezhnyiyaschik`, `/catalog/fiscalnyeregistratory`, `/catalog/onlainkassy`, `/catalog/posoborudovaniye`, `/catalog/printerchekov`, `/catalog/raskhodnyematerialy`, `/catalog/scales`, `/catalog/sistemyvyzovapersonala`, `/catalog/skaneryshtrikhkoda` |
| route-specific special category | `/catalog/izmeneniya`, `/catalog/pricecheckers`, `/catalog/printers-etiketok`, `/catalog/rfid`, `/catalog/skanery`, `/catalog/tsd` |
| `page.solution_landing@1` или route-specific после сверки | `/avtomatizatsciaobshepita`, `/datamobile`, `/gotovye-komplekty`, `/programmnoeobespechenie`, `/spisokuslug`, `/ts-piot`, `/videonabludenie` |
| route wrapper/settings | `/services` |
| `page.promotions_index@1` | `/promotions` |
| `page.blog_index@1` | `/blog` |
| `hub_article_projection@1` | `/blog/[slug]` |
| `product_presentation@1` + ERP projection | `/products/[id]` |

## Structural locks

CMS v1 обязательно отклоняет:

- новый или изменённый route;
- неизвестный section key;
- изменение section order;
- смену renderer/component type;
- arbitrary HTML, script, style или executable expression;
- ссылку на asset другого tenant/site без явного shared-asset contract;
- редактирование ERP-owned или Hub-owned projection;
- release, в котором отсутствует обязательный slot текущей schema version.

## Backward compatibility

- Добавление optional поля допускается в рамках совместимой minor-revision manifest, если старый renderer его безопасно игнорирует.
- Удаление/переименование поля, изменение required/min/max или смысла поля требует новой `schema_version`.
- Site receiver перечисляет поддерживаемые версии и блокирует неизвестную.
- Миграция payload создаёт новую revision; старые releases продолжают ссылаться на прежнюю schema/asset versions.

## Что ещё нужно перед кодированием каждого page batch

Для каждого route составляется field map: `component/source -> content path -> owner -> fallback -> parity assertion`. Manifest v0 определяет границы, но не разрешает разработчику угадывать тексты, лимиты repeaters или объединять похожие sections без этой карты.
