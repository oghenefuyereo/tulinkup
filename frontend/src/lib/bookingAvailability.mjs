const torontoClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Toronto",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function toMinutes(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value));
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}

function timeString(minutes) {
  return String(Math.floor(minutes / 60)).padStart(2, "0") + ":" +
    String(minutes % 60).padStart(2, "0");
}

export function expandBookingAvailability(windows, now = new Date()) {
  const parts = Object.fromEntries(
    torontoClock.formatToParts(now).map(({ type, value }) => [type, value])
  );
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const currentMinute = Number(parts.hour) * 60 + Number(parts.minute);
  const choices = new Map();

  for (const window of windows) {
    const from = toMinutes(window.startTime);
    const until = toMinutes(window.endTime);
    if (!window.id || !/^\d{4}-\d{2}-\d{2}$/.test(window.date) ||
        window.date < today || !Number.isFinite(from) ||
        !Number.isFinite(until) || from >= until) continue;

    // Preserve an original non-half-hour start (e.g. 09:15) when still future.
    const starts = new Set([from]);
    for (let start = Math.ceil(from / 30) * 30; start + 30 <= until; start += 30) {
      starts.add(start);
    }

    for (const start of starts) {
      if (start + 30 > until ||
          (window.date === today && start <= currentMinute)) continue;
      const startTime = timeString(start);
      const key = `${window.date}T${startTime}`;
      const candidate = {
        ...window,
        availabilityId: window.id,
        id: `${window.id}:${key}`,
        startTime,
      };
      // For overlapping windows, keep the one supporting the longest session.
      const existing = choices.get(key);
      if (!existing || candidate.endTime > existing.endTime) {
        choices.set(key, candidate);
      }
    }
  }
  return [...choices.values()].sort((a, b) =>
    a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
}

export function availableForDuration(slot, duration) {
  return Boolean(slot) && [30, 60, 90].includes(Number(duration)) &&
    toMinutes(slot.startTime) + Number(duration) <= toMinutes(slot.endTime);
}
