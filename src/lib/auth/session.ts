import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import type { Perspective, UserAccount } from "@/lib/app-types";
import { feedbackEnvironmentValue } from "@/lib/server/platform-storage";

const COOKIE_NAME = "gt_session";
const DEMO_HASH = "$2b$10$d9KMjWW4v3vkV2yBQt/p4emWCUrp4jBy5jriaoAul9kf9evg//hNK";

type SessionPayload = UserAccount & { expiresAt: number };

const accounts: Array<UserAccount & { passwordEnv: string }> = [
  {
    id: "usr-gio",
    username: "gio",
    displayName: "გიორგი — GT ადმინისტრატორი",
    shortName: "გიო",
    perspective: "admin",
    passwordEnv: "INITIAL_GIO_PASSWORD",
  },
  {
    id: "usr-service",
    username: "gt-service",
    displayName: "GT სერვისის დეპარტამენტი",
    shortName: "GT სერვისი",
    perspective: "service",
    passwordEnv: "INITIAL_SERVICE_PASSWORD",
  },
  {
    id: "usr-office",
    username: "tbilservice-office",
    displayName: "თბილსერვისის ოფისი",
    shortName: "თბილსერვისი",
    perspective: "office",
    passwordEnv: "INITIAL_OFFICE_PASSWORD",
  },
  {
    id: "usr-inspection",
    username: "tbilservice-inspection",
    displayName: "თბილსერვისის ინსპექცია",
    shortName: "ინსპექცია",
    perspective: "inspection",
    passwordEnv: "INITIAL_INSPECTION_PASSWORD",
  },
];

function sessionSecret() {
  const value = feedbackEnvironmentValue("SESSION_SECRET") ?? process.env.SESSION_SECRET;
  if (value) return new TextEncoder().encode(value);
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET is required in production");
  }
  return new TextEncoder().encode("local-development-only-change-this-secret-2026");
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function authenticate(username: string, password: string) {
  const account = accounts.find(
    (candidate) => candidate.username.toLowerCase() === username.trim().toLowerCase(),
  );
  if (!account) {
    await bcrypt.compare(password, DEMO_HASH);
    return null;
  }

  const configuredPassword = feedbackEnvironmentValue(account.passwordEnv) ?? process.env[account.passwordEnv];
  if (process.env.NODE_ENV === "production" && !configuredPassword) return null;
  const valid = configuredPassword
    ? safeEqual(password, configuredPassword)
    : await bcrypt.compare(password, DEMO_HASH);
  if (!valid) return null;

  const { passwordEnv: _passwordEnv, ...user } = account;
  return user;
}

export async function createSession(user: UserAccount) {
  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  const token = await new SignJWT({ ...user, expiresAt })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt / 1000))
    .sign(sessionSecret());

  const jar = await cookies();
  jar.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    expires: new Date(expiresAt),
    path: "/",
  });
}

export async function clearSession() {
  const jar = await cookies();
  jar.set(COOKIE_NAME, "", { httpOnly: true, expires: new Date(0), path: "/" });
}

export async function getSession(): Promise<SessionPayload | null> {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  if (!token) return null;
  try {
    const result = await jwtVerify(token, sessionSecret(), { algorithms: ["HS256"] });
    const payload = result.payload as unknown as SessionPayload;
    if (!payload.id || !payload.perspective || payload.expiresAt < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function effectivePerspective(
  user: UserAccount,
  requested?: string | null,
): Perspective {
  if (user.perspective !== "admin") return user.perspective;
  const options: Perspective[] = ["admin", "service", "office", "inspection"];
  return options.includes(requested as Perspective) ? (requested as Perspective) : "admin";
}
