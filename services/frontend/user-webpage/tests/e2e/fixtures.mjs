import { expect } from "@playwright/test";
import { createFixtureState } from "./mocks/state.mjs";
import { createReplies, trackRequests } from "./mocks/http.mjs";
import { AUTH_PATHS, createAuthHandlers } from "./mocks/auth.mjs";
import { ACCOUNT_PATHS, respondWithAccounts } from "./mocks/accounts.mjs";
import { respondWithInvitations } from "./mocks/invitations.mjs";
import { respondWithCount } from "./mocks/counts.mjs";
import { respondWithSourceRows } from "./mocks/source-rows.mjs";
import { RAW_DATA_PATHS, respondWithRawData } from "./mocks/raw-data.mjs";
import { respondWithLatestDate, respondWithSummary } from "./mocks/summaries.mjs";
import { respondWithTransactions } from "./mocks/transactions.mjs";
import { respondWithOptions } from "./mocks/options.mjs";
import { respondWithWorkspaceLists } from "./mocks/workspace-lists.mjs";
import { transactionPageParams } from "./transaction-page-fixtures.mjs";
import { respondWithPayouts } from "./mocks/payouts.mjs";
import { respondWithPayoutReadiness } from "./mocks/payout-readiness.mjs";
import { REVIEW_PATHS, respondWithFinancialReview } from "./mocks/financial-review.mjs";
import { respondWithSkuConfiguration } from "./mocks/sku-configuration.mjs";
import { ASSIGNMENT_PATHS, respondWithAssignments } from "./mocks/assignments.mjs";
import { rpcCallError } from "./mocks/rpc-signatures.mjs";

export function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Resolve either outcome, then remove both listeners so later requests cannot retain callbacks. */
export function waitForRequestSettled(page, matches) {
  return new Promise((resolve) => {
    const settled = (request) => {
      if (!matches(request)) return;
      page.off("requestfinished", settled);
      page.off("requestfailed", settled);
      resolve();
    };
    page.on("requestfinished", settled);
    page.on("requestfailed", settled);
  });
}

export async function mockSupabase(page) {
  const fixture = createFixtureState();
  const auth = createAuthHandlers(fixture);
  const track = trackRequests(page);
  await page.route("https://example.invalid/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const accessToken = request.headers().authorization?.replace("Bearer ", "");
    const user = auth.userForToken(accessToken);
    const context = { request, url, user, accessToken, route, track, ...createReplies(route) };
    if (request.method() === "OPTIONS") return context.reply({});
    fixture.events.push({ endpoint: url.pathname, user });
    const callError = rpcCallError(request, url, fixture.roles[user]);
    if (callError) {
      fixture.rejectedCalls.push({ endpoint: url.pathname, ...callError });
      return context.reply(callError.body, callError.status);
    }
    if (
      ["/rest/v1/rpc/payout_readiness", "/rest/v1/rpc/payout_setup_blockers"].includes(url.pathname)
    )
      return respondWithPayoutReadiness(fixture, context);
    if (REVIEW_PATHS.has(url.pathname)) return respondWithFinancialReview(fixture, context);
    if (ASSIGNMENT_PATHS.has(url.pathname)) return respondWithAssignments(fixture, context);
    if (
      [
        "/rest/v1/rpc/sku_configuration",
        "/rest/v1/rpc/publish_sku_configuration",
        "/rest/v1/rpc/sku_configuration_history",
      ].includes(url.pathname)
    )
      return respondWithSkuConfiguration(fixture, context);
    if (
      ["/rest/v1/rpc/payout_report_totals", "/rest/v1/rpc/payout_report_records"].includes(
        url.pathname,
      )
    )
      return respondWithPayouts(fixture, context);
    if ([...url.searchParams.values()].some((value) => /\b(sum|count|avg|min|max)\(/.test(value)))
      throw new Error("REST aggregates are disabled; use a dedicated RPC");
    if (url.pathname === "/rest/v1/rpc/transaction_totals")
      return respondWithSummary(fixture, context);
    if (url.pathname === "/rest/v1/rpc/sku_filter_options")
      return respondWithOptions(fixture, context);
    if (
      ["/rest/v1/rpc/transaction_count", "/rest/v1/rpc/source_transaction_count"].includes(
        url.pathname,
      )
    )
      return respondWithCount(fixture, context);
    if (AUTH_PATHS.has(url.pathname)) return auth.respond(context);
    if (ACCOUNT_PATHS.has(url.pathname)) return respondWithAccounts(fixture, context);
    if (url.pathname === "/functions/v1/invitations")
      return respondWithInvitations(fixture, context);
    if (
      [
        "/rest/v1/rpc/account_directory",
        "/rest/v1/company_payout_reports",
        "/rest/v1/latest_company_payout_reports",
        "/rest/v1/rpc/payout_search_months",
      ].includes(url.pathname)
    )
      return respondWithWorkspaceLists(fixture, context);
    if (url.pathname === "/rest/v1/rpc/source_transaction_page")
      return respondWithSourceRows(fixture, context);
    if (url.pathname === "/rest/v1/rpc/source_import_times")
      return context.reply([
        {
          source: "FINANCES",
          amazon_scope: "NA",
          downloaded_at: "2026-11-24T12:44:00Z",
          asked_until: null,
        },
      ]);
    if (RAW_DATA_PATHS.has(url.pathname)) return respondWithRawData(fixture, context);
    if (url.pathname !== "/rest/v1/rpc/transaction_page")
      throw new Error(`Unexpected test API request: ${url.pathname}`);
    const args = request.postDataJSON();
    url.search = transactionPageParams(args).toString();
    if (args.p_limit === 1) return respondWithLatestDate(fixture, context);
    return respondWithTransactions(fixture, context, args);
  });
  await page.goto("/");
  // The page loads before the app starts.
  await page.locator(".app-shell").waitFor();
  return fixture;
}

export async function signIn(page, user = "member-a") {
  await page.getByLabel(/^Email/).fill(`${user}@example.test`);
  await page.getByLabel(/^Password/).fill("synthetic-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
}

export function rowWithSku(page, sku) {
  return page.getByRole("row").filter({ has: page.getByRole("cell", { name: sku, exact: true }) });
}

export async function captureResponsiveReview(page, testInfo, name, fullPage = true) {
  if (process.env.PLAYWRIGHT_CAPTURE_REVIEW !== "1") return;
  const initialViewport = page.viewportSize();
  await page.screenshot({
    path: testInfo.outputPath(`desktop-${name}.png`),
    fullPage,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: testInfo.outputPath(`narrow-${name}.png`),
    fullPage,
    animations: "disabled",
  });
  await page.setViewportSize(initialViewport);
}
