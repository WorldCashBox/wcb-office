# SKU модулей

Конфиг: `tenants/*/modules.yaml`.

| sku | Значение | Пример |
|-----|----------|--------|
| `sellable` | Можно включить в клиентский продукт / подписку | `content`, `analytics`, `chat` |
| `internal` | Внутренний ops WCB, не обязательно продавать | `board` |
| `internal_only` | Никогда не отдавать клиенту (секреты, техкарты) | `knowledge` |

Клиентский инстанс = копия `tenants/_template/modules.yaml` без `internal_only`.

Office рисует меню только из модулей, перечисленных в `user.modules` ∩ yaml.

`chat` является контрактным sellable module id и может назначаться пользователю до
регистрации пункта меню. В `modules.yaml` его добавляют только вместе с фактическим
`base_url` отдельного Site Chat runtime.
