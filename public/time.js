/** Times are milliseconds, always cut to the second, which is the precision of Cattr. */
export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const DAY = 1440 * MINUTE; // When the clocks do not change. For a date, see startOfDay.

export const toSecond = (time) => Math.floor(time / SECOND) * SECOND;

/** The midnight that starts the day of `time`, or the one some days later, in the time zone of the device. */
export function startOfDay(time, daysLater = 0) {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + daysLater).getTime();
}

/** The midnight that starts the month of `time`, or the one some months later. */
export function startOfMonth(time, monthsLater = 0) {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth() + monthsLater, 1).getTime();
}

/** The moment when a day has so many minutes in its clocks. */
export function timeAt(day, minutes) {
  const date = new Date(day);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, minutes).getTime();
}

/** The day of `time` as 2027-01-31, in the time zone of the device. */
export function dayOf(time) {
  const date = new Date(time);
  const parts = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  return parts.map((part) => String(part).padStart(2, '0')).join('-');
}

/** The midnight that starts a day such as 2027-01-31, or nothing if it is not one. */
export function startOf(day) {
  const [year, month, date] = day.split('-').map(Number);
  return date ? new Date(year, month - 1, date).getTime() : undefined;
}

/** Splits a stretch at midnight: Cattr only adds to a day the records that fit entirely in it. The last day comes first. */
export function splitByDay(from, to) {
  const pieces = [];
  for (let start = from; start < to; start = startOfDay(start, 1)) {
    pieces.unshift({ from: start, to: Math.min(to, startOfDay(start, 1) - SECOND) });
  }
  return pieces.filter((piece) => piece.from < piece.to);
}

/**
 * What is left of a stretch without the taken ones, from the last piece to the first. As in Cattr, the first and the
 * last second are part of it.
 */
export function subtract({ from, to }, taken) {
  const free = [];
  let start = from;
  for (const record of [...taken].sort((a, b) => a.from - b.from)) {
    if (record.to < start || record.from > to) continue;
    free.push({ from: start, to: record.from - SECOND });
    start = record.to + SECOND;
  }
  free.push({ from: start, to });
  return free.filter((piece) => piece.from < piece.to).reverse();
}

/** What is free in a stretch, from the first piece to the last, without the ones that are not worth a minute. */
export const freeIn = (stretch, taken) =>
  subtract(stretch, taken)
    .filter(({ from, to }) => to - from >= MINUTE / 2)
    .reverse();

/** Minutes as 1 h 32 min. */
export function span(minutes) {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [hours && `${hours} h`, (rest || !hours) && `${rest} min`].filter(Boolean).join(' ');
}

/** Seconds as 01:32:28. */
export function clock(seconds) {
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60];
  return parts.map((part) => String(part).padStart(2, '0')).join(':');
}
