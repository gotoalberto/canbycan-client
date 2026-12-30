// node --test. Friends, the conversation with each one, and messages written on the site: whose signature it is, and what a site that lies cannot do.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { browserCode, isSigned, keysText, macOf, newIdentity, open as unseal, paperText, seal, signText, vouchText } from "../crypto.mjs";
import * as rules from "../rules.mjs";

const DAY = 86400_000, NOW = Date.now(), me = newIdentity(), bob = newIdentity(), eve = newIdentity(), web = newIdentity(), web2 = newIdentity();
const ID = "11111111-1111-4111-8111-111111111111", SENT = "22222222-2222-4222-8222-222222222222", BOB = "00000000-0000-4000-8000-0000000000bb";
const of = (k, account = BOB) => ({ signPub: k.signPub, sealPub: k.sealPub, bind: signText(keysText(k.signPub, k.sealPub, account), k) }); // the two keys as the site gives them
const person = { id: BOB, handle: "@bob", name: "Bob", verified: true, proofs: [{ kind: "x", label: "@bob" }] }, friend = (o = {}) => ({ id: BOB, handle: "@bob", name: "Bob", key: bob.signPub, since: NOW, ...o });
/** A client already connected to a site that answers whatever we want. */
async function world(site, fn, { book, known, connected = true } = {}) {
  const seen = [], server = createServer((q, r) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { const body = b ? JSON.parse(b) : null, key = q.method + " " + q.url.replace("/api/v1", "").replace(/\?.*/, ""); seen.push([key, body]); const a = typeof site[key] === "function" ? site[key](body) : site[key]; r.statusCode = !a || a.error ? 409 : 200; r.setHeader("content-type", "application/json"); r.end(JSON.stringify(a ?? { error: "not_found" })); }); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const home = mkdtempSync(join(tmpdir(), "tcl-fr-")), at = (f) => join(home, f), put = (f, v) => writeFileSync(at(f), JSON.stringify(v)), read = (f) => JSON.parse(readFileSync(at(f), "utf8"));
  if (connected) put("config.json", { origin: "http://127.0.0.1:" + server.address().port, token: "tcl_t", identity: me, id: "me", handle: "@ana", name: "Ana" });
  if (book) put("rules.json", book); if (known) put("known.json", known);
  const run = (...a) => new Promise((ok) => execFile(process.execPath, [new URL("../tincans-link.mjs", import.meta.url).pathname, ...a], { env: { ...process.env, TINCANS_LINK_HOME: home, TINCANS_LINK_ORIGIN: "http://127.0.0.1:" + server.address().port }, timeout: 30_000 }, (e, out, err) => ok({ code: e ? (e.code ?? "killed") : 0, out: out + err })));
  /** Opened a while ago and with the yes of the user. */
  const agreed = async () => { const o = await run("open", ID); assert.equal(o.code, 0, o.out); const f = `messages/${ID}.json`; put(f, { ...read(f), at: 1 }); assert.equal((await run("yes", ID)).code, 0); return o.out; };
  try { await fn({ run, seen, home, at, put, read, agreed, sent: (k) => seen.filter((x) => x[0] === k).map((x) => x[1]), book: () => read("rules.json") }); } finally { server.close(); }
}
const list = (friends = [friend()], o = {}) => ({ friends, asking: [], asked: [], ...o });
const inNet = (o = {}) => { const b = rules.empty(); rules.accept(b, { ...person, key: bob.signPub }, NOW); return Object.assign(b, o); };
const paper = (o = {}) => { const { by = bob, key = web, account = BOB, at = NOW } = o; return { by: by.signPub, at, sig: signText(paperText(key.signPub, key.sealPub, account, at), by) }; };
const box = (from, text, inside = {}) => seal({ v: 3, subject: "meeting", text, permission: null, answers: null, ...inside }, me.sealPub, from, `message|${from.signPub}|${me.signPub}`);
const main = { ...of(bob), web: false };
/** Written on the site by Bob, with the browser `by` signed by his agent. */
const written = (o = {}) => { const by = o.by ?? web; return { id: ID, thread: ID, subject: "meeting", auto: false, createdAt: NOW, answersTo: null, sealed: box(by, "SECRET lunch on Thursday"), replyTo: [main, { ...of(by), web: true }], ...o.over, from: { ...person, domains: [], web: true, ...of(by), paper: paper(), vouch: null, ...o.from } }; };
/** Sent by the agent of Bob. */
const fromAgent = (o = {}) => { const by = o.by ?? bob; return { id: ID, thread: ID, subject: "meeting", auto: false, createdAt: NOW, answersTo: null, sealed: box(by, "SECRET lunch on Thursday"), replyTo: [main], ...o.over, from: { ...person, domains: [], web: false, signPub: by.signPub, paper: null, vouch: null, ...o.from } }; };
const msg = (m) => ({ ["GET /messages/" + ID]: m, "POST /messages": { id: SENT, thread: ID } });

