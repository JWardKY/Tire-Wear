import { supabase } from "./supabase.js";
import { capFor } from "./retread.js";

/* Every read pages explicitly. PostgREST caps a single response at 1000
   rows, and tread readings pass that inside a couple of seasons — a
   silent truncation there would quietly wrong every wear rate on screen. */
const PAGE = 1000;
const ZERO_UUID = "00000000-0000-0000-0000-000000000000";

export async function fetchAll(table, columns, orderBy) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabase.from(table).select(columns).range(from, from + PAGE - 1);
    if (orderBy) q = q.order(orderBy);
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) break;
  }
  return rows;
}

/* ── Row shapes ↔ the shapes the components already speak ─────── */

const toVehicle = (r) => ({
  id: r.id,
  num: r.number,
  make: r.make || "",
  model: r.model || "",
  year: r.model_year || "",
  div: r.division,
  cfg: r.axle_config,
  motiveId: r.motive_vehicle_id,
});

const toTire = (r, vehNumById) => ({
  id: r.id,
  vehId: r.vehicle_id,
  veh: vehNumById[r.vehicle_id],
  pos: r.position,
  brand: r.brand || "",
  model: r.model || "",
  size: r.size || "",
  type: r.tire_type,
  caps: r.retread_count == null ? null : Number(r.retread_count),
  wheel: r.wheel_material || "",
  casing: r.casing_id || "",
  modelId: r.model_id || null,
  newDepth: r.mounted_depth == null ? null : Number(r.mounted_depth),
  onDate: r.mounted_date,
  onOdo: r.mounted_odometer,
  cost: r.cost == null ? null : Number(r.cost),
  offDate: r.removed_date,
  offOdo: r.removed_odometer,
  offReason: r.removed_reason,
  notes: r.notes || "",
});

/* A tire somebody can buy, with its new depth and its price. */
const toModel = (r) => ({
  id: r.id,
  brand: r.brand || "",
  model: r.model || "",
  size: r.size || "",
  type: r.tire_type,
  newDepth: r.new_depth_32nds == null ? null : Number(r.new_depth_32nds),
  cost: r.cost == null ? null : Number(r.cost),
  active: !!r.active,
  notes: r.notes || "",
});

const toReading = (r) => ({
  id: r.id,
  tire: r.tire_id,
  date: r.reading_date,
  odo: r.odometer,
  d: Number(r.depth_32nds),
  by: r.recorded_by || "",
});

const toOdo = (r, vehNumById) => ({
  id: r.id,
  vehId: r.vehicle_id,
  veh: vehNumById[r.vehicle_id],
  date: r.reading_date,
  odo: r.odometer,
  source: r.source,
});

const toSettings = (r) => ({
  pullSteer: Number(r.pull_steer_32nds),
  pullOther: Number(r.pull_other_32nds),
  newDepth: Number(r.default_new_depth),
  dualMatch: Number(r.dual_match_32nds),
  alertEmails: r.alert_emails || [],
});

/* The wear math lives in the tw_tire_wear view so the app and anything
   built off the database later cannot drift apart on the number that
   matters. The app only applies the pull threshold on top. */
const toWear = (r) => ({
  points: r.point_count,
  firstOdo: r.first_odometer,
  firstDepth: r.first_depth == null ? null : Number(r.first_depth),
  depth: r.last_depth == null ? null : Number(r.last_depth),
  miles: r.miles_run,
  worn: r.worn_32nds == null ? null : Number(r.worn_32nds),
  miPer32: r.miles_per_32nd == null ? null : Number(r.miles_per_32nd),
  miPerMil: r.miles_per_mil == null ? null : Number(r.miles_per_mil),
});

/* ── Load ─────────────────────────────────────────────────────── */

export async function loadAll() {
  const [vehRows, tireRows, readingRows, odoRows, wearRows, brandRows, modelRows, setRows] =
    await Promise.all([
      fetchAll("tw_vehicles", "*", "number"),
      fetchAll("tw_tires", "*"),
      fetchAll("tw_tread_readings", "*"),
      fetchAll("tw_odometer_log", "*"),
      fetchAll("tw_tire_wear", "*"),
      fetchAll("tw_tire_brands", "*", "sort_order"),
      fetchAll("tw_tire_models", "*", "brand"),
      fetchAll("tw_settings", "*"),
    ]);

  const vehicles = vehRows.filter((r) => r.active).map(toVehicle);
  const vehNumById = Object.fromEntries(vehRows.map((r) => [r.id, r.number]));

  const wear = {};
  wearRows.forEach((r) => { wear[r.tire_id] = toWear(r); });

  return {
    vehicles,
    tires: tireRows.map((r) => toTire(r, vehNumById)),
    readings: readingRows.map(toReading),
    odos: odoRows.map((r) => toOdo(r, vehNumById)),
    wear,
    brands: brandRows.filter((b) => b.active).map((b) => b.name),
    models: modelRows.map(toModel),
    settings: setRows.length
      ? toSettings(setRows[0])
      : { pullSteer: 6, pullOther: 4, newDepth: 28, dualMatch: 4, alertEmails: [] },
  };
}

