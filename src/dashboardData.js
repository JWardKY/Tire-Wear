/* ── The Shop dashboard's numbers ─────────────────────────────────
   Each card on the dashboard is a door into a page, so each count is
   worked out by the same rule that page uses to draw its list. A card
   that says 17 and opens on a list of 15 is worse than no card.

     Open defects      Defects → Open: not closed, not repaired
     Waiting on Motive Defects → Waiting on Motive: repaired here
     Work orders open  Work orders: open or in progress
     PM overdue        PM → Due: the 15K service's rows at level "over"
                       (and "soon" beside it)
     Grease overdue    PM → Due's second board: the grease, the same way
     Tires at pull     on a truck, last tread at or under its pull depth
     Parts to reorder  Inventory → Reorder: stock state low or out
     On the clock      Now: everybody on tw_on_clock

   The rules are in dashboardRules.js, tested on their own; this fetches. */

import { supabase } from "./supabase.js";
import { fetchAll } from "./data.js";
import { EVENT_LABEL } from "./logData.js";

import { shopCounts, activityRow, SHOP_EVENTS } from "./dashboardRules.js";

export { shopCounts, activityRow, SHOP_EVENTS };

export async function loadShop(who = "") {
  const [defects, orders, pmDue, pmPrograms, tires, wear, settings, parts, onClock] = await Promise.all([
    fetchAll("tw_defects", "id,state,safety,repaired_at", "id"),
    fetchAll("tw_work_orders", "id,state,hold_reason,completed_at", "id"),
    fetchAll("tw_pm_due", "vehicle_id,program_id,level", "vehicle_id"),
    fetchAll("tw_pm_programs", "id,name,active", "id"),
    fetchAll("tw_tires", "id,position,removed_date", "id"),
    fetchAll("tw_tire_wear", "tire_id,last_depth", "tire_id"),
    supabase.from("tw_settings").select("pull_steer_32nds,pull_other_32nds").limit(1)
      .then(({ data, error }) => { if (error) throw error; return data?.[0] || {}; }),
    fetchAll("tw_parts_reorder", "id,stock_state", "id"),
    supabase.from("tw_on_clock").select("id,mechanic_email,started_at")
      .then(({ data, error }) => { if (error) throw error; return data || []; }),
  ]);
  return shopCounts({ defects, orders, pmDue, pmPrograms, tires, wear, settings, parts, onClock, who });
}

export async function recentActivity(limit = 12) {
  const { data, error } = await supabase.from("tw_work_log")
    .select("id,occurred_at,event_type,summary,unit_number,actor_name")
    .in("event_type", SHOP_EVENTS)
    .order("occurred_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data || []).map((r) => activityRow(r, EVENT_LABEL));
}
