#!/usr/bin/env node
// Checks that a model endpoint or Token Factory model really answers.
// Prints what is wrong in plain words when it does not. Never prints the token.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const USAGE = `Usage: node test-endpoint.mjs --url <address> --model <name> --token-file <file>

  --url         Address of the model, ending in /v1 (or the full /v1/chat/completions)
  --model       Model name the endpoint serves
  --token-file  File with the token: plain text, or the JSON that e2ectl saved.
                Leave it out to read the token from E2E_ENDPOINT_TOKEN.
  --prompt      What to ask (default: a one-word reply)
  --timeout     Seconds to wait for a reply (default: 120)`;

const HINTS = {
  400: "The endpoint refused the request. Often the prompt is longer than the model allows.",
  401: 'The token was refused. A model endpoint needs the auth token from "tir token create", not the API key. Token Factory needs its own key.',
  403: "The token may not call this endpoint. Check that it belongs to the same project.",
  404: 'Wrong address or model name. The address ends in /v1, and the name must match served_model from "endpoint get --json".',
  429: "Too many requests, or the account is out of credit.",
  502: 'No worker answered. The model may still be loading: check "endpoint get" and the worker log.',
  503: 'No worker is ready. The model may still be loading: check "endpoint get" and the worker log.',
  504: "The worker took too long to answer.",
};

export function chatUrl(address) {
  const trimmed = address.replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  return trimmed.endsWith("/v1")
    ? `${trimmed}/chat/completions`
    : `${trimmed}/v1/chat/completions`;
}

// Accepts a file holding only the token, or the JSON e2ectl prints when it creates one.
export function readToken(fileText) {
  const text = fileText.trim();
  if (!text.startsWith("{")) return text;

  const saved = JSON.parse(text);
  const item = saved.items?.[0] ?? saved.item ?? saved;
  return item.auth_token ?? item.key ?? "";
}

export function replyText(body) {
  const message = body?.choices?.[0]?.message;
  return (
    message?.content || message?.reasoning_content || message?.reasoning || ""
  );
}

function fail(message, details) {
  console.error(`FAILED: ${message}`);
  if (details) console.error(`Reply: ${details.slice(0, 500)}`);
  process.exitCode = 1;
}

function loadToken(tokenFile) {
  const token = tokenFile
    ? readToken(readFileSync(tokenFile, "utf8"))
    : (process.env.E2E_ENDPOINT_TOKEN ?? "").trim();
  if (!token)
    throw new Error(
      "No token found. Give --token-file, or set E2E_ENDPOINT_TOKEN.",
    );
  return token;
}

function isSafeAddress(url) {
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" || ["localhost", "127.0.0.1"].includes(hostname);
}

async function askModel({ url, model, token, prompt, timeoutSeconds }) {
  const startedAt = performance.now();
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      max_tokens: 256,
    }),
    signal: AbortSignal.timeout(timeoutSeconds * 1000),
  });
  const text = await response.text();
  return {
    status: response.status,
    text,
    seconds: (performance.now() - startedAt) / 1000,
  };
}

function report({ status, text, seconds }, token) {
  const safeText = text.replaceAll(token, "<token>");
  if (status !== 200) {
    fail(
      `HTTP ${status}. ${HINTS[status] ?? "The endpoint returned an error."}`,
      safeText,
    );
    return;
  }

  let body;
  try {
    body = JSON.parse(safeText);
  } catch {
    fail(
      "The address answered, but not with a model reply. Check the address.",
      safeText,
    );
    return;
  }

  const reply = replyText(body);
  if (!reply) {
    fail("The endpoint answered with an empty reply.", safeText);
    return;
  }

  console.log("OK: the model answered.");
  console.log(`Model: ${body.model ?? "not stated"}`);
  console.log(
    `Time:  ${seconds.toFixed(1)} s for ${body.usage?.completion_tokens ?? "?"} tokens`,
  );
  console.log(`Reply: ${reply.trim().slice(0, 300)}`);
}

function explainNetworkError(error, timeoutSeconds) {
  if (error.name === "TimeoutError") {
    return `No reply within ${timeoutSeconds} s. With 0 minimum workers the first call waits for the model to load: try --timeout 900.`;
  }
  return `Could not reach the address (${error.cause?.code ?? error.message}). Check it with "endpoint get", and that a security group allows this computer.`;
}

async function main() {
  const { values } = parseArgs({
    options: {
      url: { type: "string" },
      model: { type: "string" },
      "token-file": { type: "string" },
      prompt: { type: "string", default: "Reply with the single word: ready" },
      timeout: { type: "string", default: "120" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  if (!values.url || !values.model)
    throw new Error(`Give --url and --model.\n\n${USAGE}`);

  const url = chatUrl(values.url);
  if (!isSafeAddress(url))
    throw new Error(
      "Use an https address, so the token is not sent in the open.",
    );

  const timeoutSeconds = Number(values.timeout);
  if (!(timeoutSeconds > 0))
    throw new Error("--timeout must be a number of seconds.");

  const token = loadToken(values["token-file"]);
  try {
    const answer = await askModel({
      url,
      model: values.model,
      token,
      prompt: values.prompt,
      timeoutSeconds,
    });
    report(answer, token);
  } catch (error) {
    fail(explainNetworkError(error, timeoutSeconds));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
