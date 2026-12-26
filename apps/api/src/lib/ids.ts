import { createHash, randomBytes, randomInt } from "node:crypto";

export const newId = () => randomBytes(12).toString("base64url");
export const newSecret = () => randomBytes(32).toString("base64url");
/** Tanpa huruf dan angka yang mirip (i, l, 1, o, 0), karena sering dibacakan atau disalin tangan. Sekitar 59 bit. */
const READABLE = "abcdefghjkmnpqrstuvwxyz23456789";
export const newReadableSecret = () =>
  Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => READABLE[randomInt(READABLE.length)]).join("")).join("-");
/** Kunci acak disimpan sebagai sidik jari, jadi isi database tidak bisa dipakai untuk masuk. */
export const hashSecret = (secret: string) => createHash("sha256").update(secret).digest("hex");