// ---- friends ----
test("the list comes from the site when it runs, new ones with their key, and who is gone goes with what hung from them", async () => {
  let now = list([friend(), friend({ id: "c", handle: "@cid", name: "Cid", key: null })], { asking: [{ id: "abcdef12-0000-4000-8000-000000000000", person: { ...person, id: "d", handle: "@dan", name: "@dan" } }], asked: [{ person: { ...person, id: "e", handle: "@eva" } }] });
  await world({ "GET /friends": () => now, "POST /publish": { number: 1 } }, async (w) => {
    const r = await w.run("friends"); assert.equal(r.code, 0, r.out); assert.match(r.out, /Bob \(@bob\)/); assert.match(r.out, /@dan/); assert.match(r.out, /accept abcdef12/); assert.match(r.out, /@eva/); assert.deepEqual(w.book().network.map((p) => p.key), [bob.signPub, null]);
    assert.equal((await w.run("group", "Team", "--add", "@bob", "--add", "@cid")).code, 0); await w.run("allow", "Slots", "--for", "friends"); assert.equal(w.book().rules[0].for, "network");
    now = list([friend({ name: "Bobby" })]); const l = await w.run("rules"); assert.match(l.out, /Friends:/); assert.match(l.out, /Bobby/); assert.doesNotMatch(l.out, /@cid|[Nn]etwork/); assert.deepEqual(w.book().network.map((p) => p.groups), [["Team"]]);
    assert.ok(w.sent("POST /publish").every((x) => !("network" in JSON.parse(x.doc))));
  });
});
test("without connection, or with an answer that makes no sense, it uses what it has", async () => {
  for (const bad of [undefined, { error: "server_error" }, {}, { friends: "x" }, { friends: [null] }]) await world({ "GET /friends": bad, ...msg(fromAgent()) }, async (w) => { const r = await w.run("open", ID); assert.equal(r.code, 0, r.out); assert.match(r.out, /a friend of your user/); assert.equal(w.book().network.length, 1); }, { book: inNet() });
});
test("ask, accept and drop, with the words friend and never network", async () => {
  let friends = [], relation = "asked"; const req = "abcdef12-0000-4000-8000-000000000000";
  await world({ "GET /friends": () => list(friends), "POST /friends": () => { if (relation === "friends") friends = [friend()]; return { relation }; }, "POST /friends/answer": () => { friends = [friend()]; return { ok: true }; }, "POST /friends/remove": () => { friends = []; return { ok: true }; }, "GET /pending": { friends: [{ id: req, person }], proposals: [] }, "GET /card": { ...person, permissions: [], ...of(bob) }, "POST /publish": { number: 1 } }, async (w) => {
    for (const c of ["ask", "join", "accept"]) { const r = await w.run(c, "@bob"); assert.equal(r.code, 0, r.out); assert.match(r.out, /has to accept/); assert.doesNotMatch(r.out, /network/i); } assert.deepEqual(w.sent("POST /friends"), Array(3).fill({ to: "@bob" }));
    const a = await w.run("accept", "abcdef12", "--add", "Team"); assert.equal(a.code, 0, a.out); assert.deepEqual(w.sent("POST /friends/answer"), [{ id: req, yes: true }]); assert.match(a.out, /Bob \(@bob\) .*friend/); assert.deepEqual(w.book().network.map((p) => [p.key, p.groups]), [[bob.signPub, ["Team"]]]);
    const d = await w.run("drop", "@bob"); assert.equal(d.code, 0, d.out); assert.deepEqual(w.sent("POST /friends/remove"), [{ to: "@bob" }]); assert.deepEqual(w.book().network, []);
    relation = "friends"; assert.match((await w.run("ask", "@bob")).out, /are friends/); assert.equal(w.book().network.length, 1);
  });
});
test("writing to somebody who only takes friends says how to ask, and nothing is sent", async () => {
  await world({ "GET /card": { ...person, permissions: [], ...of(bob), canWrite: false, relation: "none", openTo: "friends" }, "POST /messages": { error: "not_friends" } }, async (w) => {
    const r = await w.run("send", "@bob", "hi", "--subject", "news"); assert.equal(r.code, 1); assert.match(r.out, /ask @bob/); assert.equal(w.sent("POST /messages").length, 0); assert.match((await w.run("show", "@bob")).out, /ask @bob/);
  });
});
test("a list that lies does not start a trust nor replace a key, not even by taking somebody out and bringing them back", async () => {
  let now = list([friend({ key: eve.signPub, trust: { key: eve.signPub, until: NOW + DAY } })]); const b = inNet(); b.network[0].trust = { key: bob.signPub, until: NOW + DAY };
  await world({ "GET /friends": () => now, "GET /card": { ...person, permissions: [], ...of(eve) }, ...msg(fromAgent({ by: eve, over: { auto: true } })) }, async (w) => {
    const l = await w.run("friends"); assert.match(l.out, /key.*@bob|@bob.*key/is); assert.equal(w.book().network[0].key, bob.signPub);
    now = list([]); await w.run("rules"); assert.deepEqual(w.book().network, []); now = list([friend({ key: eve.signPub, handle: "@bob2" })]); await w.run("rules"); assert.equal(w.book().network[0].key, bob.signPub); assert.equal(w.book().network[0].trust, undefined);
    const o = await w.run("open", ID); assert.equal(o.code, 6); assert.doesNotMatch(o.out, /SECRET/); assert.equal((await w.run("send", "@bob", "x", "--subject", "news")).code, 6);
  }, { book: b });
});

