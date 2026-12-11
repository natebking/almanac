import { describe, expect, it } from "vitest";
import {
  canSignDemoUserCookie,
  shouldMintDemoSandbox,
  signDemoUserId,
  verifyDemoUserCookie,
} from "@/lib/demo-cookie";

const chrome =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const pageLoad = {
  host: "demo.almanac.homes",
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  secFetchMode: "navigate",
  userAgent: chrome,
};

describe("shouldMintDemoSandbox", () => {
  it("gives a browser loading a demo page its own sandbox", () => {
    expect(shouldMintDemoSandbox(pageLoad)).toBe(true);
  });

  it("accepts older browsers that send no fetch metadata", () => {
    expect(shouldMintDemoSandbox({ ...pageLoad, secFetchMode: null })).toBe(true);
  });

  it.each([
    ["Googlebot", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"],
    ["headless Chrome", chrome.replace("Chrome/", "HeadlessChrome/")],
    ["Slack link preview", "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)"],
    ["curl", "curl/8.5.0"],
    ["no user agent", null],
  ])("does not mint for %s", (_label, userAgent) => {
    expect(shouldMintDemoSandbox({ ...pageLoad, userAgent })).toBe(false);
  });

  it("does not mint for non-page requests", () => {
    expect(shouldMintDemoSandbox({ ...pageLoad, accept: "*/*" })).toBe(false);
    expect(shouldMintDemoSandbox({ ...pageLoad, secFetchMode: "cors" })).toBe(false);
  });

  it("does not mint on the marketing landing page", () => {
    expect(shouldMintDemoSandbox({ ...pageLoad, host: "almanac.homes" })).toBe(false);
    expect(shouldMintDemoSandbox({ ...pageLoad, host: "www.almanac.homes" })).toBe(false);
  });
});

describe("demo cookie signing", () => {
  const secret = "test-secret-with-at-least-32-characters";
  const id = "3f0c1d52-6a57-4c0e-9a55-0d6c2a1b7e11";

  it("round-trips a signed sandbox id", async () => {
    const value = await signDemoUserId(id, secret);

    expect(value.startsWith(`${id}.`)).toBe(true);
    await expect(verifyDemoUserCookie(value, secret)).resolves.toBe(id);
  });

  it("rejects unsigned, tampered, and malformed values", async () => {
    const value = await signDemoUserId(id, secret);
    const signature = value.slice(id.length + 1);
    const otherId = "9b2e7a10-1c3d-4e5f-8a6b-7c8d9e0f1a2b";
    const flipped = signature.startsWith("A") ? "B" : "A";

    await expect(verifyDemoUserCookie(id, secret)).resolves.toBeNull();
    await expect(verifyDemoUserCookie(`${id}.`, secret)).resolves.toBeNull();
    await expect(
      verifyDemoUserCookie(`${otherId}.${signature}`, secret),
    ).resolves.toBeNull();
    await expect(
      verifyDemoUserCookie(`${id}.${flipped}${signature.slice(1)}`, secret),
    ).resolves.toBeNull();
    await expect(
      verifyDemoUserCookie(`${id}.not base64!`, secret),
    ).resolves.toBeNull();
    await expect(verifyDemoUserCookie("", secret)).resolves.toBeNull();
    await expect(verifyDemoUserCookie(undefined, secret)).resolves.toBeNull();
  });

  it("rejects a value signed with a different secret", async () => {
    const value = await signDemoUserId(id, "another-secret-with-32-plus-characters!");

    await expect(verifyDemoUserCookie(value, secret)).resolves.toBeNull();
  });

  it("only accepts ids in the minted format", async () => {
    const value = await signDemoUserId("alpha-user", secret);

    await expect(verifyDemoUserCookie(value, secret)).resolves.toBeNull();
  });

  it("does not sign or verify without a 32-character secret", async () => {
    const value = await signDemoUserId(id, secret);

    expect(canSignDemoUserCookie("")).toBe(false);
    expect(canSignDemoUserCookie("short")).toBe(false);
    expect(canSignDemoUserCookie(secret)).toBe(true);
    await expect(signDemoUserId(id, "short")).rejects.toThrow("AUTH_SECRET");
    await expect(verifyDemoUserCookie(value, "")).resolves.toBeNull();
    await expect(verifyDemoUserCookie(value, undefined)).resolves.toBeNull();
  });
});
