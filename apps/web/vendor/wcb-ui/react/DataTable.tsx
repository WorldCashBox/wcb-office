import type { ReactNode } from "react";
import styles from "./DataTable.module.css";

/** Shared table surface. Domain cells, sorting and filters belong to the caller. */
export function DataTable({ label, header, children, footer, minWidth = "64rem", className }: {
  label: string; header: ReactNode; children: ReactNode; footer?: ReactNode; minWidth?: string; className?: string;
}) {
  return <div className={[styles.card, className].filter(Boolean).join(" ")}>
    <div className={styles.scroll} role="region" aria-label={label} tabIndex={0}>
      <table className={styles.table} aria-label={label} style={{ minWidth }}>
        <thead>{header}</thead><tbody>{children}</tbody>
      </table>
    </div>
    {footer}
  </div>;
}
