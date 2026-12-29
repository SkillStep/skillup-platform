export type PublishedLandingBanner = Readonly<{
  parameter: string;
  package: string;
  altText: string;
  desktopSrc: string;
  mobileSrc: string;
  desktopWidth: number;
  desktopHeight: number;
  mobileWidth: number;
  mobileHeight: number;
  version: string;
}>;

export const DEFAULT_LANDING_BANNER: PublishedLandingBanner = {
  parameter: "default",
  package: "default",
  altText:
    "SkillUp Premium: Learn AI Skills through games for better earning. Game khelo, Skill seekho, Zyada kamao. Trusted by learners across Pakistan.",
  desktopSrc: "/landing/skillup-premium-banner-v2.jpg",
  mobileSrc: "/landing/skillup-premium-banner-mobile-v3.jpg",
  desktopWidth: 1600,
  desktopHeight: 639,
  mobileWidth: 864,
  mobileHeight: 1152,
  version: "default",
};

export async function loadPublishedLandingBanner(
  apiBaseUrl: string,
  parameter: string,
): Promise<PublishedLandingBanner> {
  const normalized = parameter.trim().toLowerCase() || "default";
  try {
    const response = await fetch(
      new URL(`/v1/public/landing-campaigns/${encodeURIComponent(normalized)}`, apiBaseUrl),
      {
        cache: "no-store",
        signal: AbortSignal.timeout(4_000),
      },
    );
    if (!response.ok) return DEFAULT_LANDING_BANNER;
    const body = (await response.json()) as Readonly<{ campaign?: PublishedLandingBanner }>;
    return body.campaign ?? DEFAULT_LANDING_BANNER;
  } catch {
    return DEFAULT_LANDING_BANNER;
  }
}
