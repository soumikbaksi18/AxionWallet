import { arch, cpus, platform } from "node:os";
import { performance } from "node:perf_hooks";
import { keypairFromSeed, pqSign, pqVerify, randomSeed } from "./dist/index.js";

const samples = Number(process.argv[2] ?? 15);
if (!Number.isSafeInteger(samples) || samples < 3 || samples > 1_000) {
  throw new Error("Sample count must be an integer from 3 to 1000");
}

const message = new Uint8Array(32);
const runs = { keygenMs: [], signMs: [], verifyMs: [] };
let signatureBytes = 0;
for (let index = -2; index < samples; index++) {
  const seed = randomSeed();
  const start = performance.now();
  const keys = keypairFromSeed(seed);
  const keyed = performance.now();
  const sig = pqSign(message, keys.secretKey, "erc1271");
  const signed = performance.now();
  if (!pqVerify(sig, message, keys.publicKey, "erc1271")) throw new Error("Benchmark signature was invalid");
  const verified = performance.now();
  if (index < 0) continue;
  signatureBytes = (sig.length - 2) / 2;
  runs.keygenMs.push(keyed - start);
  runs.signMs.push(signed - keyed);
  runs.verifyMs.push(verified - signed);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const center = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 ? sorted[center] : (sorted[center - 1] + sorted[center]) / 2;
  return Number(value.toFixed(2));
}

console.log(JSON.stringify({
  runtime: process.version,
  machine: `${platform()} ${arch()} · ${cpus()[0]?.model ?? "unknown CPU"}`,
  samples,
  warmup: 2,
  signatureBytes,
  median: Object.fromEntries(Object.entries(runs).map(([key, values]) => [key, median(values)])),
}, null, 2));
