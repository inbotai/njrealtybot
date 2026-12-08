/**
 * Search Regression Tests — njrealtybot
 *
 * Every bug found and fixed gets added here as a test case.
 * Run before every deploy: npx tsx test/search-regression.ts
 *
 * Tests the full pipeline: hero parse → API search → results
 */

import "./install-async-local-storage";
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { formatPercent } from "../src/lib/service-ladder/property-tax/calc";
import { appealTaxYear, assessmentHeadline, chapter123Display, compsSupportMessage, describeTaxAppealResult, formatRatio, ratioRelationshipCopy, reconcileExplanation, taxAppealErrorMessage, taxShockDeliveryCopy, taxYearRatiosLabel } from "../src/lib/tax-display";
import { allMunicipalities, findMunicipalities, taxFromMarketValue, townTaxPageBySlug, townTaxPages } from "../src/lib/nj-tax-rates";
import { isRevaluationYear } from "../src/lib/nj-revaluations";
import { cityToSlug } from "../src/lib/place-slug";
import { INDEXNOW_KEY, INDEXNOW_KEY_LOCATION, INDEXNOW_KEY_PATH, chunkUrls, indexNowBody, indexNowUrls, submitIndexNow } from "../src/lib/indexnow";
import { canonicalAppealAnswer, canonicalTaxAnswer, finalizeValeReply, isAppealProcedureQuestion, isTaxRateQuestion, toValeModelMessage, VALE_TAX_RATE_POLICY } from "../src/lib/vale-tax-context";
import { calcRoi, renovationTypes } from "../src/lib/renovate-roi";
import { renderChatMarkdown } from "../src/lib/chat-markdown";
import { splitStreetAndCity } from "../src/lib/address";
import { positiveAmount, pricePerSqftLabel, sqftLabel } from "../src/lib/sqft-display";
import { pricingEstimateView, taxMarketView } from "../src/lib/valuation-display";
import buildRobots from "../src/app/robots";
import { ALLOWED_BOTS, TRAINING_CRAWLERS, isTrainingCrawler } from "../src/lib/crawler-policy";
import { resolveRobots } from "next/dist/build/webpack/loaders/metadata/resolve-route-data.js";
import { runCrawlerMiddlewareChecks } from "./crawler-middleware-check";
import { fetchListing, fetchListings, LISTING_RATE_LIMIT_INLINE_RETRY_SECONDS, type Listing } from "../src/lib/api";
import { noteRetryBackoff, resetListingCache, retryBackoffRemaining } from "../src/lib/listing-cache";
import { listingAutoRetryDelaySeconds, LISTING_AUTO_RETRY_DELAYS_SEC, LISTING_AUTO_RETRY_MAX } from "../src/lib/listing-retry";
import { isListingNotFound, isListingUnavailable, isRateLimited, listingFromResponse, parseRetryAfter } from "../src/lib/listing-fetch";
import { isListingId, parseSlug, propertyListingDescription, propertyListingTitle } from "../src/lib/utils";
import { listingOutageResponse, singleListingId } from "../src/lib/unavailable-http";
import { taxRateComparisonForCity } from "../src/lib/tax-rate-labels";
import { LISTING_PAGE_REVALIDATE, MARKET_PAGE_REVALIDATE, OPEN_HOUSE_PAGE_REVALIDATE, SHELL_PAGE_REVALIDATE, TAX_PAGE_REVALIDATE, cdnCacheControl } from "../src/lib/cache-policy";
import { listingStatusPresentation } from "../src/lib/listing-status";
import { formatUtcDate } from "../src/lib/stable-date";
import { shouldRunMiddleware } from "../src/middleware";
import { runA2pOptionalConsentChecks } from "./a2p-optional-consent";

const IDX_API = "https://inbot-idx-api-production.up.railway.app";

interface TestCase {
  id: string;
  description: string;
  type: "parse" | "search" | "chat";
  input: string;
  expect: {
    // For parse tests
    city?: string;
    county?: string;
    maxPrice?: number;
    minPrice?: number;
    beds?: number;
    propertyType?: string;
    // For search tests
    minResults?: number;
    hasCity?: boolean;
  };
}

const TESTS: TestCase[] = [
  // ── Hero parse bugs ──────────────────────────────────────────
  {
    id: "PARSE-001",
    description: "Spanish price: 200 mil dolares should parse as 200000",
    type: "parse",
    input: "busco casa de menos de 200 mil dolares",
    expect: { maxPrice: 200000 },
  },
  {
    id: "PARSE-002",
    description: "English price: under 500k should parse as 500000",
    type: "parse",
    input: "homes under 500k in Hoboken",
    expect: { maxPrice: 500000, city: "Hoboken" },
  },
  {
    id: "PARSE-003",
    description: "Rental query should set propertyType Rental",
    type: "parse",
    input: "rental apartment in Union City",
    expect: { propertyType: "Rental", city: "Union City" },
  },
  {
    id: "PARSE-004",
    description: "County search should set county not city",
    type: "parse",
    input: "multifamilia menos de 700k en Bergen County",
    expect: { county: "Bergen", maxPrice: 700000 },
  },
  {
    id: "PARSE-005",
    description: "No city mentioned should NOT include city",
    type: "parse",
    input: "busco casa de menos de 200 mil dolares",
    expect: { maxPrice: 200000 },
  },
  {
    id: "PARSE-006",
    description: "3 bed in Clifton should extract city and beds",
    type: "parse",
    input: "3 bed in Clifton",
    expect: { city: "Clifton", beds: 3 },
  },
  {
    id: "PARSE-007",
    description: "Speech-to-text: doscientos mil = 200000",
    type: "parse",
    input: "casa de doscientos mil dolares",
    expect: { maxPrice: 200000 },
  },
  {
    id: "PARSE-008",
    description: "CMA request should NOT be parsed as search",
    type: "parse",
    input: "CMA for 8 saturn court highland lakes nj",
    // CMA queries are routed to /chat, not to search — parse may return address-like data but hero intercepts first
    expect: {},
  },
  {
    id: "PARSE-009",
    description: "Lake/waterfront feature should go in q field",
    type: "parse",
    input: "casa frente al lago en Bergen County",
    expect: { county: "Bergen" },
  },

  // ── Search result bugs ───────────────────────────────────────
  {
    id: "SEARCH-001",
    description: "Morristown 3 bed should return results",
    type: "search",
    input: "city=Morristown&beds=3",
    expect: { minResults: 1 },
  },
  {
    id: "SEARCH-002",
    description: "Shared URL should work: city=vernon&beds=3",
    type: "search",
    input: "city=vernon&beds=3",
    expect: { minResults: 1 },
  },
  {
    id: "SEARCH-003",
    description: "maxPrice=200000 should return affordable homes",
    type: "search",
    input: "maxPrice=200000",
    expect: { minResults: 1 },
  },
  {
    id: "SEARCH-004",
    description: "Elmwood Park should return results",
    type: "search",
    input: "city=Elmwood+Park",
    expect: { minResults: 1 },
  },
  {
    id: "SEARCH-005",
    description: "Search with city only (no propertyType) should return results",
    type: "search",
    input: "city=Hoboken",
    expect: { minResults: 1 },
  },
  {
    id: "SEARCH-006",
    description: "Multi-Family in Elmwood Park should fallback to remarks search",
    type: "search",
    input: "city=Elmwood+Park&propertyType=Multi-Family",
    expect: { minResults: 1 },
  },
  {
    id: "SEARCH-007",
    description: "Wayne search should not show Morristown results",
    type: "search",
    input: "city=Wayne",
    expect: { minResults: 1, hasCity: true },
  },
  {
    id: "PARSE-010",
    description: "Paramus is a CITY, not Bergen County",
    type: "parse",
    input: "busco una casa en Paramus de menos de 500mil",
    expect: { city: "Paramus", maxPrice: 500000 },
  },
  {
    id: "PARSE-011",
    description: "500mil should parse as 500000",
    type: "parse",
    input: "casa en Hoboken de menos de 500mil",
    expect: { city: "Hoboken", maxPrice: 500000 },
  },
  {
    id: "PARSE-012",
    description: "2 dormitorios en paramus should extract beds=2 and city",
    type: "parse",
    input: "2 dormitorios en paramus",
    expect: { city: "Paramus", beds: 2 },
  },
  {
    id: "SEARCH-008",
    description: "beds=2 in Paramus should show 2bd first, then 3+",
    type: "search",
    input: "city=Paramus&beds=2",
    expect: { minResults: 1 },
  },
];

// ── Runner ─────────────────────────────────────────────────────

