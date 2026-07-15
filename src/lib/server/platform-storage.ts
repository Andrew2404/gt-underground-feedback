import { env } from "cloudflare:workers";

type FeedbackPlatformEnv = {
  [key: string]: unknown;
  DB?: D1Database;
  MEDIA?: R2Bucket;
};

const platformEnv = env as unknown as FeedbackPlatformEnv;

export function feedbackDatabase() {
  return platformEnv.DB ?? null;
}

export function feedbackMediaBucket() {
  return platformEnv.MEDIA ?? null;
}

export function feedbackEnvironmentValue(key: string) {
  const value = platformEnv[key];
  return typeof value === "string" ? value : undefined;
}
