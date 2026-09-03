"use client";

import { useCallback, useEffect, useState } from "react";
import { KbIconButton } from "@/components/kb/KbIconButton";
import { api } from "@/lib/api";
import { EntityFile, EntityFileType, formatFileBytes } from "@/lib/files";

type Props = {
  entityType: EntityFileType;
  entityId: string;
  editable: boolean;
  onError?: (msg: string) => void;
  onStatus?: (msg: string) => void;
};

export function EntityFiles({ entityType, entityId, editable, onError, onStatus }: Props) {
  const [items, setItems] = useState<EntityFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [pendingUnlink, setPendingUnlink] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!entityId) return;
    setLoading(true);
    try {
      const rows = await api<EntityFile[]>(
        `/api/v1/files?entity_type=${encodeURIComponent(entityType)}&entity_id=${encodeURIComponent(entityId)}`,
      );
      setItems(rows);
    } catch (e) {
      onError?.(e instanceof Error ? e.message : "Не удалось загрузить файлы");
    } finally {
      setLoading(false);
    }
  }, [entityId, entityType, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  async function upload(file: File) {
    setUploading(true);
    onError?.("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("entity_type", entityType);
      form.append("entity_id", entityId);
      await api<EntityFile>("/api/v1/files", { method: "POST", body: form });
      onStatus?.("Файл прикреплён");
      await load();
    } catch (e) {
      onError?.(e instanceof Error ? e.message : "Не удалось загрузить файл");
    } finally {
      setUploading(false);
    }
  }

  async function unlink(linkId: string) {
    onError?.("");
    try {
      await api(`/api/v1/files/links/${linkId}`, { method: "DELETE" });
      setPendingUnlink(null);
      onStatus?.("Файл отвязан");
      await load();
    } catch (e) {
      onError?.(e instanceof Error ? e.message : "Не удалось отвязать файл");
    }
  }

  return (
    <section className="kb-block">
      <div className="kb-section-head">
        <h2 className="section-title">Файлы</h2>
        {editable ? (
          <label className="kb-file-input">
            <span className="btn btn-ghost" aria-busy={uploading}>
              {uploading ? "Загружаю…" : "Прикрепить"}
            </span>
            <input
              type="file"
              disabled={uploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(file);
                e.target.value = "";
              }}
            />
          </label>
        ) : null}
      </div>

      {loading ? <p className="empty-hint">Загрузка…</p> : null}
      {!loading && items.length === 0 ? (
        <p className="empty-hint">{editable ? "Пока нет вложений." : "Нет вложений."}</p>
      ) : null}

      {items.length > 0 ? (
        <ul className="kb-files">
          {items.map((f) => (
            <li key={f.link_id}>
              <a href={`/api/v1/files/${f.id}/content`} target="_blank" rel="noreferrer">
                {f.original_name}
              </a>
              <span className="kb-files__meta">{formatFileBytes(f.size)}</span>
              {editable ? (
                pendingUnlink === f.link_id ? (
                  <span className="kb-files__confirm">
                    <button type="button" className="btn btn-danger-solid" onClick={() => void unlink(f.link_id)}>
                      Отвязать?
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => setPendingUnlink(null)}>
                      Нет
                    </button>
                  </span>
                ) : (
                  <KbIconButton
                    icon="unlink"
                    label={`Отвязать «${f.original_name}»`}
                    onClick={() => setPendingUnlink(f.link_id)}
                  />
                )
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
