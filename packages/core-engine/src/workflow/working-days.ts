const DAY_MS = 86_400_000;

/** True for Monday to Friday, in UTC. */
function isWorkingDay(date: Date): boolean {
  const day = date.getUTCDay();
  return day !== 0 && day !== 6;
}

/**
 * Adds working days (Monday to Friday, UTC) to a time and keeps the time of the day (AC-304.4).
 * Saturday and Sunday are not counted, so Friday 10:00 plus 2 working days is Tuesday 10:00.
 */
export function addWorkingDays(from: Date, days: number): Date {
  let result = new Date(from.getTime());
  let left = Math.max(0, Math.floor(days));
  while (left > 0) {
    result = new Date(result.getTime() + DAY_MS);
    if (isWorkingDay(result)) left -= 1;
  }
  return result;
}
