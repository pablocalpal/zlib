import { test, expect } from "./fixture";

test.use({
  launchOptions: { channel: process.env.ZLIB_BROWSER || undefined },
  locale: "en-US",
  viewport: { width: 1440, height: 900 },
});

async function signIn(page, base: string, username: string, password: string) {
  await expect(page.locator('[name="Username"]')).toBeVisible();
  await page.locator('[name="Username"]').fill(username);
  await page.locator('[name="Password"]').fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(base + "/");
}

async function signOut(page) {
  await page
    .getByRole("button", { name: "Sign out", exact: true })
    .first()
    .click();
  await expect(page.locator('[name="Username"]')).toBeVisible();
}

test("admin adds users and each user saves a separate Kindle setup", async ({
  page,
  signedIn: base,
}) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(8000);

  // The admin creates two members in Settings > Users.
  await page.goto(base + "/settings/users");
  await expect(
    page.getByRole("heading", { name: "Users", level: 2, exact: true }),
  ).toBeVisible();
  await expect(page.getByText("admin", { exact: true })).toBeVisible();
  for (const [username, password] of [
    ["alice", "fixture-alice"],
    ["bob", "fixture-bobby"],
  ]) {
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Temporary password").fill(password);
    await page.getByRole("button", { name: "Add user", exact: true }).click();
    await expect(page.getByText("User added", { exact: true })).toBeVisible();
    await expect(page.getByText(username, { exact: true })).toBeVisible();
  }

  // Alice signs in with her own account and sees no admin-only settings.
  await signOut(page);
  await signIn(page, base, "alice", "fixture-alice");
  await page.goto(base + "/settings/kindle");
  await expect(
    page.getByRole("heading", { name: "Kindle", level: 2, exact: true }),
  ).toBeVisible();
  for (const name of [
    "Users",
    "Account",
    "OPDS",
    "WeRead",
    "Domain",
    "Network",
  ]) {
    await expect(
      page.locator(".settings-index nav").getByRole("link", {
        name,
        exact: true,
      }),
    ).toHaveCount(0);
  }
  await expect(
    page.locator(".settings-index nav").getByRole("link", {
      name: "Kindle",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByLabel("SMTP password")).toHaveAttribute(
    "placeholder",
    "Not configured",
  );
  await page.getByLabel("Kindle email").fill("alice@kindle.com");
  await page.getByLabel("Sender").fill("alice-sender@example.com");
  await page.getByLabel("SMTP host").fill("smtp.alice.example");
  await page
    .getByRole("combobox", { name: "Port", exact: true })
    .selectOption("587");
  await page.getByLabel("SMTP password").fill("alice-smtp-secret");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Settings saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Kindle email")).toHaveValue(
    "alice@kindle.com",
  );
  await expect(page.getByLabel("Sender")).toHaveValue(
    "alice-sender@example.com",
  );
  await expect(page.getByLabel("SMTP host")).toHaveValue("smtp.alice.example");
  await expect(page.getByLabel("SMTP password")).toHaveAttribute(
    "placeholder",
    "Configured · Leave blank to keep",
  );
  const aliceSettings = await (
    await page.request.get(base + "/api/v1/settings")
  ).text();
  expect(aliceSettings).not.toContain("alice-smtp-secret");
  expect(JSON.parse(aliceSettings)).toMatchObject({
    isAdmin: false,
    username: "alice",
    configured: { SMTP: true },
    options: {
      Kindle: {
        to: "alice@kindle.com",
        from: "alice-sender@example.com",
        smtp_host: "smtp.alice.example",
        smtp_port: 587,
      },
    },
  });

  // Bob starts with a clean Kindle setup and saves his own address.
  await page.goto(base + "/");
  await signOut(page);
  await signIn(page, base, "bob", "fixture-bobby");
  await page.goto(base + "/settings/kindle");
  await expect(page.getByLabel("Kindle email")).toHaveValue("");
  await expect(page.getByLabel("Sender")).toHaveValue("");
  await expect(page.getByLabel("SMTP host")).toHaveValue("");
  await expect(page.getByLabel("SMTP password")).toHaveAttribute(
    "placeholder",
    "Not configured",
  );
  await page.getByLabel("Kindle email").fill("bob@kindle.com");
  await page.getByLabel("Sender").fill("bob-sender@example.com");
  await page.getByLabel("SMTP host").fill("smtp.bob.example");
  await page
    .getByRole("combobox", { name: "Port", exact: true })
    .selectOption("465");
  await page.getByLabel("SMTP password").fill("bob-smtp-secret");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Settings saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Kindle email")).toHaveValue("bob@kindle.com");
  await expect(page.getByLabel("SMTP host")).toHaveValue("smtp.bob.example");

  // Alice's saved address stayed on her account.
  await page.goto(base + "/");
  await signOut(page);
  await signIn(page, base, "alice", "fixture-alice");
  await page.goto(base + "/settings/kindle");
  await expect(page.getByLabel("Kindle email")).toHaveValue(
    "alice@kindle.com",
  );
  await expect(page.getByLabel("Sender")).toHaveValue(
    "alice-sender@example.com",
  );
});
