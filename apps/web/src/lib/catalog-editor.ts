import { api } from "@/lib/api";

export type ApiError = {
  error: {
    code: string;
    message: string;
    details?: {
      expected?: string;
      actual?: string;
      fields?: Array<{ path: string; message: string }>;
      count?: number;
    };
  };
};

export function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  return api<T>("/api/v1/products/editor" + path, options);
}
