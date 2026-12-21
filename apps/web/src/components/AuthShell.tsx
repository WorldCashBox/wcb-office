import { ReactNode } from "react";
import { BrandLockup } from "@/components/BrandLockup";
import { ThemeToggle } from "@/components/ThemeToggle";

type AuthShellProps = {
  scrollable?: boolean;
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

export function AuthShell({
  scrollable = false,
  product = "Office",
  banner,
  barExtra,
  wordmark = "WorldCashbox",
  children,
}: AuthShellProps) {
  return (
    <div className={scrollable ? "auth-shell auth-shell--scrollable" : "auth-shell"}>
      <a href="#auth-content" className="skip-link">
        Перейти к форме
      </a>

      <div className="auth-shell__atmosphere" aria-hidden="true">
        <div className="auth-shell__wash" />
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
      </main>
    </div>
  );
}
