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
    await expect(page.locator("body")).toContainText(name);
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
  await expect(vp.getByText("Prepare the sign-off pack").first()).toBeVisible(); // followed as a notification user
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
