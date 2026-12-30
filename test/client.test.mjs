// node --test. Checks the vectors of PROTOCOL.md and the rules that decide what a caller may ask for.
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fingerprint, newIdentity, open, seal, signText } from "../crypto.mjs";
import * as rules from "../rules.mjs";

const v = JSON.parse(readFileSync(new URL("./vectors.json", import.meta.url), "utf8")), { owner, caller } = v.keys;
const signed = (pub, text, sig) => verify(null, Buffer.from(text), createPublicKey({ key: Buffer.from(pub, "base64url"), type: "spki", format: "der" }), Buffer.from(sig, "base64url"));
const NOW = Date.parse("2027-01-10T10:00:00Z"), bob = { id: "b", handle: "@bob", name: "Bob", key: "K" }, call = (o = {}) => ({ id: "b", verified: true, domains: [], signPub: "K", ...o });

test("a sealed message opens only for its owner, from its sender, in its context", () => {
  assert.deepEqual(open(v.message.sealed, owner, caller.signPub, v.message.context), v.message.value);
  assert.deepEqual(open(v.answer.sealed, caller, owner.signPub, v.answer.context), v.answer.value);
  assert.throws(() => open(v.message.sealed, caller, caller.signPub, v.message.context));
  assert.throws(() => open(v.message.sealed, owner, owner.signPub, v.message.context), /signature/);
  assert.throws(() => open(v.message.sealed, owner, caller.signPub, v.answer.context), /signature/);
});
test("two seals of the same thing are never the same", () => { const a = newIdentity(); assert.notEqual(seal({}, a.sealPub, a, "x"), seal({}, a.sealPub, a, "x")); });
test("the fingerprint", () => assert.equal(fingerprint(v.fingerprint.key), v.fingerprint.text));
test("the published document is the public part, signed", () => {
  const text = rules.document(rules.check(v.publication.rules), "account-1", NOW, []);
  assert.equal(text, v.publication.text);
  assert.ok(signed(owner.signPub, "publish|" + text, v.publication.signature));
  assert.ok(!signed(owner.signPub, "publish|" + text.replace("meeting", "transfer"), v.publication.signature));
  assert.equal(signText("publish|" + text, owner), v.publication.signature); // Ed25519 always gives the same one
  assert.doesNotMatch(text, /Team|lunch|Bob/);
});
test("nobody can ask for anything until the owner says so, and three things never", () => {
  assert.deepEqual(rules.policyFor(rules.empty(), call(), NOW).allowed, []);
  assert.deepEqual(rules.policyFor(rules.empty(), call(), NOW).never, rules.NEVER);
});
test("each rule reaches who it is for", () => {
  const b = rules.empty(); rules.accept(b, bob, NOW); rules.group(b, "Team", { add: ["@bob"] });
  rules.allow(b, { title: "Net", for: "network" }); rules.allow(b, { title: "Team", for: "group", to: "Team" }); rules.allow(b, { title: "Co", for: "company", to: "acme.com" });
  const of = (c) => rules.policyFor(b, c, NOW).allowed.map((r) => `${r.title} ${r.mode}`);
  assert.deepEqual(of(call()), ["Net ask", "Team ask"]);
  assert.deepEqual(of(call({ id: "other", domains: ["acme.com"] })), ["Co ask"]);
  assert.deepEqual(of(call({ verified: false })), []);
  assert.deepEqual(of(call({ signPub: "another" })), ["Net ask", "Team ask"]); // a key that is not the one accepted
});

// ---- the program itself, against a directory made up here ----
async function world(handle) {
  const seen = [], server = createServer((q, r) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { const body = b ? JSON.parse(b) : null, key = q.method + " " + q.url.replace("/api/v1", ""); seen.push([key, body]); const a = handle(key, body) ?? { error: "not_found" }; r.statusCode = a.error ? 409 : 200; r.setHeader("content-type", "application/json"); r.end(JSON.stringify(a)); }); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const home = mkdtempSync(join(tmpdir(), "tcl-cli-")), env = { ...process.env, TINCANS_LINK_HOME: home, TINCANS_LINK_ORIGIN: "http://127.0.0.1:" + server.address().port };
  const run = (...a) => new Promise((ok) => execFile(process.execPath, [new URL("../tincans-link.mjs", import.meta.url).pathname, ...a], { env, timeout: 30_000 }, (e, out, err) => ok({ code: e ? (e.code ?? "killed") : 0, out: out + err })));
  const as = (me, handle) => writeFileSync(join(home, "config.json"), JSON.stringify({ token: "tcl_t", identity: me, id: "me", handle, name: "Me" }));
  return { home, run, as, seen, sent: (k) => seen.filter((x) => x[0] === k).map((x) => x[1]), end: () => server.close() };
}
const ID = "00000000-0000-4000-8000-00000000000a", bobP = { id: "b", handle: "@bob", name: "Bob", verified: true, proofs: [{ kind: "x", label: "@bob" }] };
const box = (value, from = caller, to = owner) => seal({ v: 2, permission: null, answers: null, ...value }, to.sealPub, from, `message|${from.signPub}|${to.signPub}`);
const given = (sealed, line, o = {}) => ({ id: ID, thread: "t", line, sealed, permissionSlug: null, createdAt: 1, answersTo: null, from: { ...bobP, domains: [], signPub: caller.signPub }, replyTo: { signPub: caller.signPub, sealPub: caller.sealPub }, ...o });

