// Calendar-date helpers. Dates are YYYY-MM-DD strings without a time zone;
// arithmetic uses UTC midnight so DST never shifts a day.
const pattern = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86400000;

export function isValidDate(value) {
  if (typeof value !== 'string' || !pattern.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}
export function calendarDay(date, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
export function addDays(value, days) {
  return new Date(Date.parse(`${value}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}
export function dayCount(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;
}
export function eachDay(from, to) {
  const days = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}
export function weekStart(value) {
  const weekday = new Date(`${value}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(value, -((weekday + 6) % 7)); // ISO weeks start on Monday
}
export function monthStart(value) { return `${value.slice(0, 7)}-01`; }
export function monthEnd(value) {
  const [year, month] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}
