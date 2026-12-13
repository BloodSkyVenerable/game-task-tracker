import { CoreStat, isCoreStat } from "./rpg";

export const DRIVE_DOCS_DAILY_XP_CAP = 250;
export const DOC_MIN_DELTA_WORDS = 150;
export const DOC_ARCHIVE_WINDOW_DAYS = 7;
export const SHEET_RETROACTIVE_WINDOW_DAYS = 14;

export type DocMilestoneTier = "none" | "easy" | "medium" | "hard";
export type SheetDifficultyTier = "trivial" | "easy" | "medium" | "hard" | "epic";

export interface DocMilestoneEvaluation {
  wordCount: number;
  deltaWords: number;
  nextCreditedWordCount: number;
  isBaselineOnly: boolean;
  tier: DocMilestoneTier;
  primaryStat: CoreStat;
  secondaryStat: CoreStat | null;
  baseXp: number;
  baseGold: number;
  primaryStatGain: number;
  secondaryStatGain: number;
  challengePoints: number;
}

export interface ParsedSheetRow {
  rowKey: string;
  title: string;
  dateStr: string | null;
  primaryStat: CoreStat;
  secondaryStat: CoreStat | null;
  difficulty: SheetDifficultyTier;
  baseXp: number;
  baseGold: number;
  primaryStatGain: number;
  secondaryStatGain: number;
  challengePoints: number;
  summaryNote: string;
}

export function countPlainTextWords(text: string): number {
  const clean = text.replace(/^\uFEFF/, "").trim();
  if (!clean) {
    return 0;
  }
  const tokens = clean.split(/\s+/);
  let count = 0;
  for (const token of tokens) {
    if (/[\p{L}\p{N}]/u.test(token)) {
      count += 1;
    }
  }
  return count;
}

export function evaluateGoogleDocProgress(input: {
  text: string;
  fileName: string;
  filePath: string;
  modifiedTime: string;
  nowMs: number;
  prevCreditedWordCount: number | null;
}): DocMilestoneEvaluation {
  const wordCount = countPlainTextWords(input.text);
  const prev = input.prevCreditedWordCount;

  if (prev === null) {
    const modifiedMs = Date.parse(input.modifiedTime);
    const archiveCutoffMs = DOC_ARCHIVE_WINDOW_DAYS * 86_400_000;
    if (Number.isFinite(modifiedMs) && input.nowMs - modifiedMs > archiveCutoffMs) {
      return {
        wordCount,
        deltaWords: 0,
        nextCreditedWordCount: wordCount,
        isBaselineOnly: true,
        tier: "none",
        primaryStat: "INT",
        secondaryStat: null,
        baseXp: 0,
        baseGold: 0,
        primaryStatGain: 0,
        secondaryStatGain: 0,
        challengePoints: 0,
      };
    }
  }

  const deltaWords =
    prev === null ? wordCount : Math.max(0, wordCount - prev);

  if (deltaWords >= 900) {
    return {
      wordCount,
      deltaWords,
      nextCreditedWordCount: Math.max(prev ?? 0, wordCount),
      isBaselineOnly: false,
      tier: "hard",
      primaryStat: "INT",
      secondaryStat: "WIS",
      baseXp: 115,
      baseGold: 40,
      primaryStatGain: 3,
      secondaryStatGain: 2,
      challengePoints: 35,
    };
  }

  if (deltaWords >= 400) {
    return {
      wordCount,
      deltaWords,
      nextCreditedWordCount: Math.max(prev ?? 0, wordCount),
      isBaselineOnly: false,
      tier: "medium",
      primaryStat: "INT",
      secondaryStat: "WIS",
      baseXp: 65,
      baseGold: 22,
      primaryStatGain: 2,
      secondaryStatGain: 1,
      challengePoints: 20,
    };
  }

  if (deltaWords >= DOC_MIN_DELTA_WORDS) {
    return {
      wordCount,
      deltaWords,
      nextCreditedWordCount: Math.max(prev ?? 0, wordCount),
      isBaselineOnly: false,
      tier: "easy",
      primaryStat: "INT",
      secondaryStat: null,
      baseXp: 30,
      baseGold: 10,
      primaryStatGain: 1,
      secondaryStatGain: 0,
      challengePoints: 10,
    };
  }

  return {
    wordCount,
    deltaWords,
    nextCreditedWordCount: prev ?? 0,
    isBaselineOnly: false,
    tier: "none",
    primaryStat: "INT",
    secondaryStat: null,
    baseXp: 0,
    baseGold: 0,
    primaryStatGain: 0,
    secondaryStatGain: 0,
    challengePoints: 0,
  };
}

