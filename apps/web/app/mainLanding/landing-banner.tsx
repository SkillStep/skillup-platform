import Image from "next/image";
import type { ReactElement } from "react";

import styles from "./landing.module.css";

export type LandingBannerProps = Readonly<{
  desktopSrc: string;
  mobileSrc: string;
  alt: string;
  desktopWidth: number;
  desktopHeight: number;
  mobileWidth: number;
  mobileHeight: number;
  /**
   * Shift mobile cover crop up so bottom creative stays in frame.
   * `more` = stronger (AI tools); `footer` = Ranchers bottom logo/T&Cs.
   */
  mobileNudgeUp?: boolean | "more" | "footer";
  /** Show full mobile creative without top/bottom crop (Fiverr). */
  mobileFitContain?: boolean;
}>;

/**
 * Full-width campaign hero. Desktop/mobile art swap.
 * Mobile covers the hero slot edge-to-edge; desktop keeps natural ratio.
 */
export function LandingBanner({
  desktopSrc,
  mobileSrc,
  alt,
  desktopWidth,
  desktopHeight,
  mobileWidth,
  mobileHeight,
  mobileNudgeUp = false,
  mobileFitContain = false,
}: LandingBannerProps): ReactElement {
  const nudgeClass = mobileFitContain
    ? styles["bannerMobileFitContain"]
    : mobileNudgeUp === "footer"
      ? styles["bannerMobileNudgeUpFooter"]
      : mobileNudgeUp === "more"
        ? styles["bannerMobileNudgeUpMore"]
        : mobileNudgeUp
          ? styles["bannerMobileNudgeUp"]
          : null;
  const mobileClassName = nudgeClass
    ? `${styles["bannerImage"]} ${styles["bannerMobile"]} ${nudgeClass}`
    : `${styles["bannerImage"]} ${styles["bannerMobile"]}`;

  return (
    <div className={styles["bannerSwap"]}>
      <Image
        src={desktopSrc}
        alt={alt}
        width={desktopWidth}
        height={desktopHeight}
        className={`${styles["bannerImage"]} ${styles["bannerDesktop"]}`}
        priority
        sizes="(max-width: 900px) 100vw, 900px"
      />
      <Image
        src={mobileSrc}
        alt={alt}
        width={mobileWidth}
        height={mobileHeight}
        className={mobileClassName}
        priority
        sizes="(max-width: 720px) 100vw, 1px"
      />
    </div>
  );
}
