// One way to show a moment everywhere: the viewer's local time.
type Moment = string | number | Date;

const pad = (value: number) => String(value).padStart(2, "0");

function parse(value?: Moment) {
  if (value === undefined || value === "") return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

const dayOf = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const clockOf = (date: Date) =>
  `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;

/** `YYYY-MM-DD` */
export function formatDay(value?: Moment) {
  const date = parse(value);
  return date ? dayOf(date) : "—";
}

/** `YYYY-MM-DD HH:mm:ss` */
export function formatDateTime(value?: Moment) {
  const date = parse(value);
  return date ? `${dayOf(date)} ${clockOf(date)}` : "—";
}

/** ISO 8601 with the local offset, for exported files. */
export function localIso(value: Moment) {
  const date = parse(value);
  if (!date) return String(value);
  const offset = -date.getTimezoneOffset();
  const size = Math.abs(offset);
  return `${dayOf(date)}T${clockOf(date)}${offset < 0 ? "-" : "+"}${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
}
