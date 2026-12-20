export const LIST_LIMIT_DEFAULT = 30;
export const LIST_LIMIT_MAX = 50;

export const GROUPED_KINDS = new Set(["like", "gathering_joined"]);

export const SOCIAL_KINDS = new Set([
  "follow",
  "like",
  "comment",
  "reply",
  "tag",
  "mention",
]);

export const GATHERING_KINDS = new Set([
  "gathering_invite",
  "gathering_joined",
  "gathering_left",
  "gathering_updated",
  "gathering_canceled",
  "gathering_reminder",
]);

export type NotificationWrite = {
  userId: string;
  actorId: string;
  kind: string;
  collectionId?: string | null;
  momentId?: string | null;
  commentId?: string | null;
  gatheringId?: string | null;
  /** Reminders can notify the host about their own gathering. */
  allowSelf?: boolean;
};

export function skipSelfNotice(
  userId: string,
  actorId: string,
  allowSelf = false,
): boolean {
  if (!userId || !actorId) return true;
  if (allowSelf) return false;
  return userId === actorId;
}

export function groupKeyFor(input: NotificationWrite): string | null {
  if (input.kind === "like" && input.momentId) return `like:${input.momentId}`;
  if (input.kind === "gathering_joined" && input.gatheringId) {
    return `gathering_joined:${input.gatheringId}`;
  }
  return null;
}

export function parseListLimit(raw: unknown): number | null {
  if (raw == null || raw === "") return LIST_LIMIT_DEFAULT;
  if (typeof raw !== "string") return null;
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > LIST_LIMIT_MAX) return null;
  return limit;
}

export function parseCursor(
  raw: unknown,
): { latestAt: Date; id: string } | null | "invalid" {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") return "invalid";
  const split = raw.indexOf("|");
  if (split <= 0) return "invalid";
  const latestAt = new Date(raw.slice(0, split));
  const id = raw.slice(split + 1).trim();
  if (!id || Number.isNaN(latestAt.getTime())) return "invalid";
  return { latestAt, id };
}

export function encodeCursor(latestAt: Date, id: string): string {
  return `${latestAt.toISOString()}|${id}`;
}

export function parseBefore(raw: unknown): Date | null | "invalid" {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") return "invalid";
  const before = new Date(raw);
  if (Number.isNaN(before.getTime())) return "invalid";
  return before;
}

/** Unread rows at or before the cutoff. Later arrivals stay unread. */
export function isWithinMarkAllCutoff(
  latestAt: Date,
  before: Date | null,
): boolean {
  if (!before) return true;
  return latestAt.getTime() <= before.getTime();
}

export function likeCopy(
  names: string[],
  actorCount: number,
): string {
  const first = names[0]?.trim() || "Someone";
  if (actorCount <= 1) return `${first} liked your moment.`;
  if (actorCount === 2) {
    const second = names[1]?.trim() || "someone";
    return `${first} and ${second} liked your moment.`;
  }
  const others = actorCount - 1;
  return `${first} and ${others} others liked your moment.`;
}

export function joinCopy(
  names: string[],
  actorCount: number,
  title: string,
): string {
  const gathering = title.trim() || "your gathering";
  const first = names[0]?.trim() || "Someone";
  if (actorCount <= 1) return `${first} is going to ${gathering}.`;
  if (actorCount === 2) {
    const second = names[1]?.trim() || "someone";
    return `${first} and ${second} are going to ${gathering}.`;
  }
  const others = actorCount - 1;
  return `${first} and ${others} others are going to ${gathering}.`;
}

export const REMINDER_OFFSETS_MINUTES = [24 * 60, 60] as const;

export function reminderFireAt(startsAt: Date, offsetMinutes: number): Date {
  return new Date(startsAt.getTime() - offsetMinutes * 60_000);
}

/** Skip a window when the gathering was created inside it, or the fire time is past. */
export function shouldScheduleReminder(input: {
  startsAt: Date;
  createdAt: Date;
  offsetMinutes: number;
  now?: Date;
}): boolean {
  const now = input.now ?? new Date();
  const fireAt = reminderFireAt(input.startsAt, input.offsetMinutes);
  if (fireAt.getTime() <= now.getTime()) return false;
  if (input.createdAt.getTime() >= fireAt.getTime()) return false;
  return true;
}

