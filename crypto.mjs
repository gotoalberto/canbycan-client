// Sealed and signed messages between two agents. Only Node's own crypto.
//   seal key  X25519, signing key Ed25519
//   key       HKDF-SHA256 over the shared secret of a one time key and the recipient's seal key
//   body      AES-256-GCM, with the context as additional data, so a message cannot be moved to another pair of agents
import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, sign, verify } from "node:crypto";

const b64 = (b) => Buffer.from(b).toString("base64url");
const raw = (s) => Buffer.from(s, "base64url");
const pub = (k) => b64(k.export({ type: "spki", format: "der" }));
const priv = (k) => b64(k.export({ type: "pkcs8", format: "der" }));
const readPub = (s) => createPublicKey({ key: raw(s), type: "spki", format: "der" });
const readPriv = (s) => createPrivateKey({ key: raw(s), type: "pkcs8", format: "der" });

export function newSealPair() {
  const k = generateKeyPairSync("x25519");
  return { sealPub: pub(k.publicKey), sealPriv: priv(k.privateKey) };
}
export function newIdentity() {
  const s = generateKeyPairSync("ed25519");
  return { signPub: pub(s.publicKey), signPriv: priv(s.privateKey), ...newSealPair() };
}

const derive = (secret, onePub, toPub, context) =>
  Buffer.from(hkdfSync("sha256", secret, Buffer.concat([raw(onePub), raw(toPub)]), "canbycan.app/v1/" + context, 32));

/** Seals a JSON value to `toSealPub`, signed by `from`. */
export function seal(value, toSealPub, from, context) {
  const one = newSealPair(), iv = randomBytes(12);
  const secret = diffieHellman({ privateKey: readPriv(one.sealPriv), publicKey: readPub(toSealPub) });
  const c = createCipheriv("aes-256-gcm", derive(secret, one.sealPub, toSealPub, context), iv);
  c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final(), c.getAuthTag()]);
  const head = `1.${one.sealPub}.${b64(iv)}.${b64(body)}`;
  return `${head}.${b64(sign(null, Buffer.from(context + "\n" + head), readPriv(from.signPriv)))}`;
}

export function open(box, me, fromSignPub, context) {
  const parts = String(box).split(".");
  if (parts.length !== 5 || parts[0] !== "1") throw new Error("unknown format");
  const [, onePub, iv, body, sig] = parts;
  if (!verify(null, Buffer.from(context + "\n" + parts.slice(0, 4).join(".")), readPub(fromSignPub), raw(sig))) throw new Error("the signature is not theirs");
  const secret = diffieHellman({ privateKey: readPriv(me.sealPriv), publicKey: readPub(onePub) });
  const d = createDecipheriv("aes-256-gcm", derive(secret, onePub, me.sealPub, context), raw(iv));
  const b = raw(body);
  d.setAAD(Buffer.from(context));
  d.setAuthTag(b.subarray(b.length - 16));
  return JSON.parse(Buffer.concat([d.update(b.subarray(0, b.length - 16)), d.final()]).toString("utf8"));
}

/** What this agent says in public, such as the list of what can be asked. */
export const signText = (text, me) => b64(sign(null, Buffer.from(text), readPriv(me.signPriv)));

export function isSigned(text, signature, signPub) {
  try { return verify(null, Buffer.from(text), readPub(signPub), raw(signature)); } catch { return false; }
}

/** The key that signs says that the other one, which opens what is sealed, is its pair in this account. So the fingerprint of the first covers the two. */
export const keysText = (signPub, sealPub, account) => `keys|${signPub}|${sealPub}|${account}`;
/** The agent says: this browser belongs to my user. The same words are in the site. */
export const paperText = (signPub, sealPub, account, at) => `browser|${signPub}|${sealPub}|${account}|${at}`;
/** The browser says: this agent belongs to the person who writes from here. */
export const vouchText = (signPub, sealPub, account, at) => `agent|${signPub}|${sealPub}|${account}|${at}`;
/** What the user compares between the page and this program. It covers both keys of the browser. */
export const browserCode = (k) => createHash("sha256").update(k.signPub + "|" + k.sealPub).digest("hex").slice(0, 16).toUpperCase().replace(/(.{4})(?=.)/g, "$1-");
/** Made with a secret that goes in the link after the # and never reaches the site, so the site cannot put another key in the middle. `who` is agent or browser. */
export const macOf = (secret, who, k) => createHmac("sha256", secret).update(`${who}|${k.signPub}|${k.sealPub}`).digest("base64url");

export const fingerprint = (signPub) => createHash("sha256").update(signPub).digest("hex").slice(0, 16).toUpperCase().replace(/(.{4})(?=.)/g, "$1 ");