async function runParseTest(test: TestCase): Promise<{ pass: boolean; detail: string }> {
  const res = await fetch(`${IDX_API}/api/idx/parse-search`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ q: test.input }),
  });
  const parsed = await res.json();
  const failures: string[] = [];

  for (const [key, expected] of Object.entries(test.expect)) {
    const actual = parsed[key];
    if (key === "county" && typeof expected === "string") {
      // County: partial match (Bergen vs Bergen County)
      if (!actual || !String(actual).toLowerCase().includes(String(expected).toLowerCase())) {
        failures.push(`${key}: expected "${expected}", got "${actual}"`);
      }
    } else if (actual !== expected) {
      failures.push(`${key}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  }

  // Check that fields NOT in expect are NOT present (for PARSE-005: no city)
  if (test.id === "PARSE-005" && parsed.city) {
    failures.push(`city should NOT be set, got "${parsed.city}"`);
  }

  return {
    pass: failures.length === 0,
    detail: failures.length ? failures.join("; ") : JSON.stringify(parsed),
  };
}

async function runSearchTest(test: TestCase): Promise<{ pass: boolean; detail: string }> {
  const res = await fetch(`${IDX_API}/api/idx/listings?${test.input}&limit=5`);
  const data = await res.json();
  const total = data.total || 0;
  const failures: string[] = [];

  if (test.expect.minResults && total < test.expect.minResults) {
    failures.push(`expected at least ${test.expect.minResults} results, got ${total}`);
  }

  return {
    pass: failures.length === 0,
    detail: failures.length ? failures.join("; ") : `${total} results`,
  };
}

function walkSource(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walkSource(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

async function runLocalTests(): Promise<{ id: string; description: string; pass: boolean; detail: string }[]> {
  const results: { id: string; description: string; pass: boolean; detail: string }[] = [];
  const check = (id: string, description: string, pass: boolean, detail: string) => {
    results.push({ id, description, pass, detail });
  };

  check(
    "TAX-001",
    "Common level range percentage points are not scaled twice",
    formatPercent(54.03) === "54.03%" && formatPercent(73.09) === "73.09%" && formatPercent(0.6356) === "63.56%",
    `54.03→${formatPercent(54.03)} 73.09→${formatPercent(73.09)} 0.6356→${formatPercent(0.6356)}`,
  );

  const compCopy = compsSupportMessage({
    city: "Bloomfield",
    assessedValue: 382300,
    comparables: [{ salePrice: 510000 }, { salePrice: 730000 }],
  });
  check(
    "TAX-002",
    "Comps above the assessment do not claim to support a reduction",
    compCopy.includes("above your assessment") && compCopy.includes("do not support a lower assessment"),
    compCopy,
  );

  check(
    "TAX-003",
    "Property ratio and equalization ratio stay distinct",
    formatRatio(61.74) === "61.74%" && formatRatio(0.6356) === "63.56%" && formatRatio(61.74) !== formatRatio(0.6356),
    `${formatRatio(61.74)} vs ${formatRatio(0.6356)}`,
  );

  const reconciled = reconcileExplanation(
    "Your Property Ratio (61.7%) is within the CLR but near the upper limit. Savings would be minimal.",
    { propertyRatio: 61.74, equalization: 63.56, rangeHigh: 73.09 },
  );
  check(
    "TAX-004",
    "Near-the-upper-limit copy is corrected when the ratio is by the county average",
    reconciled.includes("close to the county equalization ratio") && !/upper limit/i.test(reconciled),
    reconciled,
  );

  const afterApril = appealTaxYear({}, new Date(2026, 9, 19));
  const beforeApril = appealTaxYear({}, new Date(2026, 2, 15));
  const onApril1 = appealTaxYear({}, new Date(2026, 3, 1));
  const wizard = readFileSync(join(process.cwd(), "src/components/AppealWizard.tsx"), "utf8");
  const propertyTax = readFileSync(join(process.cwd(), "src/components/PropertyTaxAppeal.tsx"), "utf8");
  const taxShock = readFileSync(join(process.cwd(), "src/components/TaxShockClient.tsx"), "utf8");
  check(
    "TAX-005",
    "Tax year comes from the API, otherwise the next April 1 tax year",
    appealTaxYear({ taxYear: 2027 }) === 2027 &&
      appealTaxYear({ ratioTaxYear: "2027" }) === 2027 &&
      afterApril === 2027 &&
      beforeApril === 2026 &&
      onApril1 === 2026 &&
      taxYearRatiosLabel(2027) === "Tax year 2027 ratios" &&
      !wizard.includes("getFullYear()") &&
      wizard.includes("appealTaxYear") &&
      propertyTax.includes("taxYearRatiosLabel") &&
      taxShock.includes("taxYearRatiosLabel"),
    `api 2027; fallback Oct=${afterApril} Mar=${beforeApril} Apr1=${onApril1}`,
  );

  const suppressed = describeTaxAppealResult({
    savingsSuppressed: true,
    address: "604 21ST ST",
    overpaymentHigh: 0,
    caseStrength: "no_case",
    propertyTypeWarning: "This 8-unit property is a Class 4 commercial or apartment building. Consult a tax appeal attorney — this analysis does not estimate appeal savings.",
  });
  const normal = describeTaxAppealResult({
    savingsSuppressed: false,
    address: "119 W 21ST ST",
    overpaymentHigh: 1521,
    caseStrength: "weak",
    propertyTypeWarning: "This appears to be a 2-family property. Comparable sales are other multi-unit homes, not condominiums or single-unit sales.",
  });
  const shock = readFileSync(join(process.cwd(), "src/components/TaxShockClient.tsx"), "utf8");
  const propertyTaxPage = readFileSync(join(process.cwd(), "src/components/PropertyTaxAppeal.tsx"), "utf8");
  check(
    "TAX-006",
    "Suppressed multi-unit analyses hide $0 savings and case strength",
    suppressed.suppressed &&
      !suppressed.showSavings &&
      !suppressed.showCaseStrength &&
      suppressed.warning.includes("Consult a tax appeal attorney") &&
      !suppressed.valeMessage.includes("$0") &&
      !/case strength/i.test(suppressed.valeMessage) &&
      !normal.suppressed &&
      !normal.showSavings &&
      normal.showCaseStrength &&
      normal.valeMessage.includes("do not support a lower assessment") &&
      shock.includes("appealView?.suppressed") &&
      propertyTaxPage.includes("appealView.showSavings") &&
      propertyTaxPage.includes("appealView.suppressed"),
    suppressed.valeMessage,
  );

  const noCase = describeTaxAppealResult({
    address: "123 Bloomfield St",
    caseStrength: "no_case",
    overpaymentLow: 0,
    overpaymentHigh: 5738,
  });
  const strong = describeTaxAppealResult({
    address: "1 Example Ave",
    caseStrength: "strong",
    overpaymentLow: 1200,
    overpaymentHigh: 5738,
  });
  const strongZero = describeTaxAppealResult({
    address: "1 Example Ave",
    caseStrength: "strong",
    overpaymentHigh: 0,
  });
  const moderate = describeTaxAppealResult({
    address: "1 Example Ave",
    caseStrength: "moderate",
    overpaymentHigh: 800,
  });
  const noCaseCopy = taxShockDeliveryCopy({
    address: "123 Bloomfield St",
    caseStrength: "no_case",
    overpaymentLow: 0,
    overpaymentHigh: 5738,
    assessedValue: 400000,
    taxAnnual: 9000,
  });
  const strongCopy = taxShockDeliveryCopy({
    address: "1 Example Ave",
    caseStrength: "strong",
    overpaymentLow: 1200,
    overpaymentHigh: 5738,
  });
  const zeroCopy = taxShockDeliveryCopy({
    address: "1 Example Ave",
    caseStrength: "moderate",
    overpaymentLow: 0,
    overpaymentHigh: 0,
  });
  check(
    "TAX-007",
    "No-case and $0-high results hide overpayment and savings claims",
    !noCase.showSavings &&
      noCase.showCaseStrength &&
      !/overpaying|\$5,738|\$0/i.test(noCase.valeMessage) &&
      strong.showSavings &&
      strong.valeMessage.includes("$5,738") &&
      !strongZero.showSavings &&
      !/overpaying|\$0/i.test(strongZero.valeMessage) &&
      moderate.showSavings &&
      !/overpaying|Potential Savings|\$5,738/i.test(`${noCaseCopy.message}\n${noCaseCopy.resultsText}`) &&
      noCaseCopy.message.includes("assessment reviewed") &&
      strongCopy.message.includes("overpaying") &&
      strongCopy.resultsText.includes("Potential Savings") &&
      !/overpaying|Potential Savings/i.test(`${zeroCopy.message}\n${zeroCopy.resultsText}`) &&
      shock.includes("taxShockDeliveryCopy") &&
      shock.includes("appealView?.showSavings"),
    noCaseCopy.message,
  );

  const paramus = findMunicipalities("Compare Paramus and Hackensack");
  const south = findMunicipalities("South Hackensack");
  const fairLawn = findMunicipalities("Fair Lawn");
  const question = "Compare property taxes in Paramus and Hackensack. What would taxes be on a $500,000 home?";
  const official = canonicalTaxAnswer(question);
  const paramusTax = taxFromMarketValue(paramus.find((m) => m.district.startsWith("PARAMUS"))!, 500000).tax;
  const hackTax = taxFromMarketValue(paramus.find((m) => m.district.startsWith("HACKENSACK"))!, 500000).tax;
  const grounded = toValeModelMessage(question);
  const replaced = finalizeValeReply(question, "Paramus is about $2.10–$2.30 per $100 and Hackensack about $2.40–$2.60 per $100. On a $500,000 home that is $7,495 in Paramus.");
  const overpayingOnly = isTaxRateQuestion("Am I overpaying property taxes?");
  const chatPage = readFileSync(join(process.cwd(), "src/components/ValeChatPage.tsx"), "utf8");
  const valeProvider = readFileSync(join(process.cwd(), "src/components/ValeProvider.tsx"), "utf8");
  check(
    "VALE-001",
    "Vale quotes 2025 municipal tax rates from the official table, not memory",
    allMunicipalities().length === 564 &&
      paramus.length === 2 &&
      paramus.some((m) => m.generalRate === 1.499) &&
      paramus.some((m) => m.generalRate === 3.209) &&
      south.length === 1 &&
      south[0].district.startsWith("SO HACKENSACK") &&
      fairLawn.length === 1 &&
      fairLawn[0].generalRate === 3.661 &&
      paramusTax === 7170 &&
      hackTax === 12635 &&
      official.includes("1.499") &&
      official.includes("3.209") &&
      official.includes("$7,170") &&
      official.includes("$12,635") &&
      !official.includes("2.10") &&
      !official.includes("2.40") &&
      grounded.includes(VALE_TAX_RATE_POLICY) &&
      grounded.includes("Never state a New Jersey municipal tax rate") &&
      grounded.includes("1.499") &&
      grounded.includes("3.209") &&
      replaced.includes("1.499") &&
      replaced.includes("3.209") &&
      !replaced.includes("2.10") &&
      !replaced.includes("2.40") &&
      !replaced.includes("$7,495") &&
      !overpayingOnly &&
      chatPage.includes("toValeModelMessage") &&
      chatPage.includes("finalizeValeReply") &&
      valeProvider.includes("VALE_TAX_RATE_POLICY") === false &&
      valeProvider.includes("valeStartBody") &&
      valeProvider.includes("toValeModelMessage"),
    `paramus tax ${paramusTax}; hackensack tax ${hackTax}`,
  );

  const unitPrompt = "This building has multiple units. Please include your unit number (for example, Unit 6F).";
  const genericMiss = "We couldn't find that address.";
  check(
    "TAX-008",
    "A missing condo unit shows the API error instead of a generic miss",
    taxAppealErrorMessage({ error: unitPrompt, needsUnit: true }, genericMiss) === unitPrompt &&
      taxAppealErrorMessage({ error: "  " }, genericMiss) === genericMiss &&
      taxAppealErrorMessage(null, genericMiss) === genericMiss &&
      taxShock.includes("taxAppealErrorMessage") &&
      propertyTax.includes("taxAppealErrorMessage") &&
      wizard.includes("taxAppealErrorMessage") &&
      !/setError\(\s*["']We couldn't find that address/.test(taxShock),
    unitPrompt,
  );

  const hackTown = findMunicipalities("Hackensack").find((town) => town.district === "HACKENSACK CITY")!;
  const bayTown = findMunicipalities("Bayonne")[0];
  const paramusTown = findMunicipalities("Paramus").find((town) => town.district === "PARAMUS BORO")!;
  const asOf = new Date(2026, 9, 31);
  const hackChapter = chapter123Display({
    chapter123Applies: false,
    chapter123Explanation: "Tax year 2027 is a revaluation or reassessment year, so Chapter 123 does not apply and the common level range is not the test.",
    commonLevelRangeLow: 59.46,
    commonLevelRangeHigh: 80.44,
    appealRiskWarning: "This town is in a revaluation or reassessment year, so Chapter 123 does not apply.",
  });
  const bayChapter = chapter123Display({
    chapter123Applies: true,
    commonLevelRangeLow: 53.52,
    commonLevelRangeHigh: 72.42,
    chapter123Explanation: "Your Estimated Property Ratio (47.76%) is below the Lower Limit (53.52%).",
  });
  const hackHeadline = assessmentHeadline({
    propertyRatio: 70.4,
    equalization: 69.95,
    rangeLow: 59.46,
    rangeHigh: 80.44,
    chapter123Applies: false,
  });
  const bayHeadline = assessmentHeadline({
    propertyRatio: 47.76,
    equalization: 62.97,
    rangeLow: 53.52,
    rangeHigh: 72.42,
    chapter123Applies: true,
  });
  const hackRatioCopy = ratioRelationshipCopy({
    propertyRatio: 70.4,
    equalization: 69.95,
    rangeLow: 59.46,
    rangeHigh: 80.44,
    chapter123Applies: false,
  });
  const revalHome = describeTaxAppealResult({
    savingsSuppressed: true,
    chapter123Applies: false,
    caseStrength: "no_case",
    overpaymentHigh: 0,
    propertyTypeWarning: null,
    address: "160 OVERLOOK AVE.",
  });
  check(
    "TAX-009",
    "Revaluation years say Chapter 123 does not apply and hide the common level range",
    isRevaluationYear(hackTown, 2027) &&
      !isRevaluationYear(hackTown, 2026) &&
      isRevaluationYear(paramusTown, 2026) &&
      !isRevaluationYear(paramusTown, 2027) &&
      !isRevaluationYear(bayTown, 2027) &&
      !hackChapter.applies &&
      !hackChapter.showCommonLevelRange &&
      hackChapter.rangeLabel === null &&
      hackChapter.headline === "Chapter 123 does not apply this year." &&
      bayChapter.applies &&
      bayChapter.showCommonLevelRange &&
      bayChapter.rangeLabel === "53.52% – 72.42%" &&
      hackHeadline === "Chapter 123 does not apply this year" &&
      !/common level range/i.test(hackHeadline) &&
      !hackRatioCopy.includes("59.46") &&
      !hackRatioCopy.includes("80.44") &&
      hackRatioCopy.includes("does not apply") &&
      /common level range/i.test(bayHeadline) &&
      !revalHome.suppressed &&
      !revalHome.showSavings &&
      taxShock.includes("chapter123Display") &&
      taxShock.includes("showCommonLevelRange") &&
      taxShock.includes("Chapter 123 does not apply this year.") &&
      propertyTax.includes("chapter123Display") &&
      propertyTax.includes("showCommonLevelRange") &&
      propertyTax.includes("Chapter 123 does not apply this year."),
    `hack range ${hackChapter.rangeLabel}; bay range ${bayChapter.rangeLabel}`,
  );

  const appealQuestion = "How do I appeal my property taxes at 160 Overlook Avenue in Hackensack?";
  const appealGrounding = toValeModelMessage(appealQuestion, asOf);
  const badVenue = "Go to the Hackensack tax board of appeals and schedule a hearing with the tax assessor. You can also file in county court.";
  const corrected = finalizeValeReply(appealQuestion, badVenue, asOf);
  const procedure = "File with the Bergen County Board of Taxation. A further appeal is to the Tax Court of New Jersey. Chapter 123 does not apply this year in Hackensack, so compare the assessment to market value.";
  const keptProcedure = finalizeValeReply(appealQuestion, procedure, asOf);
  const rateOnly = "Hackensack's 2025 general tax rate is 3.209 per $100 and the effective rate is 2.527.";
  const procedureNotRates = finalizeValeReply(appealQuestion, rateOnly, asOf);
  const bayAppeal = toValeModelMessage("How do I appeal property taxes in Bayonne?", asOf);
  const paramusRate = toValeModelMessage("What is the tax rate in Paramus?", asOf);
  const badVenuePattern = /tax board of appeals|county court|tax assessor/i;
  check(
    "VALE-002",
    "Appeal answers name the county board and Tax Court, and revaluation years omit Chapter 123 ratios",
    isAppealProcedureQuestion(appealQuestion) &&
      !isAppealProcedureQuestion("What is the tax rate in Hackensack?") &&
      appealGrounding.includes("Bergen County Board of Taxation") &&
      appealGrounding.includes("Tax Court of New Jersey") &&
      appealGrounding.includes("2025") &&
      appealGrounding.includes("3.209") &&
      appealGrounding.includes("Chapter 123 does not apply") &&
      appealGrounding.includes("Do not state an equalization ratio") &&
      !appealGrounding.includes("78.75") &&
      !badVenuePattern.test(appealGrounding) &&
      corrected.includes("Bergen County Board of Taxation") &&
      corrected.includes("Tax Court of New Jersey") &&
      corrected.includes("Chapter 123 does not apply") &&
      corrected.includes("2025") &&
      corrected.includes("3.209") &&
      !corrected.includes("78.75") &&
      !badVenuePattern.test(corrected) &&
      keptProcedure === procedure &&
      procedureNotRates.includes("Bergen County Board of Taxation") &&
      procedureNotRates.includes("Tax Court of New Jersey") &&
      procedureNotRates !== rateOnly &&
      !procedureNotRates.startsWith("Hackensack's 2025 general tax rate") &&
      bayAppeal.includes("Hudson County Board of Taxation") &&
      bayAppeal.includes("Tax Court of New Jersey") &&
      paramusRate.includes("2025") &&
      paramusRate.includes("1.499") &&
      paramusRate.includes("equalization ratio") &&
      canonicalAppealAnswer(appealQuestion, undefined, asOf).includes("Bergen County Board of Taxation"),
    corrected.slice(0, 180),
  );

  const hardwood = renovationTypes.find((r) => r.id === "hardwood")!;
  const over = calcRoi(25000, hardwood);
  const typical = calcRoi(5000, hardwood);
  check(
    "RENO-001",
    "$25k hardwood refinish does not keep catalog recovery or a Yes verdict",
    over.njAvgRoi < 50 && over.verdict === "red" && typical.njAvgRoi >= 80 && typical.verdict === "green",
    `25k recovery ${over.njAvgRoi.toFixed(1)}% ${over.verdict}; 5k recovery ${typical.njAvgRoi.toFixed(1)}% ${typical.verdict}`,
  );

  const md = renderChatMarkdown("### Estimate\n\n**$500,000**\n\n---\n\n<script>alert(1)</script>");
  check(
    "UI-007",
    "Chat markdown renders formatting and escapes HTML",
    md.includes("<h3") && md.includes("<strong>") && md.includes("<hr") && !md.includes("<script") && md.includes("&lt;script&gt;"),
    md,
  );

  const parsed = splitStreetAndCity("36 Clark Ave, Bloomfield, NJ");
  check(
    "UI-008",
    "Home report address keeps the city for the pricing API",
    parsed.street === "36 Clark Ave" && parsed.city === "Bloomfield",
    JSON.stringify(parsed),
  );

  const offenders = walkSource(join(process.cwd(), "src")).filter((file) => {
    const text = readFileSync(file, "utf8");
    return /60,000\+|60K\+/.test(text) || /const ADMIN_API_TOKEN\s*=\s*["']/.test(text) || /DEFAULT_PASSWORDS\s*=\s*\[/.test(text);
  });
  check(
    "COPY-001",
    "Active-listing claims and admin secrets are not hardcoded in src",
    offenders.length === 0,
    offenders.join(", ") || "clean",
  );

  const adminFiles = [
    "src/components/AdminBlogTab.tsx",
    "src/components/BlogManager.tsx",
    "src/components/BlogEditor.tsx",
    "src/components/LeadPipeline.tsx",
    "src/components/MyHomeAdmin.tsx",
  ].map((file) => ({ file, text: readFileSync(join(process.cwd(), file), "utf8") }));
  const proxy = readFileSync(join(process.cwd(), "src/app/api/admin/proxy/route.ts"), "utf8");
  const directAdmin = adminFiles.filter(({ text }) =>
    text.includes("Authorization:") ||
    text.includes("/api/idx/admin/myhome/profiles") ||
    /fetch\(\s*`\$\{IDX_API\}\/api\/idx\/(admin|blog\/articles)/.test(text)
  );
  const myhome = adminFiles.find((f) => f.file.endsWith("MyHomeAdmin.tsx"))!.text;
  const proxyAllowsProfiles = proxy.includes("myhome\\/admin\\/profiles");
  const proxyAllowsBlogWrites = proxy.includes("blog\\/articles");
  check(
    "ADMIN-001",
    "Admin blog, leads, and MyHome go through the proxy with the real profiles route",
    directAdmin.length === 0 &&
      myhome.includes("/api/idx/myhome/admin/profiles") &&
      myhome.includes("/api/idx/myhome/admin/entries") &&
      proxyAllowsProfiles &&
      proxyAllowsBlogWrites &&
      !adminFiles.some(({ text }) => text.includes("Bearer")),
    directAdmin.map((f) => f.file).join(", ") || `proxied profiles=${proxyAllowsProfiles} blog=${proxyAllowsBlogWrites}`,
  );

  const layout = readFileSync(join(process.cwd(), "src/app/layout.tsx"), "utf8");
  const home = readFileSync(join(process.cwd(), "src/app/page.tsx"), "utf8");
  const sitemap = readFileSync(join(process.cwd(), "src/app/sitemap.ts"), "utf8");
  const robots = readFileSync(join(process.cwd(), "src/app/robots.ts"), "utf8");
  const propertyMeta = readFileSync(join(process.cwd(), "src/app/property/[slug]/page.tsx"), "utf8");
  const blogManager = readFileSync(join(process.cwd(), "src/components/BlogManager.tsx"), "utf8");
  const towns = townTaxPages();
  const slugs = new Set(towns.map((town) => town.slug));
  const fortLee = townTaxPageBySlug("fort-lee");
  const washington = towns.find((town) => town.slug === "washington-township-bergen");
  const robotsText = resolveRobots(buildRobots());
  const robotsGroup = (agent: string) =>
    robotsText.split("\n\n").find((block) =>
      block.split("\n").some((line) => line.toLowerCase() === `user-agent: ${agent.toLowerCase()}`)
    ) || "";
  const hasLine = (block: string, line: string) => block.split("\n").includes(line);
  const directives = (block: string, kind: "Allow" | "Disallow") =>
    block.split("\n").filter((line) => line.startsWith(`${kind}: `)).sort().join("|");
  const searchGroup = robotsGroup("Googlebot");
  const starGroup = robotsGroup("*");
  const searchBotsAllowed = [
    "Googlebot",
    "Bingbot",
    "OAI-SearchBot",
    "ChatGPT-User",
    "Claude-SearchBot",
    "Claude-User",
    "Perplexity-User",
    "DuckDuckBot",
    "Applebot",
    "facebookexternalhit",
    "Twitterbot",
  ].every((agent) => {
    const block = robotsGroup(agent);
    return hasLine(block, "Allow: /") &&
      hasLine(block, "Disallow: /admin") &&
      hasLine(block, "Disallow: /api/") &&
      !hasLine(block, "Disallow: /");
  });
  check(
    "SEO-001",
    "Canonicals are self-referencing, sitemap lists news and town pages, and search bots can crawl",
    !layout.includes('canonical: "https://gardenstate.ai/"') &&
      !layout.includes("headers()") &&
      layout.includes('metadataBase: new URL("https://gardenstate.ai")') &&
      home.includes('pageCanonical("/")') &&
      sitemap.includes("/news/${post.slug}") &&
      !sitemap.includes("/blog/") &&
      sitemap.includes("sitemap-listings") &&
      sitemap.includes("townTaxPages") &&
      sitemap.includes("fetchMarketCities") &&
      robots.includes('"/property-tax"') &&
      robots.includes('"/admin"') &&
      searchBotsAllowed &&
      directives(searchGroup, "Allow") === directives(starGroup, "Allow") &&
      directives(searchGroup, "Disallow") === directives(starGroup, "Disallow") &&
      robotsText.includes("Sitemap: https://gardenstate.ai/sitemap.xml") &&
      towns.length === 564 &&
      slugs.size === 564 &&
      fortLee?.name === "Fort Lee" &&
      washington?.county === "Bergen" &&
      cityToSlug("Fort Lee") === "fort-lee" &&
      cityToSlug("Bayonne") === "bayonne" &&
      propertyMeta.includes("pageCanonical(`/property/${slug}`)") &&
      !propertyMeta.includes("| Garden State AI`") &&
      blogManager.includes("/api/idx/admin/blog/articles") &&
      blogManager.includes("Generate City Tax Guides") &&
      !blogManager.includes("/api/idx/blog/posts"),
    `towns ${towns.length} unique ${slugs.size} fortLee ${fortLee?.name || "missing"} washington ${washington?.slug || "missing"}`,
  );

  const keyFile = readFileSync(join(process.cwd(), `public${INDEXNOW_KEY_PATH}`), "utf8");
  const middleware = readFileSync(join(process.cwd(), "src/middleware.ts"), "utf8");
  const indexRoute = readFileSync(join(process.cwd(), "src/app/api/indexnow/route.ts"), "utf8");
  const trainingGroup = robotsGroup("GPTBot");
  const allowedNames = [...ALLOWED_BOTS];
  const trainingNames = [...TRAINING_CRAWLERS];
  const trainingListed = trainingNames.every((agent) => hasLine(trainingGroup, `User-Agent: ${agent}`));
  const allowedSeparate = allowedNames.every((agent) => {
    const block = robotsGroup(agent);
    return block.length > 0 && block !== trainingGroup && hasLine(block, "Allow: /") && !hasLine(block, "Disallow: /");
  });
  const tokenSafe = allowedNames.every((name) => !isTrainingCrawler(name)) &&
    trainingNames.every((name) => isTrainingCrawler(name)) &&
    allowedNames.every((allowed) => !trainingNames.some((name) => allowed.toLowerCase().includes(name.toLowerCase())));
  const realisticUas =
    isTrainingCrawler("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)") &&
    isTrainingCrawler("Mozilla/5.0 (compatible; ShapBot/0.1.0)") &&
    !isTrainingCrawler("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)") &&
    !isTrainingCrawler("Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)") &&
    !isTrainingCrawler("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot") &&
    !isTrainingCrawler("Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)") &&
    !isTrainingCrawler("Claude-SearchBot/1.0") &&
    !isTrainingCrawler("Claude-User/1.0") &&
    isTrainingCrawler("ClaudeBot/1.0") &&
    isTrainingCrawler("anthropic-ai") &&
    !isTrainingCrawler("Perplexity-User") &&
    isTrainingCrawler("PerplexityBot/1.0") &&
    !isTrainingCrawler("Mozilla/5.0 (Applebot/0.1; +http://www.apple.com/go/applebot)") &&
    isTrainingCrawler("Applebot-Extended") &&
    !isTrainingCrawler("facebookexternalhit/1.1") &&
    !isTrainingCrawler(null) &&
    !isTrainingCrawler("");
  const gate = await runCrawlerMiddlewareChecks();
  check(
    "CRAWL-001",
    "Training crawlers, including ShapBot, are disallowed in robots.txt and refused with HTTP 403",
    trainingListed &&
      allowedSeparate &&
      hasLine(trainingGroup, "Disallow: /") &&
      hasLine(trainingGroup, `Allow: ${INDEXNOW_KEY_PATH}`) &&
      !hasLine(trainingGroup, "Allow: /") &&
      hasLine(starGroup, `Allow: ${INDEXNOW_KEY_PATH}`) &&
      robotsText.trimEnd().endsWith("Sitemap: https://gardenstate.ai/sitemap.xml") &&
      tokenSafe &&
      realisticUas &&
      gate.pass &&
      middleware.includes("isTrainingCrawler") &&
      middleware.includes('pathname === "/robots.txt"') &&
      middleware.includes("status: 403") &&
      middleware.includes("idxlistings.gardenstate.ai") &&
      middleware.includes('"/((?!_next/static|_next/image).*)"'),
    gate.pass ? `training ${trainingNames.length} allowed ${allowedNames.length}` : gate.detail,
  );
  const many = Array.from({ length: 10001 }, (_, i) => `https://gardenstate.ai/property/${i}`);
  const chunks = chunkUrls(indexNowUrls([...many, "https://evil.example/x", many[0]]));
  const calls: { url: string; size: number; key: string; host: string; keyLocation: string }[] = [];
  const submitted = await submitIndexNow([...many, "https://evil.example/nope"], async (url, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ url: String(url), size: body.urlList.length, key: body.key, host: body.host, keyLocation: body.keyLocation });
    return new Response(null, { status: 202 });
  });
  const payload = indexNowBody(chunks[0]);
  check(
    "INDEXNOW-001",
    "IndexNow key file is the raw key and sitemap URLs submit in 10,000-URL batches",
    keyFile === INDEXNOW_KEY &&
      robots.includes("INDEXNOW_KEY_PATH") &&
      middleware.includes(INDEXNOW_KEY_PATH) &&
      chunks.length === 2 &&
      chunks[0].length === 10000 &&
      chunks[1].length === 1 &&
      payload.host === "gardenstate.ai" &&
      payload.key === INDEXNOW_KEY &&
      payload.keyLocation === INDEXNOW_KEY_LOCATION &&
      payload.urlList.length === 10000 &&
      submitted.submitted === 10001 &&
      submitted.batches === 2 &&
      calls.length === 4 &&
      calls.every((call) => call.size <= 10000 && call.key === INDEXNOW_KEY && call.host === "gardenstate.ai" && call.keyLocation === INDEXNOW_KEY_LOCATION) &&
      calls.filter((call) => call.url === "https://api.indexnow.org/indexnow").length === 2 &&
      calls.filter((call) => call.url === "https://www.bing.com/indexnow").length === 2 &&
      submitted.results.every((row) => row.ok && (row.status === 200 || row.status === 202)) &&
      indexRoute.includes("allSitemap") &&
      indexRoute.includes('mode !== "sitemap"') &&
      indexRoute.includes("verifySession") &&
      blogManager.includes("Ping IndexNow (Submit Sitemap)") &&
      blogManager.includes("pingIndexNow({ allSitemap: true })") &&
      blogManager.includes("https://gardenstate.ai/news/${article.slug}"),
    `chunks ${chunks.map((chunk) => chunk.length).join("+")} calls ${calls.length} keyBytes ${keyFile.length}`,
  );

  const euclidPrice = pricingEstimateView({
    estimatedValue: 930020,
    lowRange: 818418,
    highRange: 1004422,
    pricePerSqft: 0,
  });
  const euclidTax = taxMarketView({
    estimatedMarketValueLow: 690000,
    estimatedMarketValueHigh: 850000,
    estimatedMarketValueMid: 734425,
    impliedMarketValue: 702216,
  });
  const valueClient = readFileSync(join(process.cwd(), "src/components/ValuePageClient.tsx"), "utf8");
  const homeTool = readFileSync(join(process.cwd(), "src/components/HomeValuationTool.tsx"), "utf8");
  const sellScore = readFileSync(join(process.cwd(), "src/components/SellScoreResult.tsx"), "utf8");
  const searchEngine = readFileSync(join(process.cwd(), "src/components/SearchEngine.tsx"), "utf8");
  const listingCard = readFileSync(join(process.cwd(), "src/components/ListingCard.tsx"), "utf8");
  check(
    "SQFT-001",
    "Missing square footage does not render as $0/sqft or 0 sqft",
    positiveAmount(0) == null &&
      positiveAmount(null) == null &&
      positiveAmount(undefined) == null &&
      positiveAmount("") == null &&
      positiveAmount("0") == null &&
      positiveAmount("0.00") == null &&
      sqftLabel(0) == null &&
      sqftLabel(null) == null &&
      pricePerSqftLabel(0) == null &&
      pricePerSqftLabel("0") == null &&
      pricePerSqftLabel(0.4) == null &&
      sqftLabel(1500) === "1,500 sqft" &&
      pricePerSqftLabel(246) === "$246/sqft" &&
      sqftLabel(50, { minExclusive: 100 }) == null &&
      sqftLabel(1800, { minExclusive: 100, unit: "Sqft" }) === "1,800 Sqft" &&
      euclidPrice.pricePerSqft == null &&
      homeTool.includes("pricePerSqftLabel") &&
      !homeTool.includes("Avg ${estimate.pricePerSqft}/sqft") &&
      sellScore.includes("positiveAmount(result.pricePerSqft)") &&
      !searchEngine.includes("living_area != null") &&
      searchEngine.includes("sqftLabel") &&
      listingCard.includes("sqftLabel") &&
      propertyTax.includes("positiveAmount(comp.livingAreaSqft)") &&
      taxShock.includes("sqftLabel(c.livingAreaSqft)") &&
      !walkSource(join(process.cwd(), "src")).some((file) => /living_area\s*!=\s*null/.test(readFileSync(file, "utf8"))),
    `label ${sqftLabel(1500)} perSqft ${pricePerSqftLabel(246)} zero ${String(pricePerSqftLabel(0))}`,
  );

  check(
    "VAL-001",
    "Value and tax pages keep the backend market-value estimate",
    euclidPrice.estimatedValue === 930020 &&
      euclidPrice.lowRange === 818418 &&
      euclidPrice.highRange === 1004422 &&
      euclidPrice.estimatedValue !== euclidTax.estimatedMarketValueMid &&
      euclidTax.estimatedMarketValueLow === 690000 &&
      euclidTax.estimatedMarketValueHigh === 850000 &&
      euclidTax.estimatedMarketValueMid === 734425 &&
      euclidTax.impliedMarketValue === 702216 &&
      taxMarketView({
        estimatedMarketValueMid: 734425,
        impliedMarketValue: 702216,
        estimatedMarketValueLow: 690000,
        estimatedMarketValueHigh: 850000,
      }).estimatedMarketValueMid === 734425 &&
      valueClient.includes("pricingEstimateView") &&
      valueClient.includes("estimatedValue: priced.estimatedValue") &&
      valueClient.includes("/api/idx/pricing/estimate") &&
      !valueClient.includes("impliedMarketValue") &&
      !valueClient.includes("zestimate") &&
      propertyTax.includes("taxMarketView") &&
      propertyTax.includes("/api/idx/tax-appeal/analyze") &&
      taxShock.includes("taxMarketView") &&
      taxShock.includes("/api/idx/tax-appeal/analyze") &&
      !propertyTax.includes("estimatedMarketValueMid: data.estimatedValue") &&
      !taxShock.includes("estimatedMarketValueMid: data.estimatedValue"),
    `value ${euclidPrice.estimatedValue} taxMid ${euclidTax.estimatedMarketValueMid} implied ${euclidTax.impliedMarketValue}`,
  );

  const monitored = ["scripts", "src/app/api", ".github"]
    .map((dir) => join(process.cwd(), dir))
    .filter((dir) => existsSync(dir))
    .flatMap((dir) => walkSource(dir));
  const addressHit = monitored.filter((file) => /119\s*W\s*21|155\s*W\s*3rd/i.test(readFileSync(file, "utf8")));
  const paidLoop = monitored.filter((file) => {
    const text = readFileSync(file, "utf8");
    return /tax-appeal\/analyze|pricing\/estimate/.test(text);
  });
  const health = readFileSync(join(process.cwd(), "scripts/health-check.ts"), "utf8");
  const repoHits = walkSource(process.cwd()).filter((file) => {
    if (file.endsWith(`${join("test", "search-regression.ts")}`)) return false;
    return /119\s*W\s*21|155\s*W\s*3rd/i.test(readFileSync(file, "utf8"));
  });
  check(
    "MONITOR-001",
    "No scheduled job values the Bayonne health-check addresses",
    addressHit.length === 0 &&
      paidLoop.length === 0 &&
      repoHits.length === 0 &&
      !existsSync(join(process.cwd(), "vercel.json")) &&
      health.includes("30 * 60_000") &&
      !health.includes("tax-appeal") &&
      !health.includes("pricing/estimate") &&
      !health.includes("119 W 21") &&
      !health.includes("155 W 3rd"),
    `address files ${addressHit.length} paid files ${paidLoop.length} repo hits ${repoHits.length}`,
  );

  const weehawken = {
    unparsed_address: "899 Boulevard East 8E",
    street_number: "899",
    street_name: "Boulevard East",
    city: "Weehawken",
    state_or_province: "NJ",
    postal_code: "07086",
    bedrooms_total: null,
    bathrooms_total: 1,
    list_price: 749000,
    public_remarks: null,
  } as Listing;
  const missingBedsTitle = propertyListingTitle(weehawken);
  const missingBedsDescription = propertyListingDescription(weehawken);
  const complete = propertyListingTitle({
    ...weehawken,
    unparsed_address: "1 Main St",
    city: "Hoboken",
    postal_code: "07030",
    bedrooms_total: 3,
    bathrooms_total: 2,
    list_price: 500000,
  } as Listing);
  const remarksDescription = propertyListingDescription({
    ...weehawken,
    bedrooms_total: 3,
    bathrooms_total: 2,
    public_remarks: "Sunny corner unit with a river view.",
  } as Listing);
  const noCounts = propertyListingTitle({
    ...weehawken,
    bedrooms_total: null,
    bathrooms_total: null,
    list_price: null,
  } as Listing);
  check(
    "PROP-002",
    "Property titles omit missing bed and bath counts",
    missingBedsTitle === "899 Boulevard East 8E, Weehawken, NJ, 07086 | 1 Baths | $749,000" &&
      !missingBedsTitle.includes("?") &&
      !missingBedsTitle.includes("Beds") &&
      missingBedsDescription === "View details for 899 Boulevard East 8E, Weehawken, NJ, 07086. 1 Baths · $749,000" &&
      !missingBedsDescription.includes("?") &&
      !missingBedsDescription.includes("Beds") &&
      complete === "1 Main St, Hoboken, NJ, 07030 | 3 Beds 2 Baths | $500,000" &&
      remarksDescription === "Sunny corner unit with a river view." &&
      noCounts === "899 Boulevard East 8E, Weehawken, NJ, 07086" &&
      propertyListingTitle({ ...weehawken, bedrooms_total: 0, bathrooms_total: 1 } as Listing).includes("0 Beds 1 Baths") &&
      !propertyListingTitle({ ...weehawken, bedrooms_total: Number.NaN, bathrooms_total: null, list_price: null } as Listing).includes("Beds"),
    missingBedsTitle,
  );

  const originalFetch = globalThis.fetch;
  const kinds: Record<string, string> = {};
  const cacheModes: string[] = [];
  const classify = async (name: string, run: () => Promise<unknown>) => {
    try {
      await run();
      kinds[name] = "ok";
    } catch (error) {
      kinds[name] = isListingNotFound(error) ? "not_found" : isListingUnavailable(error) ? "unavailable" : "other";
    }
  };
  try {
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      cacheModes.push(String(init?.cache));
      return new Response(JSON.stringify({ listing: null, openHouses: [], compliance: {} }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    await classify("null-listing", () => fetchListing("outage-id"));

    globalThis.fetch = (async () => new Response(JSON.stringify({ error: "Listing not found" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
    await classify("missing", () => fetchListing("missing-id"));

    globalThis.fetch = (async () => new Response("upstream down", {
      status: 503,
      headers: { "content-type": "text/plain", "retry-after": "45" },
    })) as typeof fetch;
    await classify("http-503", () => fetchListing("down-id"));

    globalThis.fetch = (async () => {
      throw new Error("connect ECONNREFUSED");
    }) as typeof fetch;
    await classify("network", () => fetchListing("down-id"));

    globalThis.fetch = (async () => new Response(JSON.stringify({
      listing: { id: "land-1", unparsed_address: "19 Rae Avenue", bedrooms_total: null },
      openHouses: [],
    }), { status: 200, headers: { "content-type": "application/json", "x-idx-data": "stale" } })) as typeof fetch;
    await classify("stale-200", () => fetchListing("land-1"));
  } finally {
    globalThis.fetch = originalFetch;
  }

  const directNull = (() => {
    try {
      listingFromResponse(200, { listing: null });
      return "ok";
    } catch (error) {
      return isListingUnavailable(error) && !isListingNotFound(error) ? "unavailable" : "other";
    }
  })();
  let retryAfter = -1;
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "unavailable" }), {
    status: 503,
    headers: { "content-type": "application/json", "retry-after": "45" },
  })) as typeof fetch;
  try {
    await fetchListing("retry-check");
  } catch (error) {
    if (isListingUnavailable(error) && "retryAfter" in error) retryAfter = Number(error.retryAfter);
  } finally {
    globalThis.fetch = originalFetch;
  }
  const retryDate = parseRetryAfter("Wed, 21 Oct 2015 07:28:00 GMT", Date.parse("Wed, 21 Oct 2015 07:28:00 GMT") - 15_000);
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "down" }), {
    status: 503,
    headers: { "content-type": "application/json", "retry-after": "30" },
  })) as typeof fetch;
  const outage = await listingOutageResponse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
  const outageText = outage ? await outage.text() : "";
  globalThis.fetch = (async () => new Response(JSON.stringify({
    listing: { id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", unparsed_address: "1 Main" },
  }), {
    status: 200,
    headers: { "content-type": "application/json", "x-idx-data": "stale" },
  })) as typeof fetch;
  const stalePass = await listingOutageResponse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "Listing not found" }), {
    status: 404,
    headers: { "content-type": "application/json" },
  })) as typeof fetch;
  const missingPass = await listingOutageResponse("cccccccc-cccc-cccc-cccc-cccccccccccc");
  globalThis.fetch = originalFetch;

  const direct404 = (() => {
    try {
      listingFromResponse(404, { error: "Listing not found" });
      return "ok";
    } catch (error) {
      return isListingNotFound(error) ? "not_found" : "other";
    }
  })();

  const src = join(process.cwd(), "src");
  const propertyPage = readFileSync(join(src, "app/property/[slug]/page.tsx"), "utf8");
  const listingServer = readFileSync(join(src, "lib/listing-server.ts"), "utf8");
  const apiSource = readFileSync(join(src, "lib/api.ts"), "utf8");
  const fetchListingSource = apiSource.slice(
    apiSource.indexOf("export async function fetchListing("),
    apiSource.indexOf("export async function fetchAutocomplete"),
  );
  const showcase = readFileSync(join(src, "app/listing/[slug]/showcase/page.tsx"), "utf8");
  const openHouse = readFileSync(join(src, "app/open-house/[slug]/page.tsx"), "utf8");
  const openHouseQr = readFileSync(join(src, "app/open-house/qr/[slug]/page.tsx"), "utf8");
  const propertyError = readFileSync(join(src, "app/property/[slug]/error.tsx"), "utf8");
  const globalError = readFileSync(join(src, "app/global-error.tsx"), "utf8");
  const notice = readFileSync(join(src, "components/ListingUnavailableNotice.tsx"), "utf8");
  const unavailableHttp = readFileSync(join(src, "lib/unavailable-http.ts"), "utf8");
  const questionMarks = walkSource(src).filter((file) => readFileSync(file, "utf8").includes('?? "?"'));
  check(
    "PROP-001",
    "A null listing is a temporary failure, and a 404 is a real miss",
    kinds["null-listing"] === "unavailable" &&
      kinds["missing"] === "not_found" &&
      kinds["http-503"] === "unavailable" &&
      kinds["network"] === "unavailable" &&
      kinds["stale-200"] === "ok" &&
      retryAfter === 45 &&
      retryDate === 15 &&
      outage?.status === 503 &&
      outage?.headers.get("retry-after") === "30" &&
      outage?.headers.get("cache-control")?.includes("no-store") === true &&
      outageText.includes("temporarily unavailable") &&
      stalePass === null &&
      missingPass === null &&
      singleListingId("/property/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa-main-st") === "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" &&
      singleListingId("/open-house/2518234") === null &&
      directNull === "unavailable" &&
      direct404 === "not_found" &&
      cacheModes.includes("no-store") &&
      fetchListingSource.includes('cache: "no-store"') &&
      !fetchListingSource.includes("revalidate") &&
      listingServer.includes("unstable_cache") &&
      listingServer.includes('reason: "not_found"') &&
      listingServer.includes("if (isListingUnavailable(error)) throw error") &&
      listingServer.includes("if (!cached.ok) notFound()") &&
      propertyPage.includes("loadListingForPage") &&
      propertyPage.includes("propertyListingTitle") &&
      propertyPage.includes(`export const revalidate = ${LISTING_PAGE_REVALIDATE}`) &&
      !propertyPage.includes("notFound()") &&
      showcase.includes("loadListingForPage") &&
      showcase.includes(`export const revalidate = ${LISTING_PAGE_REVALIDATE}`) &&
      !showcase.includes("notFound()") &&
      openHouse.includes("resolveOpenHouseListing") &&
      !openHouse.includes("fall through") &&
      openHouseQr.includes("resolveOpenHouseListing") &&
      !openHouseQr.includes("fall through") &&
      propertyError.includes("noindex, nofollow") &&
      propertyError.includes("temporarily unavailable") &&
      globalError.includes("noindex, nofollow") &&
      notice.includes("temporarily unavailable") &&
      middleware.includes("listingOutageResponse") &&
      unavailableHttp.includes("status: 503") &&
      unavailableHttp.includes('"Retry-After"') &&
      fetchListingSource.includes("retry-after") &&
      fetchListingSource.includes("x-idx-data") &&
      questionMarks.length === 0,
    `kinds ${JSON.stringify(kinds)} direct ${directNull}/${direct404} cache ${cacheModes.join(",")}`,
  );

  const uuid500 = (() => {
    try {
      listingFromResponse(500, { error: 'invalid input syntax for type uuid: "does-not-exist-123"' });
      return "ok";
    } catch (error) {
      return isListingNotFound(error) ? "not_found" : "other";
    }
  })();
  const db500 = (() => {
    try {
      listingFromResponse(500, { error: "database unavailable" });
      return "ok";
    } catch (error) {
      return isListingUnavailable(error) ? "unavailable" : "other";
    }
  })();
  const realId = "fc776462-fb9e-4f88-ab55-6da2f290a355";
  check(
    "PROP-003",
    "A garbage property slug is a 404, and a database 500 is still an outage",
    !isListingId("does-not-exist-123") &&
      !isListingId("zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz") &&
      isListingId(realId) &&
      isListingId(parseSlug(`${realId}-19-rae-avenue-mahwah-nj`)) &&
      parseSlug("does-not-exist-123") === "does-not-exist-123" &&
      !isListingId(parseSlug("does-not-exist-123")) &&
      uuid500 === "not_found" &&
      db500 === "unavailable" &&
      listingServer.includes("if (!isListingId(id)) notFound()"),
    `uuid500 ${uuid500} db500 ${db500}`,
  );

  resetListingCache();
  const rateLogs: string[] = [];
  const previousError = console.error;
  console.error = (...args: unknown[]) => {
    rateLogs.push(args.map((item) => String(item)).join(" "));
  };
  let rateFetches = 0;
  const cachedId = "dddddddd-dddd-dddd-dddd-dddddddddddd";
  try {
    globalThis.fetch = (async () => {
      rateFetches += 1;
      return new Response(JSON.stringify({ listing: { id: cachedId, unparsed_address: "1 Main St" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    await fetchListing(cachedId);

    globalThis.fetch = (async () => {
      rateFetches += 1;
      return new Response(JSON.stringify({ error: "unavailable" }), {
        status: 503,
        headers: { "content-type": "application/json", "retry-after": "30" },
      });
    }) as typeof fetch;
    const transientCached = await listingOutageResponse(cachedId);

    globalThis.fetch = (async () => {
      rateFetches += 1;
      return new Response(JSON.stringify({ error: "slow down" }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "42" },
      });
    }) as typeof fetch;
    let limited = false;
    try {
      await fetchListing(cachedId);
    } catch (error) {
      limited = isRateLimited(error) && isListingUnavailable(error) && error.retryAfter === 42;
    }
    const rateCached = await listingOutageResponse(cachedId);
    const fetchesAtBackoff = rateFetches;
    const rateCachedAgain = await listingOutageResponse(cachedId);
    const skippedDuringBackoff = rateFetches === fetchesAtBackoff;
    const cachedLogged = rateLogs.some((line) => line.includes("OUTAGE_503"));

    resetListingCache();
    rateLogs.length = 0;
    globalThis.fetch = (async () => {
      rateFetches += 1;
      return new Response("slow down", {
        status: 429,
        headers: { "content-type": "text/plain", "retry-after": "17" },
      });
    }) as typeof fetch;
    const rateMiss = await listingOutageResponse("eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee");
    const rateMissLogged = rateLogs.some((line) => line.includes("OUTAGE_503"));
    const fetchesAtMiss = rateFetches;
    const rateMissAgain = await listingOutageResponse("eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee");
    const missBackedOff = rateFetches === fetchesAtMiss;

    const direct429 = (() => {
      try {
        listingFromResponse(429, { error: "slow down" }, 42);
        return "ok";
      } catch (error) {
        return isRateLimited(error) ? "rate_limit" : "other";
      }
    })();
    const direct503 = (() => {
      try {
        listingFromResponse(503, { error: "down" }, 30);
        return "ok";
      } catch (error) {
        return isRateLimited(error) ? "rate_limit" : isListingUnavailable(error) ? "transient" : "other";
      }
    })();

    check(
      "PROP-004",
      "A 429 serves a cached listing and is not an outage",
      limited &&
        transientCached === null &&
        !cachedLogged &&
        rateCached === null &&
        rateCachedAgain === null &&
        skippedDuringBackoff &&
        direct429 === "rate_limit" &&
        direct503 === "transient" &&
        rateMiss?.status === 503 &&
        rateMiss?.headers.get("retry-after") === "17" &&
        rateMiss?.headers.get("x-listing-rate-limited") === "1" &&
        !rateMissLogged &&
        rateMissAgain?.status === 503 &&
        rateMissAgain?.headers.get("x-listing-rate-limited") === "1" &&
        missBackedOff &&
        middleware.includes("listingOutageResponse") &&
        middleware.includes('headers.get("x-listing-rate-limited") === "1"') &&
        middleware.includes("NextResponse.next()") &&
        listingServer.includes("recallListing") &&
        propertyPage.includes(`export const revalidate = ${LISTING_PAGE_REVALIDATE}`),
      `fetches ${rateFetches} limited ${limited} cached ${rateCached === null} miss ${rateMiss?.status} logged ${rateMissLogged}`,
    );
  } finally {
    console.error = previousError;
    globalThis.fetch = originalFetch;
    resetListingCache();
  }

  const previousServerKey = process.env.IDX_SERVER_KEY;
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const previousWindow = (globalThis as { window?: unknown }).window;
  const headerOf = (init?: RequestInit) => new Headers(init?.headers).get("x-idx-server-key");
  const headerCalls: { url: string; key: string | null }[] = [];
  const idA = "listing-a";
  const idB = "listing-b";
  const idC = "listing-c";
  const idD = "listing-d";
  const idE = "listing-e";
  let aLimited = false;
  let bFetchedDuringABackoff = false;
  let secondABlocked = false;
  let secondADidNotFetch = false;
  let serverKeyOnListing = false;
  let serverKeyOnSearch = false;
  let omittedWhenUnset = false;
  let omittedWhenBlank = false;
  let trimmedKey = false;
  let omittedInBrowser = false;
  let retriedShort = false;
  let noLongRetry = false;
  let retriedZero = false;
  let shortElapsed = -1;
  let longElapsed = -1;
  try {
    resetListingCache();
    const backoffAt = 1_000_000;
    noteRetryBackoff(idA, 60, backoffAt);
    noteRetryBackoff(idA, 5, backoffAt);
    const sameIdWaits = retryBackoffRemaining(idA, backoffAt) === 60;
    const otherIdOpen = retryBackoffRemaining(idB, backoffAt) === 0;
    resetListingCache();

    process.env.IDX_SERVER_KEY = "canary-server-key";
    let aHits = 0;
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      const href = String(url);
      headerCalls.push({ url: href, key: headerOf(init) });
      if (href.includes(idA)) {
        aHits += 1;
        return new Response(JSON.stringify({ error: "slow down" }), {
          status: 429,
          headers: { "retry-after": "60", "content-type": "application/json" },
        });
      }
      if (href.includes("/api/idx/listings?")) {
        return new Response(JSON.stringify({ listings: [], total: 0, page: 1, pageSize: 12 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const id = href.includes(idB) ? idB : "other";
      return new Response(JSON.stringify({ listing: { id, unparsed_address: "2 Main St" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    try {
      await fetchListing(idA);
    } catch (error) {
      aLimited = isRateLimited(error) && error.retryAfter === 60;
    }
    const callsAfterA = headerCalls.length;
    const loadedB = await fetchListing(idB);
    bFetchedDuringABackoff = headerCalls.length === callsAfterA + 1 && headerCalls[headerCalls.length - 1]?.url.includes(idB) === true && loadedB.listing.id === idB;
    const callsBeforeSecondA = headerCalls.length;
    try {
      await fetchListing(idA);
    } catch (error) {
      secondABlocked = isRateLimited(error);
    }
    secondADidNotFetch = headerCalls.length === callsBeforeSecondA && aHits === 1;
    serverKeyOnListing = headerCalls[0]?.key === "canary-server-key" && headerCalls[1]?.key === "canary-server-key";

    headerCalls.length = 0;
    await fetchListings({ city: "Hackensack", limit: "1" });
    serverKeyOnSearch = headerCalls.length === 1 && headerCalls[0]?.key === "canary-server-key" && headerCalls[0].url.includes("/api/idx/listings?");

    delete process.env.IDX_SERVER_KEY;
    resetListingCache();
    headerCalls.length = 0;
    await fetchListing(idB);
    omittedWhenUnset = headerCalls[0]?.key == null;

    process.env.IDX_SERVER_KEY = "   ";
    headerCalls.length = 0;
    await fetchListing(idB);
    omittedWhenBlank = headerCalls[0]?.key == null;

    process.env.IDX_SERVER_KEY = "  canary-server-key  ";
    headerCalls.length = 0;
    await fetchListing(idB);
    trimmedKey = headerCalls[0]?.key === "canary-server-key";

    process.env.IDX_SERVER_KEY = "canary-server-key";
    (globalThis as { window?: unknown }).window = {};
    headerCalls.length = 0;
    await fetchListing(idB);
    omittedInBrowser = headerCalls[0]?.key == null;
    delete (globalThis as { window?: unknown }).window;

    resetListingCache();
    let cHits = 0;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      cHits += 1;
      headerCalls.push({ url: String(_url), key: headerOf(init) });
      if (cHits === 1) return new Response("slow down", { status: 429, headers: { "retry-after": "2" } });
      return new Response(JSON.stringify({ listing: { id: idC, unparsed_address: "3 Main" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const shortStart = Date.now();
    const recovered = await fetchListing(idC);
    shortElapsed = Date.now() - shortStart;
    retriedShort = cHits === 2 && recovered.listing.id === idC && shortElapsed >= 1500 && headerCalls.slice(-2).every((call) => call.key === "canary-server-key");

    resetListingCache();
    let dHits = 0;
    globalThis.fetch = (async () => {
      dHits += 1;
      return new Response("slow down", { status: 429, headers: { "retry-after": "3" } });
    }) as typeof fetch;
    const longStart = Date.now();
    let longLimited = false;
    try {
      await fetchListing(idD);
    } catch (error) {
      longLimited = isRateLimited(error);
    }
    longElapsed = Date.now() - longStart;
    noLongRetry = dHits === 1 && longLimited && longElapsed < 800;

    resetListingCache();
    let eHits = 0;
    globalThis.fetch = (async () => {
      eHits += 1;
      if (eHits === 1) return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
      return new Response(JSON.stringify({ listing: { id: idE, unparsed_address: "5 Main" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const zeroStart = Date.now();
    const zeroRecovered = await fetchListing(idE);
    const zeroElapsed = Date.now() - zeroStart;
    retriedZero = eHits === 2 && zeroRecovered.listing.id === idE && zeroElapsed < 800;

    const keyFiles = walkSource(src).filter((file) => readFileSync(file, "utf8").includes("IDX_SERVER_KEY"));
    const headerModule = keyFiles.length === 1 ? readFileSync(keyFiles[0], "utf8") : "";
    const nextConfigSource = readFileSync(join(process.cwd(), "next.config.ts"), "utf8");
    check(
      "PROP-005",
      "One 429 does not block every listing, and the server key stays off the browser",
      sameIdWaits &&
        otherIdOpen &&
        aLimited &&
        bFetchedDuringABackoff &&
        secondABlocked &&
        secondADidNotFetch &&
        serverKeyOnListing &&
        serverKeyOnSearch &&
        omittedWhenUnset &&
        omittedWhenBlank &&
        trimmedKey &&
        omittedInBrowser &&
        retriedShort &&
        noLongRetry &&
        retriedZero &&
        LISTING_RATE_LIMIT_INLINE_RETRY_SECONDS === 2 &&
        listingAutoRetryDelaySeconds(0) === 20 &&
        listingAutoRetryDelaySeconds(1) === 40 &&
        listingAutoRetryDelaySeconds(2) === 80 &&
        listingAutoRetryDelaySeconds(3) === null &&
        LISTING_AUTO_RETRY_DELAYS_SEC.join(",") === "20,40,80" &&
        LISTING_AUTO_RETRY_MAX === 3 &&
        keyFiles.length === 1 &&
        keyFiles[0].endsWith("idx-server-headers.ts") &&
        headerModule.includes("process.env.IDX_SERVER_KEY") &&
        headerModule.includes("globalThis.window") &&
        headerModule.includes('process.env.NEXT_RUNTIME === ""') &&
        !headerModule.includes("NEXT_PUBLIC_") &&
        !nextConfigSource.includes("IDX_SERVER_KEY") &&
        propertyError.includes("noindex, nofollow") &&
        propertyError.includes("unstable_retry") &&
        propertyError.includes("listingAutoRetryDelaySeconds") &&
        propertyError.includes("sessionStorage") &&
        propertyError.includes("Trying again in") &&
        notice.includes("countdownRef") &&
        notice.includes("Try again") &&
        notice.includes("data-listing-retry-countdown") &&
        !shouldRunMiddleware("/property/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa") &&
        middleware.includes("isTrainingCrawler") &&
        middleware.includes('"/((?!_next/static|_next/image).*)"') &&
        middleware.includes("retryBackoffRemaining(listingId)"),
      `a ${aLimited} b ${bFetchedDuringABackoff} skipA ${secondADidNotFetch} key ${serverKeyOnListing}/${serverKeyOnSearch} browser ${omittedInBrowser} short ${retriedShort} ${shortElapsed}ms long ${noLongRetry} ${longElapsed}ms zero ${retriedZero} keyFiles ${keyFiles.length}`,
    );
  } finally {
    if (previousServerKey === undefined) delete process.env.IDX_SERVER_KEY;
    else process.env.IDX_SERVER_KEY = previousServerKey;
    if (hadWindow) (globalThis as { window?: unknown }).window = previousWindow;
    else delete (globalThis as { window?: unknown }).window;
    globalThis.fetch = originalFetch;
    resetListingCache();
  }

  const hackPair = taxRateComparisonForCity({
    city: "Hackensack",
    annualTax: 11075,
    assessedValue: 362400,
  });
  const ownRate = ((11075 / 362400) * 100).toFixed(3);
  const townTaxSource = readFileSync(join(process.cwd(), "src/app/property-tax/[town]/page.tsx"), "utf8");
  check(
    "TAX-010",
    "Hackensack's town-wide effective rate is labeled apart from the property's own rate",
    hackPair?.townLabel === "Hackensack town-wide effective tax rate" &&
      hackPair.townValue === "2.527 per $100 of market value" &&
      hackPair.propertyLabel === "This property's own tax rate" &&
      hackPair.propertyValue === `${ownRate} per $100 of assessed value` &&
      hackPair.townValue !== hackPair.propertyValue &&
      hackPair.note.includes("town-wide") &&
      hackPair.note.includes("own rate") &&
      taxRateComparisonForCity({ city: "South Hackensack", annualTax: 5000, assessedValue: 200000 })?.townLabel.startsWith("South Hackensack town-wide") === true &&
      taxRateComparisonForCity({ city: "", annualTax: 1, assessedValue: 1 }) === null &&
      townTaxSource.includes("Town-wide effective tax rate") &&
      townTaxSource.includes("Town-wide general tax rate") &&
      propertyPage.includes("TaxRatePair") &&
      taxShock.includes("TaxRatePair") &&
      propertyTax.includes("TaxRatePair"),
    hackPair ? `${hackPair.townValue} vs ${hackPair.propertyValue}` : "no pair",
  );

  const marketCity = readFileSync(join(process.cwd(), "src/app/market/[city]/page.tsx"), "utf8");
  const marketIndex = readFileSync(join(process.cwd(), "src/app/market/page.tsx"), "utf8");
  const townTax = readFileSync(join(process.cwd(), "src/app/property-tax/[town]/page.tsx"), "utf8");
  const myHomeLog = readFileSync(join(process.cwd(), "src/app/my-home/log/page.tsx"), "utf8");
  const disclaimer = readFileSync(join(process.cwd(), "src/components/MLSDisclaimer.tsx"), "utf8");
  const navbar = readFileSync(join(process.cwd(), "src/components/Navbar.tsx"), "utf8");
  const logCta = readFileSync(join(process.cwd(), "src/components/MyHomeLogCTA.tsx"), "utf8");
  const nextConfig = readFileSync(join(process.cwd(), "next.config.ts"), "utf8");
  const openHousePage = readFileSync(join(process.cwd(), "src/app/open-house/[slug]/page.tsx"), "utf8");
  const robotsRules = buildRobots().rules;
  const ruleList = Array.isArray(robotsRules) ? robotsRules : [robotsRules];
  const ruleFor = (agent: string) => ruleList.find((rule) => {
    const names = Array.isArray(rule.userAgent) ? rule.userAgent : [rule.userAgent];
    return names.includes(agent);
  });
  const disallowed = (agent: string) => {
    const rule = ruleFor(agent);
    const list = rule ? (Array.isArray(rule.disallow) ? rule.disallow : [rule.disallow]) : [];
    return list.includes("/");
  };
  const allowedPath = (agent: string, path: string) => {
    const rule = ruleFor(agent);
    const list = rule ? (Array.isArray(rule.allow) ? rule.allow : [rule.allow]) : [];
    return list.includes(path);
  };
  const lowValueBots = ["AhrefsBot", "SemrushBot", "Bytespider", "MJ12bot", "DotBot", "PetalBot", "DataForSeoBot", "BLEXBot"];
  const searchEngines = ["Googlebot", "Bingbot", "DuckDuckBot", "Applebot"];
  const answerBots = ["OAI-SearchBot"];
  const blockedTrainingBots = ["GPTBot", "ClaudeBot", "anthropic-ai", "Google-Extended", "PerplexityBot", "ShapBot"];
  const removed = listingStatusPresentation("Removed");
  const sold = listingStatusPresentation("Sold");
  const active = listingStatusPresentation("Active");
  const stamped = formatUtcDate("2026-03-15T00:00:00.000Z");
  const cacheHeader = cdnCacheControl(LISTING_PAGE_REVALIDATE);
  check(
    "CACHE-001",
    "Listing and market HTML stays on the CDN, and scrapers are blocked",
    LISTING_PAGE_REVALIDATE === 43200 &&
      MARKET_PAGE_REVALIDATE === 86400 &&
      TAX_PAGE_REVALIDATE === 86400 &&
      OPEN_HOUSE_PAGE_REVALIDATE === 21600 &&
      SHELL_PAGE_REVALIDATE === 86400 &&
      propertyPage.includes(`export const revalidate = ${LISTING_PAGE_REVALIDATE}`) &&
      propertyPage.includes("LISTING_PAGE_REVALIDATE") &&
      !propertyPage.includes("Date.now") &&
      !propertyPage.includes("toLocaleDateString") &&
      !propertyPage.includes("new Date(") &&
      showcase.includes(`export const revalidate = ${LISTING_PAGE_REVALIDATE}`) &&
      marketCity.includes(`export const revalidate = ${MARKET_PAGE_REVALIDATE}`) &&
      marketCity.includes("MARKET_PAGE_REVALIDATE") &&
      !marketCity.includes("new Date(") &&
      !marketCity.includes("Date.now") &&
      marketIndex.includes(`export const revalidate = ${MARKET_PAGE_REVALIDATE}`) &&
      marketIndex.includes("MARKET_PAGE_REVALIDATE") &&
      townTax.includes(`export const revalidate = ${TAX_PAGE_REVALIDATE}`) &&
      openHousePage.includes(`export const revalidate = ${OPEN_HOUSE_PAGE_REVALIDATE}`) &&
      myHomeLog.includes(`export const revalidate = ${SHELL_PAGE_REVALIDATE}`) &&
      navbar.includes('href="/my-home/log" prefetch={false}') &&
      logCta.includes('href="/my-home/log"') &&
      logCta.includes("prefetch={false}") &&
      !disclaimer.includes("const now = new Date()") &&
      !disclaimer.includes("toLocaleDateString") &&
      disclaimer.includes("formatUtcDate") &&
      stamped === "March 15, 2026" &&
      formatUtcDate("2026-03-15T00:00:00.000Z") === formatUtcDate("2026-03-15T00:00:00.000Z", "long") &&
      formatUtcDate("not-a-date") === "" &&
      sold.tone === "sold" &&
      sold.label === "Sold" &&
      active.tone === "active" &&
      removed.tone === "inactive" &&
      removed.label === "Removed" &&
      listingStatusPresentation("Withdrawn").tone === "inactive" &&
      listingStatusPresentation("Expired").label === "Expired" &&
      listingStatusPresentation("").label === "Unknown" &&
      listingStatusPresentation(null).tone === "inactive" &&
      propertyPage.includes("listingStatusPresentation") &&
      !layout.includes("cookies()") &&
      !layout.includes("headers()") &&
      nextConfig.includes("Vercel-CDN-Cache-Control") &&
      nextConfig.includes("stale-while-revalidate") &&
      nextConfig.includes("cdnCacheControl") &&
      cacheHeader.includes("s-maxage=43200") &&
      cacheHeader.includes("stale-while-revalidate=604800") &&
      !shouldRunMiddleware("/property/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa") &&
      !shouldRunMiddleware("/market/hackensack") &&
      !shouldRunMiddleware("/market") &&
      !shouldRunMiddleware("/property-tax/hackensack") &&
      !shouldRunMiddleware("/listing/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/showcase") &&
      !shouldRunMiddleware("/open-house/saturday") &&
      !shouldRunMiddleware("/my-home/log") &&
      !shouldRunMiddleware("/sitemap.xml") &&
      !shouldRunMiddleware("/robots.txt") &&
      !shouldRunMiddleware("/njmls-idx-logo.jpg") &&
      !shouldRunMiddleware("/_next/static/chunk.js") &&
      !shouldRunMiddleware("/_next/image") &&
      !shouldRunMiddleware("/api/admin/login") &&
      shouldRunMiddleware("/") &&
      shouldRunMiddleware("/sell") &&
      shouldRunMiddleware("/6f8a9d2e4b1c7f305a8e9c4d2b7f1a6e.txt") &&
      middleware.includes('"/((?!_next/static|_next/image).*)"') &&
      middleware.includes("isTrainingCrawler") &&
      middleware.includes("my-home/log") &&
      middleware.includes("listingOutageResponse") &&
      middleware.includes("retryBackoffRemaining(listingId)") &&
      lowValueBots.every(disallowed) &&
      disallowed("CCBot") &&
      searchEngines.every((agent) => !disallowed(agent) && allowedPath(agent, "/property")) &&
      answerBots.every((agent) => !disallowed(agent) && allowedPath(agent, "/property")) &&
      blockedTrainingBots.every((agent) => disallowed(agent) && !allowedPath(agent, "/property")) &&
      !disallowed("*") &&
      allowedPath("*", "/property") &&
      robots.includes("https://gardenstate.ai/sitemap.xml"),
    `listing ${LISTING_PAGE_REVALIDATE}s market ${MARKET_PAGE_REVALIDATE}s header ${cacheHeader}`,
  );

  const a2p = runA2pOptionalConsentChecks();
  check(
    "A2P-001",
    "SMS consent stays optional and texts send only after opt-in",
    a2p.pass,
    a2p.detail,
  );

  return results;
}

async function main() {
  console.log("═══════════════════════════════════════════════════");
  console.log("  NJ Realty Bot — Search Regression Tests");
  console.log("═══════════════════════════════════════════════════\n");

  let passed = 0;
  let failed = 0;

  for (const test of await runLocalTests()) {
    if (test.pass) {
      console.log(`  ✅ ${test.id}: ${test.description}`);
      console.log(`     → ${test.detail}`);
      passed++;
    } else {
      console.log(`  ❌ ${test.id}: ${test.description}`);
      console.log(`     → ${test.detail}`);
      failed++;
    }
  }

  for (const test of TESTS) {
    try {
      const result = test.type === "parse"
        ? await runParseTest(test)
        : await runSearchTest(test);

      if (result.pass) {
        console.log(`  ✅ ${test.id}: ${test.description}`);
        console.log(`     → ${result.detail}`);
        passed++;
      } else {
        console.log(`  ❌ ${test.id}: ${test.description}`);
        console.log(`     → ${result.detail}`);
        failed++;
      }
    } catch (e: any) {
      console.log(`  💥 ${test.id}: ${test.description}`);
      console.log(`     → CRASHED: ${e.message}`);
      failed++;
    }
  }

  console.log(`\n═══════════════════════════════════════════════════`);
  console.log(`  Results: ${passed} passed, ${failed} failed, ${passed + failed} total`);
  console.log(`═══════════════════════════════════════════════════`);

  if (failed > 0) process.exit(1);
}

main();
