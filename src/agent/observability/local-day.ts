// Daily usage, budgets and reports follow the calendar of the machine's time
// zone. Containers default to UTC; set TZ to use another.
const pad = (value: number) => String(value).padStart(2, "0");

/** `YYYY-MM-DD` of the local calendar day containing `at`. */
export function localDay(at: Date | number | string) {
  const date = new Date(at);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local midnight `offset` calendar days from the day containing `at`. */
export function startOfDay(at: Date | number, offset = 0) {
  const date = new Date(at);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + offset
  ).getTime();
}
