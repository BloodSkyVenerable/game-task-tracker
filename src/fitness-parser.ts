import { parseCsv } from "./drive-docs-parser";
import { CoreStat } from "./rpg";

export const HEVY_DAILY_XP_CAP = 300;
export const HEALTH_DAILY_XP_CAP = 120;
export const HEVY_RETROACTIVE_WINDOW_DAYS = 30;

const LB_TO_KG = 0.45359237;
const MILE_TO_KM = 1.60934;

export interface NormalizedWorkout {
  externalId: string;
  title: string;
  startTimeIso: string;
  occurredOnHint: string | null;
  durationMin: number;
  exercisesCount: number;
  workingSetsCount: number;
  totalSetsCount: number;
  volumeKg: number;
  distanceKm: number;
  cardioDurationMin: number;
}

export interface ScoredWorkout {
  qualified: boolean;
  difficulty: "trivial" | "easy" | "medium" | "hard";
  primaryStat: CoreStat;
  secondaryStat: CoreStat | null;
  baseXp: number;
  baseGold: number;
  primaryStatGain: number;
  secondaryStatGain: number;
  challengePoints: number;
  summaryText: string;
}

export interface NormalizedHealthMetrics {
  dateStr: string | null;
  calories: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  steps: number;
  sleepHours: number;
  waterLiters: number;
  notes: string;
}

export interface ScoredHealthDay {
  qualified: boolean;
  difficulty: "trivial" | "easy" | "medium" | "hard";
  primaryStat: CoreStat;
  secondaryStat: CoreStat | null;
  baseXp: number;
  baseGold: number;
  primaryStatGain: number;
  secondaryStatGain: number;
  challengePoints: number;
  vitRecoveryEligible: boolean;
  targetHits: string[];
  summaryText: string;
}