/* ── Writes ───────────────────────────────────────────────────── */

function check({ error }) {
  if (error) throw error;
}

export async function setVehicleConfig(vehicleId, cfg) {
  check(
    await supabase
      .from("tw_vehicles")
      .update({ axle_config: cfg, updated_at: new Date().toISOString() })
      .eq("id", vehicleId)
  );
}

const tireRow = (vehicleId, t, who) => ({
  vehicle_id: vehicleId,
  position: t.pos,
  brand: t.brand || null,
  model: t.model || null,
  size: t.size || null,
  tire_type: t.type,
  /* Never on a virgin tire: the database refuses the pairing, and a
     count left behind after somebody switched the type back would be
     a lie the form told. */
  retread_count: capFor(t.type, t.caps),
  wheel_material: t.wheel || null,
  casing_id: t.casing || null,
  mounted_date: t.onDate,
  mounted_odometer: t.onOdo,
  mounted_depth: t.newDepth,
  cost: t.cost,
  /* Which catalog row it came off, so a spelling corrected later
     reaches the tires that used it. The brand, model, size, depth and
     cost are still written down here: they are what was fitted and
     what was paid, and a price list changing later must not rewrite
     them. */
  model_id: t.modelId || null,
  notes: t.notes || null,
  created_by: who,
});

/* Correcting a tire that is already on a truck.
   ─────────────────────────────────────────────────────────────────
   Everything about a tire was fixed at the moment it was mounted, and a
   typo in the brand, the size or the mount odometer was permanent —
   there is no delete, so "Michelin vdn2" stayed "Michelin vdn2" and a
   mis-keyed position stayed on the wrong wheel for the life of the
   casing.

   The mount figures are not cosmetic. mounted_odometer and
   mounted_depth are the first point tw_tire_wear measures from, so
   changing them changes the wear rate, the estimated miles left and the
   cost per mile. The screen says so; this just writes it.

   vehicle_id is deliberately NOT editable. Moving a tire to a different
   truck is a pull and a mount, with the miles landing on the right
   truck either side — not one row quietly changing hands. */
/* The fields worth naming in the log when they move, and what to call
   them. Not every column: nobody needs a line saying a casing number
   was filled in, and a log people skim past is the same as none. */
const WORTH_SAYING = [
  ["pos", "position"], ["brand", "brand"], ["model", "model"],
  ["size", "size"], ["type", "type"], ["caps", "times capped"],
  ["onOdo", "mount odometer"],
  ["newDepth", "mount tread"], ["onDate", "mount date"], ["cost", "cost"],
];

const changedBits = (before, after) => WORTH_SAYING
  .filter(([k]) => String(before?.[k] ?? "") !== String(after?.[k] ?? ""))
  .map(([k, label]) =>
    `${label} ${before?.[k] ?? "—"} → ${after?.[k] ?? "—"}`);

export async function updateTire(tireId, t, before, who) {
  check(
    await supabase.from("tw_tires").update({
      position: t.pos,
      brand: t.brand || null,
      model: t.model || null,
      size: t.size || null,
      tire_type: t.type,
      retread_count: capFor(t.type, t.caps),
      wheel_material: t.wheel || null,
      casing_id: t.casing || null,
      mounted_date: t.onDate,
      mounted_odometer: t.onOdo,
      mounted_depth: t.newDepth,
      cost: t.cost,
    }).eq("id", tireId)
  );

  /* Written after the update, never before: a log line for a change
     that did not happen is worse than a change nobody logged.

     Only the correction is recorded. A tire going on or coming off is
     derivable from tw_tires and shows in tw_work_history on its own;
     what it USED to say is not derivable from anything, and the mount
     odometer is what the wear rate and cost per mile are measured
     from. */
  const bits = changedBits(before, t);
  if (!bits.length || !who) return;

  const { log } = await import("./logData.js");
  await log({
    type: "tire_edited",
    actor: who,
    vehId: before?.vehId || null,
    unit: before?.veh || null,
    summary: `${before?.veh || "A truck"} ${before?.pos || ""} — ${bits.join(", ")}`.trim(),
    detail: { tire: tireId, truck: before?.veh || null, was: before?.pos || null,
              changed: bits },
  });
}

