import Link from "next/link";

type Props = {
  href?: string | null;
  showOfficeBadge?: boolean;
  className?: string;
};

export function BrandLockup({ href = "/", showOfficeBadge = false, className = "" }: Props) {
  const inner = (
    <>
      <img
        className="brand-lockup__mark"
        src="/brand/logo-icon.png"
        alt=""
        width={32}
        height={32}
        decoding="async"
      />
      <span className="brand-lockup__copy">
        <span className="brand-lockup__text">
          <span className="brand-lockup__world">World</span>
          <span className="brand-lockup__cashbox">Cashbox</span>
        </span>
        {showOfficeBadge ? <span className="brand-lockup__subtitle">Office</span> : null}
      </span>
    </>
  );

  if (href) {
    return (
      <Link href={href} className={`brand-lockup ${className}`.trim()} aria-label="WorldCashbox Office">
        {inner}
      </Link>
    );
  }

  return <div className={`brand-lockup ${className}`.trim()}>{inner}</div>;
}
