'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { type ApiError, apiFetch } from '@/lib/catalog-editor'
import { Field, Panel, SelectField, StatusBanner } from './fields'
import { Select } from '@/components/Select'
import { MediaPicker, type MediaAsset, type MediaRef } from './media-picker'
import {
  categoryNameMap,
  type TaxonomyCategory,
  type TaxonomyPayload,
} from '@/lib/catalog-taxonomy'
import styles from './ProductsEditor.module.css'
import { catalogQuality } from '@/lib/catalog-quality'

type ProductPayload = {
  id: string
  name: string
  category: string
  subcategory?: string
  description: string
  features: string[]
  gallery: MediaRef[]
  price?: number
  image?: string
  images?: string[]
  sbisId?: string | number
}

type Revision = { id: string; number: number; payload: ProductPayload }
type Entry = {
  id: string
  entry_key: string
  current_revision: Revision | null
}
type SortOrder = 'name' | 'price-asc' | 'price-desc'
type ViewMode = 'table' | 'cards'
type SbisImportStatus = {
  status: 'idle' | 'running' | 'done' | 'error'
  phase: string
  percent: number
  message: string
  startedAt?: string
  finishedAt?: string
  stats?: Record<string, unknown>
  error?: string
}
type SbisImportResponse = { status?: SbisImportStatus; started?: boolean }

// Give managers enough time to pause while typing without creating a revision
// for every character. Explicit actions (close, switch product) still
// flush the current draft immediately.
const AUTOSAVE_DELAY = 2000
const PAGE_SIZE = 50
const PRODUCT_NUMBER_FORMATTER = new Intl.NumberFormat('ru-RU')
function formatProductCount(count: number) {
  const mod10 = count % 10
  const mod100 = count % 100
  const noun =
    mod10 === 1 && mod100 !== 11
      ? 'товар'
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? 'товара'
        : 'товаров'
  return PRODUCT_NUMBER_FORMATTER.format(count) + ' ' + noun
}

function formatSbisImportSummary(status: SbisImportStatus) {
  const created = status.stats?.created
  const updated = status.stats?.updated
  if (typeof created !== 'number' || typeof updated !== 'number') {
    return 'Импорт завершён'
  }
  return (
    'Создано ' +
    PRODUCT_NUMBER_FORMATTER.format(created) +
    ', обновлено ' +
    PRODUCT_NUMBER_FORMATTER.format(updated)
  )
}

function emptyProduct(): ProductPayload {
  return {
    id: '',
    name: '',
    category: '',
    description: '',
    features: [],
    gallery: [],
  }
}

function normalizeProduct(payload: ProductPayload): ProductPayload {
  return {
    ...emptyProduct(),
    ...structuredClone(payload),
    features: payload.features || [],
    gallery: payload.gallery || [],
  }
}

function productValidationMessage(payload: ProductPayload): string {
  if (!payload.id.trim()) return 'Введите код товара, чтобы сохранить карточку.'
  if (!payload.name.trim()) return 'Укажите название товара.'
  if (!payload.category) return 'Выберите категорию.'
  if (!payload.description.trim()) return 'Добавьте описание товара.'
  if (payload.features.some((feature) => !feature.trim())) {
    return 'Заполните или удалите пустую особенность.'
  }
  return ''
}

function productPrice(price?: number) {
  if (price === undefined || !Number.isFinite(price)) return 'Цена не указана'
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(price) + ' ₽'
}