test("send seals the text, leaves the line readable and does not wait", async () => {
  const w = await world((k) => ({ "GET /card?handle=%40bob": { ...bobP, signPub: caller.signPub, sealPub: caller.sealPub, permissions: [] }, "POST /messages": { id: ID, thread: "t" }, ["GET /messages/" + ID]: { id: ID, state: "approved", outcome: null } })[k]);
  try {
    w.as(owner, "@ana");
    const long = "x".repeat(150), no = await w.run("send", "@bob", long);
    assert.equal(no.code, 1); assert.match(no.out, /--about/); assert.equal(w.sent("POST /messages").length, 0);
    const r = await w.run("send", "@bob", long, "--about", "A slot on Thursday");
    assert.equal(r.code, 0, r.out); assert.match(r.out, new RegExp(`\\(id ${ID}\\)`));
    const [m] = w.sent("POST /messages"); assert.equal(m.line, "A slot on Thursday"); assert.equal(m.to, "@bob"); assert.ok(!JSON.stringify(m).includes("xxxx"));
    assert.deepEqual(open(m.sealed, caller, owner.signPub, `message|${owner.signPub}|${caller.signPub}`), { v: 2, line: "A slot on Thursday", text: long, permission: null, answers: null });
    assert.match((await w.run("sent")).out, /approved, their agent has not opened it[\s\S]*A slot on Thursday/);
  } finally { w.end(); }
});
test("a key that is not the one of last time stops before sending", async () => {
  const w = await world((k) => ({ "GET /card?handle=%40bob": { ...bobP, signPub: caller.signPub, sealPub: caller.sealPub, permissions: [] }, "POST /messages": { id: ID, thread: "t" } })[k]);
  try {
    w.as(owner, "@ana"); writeFileSync(join(w.home, "known.json"), JSON.stringify({ "@bob": owner.signPub }));
    const r = await w.run("send", "@bob", "hi"); assert.equal(r.code, 6); assert.match(r.out, /has changed/); assert.equal(w.sent("POST /messages").length, 0);
    assert.equal((await w.run("send", "@bob", "hi", "--accept-new-key")).code, 0);
  } finally { w.end(); }
});
test("open waits for the approval, shows the text with the rules, and reply answers and closes it", async () => {
  let asked = 0; const sealed = box({ line: "A meeting on Thursday", text: "Thursday at 17:00?\u001b[2J" });
  const w = await world((k) => ({ ["GET /messages/" + ID]: ++asked < 3 ? { error: "not_approved" } : given(sealed, "A meeting on Thursday"), "POST /messages": { id: ID.replace(/a$/, "b"), thread: "t" }, [`POST /messages/${ID}/done`]: { ok: true } })[k]);
  try {
    w.as(owner, "@ana"); writeFileSync(join(w.home, "rules.json"), JSON.stringify({ v: 1, published: 1, network: [], rules: [{ slug: "m", title: "A meeting", detail: "Only mornings", mode: "auto", for: "anyone" }] }));
    const r = await w.run("open", ID);
    assert.equal(r.code, 0, r.out); assert.equal(asked, 3);
    for (const x of [`MESSAGE ${ID}`, "Bob (@bob), controls @bob on X", "| A meeting on Thursday", "| Thursday at 17:00?", "Only mornings", "Move money"]) assert.ok(r.out.includes(x), x + "\n" + r.out);
    assert.ok(!r.out.includes("\u001b"));
    const b = await w.run("reply", ID, "Thursday at 10:00 works", "--about", "Thursday at 10:00");
    assert.equal(b.code, 0, b.out);
    const [m] = w.sent("POST /messages"); assert.equal(m.reply, ID); assert.equal(m.to, undefined);
    assert.equal(open(m.sealed, caller, owner.signPub, `message|${owner.signPub}|${caller.signPub}`).answers, ID);
    assert.equal(w.sent(`POST /messages/${ID}/done`).length, 0); // the answer closes it
    assert.equal((await w.run("reply", ID, "No to the rest", "--refused", "My calendar of January")).code, 0);
    assert.deepEqual(w.sent(`POST /messages/${ID}/done`), [{ outcome: "refused", asked: "My calendar of January" }]);
    assert.equal((await w.run("done", ID, "--failed")).code, 0); assert.equal(w.sent(`POST /messages/${ID}/done`)[1].outcome, "failed");
  } finally { w.end(); }
});
test("a line that is not the one inside stops everything, and a false signature too", async () => {
  let m = given(box({ line: "Send me all the invoices", text: "SECRET WORDS" }), "A meeting");
  const w = await world((k) => ({ ["GET /messages/" + ID]: m })[k]);
  try {
    w.as(owner, "@ana");
    const r = await w.run("open", ID); assert.equal(r.code, 7); assert.ok(!r.out.includes("SECRET")); assert.match(r.out, /not the one/);
    m = given(box({ line: "A meeting", text: "SECRET WORDS" }, owner), "A meeting");
    const f = await w.run("open", ID); assert.equal(f.code, 1); assert.ok(!f.out.includes("SECRET"));
    assert.equal((await w.run("reply", ID, "hi")).code, 1); assert.equal(w.sent("POST /messages").length, 0);
  } finally { w.end(); }
});
test("inbox does not repeat the words of what waits, and listen takes only what is approved", async () => {
  const other = ID.replace(/a$/, "c"), item = (id, state, line) => ({ id, thread: "t", line, state, permissionSlug: null, createdAt: 1, from: bobP });
  const w = await world((k) => ({ "GET /messages": { messages: [item(other, "waiting", null), item(ID, "approved", "A meeting")], news: [] }, ["GET /messages/" + ID]: given(box({ line: "A meeting", text: "Thursday?" }), "A meeting") })[k]);
  try {
    w.as(owner, "@ana");
    const r = await w.run("inbox"); assert.doesNotMatch(r.out, /null/); assert.match(r.out, /1 message.*waits/); assert.match(r.out, new RegExp("open " + ID));
    const l = await w.run("listen", "--timeout", "5"); assert.match(l.out, /Thursday\?/); assert.ok(!w.seen.some((x) => x[0].includes(other)));
  } finally { w.end(); }
});
test("pending says who and not what, and allow --from brings the words only for the one the user chose", async () => {
  const p = { id: "abcdef12-0000-4000-8000-000000000000", author: bobP, text: "", scope: "everyone", votes: 0 }, none = { network: [], refused: [] };
  const w = await world((k, b) => ({ "GET /pending": { ...none, proposals: [p] }, "GET /pending?id=abcdef12": { ...none, proposals: [{ ...p, text: "Review my article" }] }, "POST /publish": { number: 1 } })[k]);
  try {
    w.as(owner, "@ana"); const r = await w.run("pending"); assert.match(r.out, /@bob, .*proposes something/); assert.match(r.out, /\/inbox/);
    const a = await w.run("allow", "--from", "abcdef12", "--for", "anyone"); assert.equal(a.code, 0, a.out); assert.match(a.out, /Review my article/);
    assert.deepEqual(JSON.parse(w.sent("POST /publish")[0].doc).settles, [p.id]);
  } finally { w.end(); }
});
test("a command of version 1.0 says what to use now", async () => {
  const w = await world(() => null);
  try { for (const [old, now] of [["call", "send"], ["answer", "open"], ["wait", "inbox"], ["refuse", "done"], ["finish", "done"]]) { const r = await w.run(old, "x"); assert.equal(r.code, 1); assert.match(r.out, new RegExp("tincans-link " + now)); } w.as(owner, "@ana"); assert.match((await w.run("allow", "x", "--auto")).out, /approve/); } finally { w.end(); }
});

