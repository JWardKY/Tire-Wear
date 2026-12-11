/* Adding a part by hand: what is refused, what is warned about, and what
   is saved. node scripts/test-newpart.mjs */
import { checkNewPart, isDuplicate, BLANK } from "../src/newPart.js";

let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const existing = [
  { num: "LF-3000", shop: "Clays Ferry Shop", name: "Oil filter" },
  { num: "FF-5", shop: "Nicholasville Shop", name: "Fuel filter" },
];
const F = (o) => ({ ...BLANK, num: "NEW-1", shop: "Clays Ferry Shop", ...o });

console.log("── what is needed ──");
let c = checkNewPart(F({ num: "  " }), existing);
ok("no part number, no save", !c.ok && c.errors.some((e) => /part number/i.test(e)));
c = checkNewPart(F({ shop: "" }), existing);
ok("no shop, no save", !c.ok && c.errors.some((e) => /shop/i.test(e)));
c = checkNewPart(F(), existing);
ok("a part number and a shop are enough", c.ok, c.errors.join("; "));

console.log("\n── already there ──");
c = checkNewPart(F({ num: "LF-3000" }), existing);
ok("the same number at the same shop is refused", !c.ok && /already in Clays Ferry Shop — Oil filter/.test(c.errors.join()));
c = checkNewPart(F({ num: " lf-3000 " }), existing);
ok("…whatever the case or spaces", !c.ok);
/* Imported parts keep whatever case the old system had. */
c = checkNewPart(F({ num: "AB-12", shop: "Clays Ferry Shop" }),
  [{ num: "ab-12", shop: "clays ferry shop", name: "Bracket" }]);
ok("…including one stored in lower case", !c.ok, c.errors.join("; "));
c = checkNewPart(F({ num: "LF-3000", shop: "Nicholasville Shop" }), existing);
ok("the same number at another shop is allowed", c.ok, c.errors.join("; "));
ok("…but it says where else it is stocked", /also stocked at Clays Ferry Shop/.test(c.warning), c.warning);
c = checkNewPart(F({ num: "NEW-9" }), existing);
ok("a brand-new number warns about nothing", c.warning === "");

console.log("\n── numbers ──");
c = checkNewPart(F({ onHand: "-2" }), existing);
ok("a negative count is refused", !c.ok);
c = checkNewPart(F({ cost: "abc" }), existing);
ok("a cost that is not a number is refused", !c.ok && /Unit cost has to be a number/.test(c.errors.join()));
c = checkNewPart(F({ min: "10", max: "4" }), existing);
ok("order up to below reorder at is refused", !c.ok);
c = checkNewPart(F({ cost: "$1,234.50", onHand: "6", min: "2", max: "12" }), existing);
ok("a cost typed with $ and commas is read", c.ok && c.fields.cost === 1234.5, JSON.stringify(c.fields));

console.log("\n── what is saved ──");
c = checkNewPart(F({ num: " lf-9 ", name: " Air filter ", uom: "", onHand: "" }), existing);
ok("the part number is upper-cased and trimmed", c.fields.num === "LF-9");
ok("the description is trimmed", c.fields.name === "Air filter");
ok("a blank unit is 'each'", c.fields.uom === "each");
ok("a blank count is zero on the shelf", c.fields.onHand === 0);
ok("blank reorder points stay blank, not zero", c.fields.min === null && c.fields.max === null);
ok("no vendor is null, not an empty id", c.fields.vendorId === null);

console.log("\n── two people at once ──");
ok("the database's duplicate is recognised", isDuplicate({ code: "23505" })
  && isDuplicate({ message: 'duplicate key value violates unique constraint "tw_parts_part_number_shop_key"' }));
ok("…and nothing else is", !isDuplicate({ code: "42501", message: "permission denied" }));

console.log(bad ? `\n${bad} check(s) FAILED` : "\nAll good");
process.exit(bad ? 1 : 0);
