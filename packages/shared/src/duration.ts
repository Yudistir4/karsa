const CLOCK = /^(\d{1,4}):([0-5]\d)$/;
const HOURS = /^(\d+(?:[.,]\d+)?) ?(?:jam|j)(?: ?(\d+) ?(?:menit|mnt|min|m)?)?$/;
const MINUTES = /^(\d+) ?(?:menit|mnt|min|m)?$/;

/**
 * Baca lama waktu yang diketik orang: "90", "45 menit", "1j 30m", "1,5 jam", "1:30". Angka saja berarti menit.
 * Hasilnya menit, atau null kalau tidak terbaca, nol, atau lebih dari `max`.
 */
export function parseDuration(text: string, max = 1440): number | null {
  const value = text.trim().toLowerCase().replace(/\s+/g, " ");
  let match: RegExpMatchArray | null;
  let minutes = 0;
  if ((match = value.match(MINUTES))) minutes = Number(match[1]);
  else if ((match = value.match(CLOCK))) minutes = Number(match[1]) * 60 + Number(match[2]);
  else if ((match = value.match(HOURS))) minutes = Math.round(Number(match[1]!.replace(",", ".")) * 60) + Number(match[2] ?? 0);
  return minutes >= 1 && minutes <= max ? minutes : null;
}