function ArrowIcon({ direction }: { direction: 'left' | 'right' }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
    >
      {direction === 'left' ? (
        <path
          d="M10.75 3.75 5.5 9l5.25 5.25M6 9h7"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="m7.25 3.75 5.25 5.25-5.25 5.25M12 9H5"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="m4.5 4.5 9 9m0-9-9 9"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  )
}

function ProductImage({
  src,
  name,
  small = false,
}: {
  src?: string
  name: string
  small?: boolean
}) {
  return (
    <span
      className={small ? styles.productImageSmall : styles.productImage}
      aria-hidden={!src}
    >
      {src ? (
        // Media URLs are returned by the Sites API and may be signed.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={name} loading="lazy" />
      ) : (
        <span>Нет фото</span>
      )}
    </span>
  )
}

export function ProductsEditor({ canEdit }: { canEdit: boolean }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const selectedParam = searchParams.get('id')

  const [entries, setEntries] = useState<Entry[]>([])
  const [categories, setCategories] = useState<TaxonomyCategory[]>([])
  const [mediaAssets, setMediaAssets] = useState<MediaAsset[]>([])
  const [mediaLoading, setMediaLoading] = useState(true)
  const [mediaError, setMediaError] = useState('')
  const [entry, setEntry] = useState<Entry | null>(null)
  const [form, setForm] = useState<ProductPayload>(emptyProduct())
  const [baseline, setBaseline] = useState<ProductPayload>(emptyProduct())
  const [filter, setFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [sortOrder, setSortOrder] = useState<SortOrder>('name')
  const [viewMode, setViewMode] = useState<ViewMode>('table')
  const [currentPage, setCurrentPage] = useState(0)
  const [catalogLoadState, setCatalogLoadState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [inlineSavingId, setInlineSavingId] = useState<string | null>(null)
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null)
  const [priceDraft, setPriceDraft] = useState('')
  const [message, setMessage] = useState('')
  const [tone, setTone] = useState<'info' | 'success' | 'warning' | 'error'>('info')
  const [sbisImportStatus, setSbisImportStatus] = useState<SbisImportStatus | null>(null)
  const [sbisImportStarting, setSbisImportStarting] = useState(false)
  const [sbisImportError, setSbisImportError] = useState('')
  const [savedFlash, setSavedFlash] = useState(false)
  const savingRef = useRef(false)
  const inlineSavingRef = useRef(false)
  const priceInputRef = useRef<HTMLInputElement>(null)
  const cancelPriceEditRef = useRef(false)
  const drawerRef = useRef<HTMLElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const lastTriggerRef = useRef<HTMLElement | null>(null)
  const closeDrawerRef = useRef<() => void>(() => {})
  const dismissedProductRef = useRef<string | null>(null)
  const mediaRequestRef = useRef(0)
  const productListRef = useRef<HTMLDivElement>(null)
  const shouldScrollToPageRef = useRef(false)
  const sbisImportStatusRef = useRef<SbisImportStatus | null>(null)
  const loadRef = useRef<(selectId?: string, initial?: boolean) => Promise<void>>(
    async () => {},
  )

  const names = useMemo(() => categoryNameMap(categories), [categories])
  const categoryOptions = useMemo(
    () =>
      [...categories]
        .sort((a, b) => a.order - b.order)
        .map((cat) => ({ value: cat.id, label: cat.name })),
    [categories],
  )
  const subcategoryOptions = useMemo(() => {
    const cat = categories.find((item) => item.id === form.category)
    if (!cat) return []
    return [...cat.subcategories]
      .sort((a, b) => a.order - b.order)
      .map((sub) => ({ value: sub.id, label: sub.name }))
  }, [categories, form.category])

  useEffect(() => {
    if (!editingPriceId) return
    priceInputRef.current?.focus()
    priceInputRef.current?.select()
  }, [editingPriceId])

  const dirty = JSON.stringify(form) !== JSON.stringify(baseline)
  const validationMessage = dirty ? productValidationMessage(form) : ''

  const [issue, setIssue] = useState('')
  const quality = useMemo(() => catalogQuality(entries.flatMap(item =>
    item.current_revision ? [item.current_revision.payload] : []
  )), [entries])
  const filtered = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase('ru')
    const result = entries.filter((item) => {
      const payload = item.current_revision?.payload
      if (!payload) return false
      if (issue && !quality.get(issue)?.has(payload.id)) return false
      if (categoryFilter && payload.category !== categoryFilter) return false
      if (!query) return true
      const catName = names.get(payload.category) || payload.category || ''
      const subcategoryName =
        categories
          .find((category) => category.id === payload.category)
          ?.subcategories.find((subcategory) => subcategory.id === payload.subcategory)
          ?.name || ''
      const searchable = [
        payload.name,
        payload.id,
        item.entry_key,
        String(payload.sbisId ?? ''),
        catName,
        subcategoryName,
        payload.description,
        ...(payload.features || []),
      ]
      return searchable.some((value) => value?.toLocaleLowerCase('ru').includes(query))
    })
    return result.sort((a, b) => {
      const left = a.current_revision?.payload
      const right = b.current_revision?.payload
      if (!left || !right) return 0
      if (sortOrder === 'price-asc') {
        return (left.price ?? Number.POSITIVE_INFINITY) - (right.price ?? Number.POSITIVE_INFINITY)
      }
      if (sortOrder === 'price-desc') {
        return (right.price ?? Number.NEGATIVE_INFINITY) - (left.price ?? Number.NEGATIVE_INFINITY)
      }
      return (left.name || left.id).localeCompare(right.name || right.id, 'ru')
    })
  }, [entries, filter, categoryFilter, sortOrder, names, categories, issue, quality])

  const selectInUrl = useCallback(
    (productId: string | null) => {
      const params = new URLSearchParams(searchParams.toString())
      if (productId) params.set('id', productId)
      else params.delete('id')
      const queryString = params.toString()
      router.replace(queryString ? '/products?' + queryString : '/products', { scroll: false })
    },
    [router, searchParams],
  )

  async function load(selectId?: string, initial = false) {
    if (initial) setCatalogLoadState('loading')
    try {
      const [loaded, taxonomy] = await Promise.all([
        apiFetch<Entry[]>('/products'),
        apiFetch<{
          current_revision: { payload: TaxonomyPayload } | null
        }>('/catalog/taxonomy'),
      ])
      setEntries(loaded)
      setCategories(taxonomy.current_revision?.payload.categories || [])
      if (initial) setCatalogLoadState('ready')
      const want = selectId || selectedParam || undefined
      if (!want) return
      const selected = loaded.find((item) => item.current_revision?.payload.id === want)
      if (!selected?.current_revision) return
      const payload = normalizeProduct(selected.current_revision.payload)
      setEntry(selected)
      setForm(payload)
      setBaseline(structuredClone(payload))
      setDrawerOpen(true)
    } catch (error) {
      if (initial) setCatalogLoadState('error')
      throw error
    }
  }

  loadRef.current = load

  const refreshSbisImportStatus = useCallback(async () => {
    const response = await apiFetch<SbisImportResponse>(
      '/products/sbis-import',
    )
    if (!response.status) throw new Error('Не удалось прочитать статус импорта из СБИС.')

    const previous = sbisImportStatusRef.current
    sbisImportStatusRef.current = response.status
    setSbisImportStatus(response.status)
    setSbisImportError('')
    if (previous?.status === 'running' && response.status.status === 'done') {
      await loadRef.current().catch((error: Error) => {
        setSbisImportError('Импорт завершён, но список товаров не обновился: ' + error.message)
      })
    }
    return response.status
  }, [])

  async function startSbisImport() {
    if (
      busy ||
      dirty ||
      inlineSavingRef.current ||
      editingPriceId ||
      sbisImportStarting ||
      sbisImportStatus?.status === 'running'
    ) {
      return
    }
    setSbisImportStarting(true)
    setSbisImportError('')
    try {
      const response = await apiFetch<SbisImportResponse>(
        '/products/sbis-import',
        { method: 'POST', body: JSON.stringify({}) },
      )
      if (!response.status) throw new Error('Импорт не вернул статус выполнения.')
      sbisImportStatusRef.current = response.status
      setSbisImportStatus(response.status)
      if (response.status.status === 'done') {
        await loadRef.current()
      }
    } catch (error) {
      const err = error as Error & { body?: ApiError }
      setSbisImportError(err.body?.error?.message || err.message)
    } finally {
      setSbisImportStarting(false)
    }
  }

  const loadMediaAssets = useCallback(async () => {
    const requestId = ++mediaRequestRef.current
    setMediaLoading(true)
    setMediaError('')
    try {
      const assets = await apiFetch<MediaAsset[]>('/media')
      if (requestId === mediaRequestRef.current) setMediaAssets(assets)
    } catch (error) {
      if (requestId === mediaRequestRef.current) {
        const err = error as Error & { body?: ApiError }
        setMediaError(err.body?.error?.message || err.message || 'Не удалось загрузить медиатеку.')
      }
    } finally {
      if (requestId === mediaRequestRef.current) setMediaLoading(false)
    }
  }, [])

  async function refreshInlineEntry(item: Entry) {
    const productId = item.current_revision?.payload.id
    if (!productId) throw new Error('Не удалось определить код товара.')
    const fresh = await apiFetch<Entry>(
      '/products/' + productId,
    )
    setEntries((current) =>
      current.map((currentItem) => (currentItem.id === fresh.id ? fresh : currentItem)),
    )
    setEntry((current) => (current?.id === fresh.id ? fresh : current))
  }

  async function updateInlineProduct(item: Entry, payload: ProductPayload) {
    const revision = item.current_revision
    if (!revision || busy || inlineSavingRef.current) return
    if (JSON.stringify(payload) === JSON.stringify(revision.payload)) {
      setEditingPriceId((current) => (current === item.id ? null : current))
      return
    }

    inlineSavingRef.current = true
    setInlineSavingId(item.id)
    setMessage('')
    try {
      const savedRevision = await apiFetch<Revision>(
        '/products/' + payload.id + '/revisions',
        {
          method: 'POST',
          body: JSON.stringify({
            base_revision_id: revision.id,
            payload,
          }),
        },
      )
      setEntries((current) =>
        current.map((currentItem) =>
          currentItem.id === item.id
            ? { ...currentItem, current_revision: savedRevision }
            : currentItem,
        ),
      )
      setEntry((current) =>
        current?.id === item.id
          ? { ...current, current_revision: savedRevision }
          : current,
      )
      setTone('success')
      setMessage('Изменение сохранено.')
      setEditingPriceId((current) => (current === item.id ? null : current))
    } catch (error) {
      const err = error as Error & { body?: ApiError; status?: number }
      if (err.status === 409) {
        try {
          await refreshInlineEntry(item)
          setTone('warning')
          setMessage('Карточка изменилась. Загружена актуальная версия. Повторите изменение.')
        } catch (refreshError) {
          const refreshErr = refreshError as Error & { body?: ApiError }
          setTone('error')
          setMessage(refreshErr.body?.error?.message || refreshErr.message)
        }
      } else {
        setTone('error')
        setMessage(err.body?.error?.message || err.message)
      }
      setEditingPriceId((current) => (current === item.id ? null : current))
    } finally {
      inlineSavingRef.current = false
      setInlineSavingId(null)
    }
  }

  async function saveInlinePrice(item: Entry, value: string) {
    const revision = item.current_revision
    if (!revision) return
    const normalized = value.trim().replace(',', '.')
    const price = normalized ? Number(normalized) : undefined
    if (normalized && (price === undefined || !Number.isFinite(price) || price < 0)) {
      setTone('error')
      setMessage('Цена должна быть неотрицательным числом.')
      return
    }
    await updateInlineProduct(item, { ...revision.payload, price })
  }

  useEffect(() => {
    setEntries([])
    setCategories([])
    setMessage('')
    void load(selectedParam || undefined, true).catch((error: Error & { body?: ApiError }) => {
      setTone('error')
      setMessage(error.body?.error?.message || error.message)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    sbisImportStatusRef.current = null
    setSbisImportStatus(null)
    setSbisImportError('')
    if (!canEdit) return
    void refreshSbisImportStatus().catch((error: Error & { body?: ApiError }) => {
      setSbisImportError(error.body?.error?.message || error.message)
    })
  }, [canEdit, refreshSbisImportStatus])

  useEffect(() => {
    if (!canEdit || sbisImportStatus?.status !== 'running') return
    const timer = window.setInterval(() => {
      void refreshSbisImportStatus().catch((error: Error & { body?: ApiError }) => {
        setSbisImportError(error.body?.error?.message || error.message)
      })
    }, 3000)
    return () => window.clearInterval(timer)
  }, [canEdit, sbisImportStatus?.status, refreshSbisImportStatus])

  useEffect(() => {
    setMediaAssets([])
    void loadMediaAssets()
    return () => {
      mediaRequestRef.current += 1
    }
  }, [loadMediaAssets])

  useEffect(() => {
    if (!selectedParam) {
      dismissedProductRef.current = null
      return
    }
    if (selectedParam === dismissedProductRef.current) return
    if (!selectedParam || entries.length === 0) return
    const selected = entries.find(
      (item) => item.current_revision?.payload.id === selectedParam,
    )
    if (!selected?.current_revision || selected.id === entry?.id) return
    const payload = normalizeProduct(selected.current_revision.payload)
    setEntry(selected)
    setForm(payload)
    setBaseline(structuredClone(payload))
    setDrawerOpen(true)
    setMessage('')
    setSavedFlash(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedParam, entries])

  const saveDraft = useCallback(
    async (
      snapshot: ProductPayload = form,
      options: { updateUrl?: boolean } = {},
    ) => {
      if (savingRef.current || busy) return false
      const validationMessage = productValidationMessage(snapshot)
      if (validationMessage) {
        setTone('info')
        setMessage(validationMessage)
        return false
      }
      if (
        snapshot.price !== undefined &&
        (!Number.isFinite(snapshot.price) || snapshot.price < 0)
      ) {
        setTone('error')
        setMessage('Цена должна быть неотрицательным числом.')
        return false
      }

      const payload = {
        ...structuredClone(snapshot),
        id: snapshot.id.trim(),
        features: snapshot.features.map((feature) => feature.trim()).filter(Boolean),
      }
      savingRef.current = true
      setBusy(true)
      setMessage('')
      try {
        const path = entry
          ? '/products/' + payload.id + '/revisions'
          : '/products'
        const savedRevision = await apiFetch<Revision>(path, {
          method: 'POST',
          body: JSON.stringify({
            base_revision_id: entry?.current_revision?.id || null,
            payload,
          }),
        })
        const savedEntry = entry
          ? { ...entry, current_revision: savedRevision }
          : await apiFetch<Entry>('/products/' + payload.id)
        setEntry(savedEntry)
        setEntries((current) => {
          const exists = current.some((item) => item.id === savedEntry.id)
          return exists
            ? current.map((item) => (item.id === savedEntry.id ? savedEntry : item))
            : [...current, savedEntry]
        })
        setBaseline(structuredClone(payload))
        setForm((current) =>
          JSON.stringify(current) === JSON.stringify(snapshot)
            ? structuredClone(payload)
            : current,
        )
        if (!entry && options.updateUrl !== false) selectInUrl(payload.id)
        setTone('success')
        setSavedFlash(true)
        return true
      } catch (error) {
        const err = error as Error & { body?: ApiError; status?: number }
        if (err.status === 409 && entry) {
          try {
            const fresh = await apiFetch<Entry>(
              '/products/' + payload.id,
            )
            if (fresh.current_revision) {
              setEntry(fresh)
              setEntries((current) =>
                current.map((item) => (item.id === fresh.id ? fresh : item)),
              )
              setForm(normalizeProduct(fresh.current_revision.payload))
              setBaseline(normalizeProduct(fresh.current_revision.payload))
            }
            setTone('warning')
            setMessage('Карточка изменилась в другом окне. Загружена актуальная версия.')
          } catch {
            setTone('error')
            setMessage(err.body?.error?.message || err.message)
          }
        } else {
          setTone('error')
          setMessage(err.body?.error?.message || err.message)
        }
        return false
      } finally {
        savingRef.current = false
        setBusy(false)
      }
    },
    [busy, entry, form, selectInUrl],
  )

  useEffect(() => {
    if (
      !dirty ||
      busy ||
      Boolean(productValidationMessage(form))
    ) {
      return
    }
    const timer = window.setTimeout(() => {
      void saveDraft(form)
    }, AUTOSAVE_DELAY)
    return () => window.clearTimeout(timer)
  }, [dirty, busy, entry, form, saveDraft])

  useEffect(() => {
    if (!drawerOpen) return

    function flushDraft() {
      if (dirty && !busy) void saveDraft(form)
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
  }, [busy, dirty, drawerOpen, form, saveDraft])

  useEffect(() => {
    if (!drawerOpen) return
    closeButtonRef.current?.focus({ preventScroll: true })
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeDrawerRef.current()
        return
      }
      if (event.key !== 'Tab' || !drawerRef.current) return
      const focusable = drawerRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
      )
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      lastTriggerRef.current?.focus({ preventScroll: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawerOpen])

  function changeForm(update: (current: ProductPayload) => ProductPayload) {
    if (!canEdit) return
    setForm(update)
    setSavedFlash(false)
    setMessage('')
  }

  async function select(item: Entry, trigger?: HTMLElement) {
    if (busy || inlineSavingRef.current || editingPriceId) return
    if (dirty && !(await saveDraft(form))) return
    if (entry?.id === item.id) return
    if (!item.current_revision) return
    dismissedProductRef.current = null
    if (trigger) lastTriggerRef.current = trigger
    const payload = normalizeProduct(item.current_revision.payload)
    setEntry(item)
    setForm(payload)
    setBaseline(structuredClone(payload))
    setDrawerOpen(true)
    selectInUrl(payload.id)
    setMessage('')
    setSavedFlash(false)
  }

  function createDraft(trigger?: HTMLElement) {
    if (busy || catalogLoadState !== 'ready') return
    if (trigger) lastTriggerRef.current = trigger
    setEntry(null)
    const empty = emptyProduct()
    setForm(empty)
    setBaseline(structuredClone(empty))
    setDrawerOpen(true)
    selectInUrl(null)
    setMessage('')
    setTone('info')
    setSavedFlash(false)
  }

  function resetDrawer() {
    dismissedProductRef.current = selectedParam || entry?.current_revision?.payload.id || null
    setDrawerOpen(false)
    setEntry(null)
    const empty = emptyProduct()
    setForm(empty)
    setBaseline(structuredClone(empty))
    selectInUrl(null)
    setMessage('')
    setTone('info')
    setSavedFlash(false)
    window.requestAnimationFrame(() => lastTriggerRef.current?.focus({ preventScroll: true }))
  }

  async function closeDrawer() {
    if (busy) return
    if (!dirty) {
      resetDrawer()
      return
    }
    if (!entry && productValidationMessage(form)) {
      if (window.confirm('Новая карточка не сохранена. Закрыть без сохранения?')) {
        resetDrawer()
      }
      return
    }
    if (!(await saveDraft(form, { updateUrl: false }))) {
      if (
        !entry &&
        window.confirm('Не удалось сохранить новую карточку. Закрыть без сохранения?')
      ) {
        resetDrawer()
      }
      return
    }
    resetDrawer()
  }

  function discardNewDraft() {
    if (busy || entry) return
    if (!dirty || window.confirm('Новая карточка не сохранена. Закрыть без сохранения?')) {
      resetDrawer()
    }
  }

  closeDrawerRef.current = () => {
    void closeDrawer()
  }

  async function moveSelection(offset: -1 | 1) {
    if (!entry || busy) return
    const currentIndex = filtered.findIndex((item) => item.id === entry.id)
    const next = filtered[currentIndex + offset]
    if (next) {
      const nextIndex = filtered.findIndex((item) => item.id === next.id)
      changePage(Math.floor(nextIndex / PAGE_SIZE))
      await select(next)
    }
  }

  async function archive() {
    if (!canEdit || !entry?.current_revision || busy) return
    if (!window.confirm('Отправить товар «' + (form.name || form.id) + '» в архив?')) return
    if (dirty && !(await saveDraft(form))) return
    setBusy(true)
    try {
      const fresh = await apiFetch<Entry>(
        '/products/' + form.id,
      )
      if (!fresh.current_revision) throw new Error('Не удалось загрузить актуальную карточку.')
      await apiFetch('/products/' + form.id + '/archive', {
        method: 'POST',
        body: JSON.stringify({
          expected_revision_id: fresh.current_revision.id,
        }),
      })
      setEntry(null)
      setDrawerOpen(false)
      const empty = emptyProduct()
      setForm(empty)
      setBaseline(structuredClone(empty))
      selectInUrl(null)
      await load()
      setTone('success')
      setMessage('Товар отправлен в архив.')
      setSavedFlash(false)
    } catch (error) {
      const err = error as Error & { body?: ApiError }
      setTone('error')
      setMessage(err.body?.error?.message || err.message)
    } finally {
      setBusy(false)
    }
  }

  function imageFor(payload?: ProductPayload) {
    if (!payload) return undefined
    const ref = payload.gallery?.[0]
    if (ref) {
      const asset = mediaAssets.find((item) => item.id === ref.asset_id)
      const version = asset?.versions.find((item) => item.id === ref.version_id)
      const variant = version?.variants.find((item) => item.name === ref.variant)
      if (variant?.url) return variant.url
    }
    return payload.image || payload.images?.[0]
  }

  function categoryLabel(payload?: ProductPayload) {
    if (!payload?.category) return 'Без категории'
    return names.get(payload.category) || payload.category
  }

  function subcategoryLabel(payload?: ProductPayload) {
    if (!payload?.subcategory) return ''
    return (
      categories
        .find((category) => category.id === payload.category)
        ?.subcategories.find((subcategory) => subcategory.id === payload.subcategory)
        ?.name || ''
    )
  }

  const currentIndex = entry ? filtered.findIndex((item) => item.id === entry.id) : -1
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const visiblePage = Math.min(currentPage, pageCount - 1)
  const visibleEntries = filtered.slice(
    visiblePage * PAGE_SIZE,
    (visiblePage + 1) * PAGE_SIZE,
  )
  useEffect(() => {
    setCurrentPage(0)
  }, [filter, categoryFilter, sortOrder, viewMode, issue])

  useEffect(() => {
    setCurrentPage((page) => Math.min(page, pageCount - 1))
  }, [pageCount])

  function changePage(page: number) {
    const nextPage = Math.max(0, Math.min(pageCount - 1, page))
    if (nextPage === visiblePage) return
    shouldScrollToPageRef.current = true
    setCurrentPage(nextPage)
  }

  useEffect(() => {
    if (!shouldScrollToPageRef.current) return
    shouldScrollToPageRef.current = false
    productListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [visiblePage])

  return (
    <Panel>
      <div className={styles.toolbar}>
        <div className={styles.searchBox}>
          <input className="input" value={filter} onChange={event => setFilter(event.target.value)}
            placeholder="Поиск по товарам" aria-label="Поиск по товарам" />
          <details className={styles.quality} onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
          }} onKeyDown={event => {
            if (event.key === 'Escape') {
              event.currentTarget.open = false
              event.currentTarget.querySelector('summary')?.focus()
            }
          }}>
            <summary title={issue || 'Контроль качества'} aria-label={'Контроль качества' + (issue ? ' · ' + issue : '')}
              data-active={!!issue}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <path d="M3 5h18l-7 8v6l-4 2v-8z" strokeLinejoin="round" />
              </svg>
              {issue && <span>{quality.get(issue)?.size}</span>}
            </summary>
            <div className={styles.qualityMenu}>
              <strong>Контроль качества</strong>
              <small>Весь каталог, включая скрытые карточки</small>
              {[['', entries.length] as const, ...Array.from(quality, ([key, ids]) => [key, ids.size] as const)]
                .map(([key, count]) => (
                  <button type="button" key={key} aria-pressed={issue === key} onClick={event => {
                    setIssue(key)
                    const box = event.currentTarget.closest('details')!
                    box.open = false
                    box.querySelector('summary')?.focus()
                  }}>{key || 'Все товары'}<b>{count}</b></button>
                ))}
            </div>
          </details>
        </div>
        <Select
          value={categoryFilter}
          onChange={setCategoryFilter}
          options={[{ value: '', label: 'Все категории' }, ...categoryOptions]}
          placeholder={catalogLoadState === 'loading' ? 'Загружаем категории…' : 'Все категории'}
          aria-label="Фильтр по категории"
          className={styles.categorySelect}
          disabled={catalogLoadState !== 'ready'}
        />
        <Select
          value={sortOrder}
          onChange={(value) => setSortOrder(value as SortOrder)}
          options={[
            { value: 'name', label: 'По названию' },
            { value: 'price-asc', label: 'Сначала дешевле' },
            { value: 'price-desc', label: 'Сначала дороже' },
          ]}
          aria-label="Сортировка товаров"
          className={styles.sortSelect}
        />
        <div className={styles.viewToggle} role="group" aria-label="Вид каталога">
          <button
            type="button"
            className={viewMode === 'table' ? styles.viewActive : ''}
            aria-pressed={viewMode === 'table'}
            onClick={() => setViewMode('table')}
          >
            Таблица
          </button>
          <button
            type="button"
            className={viewMode === 'cards' ? styles.viewActive : ''}
            aria-pressed={viewMode === 'cards'}
            onClick={() => setViewMode('cards')}
          >
            Карточки
          </button>
        </div>
        {canEdit ? <button
          type="button"
          className="btn btn-primary"
          onClick={(event) => createDraft(event.currentTarget)}
          disabled={busy || catalogLoadState !== 'ready'}
        >
          Новый товар
        </button> : null}
      </div>

      {message && !drawerOpen ? <StatusBanner tone={tone}>{message}</StatusBanner> : null}

      <div className={styles.resultsHead}>
        {issue && <button className="btn btn-ghost" type="button" onClick={() => setIssue('')}
          aria-label={'Снять фильтр ' + issue}>{issue} ×</button>}
        <span>
          {catalogLoadState === 'loading'
            ? 'Загружаем товары…'
            : catalogLoadState === 'error'
              ? 'Каталог недоступен'
              : formatProductCount(filtered.length)}
        </span>
        <div className={styles.resultsActions}>
          {canEdit ? (
            <div className={styles.sbisImport}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => void startSbisImport()}
                disabled={
                  busy || dirty || sbisImportStarting || sbisImportStatus?.status === 'running'
                }
              >
                {sbisImportStarting
                  ? 'Запускаем…'
                  : sbisImportStatus?.status === 'running'
                    ? 'Импорт…'
                    : 'Обновить из СБИС'}
              </button>
              {sbisImportStatus?.status === 'running' ? (
                <div className={styles.sbisImportProgress} role="status" aria-live="polite">
                  <span>
                    Импорт {Math.round(Math.max(0, Math.min(100, sbisImportStatus.percent)))}%
                  </span>
                  <progress
                    value={Math.max(0, Math.min(100, sbisImportStatus.percent))}
                    max={100}
                    aria-label="Импорт из СБИС"
                  />
                </div>
              ) : null}
              {sbisImportStatus?.status === 'done' ? (
                <span className={styles.sbisImportStatus} role="status" aria-live="polite">
                  {formatSbisImportSummary(sbisImportStatus)}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {sbisImportStatus?.status === 'error' ? (
        <StatusBanner tone="error">
          {sbisImportStatus.message || sbisImportStatus.error || 'Импорт из СБИС завершился с ошибкой.'}
        </StatusBanner>
      ) : null}
      {sbisImportError ? <StatusBanner tone="error">{sbisImportError}</StatusBanner> : null}

      {catalogLoadState === 'loading' ? (
        <div className={styles.loadingState} role="status" aria-live="polite">
          <strong>Проверяем наличие товаров…</strong>
          <div className={styles.loadingRows} aria-hidden="true">
            {Array.from({ length: 5 }, (_, index) => (
              <div className={styles.loadingRow} key={index}>
                <span />
                <span />
                <span />
              </div>
            ))}
          </div>
        </div>
      ) : catalogLoadState === 'error' ? (
        <div className={styles.emptyState}>
          <strong>Не удалось загрузить каталог</strong>
          <span>Проверьте подключение и попробуйте ещё раз.</span>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setMessage('')
              void load(selectedParam || undefined, true).catch((error: Error & { body?: ApiError }) => {
                setTone('error')
                setMessage(error.body?.error?.message || error.message)
              })
            }}
          >
            Повторить загрузку
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className={styles.emptyState}>
          <strong>{entries.length === 0 ? 'В каталоге пока нет товаров' : 'Товары не найдены'}</strong>
          <span>
            {entries.length === 0
              ? 'Создайте первую карточку товара.'
              : 'Измените запрос или выберите другую категорию.'}
          </span>
          {entries.length === 0 ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={(event) => createDraft(event.currentTarget)}
            >
              Новый товар
            </button>
          ) : null}
        </div>
      ) : viewMode === 'table' ? (
        <div
          ref={productListRef}
          className={styles.tableScroll}
          role="region"
          aria-label="Товары в таблице"
          tabIndex={0}
        >
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Товар</th>
                <th scope="col">Категория</th>
                <th scope="col">Цена</th>
                <th scope="col" className={styles.arrowColumn} aria-label="Открыть карточку" />
              </tr>
            </thead>
            <tbody>
              {visibleEntries.map((item) => {
                const payload = item.current_revision?.payload
                if (!payload) return null
                return (
                  <tr
                    key={item.id}
                    tabIndex={0}
                    aria-label={'Открыть товар ' + (payload.name || payload.id)}
                    onClick={(event) => void select(item, event.currentTarget)}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget) return
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        void select(item, event.currentTarget)
                      }
                    }}
                    className={entry?.id === item.id ? styles.activeRow : ''}
                  >
                    <td>
                      <div className={styles.productIdentity}>
                        <ProductImage src={imageFor(payload)} name={payload.name} small />
                        <span>
                          <strong>{payload.name || 'Без названия'}</strong>
                          <small>{payload.id}</small>
                          {payload.description ? (
                            <small className={styles.descriptionPreview}>
                              {payload.description}
                            </small>
                          ) : null}
                        </span>
                      </div>
                    </td>
                    <td
                      className={styles.inlineCell}
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      <Select
                        value={payload.category}
                        onChange={(value) =>
                          void updateInlineProduct(item, {
                            ...payload,
                            category: value,
                            subcategory: undefined,
                          })
                        }
                        options={
                          categoryOptions.some((option) => option.value === payload.category)
                            ? categoryOptions
                            : [
                                {
                                  value: payload.category,
                                  label: categoryLabel(payload),
                                },
                                ...categoryOptions,
                              ]
                        }
                        aria-label={'Категория товара ' + (payload.name || payload.id)}
                        className={styles.inlineSelect}
                        disabled={!canEdit || busy || inlineSavingId !== null || catalogLoadState !== 'ready'}
                      />
                      {subcategoryLabel(payload) ? (
                        <small className={styles.subcategory}>{subcategoryLabel(payload)}</small>
                      ) : null}
                    </td>
                    <td
                      className={`${styles.priceCell} ${styles.inlineCell}`}
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      {!canEdit ? productPrice(payload.price) : payload.sbisId ? (
                        <span title="Цена изменяется в СБИС">{productPrice(payload.price)}</span>
                      ) : editingPriceId === item.id ? (
                        <input
                          ref={priceInputRef}
                          className={styles.inlinePriceInput}
                          type="text"
                          inputMode="decimal"
                          value={priceDraft}
                          aria-label={'Цена товара ' + (payload.name || payload.id)}
                          disabled={inlineSavingId !== null}
                          onChange={(event) => setPriceDraft(event.target.value)}
                          onBlur={() => {
                            if (cancelPriceEditRef.current) {
                              cancelPriceEditRef.current = false
                              return
                            }
                            void saveInlinePrice(item, priceDraft)
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault()
                              event.currentTarget.blur()
                            }
                            if (event.key === 'Escape') {
                              event.preventDefault()
                              cancelPriceEditRef.current = true
                              setEditingPriceId(null)
                            }
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          className={styles.inlineValue}
                          disabled={busy || inlineSavingId !== null}
                          onClick={() => {
                            setPriceDraft(payload.price === undefined ? '' : String(payload.price))
                            setEditingPriceId(item.id)
                          }}
                          aria-label={'Изменить цену товара ' + (payload.name || payload.id)}
                        >
                          {inlineSavingId === item.id ? 'Сохраняем…' : productPrice(payload.price)}
                        </button>
                      )}
                    </td>
                    <td className={styles.arrowColumn}>
                      <ArrowIcon direction="right" />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={productListRef} className={styles.cardGrid}>
          {visibleEntries.map((item) => {
            const payload = item.current_revision?.payload
            if (!payload) return null
            return (
              <article key={item.id} className={styles.productCard}>
                <button
                  type="button"
                  className={styles.cardOpen}
                  onClick={(event) => void select(item, event.currentTarget)}
                  disabled={busy}
                >
                  <ProductImage src={imageFor(payload)} name={payload.name} />
                  <span className={styles.cardBody}>
                    <span className={styles.cardTitle}>{payload.name || 'Без названия'}</span>
                    <span className={styles.cardMeta}>
                      {categoryLabel(payload)}
                      {subcategoryLabel(payload) ? ' / ' + subcategoryLabel(payload) : ''}
                    </span>
                    {payload.description ? (
                      <span className={styles.cardDescription}>{payload.description}</span>
                    ) : null}
                    {payload.features?.length ? (
                      <span className={styles.cardFeatures}>
                        {payload.features.slice(0, 2).join(', ')}
                      </span>
                    ) : null}
                    <span className={styles.cardPrice}>{productPrice(payload.price)}</span>
                  </span>
                </button>
              </article>
            )
          })}
        </div>
      )}

      {catalogLoadState === 'ready' && filtered.length > PAGE_SIZE ? (
        <nav className={styles.pagination} aria-label="Страницы каталога">
          <span>
            Страница {PRODUCT_NUMBER_FORMATTER.format(visiblePage + 1)} из{' '}
            {PRODUCT_NUMBER_FORMATTER.format(pageCount)}
          </span>
          <div>
            <button
              type="button"
              className={styles.pageButton}
              aria-label="Предыдущая страница"
              disabled={visiblePage === 0}
              onClick={() => changePage(visiblePage - 1)}
            >
              <ArrowIcon direction="left" />
            </button>
            <button
              type="button"
              className={styles.pageButton}
              aria-label="Следующая страница"
              disabled={visiblePage >= pageCount - 1}
              onClick={() => changePage(visiblePage + 1)}
            >
              <ArrowIcon direction="right" />
            </button>
          </div>
        </nav>
      ) : null}

      {drawerOpen ? (
        <div className={styles.drawerLayer}>
          <button
            type="button"
            className={styles.backdrop}
            aria-label="Закрыть карточку товара"
            onClick={() => void closeDrawer()}
            disabled={busy}
          />
          <aside
            ref={drawerRef}
            className={styles.drawer}
            role="dialog"
            aria-modal="true"
            aria-labelledby="product-drawer-title"
          >
            <header className={styles.drawerHeader}>
              <div className={styles.drawerHeading}>
                <h2 id="product-drawer-title">
                  {entry ? form.name || form.id : 'Новый товар'}
                </h2>
              </div>
              <div className={styles.drawerActions}>
                <button
                  type="button"
                  className={styles.iconButton}
                  aria-label="Предыдущий товар"
                  disabled={busy || currentIndex <= 0}
                  onClick={() => void moveSelection(-1)}
                >
                  <ArrowIcon direction="left" />
                </button>
                <button
                  type="button"
                  className={styles.iconButton}
                  aria-label="Следующий товар"
                  disabled={busy || currentIndex < 0 || currentIndex >= filtered.length - 1}
                  onClick={() => void moveSelection(1)}
                >
                  <ArrowIcon direction="right" />
                </button>
                <button
                  ref={closeButtonRef}
                  type="button"
                  className={styles.iconButton}
                  aria-label="Закрыть карточку"
                  disabled={busy}
                  onClick={() => void closeDrawer()}
                >
                  <CloseIcon />
                </button>
              </div>
            </header>

            <form
              className={styles.drawerBody}
              onSubmit={(event) => event.preventDefault()}
            >
              <fieldset disabled={!canEdit} className={styles.drawerFields}>
              {message && !validationMessage ? (
                <div className={styles.drawerNotice}>
                  <StatusBanner tone={tone}>{message}</StatusBanner>
                </div>
              ) : null}
              {!entry ? (
                <Field
                  label="Код товара"
                  value={form.id}
                  onChange={(value) =>
                    changeForm((current) => ({ ...current, id: value }))
                  }
                />
              ) : null}
              {validationMessage ? (
                <div className={styles.formValidation}>
                  <StatusBanner tone="warning">{validationMessage}</StatusBanner>
                </div>
              ) : null}
              <Field
                label="Название"
                value={form.name}
                disabled={Boolean(entry && form.sbisId)}
                onChange={(value) =>
                  changeForm((current) => ({ ...current, name: value }))
                }
              />
              <SelectField
                label="Категория"
                value={form.category}
                onChange={(value) =>
                  changeForm((current) => ({
                    ...current,
                    category: value,
                    subcategory: undefined,
                  }))
                }
                options={categoryOptions}
                placeholder={
                  catalogLoadState !== 'ready'
                    ? 'Загружаем категории…'
                    : categoryOptions.length
                      ? 'Выберите категорию'
                      : 'Нет доступных категорий'
                }
                disabled={busy || catalogLoadState !== 'ready' || categoryOptions.length === 0}
              />
              <SelectField
                label="Подкатегория"
                value={form.subcategory || ''}
                onChange={(value) =>
                  changeForm((current) => ({
                    ...current,
                    subcategory: value || undefined,
                  }))
                }
                options={subcategoryOptions}
                placeholder={
                  !form.category
                    ? 'Сначала выберите категорию'
                    : subcategoryOptions.length
                      ? 'Не указана'
                      : 'Нет подкатегорий'
                }
                disabled={!form.category || busy || subcategoryOptions.length === 0}
              />
              <Field
                label="Цена"
                type="number"
                disabled={Boolean(entry && form.sbisId)}
                min={0}
                step="any"
                value={form.price === undefined ? '' : String(form.price)}
                onChange={(value) => {
                  const normalized = value.trim()
                  changeForm((current) => ({
                    ...current,
                    price: normalized === '' ? undefined : Number(normalized),
                  }))
                }}
              />
              {entry && form.sbisId ? (
                <p className="field-hint">Название и цена изменяются в СБИС.</p>
              ) : null}
              <Field
                label="Описание"
                value={form.description}
                onChange={(value) =>
                  changeForm((current) => ({ ...current, description: value }))
                }
                multiline
              />

              <fieldset className={styles.features}>
                <legend>Особенности</legend>
                {form.features.map((feature, index) => (
                  <div className={styles.featureRow} key={'feature-' + index}>
                    <input
                      className="input"
                      value={feature}
                      aria-label={'Особенность ' + (index + 1)}
                      onChange={(event) =>
                        changeForm((current) => ({
                          ...current,
                          features: current.features.map((item, itemIndex) =>
                            itemIndex === index ? event.target.value : item,
                          ),
                        }))
                      }
                    />
                    <button
                      type="button"
                      className={styles.removeFeature}
                      aria-label={'Удалить особенность ' + (index + 1)}
                      onClick={() =>
                        changeForm((current) => ({
                          ...current,
                          features: current.features.filter(
                            (_, itemIndex) => itemIndex !== index,
                          ),
                        }))
                      }
                    >
                      <CloseIcon />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className={styles.addFeature}
                  onClick={() =>
                    changeForm((current) => ({
                      ...current,
                      features: [...current.features, ''],
                    }))
                  }
                  disabled={busy}
                >
                  Добавить особенность
                </button>
              </fieldset>

              <MediaPicker
                label="Главное фото"
                readOnly={!canEdit}
                value={form.gallery?.[0] || null}
                assets={mediaAssets}
                assetsLoading={mediaLoading}
                assetsError={mediaError}
                onRetryAssets={loadMediaAssets}
                onChange={(media) =>
                  changeForm((current) => ({
                    ...current,
                    gallery: media
                      ? [
                          {
                            ...media,
                            alt:
                              media.alt ||
                              mediaAssets.find((asset) => asset.id === media.asset_id)?.title ||
                              '',
                          },
                        ]
                      : [],
                  }))
                }
              />

              {entry ? (
                <details className="sites-support">
                  <summary>Для поддержки</summary>
                  <Field
                    label="Код товара"
                    value={form.id}
                    onChange={() => {}}
                    disabled
                  />
                </details>
              ) : null}
              </fieldset>
            </form>

            {canEdit ? <footer className={styles.drawerFooter}>
              <span
                className={styles.saveState}
                data-state={validationMessage ? 'error' : 'default'}
                role="status"
                aria-live="polite"
              >
                {busy
                  ? 'Сохранение…'
                  : validationMessage
                    ? 'Не сохранено'
                    : dirty
                      ? 'Изменения сохраняются автоматически'
                      : savedFlash
                        ? 'Изменения сохранены'
                        : 'Автосохранение включено'}
              </span>
              <div className={styles.drawerFooterActions}>
                {!entry && dirty ? (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy}
                    onClick={discardNewDraft}
                  >
                    Закрыть без сохранения
                  </button>
                ) : null}
                {entry ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busy}
                    onClick={() => void archive()}
                  >
                    В архив
                  </button>
                ) : null}
              </div>
            </footer> : null}
          </aside>
        </div>
      ) : null}
    </Panel>
  )
}
