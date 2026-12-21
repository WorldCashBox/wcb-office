import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalogQuality } from '../src/lib/catalog-quality'

test('quality checks overlap, preserve input and clear after corrections', () => {
  const first = Object.freeze({ id: '1', name: 'Тестовый счётчик', price: 0,
    description: 'Тестовый счётчик. Оборудование.', features: ['Качественный товар'] })
  const second = { id: '2', name: 'ТЕСТОВЫЙ   счетчик', price: 500, gallery: [{}],
    description: 'Питание от двух батареек', features: ['Дисплей'] }
  const groups = catalogQuality([first, second])
  assert.deepEqual([...groups.get('Повтор названия')!], ['1', '2'])
  for (const key of ['Нет фото', 'Нет цены или до 2 ₽', 'Нет описания или шаблон', 'Общие или пустые особенности']) {
    assert.deepEqual([...groups.get(key)!], ['1'])
  }
  const clean = catalogQuality([{ ...second, name: 'Счётчик' }])
  assert.ok([...clean.values()].every(group => !group.size))
})
