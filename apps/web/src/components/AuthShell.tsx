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

/** Three bent bars — same gesture as logo-icon, for background scatter. */
function LogoStroke({
  x,
  y,
  scale = 1,
  rotate = 0,
  opacity = 0.14,
}: {
  x: number;
  y: number;
  scale?: number;
  rotate?: number;
  opacity?: number;
}) {
  return (
    <g
      className="auth-shell__stroke"
      transform={`translate(${x} ${y}) rotate(${rotate}) scale(${scale})`}
      opacity={opacity}
    >
      <path d="M0 72V28L28 0h10L10 28v44H0Z" />
      <path d="M22 72V28L50 0h10L32 28v44H22Z" />
      <path d="M44 72V28L72 0h10L54 28v44H44Z" />
    </g>
  );
}

function StrokeField() {
  return (
    <svg
      className="auth-shell__strokes"
      viewBox="0 0 1440 900"
      preserveAspectRatio="xMidYMid slice"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <LogoStroke x={-40} y={40} scale={2.4} rotate={-8} opacity={0.11} />
      <LogoStroke x={1180} y={-30} scale={1.8} rotate={162} opacity={0.1} />
      <LogoStroke x={980} y={520} scale={2.1} rotate={48} opacity={0.09} />
      <LogoStroke x={60} y={580} scale={1.5} rotate={-132} opacity={0.12} />
      <LogoStroke x={620} y={-80} scale={1.2} rotate={96} opacity={0.08} />
      <LogoStroke x={1280} y={640} scale={1.35} rotate={-54} opacity={0.1} />
      <LogoStroke x={380} y={720} scale={0.95} rotate={18} opacity={0.13} />
      <LogoStroke x={760} y={280} scale={0.7} rotate={-168} opacity={0.07} />
      <LogoStroke x={180} y={220} scale={0.85} rotate={72} opacity={0.09} />
      <LogoStroke x={1080} y={180} scale={1.05} rotate={-98} opacity={0.08} />
      <LogoStroke x={480} y={40} scale={0.55} rotate={140} opacity={0.11} />
      <LogoStroke x={900} y={780} scale={1.6} rotate={-22} opacity={0.07} />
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
