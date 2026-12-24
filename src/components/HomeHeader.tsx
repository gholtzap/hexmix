import Link from "next/link";
import type { ReactNode } from "react";

export default function HomeHeader({ children }: { children?: ReactNode }) {
  return <header className="home-header">
    <Link className="home-brand" href="/" prefetch={false}><img className="home-logo" src="/hexmix-mark.webp" width={44} height={44} alt="" decoding="async" fetchPriority="high" /><span className="home-wordmark">Hexmix</span></Link>
    <div className="home-header-actions">
      {children}
      <a className="icon-button home-github" href="https://github.com/gholtzap/hexmix" target="_blank" rel="noopener noreferrer" aria-label="View Hexmix on GitHub" aria-describedby="home-github-tooltip"><span className="home-github-icon" aria-hidden="true" /><span className="control-tooltip" role="tooltip" id="home-github-tooltip">View Hexmix on GitHub</span></a>
    </div>
  </header>;
}
