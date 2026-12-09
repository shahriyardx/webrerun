import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const demo = "http://localhost:8090";
const adminEmail = process.env.WR_TEST_ADMIN_EMAIL;
const adminPassword = process.env.WR_TEST_ADMIN_PASSWORD;
const nextEmail = process.env.WR_TEST_NEXT_EMAIL;
const nextPassword = process.env.WR_TEST_NEXT_PASSWORD;

function compose(service: string, command: string) {
  return execFileSync("docker", [
    "compose", "--env-file", "deploy/.env.test",
    "-p", process.env.WR_TEST_COMPOSE_PROJECT ?? "webrerun-verification",
    "exec", "-T", service, "sh", "-ec", command,
  ], { cwd: resolve(".."), encoding: "utf8", timeout: 10_000 });
}

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.locator('input[name="identifier"]').first().fill(email);
  await page.locator('input[name="password"]').first().fill(password);
  await page.getByRole("button", { name: /sign in with password/i }).click();
  await expect(page).toHaveURL(/\/sessions/);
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
      await page.getByRole("button", { name: "Create administrator" }).click();
      await expect(page).toHaveURL(/\/login\?flow=/);
    }
    await login(page, adminEmail, adminPassword);
    await expect(page.context().cookies()).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ name: "ory_kratos_session" })]));
  });

  let replayPage = "";
  const projectName = "Browser Demo " + Date.now();
  let key = "";
  await test.step("configure a recording project", async () => {
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Administration" })).toBeVisible();
    const projectForm = page.locator("details").filter({ has: page.getByText("New project", { exact: true }) });
    if (!(await projectForm.getByLabel("Project name").isVisible())) await projectForm.locator("summary").click();
    await projectForm.getByLabel("Project name").fill(projectName);
    await projectForm.getByLabel("Allowed websites").fill(demo + "\nhttp://localhost:8080");
    await projectForm.getByRole("button", { name: "Create project" }).click();
    const project = page.locator("details").filter({ hasText: projectName });
    await expect(project).toBeVisible();
    await project.locator("summary").click();
    const snippet = await project.locator("pre").first().textContent();
    key = snippet?.match(/data-key="([a-f0-9]{24})"/)?.[1] ?? "";
    expect(key).toMatch(/^[a-f0-9]{24}$/);
    const firstParty = await page.context().newPage();
    await firstParty.goto("http://localhost:8080/");
    expect(await firstParty.evaluate(async (key) => (await fetch("/v1/config?k=" + key)).status, key)).toBe(200);
    await firstParty.close();
    await page.getByLabel("Idle timeout (minutes)").fill("1");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect.poll(() => page.getByLabel("Idle timeout (minutes)").inputValue()).toBe("1");
  });

  const recorded = await page.context().newPage();
  const demoURL = demo + "/?key=" + key + "&token=snapshot-url-secret";
  const startingTime = Date.now() - 95_000;
  await recorded.clock.install({ time: new Date(startingTime) });
  let sid = "";
  await test.step("record a user, masked input, a console error, and a failed request", async () => {
    await recorded.goto(demoURL);
    sid = await sessionID(recorded, key);
    await recorded.getByLabel("Masked input").fill("value-must-not-be-recorded");
    await recorded.getByRole("button", { name: "Identify visitor" }).click();
    await recorded.getByRole("button", { name: "Log an error" }).click();
    await recorded.getByRole("button", { name: "Make a failing request" }).click();
    await expect(recorded.getByText("Request returned 404")).toBeVisible();
    await recorded.getByRole("button", { name: "Change page" }).click();
    await recorded.clock.runFor(11_000);
  });

  await test.step("search and play back the captured session", async () => {
    await page.goto("/sessions");
    await page.getByLabel("Project", { exact: true }).selectOption({ label: projectName });
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(async () => {
      await page.reload();
      await expect(page.getByRole("link", { name: /Demo Visitor/ })).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 18_000 });
    const row = page.getByRole("row").filter({ hasText: "Demo Visitor" });
    await expect(row).toContainText("visitor@example.test");
    await expect(row.getByText("1", { exact: true })).toHaveCount(2);
    await page.screenshot({ path: testInfo.outputPath("sessions.png") });

    await row.getByRole("link").click();
    await expect(page.locator("[data-replay-player] iframe").first()).toBeVisible();
    const error = page.getByRole("button", { name: /Synthetic demo error/ });
    await expect(error).toContainText("<strong>as text</strong>");
    await expect(error.locator("strong")).toHaveCount(0);
    await page.getByRole("button", { name: /Console error at/ }).click();
    await expect(page).toHaveURL(/\?t=\d+/);
    await error.click();
    await expect(error).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("tab", { name: "Network" }).click();
    const request = page.getByRole("button", { name: /missing-demo-resource/ });
    await expect(request).toContainText("access_token=REDACTED");
    await request.click();
    await expect(request).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("tab", { name: "Pages", exact: true }).click();
    await page.getByRole("button", { name: /#details/ }).click();

    replayPage = new URL(page.url()).pathname;
    const path = replayPage.replace("/sessions/", "/replay/");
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
    const second = await page.context().newPage();
    await second.goto(demoURL);
    expect(await sessionID(second, key)).not.toBe(sid);
    await second.close();
    await recorded.reload();
    expect(await sessionID(recorded, key)).toBe(sid);
    await recorded.clock.setSystemTime(new Date());
    await recorded.getByRole("button", { name: "Log an error" }).click();
    expect(await sessionID(recorded, key)).not.toBe(sid);
    await recorded.close();
  });

  const next = await browser.newContext();
  const nextPage = await next.newPage();
  nextPage.on("dialog", (dialog) => dialog.accept());
  await test.step("add an administrator, revoke an existing session, and protect the last administrator", async () => {
    await page.goto("/admin");
    await page.getByLabel("Administrator email").fill(nextEmail);
    await page.getByLabel("Initial password").fill(nextPassword);
    await page.getByRole("button", { name: "Add administrator" }).click();
    await expect(page.getByText(nextEmail, { exact: true })).toBeVisible();
    await login(nextPage, nextEmail, nextPassword);
    await nextPage.goto("/admin");
    const first = nextPage.getByRole("listitem").filter({ hasText: adminEmail });
    await first.getByRole("button", { name: "Remove administrator" }).click();
    await expect(first).toHaveCount(0);
    await expect(async () => {
      await page.goto("/admin");
      await expect(page).toHaveURL(/\/login/, { timeout: 2000 });
    }).toPass({ timeout: 32_000 });
    await nextPage.getByRole("listitem").filter({ hasText: nextEmail }).getByRole("button", { name: "Remove administrator" }).click();
    await expect(nextPage.getByRole("alert").filter({ hasText: "last administrator" })).toBeVisible();
  });

  await test.step("update ClickHouse TTL and replay the archived part", async () => {
    await nextPage.getByLabel("Retention (days)").fill("29");
    await nextPage.getByRole("button", { name: "Save settings" }).click();
    await expect.poll(() => compose("clickhouse", 'clickhouse-client --user "$CLICKHOUSE_USER" --password "$CLICKHOUSE_PASSWORD" --query "SHOW CREATE TABLE webrerun.sessions"')).toMatch(/toIntervalDay\((?:_CAST\()?29/);
    await expect.poll(() => compose("webrerun", "find /var/lib/webrerun/blobs -type f | grep /" + sid + "/ || true"), { timeout: 165_000, intervals: [1000, 3000, 5000] }).toMatch(new RegExp("/" + sid + "/"));
    const response = await nextPage.request.get(replayPage.replace("/sessions/", "/replay/"));
    expect(response.ok()).toBe(true);
    expect(await response.json()).toEqual(expect.arrayContaining([expect.objectContaining({ type: 2 })]));
    await nextPage.screenshot({ path: testInfo.outputPath("admin.png"), fullPage: true });
  });
  await test.step("delete an ended recording and verify the archived part is gone", async () => {
    await nextPage.goto(replayPage);
    await nextPage.getByRole("button", { name: "Delete session" }).click();
    await expect(nextPage).toHaveURL(/\/sessions\?project=/);
    expect(compose("webrerun", "find /var/lib/webrerun/blobs -type f | grep /" + sid + "/ || true")).toBe("");
    const deleted = await nextPage.request.get(replayPage.replace("/sessions/", "/replay/"));
    expect(deleted.status()).toBe(404);
  });
  await next.close();
});
