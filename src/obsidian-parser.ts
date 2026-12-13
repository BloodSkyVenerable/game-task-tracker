import { CoreStat, isCoreStat } from "./rpg";

export const OBSIDIAN_DAILY_XP_CAP = 250;

export type NoteType = "fleeting" | "literature" | "permanent" | "moc";

export interface ParsedObsidianNote {
  title: string;
  noteType: NoteType;
  declaredType: NoteType | null;
  domain: string;
  primaryStat: CoreStat;
  secondaryStat: CoreStat | null;
  wordCount: number;
  wikilinksCount: number;
  wikilinks: string[];
  masteryXp: number;
  baseXp: number;
  baseGold: number;
  primaryStatGain: number;
  secondaryStatGain: number;
  challengePoints: number;
  promotionHint: string | null;
}

export interface GrimoireRankInfo {
  rank: string;
  minXp: number;
  nextRank: string | null;
  nextRankXp: number | null;
  progressPct: number;
}

type FrontmatterValue = string | string[];

function stripScalarQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function parseFrontmatter(markdown: string): {
  frontmatter: Record<string, FrontmatterValue>;
  body: string;
} {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) {
    return { frontmatter: {}, body: normalized };
  }

  const yamlBlock = match[1];
  const body = normalized.slice(match[0].length);
  const frontmatter: Record<string, FrontmatterValue> = {};

  const lines = yamlBlock.split("\n");
  let currentListKey: string | null = null;

  for (const line of lines) {
    const trimmedRight = line.replace(/\s+$/, "");
    if (!trimmedRight.trim() || trimmedRight.trim().startsWith("#")) {
      continue;
    }

    const listItemMatch = trimmedRight.match(/^\s+-\s+(.*)$/);
    if (listItemMatch && currentListKey) {
      const itemVal = stripScalarQuotes(listItemMatch[1]);
      if (itemVal) {
        const existing = frontmatter[currentListKey];
        if (Array.isArray(existing)) {
          existing.push(itemVal);
        } else {
          frontmatter[currentListKey] = [itemVal];
        }
      }
      continue;
    }

    const kvMatch = trimmedRight.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kvMatch) {
      currentListKey = null;
      continue;
    }

    const key = kvMatch[1].trim().toLowerCase();
    const rawVal = kvMatch[2].trim();

    if (!rawVal) {
      frontmatter[key] = [];
      currentListKey = key;
      continue;
    }

    currentListKey = null;
    if (rawVal.startsWith("[") && rawVal.endsWith("]")) {
      const inner = rawVal.slice(1, -1).trim();
      frontmatter[key] = inner
        ? inner
            .split(",")
            .map((part) => stripScalarQuotes(part))
            .filter(Boolean)
        : [];
    } else {
      frontmatter[key] = stripScalarQuotes(rawVal);
    }
  }

  return { frontmatter, body };
}

