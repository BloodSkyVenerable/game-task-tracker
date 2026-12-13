import {
  CoreStat,
  formatDateInTimeZone,
  isCoreStat,
  isQuestDifficulty,
  isValidDateString,
  QuestDifficulty,
} from "./rpg";

export const NOTION_API_VERSION = "2025-09-03";
export const NOTION_DAILY_XP_CAP = 300;

export type NormalizedQuestStatus = "todo" | "doing" | "done" | "rest";
export type NormalizedQuestType = "daily" | "sprint" | "boss" | "side";

export interface ParsedNotionQuest {
  externalId: string;
  title: string;
  status: NormalizedQuestStatus;
  questType: NormalizedQuestType;
  primaryStat: CoreStat;
  difficulty: QuestDifficulty;
  dueDate: string | null;
  occurredOn: string;
  lastEditedTime: string;
  notionUrl: string | null;
}

type NotionPropertyMap = Record<string, Record<string, unknown>>;

function findProperty(
  props: NotionPropertyMap,
  candidates: string[],
  fallbackType?: string,
): Record<string, unknown> | null {
  const entries = Object.entries(props);
  for (const candidate of candidates) {
    const targetLower = candidate.toLowerCase();
    for (const [key, value] of entries) {
      if (key.trim().toLowerCase() === targetLower && value && typeof value === "object") {
        return value;
      }
    }
  }
  if (fallbackType) {
    for (const [, value] of entries) {
      if (value && typeof value === "object" && value.type === fallbackType) {
        return value;
      }
    }
  }
  return null;
}

function readSelectOrMultiName(prop: Record<string, unknown> | null): string {
  if (!prop) return "";
  if (prop.type === "select" && prop.select && typeof prop.select === "object") {
    const name = (prop.select as { name?: unknown }).name;
    return typeof name === "string" ? name.trim() : "";
  }
  if (prop.type === "status" && prop.status && typeof prop.status === "object") {
    const name = (prop.status as { name?: unknown }).name;
    return typeof name === "string" ? name.trim() : "";
  }
  if (prop.type === "multi_select" && Array.isArray(prop.multi_select) && prop.multi_select.length > 0) {
    const first = prop.multi_select[0] as { name?: unknown } | undefined;
    return typeof first?.name === "string" ? first.name.trim() : "";
  }
  return "";
}

function extractTitle(props: NotionPropertyMap): string {
  const prop = findProperty(props, ["Name", "Title", "Quest", "Task"], "title");
  if (!prop) return "";
  const titleItems = prop.title;
  if (!Array.isArray(titleItems)) return "";
  const text = titleItems
    .map((item) => {
      if (item && typeof item === "object" && typeof (item as { plain_text?: unknown }).plain_text === "string") {
        return (item as { plain_text: string }).plain_text;
      }
      return "";
    })
    .join("")
    .trim();
  return text.slice(0, 120);
}

function extractStatus(props: NotionPropertyMap): NormalizedQuestStatus {
  let prop = findProperty(props, ["Status", "State", "Done"], "status");
  if (!prop) {
    prop = findProperty(props, [], "checkbox");
  }
  if (!prop) return "todo";

  if (prop.type === "checkbox") {
    return prop.checkbox === true ? "done" : "todo";
  }

  const raw = readSelectOrMultiName(prop).toLowerCase();
  if (
    raw === "done" ||
    raw === "completed" ||
    raw === "complete" ||
    raw === "finished"
  ) {
    return "done";
  }
  if (
    raw === "rest" ||
    raw === "rest day" ||
    raw === "sick" ||
    raw === "vacation" ||
    raw === "deload"
  ) {
    return "rest";
  }
  if (
    raw === "doing" ||
    raw === "in progress" ||
    raw === "active" ||
    raw === "working"
  ) {
    return "doing";
  }
  return "todo";
}

function extractQuestType(props: NotionPropertyMap): NormalizedQuestType {
  const prop = findProperty(props, ["Quest Type", "Type", "Category"]);
  const raw = readSelectOrMultiName(prop).toLowerCase();
  if (raw === "daily" || raw === "sprint" || raw === "boss" || raw === "side") {
    return raw;
  }
  return "side";
}

function extractTargetStat(props: NotionPropertyMap): CoreStat {
  const prop = findProperty(props, ["Target Stat", "Stat", "RPG Stat"]);
  const raw = readSelectOrMultiName(prop).toUpperCase();
  if (isCoreStat(raw)) {
    return raw;
  }
  const token = raw.split(/[\s—-]+/)[0] ?? "";
  if (isCoreStat(token)) {
    return token;
  }
  return "DIS";
}

function extractDifficulty(props: NotionPropertyMap): QuestDifficulty {
  const prop = findProperty(props, ["Difficulty", "Tier"]);
  const raw = readSelectOrMultiName(prop).toLowerCase();
  if (isQuestDifficulty(raw)) {
    return raw;
  }
  return "medium";
}

function extractDueDate(props: NotionPropertyMap): string | null {
  const prop = findProperty(props, ["Due Date", "Due", "Date"], "date");
  if (!prop || !prop.date || typeof prop.date !== "object") {
    return null;
  }
  const start = (prop.date as { start?: unknown }).start;
  if (typeof start !== "string") {
    return null;
  }
  const datePart = start.trim().slice(0, 10);
  return isValidDateString(datePart) ? datePart : null;
}

export function parseNotionQuestPage(
  page: unknown,
  userTimeZone: string,
  todayStr?: string,
): ParsedNotionQuest | null {
  if (!page || typeof page !== "object" || Array.isArray(page)) {
    return null;
  }

  const record = page as Record<string, unknown>;
  if (record.archived === true || record.in_trash === true) {
    return null;
  }

  const id = typeof record.id === "string" ? record.id.trim() : "";
  if (!id) {
    return null;
  }

  if (
    !record.properties ||
    typeof record.properties !== "object" ||
    Array.isArray(record.properties)
  ) {
    return null;
  }
  const props = record.properties as NotionPropertyMap;

  const title = extractTitle(props);
  if (!title) {
    return null;
  }

  const today = todayStr ?? formatDateInTimeZone(new Date(), userTimeZone);
  const dueDate = extractDueDate(props);

  const rawEdited =
    typeof record.last_edited_time === "string" ? record.last_edited_time : "";
  const parsedEditedMs = rawEdited ? Date.parse(rawEdited) : NaN;
  const lastEditedTime = Number.isFinite(parsedEditedMs)
    ? new Date(parsedEditedMs).toISOString()
    : new Date().toISOString();

  let occurredOn = today;
  if (dueDate && dueDate <= today) {
    occurredOn = dueDate;
  } else if (Number.isFinite(parsedEditedMs)) {
    occurredOn = formatDateInTimeZone(new Date(parsedEditedMs), userTimeZone);
  }

  return {
    externalId: id,
    title,
    status: extractStatus(props),
    questType: extractQuestType(props),
    primaryStat: extractTargetStat(props),
    difficulty: extractDifficulty(props),
    dueDate,
    occurredOn,
    lastEditedTime,
    notionUrl: typeof record.url === "string" ? record.url : null,
  };
}
