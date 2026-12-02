import { field, parseJson } from "./values.ts";

/** Where the project's services are and the keys that reach them. */
export interface Settings {
  url: string;
  publishableKey: string;
  secretKey: string;
}

type Environment = (name: string) => string | undefined;

/**
 * Local and hosted Edge Functions provide the same three variables. The two keys variables are JSON
 * objects of key names and keys, and the function uses the key named `default`.
 */
export function readSettings(environment: Environment): Settings {
  return {
    url: variable(environment, "SUPABASE_URL"),
    publishableKey: defaultKey(environment, "SUPABASE_PUBLISHABLE_KEYS"),
    secretKey: defaultKey(environment, "SUPABASE_SECRET_KEYS"),
  };
}

function variable(environment: Environment, name: string): string {
  const value = environment(name);
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

function defaultKey(environment: Environment, name: string): string {
  const key = field(parseJson(variable(environment, name)), "default");
  if (typeof key !== "string" || !key) throw new Error(`${name} has no default key.`);
  return key;
}
