export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build" &&
    process.env.VITEST !== "true" &&
    process.env.NODE_ENV !== "test"
  ) {
    const { startAutoBackupScheduler } = await import("@/server/db/scheduler");
    startAutoBackupScheduler();
  }
}
