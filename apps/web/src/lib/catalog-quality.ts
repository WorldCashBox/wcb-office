type Card = {
  id: string
  name: string
  price?: number
  description?: string
  features?: string[]
  gallery?: unknown[]
  image?: string
  images?: string[]
}

const generic = new Set(['Качественный товар', 'Проверенное решение',
  'Лицензионное программное обеспечение', 'Современное смарт-оборудование'])
const titles = new Set(['', 'Оборудование', 'Программное обеспечение',
  'Видеонаблюдение', 'Услуги', 'Расходные материалы'])
const normalize = (s: string) => s.trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ')

export function catalogQuality(cards: Card[]) {
  const names = new Map<string, number>()
  for (const card of cards) {
    const key = normalize(card.name)
    names.set(key, (names.get(key) ?? 0) + 1)
  }
  const groups = new Map<string, Set<string>>()
  function group(label: string, test: (c: Card) => boolean) {
    groups.set(label, new Set(cards.filter(test).map(c => c.id)))
  }
  group('Нет цены или до 2 ₽', c => c.price == null || c.price <= 2)
  group('Тестовое название', c => normalize(c.name).includes('тестов'))
  group('Повтор названия', c => (names.get(normalize(c.name)) ?? 0) > 1)
  group('Нет фото', c => !c.image?.trim() && !c.images?.some(x => x.trim()) && !c.gallery?.length)
  group('Нет описания или шаблон', c => {
    const text = c.description?.trim()
    return !text || (text.startsWith(c.name) && titles.has(text.slice(c.name.length).replace(/^[. ]+|[. ]+$/g, '')))
  })
  group('Общие или пустые особенности', c => !c.features?.some(x => x.trim() && !generic.has(x.trim())))
  return groups
}
