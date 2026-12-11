import { HackLabDevPack, PackValidationResult, parseDevPackText } from './schema';

/** 8-byte binary container magic header: ASCII "HLDEV1\x00\x01" */
export const DEV_PACK_MAGIC = new Uint8Array([0x48, 0x4c, 0x44, 0x45, 0x56, 0x31, 0x00, 0x01]);

const OBF_SALT = 'HLSTUDIO-PACK-OBF-V1';

function deriveXorKey(salt: string): Uint8Array {
  const key = new Uint8Array(32);
  let state = 0x811c9dc5; // FNV-1a 32-bit offset basis
  for (let i = 0; i < salt.length; i++) {
    state ^= salt.charCodeAt(i);
    state = Math.imul(state, 0x01000193) >>> 0;
  }
  for (let i = 0; i < 32; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state = (state + Math.imul(i + 1, 0x9e3779b1)) >>> 0;
    const byte = (state ^ (state >>> 8) ^ (state >>> 16) ^ (state >>> 24)) & 0xff;
    key[i] = byte === 0 ? 0xa5 : byte;
  }
  return key;
}

const XOR_KEY = deriveXorKey(OBF_SALT);

function xorTransform(input: Uint8Array): Uint8Array {
  const out = new Uint8Array(input.length);
  const keyLen = XOR_KEY.length;
  for (let i = 0; i < input.length; i++) {
    out[i] = input[i] ^ XOR_KEY[i % keyLen];
  }
  return out;
}

export function hasBinaryDevMagic(bytes: Uint8Array): boolean {
  if (bytes.length < DEV_PACK_MAGIC.length) return false;
  for (let i = 0; i < DEV_PACK_MAGIC.length; i++) {
    if (bytes[i] !== DEV_PACK_MAGIC[i]) return false;
  }
  return true;
}

async function runStreamTransform(
  data: Uint8Array,
  stream: CompressionStream | DecompressionStream
): Promise<Uint8Array> {
  const copy = new Uint8Array(data.length);
  copy.set(data);

  const writer = stream.writable.getWriter();
  const writePromise = writer.write(copy).then(() => writer.close());

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let totalLen = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        totalLen += value.byteLength;
      }
    }
    await writePromise;
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function gzipCompress(data: Uint8Array): Promise<Uint8Array> {
  return runStreamTransform(data, new CompressionStream('gzip'));
}

async function gzipDecompress(data: Uint8Array): Promise<Uint8Array> {
  return runStreamTransform(data, new DecompressionStream('gzip'));
}

/**
 * Encodes a HackLabDevPack into the compact binary container format:
 *   [8-byte magic "HLDEV1\x00\x01"] + [XOR-obfuscated gzip(UTF-8 JSON)]
 */
export async function encodeDevPackBytes(pack: HackLabDevPack): Promise<Uint8Array> {
  const jsonText = JSON.stringify(pack);
  const utf8 = new TextEncoder().encode(jsonText);
  const compressed = await gzipCompress(utf8);
  const masked = xorTransform(compressed);

  const output = new Uint8Array(DEV_PACK_MAGIC.length + masked.length);
  output.set(DEV_PACK_MAGIC, 0);
  output.set(masked, DEV_PACK_MAGIC.length);
  return output;
}

/**
 * Decodes either:
 *  - Binary HLDEV1\x00\x01 packs (XOR unmask -> gunzip -> UTF-8 JSON -> schema validation), OR
 *  - Legacy plain-text UTF-8 JSON .dev packs (backward compatible fallback).
 */
export async function decodeDevPackBytes(bytes: Uint8Array): Promise<PackValidationResult> {
  if (hasBinaryDevMagic(bytes)) {
    try {
      const payload = bytes.subarray(DEV_PACK_MAGIC.length);
      if (payload.length === 0) {
        return { ok: false, errors: ['Binary .dev pack payload is empty.'] };
      }
      const unmasked = xorTransform(payload);
      const decompressed = await gzipDecompress(unmasked);
      const jsonText = new TextDecoder('utf-8', { fatal: true }).decode(decompressed);
      return parseDevPackText(jsonText);
    } catch (err) {
      return {
        ok: false,
        errors: [
          `Failed to decode binary .dev pack: ${err instanceof Error ? err.message : String(err)}`,
        ],
      };
    }
  }

  // Backward-compatible fallback for plain-text UTF-8 JSON .dev files
  try {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return parseDevPackText(text);
  } catch (err) {
    return {
      ok: false,
      errors: [
        `Failed to read .dev pack bytes: ${err instanceof Error ? err.message : String(err)}`,
      ],
    };
  }
}

export const encodeDevPack = encodeDevPackBytes;
export const decodeDevPack = decodeDevPackBytes;
