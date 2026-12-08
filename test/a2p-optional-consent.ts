/**
 * A2P optional consent — static source checks.
 * Run: npx tsx test/a2p-optional-consent.ts
 *
 * The approved campaign says the SMS/WhatsApp checkbox is optional and
 * unchecked, and people can use the service without opting in.
 */
import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const SAVED_COPY = "Your details are saved. We only send texts if you opt in.";
const CHAT_COPY = "Vale is an AI assistant. We only send texts if you opt in.";
const SEND_RESULTS = "/api/idx/send-results";

const CONSENT_NAMES = "consent|leadConsent|smsConsent";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

function rel(file: string): string {
  return file.startsWith(ROOT) ? file.slice(ROOT.length + 1) : file;
}

/** Text of a parenthesized expression starting at the opening paren. */
function readParens(source: string, openParen: number): string {
  let depth = 0;
  for (let i = openParen; i < source.length; i++) {
    const ch = source[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return source.slice(openParen, i + 1);
    }
  }
  return source.slice(openParen);
}

/** Text of a brace expression starting at the opening brace. */
function readBraces(source: string, openBrace: number): string {
  let depth = 0;
  for (let i = openBrace; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return source.slice(openBrace, i + 1);
    }
  }
  return source.slice(openBrace);
}

/** Prelude of the `{` block that contains `index`, ignoring balanced braces. */
function enclosingBlockPrelude(source: string, index: number): string | null {
  let depth = 0;
  for (let i = index - 1; i >= 0; i--) {
    const ch = source[i];
    if (ch === "}") depth++;
    else if (ch === "{") {
      if (depth === 0) return source.slice(Math.max(0, i - 220), i);
      depth--;
    }
  }
  return null;
}

function consentGuard(prelude: string): boolean {
  const clauseStart = prelude.lastIndexOf("if");
  if (clauseStart < 0) return false;
  const clause = prelude.slice(clauseStart).trim();
  return new RegExp(`^if\\s*\\(\\s*consent\\b`).test(clause) && !/!\s*consent\b/.test(clause);
}

