import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PW = process.env.E2E_PASSWORD ?? "E2e-Throwaway-Pass-1";
const project = () => fs.readFileSync(path.join(os.tmpdir(), "wfx_e2e", "project.txt"), "utf8").trim();

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel(/^Email/).fill(email);
  await page.locator("input[type=password]").fill(PW);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

test("all three people can sign in, each as themselves", async ({ browser }) => {
  for (const [email, name] of [["gaurav@wfx.test", "Gaurav"], ["nishant@wfx.test", "Nishant"], ["vaibhav@wfx.test", "Vaibhav"]]) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await signIn(page, email);
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByRole("menu")).toContainText(name);
    await ctx.close();
  }
});

test("Nishant sees the task Gaurav gave him, and its notification", async ({ page }) => {
  await signIn(page, "nishant@wfx.test");
  await page.goto("/my-tasks");
  await expect(page.getByText("Prepare the sign-off pack").first()).toBeVisible();
  await expect(page.getByText("Collect the figures")).toHaveCount(0); // that one is Vaibhav's
  await page.goto("/notifications");
  await expect(page.getByText("Task assigned to you: Prepare the sign-off pack")).toBeVisible();
});

test("Vaibhav marks his own work done and Nishant is told", async ({ browser }) => {
  const v = await browser.newContext();
  const vp = await v.newPage();
  await signIn(vp, "vaibhav@wfx.test");
  await vp.goto("/my-tasks");
  await expect(vp.getByText("Collect the figures").first()).toBeVisible();
  await expect(vp.getByText("Prepare the sign-off pack")).toHaveCount(0); // only followed, so not in his own list
  await vp.getByRole("button", { name: /Mark Collect the figures done/i }).click();
  await expect(vp.getByText(/Marked done: Collect the figures/)).toBeVisible();
  const n = await browser.newContext();
  const np = await n.newPage();
  await signIn(np, "nishant@wfx.test");
  await np.goto("/notifications");
  await expect(np.getByText(/Vaibhav updated 'Collect the figures'/)).toBeVisible();
  await v.close();
  await n.close();
});

test("the project summary opens for a team member", async ({ page }) => {
  await signIn(page, "vaibhav@wfx.test");
  await page.goto(`/projects/${project()}`);
  await expect(page.getByRole("tab", { name: /Summary/ })).toBeVisible();
  await expect(page.getByText(/tasks done/)).toBeVisible();
});

test("a person saves their notification settings and they stay", async ({ page }) => {
  await signIn(page, "vaibhav@wfx.test");
  await page.goto("/notifications");
  const sw = page.getByRole("switch", { name: "Progress on work I follow: E-mail" });
  await expect(sw).toBeChecked();
  await sw.uncheck();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText(/settings are saved/i)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("switch", { name: "Progress on work I follow: E-mail" })).not.toBeChecked();
});

test("a team member who opens an admin page gets a clear no-access page", async ({ page }) => {
  await signIn(page, "vaibhav@wfx.test");
  await page.goto("/admin/users");
  await expect(page.getByText(/You do not have access to users and access/i)).toBeVisible();
  await expect(page.getByText(/Missing permission/)).toHaveCount(0);
});

test("Vaibhav says he is blocked, with a reason, and Nishant is told why", async ({ browser }) => {
  const v = await browser.newContext();
  const vp = await v.newPage();
  await signIn(vp, "vaibhav@wfx.test");
  await vp.goto("/my-tasks");
  await vp.getByRole("button", { name: /I am blocked on Review the totals/i }).click();
  await vp.getByLabel("Reason").fill("Waiting for the customer to confirm the scope");
  await vp.getByRole("button", { name: "Mark as blocked" }).click();
  await expect(vp.getByText(/Marked as blocked/)).toBeVisible();
  const n = await browser.newContext();
  const np = await n.newPage();
  await signIn(np, "nishant@wfx.test");
  await np.goto("/notifications");
  await expect(np.getByText(/Vaibhav is blocked on 'Review the totals'/)).toBeVisible();
  await v.close();
  await n.close();
});

test("the portfolio report lists the project and opens a status report", async ({ page }) => {
  await signIn(page, "nishant@wfx.test");
  await page.goto("/reports");
  await expect(page.getByText("E2E-1 · E2E Project")).toBeVisible();
  await page.getByRole("link", { name: /Status report/ }).first().click();
  await expect(page.getByText(/Project status report/)).toBeVisible({ timeout: 25_000 }); // the first visit compiles the page
});