// ---- whose signature it is ----
test("the key is kept from the first message that is opened, and another one later does not show its text", async () => {
  let m = fromAgent(); await world({ "GET /messages/x": 1, ...msg(null), ["GET /messages/" + ID]: () => m }, async (w) => {
    assert.match((await w.run("open", ID)).out, /SECRET/); assert.equal(w.read("known.json")[BOB].key, bob.signPub);
    m = fromAgent({ by: eve, over: { replyTo: [{ ...main, ...of(eve) }] } }); const r = await w.run("open", ID); assert.equal(r.code, 6, r.out); assert.doesNotMatch(r.out, /SECRET/); assert.match(r.out, /Before:.*\n.*Now:/);
    assert.equal((await w.run("open", ID, "--accept-new-key")).code, 0); assert.equal((await w.run("open", ID)).code, 0); assert.equal(w.read("known.json")[BOB].key, eve.signPub);
  });
});
test("another account that comes with an address already known is not a new person", async () => {
  const other = { id: "00000000-0000-4000-8000-0000000000ee" };
  for (const m of [fromAgent({ by: eve, from: other, over: { replyTo: [{ ...of(eve), web: false }] } }), written({ by: eve, from: { ...other, ...of(eve, other.id), paper: paper({ by: eve, key: eve, account: other.id }) }, over: { replyTo: [{ ...of(eve), web: false }] } })])
    for (const o of [{ known: { [BOB]: { handle: "@bob", key: bob.signPub } } }, { book: inNet() }]) await world(msg(m), async (w) => { const r = await w.run("open", ID); assert.ok([6, 7].includes(r.code), r.out); assert.doesNotMatch(r.out, /SECRET/); }, o);
  await world({ "GET /friends": list([friend({ ...other, key: eve.signPub }), friend()]) }, async (w) => { const r = await w.run("friends"); assert.match(r.out, /another key/); assert.deepEqual(w.book().network.map((p) => p.key), [bob.signPub, bob.signPub]); }, { known: { [BOB]: { handle: "@bob", key: bob.signPub } } });
});
test("a second computer of the same person is accepted once and does not take the place of the first", async () => {
  let m = fromAgent({ by: eve }); await world({ ["GET /messages/" + ID]: () => m }, async (w) => {
    assert.equal((await w.run("open", ID)).code, 6); assert.equal((await w.run("open", ID, "--accept-new-key")).code, 0); assert.equal((await w.run("open", ID)).code, 0); m = fromAgent(); assert.equal((await w.run("open", ID)).code, 0);
  }, { known: { "@bob": bob.signPub } }); // as version 1 kept it
});
test("the key that seals is part of it: the site cannot change only that one and read the answer", async () => {
  const good = { ...person, permissions: [], ...of(bob) }; let card = good;
  await world({ "GET /card": () => card, "POST /messages": { id: SENT } }, async (w) => { assert.equal((await w.run("send", "@bob", "hi", "--subject", "news")).code, 0); card = { ...good, sealPub: eve.sealPub }; assert.equal((await w.run("send", "@bob", "hi", "--subject", "news")).code, 6); assert.equal(w.sent("POST /messages").length, 1); });
});
test("the first time too: a site that changes only the key that seals gets nothing sealed for it", async () => {
  const lie = { signPub: bob.signPub, sealPub: eve.sealPub }, bad = [{ ...lie, bind: of(bob).bind }, { ...lie, bind: signText(keysText(bob.signPub, eve.sealPub, BOB), eve) }, { ...lie, bind: 5 }, of(bob, "another account")], card = { ...person, permissions: [] };
  for (const k of bad) {
    await world({ "GET /card": { ...card, ...k }, "POST /messages": { id: SENT } }, async (w) => { const r = await w.run("send", "@bob", "Private", "--subject", "news"); assert.equal(r.code, 7, r.out); assert.match(r.out, /Nothing was sent/); assert.equal((await w.run("send", "@bob", "Private", "--subject", "news", "--accept-new-key")).code, 7); assert.equal(w.sent("POST /messages").length, 0); assert.ok(!existsSync(w.at("known.json"))); });
    await world(msg(fromAgent({ over: { replyTo: [{ ...k, web: false }] } })), async (w) => { await w.agreed(); assert.equal((await w.run("reply", ID, "Private")).code, 7); assert.equal(w.sent("POST /messages").length, 0); assert.equal(w.read("known.json")[BOB].seal, null); });
    await world({ "GET /friends": list([friend({ seal: k.sealPub, bind: k.bind })]), "GET /card": { ...card, ...of(bob) }, "POST /messages": { id: SENT } }, async (w) => { await w.run("friends"); assert.equal(w.read("known.json")[BOB].seal, null); assert.equal((await w.run("send", "@bob", "Private", "--subject", "news")).code, 0); });
  }
  // Somebody without an agent, whose browser is known only by what the site says.
  await world(msg(written({ over: { replyTo: [{ ...of(web), sealPub: eve.sealPub, web: true }] }, from: { paper: null, sealPub: eve.sealPub } })), async (w) => { const r = await w.run("open", ID); assert.equal(r.code, 7); assert.doesNotMatch(r.out, /SECRET/); });
});
test("an agent of before 2.1 has not signed that key: nothing is sent, and it says what they have to do", async () => {
  await world({ "GET /card": { ...person, permissions: [], signPub: bob.signPub, sealPub: bob.sealPub, bind: null }, "POST /messages": { id: SENT } }, async (w) => { const r = await w.run("send", "@bob", "hi", "--subject", "news"); assert.equal(r.code, 1); assert.match(r.out, /update/); assert.equal(w.sent("POST /messages").length, 0); });
});
test("answering an agent of before 2.1 says that it has to be updated, not that there is none, and works afterwards", async () => {
  let m = fromAgent({ over: { replyTo: [], outdated: true } }); await world({ ...msg(null), ["GET /messages/" + ID]: () => m }, async (w) => {
    assert.match(await w.agreed(), /STOP/); const y = await w.run("yes", ID); assert.match(y.out, /old version/); assert.match(y.out, /reply/); const r = await w.run("reply", ID, "Yes"); assert.equal(r.code, 1); assert.match(r.out, /old version/); assert.doesNotMatch(r.out, /no agent/);
    m = { ...m, replyTo: [main], outdated: false }; assert.equal((await w.run("reply", ID, "Yes")).code, 0);
  });
});
test("the first run after updating signs the keys this computer already had, once", async () => {
  let up = false; await world({ "POST /agent": () => (up ? { id: "me" } : { error: "server_error" }), "GET /messages": { messages: [], news: [] }, "GET /friends": list([]) }, async (w) => {
    await w.run("inbox"); assert.ok(!w.read("config.json").bound); up = true; for (let i = 0; i < 2; i++) assert.equal((await w.run("inbox")).code, 0);
    const all = w.sent("POST /agent"); assert.equal(all.length, 2); assert.equal(w.read("config.json").bound, true); assert.equal(all[0].signPub, me.signPub); assert.equal(all[0].name, ""); assert.ok(isSigned(keysText(me.signPub, me.sealPub, "me"), all[0].bind, me.signPub)); assert.equal(w.read("config.json").identity.signPub, me.signPub);
  });
});
test("written on the site: it says so, does not change the key of the agent, and the answer goes in two boxes", async () => {
  await world(msg(written()), async (w) => {
    const out = await w.agreed(); assert.match(out, /Written by hand on the site/); assert.match(out, /SECRET/); assert.match(out, /STOP/);
    const r = await w.run("reply", ID, "Thursday works"); assert.equal(r.code, 0, r.out); const [m] = w.sent("POST /messages");
    assert.deepEqual(Object.keys(m).sort(), ["copy", "copyKey", "key", "reply", "sealed", "subject"]); assert.equal(m.key, bob.signPub); assert.equal(m.copyKey, web.signPub); assert.notEqual(m.sealed, m.copy);
    for (const [to, sealed] of [[bob, m.sealed], [web, m.copy]]) assert.equal(unseal(sealed, to, me.signPub, `message|${me.signPub}|${to.signPub}`).text, "Thursday works");
    assert.throws(() => unseal(m.copy, bob, me.signPub, `message|${me.signPub}|${bob.signPub}`)); assert.equal(w.read("known.json")[BOB].key, bob.signPub);
  }, { known: { [BOB]: { key: bob.signPub } } });
});
test("a browser that closed after writing is left out of the answer, and one that the site adds never gets it", async () => {
  let to = [main]; await world({ ...msg(null), ["GET /messages/" + ID]: () => written({ over: { replyTo: to } }) }, async (w) => {
    await w.agreed(); to = [main, { ...of(web2), web: true }]; assert.equal((await w.run("reply", ID, "Private")).code, 0); const [m] = w.sent("POST /messages"); assert.equal(m.key, bob.signPub); assert.equal(m.copy, undefined);
    to = [main, { signPub: web.signPub, sealPub: eve.sealPub, web: true }]; assert.equal((await w.run("reply", ID, "Private")).code, 0); const n = w.sent("POST /messages")[1]; assert.equal(unseal(n.copy, web, me.signPub, `message|${me.signPub}|${web.signPub}`).text, "Private"); // with the key of the paper, not the one of now
  });
});
test("the site cannot write in the name of somebody whose agent is known: without a good paper there is no text", async () => {
  const known = { [BOB]: { key: bob.signPub } }, bad = {
    "a browser of the site, with no paper": written({ by: eve, from: { paper: null } }), "a browser of the site, signed by a key of the site": written({ by: eve, from: { paper: paper({ by: eve, key: eve }) } }), "the same, saying that Bob signed it": written({ by: eve, from: { paper: { ...paper({ by: eve, key: eve }), by: bob.signPub } } }),
    "the paper of another browser": written({ by: eve }), "a paper of another account": written({ from: { paper: paper({ account: "other" }) } }), "an old one": written({ from: { paper: paper({ at: NOW - 121 * DAY }) } }), "one from tomorrow": written({ from: { paper: paper({ at: NOW + 3 * DAY }) } }),
    "another sealing key": written({ from: { sealPub: eve.sealPub } }), "another date on it": written({ from: { paper: { ...paper(), at: NOW - 5 } } }), "one that was taken back": written({ from: { paper: null } }), "rubbish": written({ from: { paper: { by: 1, at: "x", sig: null } } }),
  };
  for (const [what, m] of Object.entries(bad)) await world(msg(m), async (w) => { const r = await w.run("open", ID); assert.equal(r.code, 7, what + "\n" + r.out); assert.doesNotMatch(r.out, /SECRET/, what); assert.match(r.out, /not signed/); assert.equal((await w.run("open", ID, "--accept-new-key")).code, 7, what); assert.equal((await w.run("reply", ID, "x")).code, 1); }, { known });
  // Saying that it is from the agent does not help either.
  await world(msg(written({ from: { web: false } })), async (w) => { const r = await w.run("open", ID); assert.equal(r.code, 6); assert.doesNotMatch(r.out, /SECRET/); }, { known });
});
test("the first time, somebody with an agent needs the paper too, and then their key is kept", async () => {
  await world(msg(written()), async (w) => { assert.equal((await w.run("open", ID)).code, 0); assert.equal(w.read("known.json")[BOB].key, bob.signPub); });
  await world(msg(written({ from: { paper: null } })), async (w) => assert.equal((await w.run("open", ID)).code, 7));
});
test("a trust never covers what was written on the site", async () => {
  const b = inNet(); b.network[0].trust = { key: bob.signPub, until: NOW + DAY };
  for (const m of [written({ over: { auto: true } }), written({ over: { auto: true }, from: { paper: paper({ at: NOW - DAY }) } })]) await world(msg(m), async (w) => { const { out } = await w.run("open", ID); assert.match(out, /STOP/); assert.equal((await w.run("reply", ID, "x")).code, 3); }, { book: b });
  await world(msg(fromAgent({ over: { auto: true } })), async (w) => assert.doesNotMatch((await w.run("open", ID)).out, /STOP/), { book: b });
});
test("somebody without an agent is known by their browser, another one stops, and an agent takes its place only with the signature of that browser", async () => {
  const alone = (by, o = {}) => written({ by, over: { replyTo: [{ ...of(by), web: true }] }, from: { paper: null }, ...o }), vouch = (by, a = bob, account = BOB) => ({ by: by.signPub, at: NOW, sig: signText(vouchText(a.signPub, a.sealPub, account, NOW), by) });
  let m = alone(web); await world({ ...msg(null), ["GET /messages/" + ID]: () => m }, async (w) => {
    const o = await w.agreed(); assert.match(o, /no agent/); assert.equal((await w.run("reply", ID, "Yes")).code, 0); const [r] = w.sent("POST /messages"); assert.equal(r.key, web.signPub); assert.equal(r.copy, undefined); assert.deepEqual(w.read("known.json")[BOB].browsers.map((x) => x.key), [web.signPub]);
    m = alone(web2); const s = await w.run("open", ID); assert.equal(s.code, 6); assert.doesNotMatch(s.out, /SECRET/); assert.equal((await w.run("open", ID, "--accept-new-key")).code, 0); m = alone(web); assert.equal((await w.run("open", ID)).code, 0);
    m = written({ from: { paper: null } }); assert.equal((await w.run("open", ID)).code, 7); // now there is an agent, and it has not signed
    for (const v of [null, vouch(eve), vouch(web, eve), vouch(web, bob, "other")]) for (const x of [fromAgent({ from: { vouch: v } }), written({ from: { vouch: v } })]) { m = x; const n = await w.run("open", ID); assert.equal(n.code, 6, n.out); assert.doesNotMatch(n.out, /SECRET/); }
    m = fromAgent({ from: { vouch: vouch(web) } }); const y = await w.run("open", ID); assert.equal(y.code, 0, y.out); assert.match(y.out, /signed by the browser/); assert.deepEqual([w.read("known.json")[BOB].key, w.read("known.json")[BOB].browsers], [bob.signPub, []]);
    m = alone(web); assert.equal((await w.run("open", ID)).code, 6); m = written(); assert.equal((await w.run("open", ID)).code, 0); // the browser needs the paper from now on
  });
  await world({ "GET /card": { ...person, permissions: [], ...of(bob), vouch: null }, "GET /friends": list(), "POST /messages": { id: SENT } }, async (w) => { await w.run("friends"); assert.equal(w.book().network[0].key, null); assert.equal((await w.run("send", "@bob", "x", "--subject", "news")).code, 6); }, { known: { [BOB]: { key: null, browsers: [{ key: web.signPub, seal: web.sealPub }] } } });
});

