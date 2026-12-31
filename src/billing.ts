// When each charge is due, and what is left to pay. Only math on days and cents: no database, no clock.
// Days are "YYYY-MM-DD", so comparing them as text also compares them in time.

export type Frequency = "once" | "fortnightly" | "monthly" | "every_2_months" | "every_3_months";

export type Schedule = {
  amount: number;
  frequency: Frequency;
  starts_on: string;
  ends_on: string | null;
  // The day of the month when it isn't the one in starts_on: a charge of the 31st that starts in February.
  day?: number | null;
};

export type Due = { on: string; amount: number };

const MONTHS: Record<Frequency, number> = { once: 0, fortnightly: 1, monthly: 1, every_2_months: 2, every_3_months: 3 };

const lastDay = (year: number, month: number) =>
  month === 2 ? (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;

const parts = (day: string): [number, number, number] => [Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8))];

// This runs thousands of times for a big garden, so the two digits are ready beforehand.
const TWO = Array.from({ length: 32 }, (_, number) => String(number).padStart(2, "0"));

// "months" counts from year 0. A day that the month doesn't have becomes its last day.
function dayIn(months: number, day: number) {
  const [year, month] = [Math.floor(months / 12), (months % 12) + 1];
  const real = Math.min(day, lastDay(year, month));
  return `${year}-${TWO[month]}-${TWO[real]}`;
}

const monthOf = (day: string) => {
  const [year, month] = parts(day);
  return year * 12 + month - 1;
};

export function addMonths(day: string, count: number) {
  return dayIn(monthOf(day) + count, parts(day)[2]);
}

export function addDays(day: string, count: number) {
  const [year, month, date] = parts(day);
  return new Date(Date.UTC(year, month - 1, date + count)).toISOString().slice(0, 10);
}

export function isDay(text: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [year, month, day] = parts(text);
  return year >= 1900 && month >= 1 && month <= 12 && day >= 1 && day <= lastDay(year, month);
}

export const monthRange = (month: string) => ({ from: `${month}-01`, to: dayIn(monthOf(`${month}-01`), 31) });

// The day of the month it goes by, to keep it when the charge changes. For a fortnight, the last day of any month is 31.
export function dayOf({ frequency, starts_on, day }: Schedule) {
  if (day) return day;
  const [year, month, date] = parts(starts_on);
  return frequency === "fortnightly" && date === lastDay(year, month) ? 31 : date;
}

// The days of the month when it is charged. A fortnight is two charges a month, 15 days apart:
// the 1st and the 16th, the 5th and the 20th. The 15th goes with the last day of the month, as payrolls do.
function daysOfMonth(schedule: Schedule) {
  const day = dayOf(schedule);
  if (schedule.frequency !== "fortnightly") return [day];
  if (day === 15 || day === 31) return [15, 31];
  const first = day > 15 ? day - 15 : day;
  return [first, first + 15];
}

// Every time it is due between two days, both included.
export function duesBetween(schedule: Schedule, from: string, to: string): Due[] {
  const { amount, frequency, starts_on, ends_on } = schedule;
  const start = starts_on > from ? starts_on : from;
  const end = ends_on && ends_on < to ? ends_on : to;
  if (start > end) return [];
  if (frequency === "once") return starts_on >= start && starts_on <= end ? [{ on: starts_on, amount }] : [];

  const step = MONTHS[frequency];
  const firstMonth = monthOf(starts_on);
  const days = daysOfMonth(schedule);
  const dues: Due[] = [];
  // Counts months from the start and not from the last charge, so the 31st comes back after February.
  for (let month = firstMonth + Math.floor((monthOf(start) - firstMonth) / step) * step; month <= monthOf(end); month += step) {
    for (const day of days) {
      const on = dayIn(month, day);
      if (on >= start && on <= end) dues.push({ on, amount });
    }
  }
  return dues;
}

const FAR = "9999-12-31";

export function nextDue(schedule: Schedule, from: string): Due | null {
  // Any line repeats within three months, so four are enough once it has started.
  const start = schedule.starts_on > from ? schedule.starts_on : from;
  return duesBetween(schedule, start, addMonths(start, 4))[0] ?? null;
}

// Null when it has no end.
export function lastDue(schedule: Schedule): string | null {
  if (schedule.frequency === "once") return duesBetween(schedule, schedule.starts_on, FAR)[0]?.on ?? "";
  if (!schedule.ends_on) return null;
  return duesBetween(schedule, addMonths(schedule.ends_on, -4), schedule.ends_on).at(-1)?.on ?? "";
}

// What it brings in a normal month.
export function perMonth({ amount, frequency }: Schedule) {
  if (frequency === "once") return 0;
  return frequency === "fortnightly" ? amount * 2 : amount / MONTHS[frequency];
}

export const total = (dues: Due[]) => dues.reduce((sum, due) => sum + due.amount, 0);

type Line = { schedule: Schedule; paid: number };

// What should have been paid before a day and wasn't, oldest first.
// Payments cover the oldest dues of their own line. An advance, or what a finished line got in excess,
// covers the oldest dues of the project.
export function unpaidBefore(lines: Line[], advance: number, day: string): Due[] {
  const yesterday = addDays(day, -1);
  const unpaid: Due[] = [];
  let extra = advance;
  for (const { schedule, paid } of lines) {
    let left = paid;
    for (const due of duesBetween(schedule, schedule.starts_on, yesterday)) {
      const covered = Math.min(left, due.amount);
      left -= covered;
      if (covered < due.amount) unpaid.push({ on: due.on, amount: due.amount - covered });
    }
    if (left > 0 && !nextDue(schedule, day)) extra += left;
  }
  return unpaid
    .sort((a, b) => a.on.localeCompare(b.on))
    .map((due) => {
      const covered = Math.min(extra, due.amount);
      extra -= covered;
      return { on: due.on, amount: due.amount - covered };
    })
    .filter((due) => due.amount > 0);
}
