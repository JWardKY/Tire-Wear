/* A person as the app shows them: from the email they signed in with. */

/* "jacob_campbell@theallen.com" → "Jacob Campbell". The badge is a name
   badge, not a login, so the email is what there is to go on. */
export function displayName(who) {
  const local = String(who || "").split("@")[0];
  const parts = local.split(/[._\-\s]+/).filter(Boolean);
  if (!parts.length) return "";
  return parts.map((p) => p[0].toUpperCase() + p.slice(1).toLowerCase()).join(" ");
}

export function initials(name) {
  const parts = String(name || "").split(" ").filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}
