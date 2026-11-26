import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { RouterProvider } from "@tanstack/react-router";
import { APP_FONT, appTheme } from "./design-system.ts";
import "@fontsource-variable/inter/wght.css";
import "@mantine/core/styles.css";
import "./design-system.css";
import "./interaction-states.css";
import "./print.css";
import { appRouter } from "./router.ts";

const rootElement = document.getElementById("root");
if (rootElement === null) {
  throw new Error("Application root element was not found");
}

const FONT_WAIT_MS = 1000;

/**
 * The app's font ships with it. The first paint waits for it, briefly, so text is laid out and
 * measured once and in the same font in every browser.
 */
async function start(root: HTMLElement) {
  await Promise.race([
    document.fonts.load(`1em ${APP_FONT}`).catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS)),
  ]);
  createRoot(root).render(
    <StrictMode>
      <MantineProvider theme={appTheme} forceColorScheme="light">
        <RouterProvider router={appRouter} />
      </MantineProvider>
    </StrictMode>,
  );
}

void start(rootElement);
