import { ReactNode } from "react";
import { BrandLockup } from "@/components/BrandLockup";
import { ThemeToggle } from "@/components/ThemeToggle";

type AuthShellProps = {
  /** Background product mark (same treatment as wordmark) */
  product?: string;
  /** Optional strip above the stage (e.g. demo banner) */
  banner?: ReactNode;
  /** Extra controls in the top bar next to theme toggle */
  barExtra?: ReactNode;
  /** Giant muted brand mark under Office */
  wordmark?: string;
  children: ReactNode;
};

function DeskMark() {
  return (
    <svg
      className="auth-shell__desk"
      viewBox="0 0 420 520"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <g className="auth-shell__tile auth-shell__tile--a">
        <rect x="34" y="78" width="268" height="86" rx="12" />
        <rect x="56" y="102" width="132" height="10" rx="5" />
        <rect x="56" y="126" width="88" height="8" rx="4" />
        <circle cx="268" cy="121" r="10" />
      </g>
      <g className="auth-shell__tile auth-shell__tile--b">
        <rect x="86" y="198" width="268" height="86" rx="12" />
        <rect x="108" y="222" width="156" height="10" rx="5" />
        <rect x="108" y="246" width="104" height="8" rx="4" />
        <circle cx="320" cy="241" r="10" />
      </g>
      <g className="auth-shell__tile auth-shell__tile--c">
        <rect x="48" y="318" width="268" height="86" rx="12" />
        <rect x="70" y="342" width="118" height="10" rx="5" />
        <rect x="70" y="366" width="78" height="8" rx="4" />
        <circle cx="282" cy="361" r="10" />
      </g>
      <path
        className="auth-shell__rail"
        d="M18 52v416"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray="2 14"
      />
      <path
        className="auth-shell__rail auth-shell__rail--end"
        d="M402 52v416"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray="2 14"
      />
    </svg>
  );
}

export function AuthShell({
  product = "Office",
  banner,
  barExtra,
  wordmark = "WorldCashBox",
  children,
}: AuthShellProps) {
  return (
    <div className="auth-shell">
      <a href="#auth-content" className="skip-link">
        Перейти к форме
      </a>

      <div className="auth-shell__atmosphere" aria-hidden="true">
        <div className="auth-shell__wash" />
        <div className="auth-shell__rake" />
        <div className="auth-shell__grain" />
      </div>

      {banner ? <div className="auth-shell__banner">{banner}</div> : null}

      <header className="auth-shell__bar">
        <BrandLockup href={null} showOfficeBadge />
        <div className="auth-shell__bar-actions">
          {barExtra}
          <ThemeToggle />
        </div>
      </header>

      <main className="auth-shell__stage">
        <div className="auth-shell__anchor">
          <div id="auth-content" className="auth-shell__panel">
            {children}
          </div>

          <div className="auth-shell__marks" aria-hidden="true">
            <p className="auth-shell__mark auth-shell__mark--product">
              <svg
                className="auth-shell__logo"
                viewBox="0 0 32 32"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
              >
                <rect width="32" height="32" rx="8" fill="currentColor" />
                <path
                  fill="var(--login-paper)"
                  d="M8.5 30V18.2h2.65l2.9 7.35 2.9-7.35H19.5V30h-2.35v-7.1l-2.55 6.35h-1.5l-2.55-6.35V30H8.5Z"
                />
              </svg>
              {product}
              <span className="auth-shell__mark auth-shell__mark--brand">
                {wordmark}
                <span className="auth-shell__mark auth-shell__mark--tagline">
                  Рабочее пространство для вашей организации
                </span>
              </span>
            </p>
          </div>
        </div>

        <div className="auth-shell__cluster" aria-hidden="true">
          <DeskMark />
        </div>
      </main>
    </div>
  );
}
