import { randomBytes } from 'node:crypto';

// Returns a UUIDv7 string such as 0192f3a4-7c1e-7b52-9a40-3d5e8f1a2b6c.
export function uuidv7(): string {
  const bytes = randomBytes(16);   // start with 16 random bytes
  const now = Date.now();          // milliseconds since 1970

  // Overwrite the first 6 bytes with the timestamp, so later ids sort after earlier ones.
  bytes[0] = Math.floor(now / 2 ** 40) & 0xff;
  bytes[1] = Math.floor(now / 2 ** 32) & 0xff;
  bytes[2] = (now >>> 24) & 0xff;
  bytes[3] = (now >>> 16) & 0xff;
  bytes[4] = (now >>> 8) & 0xff;
  bytes[5] = now & 0xff;

  // Mark the id as version 7, and set the standard variant bits.
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  // Turn the bytes into the usual 8-4-4-4-12 hex text.
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}