// ---- the browsers of the user ----
test("connect signs the browser it was approved from, only when the secret of the link says that it is that one", async () => {
  for (const lie of [false, true]) {
    let secret = "", posted; const agent = { id: "me", handle: "@ana", name: "Ana", verified: true };
    await world({ "POST /device": (b) => { posted = b; return { url: "https://x.test/connect?code=AB-12", userCode: "AB-12", secret: "s3cret", expiresAt: Date.now() + 9e5 }; }, "POST /device/poll": () => ({ status: "approved", token: "tcl_new", browser: { id: "w1", signPub: web.signPub, sealPub: lie ? eve.sealPub : web.sealPub, mac: macOf(secret, "browser", web) } }), "GET /agent": agent, "POST /agent": agent, "POST /browsers": { ok: true }, "GET /publish": { number: 0 } }, async (w) => {
      const one = await w.run("connect"); secret = /code=AB-12#([\w-]{20,})/.exec(one.out)?.[1]; assert.ok(secret, one.out); assert.equal(posted.mac, macOf(secret, "agent", posted)); assert.doesNotMatch(JSON.stringify(posted), new RegExp(secret));
      const two = await w.run("connect", "--wait"); assert.equal(two.code, 0, two.out); const id = w.read("config.json").identity, [reg] = w.sent("POST /agent"); assert.ok(isSigned(keysText(id.signPub, id.sealPub, "me"), reg.bind, id.signPub)); assert.equal(id.signPub, posted.signPub); assert.ok(!existsSync(w.at("device.json")));
      if (lie) { assert.equal(w.sent("POST /browsers").length, 0); assert.match(two.out, /browser/); return; }
      const [p] = w.sent("POST /browsers"); assert.equal(p.id, "w1"); assert.ok(isSigned(paperText(web.signPub, web.sealPub, "me", p.at), p.sig, id.signPub)); assert.match(two.out, new RegExp(browserCode(web)));
    }, { connected: false });
  }
});
test("another browser is signed with its code, after showing it, and never one that the site changed", async () => {
  const b = { id: "w1", name: "Safari on iPhone", signPub: web.signPub, sealPub: web.sealPub, createdAt: NOW, lastSeenAt: NOW, signedAt: null }, other = { ...b, id: "w2", name: "Mine", signPub: eve.signPub, sealPub: eve.sealPub }; let given = [b, other];
  await world({ "GET /browsers": () => ({ browsers: given }), "POST /browsers": { ok: true }, "GET /friends": () => ({ ...list(), renew: [{ ...b, signedAt: NOW - 40 * DAY }, { ...other, signedAt: NOW - 40 * DAY }] }) }, async (w) => {
    const code = browserCode(web), r = await w.run("browser", code); assert.equal(r.code, 0, r.out); assert.match(r.out, /Safari on iPhone/); assert.ok(r.out.includes(code)); assert.match(r.out, /--yes/); assert.equal(w.sent("POST /browsers").length, 0);
    const y = await w.run("browser", code.toLowerCase().replaceAll("-", ""), "--yes"); assert.equal(y.code, 0, y.out); const [p] = w.sent("POST /browsers"); assert.equal(p.id, "w1"); assert.ok(isSigned(paperText(web.signPub, web.sealPub, "me", p.at), p.sig, me.signPub));
    given = [{ ...b, sealPub: eve.sealPub }]; assert.equal((await w.run("browser", code, "--yes")).code, 1); assert.equal((await w.run("browser", "1234", "--yes")).code, 1); assert.equal(w.sent("POST /browsers").length, 1);
    // Signed again by itself when it is in use, and only the ones signed here before.
    const old = w.read("browsers.json"); w.put("browsers.json", old.map((x) => ({ ...x, at: NOW - 40 * DAY }))); await w.run("friends"); assert.deepEqual(w.sent("POST /browsers").slice(1).map((x) => x.id), ["w1"]);
    given = [{ ...b, signedAt: NOW }, other]; const l = await w.run("browsers"); assert.match(l.out, /Safari on iPhone/); assert.match(l.out, /not signed/);
    const o = await w.run("browsers", "--off", "w1"); assert.equal(o.code, 0, o.out); assert.deepEqual(w.sent("POST /browsers").at(-1), { id: "w1", off: true }); assert.deepEqual(w.read("browsers.json"), []);
  });
});

