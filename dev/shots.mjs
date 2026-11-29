#!/usr/bin/env node
// Visual QA: screenshots of the prototype and the mock build, route by route, at phone, tablet and desktop widths.
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SIZES = [
  [390, 844],
  [820, 1180],
  [1280, 800],
];
const SHOT_TIMEOUT_MS = 60_000;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    chromium: { type: "string", default: "chromium" },
    "allow-repo": { type: "boolean", default: false },
  },
});

const [prototypeBase, mockBase, outArg, ...routes] = positionals;
if (!prototypeBase || !mockBase || !outArg || routes.length === 0) {
  console.error("usage: node dev/shots.mjs <prototype-url> <mock-url> <out-dir> <route> [route...] [--chromium <path>] [--allow-repo]");
  console.error('example: node dev/shots.mjs http://127.0.0.1:12345 http://127.0.0.1:12346 /path/outside/repo "#/inbox" "#/live?conn=stopped"');
  process.exit(2);
}

const out = resolve(outArg);
const rel = relative(REPO, out);
const insideRepo = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
if (insideRepo && !values["allow-repo"]) {
  console.error(`refusing to write inside the repository: ${out}. Pass --allow-repo to allow it.`);
  process.exit(2);
}

const slug = (route) => route.replace(/^#\/?/, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "") || "root";
const urlFor = (base, route) => `${base.replace(/\/+$/, "")}/${route}`;

function run(binary, args) {
  return new Promise((done, failed) => {
    const child = spawn(binary, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), SHOT_TIMEOUT_MS);
    child.on("error", (err) => {
      clearTimeout(timer);
      failed(err);
    });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) done();
      else failed(new Error(`${binary} exited with ${code ?? signal}\n${stderr.trim()}`));
    });
  });
}

async function shoot(base, route, width, height, file) {
  const profile = await mkdtemp(join(tmpdir(), "seedubya-shot-"));
  try {
    await run(values.chromium, [
      "--headless=new",
      "--no-first-run",
      "--disable-gpu",
      "--hide-scrollbars",
      `--user-data-dir=${profile}`,
      `--window-size=${width},${height}`,
      "--virtual-time-budget=4000",
      `--screenshot=${file}`,
      urlFor(base, route),
    ]);
    await stat(file);
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
}

await mkdir(out, { recursive: true });
let failures = 0;
for (const route of routes) {
  for (const [width, height] of SIZES) {
    for (const [label, base] of [["prototype", prototypeBase], ["mock", mockBase]]) {
      const file = join(out, `${slug(route)}-${width}-${label}.png`);
      try {
        await shoot(base, route, width, height, file);
        console.log(`PASS ${file}`);
      } catch (err) {
        failures += 1;
        console.error(`FAIL ${label} ${route} at ${width}: ${err.message}`);
      }
    }
  }
}
process.exit(failures ? 1 : 0);
