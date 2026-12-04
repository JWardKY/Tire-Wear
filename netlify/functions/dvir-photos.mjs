/* Every hour: copy DVIR photos from Motive before their links expire,
   and fill in the driver, odometer and pre/post-trip on each defect.

   A few at a time inside a time budget — a scheduled function gets 30
   seconds — newest defects first, so this morning's write-ups get their
   photo within the hour and the older ones are backfilled over a day.
   A run with nothing to do is one database read. */
import { env } from "./lib/sync.mjs";
import { runPhotos } from "./lib/dvirPhotos.mjs";

export default async () => {
  const result = await runPhotos(env(), { budgetMs: 20000 });
  console.log(JSON.stringify({ dvirPhotos: result }));
};

export const config = { schedule: "17 * * * *" };
