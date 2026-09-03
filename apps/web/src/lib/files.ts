export type EntityFileType = "project" | "resource" | "counterparty";

export type EntityFile = {
  id: string;
  link_id: string;
  original_name: string;
  mime_type: string;
  size: number;
  sha256?: string;
  entity_type: EntityFileType | string;
  entity_id: string;
  uploaded_by?: string | null;
  created_at?: string | null;
};

export function formatFileBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
