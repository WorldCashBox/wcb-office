type IconProps = { size?: number; className?: string };

function stroke(props: IconProps) {
  return {
    width: props.size ?? 18,
    height: props.size ?? 18,
    viewBox: "0 0 24 24",
    fill: "none",
    className: props.className,
    "aria-hidden": true as const,
  };
}

const sw = 1.65;

export function IconOverview(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth={sw} />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth={sw} />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth={sw} />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth={sw} />
    </svg>
  );
}

export function IconKnowledge(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <path
        d="M5 5.5A2.5 2.5 0 0 1 7.5 3H19v15.5H7.5A2.5 2.5 0 0 0 5 21"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinejoin="round"
      />
      <path d="M5 5.5V21" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
      <path d="M9 8h6.5M9 12h5" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
    </svg>
  );
}

export function IconAnalytics(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <path d="M4 19.5h16" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
      <path
        d="M7 16.5V11M12 16.5V7M17 16.5v-5.5"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconMailings(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M4.5 8.5 12 13.5l7.5-5"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconContent(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <path
        d="M7 3.5h10a2 2 0 0 1 2 2v13l-3.5-2.2L12 19l-3.5-2.7L5 18.5v-13a2 2 0 0 1 2-2Z"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinejoin="round"
      />
      <path d="M9 8.5h6M9 12h4" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
    </svg>
  );
}

export function IconBoard(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <rect x="3.5" y="4.5" width="5" height="15" rx="1.25" stroke="currentColor" strokeWidth={sw} />
      <rect x="9.5" y="4.5" width="5" height="15" rx="1.25" stroke="currentColor" strokeWidth={sw} />
      <rect x="15.5" y="4.5" width="5" height="15" rx="1.25" stroke="currentColor" strokeWidth={sw} />
    </svg>
  );
}

export function IconDeals(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <path
        d="M4 7.5h16v11H4z"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinejoin="round"
      />
      <path d="M8 7.5V6a4 4 0 0 1 8 0v1.5" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
      <path d="M4 12h16" stroke="currentColor" strokeWidth={sw} />
    </svg>
  );
}

export function IconSite(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M3.5 12h17M12 3.5c2.4 2.6 3.6 5.5 3.6 8.5s-1.2 5.9-3.6 8.5M12 3.5C9.6 6.1 8.4 9 8.4 12s1.2 5.9 3.6 8.5"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </svg>
  );
}

export function IconMessages(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <path
        d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4H5.5A1.5 1.5 0 0 1 4 14.5z"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinejoin="round"
      />
      <path d="M8 9h8M8 12h5" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
    </svg>
  );
}

export function IconChat(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <path
        d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7A2.5 2.5 0 0 1 16.5 16H12l-4.5 3.5V16H7.5A2.5 2.5 0 0 1 5 13.5v-7Z"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconPeople(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <circle cx="9" cy="8" r="3" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M3.5 18.5c.7-2.8 2.8-4.2 5.5-4.2s4.8 1.4 5.5 4.2"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinecap="round"
      />
      <circle cx="16.5" cy="8.5" r="2.4" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M15 14.3c1.9.2 3.4 1.2 4.2 3.2"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconProfile(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <circle cx="12" cy="8.5" r="3.2" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M5.5 19c.8-3.2 3.2-5 6.5-5s5.7 1.8 6.5 5"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconLeads(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <path
        d="M5 7.5A2.5 2.5 0 0 1 7.5 5h9A2.5 2.5 0 0 1 19 7.5v9A2.5 2.5 0 0 1 16.5 19h-9A2.5 2.5 0 0 1 5 16.5v-9Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M5 9.5 12 14l7-4.5"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconAudit(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <path
        d="M8 4.5h8.5A2.5 2.5 0 0 1 19 7v12.5H8A2.5 2.5 0 0 1 5.5 17V7A2.5 2.5 0 0 1 8 4.5Z"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinejoin="round"
      />
      <path d="M9 9.5h6M9 13h5M9 16.5h3.5" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
    </svg>
  );
}

export function IconServer(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <rect x="4" y="4" width="16" height="6.5" rx="1.8" stroke="currentColor" strokeWidth={sw} />
      <rect x="4" y="13.5" width="16" height="6.5" rx="1.8" stroke="currentColor" strokeWidth={sw} />
      <path d="M7.5 7.25h.01M7.5 16.75h.01M11 7.25h5.5M11 16.75h5.5" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
    </svg>
  );
}

export function IconFinance(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <rect x="4" y="5.5" width="16" height="13" rx="2" stroke="currentColor" strokeWidth={sw} />
      <path d="M4 10h16" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
      <circle cx="8" cy="14.5" r="1.15" fill="currentColor" stroke="none" />
      <path d="M12 13.5h5.5" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
    </svg>
  );
}

/** Platform admin: offerings / org subscriptions. */
export function IconPlatform(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <path
        d="M12 3.5 19.5 7.5v9L12 20.5 4.5 16.5v-9L12 3.5Z"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinejoin="round"
      />
      <path d="M12 12v8.5M4.5 7.5 12 12l7.5-4.5" stroke="currentColor" strokeWidth={sw} strokeLinejoin="round" />
    </svg>
  );
}

/** External module: opens another product / tab. */
export function IconExternal(props: IconProps = {}) {
  return (
    <svg {...stroke({ ...props, size: props.size ?? 14 })}>
      <path
        d="M9 5.5h9.5V15M18.5 5.5 9.5 14.5M5.5 8v10.5H16"
        stroke="currentColor"
        strokeWidth={sw}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconDesk(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <path d="M4 10h16M7 10v8M17 10v8M4 18h16" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
      <path d="M8 6.5h8" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
    </svg>
  );
}

export function IconClients(props: IconProps = {}) {
  return (
    <svg {...stroke(props)}>
      <rect x="4" y="4.5" width="16" height="15" rx="2" stroke="currentColor" strokeWidth={sw} />
      <path d="M8 9h8M8 12.5h8M8 16h4.5" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
    </svg>
  );
}