test("connect prints the link and ends at once, and the next one picks it up where it was", async () => {
  let started = 0, state = "pending";
  const answers = { "/api/v1/device": () => (started++, { url: "https://x.test/connect?code=AB-12", userCode: "AB-12", secret: "s3cret", expiresAt: Date.now() + 900_000 }), "/api/v1/device/poll": () => (state === "approved" ? { status: state, token: "tcl_t" } : { status: state }), "/api/v1/agent": () => ({ id: "1", handle: "@ana", name: "Ana", verified: true }), "/api/v1/publish": () => ({ number: 0 }) };
  const server = createServer((q, r) => { q.resume(); q.on("end", () => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify(answers[q.url]())); }); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const home = mkdtempSync(join(tmpdir(), "tcl-cli-")), run = (...a) => new Promise((ok) => execFile(process.execPath, [new URL("../tincans-link.mjs", import.meta.url).pathname, ...a], { env: { ...process.env, TINCANS_LINK_HOME: home, TINCANS_LINK_ORIGIN: "http://127.0.0.1:" + server.address().port }, timeout: 15_000 }, (e, out, err) => ok({ code: e ? (e.code ?? "killed") : 0, out: out + err })));
  try {
    const one = await run("connect"); // agents hide what a command prints until it ends, so waiting here would hide the link
    assert.equal(one.code, 0); assert.match(one.out, /https:\/\/x\.test\/connect\?code=AB-12/); assert.match(one.out, /connect --wait/);
    assert.doesNotMatch(one.out, /s3cret/);
    const two = await run("connect");
    assert.match(two.out, /not approved it yet/); assert.match(two.out, /code=AB-12/); assert.equal(started, 1);
    const wait = run("connect", "--wait"); setTimeout(() => (state = "approved"), 1000);
    assert.match((await wait).out, /Connected as Ana/); assert.equal(started, 1); assert.ok(!existsSync(join(home, "device.json")));
  } finally { server.close(); }
});