function numOrZero(val: unknown): number {
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : 0;
  }
  if (typeof val === "string") {
    const cleaned = val.replace(/,/g, "").trim();
    if (!cleaned) return 0;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function clampNum(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

function slugifyTitle(title: string): string {
  const clean = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return clean || "workout";
}

export function normalizeHevyApiWorkout(
  raw: unknown,
): NormalizedWorkout | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const w = raw as Record<string, unknown>;
  const rawId =
    typeof w.id === "string" || typeof w.id === "number"
      ? String(w.id).trim()
      : "";
  const rawStart = typeof w.start_time === "string" ? w.start_time.trim() : "";
  if (!rawId || !rawStart) {
    return null;
  }

  const startMs = Date.parse(rawStart);
  if (!Number.isFinite(startMs)) {
    return null;
  }
  const startTimeIso = new Date(startMs).toISOString();

  let durationMin = 0;
  if (typeof w.end_time === "string" && w.end_time.trim()) {
    const endMs = Date.parse(w.end_time.trim());
    if (Number.isFinite(endMs) && endMs > startMs) {
      durationMin = clampNum(Math.round((endMs - startMs) / 60000), 0, 360);
    }
  }

  const title =
    typeof w.title === "string" && w.title.trim()
      ? w.title.trim().slice(0, 120)
      : "Hevy Workout";

  const exercises = Array.isArray(w.exercises) ? w.exercises : [];
  let exercisesCount = 0;
  let workingSetsCount = 0;
  let totalSetsCount = 0;
  let volumeKg = 0;
  let distanceKm = 0;
  let cardioDurationMin = 0;

  for (const exRaw of exercises) {
    if (!exRaw || typeof exRaw !== "object" || Array.isArray(exRaw)) continue;
    const ex = exRaw as Record<string, unknown>;
    exercisesCount += 1;
    const sets = Array.isArray(ex.sets) ? ex.sets : [];

    for (const sRaw of sets) {
      if (!sRaw || typeof sRaw !== "object" || Array.isArray(sRaw)) continue;
      const s = sRaw as Record<string, unknown>;
      const setType = String(s.type ?? s.set_type ?? "normal")
        .trim()
        .toLowerCase();
      totalSetsCount += 1;
      if (setType === "warmup") {
        continue;
      }

      workingSetsCount += 1;
      const weightKg = Math.max(0, numOrZero(s.weight_kg));
      const reps = Math.max(0, numOrZero(s.reps));
      const distMeters = Math.max(0, numOrZero(s.distance_meters));
      const durSeconds = Math.max(0, numOrZero(s.duration_seconds));

      if (weightKg > 0 && reps > 0) {
        volumeKg += weightKg * reps;
      }
      if (distMeters > 0) {
        distanceKm += distMeters / 1000;
      }
      if (reps <= 0 && durSeconds > 0) {
        cardioDurationMin += durSeconds / 60;
      }
    }
  }

  if (durationMin === 0 && cardioDurationMin > 0) {
    durationMin = clampNum(Math.round(cardioDurationMin), 0, 360);
  }

  return {
    externalId: `api:${rawId}`,
    title,
    startTimeIso,
    occurredOnHint: null,
    durationMin,
    exercisesCount,
    workingSetsCount,
    totalSetsCount,
    volumeKg: Math.round(volumeKg),
    distanceKm: Math.round(distanceKm * 100) / 100,
    cardioDurationMin: Math.round(cardioDurationMin),
  };
}

const MONTH_MAP: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

function parseCsvDateTime(raw: string): {
  iso: string;
  ms: number;
  occurredOnHint: string;
  minuteKey: string;
} | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Format 1: Hevy local "12 Dec 2026, 18:30" or "3 Jan 2026 09:05"
  const hevyMatch = trimmed.match(
    /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/,
  );
  if (hevyMatch) {
    const day = hevyMatch[1].padStart(2, "0");
    const monKey = hevyMatch[2].toLowerCase();
    const month = MONTH_MAP[monKey];
    const year = hevyMatch[3];
    if (month) {
      const hh = (hevyMatch[4] ?? "12").padStart(2, "0");
      const mm = (hevyMatch[5] ?? "00").padStart(2, "0");
      const ss = (hevyMatch[6] ?? "00").padStart(2, "0");
      const occurredOnHint = `${year}-${month}-${day}`;
      const iso = `${occurredOnHint}T${hh}:${mm}:${ss}.000Z`;
      const ms = Date.parse(iso);
      if (Number.isFinite(ms)) {
        return {
          iso,
          ms,
          occurredOnHint,
          minuteKey: `${year}${month}${day}-${hh}${mm}`,
        };
      }
    }
  }

  // Format 2: ISO-like "2026-12-12T18:30:00Z" or "2026-12-12 18:30:00"
  const isoMatch = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/,
  );
  if (isoMatch) {
    const [, year, month, day] = isoMatch;
    const hh = isoMatch[4] ?? "12";
    const mm = isoMatch[5] ?? "00";
    const ss = isoMatch[6] ?? "00";
    const occurredOnHint = `${year}-${month}-${day}`;
    const parsedDirect = Date.parse(trimmed);
    const fallbackIso = `${occurredOnHint}T${hh}:${mm}:${ss}.000Z`;
    const ms = Number.isFinite(parsedDirect)
      ? parsedDirect
      : Date.parse(fallbackIso);
    if (Number.isFinite(ms)) {
      return {
        iso: new Date(ms).toISOString(),
        ms,
        occurredOnHint,
        minuteKey: `${year}${month}${day}-${hh}${mm}`,
      };
    }
  }

  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    const d = new Date(parsed);
    const iso = d.toISOString();
    const ymd = iso.slice(0, 10);
    return {
      iso,
      ms: parsed,
      occurredOnHint: ymd,
      minuteKey: `${ymd.replace(/-/g, "")}-${iso.slice(11, 16).replace(":", "")}`,
    };
  }

  return null;
}

function parseStrongDurationMinutes(raw: string | undefined): number {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return 0;
  let totalMin = 0;
  const hMatch = s.match(/(\d+)\s*h/);
  const mMatch = s.match(/(\d+)\s*m/);
  if (hMatch || mMatch) {
    totalMin += hMatch ? Number(hMatch[1]) * 60 : 0;
    totalMin += mMatch ? Number(mMatch[1]) : 0;
    return clampNum(totalMin, 0, 360);
  }
  const n = numOrZero(s);
  return n > 0 ? clampNum(Math.round(n > 360 ? n / 60 : n), 0, 360) : 0;
}

function normalizeCsvHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

export function parseHevyOrStrongCsv(
  csvText: string,
  defaultWeightUnit: "kg" | "lb" = "kg",
): NormalizedWorkout[] {
  const rows = parseCsv(csvText, 4000);
  if (rows.length < 2) {
    return [];
  }

  const headers = rows[0].map(normalizeCsvHeader);
  const col = (names: readonly string[]): number => {
    for (const name of names) {
      const idx = headers.indexOf(name);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const titleIdx = col(["title", "workout_name", "workout"]);
  const startIdx = col(["start_time", "date"]);
  const endIdx = col(["end_time"]);
  const durationStrIdx = col(["duration", "workout_duration"]);
  const exIdx = col(["exercise_title", "exercise_name", "exercise"]);
  const setTypeIdx = col(["set_type", "set_order", "type"]);
  const weightKgIdx = col(["weight_kg"]);
  const weightLbsIdx = col(["weight_lbs", "weight_lb"]);
  const weightGenericIdx = col(["weight"]);
  const repsIdx = col(["reps"]);
  const distKmIdx = col(["distance_km"]);
  const distMilesIdx = col(["distance_miles"]);
  const distMetersIdx = col(["distance_meters", "distance_m"]);
  const distGenericIdx = col(["distance"]);
  const durSecIdx = col(["duration_seconds", "seconds"]);

  if (startIdx < 0 || exIdx < 0) {
    return [];
  }

  interface CsvAccumulator {
    title: string;
    startRaw: string;
    startParsed: NonNullable<ReturnType<typeof parseCsvDateTime>>;
    endMsMax: number;
    durationHintMin: number;
    exercises: Set<string>;
    workingSetsCount: number;
    totalSetsCount: number;
    volumeKg: number;
    distanceKm: number;
    cardioDurationMin: number;
  }

  const groups = new Map<string, CsvAccumulator>();

  for (let r = 1; r < rows.length; r += 1) {
    const cells = rows[r];
    const startRaw = (cells[startIdx] ?? "").trim();
    const startParsed = parseCsvDateTime(startRaw);
    if (!startParsed) continue;

    const workoutTitle =
      (titleIdx >= 0 ? (cells[titleIdx] ?? "").trim() : "") || "Workout";
    const groupKey = `${startParsed.minuteKey}::${workoutTitle.toLowerCase()}`;

    let acc = groups.get(groupKey);
    if (!acc) {
      acc = {
        title: workoutTitle.slice(0, 120),
        startRaw,
        startParsed,
        endMsMax: startParsed.ms,
        durationHintMin: 0,
        exercises: new Set<string>(),
        workingSetsCount: 0,
        totalSetsCount: 0,
        volumeKg: 0,
        distanceKm: 0,
        cardioDurationMin: 0,
      };
      groups.set(groupKey, acc);
    }

    if (endIdx >= 0 && cells[endIdx]) {
      const endParsed = parseCsvDateTime(cells[endIdx]);
      if (endParsed && endParsed.ms > acc.endMsMax) {
        acc.endMsMax = endParsed.ms;
      }
    }
    if (durationStrIdx >= 0 && cells[durationStrIdx] && acc.durationHintMin === 0) {
      acc.durationHintMin = parseStrongDurationMinutes(cells[durationStrIdx]);
    }

    const exerciseName = (cells[exIdx] ?? "").trim();
    if (exerciseName) {
      acc.exercises.add(exerciseName.toLowerCase());
    }

    const setTypeRaw =
      setTypeIdx >= 0 ? (cells[setTypeIdx] ?? "").trim().toLowerCase() : "normal";
    const isWarmup = setTypeRaw === "warmup" || setTypeRaw === "w";
    acc.totalSetsCount += 1;
    if (isWarmup) {
      continue;
    }

    acc.workingSetsCount += 1;

    let weightKg = 0;
    if (weightKgIdx >= 0) {
      weightKg = Math.max(0, numOrZero(cells[weightKgIdx]));
    } else if (weightLbsIdx >= 0) {
      weightKg = Math.max(0, numOrZero(cells[weightLbsIdx])) * LB_TO_KG;
    } else if (weightGenericIdx >= 0) {
      const rawW = Math.max(0, numOrZero(cells[weightGenericIdx]));
      weightKg = defaultWeightUnit === "lb" ? rawW * LB_TO_KG : rawW;
    }

    const reps = repsIdx >= 0 ? Math.max(0, numOrZero(cells[repsIdx])) : 0;
    if (weightKg > 0 && reps > 0) {
      acc.volumeKg += weightKg * reps;
    }

    if (distKmIdx >= 0) {
      acc.distanceKm += Math.max(0, numOrZero(cells[distKmIdx]));
    } else if (distMilesIdx >= 0) {
      acc.distanceKm += Math.max(0, numOrZero(cells[distMilesIdx])) * MILE_TO_KM;
    } else if (distMetersIdx >= 0) {
      acc.distanceKm += Math.max(0, numOrZero(cells[distMetersIdx])) / 1000;
    } else if (distGenericIdx >= 0) {
      const rawD = Math.max(0, numOrZero(cells[distGenericIdx]));
      acc.distanceKm += defaultWeightUnit === "lb" ? rawD * MILE_TO_KM : rawD;
    }

    const durSec =
      durSecIdx >= 0 ? Math.max(0, numOrZero(cells[durSecIdx])) : 0;
    if (reps <= 0 && durSec > 0) {
      acc.cardioDurationMin += durSec / 60;
    }
  }

  const results: NormalizedWorkout[] = [];
  for (const acc of groups.values()) {
    let durationMin = 0;
    if (acc.endMsMax > acc.startParsed.ms) {
      durationMin = clampNum(
        Math.round((acc.endMsMax - acc.startParsed.ms) / 60000),
        0,
        360,
      );
    } else if (acc.durationHintMin > 0) {
      durationMin = acc.durationHintMin;
    } else if (acc.cardioDurationMin > 0) {
      durationMin = clampNum(Math.round(acc.cardioDurationMin), 0, 360);
    }

    const titleSlug = slugifyTitle(acc.title);
    const externalId = `csv:${acc.startParsed.occurredOnHint}:${titleSlug}:${acc.startParsed.minuteKey}`;

    results.push({
      externalId,
      title: acc.title,
      startTimeIso: acc.startParsed.iso,
      occurredOnHint: acc.startParsed.occurredOnHint,
      durationMin,
      exercisesCount: acc.exercises.size,
      workingSetsCount: acc.workingSetsCount,
      totalSetsCount: acc.totalSetsCount,
      volumeKg: Math.round(acc.volumeKg),
      distanceKm: Math.round(acc.distanceKm * 100) / 100,
      cardioDurationMin: Math.round(acc.cardioDurationMin),
    });
  }

  return results;
}

export function scoreWorkout(workout: NormalizedWorkout): ScoredWorkout {
  const qualified =
    workout.workingSetsCount >= 3 ||
    workout.durationMin >= 15 ||
    workout.distanceKm >= 1.5;

  if (!qualified) {
    return {
      qualified: false,
      difficulty: "trivial",
      primaryStat: "STR",
      secondaryStat: null,
      baseXp: 0,
      baseGold: 0,
      primaryStatGain: 0,
      secondaryStatGain: 0,
      challengePoints: 0,
      summaryText: `${workout.title}: below minimum training threshold (${workout.workingSetsCount} sets, ${workout.durationMin} min).`,
    };
  }

  const isCardioPrimary =
    workout.distanceKm >= 2 ||
    (workout.workingSetsCount <= 2 && workout.cardioDurationMin >= 15);

  const primaryStat: CoreStat = isCardioPrimary ? "END" : "STR";
  let secondaryStat: CoreStat | null = null;
  if (isCardioPrimary) {
    secondaryStat = workout.workingSetsCount >= 4 ? "STR" : "VIT";
  } else if (
    workout.durationMin >= 35 ||
    workout.distanceKm >= 1 ||
    workout.workingSetsCount >= 12
  ) {
    secondaryStat = "END";
  }

  let difficulty: "easy" | "medium" | "hard" = "easy";
  let baseXp = 50;
  let baseGold = 16;
  let primaryStatGain = 1;
  let secondaryStatGain = 0;
  let challengePoints = 12;

  if (
    workout.workingSetsCount >= 16 ||
    workout.volumeKg >= 8000 ||
    workout.durationMin >= 60 ||
    workout.distanceKm >= 8
  ) {
    difficulty = "hard";
    baseXp = 130;
    baseGold = 45;
    primaryStatGain = 3;
    secondaryStatGain = secondaryStat ? 1 : 0;
    challengePoints = 35;
  } else if (
    workout.workingSetsCount >= 9 ||
    workout.volumeKg >= 3500 ||
    workout.durationMin >= 35 ||
    workout.distanceKm >= 4
  ) {
    difficulty = "medium";
    baseXp = 85;
    baseGold = 28;
    primaryStatGain = 2;
    secondaryStatGain = secondaryStat ? 1 : 0;
    challengePoints = 20;
  }

  const detailParts = [
    `${workout.workingSetsCount} working sets`,
    workout.volumeKg > 0 ? `${workout.volumeKg.toLocaleString("en-US")} kg volume` : null,
    workout.durationMin > 0 ? `${workout.durationMin} min` : null,
    workout.distanceKm > 0 ? `${workout.distanceKm} km` : null,
  ].filter(Boolean);

  return {
    qualified: true,
    difficulty,
    primaryStat,
    secondaryStat,
    baseXp,
    baseGold,
    primaryStatGain,
    secondaryStatGain,
    challengePoints,
    summaryText: `${workout.title} (${difficulty}: ${detailParts.join(", ")}).`,
  };
}

function asObj(val: unknown): Record<string, unknown> | null {
  return val && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function pickField(
  sources: Array<Record<string, unknown>>,
  keys: readonly string[],
): unknown {
  for (const src of sources) {
    for (const k of keys) {
      if (src[k] !== undefined && src[k] !== null && src[k] !== "") {
        return src[k];
      }
    }
  }
  return undefined;
}

export function parseHealthPayload(
  body: Record<string, unknown>,
): NormalizedHealthMetrics {
  const sources: Array<Record<string, unknown>> = [body];
  for (const nestedKey of ["data", "metrics", "nutrition"]) {
    const nested = asObj(body[nestedKey]);
    if (nested) {
      sources.push(nested);
    }
  }

  const rawDate = pickField(sources, ["date", "occurredOn", "day"]);
  let dateStr: string | null = null;
  if (typeof rawDate === "string") {
    const trimmed = rawDate.trim();
    const ymdMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
    if (ymdMatch) {
      dateStr = ymdMatch[1];
    }
  }

  const calories = clampNum(
    numOrZero(
      pickField(sources, ["calories", "kcal", "dietary_energy", "dietaryEnergy"]),
    ),
    0,
    15000,
  );
  const proteinGrams = clampNum(
    numOrZero(
      pickField(sources, ["protein_g", "proteinGrams", "protein"]),
    ),
    0,
    600,
  );
  const carbsGrams = clampNum(
    numOrZero(pickField(sources, ["carbs_g", "carbsGrams", "carbs"])),
    0,
    1500,
  );
  const fatGrams = clampNum(
    numOrZero(pickField(sources, ["fat_g", "fatGrams", "fat"])),
    0,
    600,
  );
  const steps = Math.round(
    clampNum(numOrZero(pickField(sources, ["steps", "step_count"])), 0, 150000),
  );
  const sleepHours =
    Math.round(
      clampNum(
        numOrZero(pickField(sources, ["sleep_hours", "sleepHours", "sleep"])),
        0,
        24,
      ) * 10,
    ) / 10;
  const waterLiters =
    Math.round(
      clampNum(
        numOrZero(pickField(sources, ["water_liters", "waterLiters", "water"])),
        0,
        20,
      ) * 10,
    ) / 10;

  const rawNotes = pickField(sources, ["notes", "meals", "summary"]);
  const notes =
    typeof rawNotes === "string" ? rawNotes.trim().slice(0, 280) : "";

  return {
    dateStr,
    calories: Math.round(calories),
    proteinGrams: Math.round(proteinGrams),
    carbsGrams: Math.round(carbsGrams),
    fatGrams: Math.round(fatGrams),
    steps,
    sleepHours,
    waterLiters,
    notes,
  };
}

export function scoreHealthMetrics(
  metrics: NormalizedHealthMetrics,
  targets: { calorieTarget: number | null; proteinTargetG: number | null },
): ScoredHealthDay {
  const hasMeaningfulSignal =
    metrics.calories >= 200 ||
    metrics.proteinGrams >= 15 ||
    metrics.steps >= 3000 ||
    metrics.sleepHours >= 4;

  if (!hasMeaningfulSignal) {
    return {
      qualified: false,
      difficulty: "trivial",
      primaryStat: "VIT",
      secondaryStat: null,
      baseXp: 0,
      baseGold: 0,
      primaryStatGain: 0,
      secondaryStatGain: 0,
      challengePoints: 0,
      vitRecoveryEligible: false,
      targetHits: [],
      summaryText:
        "No qualifying health/nutrition metrics found (need calories >=200, protein >=15g, steps >=3000, or sleep >=4h).",
    };
  }

  let rawXp = 0;
  let rawGold = 0;
  const targetHits: string[] = [];

  if (metrics.calories >= 200 || metrics.proteinGrams >= 15) {
    rawXp += 30;
    rawGold += 10;
    targetHits.push("nutrition_logged");
  }

  const proteinGoalHit = targets.proteinTargetG
    ? metrics.proteinGrams >= targets.proteinTargetG * 0.9
    : metrics.proteinGrams >= 100;
  if (proteinGoalHit) {
    rawXp += 30;
    rawGold += 10;
    targetHits.push("protein_target");
  }

  const calorieGoalHit = targets.calorieTarget
    ? metrics.calories >= targets.calorieTarget * 0.85 &&
      metrics.calories <= targets.calorieTarget * 1.15
    : false;
  if (calorieGoalHit) {
    rawXp += 25;
    rawGold += 8;
    targetHits.push("calorie_target");
  }

  let secondaryStat: CoreStat | null = null;
  let secondaryStatGain = 0;
  if (metrics.steps >= 8000) {
    rawXp += 20;
    rawGold += 7;
    targetHits.push("steps_8k");
    secondaryStat = "END";
    secondaryStatGain = 1;
  }

  if (metrics.sleepHours >= 7) {
    rawXp += 15;
    rawGold += 5;
    targetHits.push("sleep_7h");
  }

  if (rawXp === 0) {
    rawXp = 15;
    rawGold = 5;
    targetHits.push("partial_checkin");
  }

  const baseXp = Math.min(HEALTH_DAILY_XP_CAP, rawXp);
  const baseGold = rawGold;
  const primaryStatGain = baseXp >= 80 ? 2 : 1;
  const challengePoints = baseXp >= 80 ? 25 : baseXp >= 55 ? 18 : 10;
  const difficulty: "trivial" | "easy" | "medium" | "hard" =
    baseXp >= 100 ? "hard" : baseXp >= 60 ? "medium" : baseXp >= 30 ? "easy" : "trivial";
  const vitRecoveryEligible = baseXp >= 55;

  const metricParts = [
    metrics.calories > 0 ? `${metrics.calories} kcal` : null,
    metrics.proteinGrams > 0 ? `${metrics.proteinGrams}g protein` : null,
    metrics.steps > 0 ? `${metrics.steps.toLocaleString("en-US")} steps` : null,
    metrics.sleepHours > 0 ? `${metrics.sleepHours}h sleep` : null,
  ].filter(Boolean);

  return {
    qualified: true,
    difficulty,
    primaryStat: "VIT",
    secondaryStat,
    baseXp,
    baseGold,
    primaryStatGain,
    secondaryStatGain,
    challengePoints,
    vitRecoveryEligible,
    targetHits,
    summaryText: `Daily health log (${metricParts.join(" · ")}${metrics.notes ? ` — ${metrics.notes}` : ""}).`,
  };
}
