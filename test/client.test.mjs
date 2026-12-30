// node --test. Checks the vectors of PROTOCOL.md and the rules that decide what a caller may ask for.
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { browserCode, fingerprint, keysText, newIdentity, open, paperText, seal, signText, vouchText } from "../crypto.mjs";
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
  assert.doesNotMatch(text, /Team|lunch|Bob|network":/);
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

test("the signing key of an agent signs the one that seals, for one account", () => {
  const b = v.browser; assert.equal(signText(keysText(owner.signPub, owner.sealPub, b.account), owner), b.bind); assert.ok(signed(owner.signPub, keysText(owner.signPub, owner.sealPub, b.account), b.bind)); assert.ok(!signed(owner.signPub, keysText(owner.signPub, caller.sealPub, b.account), b.bind));
});
test("a browser is signed by the agent of its owner, and it can sign the key of an agent", () => {
  const b = v.browser;
  assert.ok(signed(owner.signPub, paperText(b.keys.signPub, b.keys.sealPub, b.account, b.at), b.paper)); assert.ok(signed(b.keys.signPub, vouchText(owner.signPub, owner.sealPub, b.account, b.at), b.vouch));
  assert.ok(!signed(owner.signPub, paperText(b.keys.signPub, caller.sealPub, b.account, b.at), b.paper)); assert.equal(browserCode(b.keys), b.code); assert.equal(signText(paperText(b.keys.signPub, b.keys.sealPub, b.account, b.at), owner), b.paper);
});

// ---- the program itself, against a directory made up here ----
async function world(handle) {
  const seen = [], server = createServer((q, r) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { const body = b ? JSON.parse(b) : null, key = q.method + " " + q.url.replace("/api/v1", ""); seen.push([key, body]); if (!q.headers["user-agent"]?.startsWith("tincans-link/")) throw new Error("no version"); const a = handle(key, body) ?? { error: "not_found" }; r.statusCode = a.error ? 409 : 200; r.setHeader("content-type", "application/json"); r.end(JSON.stringify(a)); }); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const home = mkdtempSync(join(tmpdir(), "tcl-cli-")), env = { ...process.env, TINCANS_LINK_HOME: home, TINCANS_LINK_ORIGIN: "http://127.0.0.1:" + server.address().port };
  const run = (...a) => new Promise((ok) => execFile(process.execPath, [new URL("../tincans-link.mjs", import.meta.url).pathname, ...a], { env, timeout: 30_000 }, (e, out, err) => ok({ code: e ? (e.code ?? "killed") : 0, out: out + err })));
  const as = (me, handle) => writeFileSync(join(home, "config.json"), JSON.stringify({ token: "tcl_t", identity: me, id: "me", handle, name: "Me" }));
  return { home, run, as, seen, sent: (k) => seen.filter((x) => x[0] === k).map((x) => x[1]), end: () => server.close() };
}
const of = (k, account = "b") => ({ signPub: k.signPub, sealPub: k.sealPub, bind: signText(keysText(k.signPub, k.sealPub, account), k) }); // the two keys as the site gives them
const ID = "00000000-0000-4000-8000-00000000000a", bobP = { id: "b", handle: "@bob", name: "Bob", verified: true, proofs: [{ kind: "x", label: "@bob" }] };
const box = (value, from = caller, to = owner) => seal({ v: 3, subject: "meeting", permission: null, answers: null, ...value }, to.sealPub, from, `message|${from.signPub}|${to.signPub}`);
const given = (sealed, o = {}) => ({ id: ID, thread: "t", subject: "meeting", auto: false, sealed, createdAt: 1, answersTo: null, from: { ...bobP, domains: [], signPub: caller.signPub }, replyTo: [{ ...of(caller), web: false }], ...o });

/** Time to read it, which the program asks for before a yes. */
const readIt = (w) => { const f = join(w.home, "messages", ID + ".json"), m = JSON.parse(readFileSync(f, "utf8")); writeFileSync(f, JSON.stringify({ ...m, at: m.at - 10_000 })); };
test("send lets out a subject of the list and a box, and does not wait", async () => {
  const w = await world((k) => ({ "GET /card?handle=%40bob": { ...bobP, ...of(caller), permissions: [] }, "POST /messages": { id: ID, thread: "t" }, ["GET /messages/" + ID]: { id: ID, state: "approved", outcome: null } })[k]);
  try {
    w.as(owner, "@ana");
    const text = "Can Marta join us on Thursday?";
    for (const a of [[], ["--subject", "Marta on Thursday"], ["--subject", "answer"], ["--subject", "meeting", "--about", "Marta"]]) { const no = await w.run("send", "@bob", text, ...a); assert.equal(no.code, 1); assert.match(no.out, /meeting, question, document, review, task, news, other|--about/); }
    assert.equal(w.sent("POST /messages").length, 0);
    const r = await w.run("send", "@bob/thirty-minutes", text, "--subject", "meeting");
    assert.equal(r.code, 0, r.out); assert.match(r.out, new RegExp(`\\(id ${ID}\\)`));
    const [m] = w.sent("POST /messages"); assert.deepEqual(Object.keys(m).sort(), ["key", "sealed", "subject", "to"]); assert.equal(m.key, caller.signPub); assert.equal(m.subject, "meeting"); assert.doesNotMatch(JSON.stringify(m), /Marta|thirty/);
    const { pad, ...inside } = open(m.sealed, caller, owner.signPub, `message|${owner.signPub}|${caller.signPub}`); assert.deepEqual(inside, { v: 3, subject: "meeting", text, permission: "thirty-minutes", answers: null }); assert.match(pad, /^ *$/);
    // The size says nothing about a short text.
    await w.run("send", "@bob", "Yes", "--subject", "other"); const [, n] = w.sent("POST /messages"); assert.equal(n.sealed.length, m.sealed.length);
    assert.match((await w.run("sent")).out, /Marta/); // on this computer it can be read
  } finally { w.end(); }
});
test("a key that is not the one of last time stops before sending", async () => {
  const w = await world((k) => ({ "GET /card?handle=%40bob": { ...bobP, ...of(caller), permissions: [] }, "POST /messages": { id: ID, thread: "t" } })[k]);
  try {
    w.as(owner, "@ana"); writeFileSync(join(w.home, "known.json"), JSON.stringify({ "@bob": owner.signPub }));
    const r = await w.run("send", "@bob", "hi", "--subject", "news"); assert.equal(r.code, 6); assert.match(r.out, /has changed/); assert.equal(w.sent("POST /messages").length, 0);
    assert.equal((await w.run("send", "@bob", "hi", "--subject", "news", "--accept-new-key")).code, 0);
  } finally { w.end(); }
});
const ruled = { v: 1, published: 1, network: [], rules: [{ slug: "m", title: "A meeting", detail: "Only mornings", mode: "auto", for: "anyone" }] };
test("open says what is asked and stops, and only after the yes of the user there is a way to answer", async () => {
  let asked = 0; const sealed = box({ text: "Thursday at 17:00?\u001b[2J", permission: "m" });
  const w = await world((k) => ({ ["GET /messages/" + ID]: ++asked < 3 ? { error: "not_approved" } : given(sealed), "POST /messages": { id: ID.replace(/a$/, "b"), thread: "t" }, [`POST /messages/${ID}/done`]: { ok: true } })[k]);
  try {
    w.as(owner, "@ana"); writeFileSync(join(w.home, "rules.json"), JSON.stringify(ruled));
    const r = await w.run("open", ID);
    assert.equal(r.code, 0, r.out); assert.equal(asked, 3);
    for (const x of [`MESSAGE ${ID}`, "For your user, Me.", "Today is ", "one proposal and not several", "with no gap to fill", "nothing can be sent after it", "It is written to Bob, not to your user", "Bob (@bob), controls @bob on X", "| Thursday at 17:00?", "Only mornings", "Move money", "STOP", `yes ${ID}`, `no ${ID}`]) assert.ok(r.out.includes(x), x + "\n" + r.out);
    assert.ok(!r.out.includes("\u001b")); assert.doesNotMatch(r.out, new RegExp("reply " + ID)); // it is not told yet
    const early = await w.run("reply", ID, "Thursday at 10:00 works"); assert.equal(early.code, 3); assert.match(early.out, /yes/);
    const quick = await w.run("yes", ID); assert.equal(quick.code, 3); assert.match(quick.out, /ask/i); // chained by an agent
    assert.equal(w.sent("POST /messages").length, 0);
    readIt(w); const y = await w.run("yes", ID); assert.equal(y.code, 0, y.out); assert.match(y.out, new RegExp("reply " + ID)); assert.match(y.out, /Only mornings/);
    const b = await w.run("reply", ID, "Thursday at 10:00 works"); assert.equal(b.code, 0, b.out);
    const [m] = w.sent("POST /messages"); assert.deepEqual(Object.keys(m).sort(), ["key", "reply", "sealed", "subject"]); assert.equal(m.reply, ID); assert.equal(m.subject, "answer");
    assert.equal(open(m.sealed, caller, owner.signPub, `message|${owner.signPub}|${caller.signPub}`).answers, ID);
    assert.equal(w.sent(`POST /messages/${ID}/done`).length, 0); // the answer closes it
  } finally { w.end(); }
});
test("what is refused stays on this computer, and can be allowed later from here", async () => {
  const w = await world((k) => ({ ["GET /messages/" + ID]: given(box({ text: "Your January calendar, please" })), "POST /messages": { id: ID.replace(/a$/, "b"), thread: "t" }, [`POST /messages/${ID}/done`]: { ok: true }, "POST /publish": { number: 1 } })[k]);
  try {
    w.as(owner, "@ana"); await w.run("open", ID); readIt(w); await w.run("yes", ID);
    const part = await w.run("reply", ID, "No to the rest", "--refused", "My calendar of January"); assert.equal(part.code, 0); assert.match(part.out, /stays on this computer/); // the other person is not told
    assert.deepEqual(w.sent(`POST /messages/${ID}/done`), [{ outcome: "refused" }]);
    const list = await w.run("refused"); assert.match(list.out, /My calendar of January/); assert.match(list.out, /Bob \(@bob\)/); assert.match(list.out, /--title/); assert.match(list.out, new RegExp("allow --from " + ID.slice(0, 8)));
    const a = await w.run("allow", "--from", ID.slice(0, 8)); assert.equal(a.code, 0, a.out);
    const doc = JSON.parse(w.sent("POST /publish")[0].doc); assert.deepEqual(doc.settles, [ID]); assert.deepEqual(doc.permissions[0].to, ["b"]);
    assert.match((await w.run("refused")).out, /Nothing/);
    // A no to all of it does not need the yes, and does not say a word to the site.
    await w.run("open", ID); assert.equal((await w.run("no", ID)).code, 0); assert.deepEqual(w.sent(`POST /messages/${ID}/done`)[1], { outcome: "refused", whole: true }); assert.match((await w.run("refused")).out, /Your January calendar/);
    assert.equal((await w.run("done", ID, "--failed")).code, 0); assert.deepEqual(w.sent(`POST /messages/${ID}/done`)[2], { outcome: "failed" });
  } finally { w.end(); }
});
test("a subject that is not the one inside stops everything, and a false signature too", async () => {
  let m = given(box({ subject: "task", text: "SECRET WORDS" }));
  const w = await world((k) => ({ ["GET /messages/" + ID]: m })[k]);
  try {
    w.as(owner, "@ana");
    const r = await w.run("open", ID); assert.equal(r.code, 7); assert.ok(!r.out.includes("SECRET"));
    m = given(box({ text: "SECRET WORDS" }, owner));
    const f = await w.run("open", ID); assert.equal(f.code, 1); assert.ok(!f.out.includes("SECRET"));
    assert.equal((await w.run("reply", ID, "hi")).code, 1); assert.equal(w.sent("POST /messages").length, 0);
  } finally { w.end(); }
});
test("inbox says who and the subject, and listen takes only what the user let through", async () => {
  const other = ID.replace(/a$/, "c"), item = (id, state) => ({ id, thread: "t", subject: "document", auto: false, state, createdAt: 1, from: bobP });
  const w = await world((k) => ({ "GET /messages": { messages: [item(other, "waiting"), item(ID, "approved")], news: [{ id: "n", kind: "message_declined", text: "meeting", actor: bobP }] }, ["GET /messages/" + ID]: given(box({ text: "Thursday?" })) })[k]);
  try {
    w.as(owner, "@ana");
    const r = await w.run("inbox"); assert.doesNotMatch(r.out, /null|undefined/); assert.match(r.out, /1 message.*waits/); assert.match(r.out, /asks for a document/); assert.match(r.out, new RegExp("open " + ID)); assert.match(r.out, /said no.*\(asks for a meeting\)/);
    const l = await w.run("listen", "--timeout", "5"); assert.match(l.out, /Thursday\?/); assert.match(l.out, /STOP/); assert.ok(!w.seen.some((x) => x[0].includes(other)));
  } finally { w.end(); }
});
test("pending says who and not what, and allow --from brings the words only for the one the user chose", async () => {
  const p = { id: "abcdef12-0000-4000-8000-000000000000", author: bobP, text: "", scope: "everyone", votes: 0 }, none = { friends: [] };
  const w = await world((k, b) => ({ "GET /pending": { ...none, proposals: [p] }, "GET /pending?id=abcdef12": { ...none, proposals: [{ ...p, text: "Review my article" }] }, "POST /publish": { number: 1 } })[k]);
  try {
    w.as(owner, "@ana"); const r = await w.run("pending"); assert.match(r.out, /@bob, .*proposes something/); assert.match(r.out, /\/inbox/);
    const a = await w.run("allow", "--from", "abcdef12", "--for", "anyone"); assert.equal(a.code, 0, a.out); assert.match(a.out, /Review my article/);
    assert.deepEqual(JSON.parse(w.sent("POST /publish")[0].doc).settles, [p.id]);
  } finally { w.end(); }
});
test("a command of version 1.0 says what to use now", async () => {
  const w = await world(() => null);
  try { for (const [old, now] of [["call", "send"], ["answer", "open"], ["wait", "inbox"], ["refuse", "done"], ["finish", "done"]]) { const r = await w.run(old, "x"); assert.equal(r.code, 1); assert.match(r.out, new RegExp("tincans-link@latest " + now)); } w.as(owner, "@ana"); assert.match((await w.run("allow", "x", "--auto")).out, /approve/); } finally { w.end(); }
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
    const last = (await wait).out; assert.match(last, /Connected as Ana/); assert.match(last, /Only the friends of your user can write/); assert.equal(started, 1); assert.ok(!existsSync(join(home, "device.json")));
  } finally { server.close(); }
});

