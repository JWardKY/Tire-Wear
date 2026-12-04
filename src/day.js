/* The shop's date, not the browser's and not UTC.

   tw_shift_days stamps a shift's work_date in America/New_York, and
   payroll days are Eastern days. Taking the UTC date instead handed a
   mechanic on an evening shift tomorrow's date: they punched in, the
   shift card looked for the shift under the wrong day, and it read
   back "Not clocked in" while their clock was running.

   Its own module rather than ui.jsx so the test scripts, which Node
   runs without a JSX loader, can hold the app to the same day. */
/* The shop's date of an instant — a created_at, a started_at. A plain
   date comes back as it is. A timestamp handed to code that expects
   YYYY-MM-DD printed as "12/04T15:22:01.126836+00:00/26" on a work
   order; and the UTC date of a 9 p.m. job is tomorrow. */
export const dayOf = (v) => {
  const s = String(v ?? "");
  if (!s || /^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (!Number.isFinite(d.getTime())) return s.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(d);
};

export const todayISO = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
