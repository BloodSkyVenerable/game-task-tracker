export const CORE_STATS = ["STR", "END", "VIT", "INT", "WIS", "DIS"] as const;

export type CoreStat = (typeof CORE_STATS)[number];

export const STAT_COLUMN_MAP: Record<
  CoreStat,
  "stat_str" | "stat_end" | "stat_vit" | "stat_int" | "stat_wis" | "stat_dis"
> = {
  STR: "stat_str",
  END: "stat_end",
  VIT: "stat_vit",
  INT: "stat_int",
  WIS: "stat_wis",
  DIS: "stat_dis",
};

export const QUEST_DIFFICULTIES = [
  "trivial",
  "easy",
  "medium",
  "hard",
  "epic",
] as const;

export type QuestDifficulty = (typeof QUEST_DIFFICULTIES)[number];

export const DIFFICULTY_REWARDS: Record<
  QuestDifficulty,
  {
    xp: number;
    gold: number;
    primaryStatGain: number;
    secondaryStatGain: number;
    challengePoints: number;
  }
> = {
  trivial: { xp: 20, gold: 8, primaryStatGain: 1, secondaryStatGain: 0, challengePoints: 5 },
  easy: { xp: 45, gold: 15, primaryStatGain: 1, secondaryStatGain: 0, challengePoints: 10 },
  medium: { xp: 85, gold: 25, primaryStatGain: 2, secondaryStatGain: 1, challengePoints: 20 },
  hard: { xp: 140, gold: 40, primaryStatGain: 3, secondaryStatGain: 1, challengePoints: 35 },
  epic: { xp: 220, gold: 65, primaryStatGain: 5, secondaryStatGain: 2, challengePoints: 55 },
};

export function isCoreStat(value: string): value is CoreStat {
  return (CORE_STATS as readonly string[]).includes(value);
}

export function isQuestDifficulty(value: string): value is QuestDifficulty {
  return (QUEST_DIFFICULTIES as readonly string[]).includes(value);
}

export function xpNeededForLevel(level: number): number {
  const safeLevel = Math.max(1, Math.floor(level));
  const offset = safeLevel - 1;
  return 250 + 100 * offset + 25 * offset * offset;
}

export function applyXpAndLevelUp(
  level: number,
  xp: number,
  xpDelta: number,
): {
  level: number;
  xp: number;
  xpForNextLevel: number;
  levelsGained: number;
} {
  let nextLevel = Math.max(1, Math.floor(level));
  let nextXp = Math.max(0, Math.floor(xp) + Math.floor(xpDelta));
  let levelsGained = 0;

  while (nextXp >= xpNeededForLevel(nextLevel)) {
    nextXp -= xpNeededForLevel(nextLevel);
    nextLevel += 1;
    levelsGained += 1;
  }

  return {
    level: nextLevel,
    xp: nextXp,
    xpForNextLevel: xpNeededForLevel(nextLevel),
    levelsGained,
  };
}

export function calculateQuestRewards(
  difficulty: QuestDifficulty,
  streakDays: number,
  hasSecondaryStat: boolean,
): {
  xpAwarded: number;
  goldAwarded: number;
  primaryStatGain: number;
  secondaryStatGain: number;
  baseChallengePoints: number;
  challengePoints: number;
  streakBonusApplied: boolean;
} {
  const base = DIFFICULTY_REWARDS[difficulty];
  const streakBonusApplied = streakDays >= 5;
  const goldAwarded = streakBonusApplied
    ? Math.round(base.gold * 1.25)
    : base.gold;

  return {
    xpAwarded: base.xp,
    goldAwarded,
    primaryStatGain: base.primaryStatGain,
    secondaryStatGain: hasSecondaryStat ? base.secondaryStatGain : 0,
    baseChallengePoints: base.challengePoints,
    challengePoints: base.challengePoints,
    streakBonusApplied,
  };
}

