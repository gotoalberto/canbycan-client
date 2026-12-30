// node --test. Checks the vectors of PROTOCOL.md and the rules that decide what a caller may ask for.
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fingerprint, newIdentity, open, seal, signText } from "../crypto.mjs";
import * as rules from "../rules.mjs";

const v = JSON.parse(readFileSync(new URL("./vectors.json", import.meta.url), "utf8")), { owner, caller, once } = v.keys;
const signed = (pub, text, sig) => verify(null, Buffer.from(text), createPublicKey({ key: Buffer.from(pub, "base64url"), type: "spki", format: "der" }), Buffer.from(sig, "base64url"));
const NOW = Date.parse("2027-01-10T10:00:00Z"), bob = { id: "b", handle: "@bob", name: "Bob", key: "K" }, call = (o = {}) => ({ id: "b", verified: true, domains: [], signPub: "K", ...o });

test("a sealed message opens only for its owner, from its sender, in its context", () => {
  assert.deepEqual(open(v.request.sealed, owner, caller.signPub, v.request.context), v.request.value);
  assert.deepEqual(open(v.answer.sealed, once, owner.signPub, v.answer.context), v.answer.value);
  assert.throws(() => open(v.request.sealed, caller, caller.signPub, v.request.context));
  assert.throws(() => open(v.request.sealed, owner, owner.signPub, v.request.context), /signature/);
  assert.throws(() => open(v.request.sealed, owner, caller.signPub, v.answer.context), /signature/);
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
  rules.allow(b, { title: "Net", for: "network", mode: "auto" }); rules.allow(b, { title: "Team", for: "group", to: "Team" }); rules.allow(b, { title: "Co", for: "company", to: "acme.com" });
  const of = (c) => rules.policyFor(b, c, NOW).allowed.map((r) => `${r.title} ${r.mode}`);
  assert.deepEqual(of(call()), ["Net auto", "Team ask"]);
  assert.deepEqual(of(call({ id: "other", domains: ["acme.com"] })), ["Co ask"]);
  assert.deepEqual(of(call({ verified: false })), []);
  assert.deepEqual(of(call({ signPub: "another" })), ["Net ask", "Team ask"]); // a key that is not the one accepted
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
