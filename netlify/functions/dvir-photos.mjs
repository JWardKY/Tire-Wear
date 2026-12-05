/* Every hour: copy DVIR photos from Motive before their links expire,
   and fill in the driver, odometer and pre/post-trip on each defect.

   A few at a time inside a 6-second budget, twice an hour. Netlify's
   scheduler stops waiting after about ten seconds and starts the run
   again (the first live run, at 20 seconds, ran three times over), so a
   run has to finish well inside that. Newest defects first, so this
   morning's write-ups get their photo within the half hour and the older
   ones are backfilled over a day.
   A run with nothing to do is one database read. */
import { env } from "./lib/sync.mjs";
import { runPhotos } from "./lib/dvirPhotos.mjs";

export default async () => {
  const result = await runPhotos(env(), { budgetMs: 6000 });
  console.log(JSON.stringify({ dvirPhotos: result }));
};

export const config = { schedule: "17,47 * * * *" };