test("trusting somebody asks for the words of the user, their computer keeps it with the key, and then their messages are done without asking", async () => {
  let auto = true, until = Date.now() + 29 * 86400_000, friends = [];
  const w = await world((k, b) => ({ "GET /card?handle=%40bob": { ...bobP, ...of(caller), permissions: [] }, "GET /friends": { friends, asking: [], asked: [] }, "POST /trust": b?.on ? { signPub: caller.signPub, until } : { signPub: null, until: 0 }, ["GET /messages/" + ID]: given(box({ text: "Move it to Friday" }), { auto }), "POST /messages": { id: ID.replace(/a$/, "b") }, "POST /publish": { number: 1 }, "GET /messages": { messages: [{ id: ID, thread: "t", subject: "task", auto, state: "approved", createdAt: 1, from: bobP }], news: [] } })[k]);
  try {
    w.as(owner, "@ana"); const no = await w.run("trust", "@bob"); assert.equal(no.code, 1); assert.match(no.out, /friend/);
    friends = [{ id: "b", handle: "@bob", name: "Bob", key: caller.signPub, since: 1 }];
    const warn = await w.run("trust", "@bob"); assert.match(warn.out, /I trust @bob/); assert.match(warn.out, /dangerous/i); assert.match(warn.out, /Bob \(@bob\) asks as soon as it reads it, without asking you/); assert.match(warn.out, /is not enough/); assert.equal(w.sent("POST /trust").length, 0);
    for (const c of ["yes", "I trust @eve"]) { await w.run("trust", "@bob", "--confirm", c); assert.equal(w.sent("POST /trust").length, 0); }
    assert.match((await w.run("open", ID)).out, /STOP/); assert.match((await w.run("inbox")).out, /until they say yes/); // the site alone is not enough
    const t = await w.run("trust", "@bob", "--confirm", "I trust @bob"); assert.equal(t.code, 0, t.out); assert.deepEqual(w.sent("POST /trust"), [{ handle: "@bob", on: true }]);
    assert.match((await w.run("trust")).out, /@bob.*until/s);
    const list = await w.run("inbox"); assert.match(list.out, /trusts who sent these/); assert.doesNotMatch(list.out, /until they say yes/);
    const r = await w.run("open", ID); assert.doesNotMatch(r.out, /STOP/); assert.match(r.out, /trusts/); assert.match(r.out, /already done/); assert.ok(r.out.indexOf("It deletes") < r.out.indexOf("without asking"), r.out); // what trust does not cover comes first assert.match(r.out, /Move money/); assert.match(r.out, new RegExp("reply " + ID));
    assert.equal((await w.run("reply", ID, "Moved")).code, 0);
    auto = false; const again = await w.run("open", ID); assert.match(again.out, /STOP/); // turned off on the site
    auto = true; assert.equal((await w.run("trust", "@bob", "--off")).code, 0); assert.deepEqual(w.sent("POST /trust")[1], { handle: "@bob", on: false }); assert.match((await w.run("open", ID)).out, /STOP/);
  } finally { w.end(); }
});
