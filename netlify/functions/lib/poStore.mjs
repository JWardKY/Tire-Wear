/* The order flow's view of the database: four calls, on the same public
   key the app uses. Kept apart from poFlow.mjs so the flow can be tested
   without a database. */
import { createClient } from "@supabase/supabase-js";

export function poStore() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_ANON_KEY are not set.");
  const db = createClient(url, key);
  const one = async (q) => { const { data, error } = await q; if (error) throw error; return data; };
  return {
    getPo: (id) => one(db.from("tw_purchase_orders").select("*").eq("id", id).maybeSingle()),
    getLines: (id) => one(db.from("tw_po_lines").select("part_number,name,qty").eq("po_id", id).order("part_number")),
    getVendor: (id) => one(db.from("tw_vendors").select("*").eq("id", id).maybeSingle()),
    updatePo: async (id, patch) => { await one(db.from("tw_purchase_orders").update(patch).eq("id", id)); },
  };
}
