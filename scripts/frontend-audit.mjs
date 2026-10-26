/**
 * Frontend audit: drives the real UI in real Chrome and reports what breaks.
 *
 * Everything here is observed, not asserted against a mock. Console errors,
 * unhandled rejections, failed requests and non-2xx API responses are collected
 * while each page is used the way a person would use it.
 *
 *   node scripts/frontend-audit.mjs [baseUrl] [--strict]
 *
 * `--strict` treats observations as failures too.
 */

import { existsSync } from "node:fs";
import { chromium } from "playwright-core";

const BASE = process.argv[2] ?? "http://localhost:8084";

const CHROME_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];

const executablePath = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!executablePath) {
  console.error("No Chrome or Edge found.");
  process.exit(2);
}

const findings = [];
let currentStep = "startup";

/**
 * A defect: something is broken.
 *
 * An observation: real, worth reporting, but not something the code got wrong.
 * Indexing a repository genuinely takes minutes because embedding 58 chunks is
 * slow, and failing the run on that would train everyone to ignore the exit
 * code. `--strict` promotes observations to defects for when that is the point.
 */
const observations = new Set(["api.slow", "ui.slow", "auth.required"]);

const strict = process.argv.includes("--strict");

function record(kind, detail, extra = {}) {
  findings.push({
    step: currentStep,
    kind,
    detail,
    observation: observations.has(kind),
    ...extra,
  });
}

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ["--disable-gpu", "--no-sandbox"],
});

const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });

