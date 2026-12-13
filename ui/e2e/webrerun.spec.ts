import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

const demo = "http://localhost:8090";
const ingest = process.env.WR_TEST_INGEST_URL ?? "http://localhost:8080";
const adminEmail = process.env.WR_TEST_ADMIN_EMAIL;
const adminPassword = process.env.WR_TEST_ADMIN_PASSWORD;
const nextEmail = process.env.WR_TEST_NEXT_EMAIL;
const nextPassword = process.env.WR_TEST_NEXT_PASSWORD;

/** The replay events API for a /sessions/{project}/{sid} page path. */
const eventsPath = (replayPath: string) => replayPath.replace("/sessions/", "/api/sessions/") + "/events";

function compose(service: string, command: string) {
  return execFileSync("docker", [
    "compose", "--env-file", "deploy/.env.test",
    "-p", process.env.WR_TEST_COMPOSE_PROJECT ?? "webrerun-verification",
    "exec", "-T", service, "sh", "-ec", command,
  ], { cwd: resolve(".."), encoding: "utf8", timeout: 10_000 });
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  return page.waitForURL(/\/sessions/, { timeout: 5000 }).then(() => true, () => false);
}

async function login(page: Page, email: string, password: string) {
  expect(await signIn(page, email, password), "sign in as " + email).toBe(true);
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.context().cookies()).map((cookie) => cookie.name)).not.toContain("wr_session");
}

/** Team page: the Add member dialog. */
async function addMember(page: Page, email: string, password: string, role: "Owner" | "Admin" | "Viewer", project?: string) {
  await page.getByRole("button", { name: "Add member" }).click();
  const dialog = page.getByRole("dialog", { name: "Add member" });
  await dialog.getByLabel("Email", { exact: true }).fill(email);
  await dialog.getByLabel("First password").fill(password);
  await dialog.getByRole("radio", { name: new RegExp("^" + role) }).check();
  if (project) await dialog.getByRole("checkbox", { name: project, exact: true }).check();
  await dialog.getByRole("button", { name: "Add member" }).click();
  await expect(dialog).toHaveCount(0);
}

/** Team page: an item from a member row's ⋯ menu. */
async function memberAction(page: Page, row: Locator, action: string) {
  await row.getByRole("button", { name: "Member actions" }).click();
  await page.getByRole("menuitem", { name: action }).click();
}

async function changePassword(page: Page, current: string, password: string) {
  await page.goto("/settings");
  await page.getByLabel("Current password").fill(current);
  await page.getByLabel("New password").fill(password);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Password changed." })).toBeVisible();
}

async function sessionID(page: Page, key: string) {
  await expect.poll(() => page.evaluate((key) => sessionStorage.getItem("wr_tab:" + key), key)).toMatch(/[a-f0-9]{32}/);
  return page.evaluate((key) => JSON.parse(sessionStorage.getItem("wr_tab:" + key) ?? "null") as string, key);
}

