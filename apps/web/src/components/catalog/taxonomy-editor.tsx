'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { type ApiError, apiFetch } from '@/lib/catalog-editor'
import { Field, Panel, StatusBanner } from './fields'
import { slugify } from '@/lib/catalog-taxonomy'
import styles from './TaxonomyEditor.module.css'
import productStyles from './ProductsEditor.module.css'

type Subcategory = { id: string; name: string; order: number }
type Category = {
  id: string
  name: string
  icon: string
  order: number
  subcategories: Subcategory[]
}
type TaxonomyPayload = { categories: Category[] }
type Revision = { id: string; number: number; payload: TaxonomyPayload }
type Entry = {
  id: string
  entry_key: string
  current_revision: Revision | null
}
type ProductPayload = {
  id: string
  name: string
  category: string
  subcategory?: string
}
type ProductEntry = {
  id: string
  entry_key: string
  current_revision: {
    id: string
    number: number
    payload: ProductPayload
  } | null
}
type ProductChange =
  | {
      product_id: string
      expected_revision_id: string
      action: 'reassign'
      category: string
      subcategory?: string
    }
  | {
      product_id: string
      expected_revision_id: string
      action: 'archive'
    }
type AffectedProduct = { entry: ProductEntry; payload: ProductPayload }
type PendingRemoval =
  | {
      kind: 'category'
      category: Category
      affected: AffectedProduct[]
    }
  | {
      kind: 'subcategory'
      category: Category
      subcategory: Subcategory
      affected: AffectedProduct[]
    }
  | {
      kind: 'orphaned'
      affected: AffectedProduct[]
    }
type RemovalPlan = {
  action: 'reassign' | 'archive' | null
  categoryId: string
  subcategoryId: string
}

// Let managers pause while entering category names without saving a revision
// for every character. Explicit save actions still flush the current draft.
const AUTOSAVE_DELAY = 2000

function formatCount(count: number, one: string, few: string, many: string) {
  const lastTwo = count % 100
  const last = count % 10
  const noun =
    lastTwo >= 11 && lastTwo <= 14
      ? many
      : last === 1
        ? one
        : last >= 2 && last <= 4
          ? few
          : many
  return `${count} ${noun}`
}

function formatProductCount(count: number) {
  return formatCount(count, 'товар', 'товара', 'товаров')
}

function formatProductCountInGenitive(count: number) {
  if (count === 1) return 'одного товара'
  const lastTwo = count % 100
  const last = count % 10
  const noun =
    lastTwo >= 11 && lastTwo <= 14
      ? 'товаров'
      : last === 1
        ? 'товара'
        : 'товаров'
  return `${count} ${noun}`
}

function removalGroupKey(target: PendingRemoval, payload: ProductPayload): string {
  if (target.kind === 'subcategory') return target.subcategory.id
  if (target.kind === 'category') return payload.subcategory || '__none__'
  return `${payload.category}\u0000${payload.subcategory || '__none__'}`
}

function productHasTaxonomy(payload: ProductPayload, categories: Category[]) {
  const category = categories.find((item) => item.id === payload.category)
  if (!category) return false
  return (
    !payload.subcategory ||
    category.subcategories.some((item) => item.id === payload.subcategory)
  )
}

function emptyCategory(order: number): Category {
  return {
    id: '',
    name: '',
    icon: '📦',
    order,
    subcategories: [],
  }
}

function ensureIds(categories: Category[]): Category[] {
  return categories.map((item, order) => {
    const id = item.id.trim() || slugify(item.name).replace(/-/g, '_')
    return {
      ...item,
      id,
      icon: item.icon.trim(),
      order,
      subcategories: item.subcategories.map((sub, subOrder) => ({
        ...sub,
        id: sub.id.trim() || slugify(sub.name).replace(/-/g, '_'),
        order: subOrder,
      })),
    }
  })
}

