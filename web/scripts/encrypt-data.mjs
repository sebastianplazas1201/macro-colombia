// Cifra los datos de la versión publicada: sin usuario y contraseña los JSON son ilegibles.
// AES-256-GCM con clave derivada por PBKDF2-SHA256 (600.000 iteraciones) de «usuario:contraseña».
// Uso: SITE_USER=… SITE_PASSWORD=… node web/scripts/encrypt-data.mjs web/dist/data
// La contraseña nunca se escribe en el repo ni en la página: llega como secreto del workflow.
import { readdir, readFile, writeFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { webcrypto as crypto } from "node:crypto";

const dir = process.argv[2] ?? "web/dist/data";
const user = (process.env.SITE_USER ?? "").trim().toLowerCase();
const pass = process.env.SITE_PASSWORD ?? "";
if (!user || !pass) {
  console.error("::error::Faltan SITE_USER (variable) o SITE_PASSWORD (secreto): no se publica sin protección.");
  process.exit(1);
}
const ITER = 600_000;
const salt = crypto.getRandomValues(new Uint8Array(16));
const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(`${user}:${pass}`), "PBKDF2", false, ["deriveKey"]);
const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITER }, base,
  { name: "AES-GCM", length: 256 }, false, ["encrypt"]);

async function seal(bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv); out.set(ct, iv.length);
  return out;
}

async function* files(d) {
  for (const n of await readdir(d)) {
    const p = join(d, n);
    if ((await stat(p)).isDirectory()) yield* files(p);
    else if (n.endsWith(".json")) yield p;
  }
}

let n = 0, bytes = 0;
for await (const f of files(dir)) {
  const plain = await readFile(f);
  await writeFile(f, await seal(plain));
  n++; bytes += plain.length;
}
const b64 = (u) => Buffer.from(u).toString("base64");
await writeFile(join(dir, "_auth.json"), JSON.stringify({
  v: 1, kdf: "PBKDF2-SHA256", iter: ITER, salt: b64(salt), check: b64(await seal(new TextEncoder().encode("macro-colombia-ok"))),
}));
console.log(`Cifrados ${n} archivos (${(bytes / 1e6).toFixed(1)} MB).`);