export function parseCsv(csvText: string, maxRows = 500): string[][] {
  const input = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < input.length && input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && i + 1 < input.length && input[i + 1] === "\n") {
        i += 1;
      }
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim().length > 0)) {
        rows.push(row);
        if (rows.length >= maxRows) {
          return rows;
        }
      }
      row = [];
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim().length > 0) && rows.length < maxRows) {
      rows.push(row);
    }
  }

  return rows;
}

const DONE_STATUS_SET = new Set([
  "done",
  "true",
  "yes",
  "y",
  "1",
  "x",
  "✓",
  "✔",
  "completed",
  "complete",
  "passed",
  "hit",
]);

const DIFFICULTY_REWARDS: Record<
  SheetDifficultyTier,
  {
    baseXp: number;
    baseGold: number;
    primaryStatGain: number;
    secondaryStatGain: number;
    challengePoints: number;
  }
> = {
  trivial: {
    baseXp: 15,
    baseGold: 5,
    primaryStatGain: 1,
    secondaryStatGain: 0,
    challengePoints: 5,
  },
  easy: {
    baseXp: 30,
    baseGold: 10,
    primaryStatGain: 1,
    secondaryStatGain: 0,
    challengePoints: 10,
  },
  medium: {
    baseXp: 60,
    baseGold: 20,
    primaryStatGain: 2,
    secondaryStatGain: 0,
    challengePoints: 20,
  },
  hard: {
    baseXp: 100,
    baseGold: 35,
    primaryStatGain: 3,
    secondaryStatGain: 0,
    challengePoints: 30,
  },
  epic: {
    baseXp: 140,
    baseGold: 50,
    primaryStatGain: 3,
    secondaryStatGain: 2,
    challengePoints: 40,
  },
};

function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

function findColumnIndex(
  headers: string[],
  aliases: readonly string[],
): number {
  for (const alias of aliases) {
    const idx = headers.indexOf(alias);
    if (idx >= 0) {
      return idx;
    }
  }
  return -1;
}