function CategoryRemovalDialog({
  target,
  categories,
  onCancel,
  onConfirm,
}: {
  target: PendingRemoval
  categories: Category[]
  onCancel: () => void
  onConfirm: (plans: Record<string, RemovalPlan>) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const destinationCategories = categories.filter(
    (category) =>
      target.kind !== 'category' || category.id !== target.category.id,
  )
  const groups = target.affected.reduce<
    Array<{ key: string; label: string; products: AffectedProduct[] }>
  >((result, affected) => {
    const key = removalGroupKey(target, affected.payload)
    let group = result.find((item) => item.key === key)
    if (!group) {
      const productPayload = affected.payload
      const sourceCategory =
        target.kind === 'orphaned'
          ? categories.find((item) => item.id === productPayload.category)
          : target.category
      const sourceSubcategory = sourceCategory?.subcategories.find(
        (item) => item.id === productPayload.subcategory,
      )
      group = {
        key,
        label:
          target.kind === 'subcategory'
            ? target.subcategory.name
            : target.kind === 'orphaned'
              ? `Категория «${sourceCategory?.name || productPayload.category}», ${productPayload.subcategory ? `подкатегория «${sourceSubcategory?.name || productPayload.subcategory}»` : 'без подкатегории'}`
              : key === '__none__'
                ? 'Без подкатегории'
                : sourceSubcategory?.name || `Подкатегория «${key}»`,
        products: [],
      }
      result.push(group)
    }
    group.products.push(affected)
    return result
  }, [])
  const [plans, setPlans] = useState<Record<string, RemovalPlan>>(() => {
    return Object.fromEntries(
      groups.map((group) => [
        group.key,
        {
          action: null,
          categoryId: '',
          subcategoryId: '',
        },
      ]),
    )
  })

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => {
      if (dialog?.open) dialog.close()
    }
  }, [])

  function updatePlan(key: string, patch: Partial<RemovalPlan>) {
    setPlans((current) => ({
      ...current,
      [key]: { ...current[key], ...patch },
    }))
  }

  function confirm() {
    const canConfirmEveryGroup = groups.every((group) => {
      const plan = plans[group.key]
      return (
        plan?.action === 'archive' ||
        (plan?.action === 'reassign' &&
          destinationCategories.some(
            (category) => category.id === plan.categoryId,
          ))
      )
    })
    if (!canConfirmEveryGroup) return
    onConfirm(plans)
  }

  const title =
    target.kind === 'category'
      ? `Удалить категорию «${target.category.name}»?`
      : target.kind === 'subcategory'
        ? `Удалить подкатегорию «${target.subcategory.name}»?`
        : 'Исправить привязки товаров'
  const archivedCount = groups.reduce(
    (count, group) =>
      count +
      (plans[group.key]?.action === 'archive'
        ? group.products.length
        : 0),
    0,
  )
  const reassignedCount = groups.reduce(
    (count, group) =>
      count +
      (plans[group.key]?.action === 'reassign' &&
      destinationCategories.some(
        (category) => category.id === plans[group.key]?.categoryId,
      )
        ? group.products.length
        : 0),
    0,
  )
  const pendingCount = target.affected.length - archivedCount - reassignedCount
  const destructiveConfirmation =
    target.kind !== 'orphaned' || archivedCount > 0

  return (
    <dialog
      ref={dialogRef}
      className="sites-migration-dialog"
      aria-labelledby="taxonomy-removal-title"
      aria-describedby="taxonomy-removal-description"
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}
    >
      <div className="sites-migration-dialog__content">
        <h2 id="taxonomy-removal-title" className="section-title">
          {title}
        </h2>
        <p id="taxonomy-removal-description" className="muted">
          {target.kind === 'orphaned'
            ? `У ${formatProductCountInGenitive(target.affected.length)} указана категория или подкатегория, которой нет в дереве.`
            : target.affected.length > 0
              ? `Найдено ${formatProductCount(target.affected.length)}. Выберите действие для каждой группы. При сохранении изменения дерева категорий и товаров попадут в один черновик.`
              : 'Связанных товаров нет. Изменение останется в черновике до сохранения.'}
        </p>
        {groups.map((group, index) => {
          const plan = plans[group.key]
          const selectedCategory = destinationCategories.find(
            (category) => category.id === plan?.categoryId,
          )
          const destinationSubcategories = selectedCategory
            ? selectedCategory.subcategories.filter((subcategory) => {
                if (target.kind !== 'subcategory') return true
                return (
                  selectedCategory.id !== target.category.id ||
                  subcategory.id !== target.subcategory.id
                )
              })
            : []
          return (
            <fieldset className="sites-fieldset" key={group.key}>
              <legend>
                {group.label} ({formatProductCount(group.products.length)})
              </legend>
              <div className="sites-migration-dialog__products">
                {group.products.slice(0, 4).map(({ payload }) => (
                  <span key={payload.id}>{payload.name || payload.id}</span>
                ))}
                {group.products.length > 4 ? (
                  <span>и ещё {formatProductCount(group.products.length - 4)}</span>
                ) : null}
              </div>
              <label className="sites-migration-choice">
                <input
                  type="radio"
                  name={`taxonomy-action-${index}`}
                  checked={plan?.action === 'reassign'}
                  onChange={() => updatePlan(group.key, { action: 'reassign' })}
                />
                <span>Переназначить товары</span>
              </label>
              <div className="sites-migration-dialog__fields">
                <label className="field">
                  Категория назначения
                  <select
                    value={plan?.categoryId || ''}
                    disabled={plan?.action !== 'reassign'}
                    onChange={(event) =>
                      updatePlan(group.key, {
                        categoryId: event.target.value,
                        subcategoryId: '',
                      })
                    }
                  >
                    <option value="">Выберите категорию</option>
                    {destinationCategories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Подкатегория назначения
                  <select
                    value={plan?.subcategoryId || ''}
                    disabled={
                      plan?.action !== 'reassign' ||
                      destinationSubcategories.length === 0
                    }
                    onChange={(event) =>
                      updatePlan(group.key, {
                        subcategoryId: event.target.value,
                      })
                    }
                  >
                    <option value="">Без подкатегории</option>
                    {destinationSubcategories.map((subcategory) => (
                      <option key={subcategory.id} value={subcategory.id}>
                        {subcategory.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="sites-migration-choice">
                <input
                  type="radio"
                  name={`taxonomy-action-${index}`}
                  checked={plan?.action === 'archive'}
                  onChange={() => updatePlan(group.key, { action: 'archive' })}
                />
                <span>Отправить эти товары в архив</span>
              </label>
            </fieldset>
          )
        })}
        {groups.length > 0 ? (
          <StatusBanner tone="warning">
            К переназначению: {formatProductCount(reassignedCount)}. В архив:{' '}
            {formatProductCount(archivedCount)}. Осталось выбрать действие:{' '}
            {formatProductCount(pendingCount)}. Товары, выбранные для архива, не
            попадут в следующие публикации каталога.
          </StatusBanner>
        ) : null}
        <div className="sites-actions sites-migration-dialog__actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Отмена
          </button>
          <button
            type="button"
            className={`btn ${
              destructiveConfirmation ? 'btn-danger-solid' : 'btn-primary'
            }`}
            onClick={confirm}
            disabled={groups.some(
              (group) => {
                const plan = plans[group.key]
                return (
                  !plan ||
                  plan.action === null ||
                  (plan.action === 'reassign' &&
                    !destinationCategories.some(
                      (category) => category.id === plan.categoryId,
                    ))
                )
              },
            )}
          >
            {groups.length > 0
              ? 'Подтвердить действия'
              : target.kind === 'subcategory'
                ? 'Удалить подкатегорию'
                : 'Удалить категорию'}
          </button>
        </div>
      </div>
    </dialog>
  )
}

export function TaxonomyEditor({ canEdit }: { canEdit: boolean }) {
  const [entry, setEntry] = useState<Entry | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [baseline, setBaseline] = useState<Category[]>([])
  const [products, setProducts] = useState<ProductEntry[]>([])
  const [productChanges, setProductChanges] = useState<
    Record<string, ProductChange>
  >({})
  const [pendingRemoval, setPendingRemoval] = useState<PendingRemoval | null>(
    null,
  )
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [toast, setToast] = useState('')
  const [tone, setTone] = useState<'info' | 'success' | 'warning' | 'error'>(
    'info',
  )
  const [drawerOpen, setDrawerOpen] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const lastAutoSave = useRef('')
  const savingRef = useRef(false)
  const [savedFlash, setSavedFlash] = useState(false)

  const selected =
    categories.find((item) => item.id === selectedId) ||
    (selectedId === '__new__'
      ? categories.find((item) => !item.id)
      : null) ||
    null

  const dirty =
    JSON.stringify(categories) !== JSON.stringify(baseline) ||
    Object.keys(productChanges).length > 0

  async function load(preferId?: string, signal?: AbortSignal) {
    const [loaded, loadedProducts] = await Promise.all([
      apiFetch<Entry>('/catalog/taxonomy', { signal }),
      apiFetch<ProductEntry[]>('/products/taxonomy-summary', { signal }),
    ])
    if (signal?.aborted) return
    setEntry(loaded)
    setProducts(loadedProducts)
    setProductChanges({})
    setPendingRemoval(null)
    const payload = loaded.current_revision?.payload || { categories: [] }
    const sorted = [...payload.categories].sort((a, b) => a.order - b.order)
    setCategories(sorted)
    setBaseline(structuredClone(sorted))
    if (preferId && sorted.some((item) => item.id === preferId)) {
      setSelectedId(preferId)
    } else if (sorted.length && (!selectedId || selectedId === '__new__')) {
      setSelectedId(sorted[0].id)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void load(undefined, controller.signal).catch((error: Error & { body?: ApiError }) => {
      if (controller.signal.aborted) return
      setTone('error')
      setMessage(error.body?.error?.message || error.message)
    })
    return () => controller.abort()
  }, [])

  function updateSelected(patch: Partial<Category>) {
    setCategories((current) =>
      current.map((item) => {
        if (selectedId === '__new__') {
          if (!item.id && item === current.find((c) => !c.id)) {
            return { ...item, ...patch }
          }
          return item
        }
        if (item.id === selectedId) return { ...item, ...patch }
        return item
      }),
    )
    setSavedFlash(false)
  }

  function addCategory() {
    const next = emptyCategory(categories.length)
    setCategories((current) => [...current, next])
    setSelectedId('__new__')
    setDrawerOpen(true)
    setMessage('Укажите название и иконку категории.')
    setTone('info')
    setSavedFlash(false)
  }

  function removeCategory(id: string) {
    const category = categories.find((item) => item.id === id)
    if (!category) return
    if (categories.length <= 1) {
      setTone('warning')
      setMessage('В дереве каталога должна остаться хотя бы одна категория.')
      return
    }
    const affected = products.flatMap((product) => {
      const payload = product.current_revision?.payload
      return payload?.category === id ? [{ entry: product, payload }] : []
    })
    setPendingRemoval({ kind: 'category', category, affected })
    setMessage('')
  }

  function applyCategoryRemoval(id: string) {
    setCategories((current) => current.filter((item) => item.id !== id))
    if (selectedId === id) {
      setSelectedId(categories.find((item) => item.id !== id)?.id || null)
    }
    setSavedFlash(false)
  }

  function moveCategory(id: string, dir: -1 | 1) {
    setCategories((current) => {
      const sorted = [...current].sort((a, b) => a.order - b.order)
      const index = sorted.findIndex((item) => item.id === id)
      const swap = index + dir
      if (index < 0 || swap < 0 || swap >= sorted.length) return current
      const next = [...sorted]
      ;[next[index], next[swap]] = [next[swap], next[index]]
      return next.map((item, order) => ({ ...item, order }))
    })
    setSavedFlash(false)
  }

  function addSubcategory() {
    if (!selected) return
    const sub: Subcategory = {
      id: '',
      name: '',
      order: selected.subcategories.length,
    }
    updateSelected({
      subcategories: [...selected.subcategories, sub],
    })
  }

  function updateSub(index: number, patch: Partial<Subcategory>) {
    if (!selected) return
    const subcategories = selected.subcategories.map((item, i) =>
      i === index ? { ...item, ...patch } : item,
    )
    updateSelected({ subcategories })
  }

  function removeSub(categoryId: string, subcategoryId: string) {
    const category = categories.find((item) => item.id === categoryId)
    const subcategory = category?.subcategories.find(
      (item) => item.id === subcategoryId,
    )
    if (!category || !subcategory) return
    const affected = products.flatMap((product) => {
      const payload = product.current_revision?.payload
      return payload?.category === categoryId &&
        payload.subcategory === subcategoryId
        ? [{ entry: product, payload }]
        : []
    })
    setPendingRemoval({ kind: 'subcategory', category, subcategory, affected })
    setMessage('')
  }

  function applySubcategoryRemoval(categoryId: string, subcategoryId: string) {
    setCategories((current) =>
      current.map((category) =>
        category.id === categoryId
          ? {
              ...category,
              subcategories: category.subcategories.filter(
                (item) => item.id !== subcategoryId,
              ),
            }
          : category,
      ),
    )
    setSavedFlash(false)
  }

  function completeRemoval(plans: Record<string, RemovalPlan>) {
    if (!pendingRemoval) return
    const target = pendingRemoval
    const nextChanges = { ...productChanges }
    for (const { entry: product, payload } of target.affected) {
      const revision = product.current_revision
      if (!revision) continue
      const plan = plans[removalGroupKey(target, payload)]
      if (!plan || !plan.action) continue
      nextChanges[payload.id] =
        plan.action === 'archive'
          ? {
              product_id: payload.id,
              expected_revision_id: revision.id,
              action: 'archive',
            }
          : {
              product_id: payload.id,
              expected_revision_id: revision.id,
              action: 'reassign',
              category: plan.categoryId,
              ...(plan.subcategoryId
                ? { subcategory: plan.subcategoryId }
                : {}),
            }
    }
    setProductChanges(nextChanges)
    if (target.kind === 'category') {
      applyCategoryRemoval(target.category.id)
    } else if (target.kind === 'subcategory') {
      applySubcategoryRemoval(
        target.category.id,
        target.subcategory.id,
      )
    }
    setPendingRemoval(null)
    const stagedChange =
      target.kind === 'category'
        ? 'Категория удалена из дерева черновика'
        : target.kind === 'subcategory'
          ? 'Подкатегория удалена из дерева черновика'
          : 'Изменения для товаров подготовлены'
    const archivedCount = target.affected.filter(
      ({ payload }) =>
        plans[removalGroupKey(target, payload)]?.action === 'archive',
    ).length
    const reassignedCount = target.affected.length - archivedCount
    setTone(archivedCount > 0 ? 'warning' : 'info')
    const plannedActions = [
      reassignedCount > 0
        ? `переназначим ${formatProductCount(reassignedCount)}`
        : '',
      archivedCount > 0
        ? `отправим в архив ${formatProductCount(archivedCount)}`
        : '',
    ].filter(Boolean)
    setMessage(
      target.affected.length === 0
        ? `${stagedChange}. Сохраните черновик, чтобы применить изменение.`
        : `${stagedChange}. При сохранении ${plannedActions.join(' и ')}.`,
    )
  }

  async function saveDraft() {
    if (!canEdit || !entry) return false
    if (savingRef.current || busy) return false
    const changes = Object.values(productChanges)
    savingRef.current = true
    setBusy(true)
    setMessage('')
    setToast('')
    try {
      const normalized = ensureIds(categories)
      for (const cat of normalized) {
        if (!cat.name.trim()) {
          throw new Error('У каждой категории нужно название.')
        }
        if (!cat.id.trim()) {
          throw new Error('Не удалось получить код категории из названия.')
        }
        if (!cat.icon.trim()) {
          throw new Error('У каждой категории должна быть иконка.')
        }
        for (const sub of cat.subcategories) {
          if (!sub.name.trim()) {
            throw new Error('У каждой подкатегории нужно название.')
          }
        }
      }
      const payload: TaxonomyPayload = { categories: normalized }
      await apiFetch<Revision>(
        '/catalog/taxonomy/revisions',
        {
          method: 'POST',
          body: JSON.stringify({
            base_revision_id: entry?.current_revision?.id || null,
            payload,
            product_changes: changes,
          }),
        },
      )
      const keepId =
        selectedId && selectedId !== '__new__'
          ? selectedId
          : payload.categories.find((item) => item.name === selected?.name)?.id
      await load(keepId)
      setTone('success')
      setSavedFlash(true)
      setToast(
        [
          'Категории сохранены.',
          changes.filter((change) => change.action === 'reassign').length
            ? `Переназначено ${formatProductCount(changes.filter((change) => change.action === 'reassign').length)}.`
            : '',
          changes.filter((change) => change.action === 'archive').length
            ? `В архив отправлено ${formatProductCount(changes.filter((change) => change.action === 'archive').length)}.`
            : '',

        ]
          .filter(Boolean)
          .join(' '),
      )
      return true
    } catch (error) {
      const err = error as Error & { body?: ApiError; status?: number }
      if (err.status === 409) {
        try {
          await load()
          setTone('warning')
          setMessage(
            'Конфликт: загружена актуальная версия. Проверьте и сохраните снова.',
          )
        } catch {
          setTone('error')
          setMessage(err.body?.error?.message || err.message)
        }
      } else if (err.body?.error?.code === 'schema_validation_failed') {
        const field = err.body.error.details?.fields?.[0]
        setTone('error')
        setMessage(field ? `Не удалось сохранить: проверьте поле ${field.path}. ${field.message}` : 'Не удалось сохранить: проверьте данные категорий.')
      } else if (err.body?.error?.code === 'catalog_taxonomy_mismatch') {
        const count = err.body.error.details?.count
        setTone('error')
        setMessage(
            `Исправьте привязки товаров. Нажмите «Исправить привязки», выберите для каждой группы действующую категорию и при необходимости подкатегорию или отправьте товары в архив.${typeof count === 'number' ? ` Осталось: ${formatProductCount(count)}.` : ''}`,
        )
      } else if (
        err.body?.error?.code === 'catalog_taxonomy_target_invalid'
      ) {
        setTone('error')
        setMessage(
          'Категория назначения изменилась. Обновите дерево и выберите категорию для переноса заново.',
        )
      } else {
        setTone('error')
        setMessage(err.body?.error?.message || err.message)
      }
      return false
    } finally {
      savingRef.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    const key = JSON.stringify([categories, productChanges])
    if (!entry || !dirty || busy || pendingRemoval || key === lastAutoSave.current ||
        categories.some((category) => !category.name.trim() || !category.icon.trim() || category.subcategories.some((sub) => !sub.name.trim()))) return
    const timer = window.setTimeout(() => {
      void saveDraft().then((saved) => {
        if (saved) lastAutoSave.current = key
      })
    }, AUTOSAVE_DELAY)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories, productChanges, dirty, busy, pendingRemoval, entry])

  useEffect(() => {
    function flushDraft() {
      if (dirty && !busy && !pendingRemoval) void saveDraft()
    }

    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        flushDraft()
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState === 'hidden') flushDraft()
    }

    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', flushDraft)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', flushDraft)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, dirty, pendingRemoval, categories, productChanges, entry])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 4000)
    return () => window.clearTimeout(timer)
  }, [toast])

  async function closeDrawer() {
    if (busy || pendingRemoval) return
    if (selectedId === '__new__' && !selected?.name.trim()) {
      setCategories(baseline)
      setSelectedId(null)
      setMessage('')
    } else if (dirty && !(await saveDraft())) {
      return
    }
    setDrawerOpen(false)
    openerRef.current?.focus()
  }

  useEffect(() => {
    if (!drawerOpen) return
    closeRef.current?.focus()
  }, [drawerOpen])

  useEffect(() => {
    if (!drawerOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !pendingRemoval && !busy) void closeDrawer()
      if (event.key === 'Tab' && !pendingRemoval && drawerRef.current) {
        const controls = Array.from(drawerRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), summary, [href]'))
        const first = controls[0], last = controls[controls.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [drawerOpen, pendingRemoval, busy, dirty, categories, productChanges])

  async function save(event: FormEvent) {
    event.preventDefault()
    await saveDraft()
  }

  const sorted = [...categories].sort((a, b) => a.order - b.order)
  const reassignedCount = Object.values(productChanges).filter(
    (change) => change.action === 'reassign',
  ).length
  const archivedCount = Object.values(productChanges).filter(
    (change) => change.action === 'archive',
  ).length
  const stagedProductActions = [
    reassignedCount > 0
      ? `переназначим ${formatProductCount(reassignedCount)}`
      : '',
    archivedCount > 0
      ? `отправим в архив ${formatProductCount(archivedCount)}`
      : '',
  ]
    .filter(Boolean)
    .join(' и ')
  const unresolvedProducts = products.flatMap((product) => {
    const payload = product.current_revision?.payload
    if (!payload) return []
    const change = productChanges[payload.id]
    if (change?.action === 'archive') return []
    const effectivePayload =
      change?.action === 'reassign'
        ? {
            ...payload,
            category: change.category,
            subcategory: change.subcategory,
          }
        : payload
    return productHasTaxonomy(effectivePayload, categories)
      ? []
      : [{ entry: product, payload }]
  })

  return (
    <Panel>
      {message && tone !== 'success' ? <StatusBanner tone={tone}>{message}</StatusBanner> : null}
      {toast ? <div className={styles.toast} role="status">{toast}</div> : null}
      {reassignedCount + archivedCount > 0 ? (
        <StatusBanner tone="warning">
          При сохранении {stagedProductActions}. Изменения дерева категорий и
          товаров попадут в один черновик.
        </StatusBanner>
      ) : null}
      {canEdit && unresolvedProducts.length > 0 ? (
        <StatusBanner tone="warning">
          У {formatProductCountInGenitive(unresolvedProducts.length)} нет
          действующей категории или подкатегории.{' '}
          <button
            type="button"
            className="btn"
            onClick={() =>
              setPendingRemoval({
                kind: 'orphaned',
                affected: unresolvedProducts,
              })
            }
          >
            Исправить привязки
          </button>
        </StatusBanner>
      ) : null}
      {canEdit ? <div className={styles.toolbar}>
        <div className={styles.toolbarActions}>
          <button type="button" className="btn btn-primary" disabled={!entry || busy || categories.some((item) => !item.id)} onClick={(event) => { openerRef.current = event.currentTarget; addCategory() }}>
            Новая категория
          </button>
        </div>
      </div> : null}
        <form
          onSubmit={save}

        >
          <div className={styles.layout}>
            <div className={styles.cards} aria-label="Список категорий">
              {sorted.length === 0 && (
                <p className="empty-hint" style={{ padding: '0.75rem' }}>
                  {entry ? 'Категорий пока нет' : message ? 'Категории недоступны' : 'Загружаем категории…'}
                </p>
              )}
              {sorted.map((item) => {
                const productCount = products.filter((product) => {
                  const payload = product.current_revision?.payload
                  if (!item.id || !payload) return false
                  const change = productChanges[payload.id]
                  if (change?.action === 'archive') return false
                  return (change?.action === 'reassign' ? change.category : payload.category) === item.id
                }).length
                return (
                <article key={item.id || 'new'} className={productStyles.productCard}>
                  <button
                    type="button"
                    className={productStyles.cardOpen}
                    disabled={busy}
                    onClick={(event) => { openerRef.current = event.currentTarget; setSelectedId(item.id || '__new__'); setDrawerOpen(true) }}
                  >
                    <span className={`${productStyles.cardBody} ${styles.cardBody}`}>
                      <span className={productStyles.cardTitle}>{item.icon} {item.name || 'Без названия'}</span>
                      <span className={productStyles.cardMeta}>{formatCount(item.subcategories.length, 'подкатегория', 'подкатегории', 'подкатегорий')}</span>
                      {item.subcategories.length > 0 ? (
                        <span className={styles.subcategories}>
                          {item.subcategories.slice(0, 3).map((sub, index) => <span key={sub.id || index}>{sub.name || 'Без названия'}</span>)}
                          {item.subcategories.length > 3 ? <span>Ещё {item.subcategories.length - 3}</span> : null}
                        </span>
                      ) : <span className={styles.subcategories}>Подкатегорий пока нет</span>}
                      <span className={styles.count}>{formatProductCount(productCount)}</span>
                      <span className={styles.openHint}>Открыть категорию <span aria-hidden="true">↗</span></span>
                    </span>
                  </button>
                </article>
              )})}
            </div>

          </div>
          {drawerOpen && selected ? (
            <div className={productStyles.drawerLayer}>
              <button type="button" className={productStyles.backdrop} aria-label="Закрыть карточку категории" onClick={() => void closeDrawer()} disabled={busy} />
              <aside ref={drawerRef} className={productStyles.drawer} role="dialog" aria-modal="true" aria-labelledby="category-drawer-title">
                <header className={productStyles.drawerHeader}>
                  <div className={productStyles.drawerHeading}><h2 id="category-drawer-title">{selected.name || 'Новая категория'}</h2></div>
                  <div className={productStyles.drawerActions}>
                  {canEdit && selected.id ? <>
                    <button type="button" className={productStyles.iconButton} disabled={busy || sorted.findIndex((item) => item.id === selected.id) <= 0} aria-label="Переместить категорию выше" onClick={() => moveCategory(selected.id, -1)}>↑</button>
                    <button type="button" className={productStyles.iconButton} disabled={busy || sorted.findIndex((item) => item.id === selected.id) >= sorted.length - 1} aria-label="Переместить категорию ниже" onClick={() => moveCategory(selected.id, 1)}>↓</button>
                  </> : null}
                  <button ref={closeRef} type="button" className={productStyles.iconButton} aria-label="Закрыть карточку" disabled={busy} onClick={() => void closeDrawer()}>×</button>
                  </div>
                </header>
                <fieldset className={`${productStyles.drawerBody} ${styles.fields}`} disabled={busy || !canEdit}>
                  {message && tone === 'error' ? <StatusBanner tone={tone}>{message}</StatusBanner> : null}
                  <div className={styles.categoryFields}>
                    <Field label="Название" value={selected.name} onChange={(value) => updateSelected({ name: value })} />
                    <Field label="Иконка" value={selected.icon} onChange={(value) => updateSelected({ icon: value })} />
                  </div>
                  <fieldset className={styles.subcategoryList}>
                    <legend>Подкатегории</legend>
                    {selected.subcategories.map((sub, index) => (
                      <div key={index} className={styles.subcategoryRow}>
                        <div className={styles.subcategoryInput}>
                          <input className="input" aria-label={`Название подкатегории ${index + 1}`} value={sub.name} onChange={(event) => updateSub(index, { name: event.target.value })} />
                          <button type="button" className={styles.removeSub} aria-label={`Удалить подкатегорию ${sub.name || index + 1}`} onClick={() => removeSub(selected.id, sub.id)}>×</button>
                        </div>
                      </div>
                    ))}
                    <button type="button" className="btn btn-ghost" onClick={addSubcategory}>+ Добавить подкатегорию</button>
                  </fieldset>
                </fieldset>
                {canEdit ? <footer className={productStyles.drawerFooter}>
                  <span className={productStyles.saveState}>{busy ? 'Сохранение…' : dirty ? (categories.some((category) => !category.name.trim() || !category.icon.trim() || category.subcategories.some((sub) => !sub.name.trim())) ? 'Заполните названия и иконку'  : tone === 'error' ? 'Не удалось сохранить' : 'Изменения сохраняются автоматически')  : savedFlash ? 'Изменения сохранены' : ''}</span>
                  <div className={productStyles.drawerFooterActions}>
                    {selected.id ? <button type="button" className="btn btn-danger" disabled={busy} onClick={() => removeCategory(selected.id)}>Удалить категорию</button> : null}
                    {dirty ? <button type="submit" className="btn btn-primary" disabled={busy}>Сохранить</button> : null}
                  </div>
                </footer> : null}
              </aside>
            </div>
          ) : null}
        </form>
      {pendingRemoval ? (
        <CategoryRemovalDialog
          key={
            pendingRemoval.kind === 'category'
              ? `category:${pendingRemoval.category.id}`
              : pendingRemoval.kind === 'subcategory'
                ? `subcategory:${pendingRemoval.category.id}:${pendingRemoval.subcategory.id}`
                : 'orphaned'
          }
          target={pendingRemoval}
          categories={categories}
          onCancel={() => setPendingRemoval(null)}
          onConfirm={completeRemoval}
        />
      ) : null}
    </Panel>
  )
}
