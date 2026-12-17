const FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = FORMATTER_CACHE.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    FORMATTER_CACHE.set(timeZone, formatter);
  }
  return formatter;
}

function parseCloseMinutes(dayClosesAt: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(dayClosesAt.trim());
  if (!match) {
    throw new Error(`Invalid dayClosesAt format "${dayClosesAt}", expected HH:MM`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error(`Out-of-range dayClosesAt "${dayClosesAt}"`);
  }
  return hours * 60 + minutes;
}

/**
 * Computes the restaurant's operational YYYY-MM-DD business date for an epoch timestamp.
 * Times before `dayClosesAt` (e.g. 02:30 when dayClosesAt="04:00") belong to the previous calendar day.
 */
export function getBusinessDate(
  epochMs: number = Date.now(),
  dayClosesAt = "04:00",
  timeZone = "Asia/Karachi",
): string {
  if (!Number.isFinite(epochMs)) {
    throw new Error(`Invalid epochMs: ${epochMs}`);
  }

  const closeMinutes = parseCloseMinutes(dayClosesAt);
  const parts = getFormatter(timeZone).formatToParts(new Date(epochMs));

  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;

  for (const part of parts) {
    if (part.type === "year") year = Number(part.value);
    else if (part.type === "month") month = Number(part.value);
    else if (part.type === "day") day = Number(part.value);
    else if (part.type === "hour") hour = Number(part.value) % 24;
    else if (part.type === "minute") minute = Number(part.value);
  }

  const localMinutes = hour * 60 + minute;
  const shiftedDay = localMinutes < closeMinutes ? day - 1 : day;
  const resolved = new Date(Date.UTC(year, month - 1, shiftedDay));

  const y = resolved.getUTCFullYear();
  const m = String(resolved.getUTCMonth() + 1).padStart(2, "0");
  const d = String(resolved.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
