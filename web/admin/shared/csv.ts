function cell(value: string | number) {
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : "";
  // Quoting alone does not prevent spreadsheet programs from evaluating formulas.
  const text = /^[\s\uFEFF]*[=+@\-＝＋－＠]|^[\t\n\r]/u.test(value)
    ? "'" + value
    : value;
  return '"' + text.replaceAll('"', '""') + '"';
}
export function csv(rows: (string | number)[][]) {
  return (
    "\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n"
  );
}
