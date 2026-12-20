import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  encodeCursor,
  groupKeyFor,
  isMaterialGatheringChange,
  isWithinMarkAllCutoff,
  likeCopy,
  isInvalidExpoPushError,
  notificationDeepLink,
  parseBefore,
  parseCursor,
  pushAllowedForKind,
  reminderDisposition,
  shouldScheduleReminder,
  skipSelfNotice,
} from "./notificationRules";

describe("notification rules", () => {
  it("skips a person's own activity", () => {
    assert.equal(skipSelfNotice("a", "a"), true);
    assert.equal(skipSelfNotice("a", "b"), false);
    assert.equal(skipSelfNotice("a", "a", true), false);
  });

  it("groups likes and gathering joins", () => {
    assert.equal(
      groupKeyFor({
        userId: "owner",
        actorId: "liker",
        kind: "like",
        momentId: "m1",
      }),
      "like:m1",
    );
    assert.equal(
      groupKeyFor({
        userId: "host",
        actorId: "guest",
        kind: "comment",
        momentId: "m1",
      }),
      null,
    );
  });

  it("writes grouped like copy from distinct actors", () => {
    assert.equal(likeCopy(["Raquel"], 1), "Raquel liked your moment.");
    assert.equal(
      likeCopy(["Raquel", "Kevin"], 2),
      "Raquel and Kevin liked your moment.",
    );
    assert.equal(
      likeCopy(["Raquel"], 5),
      "Raquel and 4 others liked your moment.",
    );
  });

  it("keeps mark-all from clearing later arrivals", () => {
    const cutoff = new Date("2026-12-19T18:00:00.000Z");
    assert.equal(
      isWithinMarkAllCutoff(new Date("2026-12-19T17:59:00.000Z"), cutoff),
      true,
    );
    assert.equal(
      isWithinMarkAllCutoff(new Date("2026-12-19T18:00:01.000Z"), cutoff),
      false,
    );
  });

  it("round-trips a pagination cursor", () => {
    const latestAt = new Date("2026-12-19T18:00:00.000Z");
    const cursor = encodeCursor(latestAt, "notice1");
    assert.deepEqual(parseCursor(cursor), { latestAt, id: "notice1" });
    assert.equal(parseCursor("nope"), "invalid");
    assert.equal(parseBefore("not-a-date"), "invalid");
  });

  it("skips reminder windows that already passed or were created late", () => {
    const startsAt = new Date("2026-12-20T18:00:00.000Z");
    assert.equal(
      shouldScheduleReminder({
        startsAt,
        createdAt: new Date("2026-12-18T18:00:00.000Z"),
        offsetMinutes: 24 * 60,
        now: new Date("2026-12-19T12:00:00.000Z"),
      }),
      true,
    );
    assert.equal(
      shouldScheduleReminder({
        startsAt,
        createdAt: new Date("2026-12-20T10:00:00.000Z"),
        offsetMinutes: 24 * 60,
        now: new Date("2026-12-20T10:00:00.000Z"),
      }),
      false,
    );
  });

  it("treats time and place edits as material", () => {
    const before = {
      startsAt: new Date("2026-12-20T18:00:00.000Z"),
      endsAt: null,
      timezone: "America/New_York",
      poiId: "poi-1",
    };
    assert.equal(
      isMaterialGatheringChange(before, {
        ...before,
        startsAt: new Date("2026-12-20T19:00:00.000Z"),
      }),
      true,
    );
    assert.equal(isMaterialGatheringChange(before, before), false);
  });

  it("keeps like push off by default and comment push on", () => {
    const prefs = {
      socialPush: true,
      gatheringsPush: true,
      likesPush: false,
      followsPush: false,
      rsvpPush: false,
      collectionsPush: true,
    };
    assert.equal(pushAllowedForKind("like", prefs), false);
    assert.equal(pushAllowedForKind("comment", prefs), true);
    assert.equal(pushAllowedForKind("contributor", prefs), true);
    assert.equal(pushAllowedForKind("gathering_canceled", prefs), true);
    assert.equal(pushAllowedForKind("gathering_joined", prefs), false);
    assert.equal(
      pushAllowedForKind("comment", { ...prefs, socialPush: false }),
      false,
    );
    assert.equal(
      pushAllowedForKind("contributor", { ...prefs, socialPush: false }),
      true,
    );
    assert.equal(
      pushAllowedForKind("contributor", { ...prefs, collectionsPush: false }),
      false,
    );
  });

  it("skips a reminder after leave, cancel, or reschedule", () => {
    const startsAt = new Date("2026-12-20T18:00:00.000Z");
    const now = new Date("2026-12-20T17:00:00.000Z");
    assert.equal(
      reminderDisposition({
        gatheringStatus: "published",
        gatheringStartsAt: startsAt,
        scheduleStartsAt: startsAt,
        now,
        isHost: false,
        participationState: "going",
      }),
      "send",
    );
    assert.equal(
      reminderDisposition({
        gatheringStatus: "published",
        gatheringStartsAt: startsAt,
        scheduleStartsAt: startsAt,
        now,
        isHost: false,
        participationState: "removed",
      }),
      "canceled",
    );
    assert.equal(
      reminderDisposition({
        gatheringStatus: "cancelled",
        gatheringStartsAt: startsAt,
        scheduleStartsAt: startsAt,
        now,
        isHost: true,
      }),
      "expired",
    );
    assert.equal(
      reminderDisposition({
        gatheringStatus: "published",
        gatheringStartsAt: new Date("2026-12-20T19:00:00.000Z"),
        scheduleStartsAt: startsAt,
        now,
        isHost: true,
      }),
      "expired",
    );
  });

  it("treats unregistered Expo tokens as invalid", () => {
    assert.equal(isInvalidExpoPushError("DeviceNotRegistered"), true);
    assert.equal(isInvalidExpoPushError("MessageRateExceeded"), false);
  });

  it("builds authorized deep links", () => {
    assert.equal(
      notificationDeepLink({
        kind: "comment",
        momentId: "m1",
        commentId: "c1",
      }),
      "hanchi://moments/m1?commentId=c1",
    );
    assert.equal(
      notificationDeepLink({
        kind: "gathering_invite",
        gatheringId: "g1",
      }),
      "hanchi://gatherings/g1",
    );
  });
});
