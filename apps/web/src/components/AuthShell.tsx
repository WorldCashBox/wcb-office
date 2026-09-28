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

/** Scattered logo marks — uniform scale + rotate only, no skew. */
const LOGO_STAMPS = [
  { left: "-4%", top: "2%", size: "22vw", rotate: -12, opacity: 0.12 },
  { left: "78%", top: "-6%", size: "18vw", rotate: 158, opacity: 0.1 },
  { left: "68%", top: "58%", size: "20vw", rotate: 42, opacity: 0.09 },
  { left: "2%", top: "62%", size: "16vw", rotate: -128, opacity: 0.11 },
  { left: "42%", top: "-8%", size: "12vw", rotate: 88, opacity: 0.08 },
  { left: "86%", top: "70%", size: "14vw", rotate: -48, opacity: 0.1 },
  { left: "28%", top: "78%", size: "11vw", rotate: 16, opacity: 0.12 },
  { left: "52%", top: "32%", size: "8vw", rotate: -162, opacity: 0.07 },
  { left: "14%", top: "28%", size: "9vw", rotate: 64, opacity: 0.09 },
  { left: "72%", top: "22%", size: "10vw", rotate: -92, opacity: 0.08 },
  { left: "36%", top: "8%", size: "7vw", rotate: 132, opacity: 0.1 },
  { left: "58%", top: "82%", size: "15vw", rotate: -24, opacity: 0.07 },
] as const;

function StrokeField() {
  return (
    <div className="auth-shell__strokes" aria-hidden="true">
      {LOGO_STAMPS.map((s, i) => (
        <img
          key={i}
          className="auth-shell__stamp"
          src="/brand/logo-icon.png"
          alt=""
          width={240}
          height={240}
          decoding="async"
          style={{
            left: s.left,
            top: s.top,
            width: s.size,
            opacity: s.opacity,
            transform: `rotate(${s.rotate}deg)`,
          }}
        />
      ))}
    </div>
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
        <StrokeField />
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
