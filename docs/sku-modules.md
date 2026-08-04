# SKU модулей

Конфиг: `tenants/*/modules.yaml`.

| sku | Значение | Пример |
|-----|----------|--------|
| `sellable` | Можно включить в клиентский продукт / подписку | `content`, `analytics` |
| `internal` | Внутренний ops WCB, не обязательно продавать | `board` |
| `internal_only` | Никогда не отдавать клиенту (секреты, техкарты) | `knowledge` |

Клиентский инстанс = копия `tenants/_template/modules.yaml` без `internal_only`.

Office рисует меню только из модулей, перечисленных в `user.modules` ∩ yaml.