function normalizeDateCell(raw: string | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function normalizeDifficulty(raw: string | undefined): SheetDifficultyTier {
  const clean = (raw ?? "").trim().toLowerCase();
  if (
    clean === "trivial" ||
    clean === "easy" ||
    clean === "medium" ||
    clean === "hard" ||
    clean === "epic"
  ) {
    return clean;
  }
  if (clean === "med") return "medium";
  return "easy";
}

function parsePositiveNumber(raw: string | undefined): number {
  const cleaned = (raw ?? "").replace(/,/g, "").trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function buildUniqueRowKey(
  dateStr: string | null,
  title: string,
  seenCounts: Map<string, number>,
): string {
  const slug =
    title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "row";
  const baseKey = `${dateStr || "nodate"}|${slug}`;
  const count = (seenCounts.get(baseKey) ?? 0) + 1;
  seenCounts.set(baseKey, count);
  return count === 1 ? baseKey : `${baseKey}#${count}`;
}

export function parseCompletedSheetRows(
  csvText: string,
  sheetName: string,
): ParsedSheetRow[] {
  const rows = parseCsv(csvText);
  if (rows.length < 2) {
    return [];
  }

  const headers = rows[0].map(normalizeHeader);
  const titleIdx = findColumnIndex(headers, [
    "task",
    "quest",
    "title",
    "habit",
    "item",
    "name",
    "activity",
    "milestone",
    "topic",
    "entry",
    "meal",
  ]);
  const statusIdx = findColumnIndex(headers, [
    "status",
    "done",
    "completed",
    "checked",
    "complete",
    "state",
  ]);
  const dateIdx = findColumnIndex(headers, [
    "date",
    "day",
    "completed_on",
    "occurred_on",
  ]);
  const statIdx = findColumnIndex(headers, [
    "stat",
    "target_stat",
    "category",
    "skill",
  ]);
  const diffIdx = findColumnIndex(headers, ["difficulty", "tier", "size"]);
  const caloriesIdx = findColumnIndex(headers, ["calories", "kcal", "cals"]);
  const proteinIdx = findColumnIndex(headers, [
    "protein",
    "protein_g",
    "protein_grams",
  ]);

  const results: ParsedSheetRow[] = [];
  const seenKeys = new Map<string, number>();

  if (statusIdx >= 0) {
    // Mode A: Task / Habit Sheet
    for (let r = 1; r < rows.length; r += 1) {
      const cells = rows[r];
      const statusVal = (cells[statusIdx] ?? "").trim().toLowerCase();
      if (!DONE_STATUS_SET.has(statusVal)) {
        continue;
      }

      const dateStr = dateIdx >= 0 ? normalizeDateCell(cells[dateIdx]) : null;
      let rawTitle = titleIdx >= 0 ? (cells[titleIdx] ?? "").trim() : "";
      if (!rawTitle) {
        for (let c = 0; c < cells.length; c += 1) {
          if (c === statusIdx || c === dateIdx) continue;
          const candidate = (cells[c] ?? "").trim();
          if (candidate) {
            rawTitle = candidate;
            break;
          }
        }
      }
      const title = (rawTitle || `${sheetName} Row ${r}`).slice(0, 120);

      const rawStat =
        statIdx >= 0 ? (cells[statIdx] ?? "").trim().toUpperCase() : "";
      const primaryStat: CoreStat = isCoreStat(rawStat) ? rawStat : "DIS";
      const difficulty =
        diffIdx >= 0 ? normalizeDifficulty(cells[diffIdx]) : "easy";
      const reward = DIFFICULTY_REWARDS[difficulty];
      const secondaryStat: CoreStat | null =
        reward.secondaryStatGain > 0
          ? primaryStat === "DIS"
            ? "WIS"
            : "DIS"
          : null;

      const rowKey = buildUniqueRowKey(dateStr, title, seenKeys);
      results.push({
        rowKey,
        title,
        dateStr,
        primaryStat,
        secondaryStat,
        difficulty,
        baseXp: reward.baseXp,
        baseGold: reward.baseGold,
        primaryStatGain: reward.primaryStatGain,
        secondaryStatGain: reward.secondaryStatGain,
        challengePoints: reward.challengePoints,
        summaryNote: `Google Sheet "${sheetName}" completed row (${difficulty}).`,
      });
    }
    return results;
  }

  // Mode B: Nutrition / Calorie Sheet (no status column; requires date + calories or protein)
  if (dateIdx >= 0 && (caloriesIdx >= 0 || proteinIdx >= 0)) {
    for (let r = 1; r < rows.length; r += 1) {
      const cells = rows[r];
      const dateStr = normalizeDateCell(cells[dateIdx]);
      if (!dateStr) {
        continue;
      }

      const calories =
        caloriesIdx >= 0 ? parsePositiveNumber(cells[caloriesIdx]) : 0;
      const protein =
        proteinIdx >= 0 ? parsePositiveNumber(cells[proteinIdx]) : 0;
      if (calories <= 0 && protein <= 0) {
        continue;
      }

      const title = `Nutrition log (${dateStr})`;
      const rowKey = buildUniqueRowKey(dateStr, title, seenKeys);
      const metricParts: string[] = [];
      if (calories > 0) metricParts.push(`${Math.round(calories)} kcal`);
      if (protein > 0) metricParts.push(`${Math.round(protein)}g protein`);

      results.push({
        rowKey,
        title,
        dateStr,
        primaryStat: "VIT",
        secondaryStat: null,
        difficulty: "easy",
        baseXp: 35,
        baseGold: 12,
        primaryStatGain: 1,
        secondaryStatGain: 0,
        challengePoints: 10,
        summaryNote: `Google Sheet "${sheetName}" nutrition log (${metricParts.join(", ")}).`,
      });
    }
  }

  return results;
}
