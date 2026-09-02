"use client";

import { ButtonHTMLAttributes, forwardRef } from "react";

export type KbIconName =
  | "edit"
  | "delete"
  | "plus"
  | "up"
  | "down"
  | "chevron"
  | "unlink"
  | "open"
  | "close";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label"> & {
  icon: KbIconName;
  label: string;
  danger?: boolean;
};

function Icon({ name }: { name: KbIconName }) {
  const common = {
    width: 16,
    height: 16,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };

  switch (name) {
    case "edit":
      return (
        <svg {...common}>
          <path d="M11.5 2.5l2 2L5.5 12.5H3.5v-2L11.5 2.5z" />
          <path d="M9.5 4.5l2 2" />
        </svg>
      );
    case "delete":
      return (
        <svg {...common}>
          <path d="M3.5 4.5h9" />
          <path d="M6 4.5V3.5h4v1" />
          <path d="M5.5 4.5l.5 8h4l.5-8" />
        </svg>
      );
    case "plus":
      return (
        <svg {...common}>
          <path d="M8 3.5v9M3.5 8h9" />
        </svg>
      );
    case "up":
      return (
        <svg {...common}>
          <path d="M8 12.5V3.5M4.5 7l3.5-3.5L11.5 7" />
        </svg>
      );
    case "down":
      return (
        <svg {...common}>
          <path d="M8 3.5v9M4.5 9l3.5 3.5L11.5 9" />
        </svg>
      );
    case "chevron":
      return (
        <svg {...common}>
          <path d="M5.5 3.5L10.5 8l-5 4.5" />
        </svg>
      );
    case "unlink":
      return (
        <svg {...common}>
          <path d="M6.5 9.5L4 12a2.1 2.1 0 003 3l1.2-1.2" />
          <path d="M9.5 6.5L12 4a2.1 2.1 0 00-3-3L7.8 2.2" />
          <path d="M3.5 3.5l9 9" />
        </svg>
      );
    case "open":
      return (
        <svg {...common}>
          <path d="M9 3.5h3.5V7" />
          <path d="M12.5 3.5L7.5 8.5" />
          <path d="M6.5 4.5H4.5a1 1 0 00-1 1v6a1 1 0 001 1h6a1 1 0 001-1V9.5" />
        </svg>
      );
    case "close":
      return (
        <svg {...common}>
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      );
  }
}

export const KbIconButton = forwardRef<HTMLButtonElement, Props>(function KbIconButton(
  { icon, label, danger, className, type = "button", ...rest },
  ref
) {
  const classes = ["kb-icon-btn", danger ? "is-danger" : "", className || ""].filter(Boolean).join(" ");
  return (
    <button ref={ref} type={type} className={classes} aria-label={label} title={label} {...rest}>
      <Icon name={icon} />
    </button>
  );
});
