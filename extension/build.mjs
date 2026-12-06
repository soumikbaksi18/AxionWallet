#!/usr/bin/env node
// Packs the extension for one Axion app origin and writes the zip the install page offers.
//
//   node extension/build.mjs                  # origin from the environment (below)
//   node extension/build.mjs --dev            # http://localhost:3000
//   node extension/build.mjs --out <file.zip> # another destination
//
// Origin, first match wins: AXION_APP_URL, NEXT_PUBLIC_APP_URL, Vercel's production domain,
// then the hosted app. Every "http://localhost:3000" in manifest.json and config.js becomes it.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HOSTED = "https://axion-wallet.vercel.app";
const SOURCE_ORIGIN = "http://localhost:3000";
const FILES = ["manifest.json", "config.js", "popup.html", "popup.css", "popup.js", "content.js", "icons"];
const FOLDER = "axion-wallet-extension";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

function targetOrigin() {
  if (args.includes("--dev")) return SOURCE_ORIGIN;
  const env = process.env;
  const raw =
    env.AXION_APP_URL ||
    env.NEXT_PUBLIC_APP_URL ||
    (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : "") ||
    HOSTED;
  const url = new URL(raw);
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    throw new Error(`The app origin must be https (or localhost): ${raw}`);
  }
  return url.origin;
}

function collect(path) {
  const abs = join(here, path);
  try {
    return readdirSync(abs, { withFileTypes: true })
      .filter((d) => !d.name.startsWith("."))
      .flatMap((d) => collect(join(path, d.name)));
  } catch {
    return [path];
  }
}

// ---- a minimal zip writer: stored entries (no compression), fixed timestamps ----

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(entries) {
  const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // 2026-01-01: same bytes on every build
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // made by
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

// ---- build ----

const origin = targetOrigin();
const out = flag("--out") ?? join(here, "..", "frontend", "public", "downloads", "axion-wallet-extension.zip");

const entries = FILES.flatMap(collect)
  .sort()
  .map((path) => {
    let data = readFileSync(join(here, path));
    if (path === "manifest.json" || path === "config.js") {
      data = Buffer.from(data.toString("utf8").replaceAll(SOURCE_ORIGIN, origin), "utf8");
    }
    if (path === "manifest.json") JSON.parse(data.toString("utf8")); // fail the build on a broken manifest
    return { name: `${FOLDER}/${path.split("\\").join("/")}`, data };
  });

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, zip(entries));
console.log(`axion extension: ${entries.length} files for ${origin} -> ${relative(process.cwd(), out)}`);
