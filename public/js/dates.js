// Days are "2027-01-04" strings, always UTC to avoid DST problems
const DAY = 24 * 60 * 60 * 1000;

export const addDays = (day, days) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10);

export const mondayOf = (day) => addDays(day, -((new Date(day).getUTCDay() + 6) % 7));

// ISO week
export function weekNumber(monday) {
  const thursday = addDays(monday, 3);
  return Math.floor((Date.parse(thursday) - Date.parse(`${thursday.slice(0, 4)}-01-01`)) / DAY / 7) + 1;
}

export function today(now = new Date()) {
  const two = (number) => String(number).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}
