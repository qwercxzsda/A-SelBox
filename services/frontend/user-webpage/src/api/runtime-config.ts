import { isJsonObject } from "./validation.ts";

export interface ApiClientConfig {
  supabaseUrl: string;
  publishableKey: string;
}

export function validateApiConfig(config: ApiClientConfig): ApiClientConfig {
  let url: URL;
  try {
    url = new URL(config.supabaseUrl);
  } catch {
    throw new Error("Supabase URL must be a valid HTTP or HTTPS origin");
  }
  const localHosts = new Set(["localhost", "127.0.0.1", "[::1]", "host.docker.internal"]);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && localHosts.has(url.hostname))) ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    !/^\/*$/.test(url.pathname)
  ) {
    throw new Error("Supabase URL must be an HTTPS origin or a local development HTTP origin");
  }

  const publishableKey = config.publishableKey.trim();
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)) {
    throw new Error("A Supabase publishable key is required");
  }
  return { supabaseUrl: url.origin, publishableKey };
}

function readEnvironmentConfig(environment: unknown): ApiClientConfig {
  if (!isJsonObject(environment)) {
    throw new Error("VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY must be configured");
  }
  const supabaseUrl = environment.VITE_SUPABASE_URL;
  const publishableKey = environment.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (typeof supabaseUrl !== "string" || supabaseUrl.trim() === "") {
    throw new Error("VITE_SUPABASE_URL must be configured");
  }
  if (typeof publishableKey !== "string" || publishableKey.trim() === "") {
    throw new Error("VITE_SUPABASE_PUBLISHABLE_KEY must be configured");
  }
  return { supabaseUrl, publishableKey };
}

/** Same-origin is opt-in; all resolved URLs and public keys use the normal validation. */
export function readRuntimeConfig(environment: unknown, browserOrigin: string): ApiClientConfig {
  const config = readEnvironmentConfig(environment);
  return validateApiConfig({
    ...config,
    supabaseUrl: config.supabaseUrl === "same-origin" ? browserOrigin : config.supabaseUrl,
  });
}

export function validateBuildConfig(environment: unknown): void {
  // The deployment origin is unknown at build time. This value validates only;
  // runtime consumers always supply the actual browser origin.
  readRuntimeConfig(environment, "https://same-origin.invalid");
}
