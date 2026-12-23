// Телефон с веб-пушем: подписка человека и то, что пришло на неё, — расшифровано, как расшифровал бы браузер (RFC 8291).
import { b64url } from "@sb/protocol";
import type { Stand } from "./stand.ts";

const P256 = { name: "ECDH", namedCurve: "P-256" }, enc = new TextEncoder();
const hkdf = async (salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) =>
  new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), bytes * 8));
const join = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p]));

/** Подписать человека kid; ответ читает, что пришло на его подписку. */
export async function phone(s: Stand, kid: string): Promise<() => Promise<Record<string, unknown>[]>> {
  const sign = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
  s.env.VAPID_PRIVATE ??= JSON.stringify(await crypto.subtle.exportKey("jwk", sign.privateKey));
  const own = (await crypto.subtle.generateKey(P256, true, ["deriveBits"])) as CryptoKeyPair, auth = crypto.getRandomValues(new Uint8Array(16));
  const pub = new Uint8Array((await crypto.subtle.exportKey("raw", own.publicKey)) as ArrayBuffer), endpoint = `https://push.example/${kid}`;
  await s.ask("reach.subscribe", { kind: "webpush", endpoint, p256dh: b64url(pub), auth: b64url(auth) }, kid);
  return () => Promise.all(s.seen.net.filter((n) => n.url === endpoint).map(async (n) => {
    const body = n.init!.body as Uint8Array, salt = body.slice(0, 16), theirs = body.slice(21, 86);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", theirs, P256, false, []) } as never, own.privateKey, 256));
    const ikm = await hkdf(auth, shared, join(enc.encode("WebPush: info\0"), pub, theirs), 32);
    const key = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12) }, key, body.slice(86)));
    // последний байт — разделитель записи
    return JSON.parse(new TextDecoder().decode(plain.slice(0, -1))) as Record<string, unknown>;
  }));
}