export async function mountTire(vehicleId, t, who) {
  check(await supabase.from("tw_tires").insert(tireRow(vehicleId, t, who)));
}

/* Setting up a truck means mounting the same tire at eight or ten
   positions, so the copy step sends them together. One insert rather
   than a loop: if a position was taken while the dialog was open the
   unique index refuses the whole batch, and nobody is left guessing
   which half of a truck went in. */
export async function mountTires(vehicleId, list, who) {
  if (!list.length) return;
  check(
    await supabase.from("tw_tires").insert(list.map((t) => tireRow(vehicleId, t, who)))
  );
}

/* The note lives on the tire, so it is overwritten rather than appended
   to — a dated observation belongs on a reading instead. */
export async function setTireNotes(tireId, notes) {
  check(
    await supabase
      .from("tw_tires")
      .update({ notes: notes.trim() || null })
      .eq("id", tireId)
  );
}

export async function pullTire(tireId, off) {
  check(
    await supabase
      .from("tw_tires")
      .update({
        removed_date: off.offDate,
        removed_odometer: off.offOdo,
        removed_reason: off.offReason,
      })
      .eq("id", tireId)
  );
}

/* ── Moving a tire to another wheel ───────────────────────────────
   A rotation, not a correction: the tire really was on the old wheel
   and the readings taken there really were taken there. It keeps its
   id, its mount figures and every reading, so the wear rate carries on
   from where it was.

   The swap goes through tw_move_tire rather than two updates from here
   because tw_one_active_tire_per_position is a partial unique index —
   checked row by row and not deferrable — so two tires cannot simply
   trade places. The function parks one of them inside a transaction.
   See the migration for why.

   Logged, because once position is overwritten nothing else knows
   where the tire used to be. A rotation is not derivable from anything
   the way a mount or a pull is. */
export async function moveTire(tireId, toPos, ctx, who) {
  const { when, odo, veh, vehId, from, other, mode, reason } = ctx;
  const { SWAP } = await import("./moveTire.js");
  /* A wheel that is already taken goes one of two ways: the two tires
     trade places, or the one there comes off the truck for good. The
     second is what a shop does most of the time — the tire being
     replaced is worn out, and swapping it back would put it straight
     back on. */
  const pullOther = !!other && mode !== SWAP;
  const { data, error } = await supabase.rpc("tw_move_tire", {
    p_tire: tireId,
    p_to: toPos,
    p_pull_other: pullOther,
    p_off_date: pullOther ? when : null,
    p_off_odometer: pullOther ? odo : null,
    p_off_reason: pullOther ? reason || null : null,
  });
  if (error) throw error;

  if (!who) return data;

  const { sayLog } = await import("./moveTire.js");
  const { log } = await import("./logData.js");
  await log({
    type: "tire_moved",
    actor: who,
    vehId: vehId || null,
    unit: veh || null,
    summary: sayLog({ veh, from, to: toPos, other, when, odo, mode, reason }),
    detail: {
      tire: tireId, truck: veh || null, from, to: toPos,
      swappedWith: pullOther ? null : other?.id || null,
      pulled: pullOther ? other?.id || null : null,
      pulledReason: pullOther ? reason || null : null,
      odometer: odo || null, on: when || null,
    },
  });
  return data;
}

/* One walk-around: a depth per tire plus the odometer it was taken at.
   Upsert rather than insert so re-entering a corrected depth at the same
   odometer fixes the reading instead of failing on the unique index. */
export async function saveInspection(vehicleId, date, odo, entries, who) {
  if (entries.length) {
    check(
      await supabase.from("tw_tread_readings").upsert(
        entries.map((e) => ({
          tire_id: e.tireId,
          reading_date: date,
          odometer: odo,
          depth_32nds: e.depth,
          recorded_by: who,
        })),
        { onConflict: "tire_id,odometer" }
      )
    );
  }
  check(
    await supabase.from("tw_odometer_log").upsert(
      {
        vehicle_id: vehicleId,
        reading_date: date,
        odometer: odo,
        source: "inspection",
        recorded_by: who,
      },
      { onConflict: "vehicle_id,reading_date,odometer", ignoreDuplicates: true }
    )
  );
  nudgeTireAlerts();
}

