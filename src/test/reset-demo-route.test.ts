import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  deleteMany: vi.fn(),
  disconnect: vi.fn(),
}));

vi.mock("../../prisma/seed", () => ({
  createSeedClient: vi.fn(async () => ({
    user: { findMany: mocks.findMany, deleteMany: mocks.deleteMany },
    $disconnect: mocks.disconnect,
  })),
}));

import { GET } from "@/app/api/cron/reset-demo/route";

const CRON_SECRET = "test-cron-secret";

function cronRequest(authorization?: string) {
  return new Request("https://demo.almanac.homes/api/cron/reset-demo", {
    headers: authorization ? { authorization } : undefined,
  });
}

describe("demo sandbox cleanup cron", () => {
  beforeEach(() => {
    vi.stubEnv("GOOGLE_MODE", "local");
    vi.stubEnv("AUTH_MODE", "alpha");
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it("deletes stale sandboxes in batches until none remain", async () => {
    mocks.findMany
      .mockResolvedValueOnce(Array.from({ length: 100 }, (_, index) => ({ id: `a${index}` })))
      .mockResolvedValueOnce([{ id: "b1" }, { id: "b2" }])
      .mockResolvedValueOnce([]);
    mocks.deleteMany
      .mockResolvedValueOnce({ count: 100 })
      .mockResolvedValueOnce({ count: 2 });

    const response = await GET(cronRequest(`Bearer ${CRON_SECRET}`));

    expect(await response.json()).toEqual({ ok: true, recycled: 102, remaining: false });
    expect(mocks.deleteMany).toHaveBeenCalledTimes(2);
    expect(mocks.deleteMany.mock.calls[0][0].where).toMatchObject({ email: null });
    expect(mocks.disconnect).toHaveBeenCalled();
  });

  it("refuses to run on a real deployment", async () => {
    vi.stubEnv("GOOGLE_MODE", "real");

    const response = await GET(new Request("https://example.com/api/cron/reset-demo"));

    expect(await response.json()).toEqual({ skipped: "not a sample-demo deployment" });
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it.each([
    ["no authorization header", undefined],
    ["the wrong secret", "Bearer wrong-cron-secret"],
    ["a secret of the right length but wrong value", "Bearer test-cron-secreT"],
    ["the bare secret without the Bearer prefix", CRON_SECRET],
  ])("rejects a request with %s", async (_label, authorization) => {
    const response = await GET(cronRequest(authorization));

    expect(response.status).toBe(401);
    expect(mocks.findMany).not.toHaveBeenCalled();
    expect(mocks.deleteMany).not.toHaveBeenCalled();
  });

  it.each([
    ["no authorization header", undefined],
    ["an empty bearer token", "Bearer "],
    ["a bearer token of undefined", "Bearer undefined"],
  ])("refuses to run when CRON_SECRET is unset (%s)", async (_label, authorization) => {
    vi.stubEnv("CRON_SECRET", "");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await GET(cronRequest(authorization));

    expect(response.status).toBe(401);
    expect(mocks.findMany).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