test("records, replays, rotates, and administers sessions in Chromium", async ({ browser, page }, testInfo) => {
  test.skip(!adminEmail || !adminPassword || !nextEmail || !nextPassword, "Set the four test admin variables in deploy/.env.test.");
  if (!adminEmail || !adminPassword || !nextEmail || !nextPassword) return;
  page.on("dialog", (dialog) => dialog.accept());

  await test.step("initial setup and login", async () => {
    await page.goto("/setup");
    if (await page.getByRole("heading", { name: "Set up WebRerun" }).isVisible()) {
      await page.getByLabel("Email address").fill(adminEmail);
      await page.getByLabel("Password", { exact: true }).fill(adminPassword);
      await page.getByRole("button", { name: "Create owner account" }).click();
      // Setup signs the new owner in.
      await expect(page).toHaveURL(/\/sessions$/);
    }
    if (!(await signIn(page, adminEmail, adminPassword))) {
      // A finished run leaves the second account as the only owner. Bring the first owner back
      // instead of wiping the stack, so the test can run again on a stack people are using.
      await login(page, nextEmail, nextPassword);
      await page.goto("/admin#team");
      await addMember(page, adminEmail, adminPassword, "Owner");
      const owner = page.getByRole("listitem").filter({ hasText: adminEmail });
      await expect(owner.getByLabel("Role", { exact: true })).toContainText("Owner");
      await page.context().clearCookies();
      await login(page, adminEmail, adminPassword);
      await page.goto("/admin#team");
      const previous = page.getByRole("listitem").filter({ hasText: nextEmail });
      await memberAction(page, previous, "Remove member");
      await expect(previous).toHaveCount(0);
    }
    await expect(page.context().cookies()).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ name: "wr_session", httpOnly: true, sameSite: "Lax" })]));
  });

  await test.step("change the password, sign out, and sign in with the new one", async () => {
    const changed = adminPassword + "-changed";
    await changePassword(page, adminPassword, changed);
    await signOut(page);
    expect(await signIn(page, adminEmail, adminPassword), "the old password no longer works").toBe(false);
    await expect(page.getByRole("alert")).toContainText("wrong email or password");
    await login(page, adminEmail, changed);
    await changePassword(page, changed, adminPassword);
  });

  await test.step("add a passkey, sign in with it, and remove it", async () => {
    // Chromium's virtual authenticator stands in for a fingerprint reader on this page.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true },
    });
    // Adding a passkey needs a recent sign-in; the previous step just signed in.
    await page.goto("/settings");
    await page.getByLabel("Name for the new passkey").fill("Test authenticator");
    await page.getByRole("button", { name: "Add passkey" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Passkey “Test authenticator” added." })).toBeVisible();
    const passkeys = page.getByRole("list", { name: "Your passkeys" });
    await expect(passkeys.getByRole("listitem")).toHaveCount(1);
    await expect(passkeys).toContainText("Test authenticator");
    expect((await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials).toHaveLength(1);

    await signOut(page);
    await page.getByRole("button", { name: "Sign in with passkey" }).click();
    await expect(page).toHaveURL(/\/sessions$/);
    await expect(page.context().cookies()).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ name: "wr_session" })]));

    await page.goto("/settings");
    await page.getByRole("button", { name: "Remove Test authenticator" }).click();
    await expect(page.getByText("No passkeys yet.")).toBeVisible();
    // The authenticator still holds the credential, but the server no longer accepts it.
    await signOut(page);
    await page.getByRole("button", { name: "Sign in with passkey" }).click();
    await expect(page.getByRole("alert")).toContainText("passkey not accepted");
    await expect(page).toHaveURL(/\/login$/);
    await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
    await cdp.detach();
    await login(page, adminEmail, adminPassword);
  });

  let replayPage = "";
  const projectName = "Browser Demo " + Date.now();
  let key = "";
  await test.step("configure a recording project", async () => {
    await page.goto("/projects");
    await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
    const project = page.locator("#projects");
    // With no projects yet the page opens the new-project form itself and hides this button.
    const newProject = project.getByRole("button", { name: "New project" });
    if (await newProject.isVisible()) await newProject.click();
    await project.getByLabel("Project name").fill(projectName);
    for (const origin of [demo, ingest]) {
      await project.getByLabel("Allowed websites").fill(origin);
      await project.getByLabel("Allowed websites").press("Enter");
    }
    await project.getByRole("button", { name: "Create project" }).click();
    await expect(project.getByLabel("Project", { exact: true })).toContainText(projectName);
    await expect(project.getByRole("button", { name: "Hide install code" })).toBeVisible();
    const snippet = await project.locator("pre").first().textContent();
    key = snippet?.match(/data-key="([a-f0-9]{24})"/)?.[1] ?? "";
    expect(key).toMatch(/^[a-f0-9]{24}$/);
    await project.getByLabel("Compiled script URL").fill(demo + "/assets/demo.js");
    await project.getByLabel("Source map file").setInputFiles({
      name: "demo.js.map",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ version: 3, sources: ["src/demo.ts"], names: [], mappings: "AAIE" })),
    });
    await project.getByRole("button", { name: "Upload map" }).click();
    await expect(project.getByText("Source map saved.")).toBeVisible();
    const firstParty = await page.context().newPage();
    await firstParty.goto(ingest + "/");
    expect(await firstParty.evaluate(async (key) => (await fetch("/v1/config?k=" + key)).status, key)).toBe(200);
    await firstParty.close();
    await page.goto("/admin");
    await page.getByRole("tab", { name: "Workspace settings" }).click();
    await page.getByLabel("Idle timeout (minutes)").fill("1");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect.poll(() => page.getByLabel("Idle timeout (minutes)").inputValue()).toBe("1");
  });

  const recorded = await page.context().newPage();
  const demoURL = demo + "/?key=" + key + "&ingest=" + encodeURIComponent(ingest) + "&token=snapshot-url-secret";
  const startingTime = Date.now() - 95_000;
  await recorded.clock.install({ time: new Date(startingTime) });
  let sid = "";
  await test.step("record a user, browser errors, and interaction signals", async () => {
    await recorded.goto(demoURL);
    sid = await sessionID(recorded, key);
    await recorded.getByLabel("Masked input").fill("value-must-not-be-recorded");
    await recorded.getByRole("button", { name: "Identify visitor" }).click();
    await recorded.getByRole("button", { name: "Log an error" }).click();
    await recorded.getByRole("button", { name: "Make a failing request" }).click();
    await expect(recorded.getByText("Request returned 404")).toBeVisible();
    await recorded.getByRole("button", { name: "Change page" }).click();
    await recorded.getByRole("button", { name: "Track checkout" }).click();
    await recorded.clock.runFor(1600);
    await recorded.getByRole("button", { name: "Unresponsive action", exact: true }).click();
    await recorded.clock.runFor(1600);
    const retry = recorded.getByRole("button", { name: "Unresponsive retry", exact: true });
    for (let click = 0; click < 3; click++) {
      await retry.click();
      await recorded.clock.runFor(80);
    }
    await recorded.clock.runFor(11_000);
  });

  await test.step("show the recorded data in the overview", async () => {
    await page.getByRole("link", { name: "Overview", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
    await expect(page).toHaveURL(/localhost:\d+\/(\?.*)?$/);
    await expect(async () => {
      await page.reload();
      await expect(page.getByText(/Synthetic demo error/)).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 18_000 });
    for (const title of ["Sessions per day", "Recent sessions", "Browsers", "Most visited pages", "Storage"]) {
      await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("row").filter({ hasText: "Demo Visitor" })).toBeVisible();
    await page.getByRole("navigation", { name: "Reporting period" }).getByRole("link", { name: "24h" }).click();
    await expect(page).toHaveURL(/days=1(?:&|$)/);
    await expect(page.getByRole("row").filter({ hasText: "Demo Visitor" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("overview.png"), fullPage: true });
  });

  await test.step("triage a grouped error and open its replay", async () => {
    await page.getByRole("link", { name: "Issues", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Error issues" })).toBeVisible();
    const issue = page.getByRole("listitem").filter({ hasText: "Synthetic demo error" });
    await expect(issue).toBeVisible();
    await expect(issue.getByRole("link", { name: /open replay/i })).toHaveAttribute("href", /\/sessions\/.*\?t=\d+/);
    // A resolved issue leaves the Open list at once; reopen it from the Resolved tab.
    await issue.hover();
    await issue.getByRole("button", { name: "Resolve", exact: true }).click();
    await expect(issue).toHaveCount(0);
    await page.getByRole("tab", { name: /^Resolved/ }).click();
    await issue.hover();
    await issue.getByRole("button", { name: "Reopen", exact: true }).click();
    await expect(issue).toHaveCount(0);
    await page.getByRole("tab", { name: /^Open/ }).click();
    await expect(issue).toBeVisible();
  });

  await test.step("map recorded clicks on a picture of the page", async () => {
    await page.getByRole("link", { name: "Analytics", exact: true }).click();
    await page.getByRole("link", { name: "Click maps" }).click();
    await page.getByRole("radio", { name: "Desktop" }).click();
    await page.getByLabel("Page path", { exact: true }).fill("/");
    await page.getByLabel("Page path", { exact: true }).press("Enter");
    await expect(page).toHaveURL(/device=desktop/);
    await expect(page.getByRole("img", { name: "Clicks on the page /" })).toBeVisible();
    await expect(page.getByText(/Page from a session on/)).toBeVisible({ timeout: 20_000 });
    await expect(page.frameLocator(".click-picture iframe").getByRole("button", { name: "Track checkout" })).toBeAttached();
    const elements = page.getByRole("list").filter({ has: page.getByRole("link", { name: /Track checkout/ }) });
    await expect(elements.getByRole("link", { name: /Unresponsive retry/ })).toContainText("rage");
    await expect(elements).not.toContainText("value-must-not-be-recorded");
    await page.screenshot({ path: testInfo.outputPath("click-map.png"), fullPage: true });
    await elements.getByRole("link", { name: /Track checkout/ }).click();
    await expect(page).toHaveURL(/clicked_element/);
    await expect(page.getByRole("group", { name: /^Query: Clicked element is button#checkout AND Visited URL contains \/$/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Demo Visitor/ })).toBeVisible();
  });

  await test.step("search and play back the captured session", async () => {
    await page.goto("/sessions");
    await page.getByRole("button", { name: "Workspace project" }).click();
    await page.getByRole("menuitemradio", { name: projectName }).click();
    await expect(page).toHaveURL(/\/sessions\?project=/);
    await expect(async () => {
      await page.reload();
      await expect(page.getByRole("link", { name: /Demo Visitor/ })).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 18_000 });
    const row = page.getByRole("row").filter({ hasText: "Demo Visitor" });
    await expect(row).toContainText("visitor@example.test");
    await expect(row.getByText(/^1 (error|failed)$/)).toHaveCount(2);
    await page.screenshot({ path: testInfo.outputPath("sessions.png") });

    await page.getByRole("button", { name: "Signals", exact: true }).click();
    await page.getByRole("button", { name: "Slow pages", exact: true }).click();
    await expect(page).toHaveURL(/slow=true/);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "More filters", exact: true }).click();
    const builder = page.getByRole("region", { name: "Query builder" });
    const first = builder.getByRole("group", { name: "Condition", exact: true }).first();
    await first.getByRole("button", { name: "Visited URL" }).click();
    await page.getByRole("option", { name: "Custom event", exact: true }).click();
    await first.getByLabel("Value").fill("checkout_started");
    await builder.getByRole("button", { name: "Add group" }).click();
    const any = builder.getByRole("group", { name: "Condition group" });
    await any.getByRole("button", { name: "Visited URL" }).click();
    await page.getByRole("option", { name: "Had console errors" }).click();
    await any.getByRole("button", { name: "Add condition" }).click();
    const status = any.getByRole("group", { name: "Condition", exact: true }).nth(1);
    await status.getByRole("button", { name: "Visited URL" }).click();
    await page.getByRole("option", { name: "Request status" }).click();
    await status.getByLabel("Value").fill("404");
    await builder.getByRole("button", { name: "Add condition" }).last().click();
    const clicked = builder.getByRole("group", { name: "Condition", exact: true }).last();
    await clicked.getByRole("button", { name: "Visited URL" }).click();
    await page.getByRole("option", { name: "Clicked element" }).click();
    await clicked.getByLabel("Value").fill("Track checkout");
    await builder.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/[?&]q=/);
    await expect(page.getByRole("group", { name: /^Query: Event checkout_started AND \(Had console errors OR Request status is 404\) AND Clicked element contains Track checkout$/ })).toBeVisible();
    await expect(row).toBeVisible();
    await page.getByRole("button", { name: "Saved searches", exact: true }).click();
    await page.getByRole("button", { name: "Save current search…" }).click();
    await page.getByLabel("Saved search name").fill("Checkout friction");
    await page.getByRole("button", { name: "Save search", exact: true }).click();
    await expect(page.getByText("Search saved.")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Saved searches", exact: true }).click();
    await expect(page.getByRole("link", { name: "Checkout friction" })).toHaveAttribute("href", /checkout_started/);
    await page.keyboard.press("Escape");
    await row.getByRole("link", { name: /Demo Visitor/ }).click();
    await expect(page.locator("[data-replay-player] iframe").first()).toBeVisible();
    // Full screen takes the whole playback panel, controls included, and draws the recording larger.
    const frameWidth = async () => (await page.locator("[data-replay-player] .rr-player__frame").boundingBox())?.width ?? 0;
    const normal = await frameWidth();
    await page.bringToFront(); // a background tab may not enter full screen
    await page.getByRole("button", { name: "Full screen" }).click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute("aria-label"))).toBe("Session playback");
    await expect.poll(frameWidth).toBeGreaterThan(normal + 100);
    await expect(page.getByRole("button", { name: "Full screen" })).toBeVisible();
    const full = await frameWidth();
    await page.evaluate(() => document.exitFullscreen());
    await expect.poll(frameWidth).toBeLessThan(full - 100);
    // The Console / Network panel starts hidden; a timeline marker opens it.
    await expect(page.getByRole("region", { name: "Session activity" })).toHaveCount(0);
    const timeline = page.locator("[aria-label='Timeline markers']");
    await timeline.getByRole("button", { name: /Console error/ }).first().click();
    await expect(page).toHaveURL(/\?t=\d+/);
    await page.getByRole("tab", { name: /Signals/ }).click();
    await expect(page.getByRole("tabpanel", { name: "Signals" })).toContainText("pro");
    await page.getByRole("tab", { name: "Console" }).click();
    const error = page.getByRole("button", { name: /Synthetic demo error/ });
    await expect(error).toContainText("<strong>as text</strong>");
    // The stack folds under the message until the row is opened.
    await expect(error).toContainText("1 stack line");
    await error.click();
    await expect(error).toHaveAttribute("aria-expanded", "true");
    await expect(error).toContainText("src/demo.ts:5:3");
    await expect(error.locator("strong")).toHaveCount(0);
    const errorGroup = timeline.getByRole("button", { name: /markers in Errors/ });
    if (await errorGroup.count()) await errorGroup.first().click();
    await page.getByRole("button", { name: /Console error at/ }).click();
    await expect(page).toHaveURL(/\?t=\d+/);
    await error.click();
    await expect(error).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("tab", { name: "Network" }).click();
    const request = page.getByRole("tabpanel", { name: "Network" }).getByRole("button", { name: /missing-demo-resource/ });
    await expect(request).toContainText("access_token=REDACTED");
    await request.click();
    await expect(request).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("tab", { name: "Pages", exact: true }).click();
    await expect(page.getByRole("group", { name: /Web Vitals for/ }).first()).toBeVisible();
    await page.getByRole("button", { name: /#details/ }).click();
    await page.getByRole("textbox", { name: "Replay note", exact: true }).fill("Review this checkout.");
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByText("Review this checkout.")).toBeVisible();
    await page.getByRole("button", { name: /^Copy replay link at \d\d:\d\d$/ }).first().click();
    await expect(page.getByRole("status").filter({ hasText: /Replay link copied|\/sessions\/.+\?t=/ })).toBeVisible();

    replayPage = new URL(page.url()).pathname;
    const path = eventsPath(replayPage);
    const response = await page.request.get(path);
    expect(response.ok()).toBe(true);
    const events = JSON.stringify(await response.json());
    expect(events).not.toContain("value-must-not-be-recorded");
    expect(events).not.toContain("snapshot-url-secret");
    expect(events).not.toContain("dom-url-secret");
    expect(events).not.toContain("This subtree is excluded from replay.");
    await page.screenshot({ path: testInfo.outputPath("replay.png") });
  });

  await test.step("separate tabs, resume reloads, and begin a new session after inactivity", async () => {
    // The dashboard steps above can outlast the 1-minute idle timeout, so start from fresh activity.
    await recorded.getByRole("button", { name: "Change page" }).click();
    const current = await sessionID(recorded, key);
    const second = await page.context().newPage();
    await second.goto(demoURL);
    expect(await sessionID(second, key)).not.toBe(current);
    await second.close();
    await recorded.reload();
    expect(await sessionID(recorded, key)).toBe(current);
    await recorded.clock.setSystemTime(new Date());
    await recorded.getByRole("button", { name: "Log an error" }).click();
    expect(await sessionID(recorded, key)).not.toBe(current);
    await recorded.close();
  });

  // The owner gives the new member a first password, then resets it to nextPassword.
  const firstPassword = nextPassword + "-first";
  const next = await browser.newContext();
  const nextPage = await next.newPage();
  nextPage.on("dialog", (dialog) => dialog.accept());
  await test.step("assign a viewer, change project access, and protect the last owner", async () => {
    await page.goto("/admin#team");
    await addMember(page, nextEmail, firstPassword, "Viewer", projectName);
    const newMember = page.getByRole("listitem").filter({ hasText: nextEmail });
    await expect(newMember).toContainText("Viewer");
    await login(nextPage, nextEmail, firstPassword);
    await nextPage.goto(replayPage);
    await expect(nextPage.locator("[data-replay-player] iframe").first()).toBeVisible();
    await expect(nextPage.getByRole("button", { name: "Delete session" })).toHaveCount(0);
    await nextPage.goto("/admin");
    await expect(nextPage).toHaveURL(/\/sessions$/);
    await nextPage.goto("/overview?days=30");
    await expect(nextPage).toHaveURL(/\/\?days=30$/);
    await nextPage.goto("/");
    await expect(nextPage).toHaveURL(/\/$/);
    await expect(nextPage.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
    await expect(nextPage.getByRole("heading", { name: "Recent sessions" })).toBeVisible();
    await expect(nextPage.getByRole("heading", { name: "Storage", exact: true })).toHaveCount(0);
    await expect(nextPage.getByRole("link", { name: /Install recorder/ })).toHaveCount(0);

    // The owner resets the member's password: the member is signed out and signs in with the new one.
    await memberAction(page, newMember, "Set new password");
    await page.getByLabel("New password", { exact: true }).fill(nextPassword);
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Password reset." })).toBeVisible();
    await page.keyboard.press("Escape");
    await nextPage.goto("/sessions");
    await expect(nextPage).toHaveURL(/\/login$/);
    expect(await signIn(nextPage, nextEmail, firstPassword), "the first password no longer works").toBe(false);
    await login(nextPage, nextEmail, nextPassword);

    await newMember.getByLabel("Role", { exact: true }).click();
    await page.getByRole("option", { name: /^Admin/ }).click();
    await expect(newMember.getByLabel("Role", { exact: true })).toContainText("Admin");
    await nextPage.goto("/admin");
    await expect(nextPage).toHaveURL(/\/projects$/);
    await expect(nextPage.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
    await expect(nextPage.getByRole("heading", { name: "Members", exact: true })).toHaveCount(0);

    await newMember.getByLabel("Role", { exact: true }).click();
    await page.getByRole("option", { name: /^Owner/ }).click();
    await expect(newMember.getByLabel("Role", { exact: true })).toContainText("Owner");
    // Same path as the page already open, so load it fresh: the role just changed to Owner.
    await nextPage.goto("/admin");
    await nextPage.getByRole("tab", { name: /^Team/ }).click();
    const first = nextPage.getByRole("listitem").filter({ hasText: adminEmail });
    await memberAction(nextPage, first, "Remove member");
    await expect(first).toHaveCount(0);
    await expect(async () => {
      await page.goto("/admin");
      await expect(page).toHaveURL(/\/login/, { timeout: 2000 });
    }).toPass({ timeout: 32_000 });
    // Your own row has no actions: you cannot remove yourself or change your own role here.
    const last = nextPage.getByRole("listitem").filter({ hasText: nextEmail });
    await expect(last).toContainText("Owner");
    await expect(last.getByRole("button", { name: "Member actions" })).toHaveCount(0);
    await expect(last.getByLabel("Role", { exact: true })).toHaveCount(0);
  });

  await test.step("update ClickHouse TTL and replay the archived part", async () => {
    await nextPage.getByRole("tab", { name: "Workspace settings" }).click();
    await nextPage.getByLabel("Retention (days)").fill("29");
    await nextPage.getByRole("button", { name: "Save settings" }).click();
    await expect.poll(() => compose("clickhouse", 'clickhouse-client --user "$CLICKHOUSE_USER" --password "$CLICKHOUSE_PASSWORD" --query "SHOW CREATE TABLE webrerun.sessions"')).toMatch(/toIntervalDay\((?:_CAST\()?29/);
    await expect.poll(() => compose("webrerun", "find /var/lib/webrerun/blobs -type f -name '*.gz' | grep /" + sid + "/ || true"), { timeout: 165_000, intervals: [1000, 3000, 5000] }).toMatch(new RegExp("/" + sid + "/"));
    const response = await nextPage.request.get(eventsPath(replayPage));
    expect(response.ok()).toBe(true);
    expect(await response.json()).toEqual(expect.arrayContaining([expect.objectContaining({ type: 2 })]));
    await nextPage.screenshot({ path: testInfo.outputPath("admin.png"), fullPage: true });
  });
  await test.step("delete an ended recording and verify the archived part is gone", async () => {
    await nextPage.goto(replayPage);
    const deleteSession = nextPage.getByRole("button", { name: "Delete session" });
    await expect(async () => {
      await nextPage.reload();
      await expect(deleteSession).toBeEnabled({ timeout: 2000 });
    }).toPass({ timeout: 32_000 });
    await deleteSession.click();
    await expect(nextPage).toHaveURL(/\/sessions\?project=/);
    expect(compose("webrerun", "find /var/lib/webrerun/blobs -type f | grep /" + sid + "/ || true")).toBe("");
    const deleted = await nextPage.request.get(eventsPath(replayPage));
    expect(deleted.status()).toBe(404);
  });
  await next.close();
});
