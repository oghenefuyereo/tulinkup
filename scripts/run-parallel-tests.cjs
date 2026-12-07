"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { performance } = require("node:perf_hooks");

const ROOT = path.resolve(__dirname, "..");
const WORKERS = Math.min(
  8,
  Math.max(1, Number(process.env.TEST_WORKERS) || 4)
);

const directories = [
  { name: "backend", dir: "backend/tests" },
  { name: "frontend", dir: "frontend/tests" }
];

function discover(dir) {
  if (!fs.existsSync(dir)) return [];

  return fs.readdirSync(dir, { withFileTypes: true })
    .flatMap(entry => {
      const full = path.join(dir, entry.name);

      if (entry.isDirectory()) return discover(full);
      if (!entry.isFile()) return [];

      if (!/\.(test|spec)\.(js|cjs|mjs)$/.test(entry.name)) {
        return [];
      }

      // Integration suites require separately managed fixtures.
      if (/\.integration\.test\./.test(entry.name)) {
        return [];
      }

      return [full];
    });
}

const jobs = directories.flatMap(group =>
  discover(path.join(ROOT, group.dir)).map(file => ({
    group: group.name,
    cwd: path.join(ROOT, group.name),
    file: path.relative(
      path.join(ROOT, group.name),
      file
    )
  }))
);

if (!jobs.length) {
  console.error("No parallel-safe test files discovered.");
  process.exit(1);
}

const logDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "tulinkup-qa-")
);

const results = [];
let nextJob = 0;
let finished = 0;

const started = performance.now();

console.log("=== TULINKUP PARALLEL TEST RUNNER ===");
console.log("Discovered:", jobs.length);
console.log("Workers:", WORKERS);
console.log("Integration tests excluded.");
console.log("Logs:", logDir);
console.log("");

function run(job) {
  return new Promise(resolve => {
    const logName = `${job.group}-${path.basename(job.file)}.log`;
    const logPath = path.join(logDir, logName);
    const log = fs.createWriteStream(logPath);

    const proc = spawn(
      process.execPath,
      ["--test", job.file],
      {
        cwd: job.cwd,
        env: {
          ...process.env,
          NODE_ENV: "test"
        },
        stdio: ["ignore", "pipe", "pipe"]
      }
    );

    proc.stdout.pipe(log);
    proc.stderr.pipe(log);

    proc.on("error", error => {
      log.end();
      resolve({
        ...job,
        status: "ERROR",
        error: error.message,
        logPath
      });
    });

    proc.on("close", code => {
      log.end();

      resolve({
        ...job,
        status: code === 0 ? "PASS" : "FAIL",
        exitCode: code,
        logPath
      });
    });
  });
}

async function worker() {
  while (nextJob < jobs.length) {
    const job = jobs[nextJob++];
    const result = await run(job);

    results.push(result);
    finished++;

    console.log(
      `[${finished}/${jobs.length}] ${result.status} ` +
      `${result.group}/${result.file}`
    );
  }
}

async function main() {
  await Promise.all(
    Array.from(
      { length: Math.min(WORKERS, jobs.length) },
      () => worker()
    )
  );

  const elapsed = (
    (performance.now() - started) / 1000
  ).toFixed(2);

  const passed = results.filter(r => r.status === "PASS").length;
  const failed = results.filter(r => r.status !== "PASS").length;

  const report = {
    date: new Date().toISOString(),
    workers: WORKERS,
    elapsedSeconds: Number(elapsed),
    discovered: jobs.length,
    passed,
    failed,
    results
  };

  fs.writeFileSync(
    path.join(logDir, "summary.json"),
    JSON.stringify(report, null, 2)
  );

  console.log("");
  console.log("=== FINAL QA SUMMARY ===");
  console.log("Discovered:", jobs.length);
  console.log("Passed:", passed);
  console.log("Failed:", failed);
  console.log("Duration:", elapsed, "seconds");
  console.log("Reports:", logDir);

  if (failed) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
