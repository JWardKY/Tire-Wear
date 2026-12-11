/* ── A PM done on the timecard, noticed ───────────────────────────
   Going through the timecards turned up 49 PMs that were done and never
   reached the PM board: "Grease" on code 873 forty times over, "Serviced
   truck", "Annual inspection". The card could already record a PM, but
   only if the mechanic ticked PM SERVICE and then picked which one, and
   on a day of greasing eight trucks nobody does that eight times.

   So the card reads what was done and ticks it for them. The mechanic
   sees the ticks and can take any off; once they have touched the ticks
   themselves the card stops second-guessing them.

   Matched on what the shop actually writes, and on the services' names
   rather than their ids, so renaming one in Programs keeps it working
   and a test does not need the production ids. No database, no React. */

const GREASE = /\bgreas(e|ed|ing)\b|\blube[ds]?\b/i;
/* Greasing a part is not greasing the truck: "replaced the kingpin
   grease cap", "checked rear end grease", "fill lower and upper grease"
   on a differential. */
const NOT_GREASE = /grease (cap|seal|fitting)s?\b|rear end grease|(fill|filled|check|checked)( the)?( lower| upper| and)* grease/i;

const SERVICE = /\b15\s?k\b|\bservic(e|ed)\s+(the\s+)?truck\b|^\s*(cb\s+)?servic(e|ed)\b|\boil change\b|\bchang(e|ed)\s+(the\s+)?oil\b/i;
/* Fetching filters for somebody else's service is not the service. */
const NOT_SERVICE = /filters? for (the )?service|restock|assisted with service/i;

const ANNUAL = /\bannual\b|\bdot inspection\b/i;

export const ANNUAL_TYPE = "DOT / annual";
export const PM_TYPE = "PM service";

/* Which of the shop's services a program is, by its name. */
export function kindOf(name = "") {
  if (/greas|lube/i.test(name)) return "grease";
  if (/\b15\s?k\b|oil/i.test(name)) return "service";
  if (/annual|\bdot\b/i.test(name)) return "annual";
  return "";
}

/* The one service the PM Due page is about: the 15K service, or the
   first live service if none is called that. The Shop dashboard's PM
   card counts this same program, so its number matches the page it
   opens. */
export function boardProgram(programs = []) {
  const live = programs.filter((p) => p.active !== false && kindOf(p.name) === "service");
  return live.find((p) => /15\s?k/i.test(p.name)) || live[0] || null;
}

/* The grease, the second service on PM → Due: the first live program
   whose name says grease or lube. The dashboard's grease card counts
   this same program. */
export function greaseProgram(programs = []) {
  return programs.find((p) => p.active !== false && kindOf(p.name) === "grease") || null;
}

/* What the card says was done, as kinds. */
export function kindsIn({ workTypes = [], text = "" } = {}) {
  const t = String(text || "");
  const out = new Set();
  if (GREASE.test(t) && !NOT_GREASE.test(t)) out.add("grease");
  if (SERVICE.test(t) && !NOT_SERVICE.test(t)) out.add("service");
  if ((workTypes || []).includes(ANNUAL_TYPE) || ANNUAL.test(t)) out.add("annual");
  return out;
}

/* The program ids the card implies, from the active programs only. */
export function suggestServices(card, programs = []) {
  const kinds = kindsIn({ workTypes: card.workTypes, text: card.workPerformed });
  if (!kinds.size) return [];
  return programs
    .filter((p) => p.active !== false && kinds.has(kindOf(p.name)))
    .map((p) => p.id);
}

const same = (a = [], b = []) =>
  a.length === b.length && a.every((x) => b.includes(x));

/* The change to make to a card, or null for none. Pure, so the card can
   call it on every edit without looping: it returns null once the card
   already says what it implies.

   pmTouched — the mechanic has ticked or unticked a service, or the PM
   SERVICE type, themselves. From then on the card is theirs.
   pmAuto — PM SERVICE was ticked by this, not by them, so it can be
   taken off again if the words that implied it are deleted. */
export function autoPm(card, programs) {
  if (!card || !card.vehId || card.pmTouched) return null;
  const want = suggestServices(card, programs);
  const types = card.workTypes || [];
  const hasPm = types.includes(PM_TYPE);

  if (want.length) {
    if (same(want, card.pmPrograms || []) && hasPm) return null;
    return {
      pmPrograms: want,
      workTypes: hasPm ? types : [...types, PM_TYPE],
      pmAuto: hasPm ? !!card.pmAuto : true,
    };
  }
  /* Nothing implied any more. Only undo what this put there. */
  if (card.pmAuto && (hasPm || (card.pmPrograms || []).length)) {
    return { pmPrograms: [], workTypes: types.filter((t) => t !== PM_TYPE), pmAuto: false };
  }
  return null;
}
