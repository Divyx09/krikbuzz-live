import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getCollections, isDuplicateKeyError } from "../db/mongo.js";
import {
  hashPassword,
  signAuthToken,
  toPublicUser,
  verifyPassword,
} from "../lib/auth.js";
import { AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";

export const signupSchema = z.object({
  email: z.string().trim().email("Valid email is required").max(254),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password is too long"),
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name must be at most 80 characters"),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
});

export const authRouter = Router();

authRouter.post("/signup", async (req, res) => {
  const input = signupSchema.parse(req.body);
  const email = input.email.toLowerCase();
  const passwordHash = await hashPassword(input.password);
  const { users } = await getCollections();

  // Role is always forced to 'fan' server-side; client-supplied roles are ignored.
  const newUser = {
    email,
    password_hash: passwordHash,
    name: input.name,
    role: "fan",
    created_at: new Date(),
  };

  try {
    const result = await users.insertOne(newUser);
    const created = { ...newUser, _id: result.insertedId };
    const publicUser = toPublicUser(created);
    const token = signAuthToken(publicUser);

    res.status(201).json({
      token,
      user: publicUser,
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      throw new AppError(
        409,
        "An account with this email already exists",
        "EMAIL_EXISTS"
      );
    }
    throw err;
  }
});

authRouter.post("/login", async (req, res) => {
  const input = loginSchema.parse(req.body);
  const email = input.email.toLowerCase();
  const { users } = await getCollections();

  const userDoc = await users.findOne({ email });
  if (!userDoc) {
    throw new AppError(401, "Invalid email or password", "INVALID_CREDENTIALS");
  }

  const valid = await verifyPassword(input.password, userDoc.password_hash);
  if (!valid) {
    throw new AppError(401, "Invalid email or password", "INVALID_CREDENTIALS");
  }

  const publicUser = toPublicUser(userDoc);
  const token = signAuthToken(publicUser);

  res.status(200).json({
    token,
    user: publicUser,
  });
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const userId = req.user.sub;
  if (!ObjectId.isValid(userId)) {
    throw new AppError(401, "Invalid authentication token", "INVALID_TOKEN");
  }

  const { users } = await getCollections();
  const userDoc = await users.findOne({ _id: new ObjectId(userId) });
  if (!userDoc) {
    throw new AppError(404, "User account not found", "USER_NOT_FOUND");
  }

  res.status(200).json({ user: toPublicUser(userDoc) });
});
