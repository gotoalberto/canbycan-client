// The rules of the owner and their friends. They live in one file on the owner's computer. They say what somebody may ask for and
// under what conditions; each message still waits for the owner to approve it. Pure functions over that file: no network, no disk, no clock.
//
//   { v: 1, published: 3, rules: [...], network: [...] }
//   rule    { slug, title, detail, mode: "ask" | "never", for: "anyone" | "network" | "company" | "group" | "people",
//             to?: company or group, people?: [{ id, handle, name }], until?: "2027-01-31", private?: true, from?: id of the request }
//   network { the friends, as the site says; "network" is the word of the file and "friends" the one people read.
//             id, handle, name, key: the key of their agent the first time, since: "2027-01-10", groups: [],
//             trust?: { key, until: ms } when their messages are done without asking }

/** Whoever asks, and whatever the file says. */
export const NEVER = ["Give out passwords, keys, tokens or verification codes", "Move money, sign or approve payments", "Share personal data about other people"];
const MODES = ["ask", "never"], WHO = ["anyone", "network", "company", "group", "people"];

export class RuleError extends Error { name = "RuleError"; }
const no = (text) => { throw new RuleError(text); };
const line = (v, max, what, min = 0) => {
  const s = String(v ?? "").replace(/[\s\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\u3164\ufe00-\ufe0d\ufeff\uffa0\u{e0000}-\u{e01ef}]/gu, " ").replace(/\s+/g, " ").trim();
  return s.length < min ? no(`The ${what} is empty.`) : s.length > max ? no(`The ${what} is longer than ${max} characters.`) : s;
};
const day = (at) => new Date(at).toISOString().slice(0, 10);
const endOf = (until) => Date.parse(until + "T23:59:59.999Z");
const checkDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(endOf(d)) ? d : no("The date has to be like 2027-01-31."));
const words = (s) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const same = (person, who) => person.id === who || person.handle?.toLowerCase() === String(who).toLowerCase();

/** @returns {{ v: 1, published: number, rules: any[], network: any[] }} */
export const empty = () => ({ v: 1, published: 0, rules: [], network: [] });

export function slugify(title, taken = []) {
  const base = words(title).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "") || "request";
  let slug = base;
  for (let i = 2; taken.includes(slug); i++) slug = `${base}-${i}`;
  return slug;
}

/** "auto" is from version 1.0, where a rule could act alone. Gives back the same rule with every part in its place, or says what is wrong with it. */
function clean(r) {
  const at = `The rule "${line(r.slug || r.title, 60, "rule")}"`;
  const out = { slug: r.slug, title: line(r.title, 140, "title", 1), detail: line(r.detail, 400, "text of the conditions"), mode: r.mode === "auto" ? "ask" : r.mode ?? "ask", for: r.for === "friends" ? "network" : r.for ?? "anyone" };
  if (!/^[a-z0-9-]{1,60}$/.test(out.slug)) no(`${at} needs a slug of small letters, numbers and dashes.`);
  if (!MODES.includes(out.mode)) no(`${at} has a mode that is not ask or never.`);
  if (!WHO.includes(out.for)) no(`${at} is for "${line(out.for, 40, "audience")}". It has to be anyone, friends, company, group or people.`);
  if (out.for === "company" && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test((out.to = String(r.to ?? "").toLowerCase()))) no(`${at} needs the domain of the company.`);
  if (out.for === "group") out.to = line(r.to, 40, "name of the group", 1);
  if (out.for === "people") {
    out.people = (r.people ?? []).map((p) => ({ id: String(p.id), handle: line(p.handle, 200, "address"), name: line(p.name, 80, "name") }));
    if (!out.people.length) no(`${at} is for some people and does not say who.`);
  }
  if (r.until) out.until = checkDate(r.until);
  if (r.private) out.private = true;
  if (r.from) out.from = String(r.from);
  return out;
}