export function runA2pOptionalConsentChecks(): { pass: boolean; detail: string } {
  const failures: string[] = [];
  const files = walk(SRC);
  const sources = files.map((file) => ({ file, text: readFileSync(file, "utf8") }));

  const blockIf = new RegExp(`!\\s*(?:${CONSENT_NAMES})\\b`);
  const stateDecl = new RegExp(
    `const\\s*\\[\\s*(${CONSENT_NAMES})\\s*,[^\\]]*\\]\\s*=\\s*useState(?:<[^>\\n]+>)?\\(([^)]*)\\)`,
    "g",
  );

  for (const { file, text } of sources) {
    const name = rel(file);

    if (/Please accept the messaging consent/i.test(text)) {
      failures.push(`${name}: still tells the user to accept messaging consent before continuing`);
    }
    if (/by chatting,\s*you consent/i.test(text)) {
      failures.push(`${name}: says chatting itself is consent to receive messages`);
    }

    const disabledRe = /disabled\s*=\s*\{/g;
    let disabled: RegExpExecArray | null;
    while ((disabled = disabledRe.exec(text))) {
      const expr = readBraces(text, disabled.index + disabled[0].length - 1);
      if (blockIf.test(expr)) {
        failures.push(`${name}: submit control stays disabled until consent is ticked`);
      }
    }

    const ifRe = /\bif\s*\(/g;
    let gate: RegExpExecArray | null;
    while ((gate = ifRe.exec(text))) {
      const expr = readParens(text, gate.index + gate[0].length - 1);
      if (blockIf.test(expr)) {
        failures.push(`${name}: submission returns early when consent is unchecked (${expr})`);
      }
    }

    stateDecl.lastIndex = 0;
    let state: RegExpExecArray | null;
    while ((state = stateDecl.exec(text))) {
      const initial = state[2].trim();
      if (initial !== "false") {
        failures.push(`${name}: ${state[1]} starts as ${initial || "empty"} instead of unchecked`);
      }
    }

    if (/<SmsConsent\b[^>]*checked=\{true\}/.test(text)) {
      failures.push(`${name}: SmsConsent is passed checked={true}`);
    }

    if (text.includes("<SmsConsent") && !text.includes("sms_consent")) {
      failures.push(`${name}: form renders SmsConsent but does not send sms_consent`);
    }

    let sendAt = 0;
    while ((sendAt = text.indexOf(SEND_RESULTS, sendAt)) !== -1) {
      const prelude = enclosingBlockPrelude(text, sendAt);
      if (!prelude || !consentGuard(prelude)) {
        failures.push(`${name}: ${SEND_RESULTS} is not inside an if (consent) guard`);
      }
      sendAt += SEND_RESULTS.length;
    }
  }

  const sms = readFileSync(join(SRC, "components/SmsConsent.tsx"), "utf8");
  const input = sms.match(/<input[\s\S]*?\/>/);
  if (!input) {
    failures.push("src/components/SmsConsent.tsx: checkbox input is missing");
  } else {
    if (/\brequired\b/.test(input[0])) {
      failures.push("src/components/SmsConsent.tsx: checkbox is required");
    }
    if (/defaultChecked/.test(input[0]) || /checked=\{true\}/.test(input[0])) {
      failures.push("src/components/SmsConsent.tsx: checkbox is pre-checked");
    }
  }
  if (!sms.includes("Unchecked by default")) {
    failures.push("src/components/SmsConsent.tsx: lost the unchecked-by-default note");
  }
  if (!sms.includes("Consent is not required to make a purchase")) {
    failures.push("src/components/SmsConsent.tsx: lost the consent-not-required disclosure");
  }
  if (!sms.includes("Garden State AI (BHG Real Estate | Green Team)")) {
    failures.push("src/components/SmsConsent.tsx: brand wording changed");
  }
  if (sms.includes("Garden State AI LLC")) {
    failures.push("src/components/SmsConsent.tsx: consent checkbox must not say LLC");
  }
  for (const { file, text } of sources) {
    if (text.includes("Garden State AI LLC")) {
      failures.push(`${rel(file)}: still says Garden State AI LLC`);
    }
  }

  const api = readFileSync(join(SRC, "lib/api.ts"), "utf8");
  if (!/sms_consent\?\s*:\s*boolean/.test(api)) {
    failures.push("src/lib/api.ts: LeadData is missing sms_consent?: boolean");
  }

  for (const file of ["src/components/ValeChatPage.tsx", "src/components/ValeSidePanel.tsx"]) {
    const text = readFileSync(join(ROOT, file), "utf8");
    const at = text.indexOf(CHAT_COPY);
    if (at < 0) {
      failures.push(`${file}: missing "${CHAT_COPY}"`);
    } else {
      const around = text.slice(Math.max(0, at - 180), at);
      if (!around.includes("text-xs") || !around.includes("text-gray-600")) {
        failures.push(`${file}: chat notice is not text-xs text-gray-600`);
      }
    }
    if (!text.includes('href="/privacy"') || !text.includes('href="/terms"')) {
      failures.push(`${file}: Privacy Policy or Terms link is missing`);
    }
  }

  const propertyChat = readFileSync(join(SRC, "components/PropertyChatTrigger.tsx"), "utf8");
  if (!propertyChat.includes("By chatting, you agree to our")) {
    failures.push("src/components/PropertyChatTrigger.tsx: policy notice was changed");
  }
  if (/by chatting,\s*you consent/i.test(propertyChat)) {
    failures.push("src/components/PropertyChatTrigger.tsx: claims consent from chatting");
  }

  for (const file of [
    "src/components/LeadGate.tsx",
    "src/components/CompAlertsClient.tsx",
    "src/components/DealsPageClient.tsx",
    "src/components/SellTimingSimulator.tsx",
    "src/components/AlertsPageClient.tsx",
  ]) {
    const text = readFileSync(join(ROOT, file), "utf8");
    if (!text.includes(SEND_RESULTS)) {
      failures.push(`${file}: expected a ${SEND_RESULTS} call`);
    }
    if (!text.includes(SAVED_COPY)) {
      failures.push(`${file}: missing the no-opt-in confirmation "${SAVED_COPY}"`);
    }
  }

  const leadGate = readFileSync(join(SRC, "components/LeadGate.tsx"), "utf8");
  const sellTiming = readFileSync(join(SRC, "components/SellTimingSimulator.tsx"), "utf8");
  for (const [file, text] of [
    ["src/components/LeadGate.tsx", leadGate],
    ["src/components/SellTimingSimulator.tsx", sellTiming],
  ] as const) {
    const sendAt = text.indexOf(SEND_RESULTS);
    const saveAt = text.indexOf("sms_consent");
    if (sendAt < 0 || saveAt < 0 || saveAt > sendAt) {
      failures.push(`${file}: sms_consent must be saved before ${SEND_RESULTS}`);
    }
  }

  return {
    pass: failures.length === 0,
    detail: failures.length ? failures.join("; ") : `${sources.length} source files keep SMS consent optional, unchecked, and off the send path`,
  };
}

const entry = process.argv[1]?.replace(/\\/g, "/");
if (entry?.endsWith("test/a2p-optional-consent.ts")) {
  const result = runA2pOptionalConsentChecks();
  if (!result.pass) {
    console.error(result.detail);
    process.exit(1);
  }
  console.log(`a2p optional consent: pass`);
  console.log(result.detail);
}
