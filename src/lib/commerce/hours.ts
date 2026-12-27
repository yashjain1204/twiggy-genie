// Opening hours are informational: per the dataset README, only `is_open`
// decides whether a restaurant can take orders.

/** Minutes since midnight in India time. */
export function istMinutes(now: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get("hour") * 60 + get("minute");
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

/** True if `now` falls inside "HH:MM-HH:MM" (IST). Handles ranges that cross midnight, e.g. "18:00-02:00". */
export function withinOpenHours(openHours: string, now: Date = new Date()): boolean {
  const [start, end] = openHours.split("-").map(toMinutes);
  const t = istMinutes(now);
  return start <= end ? t >= start && t < end : t >= start || t < end;
}
