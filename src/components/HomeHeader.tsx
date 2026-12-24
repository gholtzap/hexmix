import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./ExtensionPage.module.css";

/** The header of the home page and of the sample sites. */
export default function HomeHeader({ className = "", children }: { className?: string; children?: ReactNode }) {
  return <header className={`${styles.header} ${className}`}>
    <Link className={styles.brand} href="/" prefetch={false} aria-label="Hexmix"><img src="/hexmix-mark.webp" width={36} height={36} alt="" decoding="async" fetchPriority="high" /><span>Hexmix</span></Link>
    <div className={styles.links}>
      {children}
      <a className={`icon-button ${styles.github}`} href="https://github.com/gholtzap/hexmix" target="_blank" rel="noopener noreferrer" aria-label="View Hexmix on GitHub" aria-describedby="home-github-tooltip"><i aria-hidden="true" /><span className="control-tooltip" role="tooltip" id="home-github-tooltip">View Hexmix on GitHub</span></a>
    </div>
  </header>;
}

export const ChromeLogo = ({ size = 24 }: { size?: number }) => <img src="/chrome.svg" width={size} height={size} alt="" />;
