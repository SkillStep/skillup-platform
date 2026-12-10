import { publicSkills, type PublicSkill } from "./public-catalog";

export type LaunchPath = Readonly<{
  slug: string;
  title: string;
  summary: string;
  status: "pilot" | "launch";
  levelId?: string;
  levelCount?: number;
  moduleCount?: number;
  estimatedMinutes?: number;
}>;

export const launchPaths: readonly LaunchPath[] = publicSkills.map((skill) => ({
  slug: skill.slug,
  title: skill.title,
  summary: skill.summary,
  status: skill.status,
  ...(skill.levelId ? { levelId: skill.levelId } : {}),
  ...(skill.levelCount !== undefined ? { levelCount: skill.levelCount } : {}),
  ...(skill.moduleCount !== undefined ? { moduleCount: skill.moduleCount } : {}),
  ...(skill.estimatedMinutes !== undefined ? { estimatedMinutes: skill.estimatedMinutes } : {}),
}));

export function featuredPath(): LaunchPath {
  const pilot = launchPaths.find((path) => path.status === "pilot");
  if (!pilot) throw new Error("A reviewed pilot path is required.");
  return pilot;
}

/** Transform the published-only catalogue into home cards. */
export function publishedLaunchPaths(skills: readonly PublicSkill[]): readonly LaunchPath[] {
  return skills.map((skill) => ({
    slug: skill.slug,
    title: skill.title,
    summary: skill.summary,
    status: skill.status,
    ...(skill.levelId ? { levelId: skill.levelId } : {}),
    ...(skill.levelCount !== undefined ? { levelCount: skill.levelCount } : {}),
    ...(skill.moduleCount !== undefined ? { moduleCount: skill.moduleCount } : {}),
    ...(skill.estimatedMinutes !== undefined ? { estimatedMinutes: skill.estimatedMinutes } : {}),
  }));
}

/** Featured-card practice summary, e.g. "21 practice levels 5 modules · 124 estimated practice minutes". */
export function pathPracticeSummary(path: LaunchPath): string | null {
  const { levelCount, moduleCount, estimatedMinutes } = path;
  if (
    !Number.isInteger(levelCount) ||
    !Number.isInteger(moduleCount) ||
    !Number.isInteger(estimatedMinutes) ||
    !levelCount ||
    !moduleCount ||
    !estimatedMinutes
  ) {
    return null;
  }
  return `${levelCount} practice levels ${moduleCount} modules · ${estimatedMinutes} estimated practice minutes`;
}
