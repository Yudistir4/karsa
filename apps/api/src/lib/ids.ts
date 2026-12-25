import { createHash, randomBytes } from "node:crypto";

export const newId = () => randomBytes(12).toString("base64url");
export const newSecret = () => randomBytes(32).toString("base64url");
/** Kunci acak disimpan sebagai sidik jari, jadi isi database tidak bisa dipakai untuk masuk. */
export const hashSecret = (secret: string) => createHash("sha256").update(secret).digest("hex");
