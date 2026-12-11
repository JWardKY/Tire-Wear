/* A fake PostgREST for driving the built app in a real browser.
   ─────────────────────────────────────────────────────────────────
   Why this file exists, and the mistake it is here to stop:

   `npm run build` does not catch an undefined global, so the only way
   to know a screen works is to load it in a browser. Faking the
   database is how those tests stay fast and independent of the live
   data. But the first version of this fake answered every request with
   whatever rows the fixture held, ignoring the select list entirely —
   so `nowData.js` asking for `tw_hours.job_location`, a column that did
   not exist, came back 200 with rows. Every check passed. The screen
   then shipped and greeted Jason with

       column tw_hours.job_location does not exist

   A fake that is more permissive than the real thing does not just
   fail to catch a bug, it certifies it. So this one refuses a column
   the fixture does not define, the way PostgREST refuses one the
   database does not have. The fixture becomes the schema, and a typo or
   an invented column fails the test instead of passing it.

   Filters are honoured for the same reason: an ignored `eq` once made a
   test pass against the wrong card. */

import { readFileSync } from "node:fs";

const OK = { "content-type": "application/json" };

/* PostgREST's own query parameters, which are not column names. Missing
   one of these makes the fake reject a request the real thing accepts,
   which is its own kind of lie: `columns=` rides along on every bulk
   insert, and without it here a perfectly good multi-row insert came
   back as "column tw_pm_completions.columns does not exist". */
const RESERVED = new Set([
  "select", "order", "limit", "offset", "on_conflict", "columns",
  "or", "and", "not",
]);

/* The real schema, generated from the database. Checking against this
   rather than against the fixture rows is the difference between a test
   that catches an invented column and one that certifies it: a fixture
   only has the fields the test bothered to fill in, so judging by it
   would reject columns that genuinely exist. */
const SCHEMA = JSON.parse(readFileSync(
  new URL("./schema-columns.json", import.meta.url), "utf8")).tables;

const cmp = (op, got, val) => {
  const g = String(got);
  if (op === "eq") return g === val;
  if (op === "neq") return g !== val;
  if (op === "gt") return g > val;
  if (op === "gte") return g >= val;
  if (op === "lt") return g < val;
  if (op === "lte") return g <= val;
  if (op === "is") return val === "null" ? got == null : g === val;
  if (op === "like" || op === "ilike") {
    const rx = new RegExp("^" + val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/%/g, ".*") + "$", op === "ilike" ? "i" : "");
    return rx.test(g);
  }
  if (op === "in") {
    return val.replace(/^\(|\)$/g, "").split(",")
      .map((x) => x.replace(/^"|"$/g, "")).includes(g);
  }
  return true;   // an operator this fake does not model does not filter
};

/* The columns a table is allowed to have: the database's own, with an
   override for a table a test wants to model differently. A table
   missing from the schema file is not judged — that is the honest
   answer for one this environment has never seen. */
function columnsOf(declared, table) {
  if (declared?.[table]) return new Set(declared[table]);
  return SCHEMA[table] ? new Set(SCHEMA[table]) : new Set();
}

/* Install on a Playwright BrowserContext.

   rows     — { table: [row, ...] }, mutated in place by writes
   columns  — { table: ["col", ...] } to override the real schema for a
              table a test models differently
   onWrite  — called with every POST/PATCH/DELETE, for assertions
   rpc      — { fn_name: (body) => result }; an unlisted rpc returns {ok:true}
   after    — called with (table, method) once a write has been applied,
              for standing in for a database trigger

   Returns { writes } — every write seen, in order. */