export function formatDateInTimeZone(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Fallback to UTC
  }
  return date.toISOString().slice(0, 10);
}

export function isValidDateString(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [yStr, mStr, dStr] = dateStr.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function dateStringToUtcMs(dateStr: string): number {
  const [yStr, mStr, dStr] = dateStr.split("-");
  return Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr));
}

export function diffCalendarDays(fromDate: string, toDate: string): number {
  return Math.round(
    (dateStringToUtcMs(toDate) - dateStringToUtcMs(fromDate)) / 86400000,
  );
}

export function addDaysToDateString(dateStr: string, days: number): string {
  const ms = dateStringToUtcMs(dateStr) + days * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function computeNextStreak(
  currentStreak: number,
  lastActivityDate: string | null,
  occurredOn: string,
): number {
  if (!lastActivityDate) {
    return Math.max(1, currentStreak);
  }
  const diff = diffCalendarDays(lastActivityDate, occurredOn);
  if (diff <= 0) {
    return Math.max(1, currentStreak);
  }
  if (diff === 1) {
    return Math.max(1, currentStreak) + 1;
  }
  return 1;
}

export const POTION_COST_GOLD = 100;
export const POTION_HEAL_HP = 30;
export const POTION_COOLDOWN_MS = 48 * 60 * 60 * 1000;
export const DAILY_MISSED_DAMAGE_CAP = 45;
export const MAX_REST_DAYS_PER_WEEK = 2;
export const FALLEN_GOLD_LOSS_RATE = 0.3;
export const FALLEN_REVIVE_HP = 50;

export interface PotionEligibility {
  costGold: number;
  healHp: number;
  canDrink: boolean;
  code: "ok" | "full_hp" | "insufficient_gold" | "cooldown";
  reason: string | null;
  cooldownRemainingMs: number;
  nextAvailableAt: string | null;
}

export function evaluatePotionEligibility(
  gold: number,
  hp: number,
  maxHp: number,
  lastPotionAt: string | null,
  nowMs = Date.now(),
): PotionEligibility {
  let cooldownRemainingMs = 0;
  let nextAvailableAt: string | null = null;

  if (lastPotionAt) {
    const parsedMs = Date.parse(lastPotionAt);
    if (Number.isFinite(parsedMs)) {
      const elapsed = nowMs - parsedMs;
      if (elapsed < POTION_COOLDOWN_MS) {
        cooldownRemainingMs = Math.max(0, POTION_COOLDOWN_MS - elapsed);
        nextAvailableAt = new Date(parsedMs + POTION_COOLDOWN_MS).toISOString();
      }
    }
  }

  if (hp >= maxHp) {
    return {
      costGold: POTION_COST_GOLD,
      healHp: POTION_HEAL_HP,
      canDrink: false,
      code: "full_hp",
      reason: "HP is already at maximum.",
      cooldownRemainingMs,
      nextAvailableAt,
    };
  }

  if (cooldownRemainingMs > 0) {
    const hoursLeft = Math.max(1, Math.ceil(cooldownRemainingMs / 3600000));
    return {
      costGold: POTION_COST_GOLD,
      healHp: POTION_HEAL_HP,
      canDrink: false,
      code: "cooldown",
      reason: `Healing Potion is on 48h cooldown (~${hoursLeft}h remaining).`,
      cooldownRemainingMs,
      nextAvailableAt,
    };
  }

  if (gold < POTION_COST_GOLD) {
    return {
      costGold: POTION_COST_GOLD,
      healHp: POTION_HEAL_HP,
      canDrink: false,
      code: "insufficient_gold",
      reason: `Need ${POTION_COST_GOLD} Gold to drink a Healing Potion.`,
      cooldownRemainingMs: 0,
      nextAvailableAt: null,
    };
  }

  return {
    costGold: POTION_COST_GOLD,
    healHp: POTION_HEAL_HP,
    canDrink: true,
    code: "ok",
    reason: null,
    cooldownRemainingMs: 0,
    nextAvailableAt: null,
  };
}

export function applyHpChange(input: {
  hp: number;
  maxHp: number;
  gold: number;
  deltaHp: number;
}): {
  hpBefore: number;
  hpAfter: number;
  fallen: boolean;
  goldLost: number;
  goldAfter: number;
  streakReset: boolean;
} {
  const { hp, maxHp, gold, deltaHp } = input;
  if (deltaHp >= 0) {
    return {
      hpBefore: hp,
      hpAfter: Math.min(maxHp, Math.max(0, hp + deltaHp)),
      fallen: false,
      goldLost: 0,
      goldAfter: gold,
      streakReset: false,
    };
  }

  const rawNext = hp + deltaHp;
  if (rawNext > 0) {
    return {
      hpBefore: hp,
      hpAfter: rawNext,
      fallen: false,
      goldLost: 0,
      goldAfter: gold,
      streakReset: false,
    };
  }

  const goldLost = Math.floor(Math.max(0, gold) * FALLEN_GOLD_LOSS_RATE);
  return {
    hpBefore: hp,
    hpAfter: Math.min(maxHp, FALLEN_REVIVE_HP),
    fallen: true,
    goldLost,
    goldAfter: Math.max(0, gold - goldLost),
    streakReset: true,
  };
}

export function computeFallenChallengeSetback(
  mode: "coop" | "pvp",
  targetPoints: number,
): number {
  const rate = mode === "coop" ? 0.1 : 0.15;
  return Math.max(1, Math.round(targetPoints * rate));
}

export interface ChallengePreset {
  id: string;
  title: string;
  targetStats: readonly CoreStat[];
  mode: "coop" | "pvp";
  targetPoints: number;
  rewardGold: number;
  rewardXp: number;
  description: string;
}

export const CHALLENGE_PRESETS: readonly ChallengePreset[] = [
  {
    id: "arcane_cs_sprint",
    title: "Arcane CS Sprint",
    targetStats: ["INT", "DIS"],
    mode: "coop",
    targetPoints: 180,
    rewardGold: 250,
    rewardXp: 300,
    description: "Ship technical milestones, Docs deliverables, and coding quests.",
  },
  {
    id: "iron_volume_trial",
    title: "Iron Volume Trial",
    targetStats: ["STR", "END"],
    mode: "coop",
    targetPoints: 180,
    rewardGold: 250,
    rewardXp: 300,
    description: "Combine lifting sessions and cardio endurance work.",
  },
  {
    id: "metabolic_siege",
    title: "Metabolic Siege",
    targetStats: ["VIT", "DIS"],
    mode: "coop",
    targetPoints: 160,
    rewardGold: 300,
    rewardXp: 250,
    description: "Hold nutrition/protein discipline and survive with zero 0-HP falls.",
  },
  {
    id: "grimoire_synthesis",
    title: "Grimoire Synthesis",
    targetStats: ["WIS", "INT"],
    mode: "pvp",
    targetPoints: 140,
    rewardGold: 200,
    rewardXp: 250,
    description: "Head-to-head race on permanent notes and deep study.",
  },
  {
    id: "hexathlon_ironman",
    title: "Hexathlon Ironman",
    targetStats: ["STR", "END", "VIT", "INT", "WIS", "DIS"],
    mode: "coop",
    targetPoints: 240,
    rewardGold: 350,
    rewardXp: 400,
    description: "All 6 stats count together for a balanced party week.",
  },
];

export function findChallengePreset(presetId: string): ChallengePreset | undefined {
  return CHALLENGE_PRESETS.find((preset) => preset.id === presetId);
}

export function findChallengePresetByTitle(title: string): ChallengePreset | undefined {
  const normalized = title.trim().toLowerCase();
  return CHALLENGE_PRESETS.find(
    (preset) => preset.title.toLowerCase() === normalized,
  );
}
