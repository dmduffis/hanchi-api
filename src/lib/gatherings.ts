import {
  Prisma,
  type GatheringParticipantState,
  type GatheringStatus,
  type GatheringVisibility,
} from "@prisma/client";

import { resolveApprovedMedia } from "../controllers/mediaController";
import {
  cancelGatheringReminders,
  scheduleGatheringRemindersForAudience,
  scheduleGatheringRemindersForUser,
} from "./gatheringReminders";
import { createNotification } from "./notifications";
import { isMaterialGatheringChange } from "./notificationRules";
import { prisma } from "./prisma";

/** A gathering with no end time stays current for this long after it starts. */
export const GATHERING_DEFAULT_DURATION_MS = 4 * 60 * 60 * 1000;

const TITLE_MAX = 80;
const DESCRIPTION_MAX = 1000;
const CAPACITY_MAX = 500;
const CLOCK_SKEW_MS = 60_000;
const PREVIEW_GOING = 4;

const personSelect = {
  id: true,
  displayName: true,
  avatarUrl: true,
  cultures: true,
} as const;

type PersonRow = {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  cultures: string[];
};

export type GatheringPerson = {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  cultures: string[];
};

export type GatheringPlace = {
  id: string;
  name: string;
  address: string | null;
  category: string;
  ethnicities: string[];
  imageUrl: string | null;
};

export type GatheringDto = {
  id: string;
  title: string;
  description: string;
  coverPhotoUrl: string | null;
  startsAt: string;
  endsAt: string | null;
  timezone: string;
  /** Null when anybody who can see the gathering may join. */
  capacity: number | null;
  /** Null when capacity is open. Otherwise seats left, including none. */
  spotsLeft: number | null;
  visibility: GatheringVisibility;
  status: GatheringStatus;
  host: GatheringPerson;
  communityId: string | null;
  communityName: string | null;
  place: GatheringPlace | null;
  /** People going. A list preview includes at most a few; goingCount is the full total. */
  going: GatheringPerson[];
  goingCount: number;
  /** People the host invited who have not joined. Empty for everyone except the host. */
  invited: GatheringPerson[];
  isHost: boolean;
  viewerParticipation: GatheringParticipantState | null;
  createdAt: string;
  updatedAt: string;
};

type GatheringRow = {
  id: string;
  hostId: string;
  title: string;
  description: string;
  coverPhotoUrl: string | null;
  communityId: string | null;
  startsAt: Date;
  endsAt: Date | null;
  timezone: string;
  capacity: number | null;
  visibility: GatheringVisibility;
  status: GatheringStatus;
  createdAt: Date;
  updatedAt: Date;
  host: PersonRow;
  community: { id: string; name: string } | null;
  poi: {
    id: string;
    name: string;
    address: string | null;
    category: string;
    ethnicities: string[];
    imageUrl: string | null;
  } | null;
  participants: { user: PersonRow }[];
  _count: { participants: number };
};

const gatheringInclude = {
  host: { select: personSelect },
  community: { select: { id: true, name: true } },
  poi: {
    select: {
      id: true,
      name: true,
      address: true,
      category: true,
      ethnicities: true,
      imageUrl: true,
    },
  },
} as const;

export function gatheringEffectiveEnd(startsAt: Date, endsAt: Date | null): Date {
  return endsAt ?? new Date(startsAt.getTime() + GATHERING_DEFAULT_DURATION_MS);
}

export function isGatheringCurrent(
  gathering: { startsAt: Date; endsAt: Date | null; status: GatheringStatus },
  now = new Date(),
): boolean {
  if (gathering.status !== "published") return false;
  return gatheringEffectiveEnd(gathering.startsAt, gathering.endsAt).getTime() > now.getTime();
}

/**
 * Public gatherings are visible to any signed-in person.
 * Invite-only gatherings are visible to the host and to people going or invited.
 * A missing gathering and a hidden one both look like "not found".
 */
export function canViewGathering(
  gathering: { hostId: string; visibility: GatheringVisibility },
  viewerId: string,
  participation: GatheringParticipantState | null,
): boolean {
  if (gathering.hostId === viewerId) return true;
  if (participation === "going" || participation === "invited") return true;
  return gathering.visibility === "public";
}

function personPayload(user: PersonRow): GatheringPerson {
  return {
    id: user.id,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl ?? null,
    cultures: user.cultures ?? [],
  };
}