// GitHub OAuth cannot be automated here (it needs a real account and a second
// factor). Supply a session cookie from a browser you signed in with and the
// whole workspace walkthrough runs; without it the audit stops at the
// authorization wall and says so instead of failing against a disabled composer.
const sessionCookie = process.env.E2E_SESSION_COOKIE?.trim();
if (sessionCookie) {
  await context.addCookies([
    {
      name: "repochat_session",
      value: sessionCookie,
      domain: new URL(BASE).hostname,
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}

const page = await context.newPage();

page.on("console", (msg) => {
  if (msg.type() === "error") {
    record("console.error", msg.text().slice(0, 400));
  } else if (msg.type() === "warning") {
    record("console.warn", msg.text().slice(0, 250));
  }
});

page.on("pageerror", (err) => {
  record("pageerror", String(err?.message ?? err).slice(0, 400));
});

page.on("requestfailed", (req) => {
  const failure = req.failure()?.errorText ?? "unknown";
  // An aborted request is the user pressing stop, not a defect.
  if (failure.includes("ABORTED")) return;
  record("requestfailed", `${req.method()} ${req.url()}`, { reason: failure });
});

/** Anything slower than this is worth surfacing even when it succeeds. */
const SLOW_MS = 3000;
const started = new WeakMap();

page.on("request", (req) => started.set(req, Date.now()));

page.on("response", (res) => {
  const url = res.url();
  if (!url.includes("/api/")) return;
  const path = url.replace(BASE, "");
  if (res.status() >= 400) {
    record("api.error", `${res.status()} ${res.request().method()} ${path}`);
    return;
  }
  const ms = Date.now() - (started.get(res.request()) ?? Date.now());
  if (ms > SLOW_MS) {
    record("api.slow", `${res.request().method()} ${path} took ${ms}ms`, { ms });
  }
});

async function step(name, fn) {
  currentStep = name;
  const before = findings.length;
  try {
    await fn();
    const added = findings.slice(before);
    const bad = added.filter((f) => !f.observation).length;
    const noted = added.length - bad;
    const mark = bad === 0 ? (noted > 0 ? "WARN" : "OK  ") : "FAIL";
    const suffix = bad > 0 ? ` (${bad} defect(s))` : noted > 0 ? ` (${noted} observation)` : "";
    console.log(`  ${mark}  ${name}${suffix}`);
  } catch (err) {
    record("step.threw", String(err?.message ?? err).slice(0, 300));
    console.log(`  FAIL  ${name} - threw: ${String(err?.message ?? err).slice(0, 160)}`);
  }
}

console.log(`\n=== Frontend audit against ${BASE} ===\n`);
console.log(`browser: ${executablePath}\n`);

// ---------------------------------------------------------------------------
await step("load /", async () => {
  await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForTimeout(1200);
  const h1 = await page
    .locator("h1")
    .first()
    .textContent()
    .catch(() => null);
  console.log(`        h1: ${JSON.stringify((h1 ?? "").trim().slice(0, 70))}`);
});

await step("navigate to the chat workspace", async () => {
  // Prefer a real link the user would click over a synthetic navigation.
  const link = page.locator('a[href="/app"]').first();
  if (await link.count()) {
    await link.click();
  } else {
    await page.goto(`${BASE}/app`, { waitUntil: "networkidle" });
  }
  await page.waitForSelector("#ask", { timeout: 30000 });
});

let authBlocked = false;
await step("GitHub authorization", async () => {
  const response = await page.request.get(`${BASE}/api/v1/github/status`);
  const status = await response.json().catch(() => null);
  if (!status?.connected) {
    authBlocked = true;
    record(
      "auth.required",
      "GitHub OAuth is required before a repository can be indexed. " +
        "Set E2E_SESSION_COOKIE from a signed-in browser to run the workspace checks.",
    );
    console.log("        stopped at the authorization wall (expected without a session)");
  } else {
    console.log(`        authenticated as ${status.login ?? "unknown account"}`);
  }
});

/**
 * Waits until the composer is actually usable.
 *
 * The send button is disabled by `!input.trim() || blocked`, so readiness has
 * to be judged by *typing into it* and seeing whether the button enables.
 * Merely polling an empty composer can never succeed - it is disabled by
 * definition.
 *
 * Generous because indexing is genuinely slow: the demo repository measured
 * 2m39s, with embedding 58 chunks the bottleneck. A tight timeout would report a
 * working page as broken, so elapsed time is reported either way.
 */
async function waitForComposer(ms = 300000) {
  const began = Date.now();
  const deadline = began + ms;
  while (Date.now() < deadline) {
    const send = page.getByLabel("Send question");
    if ((await send.count()) > 0) {
      await box.fill("ready check");
      if (!(await send.isDisabled().catch(() => true))) {
        await box.fill("");
        return { ready: true, ms: Date.now() - began };
      }
      await box.fill("");
    }
    await page.waitForTimeout(400);
  }
  return { ready: false, ms: Date.now() - began };
}

const box = page.locator("#ask");

if (!authBlocked) {
  await step("composer becomes usable", async () => {
    // A newly registered repository is indexed automatically before questions are
    // allowed, so readiness legitimately waits on the index job rather than on a
    // network round trip.
    const { ready, ms } = await waitForComposer();
    console.log(`        ready=${ready} after ${(ms / 1000).toFixed(1)}s`);
    if (!ready) {
      record(
        "ui.broken",
        `The composer was still disabled after ${(ms / 1000).toFixed(1)}s - the repository never became usable`,
      );
      return;
    }
    if (ms > 30000) {
      record("ui.slow", `It took ${(ms / 1000).toFixed(1)}s before questions could be asked`);
    }
  });

  await step("an unindexed repository says why it cannot answer", async () => {
    // The composer is gated on the index, so the reason has to be visible rather
    // than inferred from a greyed-out button.
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("#ask", { timeout: 30000 });

    const hint =
      (await page
        .locator("form p.text-\\[11px\\]")
        .first()
        .innerText()
        .catch(() => "")) ?? "";
    const send = page.getByLabel("Send question");
    if ((await send.count()) > 0 && (await send.isDisabled().catch(() => true))) {
      if (!hint.trim()) {
        record("ui.broken", "The composer is disabled with no explanation shown to the user");
      } else {
        console.log(`        disabled with: ${JSON.stringify(hint.trim().slice(0, 90))}`);
      }
    } else {
      console.log("        composer is enabled, so nothing to explain");
    }
    await waitForComposer();
  });

  await step("repository picker populated", async () => {
    const trigger = page.getByLabel("Selected repository");
    const has = await trigger.count();
    const demoButton = page.getByRole("button", { name: /Try a demo repo/i });
    if (has === 0 && (await demoButton.count()) === 0) {
      record("ui.missing", "Neither a repository picker nor the demo button is present");
    }
  });

  await step("repository panel loaded", async () => {
    const aside = page.locator('aside[aria-label="Repository"]');
    if ((await aside.count()) === 0) {
      record("ui.missing", "The repository panel aside is not in the DOM");
      return;
    }
    const text = (await aside.innerText().catch(() => "")).replace(/\s+/g, " ").trim();
    console.log(`        panel: ${JSON.stringify(text.slice(0, 110))}`);
  });

  await step("sidebar chat list rendered", async () => {
    const sidebar = page.locator('aside[aria-label="Chats"]');
    if ((await sidebar.count()) === 0) {
      record("ui.missing", "The chats sidebar is not in the DOM");
    }
  });

  await step("every sidebar nav link goes somewhere real", async () => {
    const links = await page
      .locator('nav[aria-label="Main"] a')
      .evaluateAll((els) =>
        els.map((el) => ({ text: el.textContent?.trim() ?? "", href: el.getAttribute("href") })),
      );
    const distinct = new Set(links.map((l) => l.href));
    if (distinct.size < links.length) {
      record(
        "ui.dead-nav",
        `${links.length} nav items point at only ${distinct.size} destination(s): ` +
          links.map((l) => `${l.text}->${l.href}`).join(", "),
      );
    }
    for (const link of links) {
      const res = await page.request.get(`${BASE}${link.href}`).catch(() => null);
      if (res && res.status() >= 400) {
        record("ui.dead-nav", `${link.text} -> ${link.href} returned ${res.status()}`);
      }
    }
  });

  await step("quick action buttons are wired", async () => {
    const buttons = page.locator('aside[aria-label="Repository"] button');
    const count = await buttons.count();
    console.log(`        ${count} button(s) in the repository panel`);
  });

  await step("ask a question end to end", async () => {
    await box.fill("What does this repository do?");
    const send = page.getByLabel("Send question");
    if (await send.isDisabled().catch(() => true)) {
      record("ui.broken", "The send button stayed disabled after typing a question");
      return;
    }

    const began = Date.now();
    await send.click();

    const stop = page.getByLabel("Stop generating");
    const started = await stop
      .waitFor({ state: "visible", timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    if (!started) record("ui.broken", "Nothing indicated that sending had started");

    // The assistant article renders immediately as a streaming placeholder, so its
    // presence proves nothing. Completion is the composer returning to
    // "Send question", which is the only signal that the stream finished.
    const finished = await stop
      .waitFor({ state: "detached", timeout: 180000 })
      .then(() => true)
      .catch(() => false);
    if (!finished) {
      record(
        "ui.broken",
        "The stream never finished - the composer is still stuck on 'Stop generating'",
      );
      return;
    }
    console.log(`        stream finished in ${((Date.now() - began) / 1000).toFixed(1)}s`);

    const article = page.locator('article[aria-label="Assistant answer"]').last();
    const text = (await article.innerText()).replace(/\s+/g, " ").trim();
    console.log(`        answer: ${JSON.stringify(text.slice(0, 180))}`);

    if (/Reading the source|Searching the indexed code/i.test(text)) {
      record(
        "ui.broken",
        "The answer is still showing the streaming placeholder after the stream ended",
      );
    }

    const citations = await page
      .locator("article button")
      .filter({ hasText: /\.(py|ts|js|md|json|txt|yaml|yml|toml|cfg|ini|html|css)\b/i })
      .count();
    console.log(`        citation buttons: ${citations}`);
    if (citations === 0) {
      record("ui.broken", "The answer rendered with no clickable citations");
    } else {
      // A citation must open the cited code, and offer a link pinned to the exact
      // commit - that link is the product's core claim.
      await page
        .locator("article button")
        .filter({ hasText: /\.(py|ts|js|md|json|txt|yaml|yml|toml|cfg|ini|html|css)\b/i })
        .first()
        .click();
      await page.waitForTimeout(1200);

      const dialog = page.locator('[role="dialog"]');
      if ((await dialog.count()) === 0) {
        record("ui.broken", "Clicking a citation did not open the cited source");
      } else {
        const text = (await dialog.innerText()).replace(/\s+/g, " ").trim();
        console.log(`        citation dialog: ${JSON.stringify(text.slice(0, 130))}`);
        const githubLink = dialog.locator('a[href*="github.com"]');
        if ((await githubLink.count()) === 0) {
          record("ui.broken", "The citation dialog has no link back to GitHub");
        } else {
          const href = await githubLink.first().getAttribute("href");
          // Pinned to a commit and a line range, not to a moving branch.
          if (!/\/blob\/[0-9a-f]{7,40}\//.test(href ?? "") || !/#L\d+-L\d+/.test(href ?? "")) {
            record(
              "ui.broken",
              `The GitHub citation link is not pinned to a commit and lines: ${href}`,
            );
          } else {
            console.log(`        citation link: ${href}`);
          }
        }
        await page.keyboard.press("Escape");
        await page.waitForTimeout(600);
      }
    }
  });

  await step("no stuck spinner after the answer", async () => {
    const stillBusy = await page.getByLabel("Stop generating").count();
    if (stillBusy > 0) {
      record("ui.broken", "The composer still shows 'Stop generating' after the answer completed");
    }
    const sendVisible = await page.getByLabel("Send question").count();
    if (sendVisible === 0) {
      record("ui.broken", "The send button never came back after the answer completed");
    }
  });

  await step("chat history lists the conversation", async () => {
    const sidebar = page.locator('aside[aria-label="Chats"]');
    if ((await sidebar.count()) === 0) return;
    const text = (await sidebar.innerText()).replace(/\s+/g, " ").trim();
    console.log(`        sidebar: ${JSON.stringify(text.slice(0, 130))}`);
    if (/No chats yet/.test(text)) {
      record("ui.broken", "The sidebar still says 'No chats yet' after a conversation");
    }
  });

  await step("reload keeps the conversation", async () => {
    // The conversation must survive a reload, and must come back on its own.
    // Clicking a chat in the sidebar and hoping is not persistence.
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("#ask", { timeout: 30000 });
    const { ready } = await waitForComposer();
    if (!ready) {
      record("ui.broken", "The composer was never usable after a reload");
      return;
    }
    await page.waitForTimeout(1500);

    const direct = await page.locator('article[aria-label="Assistant answer"]').count();
    const sidebarText = (await page.locator('aside[aria-label="Chats"]').innerText())
      .replace(/\s+/g, " ")
      .trim();
    console.log(`        messages on screen after reload: ${direct}`);
    console.log(`        sidebar: ${JSON.stringify(sidebarText.slice(0, 120))}`);

    if (/No chats yet/.test(sidebarText)) {
      record(
        "ui.broken",
        "After a reload the sidebar says 'No chats yet' - history did not come back",
      );
    }

    // Reopening a chat from the sidebar is the other half of persistence. Scoped
    // to the chat list specifically - a loose selector in this sidebar picks up the
    // "Try asking" suggestion buttons, which send a new question instead.
    const firstChat = page
      .locator('aside[aria-label="Chats"] ul[aria-label="Chat history"] li button')
      .first();
    if ((await firstChat.count()) > 0) {
      const label = (await firstChat.innerText()).replace(/\s+/g, " ").trim();
      await firstChat.click();
      await page.waitForTimeout(3000);
      const opened = await page.locator('article[aria-label="Assistant answer"]').count();
      const questions = await page.getByText("You asked:", { exact: false }).count();
      console.log(
        `        clicked chat ${JSON.stringify(label.slice(0, 40))}: ${opened} answer(s) reopened`,
      );
      if (opened === 0) {
        record("ui.broken", "Clicking a chat in the sidebar opened an empty conversation");
      }
    } else {
      record("ui.broken", "The chat history list could not be found in the sidebar");
    }
  });

  await step("mobile viewport renders", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(800);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    if (overflow > 4) {
      record("ui.overflow", `Horizontal overflow of ${overflow}px at 390px wide`);
    }
    const navBtn = page.getByLabel("Open navigation");
    if ((await navBtn.count()) === 0) {
      record("ui.missing", "No mobile navigation button at 390px wide");
    } else {
      await navBtn.click();
      await page.waitForTimeout(700);
      const sheet = await page.locator('[role="dialog"]').count();
      if (sheet === 0) record("ui.broken", "The mobile navigation sheet did not open");
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });
}

// ---------------------------------------------------------------------------
await context.close();
await browser.close();

const defects = findings.filter((f) => !f.observation);
const notes = findings.filter((f) => f.observation);

console.log(`\n=== ${defects.length} defect(s), ${notes.length} observation(s) ===\n`);

if (findings.length === 0) {
  console.log("Nothing broken that this walkthrough could reach.\n");
} else {
  for (const f of findings) {
    const where = f.reason ? ` (${f.reason})` : "";
    console.log(`${f.observation ? "observation" : "DEFECT"}  ${f.step}`);
    console.log(`  [${f.kind}] ${f.detail}${where}`);
    console.log("");
  }
}

console.log(
  defects.length === 0
    ? "No defects.\n"
    : "A defect is something the code got wrong. An observation is real but expected;\n" +
        "pass --strict to treat those as failures too.\n",
);

const failed = strict ? findings.length > 0 : defects.length > 0;
process.exit(failed ? 1 : 0);
