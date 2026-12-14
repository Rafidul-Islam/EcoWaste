// Starts and stops the EcoWaste backend (Express :4000) and frontend
// (Next.js :3000) for the desktop app when they are not already running.
// Only processes started here are stopped on quit.

const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const BACKEND_DIR = path.join(REPO_ROOT, "backend");
const FRONTEND_DIR = path.join(REPO_ROOT, "frontend");
const BACKEND_URL = (process.env.BACKEND_URL || "http://localhost:4000").replace(/\/$/, "");
const IS_WINDOWS = process.platform === "win32";

const children = [];

async function isUp(url, timeoutMs = 2000) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return response.ok;
  } catch {
    return false;
  }
}

/** Auto-start only makes sense for a local URL inside a checked-out repo. */
function canAutoStart(appUrl) {
  const { hostname } = new URL(appUrl);
  const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname);
  return (
    local &&
    fs.existsSync(path.join(BACKEND_DIR, "package.json")) &&
    fs.existsSync(path.join(FRONTEND_DIR, "package.json"))
  );
}

function prepare(dir, name) {
  if (!fs.existsSync(path.join(dir, "node_modules"))) {
    throw new Error(
      `The ${name} dependencies are not installed. Run "npm install" in ${name}/ (or ./run.sh once), then click Retry.`,
    );
  }
  const env = path.join(dir, ".env");
  const example = path.join(dir, ".env.example");
  if (!fs.existsSync(env) && fs.existsSync(example)) {
    fs.copyFileSync(example, env);
  }
}

function startProcess(name, dir, logDir) {
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, `${name}.log`);
  const log = fs.createWriteStream(logFile, { flags: "w" });
  const tail = [];

  const options = {
    cwd: dir,
    detached: !IS_WINDOWS, // own process group, so the whole tree can be stopped
    env: { ...process.env, FORCE_COLOR: "0" },
    windowsHide: true,
  };
  // npm is npm.cmd on Windows, which needs a shell; pass one fixed string.
  const child = IS_WINDOWS
    ? spawn("npm run dev", { ...options, shell: true })
    : spawn("npm", ["run", "dev"], options);

  const record = (chunk) => {
    log.write(chunk);
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim()) tail.push(line);
    }
    tail.splice(0, Math.max(0, tail.length - 15));
  };
  child.stdout.on("data", record);
  child.stderr.on("data", record);

  const entry = { name, child, tail, logFile, exited: false };
  child.on("exit", (code) => {
    entry.exited = true;
    entry.exitCode = code;
    log.end();
  });
  children.push(entry);
  return entry;
}

async function waitFor(url, entry, seconds) {
  for (let i = 0; i < seconds; i += 1) {
    if (await isUp(url)) return;
    if (entry.exited) {
      throw new Error(
        `The ${entry.name} stopped while starting (exit code ${entry.exitCode}).\n\n` +
          `${entry.tail.join("\n")}\n\nFull log: ${entry.logFile}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(
    `The ${entry.name} did not respond at ${url} within ${seconds} seconds.\n\nFull log: ${entry.logFile}`,
  );
}

/** Starts whichever app is not running yet: backend first, then frontend. */
async function start({ appUrl, logDir, onStatus }) {
  if (!(await isUp(`${BACKEND_URL}/api/health`))) {
    prepare(BACKEND_DIR, "backend");
    onStatus("Starting the API server…");
    const backend = startProcess("backend", BACKEND_DIR, logDir);
    await waitFor(`${BACKEND_URL}/api/health`, backend, 60);
  }

  // The frontend's /api/health goes through its rewrite to the backend.
  if (!(await isUp(`${appUrl}/api/health`))) {
    prepare(FRONTEND_DIR, "frontend");
    onStatus("Starting the web interface (first start can take a minute)…");
    const frontend = startProcess("frontend", FRONTEND_DIR, logDir);
    await waitFor(`${appUrl}/api/health`, frontend, 180);
  }
}

function killTree(child) {
  return new Promise((resolve) => {
    if (IS_WINDOWS) {
      execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], () => resolve());
    } else {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        // already gone
      }
      resolve();
    }
  });
}

/** Stops only the processes this app started. */
async function stopAll() {
  const running = children.filter((entry) => !entry.exited);
  children.length = 0;
  await Promise.all(running.map((entry) => killTree(entry.child)));
}

function startedAny() {
  return children.some((entry) => !entry.exited);
}

module.exports = { isUp, canAutoStart, start, stopAll, startedAny };
