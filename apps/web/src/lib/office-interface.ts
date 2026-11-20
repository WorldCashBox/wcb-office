import type { User } from "@/lib/api";

export const officeInterfaces = {
  classic: { label: "Классический интерфейс", action: "Вернуться к классическому интерфейсу" },
  preview: { label: "Новый интерфейс", action: "Попробовать новый интерфейс" },
} as const;

export type OfficeInterface = keyof typeof officeInterfaces;
export type InterfaceAccount = Pick<User, "id" | "org_id">;

function preferenceKey(account: InterfaceAccount, preference: string) {
  return `wcb-office:${encodeURIComponent(account.org_id)}:${encodeURIComponent(account.id)}:${preference}`;
}

export function readOfficePreferenceRaw(account: InterfaceAccount, preference: string): string | null {
  try {
    return localStorage.getItem(preferenceKey(account, preference));
  } catch {
    return null;
  }
}

export function readOfficePreference(account: InterfaceAccount, preference: string): unknown {
  try {
    const value = readOfficePreferenceRaw(account, preference);
    return value === null ? undefined : JSON.parse(value);
  } catch {
    return undefined;
  }
}

export function saveOfficePreference(account: InterfaceAccount, preference: string, value: unknown) {
  localStorage.setItem(preferenceKey(account, preference), JSON.stringify(value));
}

export function readOfficeInterface(account: InterfaceAccount | null): OfficeInterface {
  return account && readOfficePreference(account, "interface") === "preview" ? "preview" : "classic";
}
