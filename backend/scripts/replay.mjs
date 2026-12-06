import { readFile } from "node:fs/promises";
import { walkForward } from "../dist/backtest/walk-forward.js";

const [input] = process.argv.slice(2);
if (!input) throw new Error("Usage: node backend/scripts/replay.mjs <candle-fixture.json>");
const { candles, options } = JSON.parse(await readFile(input, "utf8"));
console.log(JSON.stringify(walkForward(candles, options), null, 2));
