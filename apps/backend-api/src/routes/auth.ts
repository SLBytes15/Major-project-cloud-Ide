import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import jwt from "jsonwebtoken";
import { LoginRequestSchema, RegisterRequestSchema } from "@cloud-ide/shared";
import { requireJwtUser } from "../auth.js";
import { ApiError } from "../errors.js";
import { User } from "../models.js";

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, "hex");
  const actual = scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

function signUserToken(userId: string, jwtSecret: string): string {
  return jwt.sign({}, jwtSecret, {
    algorithm: "HS256",
    subject: userId,
    expiresIn: "7d"
  });
}

export function createAuthRouter(jwtSecret: string): Router {
  const router = Router();

  router.post("/register", async (request, response) => {
    const input = RegisterRequestSchema.parse(request.body);
    const normalizedEmail = input.email.toLowerCase();

    const existing = await User.findOne({ email: normalizedEmail }).select("_id").lean().exec();
    if (existing) {
      throw new ApiError(409, "EMAIL_IN_USE", "An account with that email already exists");
    }

    const user = await User.create({
      email: normalizedEmail,
      name: input.name,
      passwordHash: hashPassword(input.password)
    });

    const id = user._id.toString();
    response.status(201).json({
      token: signUserToken(id, jwtSecret),
      user: {
        id,
        email: user.email,
        name: user.name
      }
    });
  });

  router.post("/login", async (request, response) => {
    const input = LoginRequestSchema.parse(request.body);
    const normalizedEmail = input.email.toLowerCase();

    const user = await User.findOne({ email: normalizedEmail }).exec();
    if (!user || !user.passwordHash || !verifyPassword(input.password, user.passwordHash)) {
      throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    const id = user._id.toString();
    response.json({
      token: signUserToken(id, jwtSecret),
      user: {
        id,
        email: user.email,
        name: user.name
      }
    });
  });

  router.get("/me", requireJwtUser(jwtSecret), async (request, response) => {
    const user = await User.findById(request.userId).select("_id email name").lean().exec();
    if (!user) {
      response.json({
        id: request.userId,
        email: `${request.userId}@local`,
        name: request.userId
      });
      return;
    }

    response.json({
      id: user._id.toString(),
      email: user.email,
      name: user.name
    });
  });

  router.get("/providers", (_request, response) => {
    response.json({
      github: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
      google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
    });
  });

  router.get("/oauth/:provider", (request, response) => {
    const provider = String(request.params.provider ?? "").toLowerCase();
    if (provider !== "github" && provider !== "google") {
      throw new ApiError(400, "INVALID_OAUTH_PROVIDER", "Supported OAuth providers are github and google");
    }

    const baseUrl = (process.env.OAUTH_REDIRECT_BASE_URL ?? "http://localhost:8080").replace(/\/+$/, "");
    const callbackUrl = `${baseUrl}/api/auth/oauth/${provider}/callback`;
    const state = randomBytes(24).toString("hex");

    if (provider === "github") {
      const clientId = process.env.GITHUB_CLIENT_ID?.trim();
      const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
      if (!clientId || !clientSecret) {
        throw new ApiError(501, "OAUTH_NOT_CONFIGURED", "GitHub OAuth2 credentials are not configured");
      }
      response.cookie("oauth_state", state, { httpOnly: true, sameSite: "lax", path: "/api/auth" });
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: callbackUrl,
        scope: "read:user user:email",
        state
      });
      response.redirect(302, `https://github.com/login/oauth/authorize?${params.toString()}`);
      return;
    }

    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      throw new ApiError(501, "OAUTH_NOT_CONFIGURED", "Google OAuth2 credentials are not configured");
    }
    response.cookie("oauth_state", state, { httpOnly: true, sameSite: "lax", path: "/api/auth" });
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callbackUrl,
      response_type: "code",
      scope: "openid email profile",
      state
    });
    response.redirect(302, `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  });

  router.get("/oauth/:provider/callback", async (request, response) => {
    const provider = String(request.params.provider ?? "").toLowerCase();
    if (provider !== "github" && provider !== "google") {
      response.redirect(302, "/?auth_error=Unsupported+OAuth+provider");
      return;
    }

    const code = typeof request.query.code === "string" ? request.query.code : "";
    const state = typeof request.query.state === "string" ? request.query.state : "";
    const cookieState = readCookie(request.get("cookie"), "oauth_state");
    response.clearCookie("oauth_state", { path: "/api/auth" });

    if (!code || !state || !cookieState || state !== cookieState) {
      response.redirect(302, "/?auth_error=Invalid+OAuth+state");
      return;
    }

    const baseUrl = (process.env.OAUTH_REDIRECT_BASE_URL ?? "http://localhost:8080").replace(/\/+$/, "");
    const callbackUrl = `${baseUrl}/api/auth/oauth/${provider}/callback`;

    try {
      const profile =
        provider === "github"
          ? await exchangeGitHubCode(code, callbackUrl)
          : await exchangeGoogleCode(code, callbackUrl);

      const normalizedEmail = profile.email.toLowerCase();
      let user = await User.findOne({ email: normalizedEmail }).exec();
      if (!user) {
        user = await User.create({
          email: normalizedEmail,
          name: profile.name.slice(0, 80) || normalizedEmail.split("@")[0] || "Developer",
          oauthProviders: { [provider]: profile.providerId }
        });
      } else {
        user.set(`oauthProviders.${provider}`, profile.providerId);
        await user.save();
      }

      const token = signUserToken(user._id.toString(), jwtSecret);
      response.redirect(
        302,
        `/?auth_token=${encodeURIComponent(token)}&auth_provider=${encodeURIComponent(provider)}`
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : "OAuth sign-in failed";
      response.redirect(302, `/?auth_error=${encodeURIComponent(msg)}`);
    }
  });

  return router;
}

function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (rawKey === name) {
      const value = rest.join("=");
      return value ? decodeURIComponent(value) : undefined;
    }
  }
  return undefined;
}

async function exchangeGitHubCode(
  code: string,
  redirectUri: string
): Promise<{ providerId: string; email: string; name: string }> {
  const clientId = process.env.GITHUB_CLIENT_ID?.trim() ?? "";
  const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim() ?? "";
  if (!clientId || !clientSecret) {
    throw new Error("GitHub OAuth2 credentials are not configured");
  }

  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri
    })
  });
  const tokenData = (await tokenRes.json()) as { access_token?: string; error?: string };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(tokenData.error ?? "GitHub token exchange failed");
  }

  const headers = {
    Authorization: `Bearer ${tokenData.access_token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "Cloud-IDE"
  };

  const userRes = await fetch("https://api.github.com/user", { headers });
  if (!userRes.ok) throw new Error("Failed to fetch GitHub user");
  const userData = (await userRes.json()) as { id: number | string; name?: string; login?: string; email?: string | null };

  let email = userData.email ?? "";
  if (!email) {
    const emailsRes = await fetch("https://api.github.com/user/emails", { headers });
    if (emailsRes.ok) {
      const emails = (await emailsRes.json()) as Array<{ email: string; primary: boolean; verified: boolean }>;
      const primary = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
      email = primary?.email ?? "";
    }
  }
  if (!email) throw new Error("No verified email returned by GitHub");

  return {
    providerId: String(userData.id),
    email,
    name: userData.name || userData.login || email.split("@")[0] || "GitHub User"
  };
}

async function exchangeGoogleCode(
  code: string,
  redirectUri: string
): Promise<{ providerId: string; email: string; name: string }> {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() ?? "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "";
  if (!clientId || !clientSecret) {
    throw new Error("Google OAuth2 credentials are not configured");
  }

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
      grant_type: "authorization_code"
    }).toString()
  });
  const tokenData = (await tokenRes.json()) as { access_token?: string; error?: string };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(tokenData.error ?? "Google token exchange failed");
  }

  const userRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` }
  });
  if (!userRes.ok) throw new Error("Failed to fetch Google userinfo");
  const userData = (await userRes.json()) as {
    sub: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  if (!userData.email || userData.email_verified === false) {
    throw new Error("No verified email returned by Google");
  }

  return {
    providerId: userData.sub,
    email: userData.email,
    name: userData.name || userData.email.split("@")[0] || "Google User"
  };
}