export async function fakeRest(ctx, { rows, columns, rpc, after, onWrite } = {}) {
  const writes = [];

  await ctx.route("**/rest/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.split("/rest/v1/")[1] || "";
    const table = path.split("?")[0];
    const method = req.method();
    const body = req.postData() ? JSON.parse(req.postData()) : null;

    if (path.startsWith("rpc/")) {
      const fn = table.slice(4);
      writes.push({ method, rpc: fn, body });
      onWrite?.({ method, rpc: fn, body });
      const out = rpc?.[fn] ? rpc[fn](body) : { ok: true };
      return route.fulfill({ status: 200, headers: OK, body: JSON.stringify(out) });
    }

    const known = columnsOf(columns, table);
    const bad = (name) => route.fulfill({ status: 400, headers: OK,
      body: JSON.stringify({
        code: "42703",
        message: `column ${table}.${name} does not exist`,
        hint: "not in scripts/schema-columns.json — the database has no such column",
      }) });

    /* The check that was missing. Skipped for a table the schema file
       does not cover, since guessing would be worse than not asking. */
    if (known.size) {
      const sel = url.searchParams.get("select");
      if (sel && sel !== "*") {
        for (const raw of sel.split(",")) {
          const col = raw.trim().split(":").pop().split("(")[0].trim();
          if (col && col !== "*" && !known.has(col)) return bad(col);
        }
      }
      for (const k of url.searchParams.keys()) {
        if (RESERVED.has(k)) continue;
        const col = k.split(".")[0];
        if (!known.has(col)) return bad(col);
      }
      const order = url.searchParams.get("order");
      if (order) {
        for (const raw of order.split(",")) {
          const col = raw.trim().split(".")[0];
          if (col && !known.has(col)) return bad(col);
        }
      }
      for (const r of (Array.isArray(body) ? body : body ? [body] : [])) {
        for (const k of Object.keys(r)) if (!known.has(k)) return bad(k);
      }
    }

    const matches = (r) => {
      for (const [k, raw] of url.searchParams) {
        if (RESERVED.has(k)) continue;
        const [op, ...rest] = raw.split(".");
        if (!cmp(op, r[k.split(".")[0]], rest.join("."))) return false;
      }
      return true;
    };

    if (method === "POST" || method === "PATCH" || method === "DELETE") {
      writes.push({ method, table, body, filter: url.search });
      onWrite?.({ method, table, body, filter: url.search });
      rows[table] ||= [];
      const made = [];
      if (method === "POST") {
        for (const r of Array.isArray(body) ? body : [body]) {
          const row = { id: `fake-${rows[table].length + 1}`, ...r };
          rows[table].push(row);
          made.push(row);
        }
      } else if (method === "PATCH") {
        for (const r of rows[table]) if (matches(r)) Object.assign(r, body);
      } else {
        rows[table] = rows[table].filter((r) => !matches(r));
      }
      after?.(table, method);
      /* insert(...).select() asks for the rows back, as PostgREST does
         with Prefer: return=representation. */
      const wantsRows = /return=representation/.test(req.headers()["prefer"] || "");
      /* .single() asks for one object, not a list, as PostgREST answers
         Accept: application/vnd.pgrst.object+json. Without this a test
         would read data.id off an array and pass a bug through. */
      const one = /vnd\.pgrst\.object/.test(req.headers()["accept"] || "");
      return route.fulfill({ status: method === "DELETE" ? 204 : 201,
        headers: OK, body: method === "DELETE" ? ""
          : JSON.stringify(wantsRows ? (one ? made[0] ?? null : made) : []) });
    }

    let out = (rows[table] ?? []).filter(matches);
    const order = url.searchParams.get("order");
    if (order) {
      for (const raw of [...order.split(",")].reverse()) {
        const [col, dir] = raw.trim().split(".");
        const sign = dir === "desc" ? -1 : 1;
        out = [...out].sort((a, b) =>
          sign * String(a[col] ?? "").localeCompare(String(b[col] ?? "")));
      }
    }
    return route.fulfill({ status: 200,
      headers: { ...OK, "content-range": `0-${Math.max(out.length - 1, 0)}/*` },
      body: JSON.stringify(out) });
  });

  return { writes };
}

/* Where the pre-installed Chromium lives.

   Found rather than named. This was a hardcoded path ending
   chromium-1194/chrome-linux/chrome, and the day the container image
   moved to chromium-1243 — a different build number AND a renamed
   folder, chrome-linux64 — every browser test in the suite died at
   launch with "executable doesn't exist". Nothing about the app had
   changed.

   So it looks: newest build first, both folder spellings, and it
   still honours PLAYWRIGHT_BROWSERS_PATH if the environment sets one
   somewhere else. If nothing turns up the tests skip with a sentence
   saying so, which is the right outcome for a machine with no browser
   on it — a failure here is never about the code under test. */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

function findChrome() {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH || "/opt/pw-browsers";
  let dirs = [];
  try {
    dirs = readdirSync(root)
      .filter((d) => /^chromium-\d+$/.test(d))
      /* Highest build number first: a container part-way through an
         image bump can carry two, and the new one is the one
         playwright-core expects. */
      .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
  } catch { return ""; }
  for (const d of dirs) {
    for (const sub of ["chrome-linux64", "chrome-linux"]) {
      const exe = join(root, d, sub, "chrome");
      if (existsSync(exe)) return exe;
    }
  }
  return "";
}

export const CHROME = findChrome();
