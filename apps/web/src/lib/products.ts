import { useEffect, useState } from "react";
import { api } from "@/lib/api";

export type Product = {
  id: string;
  name: string;
  code: string;
  variant: string | null;
  image_url: string | null;
  local_revision?: number | null;
  price?: string | null;
  stock?: string | null;
  specifications?: Record<string, string>;
  sbis_id?: string | null;
  exchange_mode?: "off" | "price" | "stock" | "price_stock";
};
export type CatalogSelection = { productId: string } | { equipmentId: string };
export type CatalogItem = { productId: string | null; equipmentId: string | null; label: string };
type ProductPage = { items: Product[]; has_more: boolean };

export function productLabel(product: Product) {
  return product.variant ? `${product.name} / ${product.variant}` : product.name;
}

export function useProducts(query: string, offset: number, limit: number, refresh = 0, details = false) {
  const [result, setResult] = useState<{ page?: ProductPage; error?: string; key: string } | null>(null);
  const key = (details ? "/directory?" : "?") + new URLSearchParams({ q: query.trim(), offset: String(offset), limit: String(limit) }).toString();
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      api<ProductPage>(`/api/v1/products${key}`, { skipAuthRedirect: true })
        .then((page) => { if (active) setResult({ page, key }); })
        .catch(() => { if (active) setResult({ error: "Не удалось загрузить товары", key }); });
    }, 200);
    return () => { active = false; window.clearTimeout(timer); };
  }, [key, refresh]);
  return result?.key === key ? result : null;
}