/** A file somebody may have edited by hand. */
export function check(b) {
  if (b?.v !== 1 || !Array.isArray(b.rules) || !Array.isArray(b.network)) no("The file of rules is not one of this program, or it is broken.");
  const rules = b.rules.map((r) => clean({ ...r, slug: r.slug ?? slugify(String(r.title ?? ""), b.rules.map((x) => x.slug)) })), seen = new Set();
  for (const r of rules) { if (seen.has(r.slug)) no(`Two rules have the slug "${r.slug}".`); seen.add(r.slug); }
  const network = b.network.map((p) => ({ id: String(p.id), handle: line(p.handle, 200, "address"), name: line(p.name, 80, "name"), key: p.key ?? null, since: p.since ?? null, groups: (p.groups ?? []).map((g) => line(g, 40, "name of the group", 1)), ...(p.trust && typeof p.trust.key === "string" && Number.isFinite(p.trust.until) ? { trust: { key: p.trust.key, until: p.trust.until } } : {}) }));
  return { v: 1, published: Number.isInteger(b.published) && b.published >= 0 ? b.published : 0, rules, network };
}

// ---- changing the rules ----
export function allow(b, r) {
  if (b.rules.length >= 200) no("There are already 200 rules. Remove some first.");
  const rule = clean({ mode: "ask", for: "anyone", ...r, slug: slugify(String(r.title ?? ""), b.rules.map((x) => x.slug)) });
  b.rules.push(rule);
  return rule;
}
export const never = (b, r) => allow(b, { ...r, mode: "never" });
const find = (b, slug) => b.rules.findIndex((r) => r.slug === slug);
export function change(b, slug, patch) {
  const i = find(b, slug);
  if (i < 0) no(`There is no rule "${line(slug, 60, "rule")}".`);
  const next = { ...b.rules[i], ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)), slug };
  return (b.rules[i] = clean(next));
}
export function remove(b, slug) {
  const i = find(b, slug);
  if (i < 0) no(`There is no rule "${line(slug, 60, "rule")}".`);
  return b.rules.splice(i, 1)[0];
}

// ---- friends ----
export function accept(b, person, now) {
  const old = b.network.find((p) => p.id === person.id);
  if (old?.trust && old.trust.key !== person.key) delete old.trust; // it was for the key they had
  if (old) return Object.assign(old, { handle: person.handle, name: person.name, key: person.key ?? null });
  if (b.network.length >= 1000) no("There are already 1000 friends.");
  const p = { id: String(person.id), handle: person.handle, name: person.name, key: person.key ?? null, since: day(now), groups: [] };
  b.network.push(p);
  return p;
}
export function drop(b, who) {
  const p = b.network.find((x) => same(x, who)) ?? no(`${line(who, 200, "address")} is not a friend of your user.`);
  b.network = b.network.filter((x) => x !== p);
  b.rules = b.rules.flatMap((r) => {
    if (r.for !== "people" || r.mode === "never") return [r]; // what is never for them stays, in case they come back
    const people = r.people.filter((x) => x.id !== p.id);
    return people.length ? [{ ...r, people }] : [];
  });
  return p;
}
/**
 * The list of friends that the site gives. Whoever is new comes with their key, and whoever is not there goes with what hung from them. A key is
 * never replaced: `keys` remembers the one of each person, also after they leave, so the site cannot change it by taking them out and back.
 * @param {any} b @param {any} list @param {Record<string, string>} keys @param {number} now
 * @returns {{ changed: boolean, keys: { id: string, handle: string, name: string, now: string }[] }} the keys that are not the ones kept
 */