function spotsLeft(capacity: number | null, goingCount: number): number | null {
  if (capacity == null) return null;
  return Math.max(0, capacity - goingCount);
}

function mapGathering(
  row: GatheringRow,
  viewerId: string,
  participation: GatheringParticipantState | null,
  invited: PersonRow[] = [],
): GatheringDto {
  const host = personPayload(row.host);
  const going = row.participants.map((participant) => personPayload(participant.user));
  const rest = going.filter((person) => person.id !== row.hostId);
  const goingPeople = going.some((person) => person.id === row.hostId)
    ? [host, ...rest]
    : rest;

  return {
    id: row.id,
    title: row.title,
    description: row.description,
    coverPhotoUrl: row.coverPhotoUrl,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt?.toISOString() ?? null,
    timezone: row.timezone,
    capacity: row.capacity,
    spotsLeft: spotsLeft(row.capacity, row._count.participants),
    visibility: row.visibility,
    status: row.status,
    host,
    communityId: row.communityId,
    communityName: row.community?.name ?? null,
    place: row.poi
      ? {
          id: row.poi.id,
          name: row.poi.name,
          address: row.poi.address ?? null,
          category: row.poi.category,
          ethnicities: row.poi.ethnicities ?? [],
          imageUrl: row.poi.imageUrl ?? null,
        }
      : null,
    going: goingPeople,
    goingCount: row._count.participants,
    invited: invited.map(personPayload),
    isHost: row.hostId === viewerId,
    viewerParticipation: participation,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function goingInclude(roster: "preview" | "full") {
  return {
    where: { state: "going" as const },
    orderBy: { createdAt: "asc" as const },
    ...(roster === "preview" ? { take: PREVIEW_GOING } : {}),
    include: { user: { select: personSelect } },
  };
}

async function participationByGathering(
  viewerId: string,
  gatheringIds: string[],
): Promise<Map<string, GatheringParticipantState>> {
  if (gatheringIds.length === 0) return new Map();
  const rows = await prisma.gatheringParticipant.findMany({
    where: { userId: viewerId, gatheringId: { in: gatheringIds } },
    select: { gatheringId: true, state: true },
  });
  return new Map(rows.map((row) => [row.gatheringId, row.state]));
}

function upcomingWhere(now: Date) {
  const openEndedAfter = new Date(now.getTime() - GATHERING_DEFAULT_DURATION_MS);
  return {
    status: "published" as const,
    visibility: "public" as const,
    OR: [
      { endsAt: { gt: now } },
      { AND: [{ endsAt: null }, { startsAt: { gt: openEndedAfter } }] },
    ],
  };
}

export async function listGatheringsForViewer(
  viewerId: string,
  scope: "upcoming" | "mine",
  limit: number,
): Promise<GatheringDto[]> {
  const now = new Date();
  const rows = await prisma.gathering.findMany({
    where:
      scope === "upcoming"
        ? upcomingWhere(now)
        : {
            OR: [
              { hostId: viewerId },
              {
                participants: {
                  some: {
                    userId: viewerId,
                    state: { in: ["going", "invited"] },
                  },
                },
              },
            ],
          },
    orderBy: { startsAt: scope === "upcoming" ? "asc" : "desc" },
    take: limit,
    include: {
      ...gatheringInclude,
      participants: goingInclude("preview"),
      _count: {
        select: { participants: { where: { state: "going" } } },
      },
    },
  });

  const participation = await participationByGathering(
    viewerId,
    rows.map((row) => row.id),
  );

  const mapped = rows.map((row) =>
    mapGathering(row, viewerId, participation.get(row.id) ?? null),
  );
  if (scope === "upcoming") return mapped;

  return mapped.sort((a, b) => compareMine(a, b, now));
}

function compareMine(a: GatheringDto, b: GatheringDto, now: Date): number {
  const aOver = isOver(a, now);
  const bOver = isOver(b, now);
  if (aOver !== bOver) return aOver ? 1 : -1;
  const aStart = new Date(a.startsAt).getTime();
  const bStart = new Date(b.startsAt).getTime();
  return aOver ? bStart - aStart : aStart - bStart;
}

function isOver(gathering: GatheringDto, now: Date): boolean {
  return (
    gatheringEffectiveEnd(
      new Date(gathering.startsAt),
      gathering.endsAt ? new Date(gathering.endsAt) : null,
    ).getTime() < now.getTime()
  );
}

export async function getGatheringForViewer(
  viewerId: string,
  gatheringId: string,
): Promise<GatheringDto | null> {
  const row = await prisma.gathering.findUnique({
    where: { id: gatheringId },
    include: {
      ...gatheringInclude,
      participants: goingInclude("full"),
      _count: {
        select: { participants: { where: { state: "going" } } },
      },
    },
  });
  if (!row) return null;

  const participation = await prisma.gatheringParticipant.findUnique({
    where: { gatheringId_userId: { gatheringId, userId: viewerId } },
    select: { state: true },
  });
  const state = participation?.state ?? null;
  if (!canViewGathering(row, viewerId, state)) return null;
  const invited =
    row.hostId === viewerId
      ? (
          await prisma.gatheringParticipant.findMany({
            where: { gatheringId, state: "invited" },
            orderBy: { createdAt: "asc" },
            include: { user: { select: personSelect } },
          })
        ).map((participant) => participant.user)
      : [];
  return mapGathering(row, viewerId, state, invited);
}

export type CreateGatheringInput = {
  title: string;
  description: string;
  poiId: string;
  startsAt: Date;
  endsAt: Date | null;
  timezone: string;
  capacity: number | null;
  visibility: GatheringVisibility;
  coverPhotoUrl: string | null;
};

export type FieldError = { status: number; error: string };

function isIanaTimeZone(value: string): boolean {
  if (!value || value.length > 64) return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
}

function parseInstant(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function parseCapacityValue(
  value: unknown,
): { ok: true; capacity: number } | { ok: false; error: FieldError } {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > CAPACITY_MAX) {
    return {
      ok: false,
      error: { status: 400, error: "Capacity must be at least 1, or leave it open" },
    };
  }
  return { ok: true, capacity: value };
}

export async function parseCreateGathering(
  userId: string,
  body: unknown,
): Promise<{ ok: true; input: CreateGatheringInput } | { ok: false; error: FieldError }> {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};

  const title = typeof record.title === "string" ? record.title.trim() : "";
  if (!title) return { ok: false, error: { status: 400, error: "Name your gathering" } };
  if (title.length > TITLE_MAX) {
    return {
      ok: false,
      error: { status: 400, error: "Keep the name under 80 characters" },
    };
  }

  const descriptionRaw = record.description;
  const description =
    descriptionRaw == null
      ? ""
      : typeof descriptionRaw === "string"
        ? descriptionRaw.trim()
        : null;
  if (description == null) {
    return { ok: false, error: { status: 400, error: "The plan must be text" } };
  }
  if (description.length > DESCRIPTION_MAX) {
    return {
      ok: false,
      error: { status: 400, error: "Keep the plan under 1000 characters" },
    };
  }

  const poiId = typeof record.poiId === "string" ? record.poiId.trim() : "";
  if (!poiId) {
    return { ok: false, error: { status: 400, error: "Choose a restaurant" } };
  }

  const startsAt = parseInstant(record.startsAt);
  if (!startsAt) {
    return { ok: false, error: { status: 400, error: "Choose a date and time" } };
  }
  if (startsAt.getTime() < Date.now() - CLOCK_SKEW_MS) {
    return { ok: false, error: { status: 400, error: "Choose a time in the future" } };
  }

  let endsAt: Date | null = null;
  if (record.endsAt != null) {
    endsAt = parseInstant(record.endsAt);
    if (!endsAt) {
      return { ok: false, error: { status: 400, error: "Choose an end time" } };
    }
    if (endsAt.getTime() <= startsAt.getTime()) {
      return {
        ok: false,
        error: { status: 400, error: "End time must be after the start" },
      };
    }
  }

  const timezone = typeof record.timezone === "string" ? record.timezone.trim() : "";
  if (!isIanaTimeZone(timezone)) {
    return { ok: false, error: { status: 400, error: "Choose a valid timezone" } };
  }

  let capacity: number | null = null;
  if (record.capacity != null) {
    const parsed = parseCapacityValue(record.capacity);
    if (!parsed.ok) return parsed;
    capacity = parsed.capacity;
  }

  const visibility = record.visibility ?? "public";
  if (visibility !== "public" && visibility !== "invite_only") {
    return {
      ok: false,
      error: { status: 400, error: "Choose public or invite-only" },
    };
  }

  let coverPhotoUrl: string | null = null;
  if (record.mediaId != null && record.mediaId !== "") {
    if (typeof record.mediaId !== "string") {
      return { ok: false, error: { status: 400, error: "Upload the cover photo again" } };
    }
    const media = await resolveApprovedMedia(userId, record.mediaId.trim(), "gathering");
    if (!media) {
      return {
        ok: false,
        error: {
          status: 400,
          error: "Photo is missing or not approved. Upload again.",
        },
      };
    }
    coverPhotoUrl = media.publicUrl;
  }

  return {
    ok: true,
    input: {
      title,
      description,
      poiId,
      startsAt,
      endsAt,
      timezone,
      capacity,
      visibility,
      coverPhotoUrl,
    },
  };
}

export async function createGatheringForHost(
  hostId: string,
  input: CreateGatheringInput,
): Promise<{ ok: true; gathering: GatheringDto } | { ok: false; error: FieldError }> {
  const poi = await prisma.poi.findUnique({
    where: { id: input.poiId },
    select: { id: true, communityId: true },
  });
  if (!poi) {
    return { ok: false, error: { status: 404, error: "Restaurant not found" } };
  }

  const created = await prisma.$transaction(async (tx) => {
    const gathering = await tx.gathering.create({
      data: {
        hostId,
        title: input.title,
        description: input.description,
        coverPhotoUrl: input.coverPhotoUrl,
        poiId: poi.id,
        communityId: poi.communityId,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        timezone: input.timezone,
        capacity: input.capacity,
        visibility: input.visibility,
        status: "published",
      },
      select: { id: true },
    });
    await tx.gatheringParticipant.create({
      data: {
        gatheringId: gathering.id,
        userId: hostId,
        state: "going",
      },
    });
    return gathering.id;
  });

  const gathering = await getGatheringForViewer(hostId, created);
  if (!gathering) {
    return { ok: false, error: { status: 500, error: "Could not publish gathering" } };
  }
  await scheduleGatheringRemindersForUser(created, hostId);
  return { ok: true, gathering };
}

export type GatheringMutation =
  | { ok: true; gathering: GatheringDto }
  | { ok: true; left: true }
  | { ok: false; error: FieldError };

type GatherTx = Prisma.TransactionClient;

const UPDATE_KEYS = [
  "title",
  "description",
  "poiId",
  "startsAt",
  "endsAt",
  "timezone",
  "capacity",
  "visibility",
  "mediaId",
] as const;

export type GatheringUpdate = {
  title?: string;
  description?: string;
  poiId?: string;
  startsAt?: Date;
  endsAt?: Date | null;
  timezone?: string;
  capacity?: number | null;
  visibility?: GatheringVisibility;
  coverPhotoUrl?: string | null;
};

function fail(status: number, error: string): { ok: false; error: FieldError } {
  return { ok: false, error: { status, error } };
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

async function lockGathering(tx: GatherTx, gatheringId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT "id" FROM "Gathering" WHERE "id" = ${gatheringId} FOR UPDATE`,
  );
  if (rows.length === 0) return null;
  return tx.gathering.findUnique({ where: { id: gatheringId } });
}

async function reloadGathering(
  viewerId: string,
  gatheringId: string,
): Promise<GatheringMutation> {
  const gathering = await getGatheringForViewer(viewerId, gatheringId);
  if (!gathering) return { ok: true, left: true };
  return { ok: true, gathering };
}

/** Join, or confirm an existing RSVP. The gathering row is locked so capacity cannot be exceeded. */
export async function joinGathering(
  viewerId: string,
  gatheringId: string,
): Promise<GatheringMutation> {
  const result = await prisma.$transaction(async (tx) => {
    const gathering = await lockGathering(tx, gatheringId);
    if (!gathering) return fail(404, "Gathering not found");

    const membership = await tx.gatheringParticipant.findUnique({
      where: { gatheringId_userId: { gatheringId, userId: viewerId } },
    });
    const state = membership?.state ?? null;
    if (!canViewGathering(gathering, viewerId, state)) {
      return fail(404, "Gathering not found");
    }
    if (state === "going") return { ok: true as const, joinedNow: false as const };

    if (gathering.status !== "published") {
      return fail(409, "This gathering was cancelled");
    }
    if (!isGatheringCurrent(gathering)) {
      return fail(409, "This gathering has already happened");
    }
    if (
      gathering.visibility === "invite_only" &&
      gathering.hostId !== viewerId &&
      state !== "invited"
    ) {
      return fail(404, "Gathering not found");
    }

    if (gathering.capacity != null) {
      const goingCount = await tx.gatheringParticipant.count({
        where: { gatheringId, state: "going" },
      });
      if (goingCount >= gathering.capacity) {
        return fail(409, "This gathering is full");
      }
    }

    await tx.gatheringParticipant.upsert({
      where: { gatheringId_userId: { gatheringId, userId: viewerId } },
      create: { gatheringId, userId: viewerId, state: "going" },
      update: { state: "going" },
    });
    return { ok: true as const, joinedNow: true as const };
  });

  if (!result.ok) return result;
  const joined = await getGatheringForViewer(viewerId, gatheringId);
  if (!joined) return fail(500, "Could not join gathering");
  if ("joinedNow" in result && result.joinedNow) {
    if (joined.host.id !== viewerId) {
      await createNotification({
        userId: joined.host.id,
        actorId: viewerId,
        kind: "gathering_joined",
        gatheringId,
      });
    }
    await scheduleGatheringRemindersForUser(gatheringId, viewerId);
  }
  return { ok: true, gathering: joined };
}

/** Host asks someone on Hanchi to come. Already going stays going. */
export async function inviteToGathering(
  hostId: string,
  gatheringId: string,
  userId: string,
): Promise<GatheringMutation> {
  const inviteeId = userId.trim();
  if (!inviteeId) return fail(400, "Choose someone to invite");
  if (inviteeId === hostId) return fail(400, "You’re already hosting");

  const result = await prisma.$transaction(async (tx) => {
    const gathering = await lockGathering(tx, gatheringId);
    if (!gathering) return fail(404, "Gathering not found");
    if (gathering.hostId !== hostId) return fail(404, "Gathering not found");
    if (gathering.status !== "published") {
      return fail(409, "This gathering was cancelled");
    }
    if (!isGatheringCurrent(gathering)) {
      return fail(409, "This gathering has already happened");
    }

    const person = await tx.user.findUnique({
      where: { id: inviteeId },
      select: { id: true },
    });
    if (!person) return fail(404, "That person isn’t on Hanchi");

    const membership = await tx.gatheringParticipant.findUnique({
      where: { gatheringId_userId: { gatheringId, userId: inviteeId } },
    });
    if (membership?.state === "going") return { ok: true as const };

    await tx.gatheringParticipant.upsert({
      where: { gatheringId_userId: { gatheringId, userId: inviteeId } },
      create: { gatheringId, userId: inviteeId, state: "invited" },
      update: { state: "invited" },
    });
    return { ok: true as const, invited: true as const };
  });

  if (!result.ok) return result;
  if ("invited" in result) {
    await createNotification({
      userId: inviteeId,
      actorId: hostId,
      kind: "gathering_invite",
      gatheringId,
    });
  }
  const gathering = await getGatheringForViewer(hostId, gatheringId);
  if (!gathering) return fail(500, "Could not invite them");
  return { ok: true, gathering };
}

/** Leave, or confirm you are already not going. The host cancels instead of leaving. */
export async function leaveGathering(
  viewerId: string,
  gatheringId: string,
): Promise<GatheringMutation> {
  const result = await prisma.$transaction(async (tx) => {
    const gathering = await lockGathering(tx, gatheringId);
    if (!gathering) return fail(404, "Gathering not found");
    if (gathering.hostId === viewerId) {
      return fail(400, "Cancel the gathering if you need to call it off");
    }

    const membership = await tx.gatheringParticipant.findUnique({
      where: { gatheringId_userId: { gatheringId, userId: viewerId } },
    });
    const state = membership?.state ?? null;
    if (!canViewGathering(gathering, viewerId, state)) {
      return fail(404, "Gathering not found");
    }
    if (state === "going" || state === "invited") {
      await tx.gatheringParticipant.update({
        where: { gatheringId_userId: { gatheringId, userId: viewerId } },
        data: { state: "removed" },
      });
    }
    return {
      ok: true as const,
      hostId: gathering.hostId,
      wasGoing: state === "going",
    };
  });

  if (!result.ok) return result;
  await cancelGatheringReminders(gatheringId, viewerId);
  if ("wasGoing" in result && result.wasGoing) {
    await createNotification({
      userId: result.hostId,
      actorId: viewerId,
      kind: "gathering_left",
      gatheringId,
    });
  }
  return reloadGathering(viewerId, gatheringId);
}

export async function parseUpdateGathering(
  userId: string,
  body: unknown,
): Promise<{ ok: true; patch: GatheringUpdate } | { ok: false; error: FieldError }> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail(400, "Change a detail to save");
  }
  const record = body as Record<string, unknown>;
  if (!UPDATE_KEYS.some((key) => hasOwn(record, key))) {
    return fail(400, "Change a detail to save");
  }

  const patch: GatheringUpdate = {};

  if (hasOwn(record, "title")) {
    const title = typeof record.title === "string" ? record.title.trim() : "";
    if (!title) return fail(400, "Name your gathering");
    if (title.length > TITLE_MAX) return fail(400, "Keep the name under 80 characters");
    patch.title = title;
  }

  if (hasOwn(record, "description")) {
    if (record.description != null && typeof record.description !== "string") {
      return fail(400, "The plan must be text");
    }
    const description = typeof record.description === "string" ? record.description.trim() : "";
    if (description.length > DESCRIPTION_MAX) {
      return fail(400, "Keep the plan under 1000 characters");
    }
    patch.description = description;
  }

  if (hasOwn(record, "poiId")) {
    const poiId = typeof record.poiId === "string" ? record.poiId.trim() : "";
    if (!poiId) return fail(400, "Choose a restaurant");
    patch.poiId = poiId;
  }

  if (hasOwn(record, "startsAt")) {
    const startsAt = parseInstant(record.startsAt);
    if (!startsAt) return fail(400, "Choose a date and time");
    if (startsAt.getTime() < Date.now() - CLOCK_SKEW_MS) {
      return fail(400, "Choose a time in the future");
    }
    patch.startsAt = startsAt;
  }

  if (hasOwn(record, "endsAt")) {
    if (record.endsAt == null) {
      patch.endsAt = null;
    } else {
      const endsAt = parseInstant(record.endsAt);
      if (!endsAt) return fail(400, "Choose an end time");
      patch.endsAt = endsAt;
    }
  }

  if (hasOwn(record, "timezone")) {
    const timezone = typeof record.timezone === "string" ? record.timezone.trim() : "";
    if (!isIanaTimeZone(timezone)) return fail(400, "Choose a valid timezone");
    patch.timezone = timezone;
  }

  if (hasOwn(record, "capacity")) {
    if (record.capacity == null) {
      patch.capacity = null;
    } else {
      const parsed = parseCapacityValue(record.capacity);
      if (!parsed.ok) return parsed;
      patch.capacity = parsed.capacity;
    }
  }

  if (hasOwn(record, "visibility")) {
    if (record.visibility !== "public" && record.visibility !== "invite_only") {
      return fail(400, "Choose public or invite-only");
    }
    patch.visibility = record.visibility;
  }

  if (hasOwn(record, "mediaId")) {
    if (record.mediaId == null || record.mediaId === "") {
      patch.coverPhotoUrl = null;
    } else if (typeof record.mediaId !== "string") {
      return fail(400, "Upload the cover photo again");
    } else {
      const media = await resolveApprovedMedia(userId, record.mediaId.trim(), "gathering");
      if (!media) {
        return fail(400, "Photo is missing or not approved. Upload again.");
      }
      patch.coverPhotoUrl = media.publicUrl;
    }
  }

  return { ok: true, patch };
}

/** Host edit. A lower capacity cannot drop people who are already going. */
export async function updateGatheringForHost(
  hostId: string,
  gatheringId: string,
  patch: GatheringUpdate,
): Promise<GatheringMutation> {
  const result = await prisma.$transaction(async (tx) => {
    const gathering = await lockGathering(tx, gatheringId);
    if (!gathering) return fail(404, "Gathering not found");

    const membership = await tx.gatheringParticipant.findUnique({
      where: { gatheringId_userId: { gatheringId, userId: hostId } },
      select: { state: true },
    });
    if (!canViewGathering(gathering, hostId, membership?.state ?? null)) {
      return fail(404, "Gathering not found");
    }
    if (gathering.hostId !== hostId) {
      return fail(403, "Only the host can change this gathering");
    }
    if (gathering.status !== "published") {
      return fail(409, "This gathering was cancelled");
    }
    if (!isGatheringCurrent(gathering)) {
      return fail(409, "This gathering has already happened");
    }

    let communityId = gathering.communityId;
    let poiId = gathering.poiId;
    if (patch.poiId) {
      const poi = await tx.poi.findUnique({
        where: { id: patch.poiId },
        select: { id: true, communityId: true },
      });
      if (!poi) return fail(404, "Restaurant not found");
      poiId = poi.id;
      communityId = poi.communityId;
    }

    const startsAt = patch.startsAt ?? gathering.startsAt;
    const endsAt = "endsAt" in patch ? patch.endsAt ?? null : gathering.endsAt;
    if (endsAt && endsAt.getTime() <= startsAt.getTime()) {
      return fail(400, "End time must be after the start");
    }

    const capacity = "capacity" in patch ? patch.capacity ?? null : gathering.capacity;
    if (capacity != null) {
      const goingCount = await tx.gatheringParticipant.count({
        where: { gatheringId, state: "going" },
      });
      if (capacity < goingCount) {
        return fail(409, "Capacity cannot be lower than the number of people going");
      }
    }

    const before = {
      startsAt: gathering.startsAt,
      endsAt: gathering.endsAt,
      timezone: gathering.timezone,
      poiId: gathering.poiId,
    };

    await tx.gathering.update({
      where: { id: gatheringId },
      data: {
        ...("title" in patch ? { title: patch.title } : {}),
        ...("description" in patch ? { description: patch.description } : {}),
        ...(patch.poiId ? { poiId, communityId } : {}),
        ...("startsAt" in patch ? { startsAt } : {}),
        ...("endsAt" in patch ? { endsAt } : {}),
        ...("timezone" in patch ? { timezone: patch.timezone } : {}),
        ...("capacity" in patch ? { capacity } : {}),
        ...("visibility" in patch ? { visibility: patch.visibility } : {}),
        ...("coverPhotoUrl" in patch ? { coverPhotoUrl: patch.coverPhotoUrl ?? null } : {}),
      },
    });
    return {
      ok: true as const,
      material: isMaterialGatheringChange(before, {
        startsAt,
        endsAt,
        timezone: patch.timezone ?? gathering.timezone,
        poiId,
      }),
      startChanged: before.startsAt.getTime() !== startsAt.getTime(),
    };
  });

  if (!result.ok) return result;
  const gathering = await getGatheringForViewer(hostId, gatheringId);
  if (!gathering) return fail(404, "Gathering not found");
  if ("material" in result && result.material) {
    await notifyGatheringAudience(gatheringId, hostId, "gathering_updated");
  }
  if ("startChanged" in result && result.startChanged) {
    await scheduleGatheringRemindersForAudience(gatheringId);
  }
  return { ok: true, gathering };
}

/** Host cancel. Repeating it returns the cancelled gathering. */
export async function cancelGatheringForHost(
  hostId: string,
  gatheringId: string,
): Promise<GatheringMutation> {
  const result = await prisma.$transaction(async (tx) => {
    const gathering = await lockGathering(tx, gatheringId);
    if (!gathering) return fail(404, "Gathering not found");

    const membership = await tx.gatheringParticipant.findUnique({
      where: { gatheringId_userId: { gatheringId, userId: hostId } },
      select: { state: true },
    });
    if (!canViewGathering(gathering, hostId, membership?.state ?? null)) {
      return fail(404, "Gathering not found");
    }
    if (gathering.hostId !== hostId) {
      return fail(403, "Only the host can cancel this gathering");
    }
    if (gathering.status === "cancelled") return { ok: true as const };

    await tx.gathering.update({
      where: { id: gatheringId },
      data: { status: "cancelled" },
    });
    return { ok: true as const, canceledNow: true as const };
  });

  if (!result.ok) return result;
  if ("canceledNow" in result && result.canceledNow) {
    await notifyGatheringAudience(gatheringId, hostId, "gathering_canceled");
    await cancelGatheringReminders(gatheringId);
  }
  const gathering = await getGatheringForViewer(hostId, gatheringId);
  if (!gathering) return fail(404, "Gathering not found");
  return { ok: true, gathering };
}

async function notifyGatheringAudience(
  gatheringId: string,
  actorId: string,
  kind: "gathering_updated" | "gathering_canceled",
): Promise<void> {
  const people = await prisma.gatheringParticipant.findMany({
    where: {
      gatheringId,
      state: { in: ["going", "invited"] },
      userId: { not: actorId },
    },
    select: { userId: true },
  });
  await Promise.all(
    people.map((person) =>
      createNotification({
        userId: person.userId,
        actorId,
        kind,
        gatheringId,
      }),
    ),
  );
}
