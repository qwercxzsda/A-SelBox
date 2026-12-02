import { readSettings } from "./settings.ts";
import { equal, ok } from "./test_support.ts";

const ENVIRONMENT = {
  SUPABASE_URL: "http://auth.test",
  SUPABASE_PUBLISHABLE_KEYS: '{"default":"sb_publishable_test","other":"sb_publishable_other"}',
  SUPABASE_SECRET_KEYS: '{"other":"sb_secret_other","default":"sb_secret_test"}',
};

Deno.test("the settings are the project's address and its two default keys", () => {
  equal(readSettings((name) => ENVIRONMENT[name as keyof typeof ENVIRONMENT]), {
    url: "http://auth.test",
    publishableKey: "sb_publishable_test",
    secretKey: "sb_secret_test",
  });
});

Deno.test("a missing or unreadable setting is named without its value", () => {
  for (const name of Object.keys(ENVIRONMENT)) {
    const unreadable = name === "SUPABASE_URL" ? ["", undefined] : [
      "",
      undefined,
      "sb_secret_text",
      "{}",
      "null",
      '{"default":""}',
      '{"default":["sb_secret_text"]}',
    ];
    for (const value of unreadable) {
      const environment: Record<string, string | undefined> = { ...ENVIRONMENT, [name]: value };
      let message = "";
      try {
        readSettings((key) => environment[key]);
      } catch (error) {
        message = (error as Error).message;
      }
      ok(message.startsWith(name), `${name} is accepted as ${value}`);
      ok(!message.includes("sb_secret"), "the message holds the value");
    }
  }
});