function stripCodeFromMarkdown(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/`[^`\n]*`/g, " ");
}

export function extractUniqueWikilinks(body: string): string[] {
  const withoutCode = stripCodeFromMarkdown(body);
  const links = new Set<string>();
  const regex = /(!?)\[\[([^\[\]\n]+)\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(withoutCode)) !== null) {
    if (match[1] === "!") {
      continue; // Skip embedded images/files like ![[diagram.png]]
    }
    const rawInner = match[2];
    const withoutAlias = rawInner.split("|")[0] ?? "";
    const withoutHeading = withoutAlias.split("#")[0] ?? "";
    const normalized = withoutHeading.trim().toLowerCase();
    if (normalized) {
      links.add(normalized);
    }
  }
  return Array.from(links);
}

export function extractInlineTags(body: string): string[] {
  const withoutCode = stripCodeFromMarkdown(body);
  const tags = new Set<string>();
  const regex = /(?:^|[\s(])#([a-zA-Z0-9_-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(withoutCode)) !== null) {
    tags.add(match[1].toLowerCase());
  }
  return Array.from(tags);
}

export function countProseWords(body: string): number {
  const withoutCode = stripCodeFromMarkdown(body)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/!\[\[[^\]]*\]\]/g, " ")
    .replace(/\[\[([^|\]]+\|)?([^\]]+)\]\]/g, "$2");

  const tokens = withoutCode.trim().split(/\s+/);
  let count = 0;
  for (const token of tokens) {
    if (/[\p{L}\p{N}]/u.test(token)) {
      count += 1;
    }
  }
  return count;
}

export function slugifyDomain(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
  return cleaned || "general";
}

function normalizeFrontmatterScalar(val: FrontmatterValue | undefined): string {
  if (typeof val === "string") return val.trim();
  if (Array.isArray(val) && val.length > 0) return String(val[0]).trim();
  return "";
}

function normalizeNoteTypeToken(raw: string): NoteType | null {
  const clean = raw.trim().replace(/^#/, "").toLowerCase();
  if (
    clean === "fleeting" ||
    clean === "literature" ||
    clean === "permanent" ||
    clean === "moc"
  ) {
    return clean;
  }
  return null;
}

function extractFirstHeading(body: string): string {
  const withoutCode = body
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "");
  const match = withoutCode.match(/^#\s+(.+)$/m);
  return match ? match[1].trim() : "";
}

export function parseObsidianMarkdown(input: {
  filePath: string;
  fileName: string;
  content: string;
}): ParsedObsidianNote {
  const { frontmatter, body } = parseFrontmatter(input.content);

  const fmTitle = normalizeFrontmatterScalar(frontmatter.title);
  const h1Title = extractFirstHeading(body);
  const fallbackName = input.fileName.replace(/\.md$/i, "").trim();
  const title = (fmTitle || h1Title || fallbackName || "Untitled Note").slice(
    0,
    120,
  );

  const fmDomain =
    normalizeFrontmatterScalar(frontmatter.domain) ||
    normalizeFrontmatterScalar(frontmatter.skill) ||
    normalizeFrontmatterScalar(frontmatter.topic);

  const pathSegments = input.filePath
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  const folderDomain = pathSegments.length > 1 ? pathSegments[0] : "";
  const domain = slugifyDomain(fmDomain || folderDomain || "general");

  const rawType = normalizeFrontmatterScalar(frontmatter.type);
  let declaredType: NoteType | null = rawType
    ? normalizeNoteTypeToken(rawType)
    : null;

  const fmTagsRaw = frontmatter.tags;
  const fmTagList: string[] = Array.isArray(fmTagsRaw)
    ? fmTagsRaw
    : typeof fmTagsRaw === "string" && fmTagsRaw
      ? fmTagsRaw.split(/[,\s]+/).filter(Boolean)
      : [];
  const allTags = new Set(
    [...fmTagList, ...extractInlineTags(body)].map((t) =>
      t.trim().replace(/^#/, "").toLowerCase(),
    ),
  );

  if (!declaredType) {
    if (allTags.has("moc")) {
      declaredType = "moc";
    } else if (allTags.has("permanent")) {
      declaredType = "permanent";
    } else if (allTags.has("literature")) {
      declaredType = "literature";
    } else if (allTags.has("fleeting")) {
      declaredType = "fleeting";
    }
  }

  const wikilinks = extractUniqueWikilinks(body);
  const wikilinksCount = wikilinks.length;
  const wordCount = countProseWords(body);

  let noteType: NoteType = "fleeting";
  let baseXp = 0;
  let baseGold = 0;
  let masteryXp = 0;
  let primaryStat: CoreStat = "INT";
  let secondaryStat: CoreStat | null = null;
  let primaryStatGain = 0;
  let secondaryStatGain = 0;
  let challengePoints = 0;
  let promotionHint: string | null = null;

  if (declaredType === "moc" && wikilinksCount >= 5) {
    noteType = "moc";
    baseXp = 120;
    baseGold = 45;
    masteryXp = 180;
    primaryStat = "WIS";
    secondaryStat = "INT";
    primaryStatGain = 3;
    secondaryStatGain = 2;
    challengePoints = 35;
  } else if (declaredType === "permanent" && wordCount >= 80 && wikilinksCount >= 2) {
    noteType = "permanent";
    baseXp = 75;
    baseGold = 25;
    masteryXp = 100;
    primaryStat = "WIS";
    secondaryStat = "INT";
    primaryStatGain = 2;
    secondaryStatGain = 1;
    challengePoints = 20;
  } else if (
    (declaredType === "literature" ||
      declaredType === "permanent" ||
      declaredType === "moc") &&
    wordCount >= 80
  ) {
    noteType = "literature";
    baseXp = 35;
    baseGold = 12;
    masteryXp = 35;
    primaryStat = "INT";
    secondaryStat = "WIS";
    primaryStatGain = 1;
    secondaryStatGain = 1;
    challengePoints = 10;

    if (declaredType === "moc") {
      promotionHint =
        "Link 5+ notes to complete Grimoire Chapter (MOC)";
    } else if (declaredType === "permanent") {
      promotionHint =
        "Add 2+ [[wikilinks]] to promote to Permanent Note";
    }
  } else if (wordCount >= 50) {
    noteType = "fleeting";
    baseXp = 15;
    baseGold = 5;
    masteryXp = 0;
    primaryStat = "INT";
    secondaryStat = null;
    primaryStatGain = 1;
    secondaryStatGain = 0;
    challengePoints = 5;

    if (declaredType === "moc") {
      promotionHint =
        "Expand note (80+ words) & link 5+ notes to promote to MOC";
    } else if (declaredType === "permanent") {
      promotionHint =
        "Write 80+ words & add 2+ [[wikilinks]] to promote to Permanent Note";
    } else if (declaredType === "literature") {
      promotionHint = "Write 80+ words to earn Literature mastery";
    }
  } else {
    noteType = "fleeting";
    baseXp = 0;
    baseGold = 0;
    masteryXp = 0;
    primaryStat = "INT";
    secondaryStat = null;
    primaryStatGain = 0;
    secondaryStatGain = 0;
    challengePoints = 0;
    promotionHint =
      "Write 50+ words to earn XP (80+ words & 2+ [[wikilinks]] for Permanent mastery)";
  }

  const statOverrideRaw = normalizeFrontmatterScalar(frontmatter.stat).toUpperCase();
  if (statOverrideRaw && isCoreStat(statOverrideRaw)) {
    primaryStat = statOverrideRaw;
    if (secondaryStat === primaryStat) {
      secondaryStat = null;
      secondaryStatGain = 0;
    }
  }

  return {
    title,
    noteType,
    declaredType,
    domain,
    primaryStat,
    secondaryStat,
    wordCount,
    wikilinksCount,
    wikilinks,
    masteryXp,
    baseXp,
    baseGold,
    primaryStatGain,
    secondaryStatGain,
    challengePoints,
    promotionHint,
  };
}

export function getGrimoireRank(masteryXp: number): GrimoireRankInfo {
  const safeXp = Math.max(0, Math.floor(masteryXp));
  const tiers: Array<{ rank: string; minXp: number }> = [
    { rank: "Novice", minXp: 0 },
    { rank: "Apprentice", minXp: 100 },
    { rank: "Adept", minXp: 300 },
    { rank: "Scholar", minXp: 600 },
    { rank: "Archmage", minXp: 1200 },
  ];

  let idx = 0;
  for (let i = 0; i < tiers.length; i += 1) {
    if (safeXp >= tiers[i].minXp) {
      idx = i;
    }
  }

  const current = tiers[idx];
  const next = tiers[idx + 1] ?? null;

  if (!next) {
    return {
      rank: current.rank,
      minXp: current.minXp,
      nextRank: null,
      nextRankXp: null,
      progressPct: 100,
    };
  }

  const span = next.minXp - current.minXp;
  const progressPct = Math.max(
    0,
    Math.min(100, Math.round(((safeXp - current.minXp) / span) * 100)),
  );

  return {
    rank: current.rank,
    minXp: current.minXp,
    nextRank: next.rank,
    nextRankXp: next.minXp,
    progressPct,
  };
}