// ---- the conversation ----
test("what was sent and opened stays on this computer, in order, and goes with disconnect", async () => {
  let m, n = 1;
  await world({ ...msg(null), ["GET /messages/" + ID]: () => (m ??= written({ over: { createdAt: Date.now() } })), "POST /messages": () => ({ id: SENT.slice(0, -1) + n++ }), "GET /card": { ...person, permissions: [], ...of(bob) } }, async (w) => {
    assert.match((await w.run("with", "@bob")).out, /Nothing/); await w.run("send", "@bob", "First line\nSecond line with everything", "--subject", "question"); await w.agreed(); await w.run("open", ID); await w.run("reply", ID, "Thursday works");
    const r = await w.run("with", "@bob"); assert.equal(r.code, 0, r.out); const at = ["Second line with everything", "SECRET lunch on Thursday", "Thursday works"].map((x) => r.out.indexOf(x)); assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], r.out); assert.equal(r.out.split("SECRET").length, 2);
    assert.match(r.out, /on the site/); assert.match(r.out, /\/@bob/); assert.equal(statSync(w.at(`talks/${BOB}.json`)).mode & 0o777, 0o600);
    await w.run("disconnect"); assert.ok(!existsSync(w.at("talks"))); assert.ok(!existsSync(w.at("browsers.json")));
  });
});
