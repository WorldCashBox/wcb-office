"use client";

import { useEffect, useState } from "react";
import { ProductPicker } from "@/components/ProductPicker";
import { api } from "@/lib/api";
import type { Equipment } from "@/lib/clients";
import { type CatalogItem, type CatalogSelection, productLabel } from "@/lib/products";

type Choice = Pick<Equipment, "id" | "name" | "serial_number">;

export function TaskCatalogField({ clientId, taskId, item, onChange }: {
  clientId: string | null;
  taskId?: string;
  item: CatalogItem | null;
  onChange: (selection: CatalogSelection | null, label: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<{ key: string; rows: Choice[] } | null>(null);
  const key = `${clientId ?? ""}:${taskId ?? ""}`;
  const shouldLoad = Boolean(clientId && (open || item?.equipmentId));

  useEffect(() => {
    if (!shouldLoad) return;
    let active = true;
    const path = `/api/v1/clients/${clientId}`;
    const options = { skipAuthRedirect: true };
    async function load() {
      try {
        return await api<Choice[]>(`${path}/equipment`, options);
      } catch {
        if (!taskId) return [];
        return (await api<{ equipment: Choice[] }>(
          `${path}/engineer-view?task_id=${encodeURIComponent(taskId)}`, options,
        )).equipment;
      }
    }
    void load()
      .then((rows) => { if (active) setLoaded({ key, rows }); })
      .catch(() => { if (active) setLoaded({ key, rows: [] }); });
    return () => { active = false; };
  }, [clientId, key, shouldLoad, taskId]);

  const equipment = loaded?.key === key ? loaded.rows : [];
  const linked = equipment.find((row) => row.id === item?.equipmentId);
  const label = linked ? equipmentLabel(linked) : item?.label;
  function choose(selection: CatalogSelection | null, label: string) {
    setOpen(false);
    onChange(selection, label);
  }
  return (
    <div>
      {label ? <p>{label}</p> : null}
      <button className="btn btn-ghost" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label ? "Изменить привязку" : "Выбрать товар или оборудование"}
      </button>
      {label ? <button className="btn btn-ghost" type="button" onClick={() => choose(null, "")}>Снять привязку</button> : null}
      {open ? (
        <>
          {equipment.length ? (
            <label>
              <span>Оборудование клиента</span>
              <select className="input" value="" onChange={(event) => {
                const row = equipment.find((option) => option.id === event.target.value);
                if (row) choose({ equipmentId: row.id }, equipmentLabel(row));
              }}>
                <option value="">Выбрать оборудование</option>
                {equipment.map((row) => <option key={row.id} value={row.id}>{equipmentLabel(row)}</option>)}
              </select>
            </label>
          ) : null}
          <ProductPicker onPick={(product) => choose({ productId: product.id }, productLabel(product))} />
        </>
      ) : null}
    </div>
  );
}

function equipmentLabel(row: Choice) {
  return row.serial_number ? `${row.name} / ${row.serial_number}` : row.name;
}
