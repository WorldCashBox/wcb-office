'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { Shell } from '@/components/Shell'
import { api, type User } from '@/lib/api'
import { ProductDirectory } from './ProductDirectory'
import { ProductsEditor } from './products-editor'
import { TaxonomyEditor } from './taxonomy-editor'
import { StatusBanner } from './fields'
import './workspace.css'

export function CatalogWorkspace({ categories = false, directory = false }: { categories?: boolean; directory?: boolean }) {
  const [user, setUser] = useState<User | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let current = true
    api<User>('/api/v1/auth/me')
      .then((result) => { if (current) setUser(result) })
      .catch(() => { if (current) setError('Не удалось загрузить доступ к каталогу.') })
    return () => { current = false }
  }, [])

  const hasCatalog = user?.org_id === 'wcb' && user.modules.includes('products')
  const canEdit = user?.role === 'manager' || user?.role === 'admin' || user?.role === 'integrator'

  return (
    <Shell title="Товары">
      <div className="catalog-workspace">
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {!user && !error ? <p role="status">Загрузка каталога…</p> : null}
        {user && !hasCatalog ? <ProductDirectory details={user.modules.includes('products')} canEdit={canEdit && user.modules.includes('products')} /> : null}
        {hasCatalog ? (
          <>
            <nav className="catalog-tabs" aria-label="Разделы каталога">
              <Link href="/products" aria-current={!categories && !directory ? 'page' : undefined}>Товары</Link>
              <Link href="/products/categories" aria-current={categories ? 'page' : undefined}>Категории</Link>
              <Link href="/products/directory" aria-current={directory ? 'page' : undefined}>Справочник</Link>
            </nav>
            {directory ? <ProductDirectory details canEdit={canEdit} canPlace={user.modules.includes('sites')}
              canMigrate={user?.role === 'admin' && user.modules.includes('sites')} /> : categories ? <TaxonomyEditor canEdit={canEdit} /> : (
              <Suspense fallback={<p role="status">Загрузка товаров…</p>}>
                <ProductsEditor canEdit={canEdit} />
              </Suspense>
            )}
          </>
        ) : null}
      </div>
    </Shell>
  )
}