test("search finds a task from anywhere", async ({ page }) => {
  await signIn(page, "nishant@wfx.test");
  await page.goto("/my-tasks");
  await page.getByRole("button", { name: /Search or open the command palette/ }).click();
  await page.getByPlaceholder(/Search tasks/).fill("sign-off");
  await expect(page.getByRole("option", { name: /Prepare the sign-off pack/ })).toBeVisible();
});

test("a customer sees progress but not the internal tabs", async ({ page }) => {
  await signIn(page, "customer@wfx.test");
  await page.goto(`/projects/${project()}`);
  await expect(page.getByRole("tab", { name: /Summary/ })).toBeVisible();
  for (const hidden of [/Rules/, /Register/, /Files/]) await expect(page.getByRole("tab", { name: hidden })).toHaveCount(0);
});

test("pop-ups fit a short screen and scroll inside instead of running off it", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 480 });
  await signIn(page, "gaurav@wfx.test");
  await page.goto("/masters");
  await page.getByRole("button", { name: /New customer/i }).first().click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toBeVisible();
  await page.waitForTimeout(800); // let the pop-up finish its entrance animation before measuring
  const box = await dlg.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(480);
  // the last field can be reached by scrolling inside the dialog
  const save = dlg.getByRole("button", { name: /^(Save|Create)/ }).last();
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport();
});

test("Smart Import > Full setup: check a file, create everything, open the project", async ({ page }) => {
  await signIn(page, "gaurav@wfx.test");
  await page.goto("/excel-intelligence");
  await page.getByRole("tab", { name: /Full setup/ }).click();
  await page.getByLabel("Choose the filled workbook").setInputFiles(path.resolve(__dirname, "../../docs/test-data/Test_B_Full_Setup_Northwind.xlsx"));
  await page.getByRole("button", { name: /Check the file/ }).click();
  await expect(page.getByText("Ready to create")).toBeVisible({ timeout: 40_000 });
  await page.getByRole("button", { name: "Create everything" }).click();
  await expect(page.getByText(/NW-ERP-1 · Northwind ERP and warehouse rollout/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/New sign-ins: shown only once/)).toBeVisible();
  await page.getByRole("link", { name: "Open the project" }).click();
  await expect(page.getByRole("tab", { name: /Summary/ })).toBeVisible({ timeout: 30_000 });
});

test("Smart Import: convert a tracker workbook, then upload the result", async ({ page }) => {
  await signIn(page, "gaurav@wfx.test");
  await page.goto("/excel-intelligence");
  await page.getByRole("tab", { name: /Full setup/ }).click();
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), page.getByLabel("Choose a tracker workbook").setInputFiles(path.resolve(__dirname, "../../docs/test-data/Test_A_Tracker_Style_Marlowe.xlsx"))]);
  const saved = path.join(os.tmpdir(), "wfx_e2e", "marlowe_setup.xlsx");
  await download.saveAs(saved);
  await expect(page.getByText(/Converted: customer/)).toContainText("Marlowe");
  await page.getByLabel("Choose the filled workbook").setInputFiles(saved);
  await page.getByRole("button", { name: /Check the file/ }).click();
  await expect(page.getByText("Ready to create")).toBeVisible({ timeout: 40_000 });
  await page.getByRole("button", { name: "Create everything" }).click();
  await expect(page.getByText(/MARLOWE-FULL/)).toBeVisible({ timeout: 60_000 });
});

test("the floating Activity log shows who changed what, on the project and on each tab", async ({ page }) => {
  await signIn(page, "gaurav@wfx.test");
  await page.goto(`/projects/${project()}`);
  expect(await page.getByRole("tab", { name: /^Log/ }).count()).toBe(0); // no Log tab any more
  expect(await page.getByRole("tab", { name: /^Rules/ }).count()).toBe(0); // rules live with the hierarchy
  await page.getByRole("button", { name: /Activity log of the whole project/ }).click();
  await expect(page.getByRole("dialog").getByText(/created the task/).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("dialog").getByRole("group", { name: "Area" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: /^Plan/ }).click();
  await page.getByRole("button", { name: /Activity log of the plan/ }).click();
  await expect(page.getByRole("dialog").getByText(/created the task/).first()).toBeVisible({ timeout: 20_000 });
});

test("every page has back and forward buttons", async ({ page }) => {
  await signIn(page, "nishant@wfx.test");
  await page.goto("/my-tasks");
  await page.goto("/notifications");
  await expect(page.getByRole("button", { name: "Go back" })).toBeEnabled();
  await page.getByRole("button", { name: "Go back" }).click();
  await expect(page).toHaveURL(/my-tasks/);
  await page.getByRole("button", { name: "Go forward" }).click();
  await expect(page).toHaveURL(/notifications/);
});

test("the project hierarchy shows one chart, and no separate escalation matrix", async ({ page }) => {
  await signIn(page, "gaurav@wfx.test");
  await page.goto(`/projects/${project()}`);
  await page.getByRole("button", { name: /Hierarchy/ }).first().click();
  await expect(page.getByRole("heading", { name: "How escalation works" })).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole("heading", { name: "Automation rules" })).toBeVisible();
  await expect(page.getByText("Escalation matrix")).toHaveCount(0);
});