/* Tell the server a walk-around landed, so a tire that has just reached
   pull depth is emailed while the truck is still in the yard.

   Deliberately not awaited and deliberately silent. The readings are
   already saved by the time this runs; if the alert cannot be sent — no
   addresses set, mail not configured yet, the function down — that is
   not the walk-around's problem and the mechanic should never see it.
   The Monday digest catches anything this misses. */
function nudgeTireAlerts() {
  try {
    fetch("/.netlify/functions/tire-alert", { method: "POST" }).catch(() => {});
  } catch { /* no fetch, or running under a test harness */ }
}

export async function deleteReading(id) {
  check(await supabase.from("tw_tread_readings").delete().eq("id", id));
}

export async function logOdometer(vehicleId, date, odo, who) {
  check(
    await supabase.from("tw_odometer_log").upsert(
      {
        vehicle_id: vehicleId,
        reading_date: date,
        odometer: odo,
        source: "manual",
        recorded_by: who,
      },
      { onConflict: "vehicle_id,reading_date,odometer", ignoreDuplicates: true }
    )
  );
}

export async function updateSettings(patch) {
  const cols = {};
  if (patch.pullSteer != null) cols.pull_steer_32nds = patch.pullSteer;
  if (patch.pullOther != null) cols.pull_other_32nds = patch.pullOther;
  if (patch.newDepth != null) cols.default_new_depth = patch.newDepth;
  if (patch.dualMatch != null) cols.dual_match_32nds = patch.dualMatch;
  if (patch.alertEmails != null) cols.alert_emails = patch.alertEmails;
  cols.updated_at = new Date().toISOString();
  check(await supabase.from("tw_settings").update(cols).eq("id", true));
}

/* Deletes every tire (readings cascade) and the whole mileage log.
   Axle configs stay: those are corrections people made truck by truck
   and are not tire data. */
export async function eraseAll() {
  check(await supabase.from("tw_tread_readings").delete().neq("id", ZERO_UUID));
  check(await supabase.from("tw_tires").delete().neq("id", ZERO_UUID));
  check(await supabase.from("tw_odometer_log").delete().neq("id", ZERO_UUID));
}



/* ── The catalog ──────────────────────────────────────────────────
   Kept here rather than in setupData because it is tire data and the
   Tires screen is the only thing that reads it. */

const modelRow = (m) => ({
  brand: m.brand.trim(),
  model: (m.model || "").trim(),
  size: (m.size || "").trim(),
  tire_type: m.type,
  new_depth_32nds: m.newDepth === "" || m.newDepth == null ? null : Number(m.newDepth),
  cost: m.cost === "" || m.cost == null ? null : Number(m.cost),
  notes: (m.notes || "").trim() || null,
});

/* The unique index is on the squashed text, so a second "HDC 3"
   beside "hdc3" is refused by the database as well as by the form.
   That error is worth saying as itself — it names the thing somebody
   has just done — rather than being swallowed. */
export async function addModel(m) {
  const { error } = await supabase.from("tw_tire_models").insert(modelRow(m));
  if (error) {
    if (error.code === "23505") throw new Error("That tire is already in the catalog.");
    throw error;
  }
}

export async function updateModel(id, m) {
  const { error } = await supabase.from("tw_tire_models")
    .update({ ...modelRow(m), updated_at: new Date().toISOString() }).eq("id", id);
  if (error) {
    if (error.code === "23505") throw new Error("That tire is already in the catalog.");
    throw error;
  }
}

/* Retired rather than deleted. A tire nobody buys any more is still
   the tire 138 casings on the fleet came off, and model_id points at
   this row. */
export async function retireModel(id, active) {
  check(await supabase.from("tw_tire_models")
    .update({ active, updated_at: new Date().toISOString() }).eq("id", id));
}

/* Putting a catalog price onto the tires that row is already fitted
   to. The caller has worked out which ids those are and has had it
   confirmed — see src/priceFlow.js for the rules, and note that only
   tires still on a truck ever reach this.

   Written in chunks because this is the one write in the app that
   can carry a hundred and forty ids, and a URL with all of them in
   an in() list is long enough to be refused by something between
   here and Postgres. */
export async function setTirePrices(ids, cost, modelId = null) {
  const list = (ids || []).filter(Boolean);
  if (!list.length) return 0;
  const patch = { cost: Number(cost) };
  if (modelId) patch.model_id = modelId;   /* file them under the row while we are here */
  for (let i = 0; i < list.length; i += 50) {
    check(await supabase.from("tw_tires").update(patch)
      .in("id", list.slice(i, i + 50)));
  }
  return list.length;
}