export function isMaterialGatheringChange(
  before: {
    startsAt: Date;
    endsAt: Date | null;
    timezone: string;
    poiId: string | null;
  },
  after: {
    startsAt: Date;
    endsAt: Date | null;
    timezone: string;
    poiId: string | null;
  },
): boolean {
  if (before.startsAt.getTime() !== after.startsAt.getTime()) return true;
  const beforeEnd = before.endsAt?.getTime() ?? null;
  const afterEnd = after.endsAt?.getTime() ?? null;
  if (beforeEnd !== afterEnd) return true;
  if (before.timezone !== after.timezone) return true;
  if ((before.poiId ?? null) !== (after.poiId ?? null)) return true;
  return false;
}

export function gatheringUpdateCopy(
  actorName: string,
  title: string,
  change: "time" | "place" | "details",
): string {
  const name = actorName.trim() || "Someone";
  const gathering = title.trim() || "a gathering";
  if (change === "time") return `${name} updated the time for ${gathering}.`;
  if (change === "place") return `${name} updated the place for ${gathering}.`;
  return `${name} updated ${gathering}.`;
}

export function reminderCopy(
  title: string,
  offsetMinutes: number,
): string {
  const gathering = title.trim() || "Your gathering";
  if (offsetMinutes >= 24 * 60) return `${gathering} is tomorrow!`;
  return "Your gathering starts in an hour.";
}

export type PushPreference = {
  socialPush: boolean;
  gatheringsPush: boolean;
  likesPush: boolean;
  followsPush: boolean;
  rsvpPush: boolean;
  collectionsPush: boolean;
};

export const DEFAULT_PUSH_PREFERENCE: PushPreference = {
  socialPush: true,
  gatheringsPush: true,
  likesPush: false,
  followsPush: false,
  rsvpPush: false,
  collectionsPush: true,
};

export function isInvalidExpoPushError(error?: string | null): boolean {
  return error === "DeviceNotRegistered" || error === "InvalidCredentials";
}

/** Recheck RSVP, cancel, and schedule before a reminder is written. */
export function reminderDisposition(input: {
  gatheringStatus: string;
  gatheringStartsAt: Date;
  scheduleStartsAt: Date;
  now: Date;
  isHost: boolean;
  participationState?: string | null;
}): "send" | "expired" | "canceled" {
  const stale =
    input.gatheringStatus !== "published" ||
    input.gatheringStartsAt.getTime() !== input.scheduleStartsAt.getTime() ||
    input.gatheringStartsAt.getTime() <= input.now.getTime();
  if (stale) return "expired";
  const eligible = input.isHost || input.participationState === "going";
  if (!eligible) return "canceled";
  return "send";
}

export function pushAllowedForKind(
  kind: string,
  prefs: PushPreference,
): boolean {
  if (kind === "like") return prefs.likesPush;
  if (kind === "follow") return prefs.followsPush;
  if (kind === "contributor") return prefs.collectionsPush;
  if (kind === "gathering_joined" || kind === "gathering_left") {
    return prefs.rsvpPush;
  }
  if (GATHERING_KINDS.has(kind)) return prefs.gatheringsPush;
  if (SOCIAL_KINDS.has(kind)) return prefs.socialPush;
  return false;
}

export function notificationDeepLink(input: {
  kind: string;
  momentId?: string | null;
  commentId?: string | null;
  gatheringId?: string | null;
  collectionId?: string | null;
  actorId?: string | null;
}): string {
  if (input.gatheringId && GATHERING_KINDS.has(input.kind)) {
    return `hanchi://gatherings/${input.gatheringId}`;
  }
  if (input.collectionId && input.kind === "contributor") {
    return `hanchi://collections/${input.collectionId}`;
  }
  if (input.momentId) {
    const comment = input.commentId
      ? `?commentId=${encodeURIComponent(input.commentId)}`
      : "";
    return `hanchi://moments/${input.momentId}${comment}`;
  }
  if (input.actorId) return `hanchi://users/${input.actorId}`;
  return "hanchi://notifications";
}