test("project chat: tag a teammate with @, they see it with an unread badge, and the admin can read it", async ({ browser }) => {
  const n = await browser.newContext();
  const np = await n.newPage();
  await signIn(np, "nishant@wfx.test");
  await np.goto(`/projects/${project()}?tab=Chat`);
  const box = np.getByLabel("Write a message");
  await box.click();
  await box.pressSequentially("@Vaib");
  await expect(np.getByRole("option", { name: /Vaibhav/ })).toBeVisible();
  await box.press("Enter"); // picks him from the list
  await box.pressSequentially("please check the totals");
  await box.press("Enter"); // sends
  await expect(np.getByRole("log").getByText("please check the totals")).toBeVisible();
  await expect(np.getByRole("log").getByText("@Vaibhav Singh").or(np.getByRole("log").getByText("@Vaibhav"))).toBeVisible();

  const v = await browser.newContext();
  const vp = await v.newPage();
  await signIn(vp, "vaibhav@wfx.test");
  await vp.goto(`/projects/${project()}`);
  await expect(vp.getByRole("tab", { name: /Chat.*unread/ })).toBeVisible({ timeout: 30_000 });
  await vp.getByRole("tab", { name: /^Chat/ }).click();
  await expect(vp.getByRole("log").getByText("please check the totals")).toBeVisible();
  await vp.getByLabel("Write a message").fill("Done, thanks");
  await vp.getByRole("button", { name: "Send" }).click();
  await expect(vp.getByRole("log").getByText("Done, thanks")).toBeVisible();

  const g = await browser.newContext();
  const gp = await g.newPage();
  await signIn(gp, "gaurav@wfx.test");
  await gp.goto("/admin/chats");
  await expect(gp.getByText("E2E-1").first()).toBeVisible({ timeout: 30_000 });
  await expect(gp.getByText("please check the totals").first()).toBeVisible();
  await expect(gp.getByText("Done, thanks").first()).toBeVisible();
  await n.close(); await v.close(); await g.close();
});

test("ticking a task in the plan marks it done and fills the actual date; unticking clears it", async ({ page }) => {
  await signIn(page, "gaurav@wfx.test");
  await page.goto(`/projects/${project()}?tab=Plan`);
  const tick = page.getByRole("button", { name: /Mark as done/ }).first();
  await expect(tick).toBeVisible({ timeout: 25_000 });
  await tick.click();
  await expect(page.getByRole("button", { name: /Mark as not started/ }).first()).toBeVisible({ timeout: 15_000 });
  const row = page.locator("tr", { has: page.getByRole("button", { name: /Mark as not started/ }) }).first();
  await expect(row.getByRole("button", { name: /^Actual finish: (?!not set)/ })).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole("button", { name: /Mark as not started/ }).first()).toBeVisible({ timeout: 25_000 });
  await page.getByRole("button", { name: /Mark as not started/ }).first().click();
  await expect(page.getByRole("button", { name: /Mark as done/ }).first()).toBeVisible({ timeout: 15_000 });
});

test("every detail line has a tick: it counts as done, and can be reopened", async ({ page }) => {
  await signIn(page, "gaurav@wfx.test");
  await page.goto(`/projects/${project()}?tab=Plan`);
  await page.locator('button[title^="Open the detailed view"], button[title^="Details ("]').first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: /Add row/ }).click();
  await dlg.getByRole("button", { name: "Mark line 1 as done" }).click();
  await expect(dlg.getByText("1 of 1 done")).toBeVisible({ timeout: 15_000 });
  const todayText = new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" }).replace(/\./g, "");
  await expect(dlg.getByText(todayText).first()).toBeVisible(); // the actual date was filled with today
  await dlg.getByRole("button", { name: "Mark line 1 as not done" }).click();
  await expect(dlg.getByText("0 of 1 done")).toBeVisible({ timeout: 15_000 });
});
