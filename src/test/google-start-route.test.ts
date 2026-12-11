import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAlphaUser: vi.fn(),
}));

vi.mock("@/lib/session", () => ({
  getAlphaUser: mocks.getAlphaUser,
}));

import { GET } from "@/app/api/google/start/route";

function stubRealGoogleEnv() {
  vi.stubEnv("DATABASE_URL", "file:./test.db");
  vi.stubEnv("GOOGLE_MODE", "real");
  vi.stubEnv("GOOGLE_CLIENT_ID", "client-id.apps.googleusercontent.com");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "client-secret");
  vi.stubEnv("APP_URL", "https://almanac.example.com");
  vi.stubEnv(
    "GOOGLE_REDIRECT_URI",
    "https://almanac.example.com/api/google/callback",
  );
}

describe("google start route", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it("keeps the local-mode bounce on the visitor's host when APP_URL is unset", async () => {
    vi.stubEnv("DATABASE_URL", "file:./test.db");
    vi.stubEnv("GOOGLE_MODE", "local");
    vi.stubEnv("APP_URL", undefined);

    const response = await GET(
      new Request("https://demo.almanac.homes/api/google/start"),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://demo.almanac.homes/settings/google?google=local",
    );
  });

  it("starts Google OAuth for an allowed user", async () => {
    stubRealGoogleEnv();
    mocks.getAlphaUser.mockResolvedValue({ id: "user_1" });

    const response = await GET(
      new Request("https://almanac.example.com/api/google/start"),
    );

    expect(mocks.getAlphaUser).toHaveBeenCalled();
    expect(response.headers.get("location")).toContain(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    expect(response.headers.get("set-cookie")).toContain(
      "almanac_google_oauth_state=",
    );
  });

  it("does not start Google OAuth when the user is not allowed", async () => {
    stubRealGoogleEnv();
    mocks.getAlphaUser.mockRejectedValue(
      new Error("This email is not allowed to access the Almanac alpha."),
    );

    await expect(
      GET(new Request("https://almanac.example.com/api/google/start")),
    ).rejects.toThrow("This email is not allowed to access the Almanac alpha.");
  });
});
