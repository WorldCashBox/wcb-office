import { ReactNode } from "react";
import { BrandLockup } from "@/components/BrandLockup";
import { ThemeToggle } from "@/components/ThemeToggle";

type AuthShellProps = {
  /** Large product title left of the form */
  product?: string;
  /** Supporting line under the product title */
  line: string;
  /** Optional strip above the stage (e.g. demo banner) */
  banner?: ReactNode;
  /** Extra controls in the top bar next to theme toggle */
  barExtra?: ReactNode;
  /** Giant muted brand mark; left-aligned with product, runs under the form */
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
  line,
  banner,
  barExtra,
  wordmark = "WorldCash",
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
          <div className="auth-shell__story">
            <div className="auth-shell__story-deco" aria-hidden="true">
              <DeskMark />
            </div>
            <div className="auth-shell__story-copy">
              <p className="auth-shell__product" aria-hidden="true">
                {product}
              </p>
              <p className="auth-shell__line">{line}</p>
              <p className="auth-shell__wordmark" aria-hidden="true">
                {wordmark}
              </p>
            </div>
          </div>

          <div id="auth-content" className="auth-shell__panel">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
