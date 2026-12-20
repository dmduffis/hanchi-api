import { processDueGatheringReminders } from "./gatheringReminders";
import { retryFailedPushDeliveries } from "./push";

const INTERVAL_MS = 60_000;

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

export async function runNotificationJobs(): Promise<{ reminders: number }> {
  if (running) return { reminders: 0 };
  running = true;
  try {
    const reminders = await processDueGatheringReminders();
    await retryFailedPushDeliveries();
    return { reminders };
  } finally {
    running = false;
  }
}

/** In-process worker so reminders still fire without a separate cron service. */
export function startNotificationJobs(): void {
  if (timer) return;
  void runNotificationJobs().catch((err) => {
    console.error("[notifications] reminder job failed:", err);
  });
  timer = setInterval(() => {
    void runNotificationJobs().catch((err) => {
      console.error("[notifications] reminder job failed:", err);
    });
  }, INTERVAL_MS);
  timer.unref?.();
}
