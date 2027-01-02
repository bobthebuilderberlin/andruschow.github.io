#!/usr/bin/env node
/*
 * Renders <site dir>/index.html to a single-page PDF that looks like the web
 * page on screen (not like its print stylesheet), using the locally installed
 * Chrome. Text stays selectable and links stay clickable. No npm packages.
 *
 *   node scripts/generate-pdf.js [site dir] [output file]
 *
 * Set CHROME_PATH if Chrome is not in one of the usual places.
 */
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SITE = path.resolve(process.argv[2] || path.join(ROOT, "docs"));
const OUTPUT = path.resolve(
  process.argv[3] || path.join(ROOT, "docs", "robert_andruschow_resume.pdf")
);

// Browser window width in CSS pixels that the page is laid out for. Must stay
// above the "lg" breakpoint (1079.5px) in tailwind.config.js to get the desktop
// layout. The PDF itself is narrower, see fitToCard.
const WIDTH = 1089;
const TIMEOUT_MS = 60000;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    path.join(os.homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ];
  const found = candidates.find((p) => p && fs.existsSync(p));
  if (!found) throw new Error("Chrome not found. Install it or set CHROME_PATH.");
  return found;
}

// The page uses absolute URLs such as /fonts/..., so it needs a web server.
function serve(dir) {
  const server = http.createServer((req, res) => {
    let file;
    try {
      file = path.join(dir, decodeURIComponent(req.url.split("?")[0]));
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (file.endsWith(path.sep)) file += "index.html";
    if (!file.startsWith(dir + path.sep) || !fs.existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
    });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

// Minimal DevTools Protocol client: null-terminated JSON over fds 3 and 4.
function connect(chrome) {
  const pending = new Map();
  const listeners = [];
  let nextId = 0;
  let chunks = [];

  chrome.stdio[4].on("data", (data) => {
    let end;
    while ((end = data.indexOf(0)) !== -1) {
      chunks.push(data.subarray(0, end));
      const message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      chunks = [];
      data = data.subarray(end + 1);
      if (message.id) {
        const { resolve, reject, method } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) reject(new Error(`${method}: ${message.error.message}`));
        else resolve(message.result);
      } else {
        listeners.forEach((listener) => listener(message));
      }
    }
    chunks.push(data);
  });
  chrome.stdio[3].on("error", () => {}); // reported through "exit" below

  return {
    on: (listener) => listeners.push(listener),
    send: (method, params = {}, sessionId) =>
      new Promise((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, { resolve, reject, method });
        chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
      }),
  };
}

// Runs in the page. Freezes the media queries as they apply now, so that the
// desktop layout survives a narrower page, and returns the page width that makes
// the margins left and right of the CV as wide as the one above it.
function fitToCard() {
  const freeze = (rules) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule)
        rule.media.mediaText = matchMedia(rule.media.mediaText).matches ? "all" : "not all";
      if (rule.cssRules) freeze(rule.cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    // Sheets from other sites (fonts, icons) can't be read, and don't need it.
    if (sheet.href && new URL(sheet.href).origin !== location.origin) continue;
    freeze(sheet.cssRules);
  }
  const card = document.querySelector(".page").getBoundingClientRect();
  // Chrome prints at 300 dpi. Only multiples of 8px fit that exactly, any other
  // width leaves a thin white line at the right edge.
  return Math.round((card.width + 2 * card.top) / 8) * 8;
}

async function render(browser, url) {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);

  const requests = new Map();
  const problems = [];
  const loaded = new Promise((resolve) => {
    browser.on(({ method, params }) => {
      if (method === "Network.requestWillBeSent") requests.set(params.requestId, params.request.url);
      if (method === "Network.loadingFailed" && !params.canceled)
        problems.push(`${requests.get(params.requestId)} (${params.errorText})`);
      if (method === "Network.responseReceived" && params.response.status >= 400)
        problems.push(`${params.response.url} (HTTP ${params.response.status})`);
      if (method === "Page.loadEventFired") resolve();
    });
  });

  await send("Network.enable");
  await send("Page.enable");
  await send("Emulation.setEmulatedMedia", { media: "screen" });
  const setWidth = (width) =>
    send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: false,
    });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };

  await setWidth(WIDTH);
  await send("Page.navigate", { url });
  await loaded;

  const width = await evaluate(`(${fitToCard})()`);
  // The download button makes no sense in the downloaded file, and the footer
  // with the legal notice belongs to the website, not to the CV.
  await evaluate(
    `document.querySelectorAll("a[download], [data-pdf-hide]").forEach((a) => { a.style.display = "none"; })`
  );
  await setWidth(width);
  const height = await evaluate(
    "document.fonts.ready.then(() => Math.ceil(document.documentElement.getBoundingClientRect().height))"
  );
  // A missing font or icon set would silently change the look of the PDF.
  if (problems.length) throw new Error("Could not load:\n  " + problems.join("\n  "));

  const { data } = await send("Page.printToPDF", {
    printBackground: true,
    paperWidth: width / 96,
    paperHeight: (height + 1) / 96, // +1px: rounding must not add a page
    marginTop: 0,
    marginBottom: 0,
    marginLeft: 0,
    marginRight: 0,
  });
  const pdf = Buffer.from(data, "base64");
  const pages = (pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) || []).length;
  if (pages !== 1) throw new Error(`Expected a PDF with 1 page, got ${pages}.`);
  return pdf;
}

async function main() {
  const executable = findChrome();
  const server = await serve(SITE);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "resume-pdf-"));
  const chrome = spawn(
    executable,
    [
      "--headless",
      "--remote-debugging-pipe",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "--disable-background-networking",
      "--disable-component-update",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] }
  );
  const exited = new Promise((resolve) => {
    chrome.on("exit", resolve);
    chrome.on("error", resolve);
  });
  let timer;
  const browser = connect(chrome);
  try {
    const pdf = await Promise.race([
      render(browser, `http://127.0.0.1:${server.address().port}/`),
      exited.then(() => {
        throw new Error("Chrome quit unexpectedly.");
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timed out.")), TIMEOUT_MS);
      }),
    ]);
    fs.writeFileSync(OUTPUT, pdf);
    console.log(`Generated ${path.relative(process.cwd(), OUTPUT)} (${Math.round(pdf.length / 1024)} KB)`);
  } finally {
    clearTimeout(timer);
    browser.send("Browser.close").catch(() => {});
    const kill = setTimeout(() => chrome.kill("SIGKILL"), 5000); // in case it hangs
    await exited;
    clearTimeout(kill);
    server.close();
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // Chrome helpers may still be writing. A leftover temp folder is harmless.
    }
  }
}

main().catch((error) => {
  console.error(`PDF generation failed: ${error.message}`);
  process.exit(1);
});
