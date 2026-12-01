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
    if (!user || !verifyPassword(input.password, user.passwordHash)) {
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

  return router;
}