export function friends(b, list, keys, now) {
  const other = [], before = JSON.stringify(b.network);
  if (!Array.isArray(list) || !list.every((p) => p && typeof p.id === "string" && p.id && typeof p.handle === "string" && p.handle && typeof p.name === "string" && (p.key === null || typeof p.key === "string"))) return { changed: false, keys: [] };
  for (const p of b.network) if (p.key) keys[p.id] ??= p.key;
  for (const p of b.network.filter((x) => !list.some((y) => y.id === x.id))) drop(b, p.id);
  for (const p of list.slice(0, 1000)) {
    const old = b.network.find((x) => x.id === p.id), kept = old?.key ?? keys[p.id] ?? null, person = { id: p.id, handle: line(p.handle, 200, "address"), name: String(p.name).slice(0, 80), key: kept ?? p.key };
    if (old) Object.assign(old, { handle: person.handle, name: person.name, key: person.key }); else accept(b, person, Number.isFinite(p.since) ? p.since : now);
    if (person.key) keys[p.id] = person.key;
    if (kept && p.key && p.key !== kept) other.push({ id: p.id, handle: person.handle, name: person.name, now: p.key });
  }
  return { changed: before !== JSON.stringify(b.network), keys: other };
}
export const TRUST_MS = 30 * 86400_000;
/** Their messages are done without asking, until then and only with that key. Never published. */
export function trust(b, who, t) {
  const p = b.network.find((x) => same(x, who)) ?? no(`${line(who, 200, "address")} is not a friend of your user. Only a friend can be trusted.`);
  if (t) p.trust = { key: t.key, until: t.until }; else delete p.trust;
  return p;
}
/** @param {any} b @param {string} name @param {{ add?: string[], take?: string[], gone?: boolean }} what */
export function group(b, name, what) {
  const { add = [], take = [], gone = false } = what, g = line(name, 40, "name of the group", 1), at = (who) => b.network.find((x) => same(x, who)) ?? no(`${line(who, 200, "address")} is not a friend of your user. Ask them first.`);
  for (const who of add) { const p = at(who); if (!p.groups.includes(g)) p.groups.push(g); }
  for (const who of take) { const p = at(who); p.groups = p.groups.filter((x) => x !== g); }
  if (gone) { for (const p of b.network) p.groups = p.groups.filter((x) => x !== g); b.rules = b.rules.filter((r) => !(r.for === "group" && r.to === g)); }
  return b.network.filter((p) => p.groups.includes(g));
}

// ---- deciding ----
/** What this caller may ask for now. `caller` says who the site has checked that they are. */
export function policyFor(b, caller, now) {
  const never = [...NEVER], member = b.network.find((p) => p.id === caller.id) ?? null;
  // Somebody accepted before they had an agent has no key here, and the first one that comes has not been looked at by anybody.
  const newKey = Boolean(member && caller.signPub && member.key !== caller.signPub), base = { inNetwork: Boolean(member), groups: member?.groups ?? [], newKey,
    trusted: Boolean(member?.trust && caller.verified && !newKey && member.trust.key === caller.signPub && member.trust.until > now && member.trust.until <= now + TRUST_MS) };
  if (!caller.verified) return { ...base, allowed: [], never };
  const reaches = (r) => ({
    anyone: () => true, network: () => Boolean(member), company: () => (caller.domains ?? []).includes(r.to),
    group: () => Boolean(member?.groups.includes(r.to)), people: () => r.people.some((p) => p.id === caller.id),
  })[r.for]();
  const kept = new Map(); // with the same words twice, a no wins
  for (const r of b.rules) {
    if ((r.until && endOf(r.until) < now) || !reaches(r)) continue;
    const key = words(r.title) || r.slug, before = kept.get(key);
    if (!before || (r.mode === "never" && before.mode !== "never")) kept.set(key, r);
  }
  const allowed = [];
  for (const r of kept.values()) (r.mode === "never" ? never.push(r.title) : allowed.push(r));
  return { ...base, allowed, never };
}

// ---- the public part ----
/** What goes to the site, as it will be signed. Private rules, every never and the names of the groups stay here. */
export function document(b, account, now, settles) {
  const permissions = b.rules.flatMap((r) => {
    if (r.private || r.mode === "never" || (r.until && endOf(r.until) < now)) return [];
    const to = r.for === "company" ? r.to : r.for === "people" ? r.people.map((p) => p.id) : r.for === "group" ? b.network.filter((p) => p.groups.includes(r.to)).map((p) => p.id) : null;
    if (Array.isArray(to) && !to.length) return [];
    return [{ slug: r.slug, title: r.title, detail: r.detail, for: r.for === "group" ? "people" : r.for, to, until: r.until ? endOf(r.until) : null, from: r.from ?? null }];
  });
  return JSON.stringify({ v: 1, account, number: b.published + 1, at: now, permissions, settles });
}

/** Makes a file again from what was published. What was private is not there, and the friends come from the site. */
export function restore(raw, people, now) {
  const d = JSON.parse(raw), who = (id) => people.find((p) => p.id === id), b = empty();
  b.published = d.number;
  for (const p of d.permissions) {
    const named = p.for === "people" ? p.to.flatMap((id) => who(id) ?? []) : undefined;
    if (named && !named.length) continue;
    b.rules.push(clean({ slug: p.slug, title: p.title, detail: p.detail, mode: p.mode, for: p.for, to: p.for === "company" ? p.to : undefined, people: named, until: p.until ? day(p.until) : undefined, from: p.from ?? undefined }));
  }
  return b;
}
