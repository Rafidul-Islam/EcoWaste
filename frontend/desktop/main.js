// EcoWaste desktop app: the full web app (users and officers) in an Electron
// window. It loads the Next.js frontend, so there is no duplicated UI or
// logic; when the local servers are not running it starts them itself.
//
//   npm start                 open the app (home page)
//   npm run start:officer     open straight on the officer dashboard
//   APP_URL=https://...       use a deployed frontend instead of localhost
//   AUTO_START=0              never start local servers

const { app, BrowserWindow, Menu, shell } = require("electron");
const path = require("node:path");

const servers = require("./servers");

const APP_URL = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
const APP_ORIGIN = new URL(APP_URL).origin;
const START_PATH = process.argv.includes("--officer") ? "/officer/dashboard" : "/";
const AUTO_START = process.env.AUTO_START !== "0";

let win = null;
let booting = false;

function logDir() {
  return path.join(app.getPath("userData"), "logs");
}

function go(route) {
  if (win) win.loadURL(`${APP_URL}${route}`);
}

function showStatus(mode, message) {
  if (win) win.loadFile(path.join(__dirname, "status.html"), { query: { mode, msg: message } });
}

async function boot() {
  if (booting) return;
  booting = true;
  showStatus("loading", "Connecting to EcoWaste…");
  try {
    if (!(await servers.isUp(`${APP_URL}/api/health`))) {
      if (!AUTO_START || !servers.canAutoStart(APP_URL)) {
        throw new Error(
          `EcoWaste is not reachable at ${APP_URL}.\n\nStart the backend and the frontend (for example with ./run.sh), then click Retry.`,
        );
      }
      await servers.start({
        appUrl: APP_URL,
        logDir: logDir(),
        onStatus: (message) => showStatus("loading", message),
      });
    }
    await win.loadURL(`${APP_URL}${START_PATH}`);
  } catch (error) {
    showStatus("error", error.message);
  } finally {
    booting = false;
  }
}

function isAppUrl(url) {
  try {
    return new URL(url).origin === APP_ORIGIN;
  } catch {
    return false;
  }
}

function openExternal(url) {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
}

function goBack() {
  const history = win.webContents.navigationHistory;
  if (history.canGoBack()) history.goBack();
}

function goForward() {
  const history = win.webContents.navigationHistory;
  if (history.canGoForward()) history.goForward();
}

function createMenu() {
  const template = [
    {
      label: "File",
      submenu: [
        { label: "Home", accelerator: "CmdOrCtrl+H", click: () => go("/") },
        { type: "separator" },
        process.platform === "darwin" ? { role: "close" } : { role: "quit" },
      ],
    },
    {
      label: "Go",
      submenu: [
        { label: "Marketplace", accelerator: "CmdOrCtrl+1", click: () => go("/marketplace") },
        { label: "New lot", accelerator: "CmdOrCtrl+N", click: () => go("/lots/new") },
        { label: "My lots", accelerator: "CmdOrCtrl+2", click: () => go("/my-lots") },
        { label: "My orders", accelerator: "CmdOrCtrl+3", click: () => go("/my-orders") },
        { label: "Profile", accelerator: "CmdOrCtrl+4", click: () => go("/profile") },
        { type: "separator" },
        { label: "Back", accelerator: "Alt+Left", click: goBack },
        { label: "Forward", accelerator: "Alt+Right", click: goForward },
      ],
    },
    {
      label: "Officer",
      submenu: [
        { label: "Dashboard", accelerator: "CmdOrCtrl+Shift+1", click: () => go("/officer/dashboard") },
        { label: "Users", accelerator: "CmdOrCtrl+Shift+2", click: () => go("/officer/users") },
        { label: "Lots", accelerator: "CmdOrCtrl+Shift+3", click: () => go("/officer/lots") },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        { role: "toggleDevTools" },
      ],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "close" }],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "Open This Page in Browser",
          click: () => {
            const url = win.webContents.getURL();
            openExternal(isAppUrl(url) ? url : APP_URL);
          },
        },
        { label: "API Health Check", click: () => openExternal(`${APP_URL}/api/health`) },
        { label: "Open Server Logs Folder", click: () => shell.openPath(logDir()) },
      ],
    },
  ];

  if (process.platform === "darwin") {
    template.unshift({ role: "appMenu" });
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 820,
    minHeight: 600,
    title: "EcoWaste",
    backgroundColor: "#fafaf9",
    webPreferences: {
      // A thin shell over the web app: no Node.js in the page.
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  // Keep the window title stable instead of each page's <title>.
  win.on("page-title-updated", (event) => event.preventDefault());

  // Links that open a new window, and navigation away from the app,
  // go to the system browser instead of inside the desktop window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) {
      win.loadURL(url);
    } else {
      openExternal(url);
    }
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith("file:") || isAppUrl(url)) return;
    event.preventDefault();
    openExternal(url);
  });

  // The Retry button on the status page sets location.hash = "retry".
  win.webContents.on("did-navigate-in-page", (_event, url) => {
    if (url.startsWith("file:") && url.endsWith("#retry")) boot();
  });

  win.on("closed", () => {
    win = null;
  });

  boot();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    createMenu();
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  // Stop the servers this app started (never ones that were already running).
  let stopping = false;
  app.on("will-quit", (event) => {
    if (stopping || !servers.startedAny()) return;
    event.preventDefault();
    stopping = true;
    servers.stopAll().finally(() => app.exit(0));
  });
}
