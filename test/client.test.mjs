// node --test. Checks the vectors of PROTOCOL.md and the rules that decide what a caller may ask for.
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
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
