import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import {
  canSignDemoUserCookie,
  DEMO_USER_COOKIE,
  shouldMintDemoSandbox,
  signDemoUserId,
  verifyDemoUserCookie,
} from "@/lib/demo-cookie";
import {
  hostedSetupIssue,
  shouldRedirectHostedPathToSignIn,
  type HostedSetupIssue,
} from "@/lib/hosted-setup";
import { createRateLimiter } from "@/lib/rate-limit";

const isPublicRoute = createRouteMatcher([
  "/open-source(.*)",
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/setup-required(.*)",
]);

// Each new sandbox clones the sample portfolio, so cap how many one address
// can mint. Over the cap a visitor still gets the shared demo user.
const sandboxMintLimiter = createRateLimiter({
  limit: 10,
  windowMs: 60 * 60 * 1000,
});

export default function proxy(req: NextRequest, event: NextFetchEvent) {
  if (process.env.AUTH_MODE !== "clerk") {
    return withDemoUserCookie(req);
  }

  const setupIssue = hostedSetupIssue(process.env);
  if (setupIssue) {
    if (isPublicRoute(req)) {
      return NextResponse.next();
    }

    if (req.nextUrl.pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: setupIssueMessage(setupIssue) },
        { status: 503 },
      );
    }

    const setupUrl = req.nextUrl.clone();
    setupUrl.pathname = "/setup-required";
    setupUrl.searchParams.set("reason", setupIssue);
    return NextResponse.redirect(setupUrl);
  }

  const clerkProxy = clerkMiddleware(async (auth, clerkReq) => {
    if (!isPublicRoute(clerkReq)) {
      const authState = await auth();
      if (
        !authState.userId &&
        shouldRedirectHostedPathToSignIn(clerkReq.nextUrl.pathname)
      ) {
        return authState.redirectToSignIn({
          returnBackUrl: clerkReq.url,
        });
      }

      await auth.protect();
    }
  });

  return clerkProxy(req, event);
}

// In demo mode (AUTH_MODE !== "clerk") every visitor gets a private sandbox
// keyed by a per-browser cookie. Mint it on a browser's first page load, and
// forward it on the request headers so the very first render already resolves
// to the new sandbox. Crawlers and scripts never keep cookies, so minting for
// them would create a full sample portfolio on every request; they get the
// shared fallback user instead. The cookie is signed with AUTH_SECRET; one
// that fails verification is treated as absent and replaced.
async function withDemoUserCookie(req: NextRequest) {
  const secret = process.env.AUTH_SECRET ?? "";
  const currentCookie = req.cookies.get(DEMO_USER_COOKIE)?.value;
  if (currentCookie && (await verifyDemoUserCookie(currentCookie, secret))) {
    return NextResponse.next();
  }

  if (!canSignDemoUserCookie(secret)) {
    warnMissingDemoSecret();
    return NextResponse.next();
  }

  if (
    !shouldMintDemoSandbox({
      host: req.headers.get("host"),
      accept: req.headers.get("accept"),
      secFetchMode: req.headers.get("sec-fetch-mode"),
      userAgent: req.headers.get("user-agent"),
    })
  ) {
    return NextResponse.next();
  }

  if (!sandboxMintLimiter.take(clientAddress(req))) {
    return NextResponse.next();
  }

  const value = await signDemoUserId(crypto.randomUUID(), secret);
  const requestHeaders = new Headers(req.headers);
  // Drop any rejected copy of the cookie so the render sees only the new one.
  const otherCookies = (requestHeaders.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith(`${DEMO_USER_COOKIE}=`));
  requestHeaders.set(
    "cookie",
    [...otherCookies, `${DEMO_USER_COOKIE}=${value}`].join("; "),
  );

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  const forwardedProto = req.headers.get("x-forwarded-proto");
  const secure = forwardedProto
    ? forwardedProto === "https"
    : req.nextUrl.protocol === "https:";
  response.cookies.set(DEMO_USER_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 60 * 60 * 24 * 180,
  });
  return response;
}

let warnedMissingDemoSecret = false;
function warnMissingDemoSecret() {
  if (!warnedMissingDemoSecret) {
    warnedMissingDemoSecret = true;
    console.warn(
      "AUTH_SECRET is missing or shorter than 32 characters; visitors share one demo user until it is set.",
    );
  }
}

function clientAddress(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown"
  );
}

function setupIssueMessage(issue: HostedSetupIssue) {
  if (issue === "missing-clerk") {
    return "Almanac setup required: Clerk environment variables are missing.";
  }
  if (issue === "missing-allowed-users") {
    return "Almanac setup required: allowed user emails are missing.";
  }
  return "Almanac setup required: Google OAuth credentials are missing.";
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};
